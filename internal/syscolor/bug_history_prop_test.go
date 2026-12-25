package syscolor

import (
	"fmt"
	mrand "math/rand/v2"
	"testing"

	"github.com/godbus/dbus/v5"
)

// Property test for commits d1188af & 4a958ae:
// ParseColorScheme and ParseSettingChanged are total (never panic on arbitrary inputs),
// accept exactly the documented color-scheme tokens/portal enum values, and ignore all other signals.
func TestProp_ParseColorSchemeAndSettingChanged_d1188af_4a958ae(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(1188, 495))

	// Exact contract for ParseColorScheme.
	if dark, ok := ParseColorScheme("prefer-dark"); !dark || !ok {
		t.Fatalf("prefer-dark => (%v,%v), want (true,true)", dark, ok)
	}
	for _, light := range []string{"default", "prefer-light", ""} {
		if dark, ok := ParseColorScheme(light); dark || !ok {
			t.Fatalf("%q => (%v,%v), want (false,true)", light, dark, ok)
		}
	}
	for i := 0; i < 100; i++ {
		junk := fmt.Sprintf("unknown-%d", rng.IntN(100000))
		if dark, ok := ParseColorScheme(junk); dark || ok {
			t.Fatalf("junk %q => (%v,%v), want (false,false)", junk, dark, ok)
		}
	}

	// Exact contract for ParseSettingChanged across valid uint32/int32 and random invalid bodies.
	for _, v := range []uint32{0, 1, 2} {
		dark, ok := ParseSettingChanged([]any{appearanceNamespace, colorSchemeKey, dbus.MakeVariant(v)})
		if !ok || dark != (v == 1) {
			t.Fatalf("uint32(%d) => (%v,%v), want (%v,true)", v, dark, ok, v == 1)
		}
	}
	for i := 0; i < 150; i++ {
		// Non-dark enum values never report dark=true.
		nonDark := uint32(2 + rng.IntN(100))
		if dark, ok := ParseSettingChanged([]any{appearanceNamespace, colorSchemeKey, dbus.MakeVariant(nonDark)}); !ok || dark {
			t.Fatalf("non-dark portal scheme %d => (%v,%v), want (false,true)", nonDark, dark, ok)
		}
		// Wrong namespace or wrong key must be rejected.
		if _, ok := ParseSettingChanged([]any{"org.other.ns", colorSchemeKey, dbus.MakeVariant(uint32(1))}); ok {
			t.Fatal("wrong namespace accepted")
		}
		if _, ok := ParseSettingChanged([]any{appearanceNamespace, "accent-color", dbus.MakeVariant(uint32(1))}); ok {
			t.Fatal("wrong key accepted")
		}
		// Short body or wrong type must never panic and must return ok=false.
		if _, ok := ParseSettingChanged([]any{appearanceNamespace, colorSchemeKey, "not-a-variant"}); ok {
			t.Fatal("non-variant accepted")
		}
		if _, ok := ParseSettingChanged([]any{appearanceNamespace}); ok {
			t.Fatal("short body accepted")
		}
	}
}
