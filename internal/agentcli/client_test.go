package agentcli

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"andrew/internal/sshd"
)

func TestWatchPostNeedsConfirmationAfterIncompleteResponse(t *testing.T) {
	for _, response := range []struct {
		status int
		body   string
	}{
		{http.StatusOK, `{"ok":true}`}, {http.StatusOK, `{"ok":`}, {http.StatusOK, ""},
		{http.StatusNoContent, ""}, {http.StatusBadRequest, `{"error":"invalid"}`},
	} {
		calls := 0
		client := &Client{token: "fixture", client: &http.Client{Transport: scanTransport(func(r *http.Request) (*http.Response, error) {
			calls++
			if r.Method != http.MethodPost || r.URL.Path != "/admin/watch" {
				t.Fatalf("unexpected request %s %s", r.Method, r.URL.Path)
			}
			return &http.Response{StatusCode: response.status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(response.body))}, nil
		})}}
		var receipt struct{ OK bool }
		err := client.PostJSON(t.Context(), "/admin/watch", WatchYAML{YAML: "services: []"}, &receipt)
		var unknown *UnconfirmedWrite
		if response.status == http.StatusBadRequest {
			if !errors.Is(err, ErrAgentResponse) || errors.As(err, &unknown) {
				t.Fatalf("明确拒绝应直接返回: %v", err)
			}
		} else if response.body == `{"ok":true}` {
			if err != nil || !receipt.OK {
				t.Fatalf("正常回执: %v", err)
			}
		} else if !errors.As(err, &unknown) {
			t.Fatalf("HTTP %d 缺少完整回执时应先回读: %v", response.status, err)
		}
		if calls != 1 {
			t.Fatalf("不能自动重发写入，共发送 %d 次", calls)
		}
	}
}

func TestLateProbeCannotRestoreStaleStatus(t *testing.T) {
	for _, mode := range []string{"refresh", "invalidate"} {
		t.Run(mode, func(t *testing.T) {
			started, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
			calls := 0
			pool := NewPool(nil, func(string) (sshd.ConnectOption, error) {
				calls++
				if calls == 1 {
					close(started)
					<-release
					return sshd.ConnectOption{}, errors.New("old")
				}
				return sshd.ConnectOption{}, errors.New("new")
			})
			go func() {
				defer close(done)
				pool.Status("host", false)
			}()
			<-started
			if mode == "refresh" {
				pool.Status("host", true)
			} else {
				pool.InvalidateStatus("host")
			}
			close(release)
			<-done
			if got := pool.Status("host", false); got.Error != "new" || calls != 2 {
				t.Fatalf("status = %q, probes = %d", got.Error, calls)
			}
		})
	}
}

func TestMonitorClientReusesProbeForCheckedConnection(t *testing.T) {
	pool := NewPool(nil, func(host string) (sshd.ConnectOption, error) {
		return sshd.ConnectOption{Host: host, HostName: "local.invalid", ConnectionID: "current"}, nil
	})
	client, _, err := pool.Resolve("demo")
	if err != nil {
		t.Fatal(err)
	}
	probes := 0
	client.token = "fixture"
	client.client = &http.Client{Transport: scanTransport(func(r *http.Request) (*http.Response, error) {
		probes++
		if r.URL.Path != "/health" {
			t.Fatalf("非预期的请求 %s", r.URL.Path)
		}
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("{}"))}, nil
	})}
	if _, err := pool.MonitorClient("demo", "stale"); err == nil || probes != 0 {
		t.Fatal("版本不符时不能探测或尝试启动同名主机上的 Agent")
	}
	for range 2 {
		if got, err := pool.MonitorClient("demo", "current"); err != nil || got != client {
			t.Fatalf("监控没有复用已核对的连接: %v", err)
		}
	}
	if probes != 1 || !pool.Status("demo", false).OK {
		t.Fatalf("同一连接应共用一次健康检查，实际 %d", probes)
	}
	pool.statuses["demo"] = Status{NotInstalled: true}
	if _, err := pool.MonitorClient("demo", "current"); !errors.Is(err, ErrNotInstalled) || probes != 1 {
		t.Fatalf("应保留未安装状态的快速返回: %v", err)
	}
}

