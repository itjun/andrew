package aptsource

import (
	"strings"
	"testing"
)

// Counterexample #16 (internal/aptsource/rewrite.go:25-75):
// 16A: Prose comment `# debian official archive http://deb.debian.org/debian bookworm` gets rewritten
//      because trimmed body starts with "deb"!
// 16B: DEB822 .sources file with CRLF blank line (\r\n\r\n) merges main + security stanzas,
//      rewriting the main Debian archive URI to debian-security!
func TestInvariantCounterexample_16_AptSourceCommentAndCRLFStanzaMerge(t *testing.T) {
	mirror, ok := mirrorByID("debian", "aliyun")
	if !ok {
		t.Fatal("aliyun mirror missing")
	}

	// 16A: prose comment rewritten
	commentIn := "# debian official archive http://deb.debian.org/debian bookworm\n"
	outComment := RewriteContent(commentIn, "debian", "/etc/apt/sources.list", mirror)
	if outComment == commentIn {
		t.Fatalf("counterexample 16A no longer reproduces: out=%q", outComment)
	}
	t.Logf("COUNTEREXAMPLE #16A CONFIRMED: prose comment was rewritten:\n  in:  %q\n  out: %q", commentIn, outComment)

	// 16B: CRLF stanza merge causes main archive URI to become debian-security!
	deb822CRLF := "Types: deb\r\nURIs: http://deb.debian.org/debian\r\nSuites: bookworm\r\nComponents: main\r\n\r\n" +
		"Types: deb\r\nURIs: http://security.debian.org/debian-security\r\nSuites: bookworm-security\r\nComponents: main\r\n"
	out822 := RewriteContent(deb822CRLF, "debian", "/etc/apt/sources.list.d/debian.sources", mirror)
	if strings.Count(out822, "debian-security") < 2 {
		t.Fatalf("counterexample 16B no longer reproduces: out=\n%s", out822)
	}
	t.Logf("COUNTEREXAMPLE #16B CONFIRMED: CRLF blank line merged main + security DEB822 stanzas (both URIs rewritten to debian-security!):\n%s", out822)
}
