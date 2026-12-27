package app

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"andrew/internal/agentcli"
	"andrew/internal/agentinstall"
	"andrew/internal/agentres"
	"andrew/internal/sshd"
)

// Agent agent 状态与历史数据服务（数据全部来自目标主机上的 spanel-agent）
type Agent App

func agentPoolGet[T any](s *Agent, host, path string, heavy ...bool) (T, error) {
	var zero T
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return zero, err
	}
	var out T
	err = cli.GetJSON(context.Background(), path, &out, heavy...)
	return out, err
}

// AgentStatus 探测主机 agent 状态（30s 缓存；force 跳过缓存）
func (s *Agent) AgentStatus(host string, force bool) (agentcli.Status, error) {
	return s.agentPool.Status(host, force), nil
}

// AgentRange 历史时间序列（from/to 为 Unix 秒；src: auto/raw/agg）
func (s *Agent) AgentRange(host string, from, to int64, src string) (agentcli.RangeResponse, error) {
	if src == "" {
		src = "auto"
	}
	q := url.Values{"from": {strconv.FormatInt(from, 10)}, "to": {strconv.FormatInt(to, 10)}, "src": {src}}
	return agentPoolGet[agentcli.RangeResponse](s, host, "/metrics/range?"+q.Encode())
}

// AgentWatchStatus 分层探活卡片
func (s *Agent) AgentWatchStatus(host string) ([]agentcli.WatchStatus, error) {
	return agentPoolGet[[]agentcli.WatchStatus](s, host, "/watch/status", true)
}

// AgentWatchInstances Java 应用实例表
func (s *Agent) AgentWatchInstances(host string) ([]agentcli.JavaAppInstance, error) {
	return agentPoolGet[[]agentcli.JavaAppInstance](s, host, "/watch/instances", true)
}

// AgentAppShutdown 下线单个 Java 实例（SIGTERM → 轮询 → SIGKILL → screen quit）
func (s *Agent) AgentAppShutdown(host string, req agentcli.AppShutdownReq, connectionID string) (agentcli.AppShutdownResult, error) {
	cli, _, err := s.resolveTarget(host, connectionID)
	if err != nil {
		return agentcli.AppShutdownResult{}, err
	}
	var r agentcli.AppShutdownResult
	err = cli.PostJSON(context.Background(), "/op/app-shutdown", req, &r)
	return r, err
}

// AgentWatchRange JAR 采样序列
func (s *Agent) AgentWatchRange(host, service string, from, to int64) (agentcli.WatchRangeResponse, error) {
	q := url.Values{"from": {strconv.FormatInt(from, 10)}, "to": {strconv.FormatInt(to, 10)}}
	if service != "" {
		q.Set("service", service)
	}
	return agentPoolGet[agentcli.WatchRangeResponse](s, host, "/watch/range?"+q.Encode(), true)
}

// AgentWatchEvents 分层探活事件
func (s *Agent) AgentWatchEvents(host, service string, from, to int64) ([]agentcli.WatchEventRow, error) {
	q := url.Values{}
	if from > 0 {
		q.Set("from", strconv.FormatInt(from, 10))
	}
	if to > 0 {
		q.Set("to", strconv.FormatInt(to, 10))
	}
	if service != "" {
		q.Set("service", service)
	}
	path := "/watch/events"
	if enc := q.Encode(); enc != "" {
		path += "?" + enc
	}
	return agentPoolGet[[]agentcli.WatchEventRow](s, host, path, true)
}

// 连接可能在检查后或在队列等待期间被替换。只使用核对过的同一份连接。
func (s *Agent) resolveTarget(host, connectionID string) (*agentcli.Client, sshd.ConnectOption, error) {
	cli, opt, err := s.agentPool.Resolve(host)
	if err == nil {
		err = opt.RequireConnection(connectionID)
	}
	return cli, opt, err
}

// AgentGetWatch 拉取 watch.yml
func (s *Agent) AgentGetWatch(host, connectionID string) (agentcli.WatchYAML, error) {
	cli, opt, err := s.resolveTarget(host, connectionID)
	if err != nil {
		return agentcli.WatchYAML{}, err
	}
	var out struct {
		YAML *string `json:"yaml"`
	}
	if err := cli.GetJSON(context.Background(), "/admin/watch", &out); err != nil {
		return agentcli.WatchYAML{}, err
	}
	if out.YAML == nil {
		return agentcli.WatchYAML{}, fmt.Errorf("读取监视配置失败")
	}
	return agentcli.WatchYAML{YAML: *out.YAML}, opt.CheckCurrent()
}

