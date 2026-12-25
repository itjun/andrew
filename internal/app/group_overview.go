package app

import (
	"context"
	"errors"
	"sync"

	"andrew/internal/agentcli"
	"andrew/internal/monitor"
	"andrew/internal/panelstore"
	"andrew/internal/sshconfig"
)

// Overview 分组概览服务
type Overview App

// HostOverviewSnapshot 一台主机的概览快照
type HostOverviewSnapshot struct {
	Name      string             `json:"name"`                // Host 别名
	HostName  string             `json:"hostName"`            // 实际 IP/域名
	PublicIP  string             `json:"publicIP,omitempty"`  // 外网 IP（SSH 地址为公网 IP 时即它，否则取网卡公网 IP / 出口 IP）
	PrivateIP string             `json:"privateIP,omitempty"` // 内网 IP（首个私网网卡地址）
	User      string             `json:"user"`
	Overview monitor.Overview   `json:"overview"`
	Disks    []monitor.DiskInfo `json:"disks"` // 物理盘/池(kind=disk) + 挂载分区(kind=mount)
	Error    string             `json:"error,omitempty"`
	// NotInstalled：SSH 已通，但 Agent 未装/未跑（与 SSH 掉线区分）
	NotInstalled bool `json:"notInstalled,omitempty"`
}

// GroupOverview 一个分组的概览数据
type GroupOverview struct {
	GroupID   string                 `json:"groupId"`   // 分组 ID（"__ungrouped__" 表示未分组）
	GroupName string                 `json:"groupName"` // 分组显示名
	Hosts     []HostOverviewSnapshot `json:"hosts"`
}

// ListOneGroupOverview 只采集指定分组子树内全部主机
func (s *Overview) ListOneGroupOverview(groupID string) (GroupOverview, error) {
	if a := (*App)(s); a.panelStore != nil {
		return s.listOnePanelGroupOverview(groupID)
	}
	hosts, err := sshconfig.Parse()
	if err != nil {
		return GroupOverview{}, err
	}
	hostMap := map[string]sshconfig.HostConfig{}
	for _, h := range hosts {
		if sshconfig.IsGitHost(h) {
			continue
		}
		hostMap[h.Name] = h
	}

	if groupID == "__ungrouped__" {
		assigned := map[string]bool{}
		if s.groups != nil {
			for _, g := range s.groups.List() {
				for _, name := range g.Hosts {
					assigned[name] = true
				}
			}
		}
		var hs []sshconfig.HostConfig
		for _, h := range hostMap {
			if !assigned[h.Name] {
				hs = append(hs, h)
			}
		}
		return GroupOverview{
			GroupID:   groupID,
			GroupName: "未分组",
			Hosts:     s.collectHostSnapshots(hs, 5, func(h, os string) { rememberOS(s.hostIcons, h, os) }),
		}, nil
	}

	name := groupID
	var names []string
	if s.groups != nil {
		for _, g := range s.groups.List() {
			if g.ID == groupID {
				name = g.Name
				break
			}
		}
		names = s.groups.SubtreeHostNames(groupID)
	}
	var hs []sshconfig.HostConfig
	seen := map[string]bool{}
	for _, n := range names {
		if seen[n] {
			continue
		}
		seen[n] = true
		if h, ok := hostMap[n]; ok {
			hs = append(hs, h)
		}
	}
	return GroupOverview{
		GroupID:   groupID,
		GroupName: name,
		Hosts:     s.collectHostSnapshots(hs, 5, func(h, os string) { rememberOS(s.hostIcons, h, os) }),
	}, nil
}

