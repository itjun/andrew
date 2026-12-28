package app

import (
	"os"
	"path/filepath"
	"testing"

	"andrew/internal/certnotify"
	"andrew/internal/notifysubs"
	"andrew/internal/panelstore"
)

func newNotificationTestApp(t *testing.T) (*App, string) {
	t.Helper()
	home := t.TempDir()
	a := newBackupTestApp(t, home)
	t.Cleanup(a.sshMgr.CloseAll)
	t.Setenv("SSH_AUTH_SOCK", "")
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, "config"))
	t.Setenv("APPDATA", filepath.Join(home, "config"))
	dir, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	rel, err := filepath.Rel(home, dir)
	if err != nil || !filepath.IsLocal(rel) {
		t.Fatal("非隔离路径")
	}
	a.certNotify, err = certnotify.NewStore("isolated")
	if err != nil {
		t.Fatal(err)
	}
	return a, home
}

func TestCertNotificationsFollowTargetAcrossRestartAndReplacement(t *testing.T) {
	a, _ := newNotificationTestApp(t)
	api := (*CertNotify)(a)
	replace := func(address string) string {
		t.Helper()
		if err := a.panelStore.Replace(panelstore.State{Version: panelstore.CurrentVersion, Hosts: []panelstore.PanelHost{
			{Alias: "web", HostName: address, Port: "22", User: "fixture"},
		}}); err != nil {
			t.Fatal(err)
		}
		host, _ := a.panelStore.ResolveHost("web")
		return host.ConnectionID
	}
	first := replace("old.invalid")
	const day = "2026-12-28"
	if err := api.CommitCursor("web", certnotify.Cursor{AppliedDate: day, Nagging: []string{"old.invalid"}}, first); err != nil {
		t.Fatal(err)
	}
	var err error
	a.certNotify, err = certnotify.NewStore("isolated")
	if err != nil {
		t.Fatal(err)
	}
	if cursor, err := api.GetCursor("web", first); err != nil || cursor.AppliedDate != day {
		t.Fatal("重读同一主机不应重复提醒", err)
	}
	state := panelstore.State{Version: panelstore.CurrentVersion, Hosts: []panelstore.PanelHost{{Alias: "web", HostName: "old.invalid", Port: "022", User: "fixture"}}}
	if err := a.panelStore.Replace(state); err != nil {
		t.Fatal(err)
	}
	same, _ := a.panelStore.ResolveHost("web")
	if c, err := api.GetCursor("web", same.ConnectionID); err != nil || c.AppliedDate != day {
		t.Fatal("等价端口不应造成重复提醒", err)
	}
	current := replace("new.invalid")
	if current == first {
		t.Fatal("换机后连接版本没有更新")
	}
	if err := api.CommitCursor("web", certnotify.Cursor{AppliedDate: day}, first); err == nil {
		t.Fatal("不能接受上一台主机的迟到提醒")
	}
	if _, err := api.GetCursor("web", first); err == nil {
		t.Fatal("换机后不能再读取旧连接的提醒")
	}
	if c, err := api.GetCursor("web", current); err != nil || c.AppliedDate != "" || len(c.Nagging) != 0 {
		t.Fatalf("新主机继承了旧提醒：%+v", c)
	}
}

func TestLegacyCertCursorBoundBeforeFirstPoll(t *testing.T) {
	a, _ := newNotificationTestApp(t)
	state := panelstore.State{Version: panelstore.CurrentVersion, Hosts: []panelstore.PanelHost{
		{Alias: "web", HostName: "first.invalid", User: "demo"},
	}}
	if err := a.panelStore.Replace(state); err != nil {
		t.Fatal(err)
	}
	const day = "2026-12-27"
	if err := a.certNotify.Commit("web", certnotify.Cursor{AppliedDate: day}); err != nil {
		t.Fatal(err)
	}
	if err := a.bindCertNotifyTargets(); err != nil {
		t.Fatal(err)
	}
	api := (*CertNotify)(a)
	first, _ := a.panelStore.ResolveHost("web")
	if c, err := api.GetCursor("web", first.ConnectionID); err != nil || c.AppliedDate != day {
		t.Fatal("升级后同一目标仍应沿用已处理日期", err)
	}
	state.Hosts[0].HostName = "second.invalid"
	if err := a.panelStore.Replace(state); err != nil {
		t.Fatal(err)
	}
	var err error
	a.certNotify, err = certnotify.NewStore("isolated")
	if err != nil {
		t.Fatal(err)
	}
	if err := a.bindCertNotifyTargets(); err != nil {
		t.Fatal(err)
	}
	second, _ := a.panelStore.ResolveHost("web")
	if c, err := api.GetCursor("web", second.ConnectionID); err != nil || c.AppliedDate != "" {
		t.Fatal("重启后不得将旧目标的日期重新绑定给新主机", err)
	}
}

