package app

import (
	"io"
	"os"
	"path"
	"strings"
	"sync/atomic"
	"testing"

	"andrew/internal/monitor"
	"github.com/pkg/sftp"
)

// 证书测试要能回读 chmod 的真实结果。通过 os.Root 把 SFTP 的所有路径限制在临时目录。
type certTestFS struct {
	root           *os.Root
	failRenameTo   string
	isFailed       atomic.Bool
	isModeIgnored  bool
	isOwnerIgnored bool
}

func newCertTestService(t *testing.T, fs *certTestFS) (*Files, string) {
	t.Helper()
	root, err := os.OpenRoot(t.TempDir())
	requireFileSuccess(t, err)
	t.Cleanup(func() { root.Close() })
	fs.root = root
	return newTestSFTPService(t, sftp.Handlers{FileGet: fs, FilePut: fs, FileCmd: fs, FileList: fs})
}

func (fs *certTestFS) Fileread(r *sftp.Request) (io.ReaderAt, error) {
	return fs.root.Open(strings.TrimPrefix(r.Filepath, "/"))
}

func (fs *certTestFS) Filewrite(r *sftp.Request) (io.WriterAt, error) {
	p := r.Pflags()
	flags := os.O_WRONLY
	if p.Creat {
		flags |= os.O_CREATE
	}
	if p.Excl {
		flags |= os.O_EXCL
	}
	if p.Trunc {
		flags |= os.O_TRUNC
	}
	return fs.root.OpenFile(strings.TrimPrefix(r.Filepath, "/"), flags, 0600)
}

func (fs *certTestFS) Filecmd(r *sftp.Request) error {
	name := strings.TrimPrefix(r.Filepath, "/")
	switch r.Method {
	case "Mkdir":
		return fs.root.Mkdir(name, 0755)
	case "Setstat":
		if r.AttrFlags().UidGid && fs.isOwnerIgnored {
			return nil
		}
		if r.AttrFlags().Permissions {
			if fs.isModeIgnored && strings.Contains(name, "/new-") {
				return nil
			}
			return fs.root.Chmod(name, r.Attributes().FileMode().Perm())
		}
	case "Rename":
		if r.Target == fs.failRenameTo && fs.isFailed.CompareAndSwap(false, true) {
			return os.ErrPermission
		}
		return fs.root.Rename(name, strings.TrimPrefix(r.Target, "/"))
	case "Remove", "Rmdir":
		return fs.root.Remove(name)
	}
	return os.ErrPermission
}

// 模拟原私钥属于另一账号，SFTP 却对 chown 返回成功。无需更改本机的文件归属。
type certTestOwner struct{ os.FileInfo }

func (certTestOwner) Uid() uint32 { return 73141 }
func (certTestOwner) Gid() uint32 { return 73142 }

type certTestList []os.FileInfo

func (list certTestList) ListAt(dst []os.FileInfo, off int64) (int, error) {
	if off >= int64(len(list)) {
		return 0, io.EOF
	}
	n := copy(dst, list[off:])
	if int64(n)+off == int64(len(list)) {
		return n, io.EOF
	}
	return n, nil
}

func (fs *certTestFS) Filelist(r *sftp.Request) (sftp.ListerAt, error) {
	name := strings.TrimPrefix(r.Filepath, "/")
	if name == "" {
		name = "."
	}
	if r.Method == "List" {
		f, err := fs.root.Open(name)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		list, err := f.Readdir(-1)
		return certTestList(list), err
	}
	info, err := fs.root.Lstat(name)
	if err == nil && fs.isOwnerIgnored && strings.HasSuffix(name, ".key") {
		info = certTestOwner{info}
	}
	return certTestList{info}, err
}

func TestCertUploadPreservesAccess(t *testing.T) {
	crt, key := writeTestCertPair(t, t.TempDir(), "access.invalid")
	for _, test := range []struct {
		name       string
		mode       os.FileMode
		isRejected bool
	}{
		{"new", 0, false},
		{"group-read", 0640, false},
		{"private", 0600, false},
		{"read-only", 0400, false},
		{"group-read-only", 0440, false},
		{"world-readable", 0644, true},
		{"group-write", 0660, true},
		{"permission-change-ignored", 0640, true},
		{"owner-change-ignored", 0600, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			files, id := newCertTestService(t, &certTestFS{
				isModeIgnored:  test.name == "permission-change-ignored",
				isOwnerIgnored: test.name == "owner-change-ignored",
			})
			service := (*Certs)(files)
			pair, err := service.CheckCertPair([]string{crt, key})
			requireFileSuccess(t, err)
			sc, err := files.openTarget("isolated", id)
			requireFileSuccess(t, err)
			defer sc.Close()
			dest := path.Join(monitor.CertDir, path.Base(key))
			cert := path.Join(monitor.CertDir, path.Base(crt))
			requireFileSuccess(t, sc.MkdirAll(monitor.CertDir))
			putTestFile(t, sc, cert, "old cert")
			want := test.mode
			if test.mode != 0 {
				putTestFile(t, sc, dest, "old key")
				requireFileSuccess(t, sc.Chmod(dest, test.mode))
			} else {
				want = 0600
			}
			err = service.UploadCertPair("isolated", crt, key, pair.Revision, id)
			if test.isRejected {
				if err == nil || !strings.Contains(err.Error(), "无法安全保留原文件的权限或归属") {
					t.Fatalf("未拦截不安全覆盖: %v", err)
				}
				for name, expected := range map[string]string{cert: "old cert", dest: "old key"} {
					raw, _, err := readRemoteFileBytes(sc, name, 100)
					if err != nil || string(raw) != expected {
						t.Fatalf("原文件未保留 %s: %v", name, err)
					}
				}
			} else {
				requireFileSuccess(t, err)
			}
			info, err := sc.Lstat(dest)
			requireFileSuccess(t, err)
			if info.Mode().Perm() != want {
				t.Fatalf("权限 %04o，预期 %04o", info.Mode().Perm(), want)
			}
			entries, err := sc.ReadDir(monitor.CertDir)
			requireFileSuccess(t, err)
			if len(entries) != 2 {
				t.Fatalf("暂存文件未清理: %v", entries)
			}
		})
	}
}
