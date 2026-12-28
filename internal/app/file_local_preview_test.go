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
				normalize = func(file, revision string) (filetext.Preview, error) {
					return normalizeTextFile(file, filepath.Base(file), revision, false, func(name string, flags int) (textFile, error) {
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
				beforePreview, err := files.ReadLocalFilePreview(file)
				requireFileSuccess(t, err)
				preview, err := normalize(file, beforePreview.Revision)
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
			if _, err := normalize(large, "too-large"); err == nil || !strings.Contains(err.Error(), "512KB") {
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

func TestFileConversionChecksPreviewContents(t *testing.T) {
	files, id := newTestFileService(t)
	const host = "isolated"
	const first = "first\r\n"
	const later = "later\r\n"
	t.Run("local", func(t *testing.T) {
		name := filepath.Join(t.TempDir(), "one.txt")
		writeTestFile(t, name, first, 0600)
		before, err := files.ReadLocalFilePreview(name)
		requireFileSuccess(t, err)
		writeTestFile(t, name, later, 0600)
		if _, err = files.NormalizeLocalFileToLinux(name, before.Revision); err == nil {
			t.Fatal("预览过期，不能转换")
		}
		data, err := os.ReadFile(name)
		requireFileSuccess(t, err)
		backups, err := filepath.Glob(name + ".bak.*")
		requireFileSuccess(t, err)
		if string(data) != later || len(backups) != 0 {
			t.Fatal("旧预览不应产生写入")
		}
	})
	t.Run("remote", func(t *testing.T) {
		sc, err := files.openTarget(host, id)
		requireFileSuccess(t, err)
		defer sc.Close()
		const name = "/qa/one.txt"
		requireFileSuccess(t, sc.MkdirAll("/qa"))
		putTestFile(t, sc, name, first)
		before, err := files.ReadFilePreview(host, name, id)
		requireFileSuccess(t, err)
		putTestFile(t, sc, name, later)
		if _, err = files.NormalizeFileToLinux(host, name, id, before.Revision); err == nil {
			t.Fatal("预览过期，不能转换")
		}
		data, _, err := readRemoteFileBytes(sc, name, maxTextPreviewBytes)
		requireFileSuccess(t, err)
		list, err := sc.ReadDir("/qa")
		requireFileSuccess(t, err)
		if string(data) != later || len(list) != 1 {
			t.Fatal("旧预览不应产生写入")
		}
		now, err := files.ReadFilePreview(host, name, id)
		requireFileSuccess(t, err)
		after, err := files.NormalizeFileToLinux(host, name, id, now.Revision)
		requireFileSuccess(t, err)
		if after.Content != "later\n" || after.Revision == now.Revision {
			t.Fatal("新预览转换结果错误")
		}
	})
}

func TestTruncatedPreviewCannotAuthorizeShorterFile(t *testing.T) {
	files, id := newTestFileService(t)
	const host = "isolated"
	limit := strings.Repeat("ab\r\n", maxTextPreviewBytes/4)
	check := func(t *testing.T, write func(string), read func() (filetext.Preview, error), normalize func(string) (filetext.Preview, error)) {
		t.Helper()
		// 预览边界落在中文或四字节字符中间时，不能把前文误判成 GB18030。
		for _, suffix := range []string{"中", "🌿"} {
			prefix := "文件" + strings.Repeat("a", maxTextPreviewBytes-len("文件")-2)
			write(prefix + suffix)
			preview, err := read()
			requireFileSuccess(t, err)
			if !preview.IsTruncated || preview.Encoding != "UTF-8" || preview.Content != prefix || preview.Revision != "" {
				t.Fatalf("截断了多字节字符，预览编码 %s，字节数 %d", preview.Encoding, len(preview.Content))
			}
		}
		write(limit + "!")
		partial, err := read()
		requireFileSuccess(t, err)
		write(limit)
		if _, err := normalize(partial.Revision); err == nil {
			t.Fatal("截断预览不能授权转换同前缀的完整文件")
		}
		if !partial.IsTruncated || partial.Revision != "" || partial.Content != limit || partial.Size != maxTextPreviewBytes {
			t.Fatal("截断预览只能展示内容")
		}
		exact, err := read()
		requireFileSuccess(t, err)
		if exact.IsTruncated || exact.Content != limit || exact.Revision == "" {
			t.Fatal("恰好 512 KiB 的完整文件应能正常确认")
		}
		converted, err := normalize(exact.Revision)
		requireFileSuccess(t, err)
		if converted.Content != strings.ReplaceAll(limit, "\r\n", "\n") {
			t.Fatal("转换结果错误")
		}
	}
	t.Run("local", func(t *testing.T) {
		name := filepath.Join(t.TempDir(), "size.txt")
		check(t, func(s string) { writeTestFile(t, name, s, 0600) }, func() (filetext.Preview, error) { return files.ReadLocalFilePreview(name) }, func(rev string) (filetext.Preview, error) { return files.NormalizeLocalFileToLinux(name, rev) })
	})
	t.Run("sftp", func(t *testing.T) {
		sc, err := files.openTarget(host, id)
		requireFileSuccess(t, err)
		defer sc.Close()
		const name = "/size.txt"
		check(t, func(s string) { putTestFile(t, sc, name, s) }, func() (filetext.Preview, error) { return files.ReadFilePreview(host, name, id) }, func(rev string) (filetext.Preview, error) { return files.NormalizeFileToLinux(host, name, id, rev) })
	})
}
