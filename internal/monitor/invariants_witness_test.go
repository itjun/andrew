package monitor

import (
	"fmt"
	"strings"
	"testing"
)

// Counterexample #13 (internal/monitor/overview.go:175-184):
// uint64 underflow when MemAvailable > MemTotal yields MemPercent ~ 1.8e15%.
func TestInvariantCounterexample_13_ParseOverviewMemUnderflow(t *testing.T) {
	raw := strings.Join([]string{
		"===MEMINFO===",
		"MemTotal:        1000 kB",
		"MemAvailable:    1200 kB",
		"SwapTotal:       500 kB",
		"SwapFree:        600 kB",
		"===END===",
	}, "\n")
	ov, err := parseOverview(raw)
	if err != nil {
		t.Fatal(err)
	}
	if ov.MemPercent <= 100 || ov.SwapPercent <= 100 {
		t.Fatalf("counterexample 13 no longer reproduces: MemPercent=%v SwapPercent=%v", ov.MemPercent, ov.SwapPercent)
	}
	t.Logf("COUNTEREXAMPLE #13 CONFIRMED: uint64 underflow produced MemPercent=%.2e%% SwapPercent=%.2e%%", ov.MemPercent, ov.SwapPercent)
}

// Counterexample #14 (internal/monitor/disks.go:116-127):
// uint64 multiplication overflow `usedBudget * p.Size` on any multi-disk server > 4 GiB!
// Two 100 GiB physical disks with 150 GiB total used (75% full) overflow to 0.04% on sda and 149.96% on sdb!
func TestInvariantCounterexample_14_MergeDiskInfosUint64Overflow(t *testing.T) {
	const giB = uint64(1024 * 1024 * 1024)
	diskSize := 100 * giB
	usedTotal := 150 * giB
	availTotal := 50 * giB
	dfOut := strings.Join([]string{
		"Filesystem Type 1B-blocks Used Available Use% Mounted on",
		fmt.Sprintf("/dev/mapper/vg-root ext4 %d %d %d 75%% /", 200*giB, usedTotal, availTotal),
	}, "\n")
	lsblkOut := strings.Join([]string{
		fmt.Sprintf("sda %d disk", diskSize),
		fmt.Sprintf("sdb %d disk", diskSize),
	}, "\n")

	disks := mergeDiskInfos(dfOut, lsblkOut, "", "")
	var phys []DiskInfo
	for _, d := range disks {
		if d.Kind == "disk" {
			phys = append(phys, d)
		}
	}
	if len(phys) != 2 {
		t.Fatalf("expected 2 physical disks, got %d: %+v", len(phys), phys)
	}
	// Witness: sda got ~0.04% and sdb got ~149.96% (violating 0 <= Percent <= 100)!
	if phys[1].Percent <= 100 {
		t.Fatalf("counterexample 14 no longer reproduces: phys=%+v", phys)
	}
	t.Logf("COUNTEREXAMPLE #14 CONFIRMED: 2x100GiB disks @ 75%% full overflowed uint64 -> sda=%.2f%%, sdb=%.2f%%!",
		phys[0].Percent, phys[1].Percent)
}

// Counterexample #15 (internal/monitor/runtimeprocs.go:286-306):
// classifyDeploy splits cgroup on "/" without splitting on "\n" first, failing on hybrid cgroup v1+v2.
func TestInvariantCounterexample_15_ClassifyDeployHybridCgroup(t *testing.T) {
	cgroup := "11:memory:/system.slice/app.service\n10:pids:/system.slice/app.service\n0::/\n"
	var p RuntimeProc
	classifyDeploy(cgroup, "", &p)
	if p.Deploy == "systemd" {
		t.Fatal("counterexample 15 no longer reproduces: classifyDeploy detected systemd")
	}
	t.Logf("COUNTEREXAMPLE #15 CONFIRMED: hybrid cgroup v1+v2 with app.service misclassified as Deploy=%q", p.Deploy)
}
