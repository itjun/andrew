package groupid

import (
	mrand "math/rand/v2"
	"regexp"
	"strings"
	"testing"
)

var validGroupIDRe = regexp.MustCompile(`^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$`)

// Property test for commit df4261b:
// Validate accepts iff TrimSpace(s) matches ^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$
// (no mandatory 2-digit prefix, and always filename/path-safe).
func TestProp_ValidateCharacterSetAndFilenameSafety_df4261b(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(42, 61))
	alphabet := "abcXYZ019-_ /.\\:*?\"<>|"
	for i := 0; i < 400; i++ {
		n := rng.IntN(16)
		b := make([]byte, n)
		for j := range b {
			b[j] = alphabet[rng.IntN(len(alphabet))]
		}
		s := string(b)
		err := Validate(s)
		wantOK := validGroupIDRe.MatchString(strings.TrimSpace(s))
		if (err == nil) != wantOK {
			t.Fatalf("trial %d: Validate(%q) err=%v, wantOK=%v", i, s, err, wantOK)
		}
		if err == nil && strings.ContainsAny(s, `/\`) {
			t.Fatalf("trial %d: accepted path separator in %q", i, s)
		}
	}

	// Explicitly verify non-numeric-prefix IDs (the bug fixed in df4261b).
	for _, okID := range []string{"prod", "web-cluster", "A1-b2-C3", "01-legacy"} {
		if err := Validate(okID); err != nil {
			t.Fatalf("valid non-numeric-prefix group ID %q rejected: %v", okID, err)
		}
	}
}
