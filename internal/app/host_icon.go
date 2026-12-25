package app

import (
	"context"
	"time"

	"andrew/internal/agentcli"
)

// Icons 主机发行版图标服务
type Icons App

// HostIcon 一台主机的发行版图标记录（给前端侧栏/概览用）
type HostIcon struct {
	Host      string `json:"host"`
	OSRelease string `json:"osRelease"`
	Error     string `json:"error,omitempty"`
}

// ListHostIcons 读取本地已落盘的发行版记录，不访问远程
func (s *Icons) ListHostIcons() []HostIcon {
	if s.hostIcons == nil {
		return []HostIcon{}
	}
	list := s.hostIcons.List()
	out := make([]HostIcon, 0, len(list))
	for _, r := range list {
		out = append(out, HostIcon{Host: r.Host, OSRelease: r.OSRelease})
	}
	return out
}

// RefreshHostIcon 远程探测一台主机的发行版并落盘（强制更新）
func (s *Icons) RefreshHostIcon(host string) (HostIcon, error) {
	osr, err := s.detectOSRelease(host)
	if err != nil {
		return HostIcon{Host: host, Error: err.Error()}, err
	}
	rememberOS(s.hostIcons, host, osr)
	return HostIcon{Host: host, OSRelease: osr}, nil
}

// detectOSRelease 探测主机发行版（用于图标）。已装 agent 的主机走 agent 隧道
// （零 SSH 命令）；agent 不可达（未安装/未运行）时回退原有 SSH 探测。
func (s *Icons) detectOSRelease(host string) (string, error) {
	if cli, err := s.agentPool.Get(host); err == nil {
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		var cur agentcli.CurrentResponse
		if err := cli.GetJSON(ctx, "/metrics/current", &cur); err == nil && cur.Info.OSRelease != "" {
			return cur.Info.OSRelease, nil
		}
	}
	opt, err := (*App)(s).connectOptionFor(host)
	if err != nil {
		return "", err
	}
	return s.collector.DetectOSRelease(host, opt)
}
