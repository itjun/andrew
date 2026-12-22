package panelsync

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"andrew/internal/panelstore"
)

func TestReadTreeImportAndGenerateGroups(t *testing.T) {
	sshDir := t.TempDir()
	root := filepath.Join(sshDir, "config")
	groupDir := filepath.Join(sshDir, "config.d")
	if err := os.MkdirAll(groupDir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(root, []byte("Host *\n    ServerAliveInterval 30\nInclude ~/.ssh/config.d/*\n\nHost local\n    HostName 127.0.0.1\n    User me\n"), 0600); err != nil {
		t.Fatal(err)
	}
	// Includes using the real home are intentionally not followed in this
	// fixture; add a relative include to exercise tree loading deterministically.
	if err := os.WriteFile(root, []byte("Host *\n    ServerAliveInterval 30\nInclude config.d/*.conf\n\nHost local\n    HostName 127.0.0.1\n    User me\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(groupDir, "01-prod.conf"), []byte("Host prod\n    HostName 10.0.0.5\n    User root\n    IdentityFile ~/.ssh/id_ed25519\n"), 0600); err != nil {
		t.Fatal(err)
	}

	files, err := ReadTree(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 2 {
		t.Fatalf("files=%d, want 2", len(files))
	}
	result, err := Import(context.Background(), root, panelstore.State{Version: panelstore.CurrentVersion})
	if err != nil {
		t.Fatal(err)
	}
	if result.NeedsReview {
		t.Fatalf("unexpected conflicts: %#v", result.Diff.Conflicts)
	}
	if len(result.State.Hosts) != 2 {
		t.Fatalf("hosts=%d, want 2", len(result.State.Hosts))
	}
	for _, h := range result.State.Hosts {
		if h.Alias == "prod" && h.GroupID != "01-prod" {
			t.Fatalf("prod group=%q, want prod", h.GroupID)
		}
	}

	rendered, err := Generate(panelstore.State{
		Version: panelstore.CurrentVersion,
		Hosts: []panelstore.PanelHost{
			{Alias: "local", HostName: "127.0.0.1", User: "me"},
			{Alias: "prod", HostName: "10.0.0.5", User: "root", GroupID: "01-prod", Password: "do-not-render"},
		},
		Groups: []panelstore.PanelGroup{{ID: "01-prod", Name: "01-prod"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(rendered.Files) != 1 || !strings.Contains(rendered.Files[0].Content, "# 01-prod\nHost prod\n") {
		t.Fatalf("generated files=%v, want grouped hosts in config only", rendered.Files)
	}
	for _, f := range rendered.Files {
		if strings.Contains(f.Content, "do-not-render") {
			t.Fatalf("password leaked to %s", f.Path)
		}
	}
}

func TestCompareKeepsPasswordOnConfigEdit(t *testing.T) {
	root := filepath.Join(t.TempDir(), "config")
	if err := os.WriteFile(root, []byte("Host prod\n    HostName 10.0.0.2\n    User root\n"), 0600); err != nil {
		t.Fatal(err)
	}
	state := panelstore.State{
		Version:      panelstore.CurrentVersion,
		Hosts:        []panelstore.PanelHost{{Alias: "prod", HostName: "10.0.0.1", User: "root", Password: "secret"}},
		ConfigLayout: panelstore.ConfigLayout{Files: []panelstore.ConfigFile{{Path: "config", Content: "Host prod\n    HostName 10.0.0.1\n    User root\n", SHA256: panelstore.SHA256([]byte("Host prod\n    HostName 10.0.0.1\n    User root\n"))}}},
	}
	diff, err := Compare(context.Background(), root, state)
	if err != nil {
		t.Fatal(err)
	}
	if diff.Imported == nil || diff.Imported.Hosts[0].Password != "secret" {
		t.Fatalf("password was not preserved: %#v", diff.Imported)
	}
}

func TestCompareTreatsNilAndEmptyHostSlicesAsSame(t *testing.T) {
	root := filepath.Join(t.TempDir(), "config")
	content := "Host prod\n    HostName 10.0.0.2\n    User root\n"
	if err := os.WriteFile(root, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	state := panelstore.State{
		Version: panelstore.CurrentVersion,
		Hosts: []panelstore.PanelHost{{
			Alias: "prod", HostName: "10.0.0.2", User: "root", Port: "22",
			IdentityFiles: nil, ExtraOptions: nil,
		}},
		ConfigLayout: panelstore.ConfigLayout{Files: []panelstore.ConfigFile{{
			Path: "config", Content: content, SHA256: panelstore.SHA256([]byte(content)),
		}}},
	}
	diff, err := Compare(context.Background(), root, state)
	if err != nil {
		t.Fatal(err)
	}
	if diff.HasChanges() {
		t.Fatalf("nil and empty slices caused config drift: %#v", diff)
	}
}

func TestCompareFlagsSensitiveHostDeletionAndChangedMatchForReview(t *testing.T) {
	root := filepath.Join(t.TempDir(), "config")
	content := "Match host *.example\n    SetEnv PANEL=external\n"
	if err := os.WriteFile(root, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	state := panelstore.State{
		Version: panelstore.CurrentVersion,
		Hosts:   []panelstore.PanelHost{{Alias: "prod", HostName: "10.0.0.1", Password: "secret", Note: "keep", GroupID: "01-prod"}},
		Groups:  []panelstore.PanelGroup{{ID: "01-prod", Name: "01-prod"}},
		ConfigLayout: panelstore.ConfigLayout{Files: []panelstore.ConfigFile{{
			Path: "config", Content: "Host prod\n    HostName 10.0.0.1\n", SHA256: panelstore.SHA256([]byte("Host prod\n    HostName 10.0.0.1\n")),
		}}},
	}
	diff, err := Compare(context.Background(), root, state)
	if err != nil {
		t.Fatal(err)
	}
	if !diff.HasChanges() || len(diff.RemovedHosts) != 1 || len(diff.Conflicts) == 0 {
		t.Fatalf("expected deletion/match review, got %#v", diff)
	}
	if !strings.Contains(strings.Join(diff.Conflicts, "\n"), "Match") {
		t.Fatalf("expected Match conflict, got %#v", diff.Conflicts)
	}
}

func TestWriteBacksUpRawTreeAndReplacesGeneratedFiles(t *testing.T) {
	rootDir := t.TempDir()
	sshDir := filepath.Join(rootDir, ".ssh")
	if err := os.MkdirAll(filepath.Join(sshDir, "config.d"), 0700); err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(sshDir, "config")
	if err := os.WriteFile(root, []byte("Include config.d/*\n\n# keep me\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sshDir, "config.d", "old.conf"), []byte("Host old\n    HostName old.example\n"), 0600); err != nil {
		t.Fatal(err)
	}

	state := panelstore.State{
		Version: panelstore.CurrentVersion,
		Hosts:   []panelstore.PanelHost{{Alias: "prod", HostName: "10.0.0.8", User: "root", Password: "s3cret"}},
	}
	generation := GenerationResult{
		Files: []ConfigFile{
			{Path: "config", Content: "Include config.d/*\n\n# keep me\n", Mode: 0600},
			{Path: "config.d/prod.conf", Content: "# generated\nHost prod\n    HostName 10.0.0.8\n", Mode: 0600},
		},
		RemovedFiles: []string{"config.d/old.conf"},
	}
	written, err := Write(root, filepath.Join(rootDir, "backups"), state, generation)
	if err != nil {
		t.Fatal(err)
	}
	if written.BackupPath == "" {
		t.Fatal("expected backup path")
	}
	if _, err := os.Stat(filepath.Join(sshDir, "config.d", "old.conf")); !os.IsNotExist(err) {
		t.Fatalf("old generated file still exists: %v", err)
	}
	content, err := os.ReadFile(filepath.Join(sshDir, "config.d", "prod.conf"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(content), "s3cret") {
		t.Fatal("password leaked into generated config")
	}
	backupState, err := os.ReadFile(filepath.Join(written.BackupPath, "panel.json"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(backupState), "s3cret") {
		t.Fatal("backup did not retain Panel password")
	}
}

func TestGenerateRemovesRenamedManagedHostFromGeneratedTail(t *testing.T) {
	state := panelstore.State{
		Version: panelstore.CurrentVersion,
		Hosts:   []panelstore.PanelHost{{Alias: "new", HostName: "10.0.0.9", User: "root"}},
		ConfigLayout: panelstore.ConfigLayout{
			ManagedHosts: []string{"old"},
			Files:        []panelstore.ConfigFile{{Path: "config", Content: "# keep me\n# 1PANNEL-GENERATED\nHost old\n    HostName 10.0.0.8\n"}},
		},
	}
	generation, err := Generate(state)
	if err != nil {
		t.Fatal(err)
	}
	if len(generation.Files) != 1 {
		t.Fatalf("files=%d, want 1", len(generation.Files))
	}
	content := generation.Files[0].Content
	if strings.Contains(content, "Host old") || !strings.Contains(content, "Host new") || !strings.Contains(content, "keep me") {
		t.Fatalf("generated content did not replace managed tail: %q", content)
	}
}

func TestGenerateMergesLegacyGroupFilesIntoMainConfig(t *testing.T) {
	groupFile := "config.d/01-cdcp-main.conf"
	state := panelstore.State{
		Version: panelstore.CurrentVersion,
		Groups:  []panelstore.PanelGroup{{ID: "01-cdcp-main", Name: "01-cdcp-main", Order: 1}, {ID: "apps", Name: "apps", Order: 0}},
		Hosts: []panelstore.PanelHost{
			{Alias: "cdcp-gray", HostName: "198.51.100.70", User: "root", GroupID: "01-cdcp-main", IdentityFiles: []string{"~/.ssh/id_ed25519"}},
			{Alias: "cdcp-main", HostName: "10.0.0.1", User: "root", GroupID: "01-cdcp-main"},
			{Alias: "app", HostName: "10.0.0.2", User: "root", GroupID: "apps"},
			{Alias: "local", HostName: "127.0.0.1", User: "me"},
		},
		ConfigLayout: panelstore.ConfigLayout{
			ManagedHosts:   []string{"cdcp-beta", "cdcp-main"},
			GeneratedFiles: []string{"config", groupFile, "config.d/apps.conf"},
			Files: []panelstore.ConfigFile{
				{Path: "config", Content: "Include /opt/colima/ssh_config\n\n# 1PANNEL include\nInclude ~/.ssh/config.d/*\n"},
				{Path: groupFile, Content: "# 1PANNEL-GENERATED\nHost cdcp-beta\n    HostName 198.51.100.70\nHost cdcp-main\n    HostName 10.0.0.1\n"},
				{Path: "config.d/apps.conf", Content: "# 1PANNEL-GENERATED\nHost app\n    HostName 10.0.0.2\n"},
				{Path: "config.d/manual.conf", Content: "Host manual\n    HostName 10.0.0.9\n"},
			},
		},
	}
	generation, err := Generate(state)
	if err != nil {
		t.Fatal(err)
	}
	if len(generation.Files) != 1 || generation.Files[0].Path != "config" {
		t.Fatalf("generated files=%v, want only config", generation.Files)
	}
	if strings.Join(generation.RemovedFiles, ",") != "config.d/01-cdcp-main.conf,config.d/apps.conf" {
		t.Fatalf("removed=%v", generation.RemovedFiles)
	}
	content := generation.Files[0].Content
	if strings.Contains(content, "cdcp-beta") || !strings.Contains(content, "Include /opt/colima/ssh_config") {
		t.Fatalf("unexpected main config: %q", content)
	}
	if !strings.Contains(content, "Include ~/.ssh/config.d/*") {
		t.Fatalf("manual config.d file still needs the Include: %q", content)
	}
	want := "# 1PANNEL-GENERATED\nHost local\n    HostName 127.0.0.1\n    User me\n\n# apps\nHost app\n"
	if !strings.Contains(content, want) || strings.Index(content, "# apps") > strings.Index(content, "# 01-cdcp-main") {
		t.Fatalf("group sections are not ordered: %q", content)
	}

	for _, host := range parseHosts(content) {
		wantGroup := map[string]string{"local": "", "app": "apps", "cdcp-gray": "01-cdcp-main", "cdcp-main": "01-cdcp-main"}[host.Alias]
		if host.GroupID != wantGroup {
			t.Fatalf("host %s group=%q, want %q", host.Alias, host.GroupID, wantGroup)
		}
	}
}

func TestGenerateDropsLegacyIncludeWhenNoConfigDFilesRemain(t *testing.T) {
	state := panelstore.State{
		Version: panelstore.CurrentVersion,
		Groups:  []panelstore.PanelGroup{{ID: "apps", Name: "apps"}},
		Hosts:   []panelstore.PanelHost{{Alias: "app", HostName: "10.0.0.2", GroupID: "apps"}},
		ConfigLayout: panelstore.ConfigLayout{
			GeneratedFiles: []string{"config", "config.d/apps.conf"},
			Files: []panelstore.ConfigFile{
				{Path: "config", Content: "# keep\n\n# 1PANNEL include\nInclude ~/.ssh/config.d/*\n"},
				{Path: "config.d/apps.conf", Content: "# 1PANNEL-GENERATED\nHost app\n    HostName 10.0.0.2\n"},
			},
		},
	}
	generation, err := Generate(state)
	if err != nil {
		t.Fatal(err)
	}
	const want = "# keep\n# 1PANNEL-GENERATED\n# apps\nHost app\n    HostName 10.0.0.2\n"
	if got := generation.Files[0].Content; got != want {
		t.Fatalf("content=%q, want %q", got, want)
	}
}

func TestImportReadsGroupSectionsFromMainConfig(t *testing.T) {
	root := filepath.Join(t.TempDir(), "config")
	content := "# 1PANNEL-GENERATED\nHost local\n    HostName 127.0.0.1\n\n# prod\nHost web\n    HostName 10.0.0.5\n"
	if err := os.WriteFile(root, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	result, err := Import(context.Background(), root, panelstore.State{Version: panelstore.CurrentVersion})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.State.Groups) != 1 || result.State.Groups[0].ID != "prod" {
		t.Fatalf("groups=%v", result.State.Groups)
	}
	for _, host := range result.State.Hosts {
		if (host.Alias == "web") != (host.GroupID == "prod") {
			t.Fatalf("host %s group=%q", host.Alias, host.GroupID)
		}
	}
}

func TestGenerateIsIdempotentAndDoesNotAccumulateBlankLines(t *testing.T) {
	state := panelstore.State{
		Version: panelstore.CurrentVersion,
		Hosts: []panelstore.PanelHost{
			{Alias: "prod", HostName: "10.0.0.8", User: "root"},
			{Alias: "backup", HostName: "10.0.0.9", User: "root"},
			{Alias: "app", HostName: "10.0.0.10", User: "root", GroupID: "apps"},
			{Alias: "worker", HostName: "10.0.0.11", User: "root", GroupID: "apps"},
		},
		Groups: []panelstore.PanelGroup{{ID: "apps", Name: "apps"}},
		ConfigLayout: panelstore.ConfigLayout{Files: []panelstore.ConfigFile{
			{Path: "config", Content: "\n\n\n# 1PANNEL-GENERATED\nHost old\n    HostName 10.0.0.7\n\n"},
		}},
	}

	first, err := Generate(state)
	if err != nil {
		t.Fatal(err)
	}
	state.ConfigLayout.Files = []panelstore.ConfigFile{{Path: "config", Content: first.Files[0].Content}}
	second, err := Generate(state)
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Files) != 1 || len(second.Files) != 1 {
		t.Fatalf("generated files: first=%d, second=%d, want 1 each", len(first.Files), len(second.Files))
	}
	content := first.Files[0].Content
	if content != second.Files[0].Content {
		t.Fatalf("generation is not idempotent:\nfirst:\n%q\nsecond:\n%q", content, second.Files[0].Content)
	}
	if strings.HasPrefix(content, "\n") || !strings.HasSuffix(content, "\n") || strings.HasSuffix(content, "\n\n") || strings.Contains(content, "\n\n\n") {
		t.Fatalf("unexpected blank lines: %q", content)
	}
	if strings.Count(content, "\n\nHost ") != 2 || len(parseHosts(content)) != 4 {
		t.Fatalf("hosts are not separated by single blank lines: %q", content)
	}
}

func TestPortForwardRoundTrip(t *testing.T) {
	state := panelstore.State{
		Version: panelstore.CurrentVersion,
		Hosts: []panelstore.PanelHost{{
			Alias: "db", HostName: "10.0.0.8", User: "root",
			PortForwards: []panelstore.PortForward{
				{Kind: "localforward", Bind: "127.0.0.1", Port: "15432", Target: "10.0.0.8", TargetPort: "5432"},
				{Kind: "dynamicforward", Port: "1080"},
			},
		}},
	}
	generation, err := Generate(state)
	if err != nil {
		t.Fatal(err)
	}
	content := generation.Files[0].Content
	if !strings.Contains(content, "LocalForward 127.0.0.1:15432 10.0.0.8:5432") ||
		!strings.Contains(content, "DynamicForward 1080") {
		t.Fatalf("port forwarding was not rendered: %q", content)
	}
	parsed := parseHosts(content)
	if len(parsed) != 1 || len(parsed[0].PortForwards) != 2 {
		t.Fatalf("port forwarding was not parsed back: %#v", parsed)
	}
}

func TestWriteVerifiedWithIncludeGlob(t *testing.T) {
	dir := t.TempDir()
	root := filepath.Join(dir, "config")
	if err := os.WriteFile(root, []byte("Include config.d/*\n"), 0600); err != nil {
		t.Fatal(err)
	}
	reviewed, err := ReadTree(root)
	if err != nil {
		t.Fatal(err)
	}
	const restored = "Host demo\n  HostName demo.invalid\n"
	generation := GenerationResult{Files: []ConfigFile{{Path: "config.d/demo.conf", Content: restored}}}
	if _, err := WriteVerified(root, filepath.Join(dir, "backups"), panelstore.State{}, generation, reviewed, func() error { return nil }); err != nil {
		t.Fatal(err)
	}
	files, err := ReadTree(root)
	if err != nil || len(files) != 2 || files[1].Content != restored {
		t.Fatalf("restored Include tree is incorrect: %v", err)
	}
}

func TestWriteVerifiedPreservesUnreviewedFileOutsideInclude(t *testing.T) {
	dir := t.TempDir()
	root := filepath.Join(dir, "config")
	if err := os.WriteFile(root, []byte("# Include removed\n"), 0600); err != nil {
		t.Fatal(err)
	}
	reviewed, err := ReadTree(root)
	if err != nil {
		t.Fatal(err)
	}
	const content = "# Created after review\n"
	target := filepath.Join(dir, "demo.conf")
	if err := os.WriteFile(target, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	generation := GenerationResult{Files: []ConfigFile{{Path: "demo.conf", Content: "# Application's snapshot\n"}}}
	if _, err := WriteVerified(root, filepath.Join(dir, "backups"), panelstore.State{}, generation, reviewed, func() error { return nil }); err == nil || !strings.Contains(err.Error(), "已变化") {
		t.Fatalf("expected rejection of an unreviewed target: %v", err)
	}
	if contents, err := os.ReadFile(target); err != nil || string(contents) != content {
		t.Fatalf("the unreviewed target was modified: %v", err)
	}
}
