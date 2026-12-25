package app

import (
	"fmt"
	mrand "math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"andrew/internal/localsys"
	"andrew/internal/panelstore"
	"github.com/wailsapp/wails/v3/pkg/application"
)

const giB = uint64(1024 * 1024 * 1024)

// Property test for commit d196cbf:
// Local disk startup alert thresholds:
//  1. Partitions < 10 GiB are ALWAYS suppressed (even at 100% full / 0 avail).
//  2. Avail-bytes thresholds only trigger when Total >= 100 GiB.
//  3. Breaches are sorted worst-severity first (danger before warn).
func TestProp_LocalDiskAlertThresholds_d196cbf(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(196, 1))
	for i := 0; i < 200; i++ {
		n := 1 + rng.IntN(6)
		disks := make([]localsys.DiskInfo, 0, n)
		smallMounts := map[string]bool{}
		for j := 0; j < n; j++ {
			mount := fmt.Sprintf("/mnt/d%d", j)
			var total uint64
			switch rng.IntN(4) {
			case 0: // < 10 GiB (must always be suppressed)
				total = uint64(1+rng.IntN(9)) * giB
				smallMounts[mount] = true
			case 1: // [10 GiB, 100 GiB)
				total = uint64(10+rng.IntN(89)) * giB
			default: // >= 100 GiB
				total = uint64(100+rng.IntN(1000)) * giB
			}
			pct := float64(rng.IntN(101))
			avail := uint64(float64(total) * (100 - pct) / 100)
			used := total - avail
			disks = append(disks, localsys.DiskInfo{
				Kind:    "mount",
				Mount:   mount,
				Total:   total,
				Used:    used,
				Avail:   avail,
				Percent: pct,
			})
		}

		breaches := evaluateLocalDisk(disks)
		for k, b := range breaches {
			if smallMounts[b.Mount] {
				t.Fatalf("trial %d: small partition (<10GiB) %q was not suppressed: %+v", i, b.Mount, b)
			}
			if b.Total < 100*giB && b.Percent < 60 {
				t.Fatalf("trial %d: medium partition <100GiB triggered avail-only alarm: %+v", i, b)
			}
			if k > 0 && localDiskRank(breaches[k-1].Level) < localDiskRank(b.Level) {
				t.Fatalf("trial %d: breaches not sorted worst-first: %+v", i, breaches)
			}
		}
	}
}

// Property test for commits 01bbc24, bf6fa98, 8dc2aba:
//  1. validWindowBounds(w, h) <=> w >= 900 && h >= 700.
//  2. Disconnected/offscreen saved bounds fall back to primary screen.
//  3. windowBoundsForScreen always produces valid bounds strictly contained inside screen.
func TestProp_WindowBoundsAndMultiScreenRecovery_01bbc24_bf6fa98(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(1, 24))
	for i := 0; i < 200; i++ {
		w := rng.IntN(2500)
		h := rng.IntN(1800)
		if validWindowBounds(windowBounds{Width: w, Height: h}) != (w >= 900 && h >= 700) {
			t.Fatalf("trial %d: validWindowBounds(%d,%d) mismatch", i, w, h)
		}

		primaryRect := application.Rect{X: 0, Y: 0, Width: 1440 + rng.IntN(1500), Height: 900 + rng.IntN(900)}
		secondaryRect := application.Rect{X: -1920, Y: 0, Width: 1920, Height: 1080}
		primary := &application.Screen{Bounds: primaryRect, WorkArea: primaryRect}
		secondary := &application.Screen{Bounds: secondaryRect, WorkArea: secondaryRect}
		screens := []*application.Screen{primary, secondary}

		// Far-offscreen bounds (disconnected monitor) MUST recover to primary.
		offscreen := windowBounds{X: 8000 + rng.IntN(2000), Y: 5000, Width: 1200, Height: 800}
		picked := screenForSavedBounds(screens, primary, offscreen, true)
		if picked != primary {
			t.Fatalf("trial %d: offscreen bounds did not recover to primary screen", i)
		}

		// Contained placement on primary & secondary screens.
		for _, scr := range screens {
			b, ok := windowBoundsForScreen(scr)
			if !ok || !validWindowBounds(b) {
				t.Fatalf("trial %d: windowBoundsForScreen invalid: %+v ok=%v", i, b, ok)
			}
			wa := scr.WorkArea
			if b.X < wa.X || b.Y < wa.Y || b.X+b.Width > wa.X+wa.Width || b.Y+b.Height > wa.Y+wa.Height {
				t.Fatalf("trial %d: placed window %+v escapes screen work area %+v", i, b, wa)
			}
		}
	}
}