func TestRenameHostMovesNotifications(t *testing.T) {
	a, home := newNotificationTestApp(t)
	const old, now = "qa-old", "qa-after"
	content := "Host " + old + "\n    HostName stable.invalid\n    User demo\n"
	writeTestFile(t, filepath.Join(home, ".ssh", "config"), content, 0600)
	if err := a.panelStore.Replace(panelstore.State{
		Version:      panelstore.CurrentVersion,
		Hosts:        []panelstore.PanelHost{{Alias: old, HostName: "stable.invalid", User: "demo", Port: "22"}},
		ConfigLayout: panelstore.ConfigLayout{Files: []panelstore.ConfigFile{{Path: "config", Content: content, SHA256: panelstore.SHA256([]byte(content))}}, ManagedHosts: []string{old}},
	}); err != nil {
		t.Fatal(err)
	}
	var err error
	a.notifySubs, err = notifysubs.NewStore("isolated")
	if err != nil {
		t.Fatal(err)
	}
	const day = "2026-12-26"
	initial, _ := a.panelStore.ResolveHost(old)
	if err = (*CertNotify)(a).CommitCursor(old, certnotify.Cursor{AppliedDate: day, Nagging: []string{"example.invalid"}}, initial.ConnectionID); err != nil {
		t.Fatal(err)
	}
	n := a.notifySubs.Get()
	n.HostResourceNotifySubs = map[string][]string{old: {"cpu"}}
	n.HostAppNotifySubs = map[string][]string{old: {"nginx"}}
	n.JavaSubscriptions = []notifysubs.JavaSubscription{{Host: old, Key: "orders", Name: "orders"}, {Host: "unrelated", Key: "other"}}
	n.HostResourceAlertBands = map[string]notifysubs.HostAlertBands{old: {Warn: 70, Danger: 90}}
	if err = a.notifySubs.Set(n); err != nil {
		t.Fatal(err)
	}
	if a.certNotify.Get(old).AppliedDate != day || len(a.notifySubs.Get().HostAppNotifySubs[old]) != 1 || len(a.notifySubs.Get().HostResourceNotifySubs[old]) != 1 {
		t.Fatal("夹具无效")
	}
	list, err := (*Hosts)(a).ListHosts()
	if err != nil || len(list) != 1 {
		t.Fatal(list, err)
	}
	id := list[0].ConnectionID
	// 已有旧记录的新别名不能吞掉另一台主机的订阅。
	conflict := a.notifySubs.Get()
	conflict.HostAppNotifySubs[now] = []string{"other"}
	if err = a.notifySubs.Set(conflict); err != nil {
		t.Fatal(err)
	}
	if err = (*Hosts)(a).RenameHost(old, now, id); err == nil {
		t.Fatal("别名已有订阅，不能自动合并")
	}
	if _, ok := a.panelStore.GetHost(old); !ok || a.certNotify.Get(old).AppliedDate != day {
		t.Fatal("冲突后原主机和通知记录必须保留")
	}
	if err = a.notifySubs.Set(n); err != nil {
		t.Fatal(err)
	}
	// 外部修改 SSH 文件使主机配置提交失败。已写入的两份通知数据也必须回到旧名。
	config := filepath.Join(home, ".ssh", "config")
	writeTestFile(t, config, content+"Host external\n    HostName other.invalid\n    User qa\n", 0600)
	if err = (*Hosts)(a).RenameHost(old, now, id); err == nil {
		t.Fatal("配置冲突时不应改名")
	}
	originalSubs, err := notifysubs.NewStore("isolated")
	if err != nil {
		t.Fatal(err)
	}
	originalCursor, err := certnotify.NewStore("isolated")
	if err != nil {
		t.Fatal(err)
	}
	if !originalSubs.Get().HasHost(old) || originalSubs.Get().HasHost(now) ||
		originalCursor.Get(old).AppliedDate != day || originalCursor.HasHost(now) {
		t.Fatal("主机保存失败后通知或证书提醒未回滚")
	}
	writeTestFile(t, config, content, 0600)
	if err = (*Hosts)(a).RenameHost(old, now, id); err != nil {
		t.Fatal(err)
	}
	if err := (*CertNotify)(a).CommitCursor(old, certnotify.Cursor{AppliedDate: day}, id); err == nil {
		t.Fatal("改名前启动的证书检查不能重建旧游标")
	}
	renamed, _ := a.panelStore.ResolveHost(now)
	if cursor, err := (*CertNotify)(a).GetCursor(now, renamed.ConnectionID); err != nil || cursor.AppliedDate != day {
		t.Fatalf("纯改名不能触发当日重复提醒: %+v %v", cursor, err)
	}
	h, ok := a.panelStore.GetHost(now)
	if !ok || h.HostName != "stable.invalid" {
		t.Fatal("改名未成功")
	}
	// 重新打开磁盘文件，区分内存与最终落盘状态。
	cn, err := certnotify.NewStore("isolated")
	if err != nil {
		t.Fatal(err)
	}
	ns, err := notifysubs.NewStore("isolated")
	if err != nil {
		t.Fatal(err)
	}
	snap := ns.Get()
	if cn.Get(now).AppliedDate != day || cn.Get(old).AppliedDate != "" {
		t.Error("主机改名后证书提醒日期仍在旧别名")
	}
	if len(snap.HostResourceNotifySubs[now]) != 1 || len(snap.HostAppNotifySubs[now]) != 1 {
		t.Error("应用与资源订阅未迁移")
	}
	if len(snap.HostResourceNotifySubs[old])+len(snap.HostAppNotifySubs[old]) != 0 || snap.HostResourceAlertBands[now].Warn != 70 || snap.HostResourceAlertBands[old].Warn != 0 {
		t.Error("旧订阅未清理或主机阈值未迁移")
	}
	if len(snap.JavaSubscriptions) != 2 || snap.JavaSubscriptions[0].Host != now || snap.JavaSubscriptions[1].Host != "unrelated" {
		t.Error("Java 订阅归属错误")
	}
}
