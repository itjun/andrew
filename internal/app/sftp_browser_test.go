package app

import (
	"bytes"
	"context"
	"errors"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"andrew/internal/monitor"

	"github.com/pkg/sftp"
)

// 通过内存连接访问测试目录，覆盖 SFTP 实际返回的时间精度和符号链接类型。
func sftpTestClient(t *testing.T) *sftp.Client {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("使用 POSIX 路径")
	}
	local, remote := net.Pipe()
	server, err := sftp.NewServer(remote)
	if err != nil {
		t.Fatal(err)
	}
	go server.Serve()
	t.Cleanup(func() { server.Close() })
	sc, err := sftp.NewClientPipe(local, local)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { sc.Close() })
	return sc
}

func deleteSingleTestPath(sc *sftp.Client, p, revision string) error {
	entry := monitor.FileEntry{Path: p, Name: filepath.Base(p), Revision: revision}
	return deleteSftpEntries(sc, []monitor.FileEntry{entry}, func() error { return nil })
}

func TestSFTPDeleteLinkOnly(t *testing.T) {
	sc := sftpTestClient(t)
	root := t.TempDir()
	link := filepath.Join(root, "link")
	target := t.TempDir()
	file := filepath.Join(target, "keep")
	if err := os.WriteFile(file, []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
	entries, err := readSftpDir(sc, root)
	if err != nil || len(entries) != 1 {
		t.Fatal(entries, err)
	}
	if err := deleteSingleTestPath(sc, link, entries[0].Revision); err != nil {
		t.Error(err)
	}
	if _, err := os.Stat(file); err != nil {
		t.Fatal("删除链接不能递归到目标目录", err)
	}
	if _, err := os.Lstat(link); !os.IsNotExist(err) {
		t.Fatal("链接未删除", err)
	}
}

func TestSFTPDeleteChecksRevisionAndExactPath(t *testing.T) {
	sc := sftpTestClient(t)
	dir := t.TempDir()
	file := filepath.Join(dir, "report")
	put := func(p, data string) {
		t.Helper()
		if err := os.WriteFile(p, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	put(file, "old")
	entries, err := readSftpDir(sc, dir)
	if err != nil || len(entries) != 1 || entries[0].Revision == "" {
		t.Fatal(entries, err)
	}
	other := filepath.Join(t.TempDir(), "report")
	put(other, "old")
	info, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(other, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	if err := deleteSingleTestPath(sc, other, entries[0].Revision); err == nil {
		t.Fatal("同名、同属性的另一目录不能复用删除确认")
	}
	if data, err := os.ReadFile(other); err != nil || string(data) != "old" {
		t.Fatal("影响了未确认的同名文件", err)
	}
	put(file, "replacement")
	if err := deleteSingleTestPath(sc, file, entries[0].Revision); err == nil {
		t.Fatal("不能删除同名新文件")
	}
	put(file+" ", "old")
	info, err = sc.Lstat(file + " ")
	if err != nil {
		t.Fatal(err)
	}
	if err := deleteSingleTestPath(sc, file+" ", sftpEntryRevision(file+" ", info)); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(file + " "); !os.IsNotExist(err) {
		t.Fatal("文件名结尾的空格不能丢失")
	}
	if data, err := os.ReadFile(file); err != nil || string(data) != "replacement" {
		t.Fatal("影响了相邻路径", err)
	}
}

func TestSFTPDownloadCannotReplaceUnreviewedTargets(t *testing.T) {
	sc := sftpTestClient(t)
	root := t.TempDir()
	source := filepath.Join(root, "source")
	if err := os.WriteFile(source, []byte("transfer"), 0600); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(root, "new")
	if err := os.WriteFile(target, []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := downloadSftpFile(sc, source, target); err == nil {
		t.Error("没有确认过的文件不能覆盖")
	}
	if data, err := os.ReadFile(target); err != nil || string(data) != "keep" {
		t.Error("目标被改写", err)
	}
	link := filepath.Join(root, "link")
	other := filepath.Join(root, "missing")
	if err := os.Symlink(other, link); err != nil {
		t.Fatal(err)
	}
	if err := downloadSftpFile(sc, source, link); err == nil {
		t.Error("不能跟随失效的符号链接写入")
	}
	if _, err := os.Lstat(other); !os.IsNotExist(err) {
		t.Fatal("链接目标被写入", err)
	}
}

func TestSFTPReviewedOverwriteAndRename(t *testing.T) {
	sc := sftpTestClient(t)
	root := t.TempDir()
	first := filepath.Join(root, "file.txt")
	link := filepath.Join(root, "file 1.txt")
	if err := os.WriteFile(first, []byte("before"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(root, "missing"), link); err != nil {
		t.Fatal(err)
	}
	files := &Files{}
	hits, err := files.LocalConflicts(t.Context(), root, []string{"/one/file.txt", "/two/file.txt", "/two/file 1.txt", "/two/other"})
	if err != nil || len(hits) != 2 || hits[0].Name != "file.txt" || hits[1].Name != "file 1.txt" {
		t.Fatal("同名项和失效链接都应提示且只提示一次", hits, err)
	}
	stat := func(name string) (os.FileInfo, error) { return sc.Lstat(filepath.Join(root, name)) }
	rename, err := newTransferPlan("rename", hits)
	if err != nil {
		t.Fatal(err)
	}
	if name, rev, err := rename.destination("file.txt", stat); err != nil || name != "file 2.txt" || rev != "" {
		t.Error("保留副本必须跳过已有链接", name, rev, err)
	}
	overwrite, err := newTransferPlan("overwrite", hits)
	if err != nil {
		t.Fatal(err)
	}
	name, rev, err := overwrite.destination("file.txt", stat)
	if err != nil || name != "file.txt" || rev == "" {
		t.Fatal(name, rev, err)
	}
	if _, second, err := overwrite.destination("file.txt", stat); err != nil || second != "" {
		t.Error("覆盖确认不能重复使用", second, err)
	}
	if err := os.WriteFile(first, []byte("replacement"), 0600); err != nil {
		t.Fatal(err)
	}
	write := func(dest string) error { return os.WriteFile(dest, []byte("new"), 0600) }
	if err := localTarget(root).write(name, rev, write); err == nil {
		t.Fatal("检查后换成的文件不能删除")
	}
	if err := localTarget(root).write(hits[1].Name, hits[1].Revision, write); err != nil {
		t.Error("允许删除已确认且未变化的链接", err)
	}
	if _, err := files.LocalConflicts(t.Context(), root, []string{"/test/.."}); err == nil {
		t.Error("不接受上级目录")
	}
}

func TestReviewedDirectoryOverwrite(t *testing.T) {
	for _, side := range []string{"local", "sftp"} {
		t.Run(side, func(t *testing.T) {
			root := t.TempDir()
			target := localTarget(root)
			sources := []string{"/demo/reports"}
			review := func() ([]FileConflict, error) {
				return (&Files{}).LocalConflicts(t.Context(), root, sources)
			}
			if side == "sftp" {
				target = remoteTarget(sftpTestClient(t), root)
				review = func() ([]FileConflict, error) {
					return target.conflicts(t.Context(), sources, filepath.Base)
				}
			}
			confirm := func() FileConflict {
				t.Helper()
				hits, err := review()
				if err != nil || len(hits) != 1 || hits[0].Revision == "" {
					t.Fatalf("无法核对原件: %v %v", hits, err)
				}
				return hits[0]
			}
			dir := filepath.Join(root, "reports", "older")
			old := filepath.Join(dir, "old.txt")
			later := filepath.Join(dir, "later.txt")
			writeTestFile(t, old, "old", 0600)
			hit := confirm()
			err := target.write(hit.Name, hit.Revision, func(incoming string) error {
				writeTestFile(t, filepath.Join(incoming, "new.txt"), "new", 0600)
				writeTestFile(t, later, "later", 0600)
				return nil
			})
			if err == nil || !strings.Contains(err.Error(), "已停止覆盖") {
				t.Fatalf("传输期间有新增子文件，不能覆盖: %v", err)
			}
			hit = confirm()
			interrupted := errors.New("模拟传输中断")
			err = target.write(hit.Name, hit.Revision, func(incoming string) error {
				writeTestFile(t, filepath.Join(incoming, "partial.txt"), "partial", 0600)
				return interrupted
			})
			if !errors.Is(err, interrupted) {
				t.Fatalf("应返回传输错误: %v", err)
			}
			for file, want := range map[string]string{old: "old", later: "later"} {
				if data, err := os.ReadFile(file); err != nil || string(data) != want {
					t.Fatalf("原件受损 %s: %q %v", file, data, err)
				}
			}
			if err := target.write(hit.Name, hit.Revision, func(incoming string) error {
				writeTestFile(t, filepath.Join(incoming, "new.txt"), "new", 0600)
				return nil
			}); err != nil {
				t.Fatal("未变化的目录应允许覆盖", err)
			}
			if data, err := os.ReadFile(filepath.Join(root, "reports", "new.txt")); err != nil || string(data) != "new" {
				t.Fatal("新内容未完整写入", err)
			}
			if _, err := os.Lstat(dir); !os.IsNotExist(err) {
				t.Fatal("原目录仍在", err)
			}
			if entries, err := os.ReadDir(root); err != nil || len(entries) != 1 {
				t.Fatal("传输残留临时文件", entries, err)
			}
		})
	}
}

func TestReviewedOverwriteRestoresWithoutClobbering(t *testing.T) {
	for _, tc := range []struct {
		name       string
		isOccupied bool
	}{{"restore", false}, {"occupied", true}} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			dest := filepath.Join(root, "file.txt")
			writeTestFile(t, dest, "original", 0600)
			hits, err := (&Files{}).LocalConflicts(t.Context(), root, []string{"/source/file.txt"})
			if err != nil || len(hits) != 1 {
				t.Fatal(hits, err)
			}
			target := localTarget(root)
			var original string
			target.rename = func(from, to string) error {
				if from == dest {
					original = to
				} else if from != original {
					if tc.isOccupied {
						writeTestFile(t, dest, "other", 0600)
					}
					return os.ErrPermission
				}
				return renameExclusive(from, to)
			}
			err = target.write("file.txt", hits[0].Revision, func(incoming string) error {
				return os.WriteFile(incoming, []byte("new"), 0600)
			})
			if original == "" || !errors.Is(err, os.ErrPermission) {
				t.Fatal("替换失败必须返回原错误", err)
			}
			if tc.isOccupied {
				if data, err := os.ReadFile(dest); err != nil || string(data) != "other" {
					t.Fatal("恢复操作覆盖了新文件", err)
				}
				if !strings.Contains(err.Error(), original) {
					t.Fatal("错误提示应包含原件恢复位置", err)
				}
			} else {
				original = dest
			}
			if data, err := os.ReadFile(original); err != nil || string(data) != "original" {
				t.Fatal("丢失原件", err)
			}
		})
	}
}

func TestSFTPTransferBytesAndProgress(t *testing.T) {
	sc := sftpTestClient(t)
	src := t.TempDir()
	dir := filepath.Join(t.TempDir(), "copy")
	name := "report.txt "
	raw := bytes.Repeat([]byte("original\r\n"), 1<<19)
	local := filepath.Join(src, name)
	if err := os.WriteFile(local, raw, 0600); err != nil {
		t.Fatal(err)
	}
	var events []UploadProgress
	tracker := &progressTracker{
		UploadProgress: UploadProgress{Host: "fixture", Total: int64(len(raw))},
		emit:           func(event UploadProgress) { events = append(events, event) },
	}
	if err := uploadDirAs(sc, src, dir, tracker); err != nil {
		t.Fatal(err)
	}
	if len(events) == 0 || len(events) > 100 || events[len(events)-1].Uploaded != int64(len(raw)) {
		t.Fatal("进度数量或完成状态错误", len(events), tracker.Uploaded)
	}
	for i, event := range events {
		if event.Host != "fixture" || event.Current != name || (i > 0 && event.Uploaded <= events[i-1].Uploaded) {
			t.Errorf("进度错误 %+v", event)
		}
	}
	remote := filepath.Join(dir, name)
	if err := uploadFile(sc, local, remote, os.O_EXCL, nil); err == nil {
		t.Fatal("不得覆盖新出现的同名文件")
	}
	if err := uploadDirAs(sc, src, dir, nil); err == nil {
		t.Fatal("不得向新出现的同名目录合并写入")
	}
	download := filepath.Join(t.TempDir(), "download")
	if err := writeSftpToLocal(sc, dir, download, true); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(filepath.Join(download, name)); err != nil || !bytes.Equal(data, raw) {
		t.Fatal("传输前后内容或路径发生了变化", err)
	}
	if err := writeSftpToLocal(sc, dir, download, true); err == nil {
		t.Fatal("不得合并写入已有的下载目录")
	}
}

func TestDeleteSFTPTreeRequiresCurrentPreview(t *testing.T) {
	files, id := newTestFileService(t)
	const host = "isolated"
	sc, err := files.openTarget(host, id)
	requireFileSuccess(t, err)
	defer sc.Close()
	const root = "/data/reports"
	const nested = root + "/project"
	const first, later = nested + "/first.txt", nested + "/later.txt"
	const other = "/data/other.txt"
	requireFileSuccess(t, sc.MkdirAll(nested))
	putTestFile(t, sc, first, "initial")
	putTestFile(t, sc, other, "other")
	entries, err := files.ListSftp(host, "/data", id)
	requireFileSuccess(t, err)
	if len(entries) != 2 || entries[0].Path != root {
		t.Fatal(entries)
	}
	entries[0], entries[1] = entries[1], entries[0]
	reviewed, err := files.PreviewSftpDelete(context.Background(), host, entries, id)
	requireFileSuccess(t, err)
	putTestFile(t, sc, later, "new")
	if err := files.DeleteSftpPaths(host, reviewed, id); err == nil {
		t.Fatal("不允许删除确认后新增的深层文件")
	}
	for _, file := range []string{first, later, other} {
		if _, err := sc.Lstat(file); err != nil {
			t.Fatalf("核对完成前不应删除 %q: %v", file, err)
		}
	}
	if err := files.DeleteSftpPaths(host, entries, id); err == nil {
		t.Fatal("目录列表不能替代删除预览")
	}
	reviewed, err = files.PreviewSftpDelete(context.Background(), host, entries, id)
	requireFileSuccess(t, err)
	requireFileSuccess(t, files.DeleteSftpPaths(host, reviewed, id))
	remaining, err := files.ListSftp(host, "/data", id)
	requireFileSuccess(t, err)
	if len(remaining) != 0 {
		t.Fatal(remaining)
	}
}
