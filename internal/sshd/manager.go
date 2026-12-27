package sshd

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"

	"andrew/internal/prochide"
)

// 连接超时：覆盖 TCP 建连 + SSH 握手/认证全过程
// 注意：ssh.ClientConfig.Timeout 只作用于 TCP Dial，不覆盖握手阶段
const (
	tcpConnectTimeout = 10 * time.Second
	handshakeTimeout  = 15 * time.Second // 含认证；超时必须失败，避免拖死全局锁
)

// keepalive 心跳：从源头减少空闲长连接被防火墙/服务器掐断
const (
	keepaliveInterval  = 15 * time.Second // 心跳间隔
	keepaliveTimeout   = 5 * time.Second  // 单次心跳发送的超时
	keepaliveMaxMissed = 3                // 连续无响应次数，超过判死关闭连接
)

// 终端独立连接的心跳：判死必须保守。
// 心跳目的有二：空闲保活（防防火墙掐空闲连接）+ 检测半开连接。
// 「尽快发现断开」是错误目标：真断开时用户输入写失败自己会暴露，
// 而判死会 Close 连接、连带杀掉远端 PTY 里正在跑的进程（git 等），代价远大于晚发现。
// 参数对齐 OpenSSH ServerAliveInterval 的量级：单次超时容忍 RTT 尖峰（8s），
// 连续 3 次无响应（约 38s）才判死——Wi-Fi/VPN 抖动几秒不再误杀终端会话。
const (
	termKeepaliveInterval  = 10 * time.Second
	termKeepaliveTimeout   = 8 * time.Second
	termKeepaliveMaxMissed = 3
)

// errKeepaliveTimeout 标识单次心跳超时
var errKeepaliveTimeout = errors.New("keepalive timeout")

// Manager 维护每个 Host 一个长连接 ssh.Client，按需开 Session
// 设计原则：
//   - 一个 host → 一个 ssh.Client（TCP 复用）
//   - 同一 host 上跑多条命令各自开 Session
//   - 连接失败/断开时自动清理，下次重新建立
//   - dial 不持锁：握手可能很慢/挂死，绝不能阻塞其它 host
type Manager struct {
	mu    sync.Mutex
	conns map[string]*clientEntry // host -> 连接
}

type clientEntry struct {
	connectionID string
	client       *ssh.Client
	created      time.Time
	cancel       context.CancelFunc // 停止 keepalive 心跳
}

func NewManager() *Manager {
	return &Manager{conns: map[string]*clientEntry{}}
}

// ConnectOption 建立连接的可选项
type ConnectOption struct {
	ConnectionID  string
	Expired       <-chan struct{}
	Host          string // ssh config 里的 Host 别名（或直接 IP）
	HostName      string // 实际 IP/域名
	User          string
	Port          string // 留空则 22
	IdentityFile  string
	IdentityFiles []string // 多个 IdentityFile；IdentityFile 保留兼容旧调用方
	HostKeyAlgos  string   // 逗号分隔的 SSH host-key 算法；空值使用 Go SSH 默认值
	HostKeyCheck  ssh.HostKeyCallback
	ProxyJump     string // 可选跳板机；当前 Go 直连器保留该信息供上层适配
	ProxyCommand  string // Go 连接器不执行任意 shell 命令；非空时显式报错
	IdentityAgent string // Unix SSH agent socket；为空时尝试 SSH_AUTH_SOCK
	ForwardAgent  bool
	Password      string // 与 IdentityFile 二选一；也可同时给（密钥优先）
	invalidated   <-chan struct{}
}

// WithInvalidation 在主机配置的有效期之外，同时跟踪 Agent 客户端是否已被替换。
func (opt ConnectOption) WithInvalidation(done <-chan struct{}) ConnectOption {
	opt.invalidated = done
	return opt
}

func (opt ConnectOption) CheckCurrent() error {
	select {
	case <-opt.invalidated:
	case <-opt.Expired:
	default:
		return nil
	}
	return opt.connectionChanged()
}

func (opt ConnectOption) connectionChanged() error {
	return fmt.Errorf("主机 %s 的连接配置已变化，请重新检查", opt.Host)
}

