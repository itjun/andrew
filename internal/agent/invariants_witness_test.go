package agent

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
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

// 旧版按路径删除的接口已移除。即使传入合法绝对路径，也不能绕过证书核对。
func TestInvariantProven_30_HandleDeletePathsSafety(t *testing.T) {
	handler := (&Server{certDir: t.TempDir()}).Handler()
	badInputs := [][]string{
		{"/"}, {"/etc/nginx/cert/example.key"},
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
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("旧版路径删除入口未停用 %v: %d", paths, rec.Code)
		}
	}
}
