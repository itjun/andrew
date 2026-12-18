package agent

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func compactTestHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /big", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"v": strings.Repeat("a", 2000)})
	})
	mux.HandleFunc("GET /small", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]int{"v": 1})
	})
	mux.HandleFunc("GET /fail", func(w http.ResponseWriter, _ *http.Request) {
		writeErr(w, http.StatusNotFound, "nope")
	})
	mux.HandleFunc("GET /stream", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/x-ndjson")
		_, _ = w.Write([]byte("{}\n"))
		_ = http.NewResponseController(w).Flush()
	})
	return compactGET(mux)
}

func TestCompactETagAndNotModified(t *testing.T) {
	h := compactTestHandler()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/small", nil))
	etag := rec.Header().Get("ETag")
	if rec.Code != http.StatusOK || etag == "" || rec.Body.String() != "{\"v\":1}\n" {
		t.Fatalf("首次响应异常: %d %q %q", rec.Code, etag, rec.Body.String())
	}
	req := httptest.NewRequest(http.MethodGet, "/small", nil)
	req.Header.Set("If-None-Match", etag)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
		t.Fatalf("内容未变应回 304 且无正文: %d %d", rec.Code, rec.Body.Len())
	}
}

func TestCompactGzipOnlyWhenAcceptedAndLarge(t *testing.T) {
	h := compactTestHandler()
	req := httptest.NewRequest(http.MethodGet, "/big", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Header().Get("Content-Encoding") != "gzip" || rec.Body.Len() >= 2000 {
		t.Fatalf("大响应应 gzip: %q %d", rec.Header().Get("Content-Encoding"), rec.Body.Len())
	}
	zr, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatal(err)
	}
	plain, _ := io.ReadAll(zr)
	if !strings.Contains(string(plain), strings.Repeat("a", 2000)) {
		t.Fatal("gzip 解压内容不一致")
	}

	for _, tc := range []struct{ path, accept string }{{"/big", ""}, {"/small", "gzip"}} {
		req := httptest.NewRequest(http.MethodGet, tc.path, nil)
		req.Header.Set("Accept-Encoding", tc.accept)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Header().Get("Content-Encoding") != "" {
			t.Fatalf("%s accept=%q 不应 gzip", tc.path, tc.accept)
		}
	}
}

func TestCompactGzipTransparentForGoClient(t *testing.T) {
	srv := httptest.NewServer(compactTestHandler())
	defer srv.Close()
	resp, err := http.Get(srv.URL + "/big")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if !resp.Uncompressed || !strings.Contains(string(body), strings.Repeat("a", 2000)) {
		t.Fatalf("Go 客户端应自动请求并解压 gzip: uncompressed=%v len=%d", resp.Uncompressed, len(body))
	}
}

func TestCompactPassesErrorsAndStreams(t *testing.T) {
	h := compactTestHandler()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/fail", nil))
	if rec.Code != http.StatusNotFound || rec.Header().Get("ETag") != "" || !strings.Contains(rec.Body.String(), "nope") {
		t.Fatalf("错误响应应原样透传: %d %q", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/stream?stream=1", nil))
	if !rec.Flushed || rec.Header().Get("ETag") != "" {
		t.Fatal("流式响应不能被缓冲")
	}
}
