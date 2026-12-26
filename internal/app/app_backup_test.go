package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"andrew/internal/panelstore"
	"andrew/internal/portable"
	"andrew/internal/sshd"
)

func newBackupTestApp(t *testing.T, home string) *App {
	t.Helper()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	store, err := panelstore.NewStoreAt(filepath.Join(home, "data", "panel.json"))
	if err != nil {
		t.Fatal(err)
	}
	return &App{panelStore: store, sshMgr: sshd.NewManager()}
}

func writeTestFile(t *testing.T, path, content string, perm os.FileMode) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), perm); err != nil {
		t.Fatal(err)
	}
}

func TestDefaultMigrationFilename(t *testing.T) {
	name := defaultMigrationFilename()
	if !strings.HasPrefix(name, "andrew-backup-") || !strings.HasSuffix(name, ".zip") {
		t.Fatalf("filename = %q", name)
	}
	stamp := strings.TrimSuffix(strings.TrimPrefix(name, "andrew-backup-"), ".zip")
	if _, err := time.Parse("20060102-1504", stamp); err != nil {
		t.Fatalf("stamp %q: %v", stamp, err)
	}
}

func TestBuildPortableArchiveNormalizesKeys(t *testing.T) {
	home := t.TempDir()
	writeTestFile(t, filepath.Join(home, ".ssh", "id_work"), "WORK", 0600)
	writeTestFile(t, filepath.Join(home, ".ssh", "id_work.pub"), "WORK.pub", 0644)
	outside := filepath.Join(t.TempDir(), "deploy.pem")
	writeTestFile(t, outside, "DEPLOY", 0600)

	state := panelstore.State{
		Hosts: []panelstore.PanelHost{
			{Alias: "web", HostName: "10.0.0.1", Password: "pw", IdentityFiles: []string{filepath.Join(home, ".ssh", "id_work"), outside, "~/.ssh/missing"}},
			{Alias: "github.com", HostName: "github.com", User: "git"},
		},
		Groups: []panelstore.PanelGroup{{ID: "prod", Name: "prod"}},
	}
	arc := buildPortableArchive(state, home)
	if len(arc.Manifest.Hosts) != 1 {
		t.Fatalf("git host should be excluded: %+v", arc.Manifest.Hosts)
	}
	got := arc.Manifest.Hosts[0]
	want := []string{"~/.ssh/id_work", "~/.ssh/andrew-keys/deploy.pem", "~/.ssh/missing"}
	if strings.Join(got.IdentityFiles, ",") != strings.Join(want, ",") || got.Password != "pw" {
		t.Fatalf("identity files=%v password=%q", got.IdentityFiles, got.Password)
	}
	if string(arc.Keys["keys/.ssh/id_work"]) != "WORK" || string(arc.Keys["keys/.ssh/id_work.pub"]) != "WORK.pub" ||
		string(arc.Keys["keys/.ssh/andrew-keys/deploy.pem"]) != "DEPLOY" {
		t.Fatalf("keys not packed: %v", arc.Manifest.Keys)
	}
}

