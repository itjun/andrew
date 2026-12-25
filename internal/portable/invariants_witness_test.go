package portable

import (
	"strings"
	"testing"
)

// Counterexample #12 (internal/portable/paths.go:28-38, 95-121):
// 12A: trimHomePrefix panics with slice-bounds out of range on Turkish dotted 'İ' (U+0130).
// 12B: NormalizePath("~/.ssh/id_%h", home) returns inside=true despite '%' token.
// 12C: NormalizePath("~/../etc/passwd", home) collapses traversal into "~/etc/passwd", inside=true.
// 12D: SafeRel(".") returns true.
func TestInvariantCounterexample_12_PortablePathsPanicAndEdgeBugs(t *testing.T) {
	// 12A: Unicode slice-bounds panic in trimHomePrefix (U+023A 'Ⱥ' is 2 bytes, strings.ToLower("Ⱥ") = U+2C65 'ⱥ' is 3 bytes!)
	home := "C:/Users/\u2c65\u2c65\u2c65" // 9 + 9 = 18 bytes
	p := "C:/Users/\u023a\u023a\u023a/a"  // 9 + 6 + 2 = 17 bytes; strings.ToLower(p) matches hh+"/" -> p[19:] PANICS!
	panicked := false
	func() {
		defer func() {
			if r := recover(); r != nil {
				panicked = true
				t.Logf("COUNTEREXAMPLE #12A CONFIRMED: trimHomePrefix(%q, %q) PANICKED: %v", p, home, r)
			}
		}()
		_, _ = trimHomePrefix(p, home)
	}()
	if !panicked {
		t.Fatal("counterexample 12A no longer reproduces: trimHomePrefix did not panic")
	}

	// 12B: '%' token inside ~/.ssh/ returns inside=true
	out1, inside1 := NormalizePath("~/.ssh/id_%h", "/Users/alice")
	if !inside1 || !strings.Contains(out1, "%h") {
		t.Fatalf("counterexample 12B no longer reproduces: (%q, %v)", out1, inside1)
	}
	t.Logf("COUNTEREXAMPLE #12B CONFIRMED: NormalizePath(\"~/.ssh/id_%%h\") = (%q, %v)", out1, inside1)

	// 12C: ~/../etc/passwd rewritten into ~/etc/passwd!
	out2, inside2 := NormalizePath("~/../etc/passwd", "/Users/alice")
	if !inside2 || out2 != "~/etc/passwd" {
		t.Fatalf("counterexample 12C no longer reproduces: (%q, %v)", out2, inside2)
	}
	t.Logf("COUNTEREXAMPLE #12C CONFIRMED: NormalizePath(\"~/../etc/passwd\") = (%q, %v)", out2, inside2)

	// 12D: SafeRel(".") == true
	if !SafeRel(".") {
		t.Fatal("counterexample 12D no longer reproduces: SafeRel(\".\") == false")
	}
	t.Log("COUNTEREXAMPLE #12D CONFIRMED: SafeRel(\".\") == true")
}
