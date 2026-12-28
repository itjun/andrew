package app

import (
	"strings"
	"testing"

	"andrew/internal/panelstore"
)

func TestRenamePanelGroupMigratesReferences(t *testing.T) {
	state := panelstore.State{
		Version: panelstore.CurrentVersion,
		Groups: []panelstore.PanelGroup{
			{ID: "03-zhetai", Name: "03-zhetai", Order: 4},
			{ID: "02-private", Name: "02-private", Order: 5},
		},
		Hosts: []panelstore.PanelHost{
			{Alias: "zhetai-postgres", GroupID: "03-zhetai", Order: 0},
			{Alias: "zhetai-data", GroupID: "03-zhetai", Order: 1},
		},
	}

	if err := renamePanelGroup(&state, "03-zhetai", "03-zhetai-main"); err != nil {
		t.Fatal(err)
	}
	if panelGroupIndex(state, "03-zhetai") >= 0 {
		t.Fatal("old group ID was retained")
	}
	if panelGroupIndex(state, "03-zhetai-main") < 0 {
		t.Fatal("renamed group is missing")
	}
	for _, host := range state.Hosts {
		if host.GroupID != "03-zhetai-main" {
			t.Fatalf("host %s retained old group ID %q", host.Alias, host.GroupID)
		}
	}
}

func TestPanelGroupRenameRejectsMissingLegacyCacheIndependently(t *testing.T) {
	state := panelstore.State{
		Version: panelstore.CurrentVersion,
		Groups:  []panelstore.PanelGroup{{ID: "03-zhetai-main", Name: "03-zhetai-main"}},
	}

	// The Panel model is the lookup source used by the service. This regression
	// case represents groups.json having already been migrated to another ID.
	if err := renamePanelGroup(&state, "03-zhetai-main", "03-zhetai"); err != nil {
		t.Fatalf("Panel group rename should not depend on groups.json: %v", err)
	}
	if panelGroupIndex(state, "03-zhetai") < 0 {
		t.Fatal("Panel group was not renamed")
	}
}

func TestPanelGroupsAsLegacySortsByOrder(t *testing.T) {
	state := panelstore.State{
		Version: panelstore.CurrentVersion,
		Groups: []panelstore.PanelGroup{
			{ID: "cdcp-main", Name: "cdcp-main", Order: 2},
			{ID: "diteng-main", Name: "diteng-main", Order: 7},
			{ID: "cdcp-alpha", Name: "cdcp-alpha", Order: 0},
			{ID: "itjun-linux", Name: "itjun-linux", Order: 1},
		},
	}
	got := panelGroupsAsLegacy(state)
	want := []string{"cdcp-alpha", "itjun-linux", "cdcp-main", "diteng-main"}
	for i, id := range want {
		if got[i].ID != id {
			t.Fatalf("idx=%d id=%s want %s", i, got[i].ID, id)
		}
	}
}

func TestDeleteGroupRequiresReviewedMembership(t *testing.T) {
	a := externalRecoveryFixture(t, "Host gateway\n    HostName gateway.example\n    User root\nHost build\n    HostName build.example\n    User root\n    ProxyJump gateway\n")
	defer a.sshMgr.CloseAll()
	service := (*Groups)(a)
	state := a.panelStore.Snapshot()
	state.Groups = []panelstore.PanelGroup{{ID: "apps", Name: "apps"}}
	state.Hosts[0].GroupID = "apps"
	save := func() {
		t.Helper()
		if err := a.panelStore.Replace(state); err != nil {
			t.Fatal(err)
		}
	}
	save()
	preview, err := service.PreviewDeleteGroup("apps")
	if err != nil || preview.HostCount != 1 || preview.GroupCount != 1 {
		t.Fatalf("预览失败: %+v %v", preview, err)
	}
	// 不相关主机的连接变化或当前主机备注变化不应阻止删除。
	state.Hosts[1].Password = "other-fixture"
	state.Hosts[0].Note = "备注"
	save()
	unchanged, err := service.PreviewDeleteGroup("apps")
	if err != nil || unchanged.Revision != preview.Revision {
		t.Fatalf("无关变化使原预览失效: %v", err)
	}
	state.Hosts[0].Password = "new-fixture"
	save()
	if err := service.DeleteGroup("apps", preview.Revision); err == nil || !strings.Contains(err.Error(), "分组内容已变化") {
		t.Fatalf("同一别名的连接已变化，不应按旧预览移出分组: %v", err)
	}
	preview, err = service.PreviewDeleteGroup("apps")
	if err != nil {
		t.Fatal(err)
	}
	// 预览后交换两台主机，分组数和主机数不变。
	state.Hosts[0].GroupID, state.Hosts[1].GroupID = "", "apps"
	save()
	if err := service.DeleteGroup("apps", preview.Revision); err == nil || !strings.Contains(err.Error(), "分组内容已变化") {
		t.Fatalf("不应按旧预览移除新成员: %v", err)
	}
	state.Groups = append(state.Groups, panelstore.PanelGroup{ID: "child", Name: "child", ParentID: "apps"})
	save()
	if err := service.DeleteGroup("apps", preview.Revision); err == nil || len(a.panelStore.Snapshot().Groups) != 2 {
		t.Fatal("不应按旧预览移除新增子组")
	}
	current, err := service.PreviewDeleteGroup("apps")
	if err != nil || current.GroupCount != 2 {
		t.Fatalf("重新预览失败: %+v %v", current, err)
	}
	if err := service.DeleteGroup("apps", current.Revision); err != nil {
		t.Fatal(err)
	}
	after := a.panelStore.Snapshot()
	if len(after.Groups) != 0 || len(after.Hosts) != 2 || after.Hosts[1].GroupID != "" {
		t.Fatal("重新确认后应移除分组并保留主机")
	}
}
