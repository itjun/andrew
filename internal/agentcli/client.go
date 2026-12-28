// Package agentcli 面板侧的 agent 访问客户端：
// 经 SSH 连接池的 direct-tcpip 隧道访问目标主机上的 spanel-agent HTTP API。
package agentcli

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"andrew/internal/agentapi"
	"andrew/internal/sshd"
)

// AgentPort agent 默认端口（后续可随主机配置扩展）
const AgentPort = "127.0.0.1:39190"

// 请求超时：概览轮询等读库端点要快；按需采集（包列表等）允许更久
const (
	fastTimeout    = 5 * time.Second
	slowTimeout    = 45 * time.Second
	longTimeout    = 120 * time.Second
	statusCacheTTL = 30 * time.Second
)

// ErrAgentUnreachable agent 未安装或未运行（端口拒绝/不通）
var ErrAgentUnreachable = errors.New("agent 不可达（未安装或未运行）")

// ErrNotInstalled token 文件不存在，视为未安装
var ErrNotInstalled = errors.New("agent 未安装")

// 保留传输与响应边界，首页不能把 SSH 失败误报成 Agent 未安装。
var ErrSSHConnection = errors.New("SSH 连接失败")
var ErrAgentResponse = errors.New("agent 响应异常")

// UnconfirmedWrite 表示已尝试写入，但没有拿到可用的回执。调用方应先回读。
type UnconfirmedWrite struct{ Cause error }

func (e *UnconfirmedWrite) Error() string { return e.Cause.Error() }
func (e *UnconfirmedWrite) Unwrap() error { return e.Cause }

// HTTP JSON 契约类型定义在 internal/agentapi；别名保持 Wails 绑定名不变。

type Health = agentapi.Health
type HostInfo = agentapi.HostInfo
type CurrentPoint = agentapi.CurrentPoint
type CurrentResponse = agentapi.CurrentResponse
type RangePoint = agentapi.RangePoint
type RangeResponse = agentapi.RangeResponse
type SummaryRange = agentapi.SummaryRange
type AgentEvent = agentapi.AgentEvent
type WatchStatus = agentapi.WatchStatus
type JarRangePoint = agentapi.JarRangePoint
type WatchRangeResponse = agentapi.WatchRangeResponse
type WatchEventRow = agentapi.WatchEvent
type WatchYAML = agentapi.WatchYAML
type JavaAppInstance = agentapi.JavaAppInstance
type AppShutdownReq = agentapi.AppShutdownReq
type AppShutdownResult = agentapi.AppShutdownResult
type CertBrief = agentapi.CertBrief
type CertCheckSnapshot = agentapi.CertCheckSnapshot

// Status 缓存的 agent 状态（主机列表徽章用）
type Status struct {
	OK           bool      `json:"ok"`
	Version      string    `json:"version"`
	RSSKB        int64     `json:"rssKB"`
	Error        string    `json:"error,omitempty"` // OK=false 时的原因摘要
	NotInstalled bool      `json:"notInstalled,omitempty"`
	CheckedAt    time.Time `json:"checkedAt"`
}

// Client 单个主机的 agent 访问客户端（懒建 HTTP 连接，按主机缓存 token）
type Client struct {
	mgr  *sshd.Manager
	host string
	opt  sshd.ConnectOption
	// 和选项副本共用，移除缓存时令仍在途的操作失效。
	invalidated chan struct{}

	mu     sync.Mutex
	token  string
	client *http.Client
	// 按请求 URI 缓存带 ETag 的响应体，内容未变时 agent 回 304、不重发正文
	etags   map[string]etagEntry
	etagSeq uint64
	// /metrics/current 精简请求不带静态信息，按 agent 给的采集时间复用
	info *HostInfo
}

type etagEntry struct {
	etag string
	body []byte
	seq  uint64
}

const (
	etagCacheMax  = 32
	etagBodyLimit = 4 << 20
)

// 同名主机的并发配置读取共享一个标记。连接失效时移除标记，旧读取不能填回缓存。
type connectionLookup struct {
	readers int
}

