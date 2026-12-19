package app

import (
	"context"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"andrew/internal/agentcli"
	"andrew/internal/agentinstall"
	"andrew/internal/agentres"
	"andrew/internal/sshconfig"
)

// Agent agent 状态与历史数据服务（数据全部来自目标主机上的 spanel-agent）
type Agent App

// AgentStatus 探测主机 agent 状态（30s 缓存；force 跳过缓存）
func (s *Agent) AgentStatus(host string, force bool) (agentcli.Status, error) {
	return s.agentPool.Status(host, force), nil
}

// AgentHealth agent 健康/自身资源（含版本、RSS、丢弃计数）
func (s *Agent) AgentHealth(host string) (agentcli.Health, error) {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return agentcli.Health{}, err
	}
	var h agentcli.Health
	err = cli.GetJSON(context.Background(), "/health", &h)
	return h, err
}

// AgentCurrent 最新采样 + 静态信息（概览页轮询；比 /collect 零命令更快）
func (s *Agent) AgentCurrent(host string) (agentcli.CurrentResponse, error) {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return agentcli.CurrentResponse{}, err
	}
	var r agentcli.CurrentResponse
	err = cli.GetJSON(context.Background(), "/metrics/current", &r)
	return r, err
}

// AgentRange 历史时间序列（from/to 为 Unix 秒；src: auto/raw/agg）
func (s *Agent) AgentRange(host string, from, to int64, src string) (agentcli.RangeResponse, error) {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return agentcli.RangeResponse{}, err
	}
	if src == "" {
		src = "auto"
	}
	var r agentcli.RangeResponse
	q := url.Values{"from": {strconv.FormatInt(from, 10)}, "to": {strconv.FormatInt(to, 10)}, "src": {src}}
	err = cli.GetJSON(context.Background(), "/metrics/range?"+q.Encode(), &r)
	return r, err
}

// AgentSummary 最近 1h/6h/24h/7d 摘要
func (s *Agent) AgentSummary(host string) ([]agentcli.SummaryRange, error) {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return nil, err
	}
	var r []agentcli.SummaryRange
	err = cli.GetJSON(context.Background(), "/metrics/summary", &r)
	return r, err
}

// AgentEvents agent 事件列表（默认最近 24h）
func (s *Agent) AgentEvents(host string) ([]agentcli.AgentEvent, error) {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return nil, err
	}
	var r []agentcli.AgentEvent
	err = cli.GetJSON(context.Background(), "/events", &r)
	return r, err
}

// AgentWatchStatus 分层探活卡片
func (s *Agent) AgentWatchStatus(host string) ([]agentcli.WatchStatus, error) {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return nil, err
	}
	var r []agentcli.WatchStatus
	err = cli.GetJSON(context.Background(), "/watch/status", &r, true)
	return r, err
}

// AgentWatchInstances Java 应用实例表
func (s *Agent) AgentWatchInstances(host string) ([]agentcli.JavaAppInstance, error) {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return nil, err
	}
	var r []agentcli.JavaAppInstance
	err = cli.GetJSON(context.Background(), "/watch/instances", &r, true)
	return r, err
}

// AgentAppShutdown 下线单个 Java 实例（SIGTERM → 轮询 → SIGKILL → screen quit）
func (s *Agent) AgentAppShutdown(host string, req agentcli.AppShutdownReq) (agentcli.AppShutdownResult, error) {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return agentcli.AppShutdownResult{}, err
	}
	var r agentcli.AppShutdownResult
	err = cli.PostJSON(context.Background(), "/op/app-shutdown", req, &r)
	return r, err
}

// AgentWatchRange JAR 采样序列
func (s *Agent) AgentWatchRange(host, service string, from, to int64) (agentcli.WatchRangeResponse, error) {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return agentcli.WatchRangeResponse{}, err
	}
	q := url.Values{"from": {strconv.FormatInt(from, 10)}, "to": {strconv.FormatInt(to, 10)}}
	if service != "" {
		q.Set("service", service)
	}
	var r agentcli.WatchRangeResponse
	err = cli.GetJSON(context.Background(), "/watch/range?"+q.Encode(), &r, true)
	return r, err
}