func TestPlanRestoreRenamesConflictingKey(t *testing.T) {
	home := t.TempDir()
	writeTestFile(t, filepath.Join(home, ".ssh", "id_work"), "LOCAL", 0600)
	arc := &portable.Archive{Manifest: portable.Manifest{Hosts: []panelstore.PanelHost{{
		Alias: "web", IdentityFiles: []string{"~/.ssh/id_work"},
		ExtraOptions: []panelstore.SSHOption{{Key: "UseKeychain", Value: "yes"}},
	}}}}
	if _, err := arc.AddKey(".ssh/id_work", []byte("REMOTE"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := arc.AddKey(".ssh/id_work.pub", []byte("REMOTE.pub"), 0644); err != nil {
		t.Fatal(err)
	}
	plan, err := planRestore(arc, home, "linux")
	if err != nil {
		t.Fatal(err)
	}
	identity := plan.hosts[0].IdentityFiles[0]
	if !strings.HasPrefix(identity, "~/.ssh/id_work.andrew-") {
		t.Fatalf("identity not renamed: %s", identity)
	}
	if len(plan.keys) != 2 || plan.keys[1].display != identity+".pub" {
		t.Fatalf("key writes: %+v", plan.keys)
	}
	if len(plan.dropped) != 1 || len(plan.hosts[0].ExtraOptions) != 0 {
		t.Fatalf("UseKeychain not dropped on linux: %v", plan.dropped)
	}
}

func TestMergeRestoreKeepsLocalAndFixesGroups(t *testing.T) {
	current := panelstore.State{
		Hosts:  []panelstore.PanelHost{{Alias: "web", HostName: "old", Password: "local"}},
		Groups: []panelstore.PanelGroup{{ID: "prod", Name: "prod"}},
	}
	plan := &restorePlan{
		hosts: []panelstore.PanelHost{
			{Alias: "web", HostName: "new", GroupID: "prod"},
			{Alias: "db", HostName: "10.0.0.2", GroupID: "missing"},
		},
		groups: []panelstore.PanelGroup{{ID: "prod", Name: "prod", ParentID: "ghost"}, {ID: "a", Name: "a", ParentID: "b"}, {ID: "b", Name: "b", ParentID: "a"}},
	}
	res := &ImportResult{}
	skip := mergeRestore(current, plan, false, res)
	if current.Hosts[0].HostName != "old" || skip.Hosts[0].HostName != "old" || len(res.Skipped) != 1 || len(res.Added) != 1 {
		t.Fatalf("skip mode: %+v %+v", skip.Hosts, res)
	}
	if skip.Hosts[1].GroupID != "" {
		t.Fatalf("missing group should be cleared: %+v", skip.Hosts[1])
	}
	res = &ImportResult{}
	over := mergeRestore(current, plan, true, res)
	if over.Hosts[0].HostName != "new" || over.Hosts[0].Password != "local" || len(res.Overwritten) != 1 {
		t.Fatalf("overwrite mode: %+v", over.Hosts[0])
	}
	if current.Hosts[0].HostName != "old" {
		t.Fatal("merge must not mutate the rollback snapshot")
	}
	for _, g := range over.Groups {
		if g.ParentID == "ghost" {
			t.Fatal("dangling parent kept")
		}
	}
	if over.Groups[1].ParentID != "" && over.Groups[2].ParentID != "" {
		t.Fatalf("parent cycle kept: %+v", over.Groups)
	}
}

func TestBackupRoundTripAcrossHomes(t *testing.T) {
	if _, err := exec.LookPath("ssh"); err != nil {
		t.Skip("ssh 不可用")
	}
	srcHome := t.TempDir()
	src := newBackupTestApp(t, srcHome)
	writeTestFile(t, filepath.Join(srcHome, ".ssh", "id_work"), "WORK-KEY", 0600)
	writeTestFile(t, filepath.Join(srcHome, ".ssh", "known_hosts"), "10.0.0.1 ssh-ed25519 AAAA\n", 0600)
	if err := src.panelStore.Replace(panelstore.State{
		Hosts: []panelstore.PanelHost{{
			Alias: "web", HostName: "10.0.0.1", User: "root", Password: "pw",
			IdentityFiles: []string{filepath.Join(srcHome, ".ssh", "id_work")}, GroupID: "prod",
		}},
		Groups: []panelstore.PanelGroup{{ID: "prod", Name: "prod"}},
	}); err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(t.TempDir(), "backup")
	msg, err := (*Backup)(src).ExportBackup(out)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(msg, "1 台主机") {
		t.Fatalf("summary: %s", msg)
	}
	zipPath := out + ".zip"

	dstHome := t.TempDir()
	dst := newBackupTestApp(t, dstHome)
	writeTestFile(t, filepath.Join(dstHome, ".ssh", "id_work"), "OTHER-KEY", 0600)
	preview, err := (*Backup)(dst).PreviewBackup(zipPath)
	if err != nil {
		t.Fatal(err)
	}
	if preview.Hosts != 1 || !preview.IncludesPasswords || len(preview.KeyRenames) != 1 || !preview.KnownHosts {
		t.Fatalf("preview: %+v", preview)
	}
	res, err := (*Backup)(dst).RestoreBackup(zipPath, false, preview.Fingerprint)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Added) != 1 || res.Keys != 1 || res.KnownHosts != 1 {
		t.Fatalf("result: %+v", res)
	}
	host, ok := dst.panelStore.GetHost("web")
	if !ok || host.Password != "pw" || host.GroupID != "prod" {
		t.Fatalf("restored host: %+v", host)
	}
	rel, ok := portable.RelFromTilde(host.IdentityFiles[0])
	if !ok || !strings.HasPrefix(rel, ".ssh/id_work.andrew-") {
		t.Fatalf("identity: %v", host.IdentityFiles)
	}
	if b, err := os.ReadFile(filepath.Join(dstHome, filepath.FromSlash(rel))); err != nil || string(b) != "WORK-KEY" {
		t.Fatalf("key file: %q %v", b, err)
	}
	if b, _ := os.ReadFile(filepath.Join(dstHome, ".ssh", "id_work")); string(b) != "OTHER-KEY" {
		t.Fatal("local key overwritten")
	}
	config, err := os.ReadFile(filepath.Join(dstHome, ".ssh", "config"))
	if err != nil || !strings.Contains(string(config), "# prod\nHost web") || strings.Contains(string(config), srcHome) {
		t.Fatalf("generated config: %s %v", config, err)
	}
}

func TestRestoreRequiresReviewedMigration(t *testing.T) {
	for _, format := range []string{"zip", "json"} {
		t.Run(format, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "hosts."+format)
			write := func(name string) {
				if format == "json" {
					writeTestFile(t, path, `{"version":1,"hosts":[{"name":"`+name+`","hostName":"example.invalid","user":"user","port":"22"}]}`, 0600)
					return
				}
				arc := &portable.Archive{Manifest: portable.Manifest{Hosts: []panelstore.PanelHost{
					{Alias: name, HostName: "example.invalid", User: "user"},
				}}}
				if err := portable.Write(path, arc); err != nil {
					t.Fatal(err)
				}
			}
			home := t.TempDir()
			a := newBackupTestApp(t, home)
			b := (*Backup)(a)
			write("reviewed")
			preview, err := b.PreviewBackup(path)
			if err != nil || len(preview.NewHosts) != 1 || preview.NewHosts[0] != "reviewed" {
				t.Fatalf("预览失败: %v", err)
			}
			write("changed")
			if _, err := b.RestoreBackup(path, false, preview.Fingerprint); err == nil {
				t.Fatal("不应导入预览后被替换的主机")
			}
			if len(a.panelStore.Snapshot().Hosts) != 0 {
				t.Fatal("拒绝恢复时不应写入主机")
			}
			if _, err := os.Stat(filepath.Join(home, ".ssh", "config")); !os.IsNotExist(err) {
				t.Fatal("拒绝恢复时不应写入 SSH 配置")
			}
		})
	}
}

