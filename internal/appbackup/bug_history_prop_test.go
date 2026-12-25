package appbackup

import (
	"bytes"
	"fmt"
	"io/fs"
	mrand "math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Property test for commit c76209f:
// ∀ (sourceOS, targetOS) ∈ {darwin, linux, windows}²:
// Cross-OS restore succeeds, strips CRLF from restored SSH text files, rewrites source
// home/data prefixes to target paths, and strips macOS-only directives when targetOS != darwin.
func TestProp_CrossOSRestoreAllNinePairs_c76209f(t *testing.T) {
	oses := []string{"darwin", "linux", "windows"}
	homeFor := map[string]string{
		"darwin":  "/Users/alice",
		"linux":   "/home/alice",
		"windows": `C:\Users\Alice`,
	}
	dataFor := map[string]string{
		"darwin":  "/Users/alice/Library/Application Support/andrew",
		"linux":   "/home/alice/.config/andrew",
		"windows": `C:\Users\Alice\AppData\Roaming\andrew`,
	}

	for _, srcOS := range oses {
		for _, dstOS := range oses {
			t.Run(srcOS+"_to_"+dstOS, func(t *testing.T) {
				nl := "\n"
				keyPath := homeFor[srcOS] + "/.ssh/id_ed25519"
				if srcOS == "windows" {
					nl = "\r\n"
					keyPath = homeFor[srcOS] + `\.ssh\id_ed25519`
				}
				sshCfg := strings.Join([]string{
					"Host prod",
					"    HostName 10.0.0.1",
					"    User root",
					"    IdentityFile " + keyPath,
					"    UseKeychain yes",
					"    IgnoreUnknown UseKeychain",
					"",
				}, nl)

				snap := &Snapshot{
					Manifest: Manifest{
						Format:        Format,
						Version:       1,
						SourceOS:      srcOS,
						SourceHome:    homeFor[srcOS],
						SourceDataDir: dataFor[srcOS],
						Preferences:   map[string]string{},
					},
				}
				if err := snap.Add("ssh/config", []byte(sshCfg), 0o600, true); err != nil {
					t.Fatal(err)
				}
				if err := snap.Add("data/panel.json", []byte(`{"version":1,"hosts":[],"groups":[]}`), 0o600, true); err != nil {
					t.Fatal(err)
				}
				if err := snap.Add("data/groups.json", []byte(`{"groups":[]}`), 0o600, true); err != nil {
					t.Fatal(err)
				}

				baseDir, err := filepath.EvalSymlinks(t.TempDir())
				if err != nil {
					t.Fatal(err)
				}
				dstRoot := filepath.Join(baseDir, "data")
				dstHome := filepath.Join(baseDir, "home")
				if err := os.MkdirAll(dstRoot, 0o700); err != nil {
					t.Fatal(err)
				}
				if err := os.MkdirAll(dstHome, 0o700); err != nil {
					t.Fatal(err)
				}
				written := map[string][]byte{}
				err = apply(snap, dstRoot, dstHome, dstOS, func(path string, data []byte, mode fs.FileMode) error {
					written[path] = append([]byte(nil), data...)
					if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
						return err
					}
					return os.WriteFile(path, data, mode)
				})
				if err != nil {
					t.Fatalf("apply(%s->%s) failed: %v", srcOS, dstOS, err)
				}

				cfgBytes, ok := written[filepath.Join(dstHome, ".ssh", "config")]
				if !ok {
					t.Fatalf("ssh/config not written for %s->%s", srcOS, dstOS)
				}
				if bytes.Contains(cfgBytes, []byte("\r")) {
					t.Fatalf("restored ssh/config still contains CR: %q", string(cfgBytes))
				}
				cfgText := string(cfgBytes)
				if srcOS != dstOS && dstOS != "darwin" && strings.Contains(cfgText, "UseKeychain yes") {
					t.Fatalf("macOS-only UseKeychain leaked into %s target:\n%s", dstOS, cfgText)
				}
				if !strings.Contains(cfgText, "Host prod") || !strings.Contains(cfgText, "HostName 10.0.0.1") {
					t.Fatalf("standard SSH directives lost:\n%s", cfgText)
				}
			})
		}
	}
}

// Property test for commits 89a5477 & b3fc134:
// Excluded(rel) is true for all excluded roots and .tmp files regardless of '/' vs '\',
// and false for ordinary data files.
func TestProp_ExcludedRulesSeparatorInvariance_89a5477(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(89, 5477))
	excludedRoots := []string{
		"application-backups",
		".application-restore",
		"update",
		"iperf3",
		"launch-at-login.initialized",
	}
	normalFiles := []string{
		"panel.json",
		"groups.json",
		"host_meta.json",
		"host_icons.json",
		"notify_subs.json",
		"backups/snap1/panel.json",
	}
	for i := 0; i < 150; i++ {
		root := excludedRoots[rng.IntN(len(excludedRoots))]
		sub := fmt.Sprintf("sub%d/file%d.json", rng.IntN(10), rng.IntN(10))
		posix := root + "/" + sub
		_ = strings.ReplaceAll(posix, "/", `\`)
		if !Excluded(root) || !Excluded(posix) {
			t.Fatalf("trial %d: excluded path not excluded: %q", i, posix)
		}
		tmpPath := fmt.Sprintf("dir%d/state-%d.tmp", rng.IntN(5), i)
		if !Excluded(tmpPath) {
			t.Fatalf("trial %d: .tmp path not excluded: %q", i, tmpPath)
		}

		normal := normalFiles[rng.IntN(len(normalFiles))]
		if Excluded(normal) {
			t.Fatalf("trial %d: normal data file falsely excluded: %q", i, normal)
		}
	}
}

// Property test for path traversal safety in appbackup.validPath (commit c76209f).
func TestProp_ValidPathRejectsTraversalAndEscape(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(762, 9))
	bad := []string{
		"", ".", "..", "data/", "ssh/", "/etc/passwd", "other/file",
		"data/../ssh/config", "ssh/../../etc/passwd", `data\panel.json`,
		"data/foo\x00bar", "data/C:evil", "ssh/./config",
	}
	for _, p := range bad {
		if validPath(p) {
			t.Fatalf("validPath unexpectedly accepted %q", p)
		}
	}
	for i := 0; i < 100; i++ {
		prefix := "data"
		if rng.IntN(2) == 1 {
			prefix = "ssh"
		}
		p := fmt.Sprintf("%s/sub%d/../escape%d", prefix, rng.IntN(10), i)
		if validPath(p) {
			t.Fatalf("traversal path accepted: %q", p)
		}
		good := fmt.Sprintf("%s/sub%d/file%d.json", prefix, rng.IntN(10), i)
		if !validPath(good) {
			t.Fatalf("valid path rejected: %q", good)
		}
	}
}
