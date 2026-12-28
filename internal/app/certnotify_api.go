package app

import (
	"fmt"
	"time"

	"andrew/internal/agentcli"
	"andrew/internal/certnotify"
	"andrew/internal/panelstore"
	"andrew/internal/sshd"
)

// CertNotify 证书到期通知的差额计算与去重游标。检测在 spanel-agent，发送在面板。
type CertNotify App

func (a *App) bindCertNotifyTargets() error {
	return a.certNotify.BindTargets(func(host string) string {
		opt, err := a.connectOptionFor(host)
		if err != nil {
			return ""
		}
		return certTarget(opt)
	})
}

// 运行中的连接版本会在重启或改名时更新。按实际目标保存跨重启的去重记录。
func certTarget(opt sshd.ConnectOption) string {
	port := canonicalHostPort(opt.Port)
	return panelstore.SHA256([]byte(opt.HostName + "\x00" + port + "\x00" + opt.ProxyJump + "\x00" + opt.ProxyCommand))
}

// Plan 按本次快照和上次还在催的域名，算出今天要发的催办与恢复。
func (s *CertNotify) Plan(host string, snap agentcli.CertCheckSnapshot, nagging []string) certnotify.Result {
	return certnotify.Plan(host, snap, nagging, time.Local)
}

// GetCursor 读取该主机已处理的扫描日和仍在催的域名。
func (s *CertNotify) GetCursor(host, connectionID string) (certnotify.Cursor, error) {
	s.notifyHostMu.RLock()
	defer s.notifyHostMu.RUnlock()
	if s.certNotify == nil {
		return certnotify.Cursor{}, fmt.Errorf("证书通知状态未初始化")
	}
	opt, err := (*App)(s).checkedConnection(host, connectionID)
	if err != nil {
		return certnotify.Cursor{}, err
	}
	cursor := s.certNotify.Get(host)
	if cursor.Target != certTarget(opt) {
		return certnotify.Cursor{}, nil
	}
	return cursor, nil
}

// CommitCursor 记下该主机这次扫描日已经处理完。
func (s *CertNotify) CommitCursor(host string, c certnotify.Cursor, connectionID string) error {
	s.notifyHostMu.RLock()
	defer s.notifyHostMu.RUnlock()
	if s.certNotify == nil {
		return fmt.Errorf("证书通知状态未初始化")
	}
	opt, err := (*App)(s).checkedConnection(host, connectionID)
	if err != nil {
		return err
	}
	c.Target = certTarget(opt)
	return s.certNotify.Commit(host, c)
}