type WatchSaveResult struct {
	IsConfirmed bool   `json:"isConfirmed"`
	Message     string `json:"message,omitempty"`
}

// AgentPutWatch 下发并热加载 watch.yml
func (s *Agent) AgentPutWatch(host, yamlText, connectionID string) (WatchSaveResult, error) {
	cli, opt, err := s.resolveTarget(host, connectionID)
	if err != nil {
		return WatchSaveResult{}, err
	}
	var out struct {
		OK bool `json:"ok"`
	}
	err = cli.PostJSON(context.Background(), "/admin/watch", agentcli.WatchYAML{YAML: yamlText}, &out)
	if err != nil {
		var unknown *agentcli.UnconfirmedWrite
		if errors.As(err, &unknown) {
			return WatchSaveResult{Message: err.Error()}, nil
		}
		return WatchSaveResult{}, err
	}
	if !out.OK {
		return WatchSaveResult{Message: "未收到监视配置的保存确认"}, nil
	}
	return WatchSaveResult{IsConfirmed: true}, opt.CheckCurrent()
}

// ============ 安装 / 更新 / 卸载（SSH 管理面，一次性命令） ============

// AgentLatestVersion 面板内置的 agent 版本（前端比对显示「可更新」）
func (s *Agent) AgentLatestVersion() string {
	return agentres.AgentVersion
}

// CheckAgent 安装后或概览无数据时的自检：服务 / 通信 / 版本 / 采集 / 磁盘 / 内存。
// 若刚启动尚无采样，会再等 3 秒重试一次。
func (s *Agent) CheckAgent(host, connectionID string) (agentcli.CheckReport, error) {
	host = strings.TrimSpace(host)
	if host == "" {
		return agentcli.CheckReport{}, fmt.Errorf("主机名不能为空")
	}
	in := agentcli.CheckInput{PanelVersion: agentres.AgentVersion}

	cli, opt, err := s.resolveTarget(host, connectionID)
	if err != nil {
		in.ProbeErr = err
		in.HealthErr = err
		return agentcli.BuildCheckReport(in), nil
	}
	if s.installer != nil {
		info, perr := s.installer.Probe(host, opt)
		in.ProbeErr = perr
		if perr == nil && !info.BinaryKnown {
			in.ProbeErr = fmt.Errorf("未能确认 Agent 是否已安装")
		}
		in.HasBinary = info.HasBinary
		in.ServiceState = info.ServiceState
		in.InitMode = info.InitMode
	} else {
		in.ProbeErr = fmt.Errorf("Agent 探测不可用")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	in.HealthErr = cli.GetJSON(ctx, "/health", &in.Health)
	cancel()

	fetchCurrent := func() {
		cctx, ccancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer ccancel()
		var cur agentcli.CurrentResponse
		in.CurrentErr = cli.GetJSON(cctx, "/metrics/current", &cur)
	}
	if in.HealthErr == nil {
		fetchCurrent()
		if in.Health.Written == 0 || agentcli.IsNoSampleData(in.CurrentErr) {
			time.Sleep(3 * time.Second)
			hctx, hcancel := context.WithTimeout(context.Background(), 8*time.Second)
			_ = cli.GetJSON(hctx, "/health", &in.Health)
			hcancel()
			fetchCurrent()
		}
	}
	if err := opt.CheckCurrent(); err != nil {
		return agentcli.CheckReport{}, err
	}
	return agentcli.BuildCheckReport(in), nil
}

// AgentBatchResult 批量安装/更新单台结果
type AgentBatchResult struct {
	Host    string `json:"host"`
	OK      bool   `json:"ok"`
	Version string `json:"version"` // 成功时安装到的版本
	Error   string `json:"error,omitempty"`
}

// AgentTarget 绑定到用户检查过的连接。重试只能沿用原版本。
type AgentTarget struct {
	Host         string `json:"host"`
	ConnectionID string `json:"connectionId"`
	Action       string `json:"action"` // install / upgrade / uninstall
}

const agentBatchConcurrency = 16

func (s *Agent) checkTargets(targets []AgentTarget, isUninstall bool) error {
	if len(targets) == 0 {
		return fmt.Errorf("请选择要处理的主机")
	}
	seen := make(map[string]bool, len(targets))
	for i := range targets {
		target := &targets[i]
		target.Host = strings.TrimSpace(target.Host)
		isAllowed := target.Action == "install" || target.Action == "upgrade"
		if isUninstall {
			isAllowed = target.Action == "uninstall"
		}
		if !isAllowed || target.Host == "" || seen[target.Host] || target.ConnectionID == "" {
			return fmt.Errorf("操作目标无效或重复，请重新检查")
		}
		seen[target.Host] = true
		if _, err := (*App)(s).checkedConnection(target.Host, target.ConnectionID); err != nil {
			return err
		}
	}
	return nil
}

// AgentBatchRepair 安装与更新均以执行时探测到的状态为准。
func (s *Agent) AgentBatchRepair(targets []AgentTarget) ([]AgentBatchResult, error) {
	if err := s.checkTargets(targets, false); err != nil {
		return nil, err
	}
	return runAgentBatch(targets, s.installAgentOn), nil
}

func runAgentBatch(targets []AgentTarget, process func(string, string) (string, error)) []AgentBatchResult {
	results := make([]AgentBatchResult, len(targets))
	jobs := make(chan int)
	var wg sync.WaitGroup
	for i := 0; i < min(agentBatchConcurrency, len(targets)); i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range jobs {
				target := targets[idx]
				result := AgentBatchResult{Host: target.Host}
				version, err := process(target.Host, target.ConnectionID)
				if err != nil {
					result.Error = err.Error()
				} else {
					result.OK, result.Version = true, version
				}
				results[idx] = result
			}
		}()
	}
	for i := range targets {
		jobs <- i
	}
	close(jobs)
	wg.Wait()
	return results
}

