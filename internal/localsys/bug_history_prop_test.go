package localsys

import (
	"fmt"
	mrand "math/rand/v2"
	"strings"
	"testing"
)

// Property test for commit 503a9b2:
// ∀ Windows drive letter A-Z and trailing slash/backslash variants:
// windowsDriveRootName and storageDirName return "<LETTER>:\" (never "\" or "/").
// For nested Windows paths, storageDirName returns the final path segment.
func TestProp_WindowsDriveRootAndStorageDirName_503a9b2(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(503, 92))
	suffixes := []string{"", `\`, "/", `\\`, "//"}
	for ch := byte('a'); ch <= 'z'; ch++ {
		for _, letter := range []byte{ch, ch - 32} {
			want := fmt.Sprintf(`%c:\`, ch-32)
			for _, suf := range suffixes {
				in := fmt.Sprintf("%c:%s", letter, suf)
				gotRoot, ok := windowsDriveRootName(in)
				if !ok || gotRoot != want {
					t.Fatalf("windowsDriveRootName(%q) = (%q, %v), want (%q, true)", in, gotRoot, ok, want)
				}
				gotDir := storageDirName(in)
				if gotDir != want {
					t.Fatalf("storageDirName(%q) = %q, want %q", in, gotDir, want)
				}
			}
		}
	}

	// Non-root nested paths on Windows & POSIX must return their final segment, never "\" or ".".
	segs := []string{"Users", "Projects", "Program Files", "文档", "cache-01", "var", "log"}
	for i := 0; i < 150; i++ {
		letter := byte('A' + rng.IntN(26))
		depth := 1 + rng.IntN(4)
		parts := make([]string, depth)
		for j := range parts {
			parts[j] = segs[rng.IntN(len(segs))]
		}
		sep := `\`
		if rng.IntN(2) == 1 {
			sep = "/"
		}
		full := fmt.Sprintf("%c:%s%s", letter, sep, strings.Join(parts, sep))
		if rng.IntN(2) == 1 {
			full += sep
		}
		if _, isRoot := windowsDriveRootName(full); isRoot {
			t.Fatalf("nested path %q misclassified as drive root", full)
		}
		got := storageDirName(full)
		if got != parts[len(parts)-1] {
			t.Fatalf("storageDirName(%q) = %q, want %q", full, got, parts[len(parts)-1])
		}
	}
}