func TestConnectionChangeDuringLookup(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	pool := NewPool(nil, func(host string) (sshd.ConnectOption, error) {
		select {
		case <-started:
			return sshd.ConnectOption{Host: host, HostName: "new.invalid"}, nil
		default:
		}
		close(started)
		<-release
		return sshd.ConnectOption{Host: host, HostName: "old.invalid"}, nil
	})
	result := make(chan error, 1)
	go func() {
		_, err := pool.Get("host")
		result <- err
	}()
	<-started
	pool.InvalidateConnection("host")
	current, err := pool.Get("host")
	if err != nil {
		t.Fatal(err)
	}
	close(release)
	if err := <-result; err == nil {
		t.Error("连接已变化，旧请求不能继续使用旧地址或自动转到新地址")
	}
	if got, err := pool.Get("host"); err != nil || got != current {
		t.Fatal("旧配置晚到后覆盖了同名主机的新连接")
	}
}

func TestAgentOperationKeepsOriginalTarget(t *testing.T) {
	target := "old.invalid"
	pool := NewPool(nil, func(host string) (sshd.ConnectOption, error) {
		return sshd.ConnectOption{Host: host, HostName: target}, nil
	})
	old, first, err := pool.Resolve("host")
	if err != nil || first.CheckCurrent() != nil {
		t.Fatalf("初次获取连接失败 %v", err)
	}
	pool.InvalidateStatus("host")
	if first.CheckCurrent() != nil {
		t.Fatal("刷新状态不能中断正在进行的操作")
	}
	target = "new.invalid"
	next, second, err := pool.Resolve("host")
	if err != nil || next == old || second.HostName != target || second.CheckCurrent() != nil {
		t.Fatal("同名主机换地址后应使用新连接")
	}
	if first.CheckCurrent() == nil {
		t.Fatal("旧任务不能继续访问同名主机")
	}
	old.token = "cached"
	if _, err := old.getToken(context.Background()); err == nil {
		t.Fatal("旧客户端不能继续使用缓存的凭据")
	}
	if current, err := pool.Get("host"); err != nil || current != next {
		t.Fatal("旧任务影响了新连接")
	}
	pool.InvalidateConnection("host")
	if second.CheckCurrent() == nil {
		t.Fatal("删除主机后既有操作应失效")
	}
}

func TestSSHTimeoutReportsTargetAndStage(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	accepted := make(chan net.Conn, 1)
	go func() {
		conn, acceptErr := listener.Accept()
		if acceptErr == nil {
			accepted <- conn
		}
	}()
	host, port, _ := net.SplitHostPort(listener.Addr().String())
	mgr := sshd.NewManager()
	defer mgr.CloseAll()
	client := &Client{mgr: mgr, host: "timeout-test", opt: sshd.ConnectOption{HostName: host, Port: port, User: "root", Password: "test-only"}}
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	err = client.GetJSON(ctx, "/health", nil)
	select {
	case conn := <-accepted:
		conn.Close()
	case <-time.After(time.Second):
		t.Fatal("SSH connection did not reach the test listener")
	}
	if !errors.Is(err, context.DeadlineExceeded) || !errors.Is(err, ErrSSHConnection) {
		t.Fatalf("SSH timeout lost its cause or classification: %v", err)
	}
	for _, part := range []string{"SSH 连接超时", "root@" + listener.Addr().String()} {
		if !strings.Contains(err.Error(), part) {
			t.Fatalf("timeout should identify stage and target %q: %v", part, err)
		}
	}
}

func TestUnavailableAgentDoesNotMeanNotInstalled(t *testing.T) {
	pool := NewPool(nil, nil)
	pool.healedAt["test"] = time.Now()
	pool.clients["test"] = &Client{host: "test", token: "test-only", client: &http.Client{
		Transport: scanTransport(func(*http.Request) (*http.Response, error) {
			return nil, ErrAgentUnreachable
		}),
	}}
	status := pool.probe("test")
	if status.OK || status.NotInstalled || !strings.Contains(status.Error, "agent 不可达") {
		t.Fatalf("unreachable port must preserve the failure, not report missing installation: %+v", status)
	}
}

