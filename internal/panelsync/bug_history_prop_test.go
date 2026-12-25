package panelsync

import (
	"context"
	"fmt"
	mrand "math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"andrew/internal/panelstore"
)

func genPanelState(r *mrand.Rand) panelstore.State {
	nGroups := r.IntN(4)
	groups := make([]panelstore.PanelGroup, 0, nGroups)
	for g := 0; g < nGroups; g++ {
		id := fmt.Sprintf("grp-%d", g+1)
		groups = append(groups, panelstore.PanelGroup{
			ID:    id,
			Name:  id,
			Order: g,
		})
	}
	nHosts := 1 + r.IntN(8)
	hosts := make([]panelstore.PanelHost, 0, nHosts)
	for h := 0; h < nHosts; h++ {
		gid := ""
		if nGroups > 0 && r.IntN(3) != 0 {
			gid = groups[r.IntN(nGroups)].ID
		}
		port := "22"
		if r.IntN(2) == 1 {
			port = fmt.Sprintf("%d", 22+r.IntN(2000))
		}
		hosts = append(hosts, panelstore.PanelHost{
			Alias:    fmt.Sprintf("srv-%d", h+1),
			HostName: fmt.Sprintf("10.%d.%d.%d", r.IntN(255), r.IntN(255), 1+r.IntN(254)),
			User:     "deploy",
			Port:     port,
			GroupID:  gid,
			Order:    h,
		})
	}
	return panelstore.State{
		Version: panelstore.CurrentVersion,
		Groups:  groups,
		Hosts:   hosts,
	}
}

// Property test for commits 99eb663 & a233b81:
// ∀ valid PanelState:
//  1. Every generated file ends with at most a single '\n' (no trailing double newline).
//  2. Generate -> write -> Import -> Generate is idempotent (byte-for-byte identical)
//     and preserves every host's GroupID via "# <groupName>" sections.
func TestProp_GenerateCanonicalFormattingAndIdempotency_99eb663_a233b81(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(99, 663))
	for i := 0; i < 80; i++ {
		st := genPanelState(rng)
		gen1, err := Generate(st)
		if err != nil {
			t.Fatalf("trial %d: Generate failed: %v", i, err)
		}
		if len(gen1.Files) == 0 {
			t.Fatalf("trial %d: Generate returned 0 files", i)
		}
		for _, f := range gen1.Files {
			if strings.HasSuffix(f.Content, "\n\n") {
				t.Fatalf("trial %d: file %q has trailing blank line:\n%q", i, f.Path, f.Content)
			}
		}

		dir := t.TempDir()
		cfgPath := filepath.Join(dir, "config")
		for _, f := range gen1.Files {
			full := filepath.Join(dir, filepath.FromSlash(f.Path))
			if err := os.MkdirAll(filepath.Dir(full), 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(full, []byte(f.Content), 0o600); err != nil {
				t.Fatal(err)
			}
		}

		// Sync ConfigLayout on st, then verify CompareTree reports zero drift.
		stWithLayout := st
		stWithLayout.ConfigLayout.Files = make([]panelstore.ConfigFile, 0, len(gen1.Files))
		for _, f := range gen1.Files {
			stWithLayout.ConfigLayout.Files = append(stWithLayout.ConfigLayout.Files, panelstore.ConfigFile{
				Path: f.Path, Content: f.Content, Mode: f.Mode, SHA256: f.SHA256,
			})
		}
		for _, h := range st.Hosts {
			stWithLayout.ConfigLayout.ManagedHosts = append(stWithLayout.ConfigLayout.ManagedHosts, h.Alias)
		}

		imp, err := Import(context.Background(), cfgPath, stWithLayout)
		if err != nil {
			t.Fatalf("trial %d: Import failed: %v", i, err)
		}
		if imp.Diff.HasChanges() {
			t.Fatalf("trial %d: Import after Generate reported drift: %+v", i, imp.Diff)
		}

		// Verify GroupID round-trip for every host.
		wantGroup := map[string]string{}
		for _, h := range st.Hosts {
			wantGroup[h.Alias] = h.GroupID
		}
		for _, h := range imp.State.Hosts {
			if wantGroup[h.Alias] != h.GroupID {
				t.Fatalf("trial %d: host %q group mismatch after import: got %q want %q", i, h.Alias, h.GroupID, wantGroup[h.Alias])
			}
		}

		gen2, err := Generate(imp.State)
		if err != nil {
			t.Fatalf("trial %d: second Generate failed: %v", i, err)
		}
		if len(gen1.Files) != len(gen2.Files) {
			t.Fatalf("trial %d: file count changed on second Generate: %d vs %d", i, len(gen1.Files), len(gen2.Files))
		}
		for k := range gen1.Files {
			if gen1.Files[k].Path != gen2.Files[k].Path || gen1.Files[k].Content != gen2.Files[k].Content {
				t.Fatalf("trial %d: Generate not idempotent on %q\n--- gen1 ---\n%s\n--- gen2 ---\n%s",
					i, gen1.Files[k].Path, gen1.Files[k].Content, gen2.Files[k].Content)
			}
		}
	}
}