// RequireConnection 校验用户看到的连接版本。空版本无法证明是同一台主机。
func (opt ConnectOption) RequireConnection(id string) error {
	if id == "" || id != opt.ConnectionID {
		return opt.connectionChanged()
	}
	return opt.CheckCurrent()
}

// Get 返回一个 host 对应的 ssh.Client；若不存在则建立
// host 参数作为缓存 key，应该唯一标识一个目标（通常是 ssh config 里的 Host 别名）
//
// 注意：不做 NewSession 健康检查。之前每次 Get 都用 NewSession 测试连接存活，
// 失败就 Close 整个 client —— 这会断开该主机上正在使用的终端 session（PTY）。
// 连接存活性改由 Run 的重试机制兜底（仅连接级失败时重建，不 Close 旧连接）。
func (m *Manager) Get(host string, opt ConnectOption) (*ssh.Client, error) {
	// 快路径：复用已有连接
	m.mu.Lock()
	if err := opt.CheckCurrent(); err != nil {
		m.mu.Unlock()
		return nil, err
	}
	if entry, ok := m.conns[host]; ok {
		if entry.connectionID != opt.ConnectionID {
			m.mu.Unlock()
			return nil, opt.connectionChanged()
		}
		client := entry.client
		m.mu.Unlock()
		return client, nil
	}
	m.mu.Unlock()

	// 2) dial 不持锁：握手卡死时不应阻塞其它 host 的 Get/Close
	client, err := m.dial(opt)
	if err != nil {
		return nil, err
	}

	// 3) 写回缓存；若并发已有人先连上，丢弃本次连接、复用已有
	ctx, cancel := context.WithCancel(context.Background())
	m.mu.Lock()
	// 握手期间主机可能已被重新配置。旧请求既不能覆盖缓存，也不能借用新连接。
	if err := opt.CheckCurrent(); err != nil {
		m.mu.Unlock()
		cancel()
		_ = client.Close()
		return nil, err
	}
	if entry, ok := m.conns[host]; ok {
		existing := entry.client
		m.mu.Unlock()
		cancel()
		_ = client.Close()
		if entry.connectionID != opt.ConnectionID {
			return nil, opt.connectionChanged()
		}
		return existing, nil
	}
	m.conns[host] = &clientEntry{connectionID: opt.ConnectionID, client: client, created: time.Now(), cancel: cancel}
	m.mu.Unlock()
	go m.keepaliveLoop(host, client, ctx)
	return client, nil
}

// GetClient 是 Get 的公开别名，供 sftp 等第三方包直接复用 *ssh.Client
func (m *Manager) GetClient(host string, opt ConnectOption) (*ssh.Client, error) {
	return m.Get(host, opt)
}

// DialNew 建立一条独立 SSH 连接（不进连接池）。
// 供终端 PTY 等需要与面板采集隔离的长会话使用，避免共享连接时互相反压。
// 调用方负责在会话结束时 Close 释放连接。
func (m *Manager) DialNew(opt ConnectOption) (*ssh.Client, error) {
	return m.dial(opt)
}

// DialNewKeepalive 建立独立 SSH 连接并启动激进心跳。
// 心跳连续失败会 Close 连接，促使终端 session.Wait 返回 error，前端据此自动重连。
// 返回的 cancel 用于会话正常关闭时停止心跳；调用方仍负责 Close client。
func (m *Manager) DialNewKeepalive(opt ConnectOption) (*ssh.Client, context.CancelFunc, error) {
	client, err := m.dial(opt)
	if err != nil {
		return nil, nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	go keepaliveStandalone(client, ctx)
	return client, cancel, nil
}

// keepaliveStandalone 终端专用心跳：不碰连接池，失败则关连接。
func keepaliveStandalone(client *ssh.Client, ctx context.Context) {
	ticker := time.NewTicker(termKeepaliveInterval)
	defer ticker.Stop()
	missed := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := sendKeepaliveWithTimeout(client, termKeepaliveTimeout); err != nil {
				missed++
				if missed >= termKeepaliveMaxMissed {
					_ = client.Close()
					return
				}
			} else {
				missed = 0
			}
		}
	}
}