// AgentWatchEvents 分层探活事件
func (s *Agent) AgentWatchEvents(host, service string, from, to int64) ([]agentcli.WatchEventRow, error) {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return nil, err
	}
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
	var r []agentcli.WatchEventRow
	err = cli.GetJSON(context.Background(), path, &r, true)
	return r, err
}

// AgentGetWatch 拉取 watch.yml
func (s *Agent) AgentGetWatch(host string) (agentcli.WatchYAML, error) {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return agentcli.WatchYAML{}, err
	}
	var r agentcli.WatchYAML
	err = cli.GetJSON(context.Background(), "/admin/watch", &r)
	return r, err
}

// AgentPutWatch 下发并热加载 watch.yml
func (s *Agent) AgentPutWatch(host, yamlText string) error {
	cli, err := s.agentPool.Get(host)
	if err != nil {
		return err
	}
	var out map[string]any
	return cli.PostJSON(context.Background(), "/admin/watch", map[string]string{"yaml": yamlText}, &out)
}

// ============ 安装 / 更新 / 卸载（SSH 管理面，一次性命令） ============

// AgentProbeInfo 探测目标主机（架构/systemd/安装状态）
func (s *Agent) AgentProbeInfo(host string) (agentinstall.ProbeInfo, error) {
	opt, err := (*App)(s).connectOptionFor(host)
	if err != nil {
		return agentinstall.ProbeInfo{}, err
	}
	return s.installer.Probe(host, opt)
}

// AgentLatestVersion 面板内置的 agent 版本（前端比对显示「可更新」）
func (s *Agent) AgentLatestVersion() string {
	return agentres.AgentVersion
}