func TestRestoreRejectsChangedConflicts(t *testing.T) {
	a := newBackupTestApp(t, t.TempDir())
	b := (*Backup)(a)
	path := filepath.Join(t.TempDir(), "hosts.json")
	writeTestFile(t, path, `{"version":1,"hosts":[{"name":"web","hostName":"new.invalid","user":"user","port":"22"}]}`, 0600)
	preview, err := b.PreviewBackup(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, server := range []string{"first.invalid", "second.invalid"} {
		if err := a.panelStore.Replace(panelstore.State{Hosts: []panelstore.PanelHost{{Alias: "web", HostName: server, User: "user"}}}); err != nil {
			t.Fatal(err)
		}
		if _, err := a.generatePanelConfigLocked([]string{}, true); err != nil {
			t.Fatal(err)
		}
		if _, err := b.RestoreBackup(path, true, preview.Fingerprint); err == nil {
			t.Fatal("不能用旧的覆盖选择写入新出现或已被改动的主机")
		}
		if host, ok := a.panelStore.GetHost("web"); !ok || host.HostName != server {
			t.Fatal("已变动的主机被覆盖")
		}
		preview, err = b.PreviewBackup(path)
		if err != nil {
			t.Fatal(err)
		}
	}
	if _, err := b.RestoreBackup(path, true, ""); err == nil {
		t.Fatal("缺少预览指纹时必须拒绝恢复")
	}
	if _, err := b.RestoreBackup(path, true, preview.Fingerprint); err != nil {
		t.Fatal(err)
	}
	if host, ok := a.panelStore.GetHost("web"); !ok || host.HostName != "new.invalid" {
		t.Fatal("重新预览后应能正常覆盖")
	}
}

func TestRestorePreviewTracksOnlyAffectedGroups(t *testing.T) {
	a := newBackupTestApp(t, t.TempDir())
	b := (*Backup)(a)
	path := filepath.Join(t.TempDir(), "hosts.json")
	writeTestFile(t, path, `{"version":1,"groups":[{"id":"dev","name":"dev","hosts":["web"]}],"hosts":[{"name":"web","hostName":"new.invalid","groupId":"dev","user":"user","port":"22"}]}`, 0600)
	state := panelstore.State{Groups: []panelstore.PanelGroup{{ID: "dev", Name: "dev"}}}
	save := func() {
		t.Helper()
		if err := a.panelStore.Replace(state); err != nil {
			t.Fatal(err)
		}
	}
	save()
	preview, err := b.PreviewBackup(path)
	if err != nil {
		t.Fatal(err)
	}
	state.Groups = append(state.Groups, panelstore.PanelGroup{ID: "other", Name: "other"})
	save()
	again, err := b.PreviewBackup(path)
	if err != nil || again.Fingerprint != preview.Fingerprint {
		t.Fatalf("无关分组不应干扰预览: %v", err)
	}
	state.Groups[0].Order = 3
	save()
	if _, err := b.RestoreBackup(path, true, preview.Fingerprint); err == nil || !strings.Contains(err.Error(), "重新预览") {
		t.Fatalf("覆盖前需要重新确认已经变更的分组: %v", err)
	}
	if current := a.panelStore.Snapshot(); current.Groups[0].Order != 3 || len(current.Hosts) != 0 {
		t.Fatal("已撤回的恢复不应改动本机分组或主机")
	}
}

func TestRestoreNeverClobbersKeyDestination(t *testing.T) {
	home := t.TempDir()
	const rel = ".ssh/id_work"
	arc := &portable.Archive{}
	if _, err := arc.AddKey(rel, []byte("incoming"), 0600); err != nil {
		t.Fatal(err)
	}
	writeTestFile(t, filepath.Join(home, rel), "local", 0600)
	plan, err := planRestore(arc, home, "linux")
	if err != nil || len(plan.keys) != 1 {
		t.Fatalf("同名密钥应另存: %v", err)
	}
	key := plan.keys[0]
	writeTestFile(t, key.dest, "other", 0600)
	if _, err := planRestore(arc, home, "linux"); err == nil {
		t.Error("另存路径已经有其他密钥，恢复计划应停止")
	}
	if err := writeKeyFile(key.dest, key.content); err == nil {
		t.Error("写入计划生成后出现的文件不能被覆盖")
	}
	if got, err := os.ReadFile(key.dest); err != nil || string(got) != "other" {
		t.Error("本机密钥应保持原样")
	}
}

func TestRestoreLegacyJSON(t *testing.T) {
	if _, err := exec.LookPath("ssh"); err != nil {
		t.Skip("ssh 不可用")
	}
	home := t.TempDir()
	a := newBackupTestApp(t, home)
	legacy := filepath.Join(t.TempDir(), "serverpanel-backup.json")
	writeTestFile(t, legacy, `{"version":1,"exportedAt":1,
		"hosts":[{"name":"old","hostName":"10.0.0.9","user":"root","port":"22","identityFile":"/Users/x/.ssh/id_rsa","password":"pw"}],
		"groups":[{"id":"g_1","name":"dev","order":0,"hosts":["old"]}]}`, 0600)
	preview, err := (*Backup)(a).PreviewBackup(legacy)
	if err != nil {
		t.Fatal(err)
	}
	res, err := (*Backup)(a).RestoreBackup(legacy, false, preview.Fingerprint)
	if err != nil {
		t.Fatal(err)
	}
	host, ok := a.panelStore.GetHost("old")
	if len(res.Added) != 1 || !ok || host.GroupID != "dev" || host.Password != "pw" || host.IdentityFiles[0] != "~/.ssh/id_rsa" {
		t.Fatalf("legacy restore: %+v %+v", res, host)
	}
}

func TestLoadBackupRejectsForeignFiles(t *testing.T) {
	dir := t.TempDir()
	notJSON := filepath.Join(dir, "x.json")
	writeTestFile(t, notJSON, `{"hello":1}`, 0600)
	if _, _, _, err := loadBackup(notJSON); err == nil {
		t.Fatal("expected rejection")
	}
}