// AgentInstallEvent 单台安装进度事件（事件名 agent-install-progress），
// 前端安装对话框据此刷新步骤条。step 取 probe/upload/replace/start/verify/done/error。
type AgentInstallEvent struct {
	ConnectionID string `json:"connectionId"`
	Host         string `json:"host"`
	Step         string `json:"step"`
	Percent      int    `json:"percent"` // 0~100；不确定时 -1
	Text         string `json:"text,omitempty"`
}

// 同一主机的安装和卸载不能同时执行，远端上传和回滚路径是共享的。
func (s *Agent) beginAgentOperation(host string) bool {
	s.agentOperationMu.Lock()
	defer s.agentOperationMu.Unlock()
	if s.agentOperations[host] {
		return false
	}
	if s.agentOperations == nil {
		s.agentOperations = make(map[string]bool)
	}
	s.agentOperations[host] = true
	return true
}

func (s *Agent) endAgentOperation(host string) {
	s.agentOperationMu.Lock()
	delete(s.agentOperations, host)
	s.agentOperationMu.Unlock()
}

func (s *Agent) installAgentOn(host, connectionID string) (string, error) {
	host = strings.TrimSpace(host)
	if host == "" {
		return "", fmt.Errorf("主机名不能为空")
	}
	if !s.beginAgentOperation(host) {
		return "", fmt.Errorf("该主机的 Agent 操作正在进行，请稍后再试")
	}
	defer s.endAgentOperation(host)
	emit := func(step, text string, percent int) {
		(*App)(s).emitEvent("agent-install-progress", AgentInstallEvent{
			Host: host, ConnectionID: connectionID, Step: step, Percent: percent, Text: text,
		})
	}
	fail := func(err error) (string, error) {
		emit("error", err.Error(), -1)
		return "", err
	}

	emit("probe", "探测主机状态", -1)
	cli, opt, err := s.resolveTarget(host, connectionID)
	if err != nil {
		return fail(err)
	}
	info, err := s.installer.Probe(host, opt)
	if err != nil {
		return fail(err)
	}
	if err := opt.CheckCurrent(); err != nil {
		return fail(err)
	}
	if !info.BinaryKnown {
		return fail(fmt.Errorf("无法确认 Agent 是否已安装，请检查主机连接后重试"))
	}
	if reason := info.InstallBlockReason(); reason != "" {
		return fail(fmt.Errorf("%s", reason))
	}

	// 已在跑且版本与面板内置一致：跳过二进制上传，但仍同步 systemd unit（旧 MemoryMax 等）。
	if info.BinaryKnown && info.HasBinary && info.ServiceState == "active" {
		st := s.agentPool.ProbeClient(cli)
		if err := opt.CheckCurrent(); err != nil {
			return fail(err)
		}
		if st.OK && st.Version == agentres.AgentVersion {
			if info.InitMode == agentinstall.InitSystemd {
				emit("unit", "同步 systemd 配置", -1)
				if err := s.installer.SyncSystemdUnit(host, opt); err != nil {
					return fail(err)
				}
			}
			if err := opt.CheckCurrent(); err != nil {
				return fail(err)
			}
			s.agentPool.InvalidateStatus(host)
			emit("done", "已是最新 v"+st.Version+"，跳过安装", -1)
			return st.Version, nil
		}
	}

	bin, sum, err := agentres.Binary(info.Arch)
	if err != nil {
		return fail(err)
	}

	emit("upload", fmt.Sprintf("待上传 Agent 二进制（%.1f MB）", float64(len(bin))/1024/1024), 0)

	if err := s.installer.Install(host, opt, bin, sum, func(step string, percent int, text string) {
		emit(step, text, percent)
	}); err != nil {
		return fail(err)
	}
	if err := opt.CheckCurrent(); err != nil {
		return fail(err)
	}
	// 只清理操作开始时的客户端，不能用旧连接参数重新创建同名主机的缓存。
	cli.ResetToken()

	// 健康检查：远端端口就绪 + 隧道版本号一致
	rollback := func(cause error) (string, error) {
		if err := opt.CheckCurrent(); err != nil {
			return fail(err)
		}
		if err := s.installer.Rollback(host, opt); err != nil {
			return fail(fmt.Errorf("%w（%w）", cause, err))
		}
		return fail(fmt.Errorf("%w（已回滚旧版本）", cause))
	}
	if err := s.installer.WaitHealthy(host, opt, 30*time.Second, func(step string, percent int, text string) {
		emit(step, text, percent)
	}); err != nil {
		return rollback(err)
	}
	if err := opt.CheckCurrent(); err != nil {
		return fail(err)
	}
	emit("verify", "验证版本一致性", -1)
	cli.ResetToken()
	var h agentcli.Health
	var lastErr error
	want := agentres.AgentVersion
	for i := 0; i < 8; i++ {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		lastErr = cli.GetJSON(ctx, "/health", &h)
		cancel()
		if err := opt.CheckCurrent(); err != nil {
			return fail(err)
		}
		if lastErr == nil && h.Version == want {
			break
		}
		cli.ResetToken()
		time.Sleep(500 * time.Millisecond)
	}
	if lastErr != nil {
		return rollback(fmt.Errorf("健康检查失败: %w", lastErr))
	}
	if h.Version != want {
		return rollback(fmt.Errorf("远端版本 %s 与内置 %s 不一致", h.Version, want))
	}
	s.agentPool.InvalidateStatus(host)
	emit("done", "安装完成 v"+h.Version, -1)
	return h.Version, nil
}

