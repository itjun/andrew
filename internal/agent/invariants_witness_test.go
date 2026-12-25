package agent

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path"
	"strings"
	"testing"
)

// Counterexample #19B (internal/agent/watch_shutdown.go:96-105 & api.go:433):
// validScreenName("") returns false, making handleAppShutdown reject all non-screen services with HTTP 400.
func TestInvariantCounterexample_19_NonScreenShutdownBlocked(t *testing.T) {
	if validScreenName("") {
		t.Fatal("counterexample 19B no longer reproduces: validScreenName(\"\") == true")
	}
	t.Log("COUNTEREXAMPLE #19B CONFIRMED: validScreenName(\"\") == false blocks shutdown of non-screen services")
}

// PROVEN INVARIANT #30 (internal/agent/api.go:467-495):
// handleDeletePaths rejects relative paths, single-quote shell injection, option injection (-rf),
// and canonicalized systemRoots (/etc/, /tmp/../etc, /usr/.).
func TestInvariantProven_30_HandleDeletePathsSafety(t *testing.T) {
	s := &Server{}
	badInputs := [][]string{
		{"/"},
		{"/etc"},
		{"/etc/"},
		{"/tmp/../etc"},
		{"/usr/."},
		{"-rf"},
		{"relative/path"},
		{"/tmp/foo'; rm -rf /; echo '"},
	}
	for _, paths := range badInputs {
		body, _ := json.Marshal(map[string]any{"paths": paths})
		req := httptest.NewRequest(http.MethodPost, "/op/delete-paths", bytes.NewReader(body))
		rec := httptest.NewRecorder()
		s.handleDeletePaths(rec, req)
		if rec.Code == http.StatusOK {
			t.Fatalf("PROVEN #30 VIOLATED: handleDeletePaths accepted dangerous paths %v", paths)
		}
		// Double-check the canonical path invariant.
		for _, p := range paths {
			c := path.Clean(p)
			if strings.HasPrefix(c, "/") && !strings.Contains(c, "'") && !systemRoots[c] {
				t.Fatalf("unexpectedly valid test vector %q -> %q", p, c)
			}
		}
	}
}
