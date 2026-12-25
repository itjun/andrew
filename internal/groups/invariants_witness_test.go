package groups

import (
	"path/filepath"
	"slices"
	"testing"
)

func newTestGroupStore(t *testing.T) *Store {
	t.Helper()
	return &Store{
		path: filepath.Join(t.TempDir(), "groups.json"),
		data: map[string]*Group{},
	}
}

// Counterexample #8 (internal/groups/store.go:384-404):
// AssignHost removes the host from its existing group BEFORE validating that target groupID exists,
// corrupting in-memory state when returning an error.
func TestInvariantCounterexample_08_AssignHostNonAtomicOnInvalidGroup(t *testing.T) {
	st := newTestGroupStore(t)
	if err := st.Upsert(Group{ID: "prod", Name: "prod", Hosts: []string{"web1"}}); err != nil {
		t.Fatal(err)
	}
	if err := st.AssignHost("web1", "does-not-exist"); err == nil {
		t.Fatal("expected error for nonexistent groupID")
	}
	// Witness: web1 was silently stripped from "prod" even though AssignHost returned an error!
	for _, g := range st.List() {
		if g.ID == "prod" && slices.Contains(g.Hosts, "web1") {
			t.Fatal("counterexample 8 no longer reproduces: web1 remained in prod")
		}
	}
	t.Log("COUNTEREXAMPLE #8 CONFIRMED: failing AssignHost(\"web1\", \"does-not-exist\") silently removed web1 from prod in memory")
}

// Counterexample #9 (internal/groups/store.go:63-77, 453-464):
// 9A: ValidateGroupList silently overwrites duplicate IDs and accepts whitespace-only IDs.
// 9B: List() returns shallow copies sharing internal Hosts slices with s.data.
func TestInvariantCounterexample_09_ValidateGroupListAndListAliasing(t *testing.T) {
	// 9A: duplicate ID overwrite & whitespace-only ID
	errDup := ValidateGroupList([]Group{
		{ID: "g1", ParentID: "missing-parent"},
		{ID: "g1", ParentID: ""},
	})
	errBlank := ValidateGroupList([]Group{{ID: "   "}})
	if errDup != nil || errBlank != nil {
		t.Fatalf("counterexample 9A no longer reproduces: errDup=%v errBlank=%v", errDup, errBlank)
	}
	t.Log("COUNTEREXAMPLE #9A CONFIRMED: ValidateGroupList accepted duplicate IDs (masking broken ParentID) and whitespace-only ID")

	// 9B: List() shares mutable Hosts backing array
	st := newTestGroupStore(t)
	if err := st.Upsert(Group{ID: "prod", Name: "prod", Hosts: []string{"web1"}}); err != nil {
		t.Fatal(err)
	}
	snap := st.List()
	snap[0].Hosts[0] = "MUTATED_WITHOUT_LOCK"
	again := st.List()
	if again[0].Hosts[0] != "MUTATED_WITHOUT_LOCK" {
		t.Fatal("counterexample 9B no longer reproduces: List() deep-copied Hosts")
	}
	t.Log("COUNTEREXAMPLE #9B CONFIRMED: mutating List()[0].Hosts[0] mutated internal Store state without lock")
}
