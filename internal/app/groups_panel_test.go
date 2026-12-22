package app

import (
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