// Pool 按主机缓存 Client
type Pool struct {
	mgr  *sshd.Manager
	opts func(host string) (sshd.ConnectOption, error)

	mu      sync.Mutex
	clients map[string]*Client
	lookups map[string]*connectionLookup
	// 状态缓存（避免列表页反复探测）
	statuses map[string]Status
	// 手动刷新与首次探测可能同时在途，只允许最后启动且未失效的探测填回缓存。
	probeSeq uint64
	probing  map[string]uint64
	// 最近一次补拉起时间（节流）
	healedAt map[string]time.Time
}

func NewPool(mgr *sshd.Manager, opts func(host string) (sshd.ConnectOption, error)) *Pool {
	return &Pool{
		mgr:      mgr,
		opts:     opts,
		clients:  map[string]*Client{},
		lookups:  map[string]*connectionLookup{},
		statuses: map[string]Status{},
		probing:  map[string]uint64{},
		healedAt: map[string]time.Time{},
	}
}

// Get 返回（必要时创建）主机的 Client。SSH 配置不可用时返回错误。
func (p *Pool) Get(host string) (*Client, error) {
	return p.get(host, false)
}

// Resolve 读取一次最新配置。多步操作始终复用同一对客户端和连接参数。
func (p *Pool) Resolve(host string) (*Client, sshd.ConnectOption, error) {
	c, err := p.get(host, true)
	if err != nil {
		return nil, sshd.ConnectOption{}, err
	}
	return c, c.opt, nil
}

func (p *Pool) get(host string, isRefresh bool) (*Client, error) {
	p.mu.Lock()
	previous := p.clients[host]
	if !isRefresh && previous != nil && previous.opt.CheckCurrent() == nil {
		p.mu.Unlock()
		return previous, nil
	}
	lookup := p.lookups[host]
	if lookup == nil {
		lookup = &connectionLookup{}
		p.lookups[host] = lookup
	}
	lookup.readers++
	p.mu.Unlock()

	opt, err := p.opts(host)
	p.mu.Lock()
	defer p.mu.Unlock()
	lookup.readers--
	isCurrent := p.lookups[host] == lookup
	if isCurrent && lookup.readers == 0 {
		delete(p.lookups, host)
	}
	if err != nil {
		return nil, err
	}
	if err := opt.CheckCurrent(); err != nil {
		return nil, err
	}
	current := p.clients[host]
	if isCurrent && current != nil && sameConnectOpt(current.opt, opt) {
		return current, nil
	}
	if !isCurrent || current != previous {
		return nil, fmt.Errorf("主机 %s 的连接配置已变化，请重新检查", host)
	}
	// 凭据变化时换新客户端，防止后续提权继续使用旧密码。
	if current != nil {
		p.clearConnectionLocked(host)
	}
	done := make(chan struct{})
	client := &Client{mgr: p.mgr, host: host, opt: opt.WithInvalidation(done), invalidated: done}
	p.clients[host] = client
	return client, nil
}

// sameConnectOpt 判断两份连接参数是否等价：凭据（密码/密钥）、地址、端口或代理任一
// 变化即视为不同，触发 Client 换新。
func sameConnectOpt(a, b sshd.ConnectOption) bool {
	return a.ConnectionID == b.ConnectionID && a.Expired == b.Expired && a.Host == b.Host &&
		a.HostName == b.HostName &&
		a.User == b.User &&
		a.Port == b.Port &&
		a.Password == b.Password &&
		a.IdentityFile == b.IdentityFile &&
		slices.Equal(a.IdentityFiles, b.IdentityFiles) &&
		a.HostKeyAlgos == b.HostKeyAlgos &&
		a.ProxyJump == b.ProxyJump &&
		a.ProxyCommand == b.ProxyCommand &&
		a.IdentityAgent == b.IdentityAgent &&
		a.ForwardAgent == b.ForwardAgent
}

// Status 探测（或读缓存）agent 状态；force 时跳过缓存。
// 未安装一旦确认，除非 force / InvalidateStatus，不再 SSH 探活。
func (p *Pool) Status(host string, force bool) Status {
	return p.status(host, force, nil)
}

