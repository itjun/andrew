package sshconfig

import (
	"crypto/ed25519"
	"crypto/rand"
	"errors"
	"fmt"
	mrand "math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"
)

func genSafeIdent(r *mrand.Rand, minLen, maxLen int) string {
	const alpha = "abcdefghijklmnopqrstuvwxyz0123456789"
	n := minLen + r.IntN(maxLen-minLen+1)
	b := make([]byte, n)
	for i := range b {
		b[i] = alpha[r.IntN(len(alpha))]
	}
	return string(b)
}

func genEd25519Pub(t *testing.T) ssh.PublicKey {
	t.Helper()
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	sp, err := ssh.NewPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	return sp
}

// Property test for commit 874d48d:
// ∀ valid HostConfig (including HostKeyAlgorithms, ProxyJump, IdentityFile, Port, User):
// ParseFile(renderHostBlock(h)) round-trips all fields losslessly.
func TestProp_HostConfigRoundTrip_874d48d(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(874, 48))
	algos := []string{"", "ssh-ed25519", "ssh-rsa,ssh-ed25519", "+ssh-rsa"}
	for i := 0; i < 150; i++ {
		cfg := HostConfig{
			Name:         "host-" + genSafeIdent(rng, 3, 10),
			HostName:     fmt.Sprintf("10.%d.%d.%d", rng.IntN(255), rng.IntN(255), 1+rng.IntN(254)),
			User:         "u" + genSafeIdent(rng, 2, 8),
			Port:         fmt.Sprintf("%d", 22+rng.IntN(60000)),
			IdentityFile: "~/.ssh/id_" + genSafeIdent(rng, 3, 8),
			ProxyJump:    "",
			HostKeyAlgos: algos[rng.IntN(len(algos))],
			ForwardAgent: rng.IntN(2) == 1,
		}
		if rng.IntN(2) == 1 {
			cfg.ProxyJump = "bastion-" + genSafeIdent(rng, 2, 6)
		}
		if rng.IntN(3) == 0 {
			cfg.Port = ""
		}

		dir := t.TempDir()
		p := filepath.Join(dir, "config")
		block := renderHostBlock(cfg)
		if err := os.WriteFile(p, []byte(block), 0o600); err != nil {
			t.Fatal(err)
		}
		hosts, err := ParseFile(p)
		if err != nil {
			t.Fatalf("trial %d: ParseFile failed: %v\nblock:\n%s", i, err, block)
		}
		if len(hosts) != 1 {
			t.Fatalf("trial %d: got %d hosts, want 1", i, len(hosts))
		}
		got := hosts[0]
		if got.Name != cfg.Name || got.HostName != cfg.HostName || got.User != cfg.User ||
			got.Port != cfg.Port || got.ProxyJump != cfg.ProxyJump ||
			got.HostKeyAlgos != cfg.HostKeyAlgos || got.ForwardAgent != cfg.ForwardAgent {
			t.Fatalf("trial %d: round-trip mismatch\nwant: %+v\ngot:  %+v", i, cfg, got)
		}
	}
}

// Property test for commit 874d48d:
// ∀ k ∈ [1..12] consecutive same-second backups produce k distinct files without overwriting.
func TestProp_SameSecondBackupUniqueness_874d48d(t *testing.T) {
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config")
	const k = 12
	contents := make([]string, k)
	for i := 0; i < k; i++ {
		contents[i] = fmt.Sprintf("Host h%d\n    HostName 10.0.0.%d\n", i, i+1)
		if err := os.WriteFile(cfgPath, []byte(contents[i]), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := backup(cfgPath); err != nil {
			t.Fatalf("backup %d failed: %v", i, err)
		}
	}
	matches, err := filepath.Glob(cfgPath + ".bak.*")
	if err != nil {
		t.Fatal(err)
	}
	if len(matches) != k {
		t.Fatalf("got %d distinct backups, want %d (same-second overwrite!)", len(matches), k)
	}
	seenContent := map[string]bool{}
	for _, m := range matches {
		b, err := os.ReadFile(m)
		if err != nil {
			t.Fatal(err)
		}
		seenContent[string(b)] = true
	}
	for i, want := range contents {
		if !seenContent[want] {
			t.Fatalf("backup content %d lost after %d rapid backups", i, k)
		}
	}
}

// Property test for commit 152ece5:
// hostKeyIdentities normalizes port "" and "22" identically and rejects all OpenSSH metacharacters.
func TestProp_KnownHostIdentities_152ece5(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(152, 5))
	badChars := []string{" ", "\t", "\r", "\n", ",", "*", "?", "!", "|", "#", "@"}
	for i := 0; i < 150; i++ {
		host := fmt.Sprintf("node-%s.example.com", genSafeIdent(rng, 2, 8))
		entryEmpty, idsEmpty, err := hostKeyIdentities(host, "", "")
		if err != nil {
			t.Fatalf("valid host %q rejected: %v", host, err)
		}
		entry22, ids22, err := hostKeyIdentities(host, "22", "")
		if err != nil {
			t.Fatalf("valid host %q port 22 rejected: %v", host, err)
		}
		if entryEmpty != entry22 || strings.Join(idsEmpty, ";") != strings.Join(ids22, ";") {
			t.Fatalf("port '' vs '22' diverged: (%q,%v) vs (%q,%v)", entryEmpty, idsEmpty, entry22, ids22)
		}

		// Inject metacharacter → must reject.
		bad := badChars[rng.IntN(len(badChars))]
		if _, _, err := hostKeyIdentities(host+bad+"x", "22", ""); err == nil {
			t.Fatalf("metacharacter %q in host was not rejected", bad)
		}
	}
}

// Property test for commit 152ece5:
// removeKnownHostEntries preserves sibling hosts on comma-separated lines and all unrelated lines.
func TestProp_KnownHostSharedLinePreservation_152ece5(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(152, 99))
	pubA := strings.TrimSpace(string(ssh.MarshalAuthorizedKey(genEd25519Pub(t))))
	pubB := strings.TrimSpace(string(ssh.MarshalAuthorizedKey(genEd25519Pub(t))))
	for i := 0; i < 100; i++ {
		target := fmt.Sprintf("10.1.%d.%d", rng.IntN(200), 1+rng.IntN(200))
		sibling := fmt.Sprintf("10.2.%d.%d", rng.IntN(200), 1+rng.IntN(200))
		other := fmt.Sprintf("10.3.%d.%d", rng.IntN(200), 1+rng.IntN(200))
		_, ids, err := hostKeyIdentities(target, "22", "")
		if err != nil {
			t.Fatal(err)
		}
		content := strings.Join([]string{
			"# keep this comment",
			fmt.Sprintf("%s,%s %s", target, sibling, pubA),
			fmt.Sprintf("%s %s", other, pubB),
			"",
		}, "\n")
		next, hashed := removeKnownHostEntries(content, ids)
		if hashed {
			t.Fatalf("trial %d: plain entries should not set hashed=true", i)
		}
		if next == content {
			t.Fatalf("trial %d: target was not removed", i)
		}
		if strings.Contains(next, target) {
			t.Fatalf("trial %d: target %q still present in:\n%s", i, target, next)
		}
		if !strings.Contains(next, sibling+" "+pubA) {
			t.Fatalf("trial %d: sibling %q lost from shared line:\n%s", i, sibling, next)
		}
		if !strings.Contains(next, other+" "+pubB) || !strings.Contains(next, "# keep this comment") {
			t.Fatalf("trial %d: unrelated line corrupted:\n%s", i, next)
		}
	}
}

// Property test for commit 152ece5:
// WithKnownHostKey + WithCheckedHostKey upsert idempotency & atomic rollback on save failure.
func TestProp_KnownHostUpsertAndRollback_152ece5(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	sshDir := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(sshDir, 0o700); err != nil {
		t.Fatal(err)
	}
	khPath := filepath.Join(sshDir, "known_hosts")
	rng := mrand.New(mrand.NewPCG(152, 777))

	for i := 0; i < 25; i++ {
		host := fmt.Sprintf("192.168.%d.%d", rng.IntN(200), 1+rng.IntN(200))
		port := fmt.Sprintf("%d", 22+rng.IntN(1000))
		k1 := genEd25519Pub(t)
		k2 := genEd25519Pub(t)

		if err := WithKnownHostKey(host, port, "", k1, func() error { return nil }); err != nil {
			t.Fatalf("trial %d: upsert k1 failed: %v", i, err)
		}
		beforeBytes, err := os.ReadFile(khPath)
		if err != nil {
			t.Fatal(err)
		}
		// Checked upsert with same key must be a no-op (changed=false, identical bytes).
		changed, err := WithCheckedHostKey(host, port, "", k1, func() error { return nil })
		if err != nil || changed {
			t.Fatalf("trial %d: idempotent check got changed=%v err=%v", i, changed, err)
		}
		afterSame, _ := os.ReadFile(khPath)
		if string(afterSame) != string(beforeBytes) {
			t.Fatalf("trial %d: idempotent check mutated known_hosts", i)
		}

		// Failing saveConfig must atomically roll back known_hosts to exact pre-call bytes.
		wantErr := errors.New("simulated save failure")
		if err := WithKnownHostKey(host, port, "", k2, func() error { return wantErr }); !errors.Is(err, wantErr) {
			t.Fatalf("trial %d: expected rollback error, got %v", i, err)
		}
		afterRollback, _ := os.ReadFile(khPath)
		if string(afterRollback) != string(beforeBytes) {
			t.Fatalf("trial %d: rollback did not restore exact known_hosts bytes", i)
		}
	}
}
