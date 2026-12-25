package windowmaterial

import "testing"

// Property test for commit db15dc1:
// Exhaustive Cartesian sweep over all boolean flags × boundary Windows builds
// proving exact specification of backdropCapability and selectWindowsMaterial.
func TestProp_WindowsBackdropCapabilityExhaustive_db15dc1(t *testing.T) {
	builds := []uint32{0, 19045, 22000, 22620, 22621, 22631, 26100}
	bools := []bool{false, true}

	for _, build := range builds {
		for _, comp := range bools {
			for _, transp := range bools {
				for _, hc := range bools {
					for _, batt := range bools {
						for _, dark := range bools {
							for _, fail := range bools {
								p := windowsPolicy{
									build:        build,
									composition:  comp,
									transparency: transp,
									highContrast: hc,
									batterySaver: batt,
									dark:         dark,
									readFailed:   fail,
								}
								wantOK := build >= minimumBackdropBuild &&
									!fail && comp && !hc && transp && !batt

								ok, reason := backdropCapability(p)
								if ok != wantOK {
									t.Fatalf("policy %+v: ok=%v want %v", p, ok, wantOK)
								}
								if ok && reason != "" {
									t.Fatalf("policy %+v: supported=true should have empty reason, got %q", p, reason)
								}
								if !ok && reason == "" {
									t.Fatalf("policy %+v: supported=false must explain reason", p)
								}

								mat, selOK, selReason := selectWindowsMaterial(p)
								if selOK != wantOK || selReason != reason {
									t.Fatalf("policy %+v: selectWindowsMaterial mismatch", p)
								}
								if wantOK && mat != "mica" {
									t.Fatalf("policy %+v: want mica, got %q", p, mat)
								}
								if !wantOK && mat != "classic" {
									t.Fatalf("policy %+v: want classic fallback, got %q", p, mat)
								}
							}
						}
					}
				}
			}
		}
	}
}