// MonitorClient 复用普通监控的状态缓存和自动拉起。先核对连接，探测也只能使用这次核对过的客户端。
func (p *Pool) MonitorClient(host, connectionID string) (*Client, error) {
	c, opt, err := p.Resolve(host)
	if err != nil {
		return nil, err
	}
	if err := opt.RequireConnection(connectionID); err != nil {
		return nil, err
	}
	st := p.status(host, false, c)
	if err := opt.CheckCurrent(); err != nil {
		return nil, err
	}
	if st.NotInstalled {
		return nil, ErrNotInstalled
	}
	return c, nil
}

func (p *Pool) status(host string, force bool, checked *Client) Status {
	p.mu.Lock()
	if checked != nil && p.clients[host] != checked {
		p.mu.Unlock()
		return Status{}
	}
	if !force {
		if st, ok := p.statuses[host]; ok {
			if st.NotInstalled {
				p.mu.Unlock()
				return st
			}
			if time.Since(st.CheckedAt) < statusCacheTTL {
				p.mu.Unlock()
				return st
			}
		}
	}
	p.probeSeq++
	seq := p.probeSeq
	p.probing[host] = seq
	p.mu.Unlock()

	var st Status
	if checked != nil {
		st = p.ProbeClient(checked)
	} else {
		st = p.probe(host)
	}
	p.mu.Lock()
	if p.probing[host] == seq {
		p.statuses[host] = st
		delete(p.probing, host)
	}
	p.mu.Unlock()
	return st
}

// InvalidateStatus 状态变化后清缓存（如刚安装完）
func (p *Pool) InvalidateStatus(host string) {
	p.mu.Lock()
	delete(p.statuses, host)
	delete(p.probing, host)
	p.mu.Unlock()
}

// InvalidateConnection 主机删除或连接变化后，旧凭据、状态和补拉起间隔都不能沿用。
func (p *Pool) InvalidateConnection(host string) {
	p.mu.Lock()
	p.clearConnectionLocked(host)
	p.mu.Unlock()
}

func (p *Pool) clearConnectionLocked(host string) {
	if c := p.clients[host]; c != nil {
		close(c.invalidated)
	}
	delete(p.clients, host)
	delete(p.lookups, host)
	delete(p.statuses, host)
	delete(p.probing, host)
	delete(p.healedAt, host)
}

func (p *Pool) probe(host string) Status {
	c, err := p.Get(host)
	if err != nil {
		return Status{Error: err.Error(), CheckedAt: time.Now()}
	}
	return p.ProbeClient(c)
}

// ProbeClient 只检查已核对的连接。安装过程中按主机名重新解析，可能在换机后误触发新主机的自动拉起。
func (p *Pool) ProbeClient(c *Client) Status {
	ctx, cancel := context.WithTimeout(context.Background(), fastTimeout)
	defer cancel()
	var h Health
	err := c.GetJSON(ctx, "/health", &h)
	if errors.Is(err, ErrAgentUnreachable) && p.tryHeal(c.host, c) {
		rctx, rcancel := context.WithTimeout(context.Background(), fastTimeout)
		err = c.GetJSON(rctx, "/health", &h)
		rcancel()
	}
	if err != nil {
		st := Status{Error: err.Error(), CheckedAt: time.Now()}
		if errors.Is(err, ErrNotInstalled) {
			st.NotInstalled = true
			st.Error = ErrNotInstalled.Error()
		}
		return st
	}
	return Status{OK: true, Version: h.Version, RSSKB: h.RSSKB, CheckedAt: time.Now()}
}

// healInterval 同一主机补拉起的最小间隔，避免 agent 起不来时反复 SSH 提权
const healInterval = 2 * time.Minute

// healCmd 已装 ctl 时补拉起（未在跑才启动）；没有 ctl 输出 missing
const healCmd = `if [ -x /usr/local/bin/spanel-agent-ctl ]; then /usr/local/bin/spanel-agent-ctl ensure; else echo missing; fi`

// tryHeal agent 不可达时经 SSH 执行 ctl ensure（按主机节流）；真正拉起了才返回 true。
// 覆盖无 systemd 主机容器重启、守护循环被杀等场景。
func (p *Pool) tryHeal(host string, c *Client) bool {
	p.mu.Lock()
	if p.clients[host] != c {
		p.mu.Unlock()
		return false
	}
	if last, ok := p.healedAt[host]; ok && time.Since(last) < healInterval {
		p.mu.Unlock()
		return false
	}
	p.healedAt[host] = time.Now()
	p.mu.Unlock()

	out, err := p.mgr.RunAsRoot(host, c.opt, healCmd, sshd.RunOptions{Timeout: 20 * time.Second})
	if err != nil || lastLine(string(out)) != "started" {
		return false
	}
	c.ResetToken()
	time.Sleep(2 * time.Second)
	return true
}

