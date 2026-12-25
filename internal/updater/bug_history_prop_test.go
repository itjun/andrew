package updater

import (
	"fmt"
	mrand "math/rand/v2"
	"testing"
)

// Property test for commit 0da9ac6:
// Local/dev git-describe builds (vX.Y.Z-N-gSHA) parse to Canonical(vX.Y.Z) with dev=true, ok=true,
// and Evaluate(devVersion, m) behaves identically to Evaluate(releaseVersion, m).
func TestProp_ParseCurrentLocalDevParity_0da9ac6(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(9, 6))
	hexChars := "0123456789abcdef"
	randHex := func(n int) string {
		b := make([]byte, n)
		for i := range b {
			b[i] = hexChars[rng.IntN(len(hexChars))]
		}
		return string(b)
	}

	for i := 0; i < 200; i++ {
		maj, min, pat := rng.IntN(5), rng.IntN(20), rng.IntN(50)
		base := fmt.Sprintf("v%d.%d.%d", maj, min, pat)
		commits := 1 + rng.IntN(500)
		shaLen := 7 + rng.IntN(10)
		dirty := ""
		if rng.IntN(2) == 1 {
			dirty = "-dirty"
		}
		devVer := fmt.Sprintf("%s-%d-g%s%s", base, commits, randHex(shaLen), dirty)
		gotBase, isDev, ok := ParseCurrent(devVer)
		if !ok || !isDev || gotBase != Canonical(base) {
			t.Fatalf("trial %d: ParseCurrent(%q) = (%q, %v, %v), want (%q, true, true)",
				i, devVer, gotBase, isDev, ok, Canonical(base))
		}

		// Evaluate parity against arbitrary manifests.
		m := &Manifest{
			Version:             fmt.Sprintf("v%d.%d.%d", rng.IntN(5), rng.IntN(20), rng.IntN(50)),
			MinSupportedVersion: fmt.Sprintf("v%d.%d.%d", rng.IntN(5), rng.IntN(20), rng.IntN(50)),
		}
		dRelease := Evaluate(base, m)
		dDev := Evaluate(devVer, m)
		if dRelease != dDev {
			t.Fatalf("trial %d: Evaluate parity broken for %q vs %q on %+v: %+v vs %+v",
				i, base, devVer, m, dRelease, dDev)
		}
		// Invariant: Mandatory => HasUpdate.
		if dRelease.Mandatory && !dRelease.HasUpdate {
			t.Fatalf("trial %d: Mandatory=true without HasUpdate: %+v", i, dRelease)
		}
	}
}
