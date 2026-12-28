package app

import (
	"context"
	"fmt"
	"net/url"
	"strings"

	"andrew/internal/agentapi"
	"andrew/internal/agentcli"
	"andrew/internal/aptsource"
	"andrew/internal/monitor"
)

// Monitor 监控采集与操作服务。
// 全部数据经 SSH 隧道读取目标主机上的 spanel-agent（HTTP over direct-tcpip）。
type Monitor App

func (s *Monitor) agentClient(host string) (*agentcli.Client, error) {
	st := s.agentPool.Status(host, false)
	if st.NotInstalled {
		return nil, agentcli.ErrNotInstalled
	}
	return s.agentPool.Get(host)
}

func monitorGet[T any](s *Monitor, ctx context.Context, host, path string, heavy ...bool) (T, error) {
	var zero T
	cli, err := s.agentClient(host)
	if err != nil {
		return zero, err
	}
	var out T
	err = cli.GetJSON(ctx, path, &out, heavy...)
	return out, err
}

// 列表与基于它发起的操作必须使用同一个已核对的连接。
func monitorTargetGet[T any](s *Monitor, host, connectionID, path string) (T, error) {
	var out T
	cli, err := s.agentPool.MonitorClient(host, connectionID)
	if err != nil {
		return out, err
	}
	err = cli.GetJSON(context.Background(), path, &out, true)
	return out, err
}

// q 拼 /collect 查询串（路径/容器名等含特殊字符时正确编码）
func q(kv ...string) string {
	v := url.Values{}
	for i := 0; i+1 < len(kv); i += 2 {
		v.Set(kv[i], kv[i+1])
	}
	return v.Encode()
}

// ============ 监控采集（只读，agent 本地执行） ============

// CollectOverview 顶层系统指标：agent 持续采集的最新采样 + 静态信息，读库零命令
func (s *Monitor) CollectOverview(host string) (monitor.Overview, error) {
	cur, err := monitorGet[agentcli.CurrentResponse](s, context.Background(), host, "/metrics/current")
	if err != nil {
		return monitor.Overview{}, err
	}
	ov := overviewFromAgent(cur)
	rememberOS(s.hostIcons, host, ov.OSRelease)
	return ov, nil
}

// overviewFromAgent 把 agent 的 current 响应折算回 monitor.Overview（前端结构不变）
func overviewFromAgent(c agentcli.CurrentResponse) monitor.Overview {
	m, i := c.Metrics, c.Info
	ov := monitor.Overview{
		CPUPercent:     m.CPUPercent,
		MemTotal:       m.MemTotal,
		MemUsed:        m.MemUsed,
		SwapTotal:      m.SwapTotal,
		SwapUsed:       m.SwapUsed,
		Load1:          m.Load1,
		Load5:          m.Load5,
		Load15:         m.Load15,
		Uptime:         i.Uptime,
		Kernel:         i.Kernel,
		OSRelease:      i.OSRelease,
		CPUCount:       i.CPUCount,
		CPUModel:       i.CPUModel,
		Hostname:       i.Hostname,
		Arch:           i.Arch,
		IPAddress:      i.IPAddress,
		NetRxBytes:     m.NetRxBytes,
		NetTxBytes:     m.NetTxBytes,
		DiskReadBytes:  m.DiskReadBytes,
		DiskWriteBytes: m.DiskWriteBytes,
		DiskIOCount:    m.DiskIOCount,
	}
	if m.MemTotal > 0 {
		ov.MemPercent = float64(m.MemUsed) / float64(m.MemTotal) * 100
	}
	if m.SwapTotal > 0 {
		ov.SwapPercent = float64(m.SwapUsed) / float64(m.SwapTotal) * 100
	}
	return ov
}

func (s *Monitor) CollectDisks(host string) ([]monitor.DiskInfo, error) {
	return monitorGet[[]monitor.DiskInfo](s, context.Background(), host, "/collect/disks", true)
}

func (s *Monitor) CollectLargestFiles(ctx context.Context, host, root string, limit int) (monitor.LargeFilesResult, error) {
	return monitorGet[monitor.LargeFilesResult](s, ctx, host, "/collect/largest-files?"+q("root", root, "limit", fmt.Sprint(limit)), true)
}

// CollectDiskTree 通过同一条 SSH 隧道接收扫描进度和最终目录树。
func (s *Monitor) CollectDiskTree(ctx context.Context, host, root string, maxDepth, maxChildren int, requestID string) (monitor.DiskTreeResult, error) {
	cli, err := s.agentClient(host)
	if err != nil {
		return monitor.DiskTreeResult{}, err
	}
	return cli.ScanDiskTree(ctx, root, maxDepth, maxChildren, func(progress monitor.DiskTreeProgress) {
		if s.app != nil && ctx.Err() == nil {
			s.app.Event.Emit("disk-tree-progress", map[string]any{
				"host": host, "requestID": requestID, "progress": progress,
			})
		}
	})
}

func (s *Monitor) CollectProcesses(host string, limit int, connectionID string) ([]monitor.ProcInfo, error) {
	return monitorTargetGet[[]monitor.ProcInfo](s, host, connectionID, "/collect/processes?limit="+fmt.Sprint(limit))
}

func (s *Monitor) CollectRuntimeProcs(host, runtime, connectionID string) ([]monitor.RuntimeProc, error) {
	return monitorTargetGet[[]monitor.RuntimeProc](s, host, connectionID, "/collect/runtime-procs?runtime="+runtime)
}

