package panelsync

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"andrew/internal/panelstore"
)

// Counterexample #2 (internal/panelsync/sync.go:788-803):
// splitField splits on '=' inside ProxyCommand/SetEnv arguments, deleting '=' on Generate.
func TestInvariantCounterexample_02_PanelsyncSplitFieldCorruptsEquals(t *testing.T) {
	k, v, ok := splitField("ProxyCommand ssh -o StrictHostKeyChecking=no -W %h:%p bastion")
	if !ok || k != "ProxyCommand ssh -o StrictHostKeyChecking" || v != "no -W %h:%p bastion" {
		t.Fatalf("counterexample 2 no longer reproduces: k=%q v=%q ok=%v", k, v, ok)
	}
	t.Logf("COUNTEREXAMPLE #2 CONFIRMED: splitField corrupted ProxyCommand into key=%q val=%q", k, v)
}

// Counterexample #3 (internal/panelsync/sync.go:494-557):
// Unmanaged `Host *` before `# 1PANNEL-GENERATED` breaks Generate idempotence, duplicating
// `# 1PANNEL-GENERATED` and `# <group>` on every regeneration!
func TestInvariantCounterexample_03_GenerateNonIdempotentWithWildcardHost(t *testing.T) {
	initialConfig := strings.Join([]string{
		"Host *",
		"    ServerAliveInterval 60",
		"# 1PANNEL-GENERATED",
		"# prod",
		"Host web1",
		"    HostName 1.2.3.4",
		"",
	}, "\n")

	st := panelstore.State{
		Version: panelstore.CurrentVersion,
		Groups:  []panelstore.PanelGroup{{ID: "prod", Name: "prod"}},
		Hosts:   []panelstore.PanelHost{{Alias: "web1", HostName: "1.2.3.4", GroupID: "prod"}},
		ConfigLayout: panelstore.ConfigLayout{
			Files: []panelstore.ConfigFile{{Path: "config", Content: initialConfig, Mode: 0o600}},
		},
	}

	gen1, err := Generate(st)
	if err != nil {
		t.Fatal(err)
	}
	count1 := strings.Count(gen1.Files[0].Content, "# 1PANNEL-GENERATED")
	st.ConfigLayout.Files[0].Content = gen1.Files[0].Content
	gen2, err := Generate(st)
	if err != nil {
		t.Fatal(err)
	}
	count2 := strings.Count(gen2.Files[0].Content, "# 1PANNEL-GENERATED")

	if !(count1 >= 2 && count2 > count1) {
		t.Fatalf("counterexample 3 no longer reproduces: marker counts %d -> %d\n%s", count1, count2, gen2.Files[0].Content)
	}
	t.Logf("COUNTEREXAMPLE #3 CONFIRMED: # 1PANNEL-GENERATED marker grew unboundedly: 1 -> %d -> %d", count1, count2)
}

// Counterexample #4 (internal/panelsync/sync.go:242-258):
// readTree calls os.ReadFile before os.Stat/IsDir, so Include matching a directory fails with EISDIR.
func TestInvariantCounterexample_04_ReadTreeFailsOnIncludedDirectory(t *testing.T) {
	dir := t.TempDir()
	cfgD := filepath.Join(dir, "config.d")
	if err := os.MkdirAll(filepath.Join(cfgD, "archive"), 0o700); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(dir, "config")
	if err := os.WriteFile(cfgPath, []byte("Include "+filepath.ToSlash(cfgD)+"/*\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err := ReadTree(cfgPath)
	if err == nil {
		t.Fatal("counterexample 4 no longer reproduces: ReadTree succeeded with subdirectory in Include glob")
	}
	t.Logf("COUNTEREXAMPLE #4 CONFIRMED: ReadTree aborted on Included subdirectory: %v", err)
}

// Counterexample #5 (internal/panelsync/write.go:349-356, sync.go:757-763):
// External Include outside ~/.ssh causes CreateBackup to fail with "配置路径越界".
func TestInvariantCounterexample_05_ExternalIncludeBreaksCreateBackup(t *testing.T) {
	base := t.TempDir()
	sshDir := filepath.Join(base, ".ssh")
	extDir := filepath.Join(base, ".orbstack", "ssh")
	if err := os.MkdirAll(sshDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(extDir, 0o700); err != nil {
		t.Fatal(err)
	}
	extCfg := filepath.Join(extDir, "config")
	if err := os.WriteFile(extCfg, []byte("Host orb\n    HostName 127.0.0.1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	rootCfg := filepath.Join(sshDir, "config")
	if err := os.WriteFile(rootCfg, []byte("Include "+filepath.ToSlash(extCfg)+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	files, err := ReadTree(rootCfg)
	if err != nil {
		t.Fatal(err)
	}
	_, err = CreateBackup(filepath.Join(base, "backups"), rootCfg, panelstore.State{Version: 1}, files)
	if err == nil || !strings.Contains(err.Error(), "配置路径越界") {
		t.Fatalf("counterexample 5 no longer reproduces: err=%v", err)
	}
	t.Logf("COUNTEREXAMPLE #5 CONFIRMED: external Include blocked CreateBackup with: %v", err)
}