func (s *Overview) listOnePanelGroupOverview(groupID string) (GroupOverview, error) {
	a := (*App)(s)
	hosts, err := a.panelHostConfigs(false)
	if err != nil {
		return GroupOverview{}, err
	}
	byAlias := make(map[string]sshconfig.HostConfig, len(hosts))
	for _, host := range hosts {
		byAlias[host.Name] = host
	}
	state := a.panelStore.Snapshot()
	result := GroupOverview{GroupID: groupID}
	if groupID == "__ungrouped__" {
		result.GroupName = "未分组"
		for _, host := range state.Hosts {
			if host.GroupID == "" {
				if cfg, ok := byAlias[host.Alias]; ok {
					result.Hosts = append(result.Hosts, HostOverviewSnapshot{
						Name: cfg.Name, HostName: cfg.HostName, User: cfg.User,
					})
				}
			}
		}
	} else {
		result.GroupName = groupID
		groupIDs := panelGroupSubtree(state, groupID)
		for _, group := range state.Groups {
			if group.ID == groupID {
				result.GroupName = group.Name
				break
			}
		}
		for _, host := range state.Hosts {
			if !groupIDs[host.GroupID] {
				continue
			}
			if cfg, ok := byAlias[host.Alias]; ok {
				result.Hosts = append(result.Hosts, HostOverviewSnapshot{
					Name: cfg.Name, HostName: cfg.HostName, User: cfg.User,
				})
			}
		}
	}
	return s.collectPanelSnapshots(result), nil
}

func (s *Overview) collectPanelSnapshots(result GroupOverview) GroupOverview {
	configs := make([]sshconfig.HostConfig, 0, len(result.Hosts))
	for _, host := range result.Hosts {
		configs = append(configs, sshconfig.HostConfig{Name: host.Name, HostName: host.HostName, User: host.User})
	}
	snapshots := s.collectHostSnapshots(configs, 5, func(host, osRelease string) { rememberOS(s.hostIcons, host, osRelease) })
	result.Hosts = snapshots
	return result
}

func panelGroupSubtree(state panelstore.State, root string) map[string]bool {
	ids := map[string]bool{root: true}
	changed := true
	for changed {
		changed = false
		for _, group := range state.Groups {
			if group.ParentID != "" && ids[group.ParentID] && !ids[group.ID] {
				ids[group.ID] = true
				changed = true
			}
		}
	}
	return ids
}

// collectHostSnapshots 并发采集多台主机（经各自 agent 读库），sem 限制并发数
func (s *Overview) collectHostSnapshots(hosts []sshconfig.HostConfig, limit int, remember func(host, osRelease string)) []HostOverviewSnapshot {
	if len(hosts) == 0 {
		return []HostOverviewSnapshot{}
	}
	if limit <= 0 {
		limit = 5
	}

	results := make([]HostOverviewSnapshot, len(hosts))
	sem := make(chan struct{}, limit)
	var wg sync.WaitGroup

	for i, h := range hosts {
		wg.Add(1)
		sem <- struct{}{}
		go func(idx int, host sshconfig.HostConfig) {
			defer wg.Done()
			defer func() { <-sem }()

			snap := HostOverviewSnapshot{
				Name:     host.Name,
				HostName: host.HostName,
				User:     host.User,
			}
			opt, optErr := (*App)(s).connectOptionFor(host.Name)
			if optErr != nil {
				snap.Error = optErr.Error()
				results[idx] = snap
				return
			}
			cli, err := s.agentPool.GetWithOpt(host.Name, opt)
			if err != nil {
				// 配置/拿客户端失败：按 SSH/配置侧问题，不标未装 Agent
				snap.Error = err.Error()
				results[idx] = snap
				return
			}
			ctx := context.Background()
			var cur agentcli.CurrentResponse
			if err := cli.GetJSON(ctx, "/metrics/current", &cur); err != nil {
				snap.Error = err.Error()
				// SSH 通但 Agent 未装/不可达 → 与 SSH 掉线区分
				if errors.Is(err, agentcli.ErrNotInstalled) || errors.Is(err, agentcli.ErrAgentUnreachable) {
					snap.NotInstalled = true
				}
				results[idx] = snap
				return
			}
			ov := overviewFromAgent(cur)
			snap.Overview = ov
			snap.PublicIP, snap.PrivateIP = cachedHostIPs(host.Name, host.HostName, cli)
			if remember != nil && ov.OSRelease != "" {
				remember(host.Name, ov.OSRelease)
			}
			// 全部真实分区，前端按物理容量汇总展示
			var disks []monitor.DiskInfo
			_ = cli.GetJSON(ctx, "/collect/disks", &disks, true)
			snap.Disks = disks
			results[idx] = snap
		}(i, h)
	}
	wg.Wait()
	return results
}