// ============ Client ============

// httpClient 懒建：Transport 的 Dial 走 SSH direct-tcpip；
// HTTP keep-alive 会复用隧道连接（等价于常驻一条 channel）。
// MaxIdleConnsPerHost 限制空闲 channel 积压（sshd 单连接默认 MaxSessions=10，
// 积压过多会被 sshd 关闭 channel，复用时表现为 EOF）。
func (c *Client) httpClient() *http.Client {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.client == nil {
		mgr, host, opt := c.mgr, c.host, c.opt
		c.client = &http.Client{
			Transport: &http.Transport{
				DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
					// addr 参数忽略：永远走目标主机回环的 agent 端口
					return dialViaSSH(ctx, mgr, host, opt)
				},
				MaxIdleConns:        4,
				MaxIdleConnsPerHost: 2,
				IdleConnTimeout:     60 * time.Second,
			},
		}
	}
	return c.client
}

// transientErr 复用/新建隧道连接时被对端关闭等瞬态网络错误（可安全重试幂等请求）
func transientErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	for _, kw := range []string{"eof", "connection reset", "broken pipe", "use of closed", "connection refused", "timeout"} {
		if strings.Contains(msg, kw) {
			return true
		}
	}
	return false
}

func dialViaSSH(ctx context.Context, mgr *sshd.Manager, host string, opt sshd.ConnectOption) (net.Conn, error) {
	type result struct {
		conn net.Conn
		err  error
	}
	ch := make(chan result, 1)
	go func() {
		conn, err := mgr.Dial(host, opt, AgentPort)
		ch <- result{conn, err}
	}()
	select {
	case r := <-ch:
		if r.err != nil {
			// SSH channel 打开失败多为目标机端口未监听（agent 未装/未跑）
			if strings.Contains(r.err.Error(), "connect failed") {
				return nil, fmt.Errorf("%w: %v", ErrAgentUnreachable, r.err)
			}
			return nil, fmt.Errorf("%w: %v", ErrSSHConnection, r.err)
		}
		return r.conn, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// token 懒取：经 SSH 读目标机 token 文件（一次性管理命令）；缓存
func (c *Client) getToken(ctx context.Context) (string, error) {
	if err := c.opt.CheckCurrent(); err != nil {
		return "", err
	}
	c.mu.Lock()
	if c.token != "" {
		t := c.token
		c.mu.Unlock()
		return t, nil
	}
	c.mu.Unlock()

	type result struct {
		out   []byte
		err   error
		stage string
	}
	ch := make(chan result, 1)
	connected := make(chan struct{})
	go func() {
		if _, err := c.mgr.Get(c.host, c.opt); err != nil {
			ch <- result{err: fmt.Errorf("%w: %w", ErrSSHConnection, err), stage: "SSH 连接"}
			return
		}
		close(connected)
		if ctx.Err() != nil {
			return
		}
		// 数据目录为 root 700，普通用户需经 sudo 读取
		out, err := c.mgr.RunAsRoot(c.host, c.opt, "if [ ! -e /var/lib/spanel-agent/token ]; then printf '__spanel_agent_missing__'; else cat /var/lib/spanel-agent/token; fi", sshd.RunOptions{Timeout: fastTimeout})
		ch <- result{out: out, err: err, stage: "读取 Agent 凭据"}
	}()
	var r result
	select {
	case r = <-ch:
	case <-ctx.Done():
		select {
		case <-connected:
			return "", c.stageError("读取 Agent 凭据", ctx.Err())
		default:
			return "", c.stageError("SSH 连接", fmt.Errorf("%w: %w", ErrSSHConnection, ctx.Err()))
		}
	}
	if r.stage == "SSH 连接" {
		return "", c.stageError(r.stage, r.err)
	}
	tok, err := tokenFromRead(r.out, r.err)
	if err != nil {
		return "", c.stageError(r.stage, err)
	}
	c.mu.Lock()
	c.token = tok
	c.mu.Unlock()
	return tok, nil
}

func (c *Client) stageError(stage string, err error) error {
	port := c.opt.Port
	if port == "" {
		port = "22"
	}
	result := "失败"
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		result = "超时"
	} else if errors.Is(err, context.Canceled) {
		result = "已取消"
	}
	return fmt.Errorf("%s%s（%s@%s）：%w", stage, result, c.opt.User, net.JoinHostPort(c.opt.HostName, port), err)
}

func tokenFromRead(out []byte, err error) (string, error) {
	if errors.Is(err, sshd.ErrNoRoot) {
		return "", err
	}
	if err != nil {
		return "", fmt.Errorf("%w: %w", ErrSSHConnection, err)
	}
	tok := lastLine(string(out))
	if tok == "__spanel_agent_missing__" {
		return "", ErrNotInstalled
	}
	if tok == "" {
		return "", errors.New("Agent token 文件为空")
	}
	return tok, nil
}

// lastLine 取最后一个非空行：sudo 首次使用可能先输出提示语，token 总在末尾
func lastLine(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if line := strings.TrimSpace(lines[i]); line != "" {
			return line
		}
	}
	return ""
}

