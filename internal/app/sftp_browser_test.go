package app

import (
	"bytes"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"testing"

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
	if err := deleteOneSftp(sc, link, entries[0].Revision); err != nil {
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
	put(file, "replacement")
	if err := deleteOneSftp(sc, file, entries[0].Revision); err == nil {
		t.Fatal("不能删除同名新文件")
	}
	put(file+" ", "old")
	info, err := sc.Lstat(file + " ")
	if err != nil {
		t.Fatal(err)
	}
	if err := deleteOneSftp(sc, file+" ", fileRevision(info)); err != nil {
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
	hits, err := files.LocalConflicts(root, []string{"/one/file.txt", "/two/file.txt", "/two/file 1.txt", "/two/other"})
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
	if err := deleteOneLocal(first, rev); err == nil {
		t.Fatal("检查后换成的文件不能删除")
	}
	if err := deleteOneLocal(link, hits[1].Revision); err != nil {
		t.Error("允许删除已确认且未变化的链接", err)
	}
	if _, err := files.LocalConflicts(root, []string{"/test/.."}); err == nil {
		t.Error("不接受上级目录")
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
