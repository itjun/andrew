package agent

import (
	"fmt"
	mrand "math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Property test for commit ac3a8a2:
// When -Dspring.application.name=X or --spring.application.name=X is present in cmdline,
// matchService(svc, cmdline, ports) <=> strings.EqualFold(X, svc.Name), completely
// independent of svc.JarContains and ports.
func TestProp_SpringAppNameStrictPrecedence_ac3a8a2(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(3, 82))
	names := []string{"diteng-api", "diteng-admin", "billing", "gateway", "auth-svc"}
	flags := []string{"-Dspring.application.name=", "--spring.application.name="}

	for i := 0; i < 150; i++ {
		appName := names[rng.IntN(len(names))]
		svcName := names[rng.IntN(len(names))]
		flag := flags[rng.IntN(len(flags))]

		// Deliberately give cmdline the same shared jar name and matching port!
		sharedJar := "diteng-std.jar"
		port := 8000 + rng.IntN(100)
		cmdline := fmt.Sprintf("java -Xmx512m %s%s -jar /opt/app/%s --server.port=%d", flag, appName, sharedJar, port)
		svc := ServiceWatch{
			Name:        svcName,
			JarContains: sharedJar,
			PortFrom:    port,
			PortTo:      port,
		}
		got := matchService(svc, cmdline, []int{port})
		want := strings.EqualFold(appName, svcName)
		if got != want {
			t.Fatalf("trial %d: matchService(svc=%q, app=%q) = %v, want %v (cmdline=%q)", i, svcName, appName, got, want, cmdline)
		}

		// Case-insensitivity check when matching.
		upperCmd := strings.Replace(cmdline, appName, strings.ToUpper(appName), 1)
		if matchService(svc, upperCmd, []int{port}) != want {
			t.Fatalf("trial %d: case-insensitive spring.application.name failed", i)
		}
	}
}

// Property test for commits 41a0b4b & 00ed0bc:
// Java services use port-only liveness (httpHealthProbe == false, probeInstance returns true for port > 0
// without hitting HTTP/ingress regardless of HealthPath or Ingress URL).
func TestProp_JavaPortOnlyProbing_41a0b4b_00ed0bc(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(41, 4))
	w := &Watcher{}
	cfg := WatchConfig{}
	cfg.normalize()
	for i := 0; i < 100; i++ {
		rt := ""
		if rng.IntN(2) == 1 {
			rt = "java"
		}
		svc := ServiceWatch{
			Name:       fmt.Sprintf("svc-%d", i),
			Runtime:    rt,
			HealthPath: fmt.Sprintf("/health/%d", i),
		}
		if httpHealthProbe(svc) {
			t.Fatalf("trial %d: httpHealthProbe unexpectedly true for Java service %+v", i, svc)
		}
		port := 1 + rng.IntN(65534)
		if !w.probeInstance(cfg, port, svc) {
			t.Fatalf("trial %d: probeInstance returned false for Java service with port=%d", i, port)
		}
	}
}

type deployTuple struct {
	y, m, d, seq int
	sixDigit     bool
}

func (dt deployTuple) format() string {
	if dt.sixDigit {
		return fmt.Sprintf("%02d%02d%02d_%d", dt.y%100, dt.m, dt.d, dt.seq)
	}
	return fmt.Sprintf("%04d%02d%02d_%d", dt.y, dt.m, dt.d, dt.seq)
}

func cmpTuple(a, b deployTuple) int {
	for _, pair := range [][2]int{{a.y, b.y}, {a.m, b.m}, {a.d, b.d}, {a.seq, b.seq}} {
		if pair[0] < pair[1] {
			return -1
		}
		if pair[0] > pair[1] {
			return 1
		}
	}
	return 0
}

func sgn(x int) int {
	if x < 0 {
		return -1
	}
	if x > 0 {
		return 1
	}
	return 0
}

// Property test for commit 1807c05:
// compareDeployVer is a strict total order on valid 6-digit and 8-digit deploy versions,
// equates "20YYMMDD_N" with "YYMMDD_N" (including day=10), and agrees with chronological order.
func TestProp_CompareDeployVerTotalOrder_1807c05(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(1807, 5))
	gen := func() deployTuple {
		d := 1 + rng.IntN(31)
		if rng.IntN(5) == 0 {
			d = 10 // bias toward day=10 regression from 1807c05
		}
		return deployTuple{
			y:        2000 + rng.IntN(100),
			m:        1 + rng.IntN(12),
			d:        d,
			seq:      1 + rng.IntN(50),
			sixDigit: rng.IntN(2) == 1,
		}
	}

	for i := 0; i < 300; i++ {
		a, b, c := gen(), gen(), gen()
		sa, sb, sc := a.format(), b.format(), c.format()
		if !isDeployVerName(sa) || !isDeployVerName(sb) {
			t.Fatalf("valid deploy version rejected: %q / %q", sa, sb)
		}
		// Reflexivity.
		if compareDeployVer(sa, sa) != 0 {
			t.Fatalf("non-reflexive: %q", sa)
		}
		// 6-digit / 8-digit equivalence.
		a6 := deployTuple{a.y, a.m, a.d, a.seq, true}.format()
		a8 := deployTuple{a.y, a.m, a.d, a.seq, false}.format()
		if compareDeployVer(a6, a8) != 0 || compareDeployVer(a8, a6) != 0 {
			t.Fatalf("6/8-digit mismatch: %q vs %q", a6, a8)
		}
		// Antisymmetry & chronological monotonicity.
		ab := sgn(compareDeployVer(sa, sb))
		ba := sgn(compareDeployVer(sb, sa))
		want := cmpTuple(a, b)
		if ab != want || ab != -ba {
			t.Fatalf("order violation: cmp(%q,%q)=%d, cmp(%q,%q)=%d, want=%d", sa, sb, ab, sb, sa, ba, want)
		}
		// Transitivity.
		bc := sgn(compareDeployVer(sb, sc))
		ac := sgn(compareDeployVer(sa, sc))
		if ab > 0 && bc > 0 && ac <= 0 {
			t.Fatalf("transitivity violation: %q > %q > %q but cmp(a,c)=%d", sa, sb, sc, ac)
		}
	}
}

// Property test for commit 1807c05:
// latestDeployVerInDir returns the unique maximum under compareDeployVer regardless of
// unrelated filenames or mixed 6/8-digit versions.
func TestProp_LatestDeployVerInDir_1807c05(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(1807, 99))
	for i := 0; i < 40; i++ {
		dir := t.TempDir()
		n := 1 + rng.IntN(8)
		var best deployTuple
		var bestStr string
		for j := 0; j < n; j++ {
			dt := deployTuple{
				y:        2020 + rng.IntN(10),
				m:        1 + rng.IntN(12),
				d:        1 + rng.IntN(28),
				seq:      1 + rng.IntN(20),
				sixDigit: rng.IntN(2) == 1,
			}
			name := dt.format()
			if err := os.MkdirAll(filepath.Join(dir, name), 0o755); err != nil {
				t.Fatal(err)
			}
			if j == 0 || cmpTuple(dt, best) > 0 {
				best = dt
				bestStr = name
			}
		}
		// Add noise entries that must be ignored.
		_ = os.MkdirAll(filepath.Join(dir, "logs"), 0o755)
		_ = os.WriteFile(filepath.Join(dir, "README.txt"), []byte("x"), 0o644)

		got := latestDeployVerInDir(dir)
		if compareDeployVer(got, bestStr) != 0 {
			t.Fatalf("trial %d: latestDeployVerInDir=%q, want equivalent to %q", i, got, bestStr)
		}
	}
}
