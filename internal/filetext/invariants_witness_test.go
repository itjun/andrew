package filetext

import "testing"

// Counterexample #17 (internal/filetext/detect.go:25-60, 184-191):
// 17A: IsLikelyText rejects valid UTF-16LE ASCII text because of 0x00 bytes.
// 17B: DetectLineEnding scans raw UTF-16LE bytes, misclassifying CRLF as "Mixed"
//      and misclassifying single-character U+4E0A ('上' = 0x0A 0x4E) with zero newlines as "LF"!
func TestInvariantCounterexample_17_UTF16DetectionAndLineEndingContradictions(t *testing.T) {
	// 17A: UTF-16LE "hello\r\n"
	utf16CRLF := []byte{
		0xFF, 0xFE,
		'a', 0x00,
		0x0D, 0x00,
		0x0A, 0x00,
		'b', 0x00,
	}
	if IsLikelyText(utf16CRLF) {
		t.Fatal("counterexample 17A no longer reproduces: IsLikelyText accepted UTF-16LE")
	}
	t.Log("COUNTEREXAMPLE #17A CONFIRMED: IsLikelyText rejected valid UTF-16LE text")

	// 17B-1: UTF-16LE CRLF reported as "Mixed"
	le1 := DetectLineEnding(utf16CRLF)
	if le1 != "Mixed" {
		t.Fatalf("counterexample 17B-1 no longer reproduces: got %q, expected Mixed", le1)
	}
	t.Logf("COUNTEREXAMPLE #17B-1 CONFIRMED: DetectLineEnding(UTF-16LE \"a\\r\\nb\") = %q (want CRLF)", le1)

	// 17B-2: UTF-16LE "上" (U+4E0A = 0x0A 0x4E, zero newlines) reported as "LF"!
	utf16Shang := []byte{0xFF, 0xFE, 0x0A, 0x4E}
	le2 := DetectLineEnding(utf16Shang)
	if le2 != "LF" {
		t.Fatalf("counterexample 17B-2 no longer reproduces: got %q, expected LF", le2)
	}
	t.Logf("COUNTEREXAMPLE #17B-2 CONFIRMED: DetectLineEnding(UTF-16LE \"上\") = %q (zero newlines in decoded text!)", le2)
}
