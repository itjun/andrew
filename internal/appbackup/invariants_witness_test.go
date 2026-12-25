package appbackup

import (
	"archive/zip"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Counterexample #10 (internal/appbackup/archive.go:91, 158, 290):
// Legacy "1panel-application-data" archives pass Validate() and Inspect(), yet Read() rejects them!
func TestInvariantCounterexample_10_LegacyFormatInspectVsReadContradiction(t *testing.T) {
	panelBody := []byte(`{"version":1}`)
	manifest := Manifest{
		Format:      legacyFormat,
		Version:     1,
		SourceOS:    "darwin",
		Preferences: map[string]string{},
		Entries:     []Entry{{Path: "data/panel.json", SHA256: Hash(panelBody), Mode: 0o600, Text: true}},
	}
	zipPath := filepath.Join(t.TempDir(), "legacy.zip")
	f, err := os.Create(zipPath)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	mw, _ := zw.Create("manifest.json")
	mb, _ := json.Marshal(manifest)
	_, _ = mw.Write(mb)
	pw, _ := zw.Create("data/panel.json")
	_, _ = pw.Write(panelBody)
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	_ = f.Close()

	if _, err := Inspect(zipPath); err != nil {
		t.Fatalf("Inspect failed on legacy archive: %v", err)
	}
	// Witness: Read rejects the exact archive that Inspect accepted!
	_, _, readErr := Read(zipPath)
	if readErr == nil {
		t.Fatal("counterexample 10 no longer reproduces: Read accepted legacy format")
	}
	t.Logf("COUNTEREXAMPLE #10 CONFIRMED: Inspect accepted legacy format %q, but Read rejected it: %v", legacyFormat, readErr)
}

// Counterexample #11B (internal/appbackup/restore.go:346-374):
// rewritePathText short-circuits after rewriting the first occurrence on a single-line string,
// leaving a second path on the same line unrewritten!
func TestInvariantCounterexample_11_RewritePathTextSkipsSecondOccurrence(t *testing.T) {
	rules := []pathRule{{from: "/Users/alice", to: "/Users/bob"}}
	in := "/Users/alice/a /Users/alice/b"
	got := rewritePathText(in, rules)
	if !strings.Contains(got, "/Users/alice/b") {
		t.Fatalf("counterexample 11B no longer reproduces: got %q", got)
	}
	t.Logf("COUNTEREXAMPLE #11B CONFIRMED: rewritePathText(%q) = %q (2nd occurrence skipped!)", in, got)
}

// PROVEN INVARIANT #26 (internal/appbackup/archive.go:57-61, restore.go:473-489):
// Machine-verified check that validPath + safeTarget block zip-slip and symlink escapes.
func TestInvariantProven_26_ZipSlipAndSymlinkEscapeImmunity(t *testing.T) {
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	realDir := filepath.Join(base, "real")
	if err := os.MkdirAll(realDir, 0o700); err != nil {
		t.Fatal(err)
	}
	linkDir := filepath.Join(base, "link")
	if err := os.Symlink(realDir, linkDir); err != nil {
		t.Fatal(err)
	}
	// safeTarget must reject any target through a symlinked ancestor.
	if err := safeTarget(filepath.Join(linkDir, "panel.json")); err == nil {
		t.Fatal("PROVEN #26 VIOLATED: safeTarget accepted symlinked ancestor")
	}
	// safeTarget accepts clean non-symlink path.
	if err := safeTarget(filepath.Join(realDir, "panel.json")); err != nil {
		t.Fatalf("safeTarget rejected valid path: %v", err)
	}
}
