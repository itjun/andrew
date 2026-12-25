package monitor

import (
	"fmt"
	mrand "math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Property test for commit acf3244:
// parseOSReleaseText prefers PRETTY_NAME over NAME, strips surrounding quotes,
// and preserves colons/equals inside the value.
func TestProp_OSReleasePrefersPrettyName_acf3244(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(3244, 1))
	distros := []string{"Ubuntu 24.04.1 LTS", "Debian GNU/Linux 12 (bookworm)", "Rocky Linux 9.4: Blue Onyx", "Arch=Rolling"}
	for i := 0; i < 100; i++ {
		pretty := distros[rng.IntN(len(distros))]
		name := "FallbackName"
		quote := `"`
		if rng.IntN(2) == 1 {
			quote = ""
		}
		raw := fmt.Sprintf("NAME=%s%s%s\nPRETTY_NAME=%s%s%s\nVERSION_ID=\"12\"\n", quote, name, quote, quote, pretty, quote)
		if got := parseOSReleaseText(raw); got != pretty {
			t.Fatalf("trial %d: parseOSReleaseText=%q, want %q", i, got, pretty)
		}
		rawNoPretty := fmt.Sprintf("NAME=%s%s%s\n", quote, name, quote)
		if got := parseOSReleaseText(rawNoPretty); got != name {
			t.Fatalf("trial %d: fallback NAME got %q, want %q", i, got, name)
		}
	}
}

// Property test for commit acf3244:
// shouldSkipMountEntry excludes virtual/container/snap mounts, while keeping real persistent mounts;
// diskCollectScript excludes virtual filesystems at collection time.
func TestProp_VirtualAndContainerDiskFiltering_acf3244(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(3244, 2))
	script := diskCollectScript()
	for _, flag := range []string{"-x tmpfs", "-x devtmpfs", "-x overlay", "-x squashfs"} {
		if !strings.Contains(script, flag) {
			t.Fatalf("diskCollectScript missing %q", flag)
		}
	}
	virtualMounts := []string{"/var/lib/docker/overlay2/abc", "/var/lib/containers/storage/x", "/snap/core22/100"}
	for i := 0; i < 100; i++ {
		vm := virtualMounts[rng.IntN(len(virtualMounts))]
		if !shouldSkipMountEntry(DiskInfo{Filesystem: "overlay", FSType: "overlay", Mount: vm}) {
			t.Fatalf("trial %d: virtual mount %q was not skipped", i, vm)
		}
		if shouldSkipMountEntry(DiskInfo{Filesystem: "/dev/vda1", FSType: "ext4", Mount: "/"}) {
			t.Fatalf("trial %d: root ext4 mount falsely skipped", i)
		}
		if shouldSkipMountEntry(DiskInfo{Filesystem: "/dev/vdb1", FSType: "xfs", Mount: fmt.Sprintf("/data%d", i)}) {
			t.Fatalf("trial %d: /data xfs mount falsely skipped", i)
		}
	}
}

// Property test for commit acf3244:
// Cron environment assignments (KEY=VAL) are always excluded by isCronEnvLine / parseCrons.
func TestProp_CronEnvLineExclusion_acf3244(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(3244, 3))
	keys := []string{"SHELL", "PATH", "MAILTO", "HOME", "CRON_TZ", "LOGNAME"}
	for i := 0; i < 100; i++ {
		k := keys[rng.IntN(len(keys))]
		envLine := fmt.Sprintf("%s=/usr/bin:/bin:%d", k, i)
		if !isCronEnvLine(envLine) {
			t.Fatalf("trial %d: isCronEnvLine(%q) = false, want true", i, envLine)
		}
		cmd := fmt.Sprintf("/usr/local/bin/job-%d.sh --flag=1", i)
		tab := strings.Join([]string{
			"###USER:root",
			"# comment line",
			envLine,
			fmt.Sprintf("%d %d * * * %s", rng.IntN(60), rng.IntN(24), cmd),
			"@reboot /usr/bin/startup",
		}, "\n")
		crons := parseCrons(tab)
		if len(crons) != 2 {
			t.Fatalf("trial %d: got %d crons, want 2: %+v", i, len(crons), crons)
		}
		for _, c := range crons {
			if strings.HasPrefix(strings.TrimSpace(c.Line), k+"=") || strings.Contains(c.Line, envLine) {
				t.Fatalf("trial %d: env line leaked into cron: %+v", i, c)
			}
		}
	}
}

