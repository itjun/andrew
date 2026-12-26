package agent

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"andrew/internal/monitor"
	"andrew/internal/sshd"
)

type processListRunner struct{}

func (processListRunner) Run(_ string, _ sshd.ConnectOption, _ string, _ ...sshd.RunOptions) ([]byte, error) {
	return []byte("PID PPID USER CPU MEM RSS ELAPSED CMD\n42 1 demo 1 1 200 00:30 worker\n"), nil
}

func TestProcessIdentityChangesOnPIDReuse(t *testing.T) {
	root := t.TempDir()
	write := func(file, text string) {
		t.Helper()
		path := filepath.Join(root, file)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
	}
	s := &Server{mc: &MetricCollector{procRoot: root}, collector: monitor.NewCollector(processListRunner{})}
	handler := s.Handler()
	collect := func(boot, start string) string {
		t.Helper()
		write("sys/kernel/random/boot_id", boot+"\n")
		write("42/stat", "42 (demo ) worker) S "+strings.Repeat("0 ", 18)+start+" 0 0")
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/collect/processes", nil))
		var rows []struct {
			Identity string `json:"identity"`
		}
		if json.Unmarshal(response.Body.Bytes(), &rows) != nil || len(rows) != 1 {
			t.Fatalf("进程列表异常: %s", response.Body.String())
		}
		return rows[0].Identity
	}
	write("uptime", "20.75 97.99\n")
	first := collect("boot-a", "1201")
	if first == "" || first != collect("boot-a", "1201") {
		t.Fatal("同一次运行的标识必须非空且稳定")
	}
	if first == collect("boot-a", "1202") || first == collect("boot-b", "1201") {
		t.Fatal("相同命令和 PID 不能掩盖启动时刻或系统启动标识的变化")
	}
	for _, start := range []string{"bad", "2075", "2076"} {
		if collect("boot-b", start) != "" {
			t.Errorf("无法核对或采集开始后才启动的进程只允许查看: %s", start)
		}
	}
	write("uptime", "unknown")
	if collect("boot-b", "1201") != "" {
		t.Fatal("无法确定采集时间时不能给旧列表绑定新进程")
	}
}

func TestSignalRequiresMatchingProcessIdentity(t *testing.T) {
	s := &Server{mc: &MetricCollector{procRoot: t.TempDir()}}
	handler := s.Handler()
	for _, tc := range []struct {
		body string
		want int
	}{
		{`{"pid":1000000000}`, http.StatusBadRequest},
		{`{"pid":0,"identity":"boot:0:1"}`, http.StatusBadRequest},
		{`{"pid":1000000000,"identity":"boot:1000000000:1","force":true}`, http.StatusConflict},
	} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/op/signal-process", strings.NewReader(tc.body)))
		if response.Code != tc.want {
			t.Fatalf("未核实身份的信号应被拒绝，返回 %d，希望 %d", response.Code, tc.want)
		}
	}
}