// CheckAgent 安装后或概览无数据时的自检：服务 / 通信 / 版本 / 采集 / 磁盘 / 内存。
// 若刚启动尚无采样，会再等 3 秒重试一次。
func (s *Agent) CheckAgent(host string) (agentcli.CheckReport, error) {
	host = strings.TrimSpace(host)
	if host == "" {
		return agentcli.CheckReport{}, fmt.Errorf("主机名不能为空")
	}
	in := agentcli.CheckInput{PanelVersion: agentres.AgentVersion}

	opt, err := (*App)(s).connectOptionFor(host)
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

	cli, err := s.agentPool.GetWithOpt(host, opt)
	if err != nil {
		in.HealthErr = err
		return agentcli.BuildCheckReport(in), nil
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
	return agentcli.BuildCheckReport(in), nil
}

// AgentEmbedded 面板是否已内置该架构的 agent 二进制
func (s *Agent) AgentEmbedded(arch string) bool {
	return agentres.HasBinary(arch)
}

// InstallAgent 安装或更新单台（幂等）：探测 → 上传校验 → 原子替换 → systemd 启动
// → 隧道健康检查（版本比对）→ 失败自动回滚旧版。
func (s *Agent) InstallAgent(host string) error {
	_, err := s.installAgentOn(host)
	return err
}

// AgentBatchResult 批量安装/更新单台结果
type AgentBatchResult struct {
	Host    string `json:"host"`
	OK      bool   `json:"ok"`
	Version string `json:"version"` // 成功时安装到的版本
	Error   string `json:"error,omitempty"`
}

type AgentRepairTarget struct {
	Host   string `json:"host"`
	Action string `json:"action"` // install / upgrade
}

const agentBatchConcurrency = 16

// AgentBatchRepair 兼容已有调用，执行时根据主机当前状态处理。
func (s *Agent) AgentBatchRepair(targets []AgentRepairTarget) ([]AgentBatchResult, error) {
	return runAgentRepairBatch(targets, s.installAgentOn)
}

func runAgentRepairBatch(targets []AgentRepairTarget, process func(string) (string, error)) ([]AgentBatchResult, error) {
	if len(targets) == 0 {
		return nil, fmt.Errorf("请选择要修复的主机")
	}
	seen := make(map[string]bool, len(targets))
	for i := range targets {
		targets[i].Host = strings.TrimSpace(targets[i].Host)
		target := targets[i]
		if target.Host == "" || seen[target.Host] || (target.Action != "install" && target.Action != "upgrade") {
			return nil, fmt.Errorf("修复目标无效或重复")
		}
		seen[target.Host] = true
	}
	return runAgentBatch(targets, func(host, _ string) (string, error) { return process(host) }), nil
}

func runAgentBatch(targets []AgentRepairTarget, install func(string, string) (string, error)) []AgentBatchResult {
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
				version, err := install(target.Host, target.Action)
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

// AgentBatchInstall 批量安装/更新（幂等，最多同时处理 16 台；单台失败不影响其余）。
// hosts 为空时自动覆盖 ssh config 里的全部主机。
func (s *Agent) AgentBatchInstall(hosts []string) ([]AgentBatchResult, error) {
	if len(hosts) == 0 {
		if a := (*App)(s); a.panelStore != nil {
			parsed, err := a.panelHostConfigs(false)
			if err != nil {
				return nil, err
			}
			for _, h := range parsed {
				hosts = append(hosts, h.Name)
			}
		} else {
			parsed, err := sshconfig.Parse()
			if err != nil {
				return nil, err
			}
			for _, h := range parsed {
				if !sshconfig.IsGitHost(h) {
					hosts = append(hosts, h.Name)
				}
			}
		}
	}
	targets := make([]AgentRepairTarget, len(hosts))
	for i, host := range hosts {
		targets[i] = AgentRepairTarget{Host: host}
	}
	return runAgentBatch(targets, s.installAgentOnForRepair), nil
}

// AgentInstallEvent 单台安装进度事件（事件名 agent-install-progress），
// 前端安装对话框据此刷新步骤条。step 取 probe/upload/replace/start/verify/done/error。
type AgentInstallEvent struct {
	Host    string  `json:"host"`
	Step    string  `json:"step"`
	Percent int     `json:"percent"` // 0~100；不确定时 -1
	Text    string  `json:"text,omitempty"`
	SizeMB  float64 `json:"sizeMB,omitempty"` // agent 二进制实际大小，探测确定架构后随首个 upload 事件下发
}

// installAgentOn 在单台主机上执行完整安装流程，成功返回安装到的版本号。
// 各阶段经 agent-install-progress 事件推送进度，供前端安装对话框展示。
func (s *Agent) installAgentOn(host string) (string, error) {
	return s.installAgentOnForRepair(host, "")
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

func (s *Agent) installAgentOnForRepair(host, action string) (string, error) {
	host = strings.TrimSpace(host)
	if host == "" {
		return "", fmt.Errorf("主机名不能为空")
	}
	if !s.beginAgentOperation(host) {
		return "", fmt.Errorf("该主机的 Agent 操作正在进行，请稍后再试")
	}
	defer s.endAgentOperation(host)
	emit := func(step, text string, percent int) {
		s.app.Event.Emit("agent-install-progress", AgentInstallEvent{
			Host: host, Step: step, Percent: percent, Text: text,
		})
	}
	fail := func(err error) (string, error) {
		emit("error", err.Error(), -1)
		return "", err
	}

	emit("probe", "探测主机状态", -1)
	opt, err := (*App)(s).connectOptionFor(host)
	if err != nil {
		return fail(err)
	}
	info, err := s.installer.Probe(host, opt)
	if err != nil {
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
		st := s.agentPool.Status(host, true)
		if st.OK && st.Version == agentres.AgentVersion {
			if info.InitMode == agentinstall.InitSystemd {
				emit("unit", "同步 systemd 配置", -1)
				if err := s.installer.SyncSystemdUnit(host, opt); err != nil {
					return fail(err)
				}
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

	// 上传开始前先把实际大小推给前端（upload 0%），底部等待提示即可显示确切体积；
	// 不走 emit 闭包：该事件需要携带 SizeMB，闭包签名只接收 (step, text, percent)
	sizeMB := float64(len(bin)) / 1024 / 1024
	s.app.Event.Emit("agent-install-progress", AgentInstallEvent{
		Host: host, Step: "upload", Percent: 0,
		Text:   fmt.Sprintf("待上传 Agent 二进制（%.1f MB）", sizeMB),
		SizeMB: sizeMB,
	})

	if err := s.installer.Install(host, opt, bin, sum, func(step string, percent int, text string) {
		emit(step, text, percent)
	}); err != nil {
		return fail(err)
	}
	// 全新安装后 token 由 agent 生成，面板缓存的旧 token 必须失效
	if cli, err := s.agentPool.GetWithOpt(host, opt); err == nil {
		cli.ResetToken()
	}

	// 健康检查：远端端口就绪 + 隧道版本号一致
	if err := s.installer.WaitHealthy(host, opt, 30*time.Second, func(step string, percent int, text string) {
		emit(step, text, percent)
	}); err != nil {
		_ = s.installer.Rollback(host, opt)
		return fail(fmt.Errorf("%w（已回滚旧版本）", err))
	}
	emit("verify", "验证版本一致性", -1)
	cli, err := s.agentPool.GetWithOpt(host, opt)
	if err != nil {
		return fail(err)
	}
	cli.ResetToken()
	var h agentcli.Health
	var lastErr error
	want := agentres.AgentVersion
	for i := 0; i < 8; i++ {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		lastErr = cli.GetJSON(ctx, "/health", &h)
		cancel()
		if lastErr == nil && h.Version == want {
			break
		}
		cli.ResetToken()
		time.Sleep(500 * time.Millisecond)
	}
	if lastErr != nil {
		_ = s.installer.Rollback(host, opt)
		return fail(fmt.Errorf("健康检查失败: %v（已回滚旧版本）", lastErr))
	}
	if h.Version != want {
		_ = s.installer.Rollback(host, opt)
		return fail(fmt.Errorf("远端版本 %s 与内置 %s 不一致（已回滚）", h.Version, want))
	}
	s.agentPool.InvalidateStatus(host)
	emit("done", "安装完成 v"+h.Version, -1)
	return h.Version, nil
}

// UninstallAgent 卸载 agent；keepData=true 保留数据目录（重装可续看历史）
func (s *Agent) UninstallAgent(host string, keepData bool) error {
	host = strings.TrimSpace(host)
	if host == "" {
		return fmt.Errorf("主机名不能为空")
	}
	if !s.beginAgentOperation(host) {
		return fmt.Errorf("该主机的 Agent 操作正在进行，请稍后再试")
	}
	defer s.endAgentOperation(host)
	opt, err := (*App)(s).connectOptionFor(host)
	if err != nil {
		return err
	}
	if err := s.installer.Uninstall(host, opt, keepData); err != nil {
		return err
	}
	if cli, err := s.agentPool.GetWithOpt(host, opt); err == nil {
		cli.ResetToken()
	}
	s.agentPool.InvalidateStatus(host)
	return nil
}

// AgentBatchUninstall 批量卸载（最多同时处理 16 台；单台失败不影响其余），进度走 agent-install-progress。
func (s *Agent) AgentBatchUninstall(hosts []string, keepData bool) ([]AgentBatchResult, error) {
	targets := make([]AgentRepairTarget, 0, len(hosts))
	seen := make(map[string]bool, len(hosts))
	for _, host := range hosts {
		host = strings.TrimSpace(host)
		if host == "" || seen[host] {
			return nil, fmt.Errorf("卸载目标无效或重复")
		}
		seen[host] = true
		targets = append(targets, AgentRepairTarget{Host: host})
	}
	if len(targets) == 0 {
		return nil, fmt.Errorf("请选择要卸载的主机")
	}
	return runAgentBatch(targets, func(host, _ string) (string, error) {
		s.app.Event.Emit("agent-install-progress", AgentInstallEvent{Host: host, Step: "uninstall", Percent: -1, Text: "正在卸载"})
		if err := s.UninstallAgent(host, keepData); err != nil {
			s.app.Event.Emit("agent-install-progress", AgentInstallEvent{Host: host, Step: "error", Percent: -1, Text: err.Error()})
			return "", err
		}
		s.app.Event.Emit("agent-install-progress", AgentInstallEvent{Host: host, Step: "done", Percent: -1, Text: "已卸载"})
		return "", nil
	}), nil
}