func (s *Monitor) CollectRuntimeCounts(host, connectionID string) (monitor.RuntimeCounts, error) {
	return monitorTargetGet[monitor.RuntimeCounts](s, host, connectionID, "/collect/runtime-counts")
}

func (s *Monitor) CollectJavaProcDetail(host string, pid uint32, connectionID string) (monitor.JavaProcDetail, error) {
	return monitorTargetGet[monitor.JavaProcDetail](s, host, connectionID, "/collect/java-proc-detail?pid="+fmt.Sprint(pid))
}

func (s *Monitor) CollectNetwork(host string) (monitor.NetworkSnapshot, error) {
	return monitorGet[monitor.NetworkSnapshot](s, context.Background(), host, "/collect/network", true)
}

func (s *Monitor) CollectHosts(host string) (monitor.HostsInfo, error) {
	return monitorGet[monitor.HostsInfo](s, context.Background(), host, "/collect/hosts", true)
}

func (s *Monitor) CollectDocker(host, connectionID string) (monitor.DockerInfo, error) {
	return monitorTargetGet[monitor.DockerInfo](s, host, connectionID, "/collect/docker")
}

func (s *Monitor) CollectServices(host string) ([]monitor.Service, error) {
	return monitorGet[[]monitor.Service](s, context.Background(), host, "/collect/services", true)
}

func (s *Monitor) CollectCrons(host string) ([]monitor.Cron, error) {
	return monitorGet[[]monitor.Cron](s, context.Background(), host, "/collect/crons", true)
}

func (s *Monitor) CollectPackages(host string) ([]monitor.AptPackage, error) {
	return monitorGet[[]monitor.AptPackage](s, context.Background(), host, "/collect/packages", true)
}

func (s *Monitor) CollectPackageDepends(host, pkgName string) ([]string, error) {
	return monitorGet[[]string](s, context.Background(), host, "/collect/package-depends?"+q("name", pkgName), true)
}

func (s *Monitor) ListDir(host, dir string) ([]monitor.FileEntry, error) {
	return monitorGet[[]monitor.FileEntry](s, context.Background(), host, "/collect/dir?"+q("path", dir), true)
}

func (s *Monitor) ReadFileText(host, file string) (string, error) {
	return monitorGet[string](s, context.Background(), host, "/collect/file-text?"+q("path", file), true)
}

func (s *Monitor) CollectLog(host, logType string, lines int) (monitor.LogResult, error) {
	return monitorGet[monitor.LogResult](s, context.Background(), host, "/collect/logs?type="+logType+"&lines="+fmt.Sprint(lines), true)
}

func (s *Monitor) CollectCertCheck(host, connectionID string) (agentcli.CertCheckSnapshot, error) {
	var snapshot agentcli.CertCheckSnapshot
	cli, err := s.agentPool.MonitorClient(host, connectionID)
	if err != nil {
		return snapshot, err
	}
	err = cli.GetJSON(context.Background(), "/collect/cert-check", &snapshot)
	return snapshot, err
}

func (s *Monitor) CollectCerts(host, connectionID string) (monitor.CertListResult, error) {
	return monitorTargetGet[monitor.CertListResult](s, host, connectionID, "/collect/certs")
}

func (s *Monitor) CollectServiceDetail(host, name string) (monitor.ServiceDetail, error) {
	return monitorGet[monitor.ServiceDetail](s, context.Background(), host, "/collect/service-detail?name="+name, true)
}

// DeleteCertificate 只接受证书页已确认的记录。由目标 Agent 在执行端核对文件和共用情况。
func (s *Monitor) DeleteCertificate(host string, reviewed monitor.CertInfo, connectionID string) error {
	host = strings.TrimSpace(host)
	cli, err := s.agentPool.MonitorClient(host, connectionID)
	if err != nil {
		return err
	}
	if _, isBusy := s.certWrites.LoadOrStore(host, true); isBusy {
		return fmt.Errorf("这台主机正在更新证书，请稍后再试。")
	}
	defer s.certWrites.Delete(host)

	if !reviewed.CanReviewDeletion() {
		return fmt.Errorf("当前 Agent 无法核对证书文件，请升级 Agent 后再删除。")
	}
	return cli.PostJSON(context.Background(), "/op/delete-certificate", reviewed, nil)
}

func (s *Monitor) KillProcess(host string, pid uint32, force bool, identity, connectionID string) error {
	if pid == 0 || identity == "" {
		return fmt.Errorf("无法核对进程身份，请确认 Agent 已更新后重试")
	}
	cli, err := s.agentPool.MonitorClient(host, connectionID)
	if err != nil {
		return err
	}
	return cli.PostJSON(context.Background(), agentapi.ProcessSignalPath, agentapi.ProcessSignal{PID: pid, Force: force, Identity: identity}, nil)
}

func (s *Monitor) DockerAction(host, action, container, connectionID string) error {
	cli, err := s.agentPool.MonitorClient(host, connectionID)
	if err != nil {
		return err
	}
	return cli.PostJSON(context.Background(), "/op/docker", map[string]any{"action": action, "container": container}, nil)
}

func (s *Monitor) CollectAptSources(host string) (aptsource.Snapshot, error) {
	return monitorGet[aptsource.Snapshot](s, context.Background(), host, "/collect/apt-sources", true)
}
