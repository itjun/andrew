package agentcli

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"andrew/internal/monitor"
)

type diskTreeTestTransport struct{ target *url.URL }

func (d diskTreeTestTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	req := r.Clone(r.Context())
	req.URL.Host = d.target.Host
	return http.DefaultTransport.RoundTrip(req)
}

func diskTreeTestClient(t *testing.T, handler http.HandlerFunc) *Client {
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	target, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	return &Client{token: "test", client: &http.Client{Transport: diskTreeTestTransport{target}}}
}

func TestDiskTreeStreamBeforeResponseEnds(t *testing.T) {
	received := make(chan struct{})
	c := diskTreeTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("stream") != "1" || r.URL.Query().Get("root") != "/a & b" || r.Header.Get("Authorization") != "Bearer test" {
			t.Error("wrong request")
		}
		w.Header().Set("Content-Type", "application/x-ndjson")
		io.WriteString(w, `{"progress":{"root":{"path":"/a & b","size":15},"files":1}}`+"\n")
		w.(http.Flusher).Flush()
		select {
		case <-received:
		case <-r.Context().Done():
			return
		}
		io.WriteString(w, `{"result":{"root":{"path":"/a & b","isDir":true,"size":20},"scannedFiles":2}}`+"\n")
	})
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	result, err := c.ScanDiskTree(ctx, "/a & b", 6, 48, func(p monitor.DiskTreeProgress) {
		if p.Files != 1 || p.Root.Size != 15 {
			t.Errorf("unexpected progress: %+v", p)
		}
		close(received)
	})
	if err != nil || result.Root.Size != 20 {
		t.Fatalf("err %v, result %+v", err, result)
	}
}

func TestDiskTreeLegacyAndStreamErrors(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		status     int
		wantErr    string
	}{
		{"legacy", `{"root":{"isDir":true,"path":"/","size":22}}`, 200, ""},
		{"interrupted", `{"progress":{"root":{"path":"/","size":11}}}`, 200, "未收到完整"},
		{"busy", `{"error":"已有磁盘扫描正在运行"}`, 409, "已有磁盘扫描"},
		{"wrong mount", `{"result":{"root":{"path":"/other","isDir":true}}}`, 200, "未收到完整"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := diskTreeTestClient(t, func(w http.ResponseWriter, r *http.Request) {
				if tc.name != "legacy" {
					w.Header().Set("Content-Type", "application/x-ndjson")
				}
				w.WriteHeader(tc.status)
				io.WriteString(w, tc.body+"\n")
			})
			result, err := c.ScanDiskTree(context.Background(), "/", 6, 48, func(monitor.DiskTreeProgress) {})
			if tc.wantErr == "" {
				if err != nil || result.Root.Size != 22 || result.ScannedFiles != nil {
					t.Fatalf("legacy: %+v, %v", result, err)
				}
			} else if err == nil || !strings.Contains(err.Error(), tc.wantErr) || result.Root.Size != 0 {
				t.Fatalf("unexpected error or partial final: %v, %+v", err, result)
			}
		})
	}
}

func TestDiskTreeCancelClosesStream(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	c := diskTreeTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/x-ndjson")
		io.WriteString(w, `{"progress":{"root":{"path":"/","size":11}}}`+"\n")
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	})
	_, err := c.ScanDiskTree(ctx, "/", 6, 48, func(monitor.DiskTreeProgress) { cancel() })
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err=%v", err)
	}
}
