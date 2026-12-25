package sshconfig

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"
)

// Counterexample #1A & #1B (internal/sshconfig/parser.go:83-131):
// 1A: Host * after a real Host clobbers preceding host's User & ForwardAgent.
// 1B: Multi-alias `Host web1 web2` leaves web1 with empty HostName/User.
func TestInvariantCounterexample_01_ParseFileWildcardAndMultiAlias(t *testing.T) {
	dir := t.TempDir()

	// 1A: Wildcard clobbering
	p1 := filepath.Join(dir, "cfg1")
	raw1 := "Host web1\n    HostName 10.0.0.1\n    User alice\nHost *\n    User root\n    ForwardAgent yes\n"
	if err := os.WriteFile(p1, []byte(raw1), 0o600); err != nil {
		t.Fatal(err)
	}
	hosts1, err := ParseFile(p1)
	if err != nil {
		t.Fatal(err)
	}
	if len(hosts1) != 1 {
		t.Fatalf("expected 1 host, got %d", len(hosts1))
	}
	// Witness: web1.User was clobbered from "alice" to "root" and ForwardAgent became true!
	if hosts1[0].User != "root" || !hosts1[0].ForwardAgent {
		t.Fatalf("counterexample 1A no longer reproduces (bug may have been fixed!): got %+v", hosts1[0])
	}
	t.Logf("COUNTEREXAMPLE #1A CONFIRMED: Host * clobbered web1 -> User=%q ForwardAgent=%v", hosts1[0].User, hosts1[0].ForwardAgent)

	// 1B: Multi-alias Host a b drops directives on first alias
	p2 := filepath.Join(dir, "cfg2")
	raw2 := "Host web1 web2\n    HostName 10.0.0.1\n    User deploy\n"
	if err := os.WriteFile(p2, []byte(raw2), 0o600); err != nil {
		t.Fatal(err)
	}
	hosts2, err := ParseFile(p2)
	if err != nil {
		t.Fatal(err)
	}
	if len(hosts2) != 2 || hosts2[0].HostName != "" || hosts2[1].HostName != "10.0.0.1" {
		t.Fatalf("counterexample 1B no longer reproduces: got %+v", hosts2)
	}
	t.Logf("COUNTEREXAMPLE #1B CONFIRMED: Host web1 web2 gave web1 HostName=%q while web2 got %q", hosts2[0].HostName, hosts2[1].HostName)
}

// Counterexample #2 (internal/sshconfig/parser.go:142-153):
// splitField splits on '=' inside ProxyCommand argument instead of whitespace delimiter.
func TestInvariantCounterexample_02_SplitFieldEqualsInArgs(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "cfg")
	raw := "Host web1\n    HostName 10.0.0.1\n    ProxyCommand ssh -o StrictHostKeyChecking=no -W %h:%p bastion\n"
	if err := os.WriteFile(p, []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	hosts, err := ParseFile(p)
	if err != nil {
		t.Fatal(err)
	}
	// Witness: ProxyCommand was completely dropped because splitField parsed key as
	// "ProxyCommand ssh -o StrictHostKeyChecking".
	if hosts[0].ProxyCommand != "" {
		t.Fatalf("counterexample 2 no longer reproduces: ProxyCommand=%q", hosts[0].ProxyCommand)
	}
	t.Logf("COUNTEREXAMPLE #2 CONFIRMED: ProxyCommand with '=' silently dropped -> %q", hosts[0].ProxyCommand)
}

// Counterexample #6 (internal/sshconfig/writer.go:422-490):
// DeleteHostFile deletes comments belonging to the immediately following Host block.
func TestInvariantCounterexample_06_DeleteHostFileEatsNextComment(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "config")
	raw := "Host A\n    HostName 1.2.3.4\n\n# Production database (DO NOT DELETE)\nHost B\n    HostName 5.6.7.8\n"
	if err := os.WriteFile(p, []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := DeleteHostFile(p, "A"); err != nil {
		t.Fatal(err)
	}
	after, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(after), "Production database") {
		t.Fatalf("counterexample 6 no longer reproduces: comment was preserved")
	}
	t.Logf("COUNTEREXAMPLE #6 CONFIRMED: DeleteHostFile(\"A\") deleted Host B's preceding comment:\n%s", string(after))
}

// Counterexample #7 (internal/sshconfig/known_hosts.go:71-114):
// WithCheckedHostKey returns early when known_hosts2 matches, discarding pending stale-key cleanup on known_hosts.
func TestInvariantCounterexample_07_WithCheckedHostKeyStaleKeyLeak(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	sshDir := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(sshDir, 0o700); err != nil {
		t.Fatal(err)
	}
	oldKey := genEd25519Pub(t)
	newKey := genEd25519Pub(t)

	// Put OLD key in known_hosts and NEW key in known_hosts2.
	kh1 := filepath.Join(sshDir, "known_hosts")
	kh2 := filepath.Join(sshDir, "known_hosts2")
	oldText := strings.TrimSpace(string(ssh.MarshalAuthorizedKey(oldKey)))
	newText := strings.TrimSpace(string(ssh.MarshalAuthorizedKey(newKey)))
	if err := os.WriteFile(kh1, []byte("10.0.0.1 "+oldText+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(kh2, []byte("10.0.0.1 "+newText+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	changed, err := WithCheckedHostKey("10.0.0.1", "22", "", newKey, func() error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	after1, _ := os.ReadFile(kh1)
	// Witness: returned changed=false and left OLD key intact in known_hosts!
	if changed || !strings.Contains(string(after1), oldText) {
		t.Fatalf("counterexample 7 no longer reproduces: changed=%v kh1=%q", changed, string(after1))
	}
	t.Logf("COUNTEREXAMPLE #7 CONFIRMED: WithCheckedHostKey returned changed=%v while leaving stale key in known_hosts", changed)
}
