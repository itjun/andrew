package app

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"andrew/internal/filetext"
)

func TestReadLocalFilePreview(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "update.py")
	if err := os.WriteFile(path, []byte("print('hi')\r\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	prev, err := (*Files)(nil).ReadLocalFilePreview(path)
	if err != nil {
		t.Fatal(err)
	}
	if prev.Name != "update.py" || prev.Encoding != "UTF-8" || prev.LineEnding != "CRLF" || !prev.NeedsNormalize {
		t.Fatalf("preview=%+v", prev)
	}
	if !strings.Contains(prev.Content, "print('hi')") {
		t.Fatalf("content=%q", prev.Content)
	}
}

func TestReadLocalFilePreviewRejectsBinary(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "blob.bin")
	if err := os.WriteFile(path, []byte{0, 1, 2, 3}, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := (*Files)(nil).ReadLocalFilePreview(path); err == nil {
		t.Fatal("expected binary rejection")
	}
}

func TestNormalizeKeepsOriginalAndRejectsPartialPreview(t *testing.T) {
	for _, side := range []string{"local", "sftp"} {
		t.Run(side, func(t *testing.T) {
			files := new(Files)
			normalize := files.NormalizeLocalFileToLinux
			if side == "sftp" {
				sc := sftpTestClient(t)
				normalize = func(file string) (filetext.Preview, error) {
					return normalizeTextFile(file, filepath.Base(file), false, func(name string, flags int) (textFile, error) {
						return sc.OpenFile(name, flags)
					}, nil)
				}
			}
			dir := t.TempDir()
			file := filepath.Join(dir, "test.txt")
			if runtime.GOOS != "windows" {
				writeTestFile(t, file, "keep", 0600)
				file += " "
			}
			before := "第一行\r\n第二行\r\n"
			after := "第一行\n第二行\n"
			writeTestFile(t, file, before, 0600)
			for range 2 {
				preview, err := normalize(file)
				if err != nil || preview.Content != after || preview.NeedsNormalize {
					t.Fatalf("规范化预览不符: %+v %v", preview, err)
				}
			}
			backups, err := filepath.Glob(file + ".bak.*")
			if err != nil || len(backups) != 1 {
				t.Fatal("未改动时不应再建备份", backups, err)
			}
			large := filepath.Join(dir, "large.txt")
			body := strings.Repeat("a", maxTextPreviewBytes-2) + "\r\n保留尾部"
			writeTestFile(t, large, body, 0600)
			if _, err := normalize(large); err == nil || !strings.Contains(err.Error(), "512KB") {
				t.Fatal("不能把预览片段覆盖到原件", err)
			}
			if copies, err := filepath.Glob(large + ".bak.*"); err != nil || len(copies) != 0 {
				t.Fatal("拒绝转换时不应写备份", copies, err)
			}
			for p, want := range map[string]string{file: after, backups[0]: before, large: body} {
				if data, err := os.ReadFile(p); err != nil || string(data) != want {
					t.Fatalf("文件内容不符 %s: %v", p, err)
				}
			}
		})
	}
}