// Dial 经 host 的 SSH 连接建立 direct-tcpip 通道，返回等效的 TCP 连接。
// 与本地端口转发（ssh -L）等价，但不开本地端口、复用连接池与 keepalive。
// 用于访问目标主机上的 agent（127.0.0.1:39190）等回环服务。
//
// 错误分级（与 Run 的 errSessionCreate 原则一致，只对连接级故障重建）：
//   - "connect failed"：目标端口未监听被 sshd 拒绝，SSH 连接本身健康——
//     直接返回错误，绝不能删缓存重建（否则健康连接被反复丢弃泄漏，
//     keepalive 永不失败导致连接与 goroutine 无界累积）
//   - 其余错误（网络断/对端 sshd 死）：连接级故障，重建后重试一次
func (m *Manager) Dial(host string, opt ConnectOption, addr string) (net.Conn, error) {
	client, err := m.Get(host, opt)
	if err != nil {
		return nil, err
	}
	conn, err := client.Dial("tcp", addr)
	if err == nil {
		return conn, nil
	}
	if strings.Contains(err.Error(), "connect failed") {
		return nil, err
	}
	// 连接级失败：从缓存移除（不 Close，保护终端 session），重建后重试一次
	m.mu.Lock()
	if e, ok := m.conns[host]; ok && e.client == client {
		delete(m.conns, host)
	}
	m.mu.Unlock()
	client2, err2 := m.Get(host, opt)
	if err2 != nil {
		return nil, err
	}
	return client2.Dial("tcp", addr)
}

// DropClient 把这一只已经失效的 client 移出连接池并关掉。
// 只匹配指针，避免并发建连时误删刚拨好的新连接。下次 Get 会重新拨号。
func (m *Manager) DropClient(host string, client *ssh.Client) {
	if client == nil {
		return
	}
	m.mu.Lock()
	entry, ok := m.conns[host]
	if !ok || entry.client != client {
		m.mu.Unlock()
		return
	}
	cancel := entry.cancel
	delete(m.conns, host)
	m.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	_ = client.Close()
}

// Drop 丢掉该主机当前缓存的连接。列目录等操作发现连接已死时用，让下一次重新拨号。
func (m *Manager) Drop(host string) {
	m.mu.Lock()
	entry, ok := m.conns[host]
	if !ok {
		m.mu.Unlock()
		return
	}
	client := entry.client
	cancel := entry.cancel
	delete(m.conns, host)
	m.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	if client != nil {
		_ = client.Close()
	}
}

// Close 释放指定 host 的连接
func (m *Manager) Close(host string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if entry, ok := m.conns[host]; ok {
		entry.cancel()
		_ = entry.client.Close()
		delete(m.conns, host)
	}
}

// CloseAll 释放所有连接（应用退出时调用）
func (m *Manager) CloseAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, entry := range m.conns {
		entry.cancel()
		_ = entry.client.Close()
	}
	m.conns = map[string]*clientEntry{}
}

// keepaliveLoop 周期发心跳保活；连续无响应超过阈值则判死并关闭连接，
// 同时从缓存移除该连接，使下一次 Get 重新建连。
func (m *Manager) keepaliveLoop(host string, client *ssh.Client, ctx context.Context) {
	ticker := time.NewTicker(keepaliveInterval)
	defer ticker.Stop()
	missed := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := sendKeepalive(client); err != nil {
				missed++
				if missed >= keepaliveMaxMissed {
					m.mu.Lock()
					if e, ok := m.conns[host]; ok && e.client == client {
						delete(m.conns, host)
					}
					m.mu.Unlock()
					_ = client.Close()
					return
				}
			} else {
				missed = 0
			}
		}
	}
}

// sendKeepalive 发一次 keepalive@openssh.com 请求；带超时，避免半开连接永久阻塞。
func sendKeepalive(client *ssh.Client) error {
	return sendKeepaliveWithTimeout(client, keepaliveTimeout)
}

func sendKeepaliveWithTimeout(client *ssh.Client, timeout time.Duration) error {
	done := make(chan error, 1)
	go func() {
		_, _, err := client.SendRequest("keepalive@openssh.com", true, nil)
		done <- err
	}()
	select {
	case err := <-done:
		return err
	case <-time.After(timeout):
		return errKeepaliveTimeout
	}
}

