package updater

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"testing"
)

// PROVEN INVARIANT #27 (internal/updater/manifest.go:108-145, version.go:47-58):
// ParseManifest fails closed on any tampered byte, wrong key, wrong signature length,
// or >1 MiB payload BEFORE JSON unmarshaling.
func TestInvariantProven_27_FailClosedManifestVerification(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	m := Manifest{
		Version:             "v1.5.0",
		MinSupportedVersion: "v1.0.0",
		ReleasedAt:          "2026-12-24T00:00:00Z",
		Assets: map[string]Asset{
			"darwin-arm64": {
				Name:   "andrew.zip",
				URL:    "https://example.com/andrew.zip",
				SHA256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
				Size:   1024,
			},
		},
	}
	raw, _ := json.Marshal(m)
	sig := Sign(priv, raw)

	// Valid manifest + signature succeeds.
	got, err := ParseManifest(raw, sig, pub)
	if err != nil || got.Version != "v1.5.0" {
		t.Fatalf("valid manifest rejected: %+v err=%v", got, err)
	}

	// Single-bit flip in payload fails closed.
	tampered := append([]byte(nil), raw...)
	tampered[len(tampered)-2] ^= 0x01
	if _, err := ParseManifest(tampered, sig, pub); err == nil {
		t.Fatal("PROVEN #27 VIOLATED: tampered payload accepted")
	}

	// Single-bit flip in signature fails closed.
	badSig := append([]byte(nil), sig...)
	badSig[0] ^= 0x80
	if _, err := ParseManifest(raw, badSig, pub); err == nil {
		t.Fatal("PROVEN #27 VIOLATED: tampered signature accepted")
	}

	// Wrong key fails closed.
	otherPub, _, _ := ed25519.GenerateKey(rand.Reader)
	if _, err := ParseManifest(raw, sig, otherPub); err == nil {
		t.Fatal("PROVEN #27 VIOLATED: wrong public key accepted")
	}

	// Oversized payload (> 1 MiB) rejected before signature check.
	huge := make([]byte, maxManifestBytes+1)
	if _, err := ParseManifest(huge, sig, pub); err == nil {
		t.Fatal("PROVEN #27 VIOLATED: oversized payload accepted")
	}
}