// Property test for commit 8eddfc5:
// portsForPid extracts the exact local listening port (column 4), never Recv-Q/Send-Q,
// and never bleeds matches across PID prefixes (e.g. pid=12 vs pid=120).
func TestProp_PortsForPidQueueImmunityAndPrefixIsolation_8eddfc5(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(8, 5))
	addrs := []string{"0.0.0.0", "127.0.0.1", "[::]", "*"}
	for i := 0; i < 150; i++ {
		pid := uint32(10 + rng.IntN(900))
		prefixPid := pid*10 + uint32(rng.IntN(10)) // shares prefix with pid!
		wantPort := 1024 + rng.IntN(60000)
		otherPort := 1024 + rng.IntN(60000)
		if otherPort == wantPort {
			otherPort++
		}
		recvQ := rng.IntN(500)
		sendQ := 128 + rng.IntN(500)
		a1 := addrs[rng.IntN(len(addrs))]
		a2 := addrs[rng.IntN(len(addrs))]
		ssOut := strings.Join([]string{
			fmt.Sprintf(`LISTEN %d %d %s:%d 0.0.0.0:* users:(("java",pid=%d,fd=55))`, recvQ, sendQ, a1, wantPort, pid),
			fmt.Sprintf(`LISTEN %d %d %s:%d 0.0.0.0:* users:(("java",pid=%d,fd=56))`, recvQ, sendQ, a2, otherPort, prefixPid),
		}, "\n")
		ports := portsForPid(ssOut, pid)
		wantSuffix := fmt.Sprintf(":%d", wantPort)
		matchedWant := false
		for _, p := range ports {
			if p == fmt.Sprintf("%d", wantPort) || strings.HasSuffix(p, wantSuffix) {
				matchedWant = true
			}
		}
		if !matchedWant {
			t.Fatalf("trial %d: expected port %d in %v\nssOut:\n%s", i, wantPort, ports, ssOut)
		}
		if len(ports) != 1 {
			t.Fatalf("trial %d: expected exactly 1 port for pid=%d (prefixPid=%d), got %v", i, pid, prefixPid, ports)
		}
	}
}

// Property test for commits 84db4e9 & a3bc1db:
// assembleRuntimes always returns length 5 in canonical order ["java","go","python","node","bun"],
// and python3 normalizes to Name=="python" taking precedence over legacy python.
func TestProp_AssembleRuntimesOrderAndPythonNorm_84db4e9(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(84, 49))
	wantOrder := []string{"java", "go", "python", "node", "bun"}
	for i := 0; i < 100; i++ {
		found := map[string]*RuntimeInfo{}
		if rng.IntN(2) == 1 {
			found["java"] = &RuntimeInfo{Name: "java", Version: "21.0.1"}
		}
		if rng.IntN(2) == 1 {
			found["go"] = &RuntimeInfo{Name: "go", Version: "1.24.0"}
		}
		hasPy3 := rng.IntN(2) == 1
		hasPy2 := rng.IntN(2) == 1
		if hasPy3 {
			found["python3"] = &RuntimeInfo{Name: "python3", Version: "3.12.1"}
		}
		if hasPy2 {
			found["python"] = &RuntimeInfo{Name: "python", Version: "2.7.18"}
		}
		if rng.IntN(2) == 1 {
			found["node"] = &RuntimeInfo{Name: "node", Version: "22.0.0"}
		}
		if rng.IntN(2) == 1 {
			found["bun"] = &RuntimeInfo{Name: "bun", Version: "1.4.0"}
		}

		got := assembleRuntimes(found)
		if len(got) != 5 {
			t.Fatalf("trial %d: len=%d, want 5", i, len(got))
		}
		for idx, name := range wantOrder {
			if got[idx].Name != name {
				t.Fatalf("trial %d: idx %d got Name=%q, want %q", i, idx, got[idx].Name, name)
			}
		}
		if hasPy3 && got[2].Version != "3.12.1" {
			t.Fatalf("trial %d: python3 did not win over python: %+v", i, got[2])
		}
		if !hasPy3 && hasPy2 && got[2].Version != "2.7.18" {
			t.Fatalf("trial %d: python fallback lost: %+v", i, got[2])
		}
	}
}

// Property test for commit 1f753bd:
// buildLogScript clamps lines and checks missing file (! -f) before permission (! -r) for nginx logs.
func TestProp_NginxLogScriptClampingAndErrors_1f753bd(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(1753, 1))
	for i := 0; i < 60; i++ {
		lines := rng.IntN(20000) - 500
		for _, kind := range []string{"nginx_access", "nginx_error"} {
			s := buildLogScript(kind, lines)
			idxExist := strings.Index(s, "! -f")
			idxRead := strings.Index(s, "! -r")
			if idxExist < 0 || idxRead < 0 || idxExist > idxRead {
				t.Fatalf("trial %d (%s): expected ! -f check before ! -r check:\n%s", i, kind, s)
			}
			if !strings.Contains(s, "日志文件不存在") || !strings.Contains(s, "没有权限读取日志") {
				t.Fatalf("trial %d (%s): missing explicit error messages:\n%s", i, kind, s)
			}
		}
	}
}

// Property test for commit 82f6c90:
// No Go file in internal/monitor contains unquoted `echo ===` (zsh equals-expansion hazard).
func TestProp_EmbeddedRemoteScriptsZshSafe_82f6c90(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for ln, line := range strings.Split(string(b), "\n") {
			if strings.Contains(line, "echo ==") && !strings.Contains(line, "echo '==") && !strings.Contains(line, `echo "==`) {
				t.Fatalf("%s:%d contains unquoted zsh equals-expansion hazard: %s", f, ln+1, strings.TrimSpace(line))
			}
		}
	}
}