func TestAgentRequestTimeoutPreservesStageAndCause(t *testing.T) {
	client := &Client{token: "test-only", opt: sshd.ConnectOption{HostName: "192.0.2.10", User: "root"}, client: &http.Client{
		Transport: scanTransport(func(*http.Request) (*http.Response, error) {
			return nil, context.DeadlineExceeded
		}),
	}}
	err := client.GetJSON(context.Background(), "/health", nil)
	if !errors.Is(err, context.DeadlineExceeded) || !strings.Contains(err.Error(), "请求 Agent 数据超时（root@192.0.2.10:22）") {
		t.Fatalf("missing Agent request stage: %v", err)
	}
}

func TestTokenReadPreservesFailureReason(t *testing.T) {
	for _, tc := range []struct {
		name, output string
		err, want    error
	}{
		{"文件缺失", "__spanel_agent_missing__", nil, ErrNotInstalled},
		{"SSH 断线", "", errors.New("handshake failed"), ErrSSHConnection},
		{"无提权权限", "", sshd.ErrNoRoot, sshd.ErrNoRoot},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := tokenFromRead([]byte(tc.output), tc.err)
			if !errors.Is(err, tc.want) {
				t.Fatalf("期望 %v，得到 %v", tc.want, err)
			}
		})
	}
	if _, err := tokenFromRead(nil, nil); err == nil || errors.Is(err, ErrNotInstalled) {
		t.Fatal("空 token 应报错，不得误报未安装")
	}
	if token, err := tokenFromRead([]byte("sudo notice\ntest-token\n"), nil); err != nil || token != "test-token" {
		t.Fatal("应正确读取最后一行 token")
	}
}

func TestSameConnectOpt(t *testing.T) {
	base := sshd.ConnectOption{
		Host: "h", HostName: "192.168.60.6", User: "debian", Port: "22",
		IdentityFiles: []string{"~/.ssh/id_ed25519"},
	}
	if !sameConnectOpt(base, base) {
		t.Fatal("相同参数应判定相等")
	}
	diff := base
	diff.Password = "secret"
	if sameConnectOpt(base, diff) {
		t.Fatal("密码变化应判定不等")
	}
	diff = base
	diff.User = "root"
	if sameConnectOpt(base, diff) {
		t.Fatal("用户变化应判定不等")
	}
	diff = base
	diff.Port = "2222"
	if sameConnectOpt(base, diff) {
		t.Fatal("端口变化应判定不等")
	}
	diff = base
	diff.IdentityFiles = []string{"~/.ssh/id_rsa", "~/.ssh/id_ed25519"}
	if sameConnectOpt(base, diff) {
		t.Fatal("密钥列表变化应判定不等")
	}
}

// Resolve 在凭据更新后必须换新 Client：getToken/tryHeal 的 sudo 提权用的是
// Client 冻结的连接参数，复用旧 Client 会让补填的密码永远不生效。
func TestResolveSwapsStaleClient(t *testing.T) {
	opt := sshd.ConnectOption{Host: "h", HostName: "192.168.60.6", User: "debian"}
	p := NewPool(nil, func(string) (sshd.ConnectOption, error) { return opt, nil })
	c1, _, err := p.Resolve("h")
	if err != nil {
		t.Fatal(err)
	}
	if again, _, err := p.Resolve("h"); err != nil || again != c1 {
		t.Fatal("参数未变时应复用缓存 Client")
	}
	opt.Password = "new-secret"
	c2, _, err := p.Resolve("h")
	if err != nil || c2 == c1 {
		t.Fatal("密码变化后应替换为新 Client")
	}
	if c2.opt.Password != "new-secret" {
		t.Fatal("新 Client 应携带新密码")
	}
}