func (m *Manager) dial(opt ConnectOption) (*ssh.Client, error) {
	port := opt.Port
	if port == "" {
		port = "22"
	}
	if opt.HostName == "" {
		return nil, fmt.Errorf("HostName 不能为空")
	}
	if opt.User == "" {
		return nil, fmt.Errorf("User 不能为空")
	}

	if opt.ProxyCommand != "" {
		return nil, fmt.Errorf("主机 %s 使用了 ProxyCommand，Go 连接器不执行任意命令；请改用系统 SSH 终端或配置可用的 ProxyJump", opt.Host)
	}
	if opt.ForwardAgent {
		return nil, fmt.Errorf("主机 %s 启用了 ForwardAgent；Go 连接器暂不提供 agent 转发，请使用原生 SSH 终端", opt.Host)
	}

	var auths []ssh.AuthMethod
	// 1. 密钥优先。OpenSSH 允许多个 IdentityFile；旧调用方仍可使用
	// IdentityFile 单值字段，Panel JSON 则通过 IdentityFiles 传完整列表。
	identityPaths := append([]string{}, opt.IdentityFiles...)
	if opt.IdentityFile != "" {
		identityPaths = append([]string{opt.IdentityFile}, identityPaths...)
	}
	seenIdentity := map[string]bool{}
	for _, path := range identityPaths {
		path = strings.TrimSpace(path)
		if path == "" || seenIdentity[path] {
			continue
		}
		seenIdentity[path] = true
		if signer := loadSigner(path); signer != nil {
			auths = append(auths, ssh.PublicKeys(signer))
		}
	}
	// 2. 密码（password + keyboard-interactive，兼容只开后者的服务器）
	if opt.Password != "" {
		pass := opt.Password
		auths = append(auths, ssh.Password(pass))
		auths = append(auths, ssh.KeyboardInteractive(
			func(user, instruction string, questions []string, echos []bool) ([]string, error) {
				_ = user
				_ = instruction
				_ = echos
				answers := make([]string, len(questions))
				for i := range questions {
					answers[i] = pass
				}
				return answers, nil
			},
		))
	}
	var agentConn net.Conn
	agentPath := strings.TrimSpace(opt.IdentityAgent)
	if agentPath == "$SSH_AUTH_SOCK" || agentPath == "${SSH_AUTH_SOCK}" {
		agentPath = os.Getenv("SSH_AUTH_SOCK")
	}
	if agentPath == "" && opt.Password == "" && len(identityPaths) == 0 {
		agentPath = os.Getenv("SSH_AUTH_SOCK")
	}
	if agentPath != "" && !strings.EqualFold(agentPath, "none") {
		var err error
		agentConn, err = net.DialTimeout("unix", agentPath, 2*time.Second)
		if err == nil {
			auths = append(auths, ssh.PublicKeysCallback(agent.NewClient(agentConn).Signers))
		}
	}
	if len(auths) == 0 {
		if agentConn != nil {
			_ = agentConn.Close()
		}
		return nil, fmt.Errorf("没有可用的认证方式（密钥或密码）")
	}
	if agentConn != nil {
		defer agentConn.Close()
	}

	config := &ssh.ClientConfig{
		User:            opt.User,
		Auth:            auths,
		Timeout:         tcpConnectTimeout,           // 仅 TCP；完整握手见下方 SetDeadline
		HostKeyCallback: ssh.InsecureIgnoreHostKey(), // 内部工具，不做 host key 校验
	}
	if opt.HostKeyCheck != nil {
		config.HostKeyCallback = opt.HostKeyCheck
	}
	if strings.TrimSpace(opt.HostKeyAlgos) != "" {
		algorithms, err := parseHostKeyAlgorithms(opt.HostKeyAlgos)
		if err != nil {
			return nil, err
		}
		config.HostKeyAlgorithms = algorithms
	}
	addr := net.JoinHostPort(opt.HostName, port)

	var raw net.Conn
	var err error
	if opt.ProxyJump != "" {
		raw, err = dialProxyJump(addr, opt.ProxyJump)
	} else {
		raw, err = dialTCPOnce(addr)
	}
	if err != nil && opt.ProxyJump == "" && shouldRetryLAN(addr, err) {
		TriggerLocalNetworkPrivacy()
		raw, err = retryDialTCP(addr)
	}
	if err != nil {
		return nil, wrapDialErr(addr, err)
	}
	_ = raw.SetDeadline(time.Now().Add(handshakeTimeout))

	cc, chans, reqs, err := ssh.NewClientConn(raw, addr, config)
	if err != nil {
		_ = raw.Close()
		return nil, fmt.Errorf("连接 %s 失败: %w", addr, err)
	}
	// 握手成功后清掉 deadline，长连接后续由业务超时控制
	_ = raw.SetDeadline(time.Time{})

	return ssh.NewClient(cc, chans, reqs), nil
}