func (s *Agent) uninstallAgent(host, connectionID string, keepData bool) error {
	host = strings.TrimSpace(host)
	if host == "" {
		return fmt.Errorf("主机名不能为空")
	}
	if !s.beginAgentOperation(host) {
		return fmt.Errorf("该主机的 Agent 操作正在进行，请稍后再试")
	}
	defer s.endAgentOperation(host)
	cli, opt, err := s.resolveTarget(host, connectionID)
	if err != nil {
		return err
	}
	if err := s.installer.Uninstall(host, opt, keepData); err != nil {
		return err
	}
	if err := opt.CheckCurrent(); err != nil {
		return err
	}
	cli.ResetToken()
	s.agentPool.InvalidateStatus(host)
	return nil
}

// AgentBatchUninstall 批量卸载（最多同时处理 16 台；单台失败不影响其余），进度走 agent-install-progress。
func (s *Agent) AgentBatchUninstall(targets []AgentTarget, keepData bool) ([]AgentBatchResult, error) {
	if err := s.checkTargets(targets, true); err != nil {
		return nil, err
	}
	return runAgentBatch(targets, func(host, connectionID string) (string, error) {
		(*App)(s).emitEvent("agent-install-progress", AgentInstallEvent{Host: host, ConnectionID: connectionID, Step: "uninstall", Percent: -1, Text: "正在卸载"})
		if err := s.uninstallAgent(host, connectionID, keepData); err != nil {
			(*App)(s).emitEvent("agent-install-progress", AgentInstallEvent{Host: host, ConnectionID: connectionID, Step: "error", Percent: -1, Text: err.Error()})
			return "", err
		}
		(*App)(s).emitEvent("agent-install-progress", AgentInstallEvent{Host: host, ConnectionID: connectionID, Step: "done", Percent: -1, Text: "已卸载"})
		return "", nil
	}), nil
}
