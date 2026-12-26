package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"syscall"
	"testing"
	"time"

	"andrew/internal/agentapi"
)

// 只对本用例创建的子进程发送信号。进程句柄不可用时必须拒绝操作。
func TestSignalUsesSelectedChildHandle(t *testing.T) {
	if os.Getenv("ANDREW_SIGNAL_TEST_CHILD") == "1" {
		time.Sleep(time.Minute)
		return
	}
	s := &Server{mc: &MetricCollector{procRoot: "/proc"}, store: newTestStore(t)}
	for _, signal := range []syscall.Signal{syscall.SIGTERM, syscall.SIGKILL} {
		t.Run(signal.String(), func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestSignalUsesSelectedChildHandle$")
			cmd.Env = append(cmd.Environ(), "ANDREW_SIGNAL_TEST_CHILD=1")
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			defer func() {
				if cmd.ProcessState == nil {
					cancel()
					_ = cmd.Wait()
				}
			}()
			pid := uint32(cmd.Process.Pid)
			identity := s.processSnapshot().identity(pid)
			for identity == "" && ctx.Err() == nil {
				time.Sleep(10 * time.Millisecond)
				identity = s.processSnapshot().identity(pid)
			}
			if identity == "" {
				t.Fatal("无法取得测试子进程的启动标识")
			}
			send := func(id string) int {
				t.Helper()
				body, err := json.Marshal(agentapi.ProcessSignal{PID: pid, Identity: id, Force: signal == syscall.SIGKILL})
				if err != nil {
					t.Fatal(err)
				}
				w := httptest.NewRecorder()
				s.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodPost, agentapi.ProcessSignalPath, bytes.NewReader(body)))
				return w.Code
			}
			if send(identity+"-stale") != http.StatusConflict || cmd.Process.Signal(syscall.Signal(0)) != nil {
				t.Fatal("启动标识不匹配时不能发送信号")
			}
			if errors.Is(cmd.Process.WithHandle(func(uintptr) {}), os.ErrNoHandle) {
				if send(identity) != http.StatusConflict {
					t.Fatal("没有进程句柄时必须拒绝操作")
				}
				return
			}
			if code := send(identity); code != http.StatusOK {
				t.Fatalf("向测试子进程发送信号失败: %d", code)
			}
			if err := cmd.Wait(); err == nil || ctx.Err() != nil || cmd.ProcessState.Sys().(syscall.WaitStatus).Signal() != signal {
				t.Fatalf("未按预期信号退出: %v", err)
			}
		})
	}
}