func parseHostKeyAlgorithms(value string) ([]string, error) {
	var algorithms []string
	for _, item := range strings.Split(value, ",") {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		if strings.HasPrefix(item, "+") || strings.HasPrefix(item, "-") || strings.HasPrefix(item, "^") {
			return nil, fmt.Errorf("Go SSH 暂不支持 HostKeyAlgorithms 修饰符: %s", item)
		}
		algorithms = append(algorithms, item)
	}
	if len(algorithms) == 0 {
		return nil, fmt.Errorf("HostKeyAlgorithms 为空")
	}
	return algorithms, nil
}

func loadSigner(path string) ssh.Signer {
	if strings.HasPrefix(path, "~/") {
		home, _ := os.UserHomeDir()
		path = home + path[1:]
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	signer, err := ssh.ParsePrivateKey(b)
	if err != nil {
		return nil
	}
	return signer
}

// dialProxyJump uses the system ssh only as a byte transport. It keeps all
// arbitrary OpenSSH command semantics out of the Go connector while still
// making a simple ProxyJump usable by Monitor/SFTP/Agent.
func dialProxyJump(addr, jump string) (net.Conn, error) {
	jump = strings.TrimSpace(jump)
	if jump == "" {
		return nil, fmt.Errorf("ProxyJump 不能为空")
	}
	if strings.Contains(jump, ",") {
		return nil, fmt.Errorf("暂不支持多级 ProxyJump: %s", jump)
	}
	cmd := exec.Command("ssh", "-T", "-o", "ConnectTimeout=15", "-W", addr, "--", jump)
	prochide.Hide(cmd)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, fmt.Errorf("创建 ProxyJump stdin 失败: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, fmt.Errorf("创建 ProxyJump stdout 失败: %w", err)
	}
	cmd.Stderr = io.Discard
	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		_ = stdout.Close()
		return nil, fmt.Errorf("启动 ProxyJump 失败: %w", err)
	}
	return &proxyJumpConn{cmd: cmd, reader: stdout, writer: stdin}, nil
}

type proxyJumpConn struct {
	cmd    *exec.Cmd
	reader io.ReadCloser
	writer io.WriteCloser
	once   sync.Once
}

func (c *proxyJumpConn) Read(p []byte) (int, error)  { return c.reader.Read(p) }
func (c *proxyJumpConn) Write(p []byte) (int, error) { return c.writer.Write(p) }
func (c *proxyJumpConn) LocalAddr() net.Addr         { return proxyJumpAddr("local") }
func (c *proxyJumpConn) RemoteAddr() net.Addr        { return proxyJumpAddr("proxy") }
func (c *proxyJumpConn) SetDeadline(time.Time) error { return nil }
func (c *proxyJumpConn) SetReadDeadline(time.Time) error {
	return nil
}
func (c *proxyJumpConn) SetWriteDeadline(time.Time) error {
	return nil
}
func (c *proxyJumpConn) Close() error {
	var result error
	c.once.Do(func() {
		_ = c.writer.Close()
		_ = c.reader.Close()
		if c.cmd.Process != nil {
			_ = c.cmd.Process.Kill()
		}
		result = c.cmd.Wait()
	})
	return result
}

type proxyJumpAddr string

func (a proxyJumpAddr) Network() string { return "ssh-proxy" }
func (a proxyJumpAddr) String() string  { return string(a) }