// Property test for commit 9966770:
// When terminalID != "", chooseListedTerminal returns terminalID verbatim (never silently falling back).
func TestProp_ChooseListedTerminalNoSilentFallback_9966770(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(9966, 770))
	apps := []TerminalApp{
		{ID: "terminal", Name: "Terminal"},
		{ID: "iterm2", Name: "iTerm2"},
		{ID: "warp", Name: "Warp"},
	}
	for i := 0; i < 100; i++ {
		explicit := fmt.Sprintf("custom-term-%d", rng.IntN(1000))
		subset := apps[:1+rng.IntN(len(apps))]
		if got := chooseListedTerminal(subset, explicit, "terminal"); got != explicit {
			t.Fatalf("trial %d: explicit %q silently fell back to %q", i, explicit, got)
		}
		// Empty explicit choice picks fallback if present, else first listed.
		gotDefault := chooseListedTerminal(subset, "", "terminal")
		if gotDefault != "terminal" {
			t.Fatalf("trial %d: empty choice got %q, want terminal", i, gotDefault)
		}
	}
}

// Property test for commit 69e79d5:
// saveDialogInitialName never returns path separators, ".", or "..", and preserves clean basenames.
func TestProp_SaveDialogInitialNameSanitization_69e79d5(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(69, 79))
	for i := 0; i < 150; i++ {
		base := fmt.Sprintf("nginx-logs-%d.tar.zst", rng.IntN(9999))
		full := fmt.Sprintf("/tmp/sub%d/%s", rng.IntN(10), base)
		got := saveDialogInitialName(full)
		if got != base {
			t.Fatalf("trial %d: saveDialogInitialName(%q) = %q, want %q", i, full, got, base)
		}
		if strings.ContainsAny(got, `/\`) || got == "." || got == ".." {
			t.Fatalf("trial %d: unsafe initial name %q", i, got)
		}
	}
	for _, weird := range []string{"", ".", ".."} {
		got := saveDialogInitialName(weird)
		if strings.ContainsAny(got, `/\`) || got == "." || got == ".." {
			t.Fatalf("weird input %q produced unsafe %q", weird, got)
		}
	}
}

// Property test for commit 9d2f6fd:
// ListLocalDir always returns canonical absolute paths for every FileEntry, even when given relative dirs.
func TestProp_ListLocalDirAlwaysAbsPaths_9d2f6fd(t *testing.T) {
	dir := t.TempDir()
	for i := 0; i < 10; i++ {
		if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("f-%d.txt", i)), []byte("ok"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	wd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(wd) })
	if err := os.Chdir(dir); err != nil {
		t.Fatal(err)
	}
	f := (*Files)(&App{})
	for _, rel := range []string{".", "./"} {
		entries, err := f.ListLocalDir(rel)
		if err != nil {
			t.Fatalf("ListLocalDir(%q) failed: %v", rel, err)
		}
		if len(entries) != 10 {
			t.Fatalf("ListLocalDir(%q) got %d entries, want 10", rel, len(entries))
		}
		for _, e := range entries {
			if !filepath.IsAbs(e.Path) {
				t.Fatalf("ListLocalDir(%q) returned relative path %q", rel, e.Path)
			}
		}
	}
}

// Property test for commit fc7a357:
// Application backup succeeds even when Panel hosts reference missing SSH IdentityFiles,
// accurately counting unique missing references in Manifest.MissingSSHFiles.
func TestProp_BackupMissingSSHRefsResilience_fc7a357(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(7, 357))
	for i := 0; i < 10; i++ {
		home := t.TempDir()
		a := newBackupTestApp(t, home)
		missingCount := 1 + rng.IntN(4)
		presentKey := filepath.Join(home, ".ssh", "id_present")
		if err := os.MkdirAll(filepath.Dir(presentKey), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(presentKey, []byte("PRIVATE KEY"), 0o600); err != nil {
			t.Fatal(err)
		}
		keys := []string{presentKey}
		for m := 0; m < missingCount; m++ {
			keys = append(keys, filepath.Join(home, ".ssh", fmt.Sprintf("id_missing_%d", m)))
		}
		// Duplicate one missing key to verify deduplication.
		keys = append(keys, keys[1])
		if err := a.panelStore.Update(func(st *panelstore.State) error {
			st.Hosts = []panelstore.PanelHost{{
				Alias: "h1", HostName: "10.0.0.1", User: "root", IdentityFiles: keys,
			}}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		out := filepath.Join(t.TempDir(), fmt.Sprintf("bak-%d.zip", i))
		created, err := (*Backup)(a).BackupApplicationData(out, map[string]string{})
		if err != nil {
			t.Fatalf("trial %d: BackupApplicationData failed with missing SSH keys: %v", i, err)
		}
		if created.MissingSSHFiles != missingCount {
			t.Fatalf("trial %d: MissingSSHFiles=%d, want %d", i, created.MissingSSHFiles, missingCount)
		}
	}
}
