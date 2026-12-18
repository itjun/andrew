package agentcli

import (
	"context"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"
)

func jsonResponse(r *http.Request, code int, etag, body string) *http.Response {
	h := http.Header{"Content-Type": {"application/json"}}
	if etag != "" {
		h.Set("ETag", etag)
	}
	return &http.Response{StatusCode: code, Header: h, Body: io.NopCloser(strings.NewReader(body)), Request: r}
}

func TestGetJSONReusesBodyOnNotModified(t *testing.T) {
	var sent []string
	c := &Client{token: "t", client: &http.Client{Transport: scanTransport(func(r *http.Request) (*http.Response, error) {
		sent = append(sent, r.Header.Get("If-None-Match"))
		if r.Header.Get("If-None-Match") == `"e1"` {
			return jsonResponse(r, http.StatusNotModified, `"e1"`, ""), nil
		}
		return jsonResponse(r, http.StatusOK, `"e1"`, `[{"service":"api","processUp":true}]`), nil
	})}}
	for i := 0; i < 2; i++ {
		var rows []WatchStatus
		if err := c.GetJSON(context.Background(), "/watch/status", &rows); err != nil {
			t.Fatal(err)
		}
		if len(rows) != 1 || rows[0].Service != "api" || !rows[0].ProcessUp {
			t.Fatalf("第 %d 次读数错误: %+v", i, rows)
		}
	}
	if len(sent) != 2 || sent[0] != "" || sent[1] != `"e1"` {
		t.Fatalf("第二次应带 If-None-Match: %v", sent)
	}
}

func TestRememberBodyBounded(t *testing.T) {
	c := &Client{}
	for i := 0; i < etagCacheMax+5; i++ {
		c.rememberBody("/k"+strings.Repeat("x", i), `"e"`, []byte("{}"))
	}
	if len(c.etags) != etagCacheMax {
		t.Fatalf("缓存条数应封顶 %d，实际 %d", etagCacheMax, len(c.etags))
	}
	if _, ok := c.etags["/k"]; ok {
		t.Fatal("最早的条目应被淘汰")
	}
}

func TestCurrentLiteCachesInfo(t *testing.T) {
	infoAt := int64(100)
	var paths []string
	c := &Client{token: "t", client: &http.Client{Transport: scanTransport(func(r *http.Request) (*http.Response, error) {
		paths = append(paths, r.URL.RequestURI())
		switch r.URL.Path {
		case "/metrics/current":
			return jsonResponse(r, http.StatusOK, "", `{"metrics":{"ts":5,"cpuPercent":12.5},"infoAt":`+itoa(infoAt)+`}`), nil
		case "/info":
			return jsonResponse(r, http.StatusOK, "", `{"hostname":"web","cpuCount":4,"collectedAt":`+itoa(infoAt)+`}`), nil
		}
		return jsonResponse(r, http.StatusNotFound, "", `{"error":"x"}`), nil
	})}}
	read := func() CurrentResponse {
		var cur CurrentResponse
		if err := c.GetJSON(context.Background(), "/metrics/current", &cur); err != nil {
			t.Fatal(err)
		}
		return cur
	}
	cur := read()
	if cur.Metrics.CPUPercent != 12.5 || cur.Info.Hostname != "web" || cur.Info.CPUCount != 4 {
		t.Fatalf("首次应补齐静态信息: %+v", cur)
	}
	read()
	if strings.Join(paths, ",") != "/metrics/current?info=0,/info,/metrics/current?info=0" {
		t.Fatalf("静态信息未变不应重取: %v", paths)
	}
	infoAt = 400
	paths = nil
	read()
	if strings.Join(paths, ",") != "/metrics/current?info=0,/info" {
		t.Fatalf("agent 刷新静态信息后应重取: %v", paths)
	}
}

func TestCurrentLegacyAgentKeepsInfo(t *testing.T) {
	calls := 0
	c := &Client{token: "t", client: &http.Client{Transport: scanTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		return jsonResponse(r, http.StatusOK, "", `{"metrics":{"ts":5},"info":{"hostname":"old","collectedAt":9}}`), nil
	})}}
	var cur CurrentResponse
	if err := c.GetJSON(context.Background(), "/metrics/current", &cur); err != nil {
		t.Fatal(err)
	}
	if cur.Info.Hostname != "old" || calls != 1 {
		t.Fatalf("旧版 agent 照常返回 info，不应再取 /info: %+v calls=%d", cur, calls)
	}
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }
