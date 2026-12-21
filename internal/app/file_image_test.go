package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReadLocalFileImage(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "a.png")
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
	if err := os.WriteFile(path, png, 0o644); err != nil {
		t.Fatal(err)
	}
	img, err := (*Files)(nil).ReadLocalFileImage(path)
	if err != nil {
		t.Fatal(err)
	}
	if img.Name != "a.png" || img.Mime != "image/png" || img.Size != len(png) {
		t.Fatalf("image=%+v", img)
	}
	if !strings.HasPrefix(img.DataURL, "data:image/png;base64,") {
		t.Fatalf("dataUrl=%q", img.DataURL)
	}
}

func TestBuildImagePreviewRejects(t *testing.T) {
	if _, err := buildImagePreview("/x/a.txt", "a.txt", []byte("hello")); err == nil {
		t.Fatal("expected non-image rejection")
	}
	big := make([]byte, maxImagePreviewBytes+1)
	if _, err := buildImagePreview("/x/a.png", "a.png", big); err == nil {
		t.Fatal("expected size rejection")
	}
}