// ResetToken 安装/更换 agent 后调用：清 token，并丢掉可能连着旧进程的空闲连接。
func (c *Client) ResetToken() {
	c.mu.Lock()
	c.token = ""
	if c.client != nil {
		c.client.CloseIdleConnections()
	}
	c.mu.Unlock()
}

// GetJSON GET 并反序列化；slow=true 用于重的按需采集端点。
// 瞬态错误（复用的隧道连接被对端关闭等）自动重试一次——GET 幂等，安全。
func (c *Client) GetJSON(ctx context.Context, path string, out any, slow ...bool) error {
	if cur, ok := out.(*CurrentResponse); ok && path == "/metrics/current" {
		return c.getCurrent(ctx, cur)
	}
	return c.getJSON(ctx, path, out, slow...)
}

// getCurrent 用 info=0 只取最新采样；静态信息仅在 agent 刷新后（InfoAt 变化）重取 /info。
// 旧版 agent 忽略参数、照常返回 info，直接采用并缓存。
func (c *Client) getCurrent(ctx context.Context, out *CurrentResponse) error {
	var lite agentapi.CurrentLiteResponse
	if err := c.getJSON(ctx, "/metrics/current?info=0", &lite); err != nil {
		return err
	}
	if lite.Info == nil {
		c.mu.Lock()
		cached := c.info
		c.mu.Unlock()
		if cached == nil || cached.CollectedAt != lite.InfoAt {
			var info HostInfo
			if err := c.getJSON(ctx, "/info", &info); err != nil {
				return err
			}
			cached = &info
		}
		lite.Info = cached
	}
	c.mu.Lock()
	c.info = lite.Info
	c.mu.Unlock()
	*out = CurrentResponse{Metrics: lite.Metrics, Info: *lite.Info}
	return nil
}

func (c *Client) getJSON(ctx context.Context, path string, out any, slow ...bool) error {
	timeout := fastTimeout
	if len(slow) > 0 && slow[0] {
		timeout = slowTimeout
	}

	attempts := 2
	if strings.SplitN(path, "?", 2)[0] == "/collect/largest-files" {
		// Agent 扫描最多 90 秒，给结果传输留 10 秒；断线后不自动发起第二次扫描。
		timeout = 100 * time.Second
		attempts = 1
	}
	var lastErr error
	for attempt := 0; attempt < attempts; attempt++ {
		ctx, cancel := context.WithTimeout(ctx, timeout)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://agent"+path, nil)
		if err != nil {
			cancel()
			return err
		}
		tok, err := c.getToken(ctx)
		if err != nil {
			cancel()
			return err
		}
		req.Header.Set("Authorization", "Bearer "+tok)
		err = c.do(req, out)
		cancel()
		if err == nil {
			return nil
		}
		lastErr = err
		// agent 未安装/未运行：重试无意义，直接失败
		if errors.Is(err, ErrAgentUnreachable) || errors.Is(err, ErrNotInstalled) {
			return err
		}
		if !transientErr(err) {
			return err
		}
	}
	return lastErr
}

// PostJSON POST JSON body 并反序列化响应
func (c *Client) PostJSON(ctx context.Context, path string, body, out any) error {
	return c.PostJSONTimeout(ctx, path, body, out, slowTimeout)
}

// PostJSONTimeout 与 PostJSON 相同，可指定超时（apt-get update 等）。
func (c *Client) PostJSONTimeout(ctx context.Context, path string, body, out any, d time.Duration) error {
	if d <= 0 {
		d = slowTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, d)
	defer cancel()

	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = strings.NewReader(string(b))
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://agent"+path, reader)
	if err != nil {
		return err
	}
	tok, err := c.getToken(ctx)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+tok)
	req.Header.Set("Content-Type", "application/json")
	return c.do(req, out)
}

func (c *Client) do(req *http.Request, out any) error {
	key := ""
	var cached etagEntry
	if req.Method == http.MethodGet {
		key = req.URL.RequestURI()
		c.mu.Lock()
		cached = c.etags[key]
		c.mu.Unlock()
		if cached.etag != "" {
			req.Header.Set("If-None-Match", cached.etag)
		}
	}
	return c.readResponse(req, func(resp *http.Response) error {
		var body []byte
		if resp.StatusCode == http.StatusNotModified {
			if cached.etag == "" {
				return fmt.Errorf("%w: HTTP 304 但本地无缓存", ErrAgentResponse)
			}
			body = cached.body
		} else {
			var err error
			body, err = io.ReadAll(io.LimitReader(resp.Body, 32<<20))
			if err != nil {
				return c.stageError("读取 Agent 响应", err)
			}
			if key != "" {
				c.rememberBody(key, resp.Header.Get("ETag"), body)
			}
		}
		if out == nil {
			return nil
		}
		return json.Unmarshal(body, out)
	})
}

// rememberBody 记下带 ETag 的响应体；超过条数上限时淘汰最久未写入的一条
func (c *Client) rememberBody(key, etag string, body []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if etag == "" || len(body) > etagBodyLimit {
		delete(c.etags, key)
		return
	}
	if c.etags == nil {
		c.etags = map[string]etagEntry{}
	}
	if _, ok := c.etags[key]; !ok && len(c.etags) >= etagCacheMax {
		oldest, oldestSeq := "", ^uint64(0)
		for k, e := range c.etags {
			if e.seq < oldestSeq {
				oldest, oldestSeq = k, e.seq
			}
		}
		delete(c.etags, oldest)
	}
	c.etagSeq++
	c.etags[key] = etagEntry{etag: etag, body: body, seq: c.etagSeq}
}

func (c *Client) readResponse(req *http.Request, read func(*http.Response) error) error {
	if err := c.opt.CheckCurrent(); err != nil {
		return err
	}
	resp, err := c.httpClient().Do(req)
	if err != nil {
		// 端口拒绝已被 dialViaSSH 归类；其余网络错误统一归为不可达
		if strings.Contains(err.Error(), "connect failed") {
			return fmt.Errorf("%w: %v", ErrAgentUnreachable, err)
		}
		err = c.stageError("请求 Agent 数据", err)
		if req.Method == http.MethodPost {
			return &UnconfirmedWrite{Cause: err}
		}
		return err
	}
	defer resp.Body.Close()
	// 写入协议要求 200 和有效回执。204 等响应不能证明写入失败，重试前仍要核对实际配置。
	if req.Method == http.MethodPost && resp.StatusCode > http.StatusOK && resp.StatusCode < http.StatusMultipleChoices {
		return &UnconfirmedWrite{Cause: fmt.Errorf("%w: HTTP %d", ErrAgentResponse, resp.StatusCode)}
	}
	if resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusNotModified {
		err = read(resp)
		if req.Method == http.MethodPost && err != nil {
			return &UnconfirmedWrite{Cause: err}
		}
		return err
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	if err != nil {
		return c.stageError("读取 Agent 响应", err)
	}

	var e struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(body, &e) == nil && e.Error != "" {
		return fmt.Errorf("%w: %s", ErrAgentResponse, e.Error)
	}
	return fmt.Errorf("%w: HTTP %d", ErrAgentResponse, resp.StatusCode)
}
