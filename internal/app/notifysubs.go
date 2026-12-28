package app

import (
	"errors"
	"fmt"

	"andrew/internal/notifysubs"
)

// NotifySubs 通知订阅（资源告警 / 应用探活 / 企微通道），落盘到本机应用数据目录。
type NotifySubs App

// Get 读取已保存的订阅。FromDisk=false 表示尚未落盘，前端可把 localStorage 迁过来。
func (s *NotifySubs) Get() (notifysubs.Data, error) {
	s.notifyHostMu.RLock()
	defer s.notifyHostMu.RUnlock()
	if s.notifySubs == nil {
		return notifysubs.Data{}, fmt.Errorf("通知订阅未初始化")
	}
	return s.notifySubs.Get(), nil
}

// Set 整份覆盖并落盘。重编译应用后仍在。
func (s *NotifySubs) Set(d notifysubs.Data) error {
	s.notifyHostMu.RLock()
	defer s.notifyHostMu.RUnlock()
	if s.notifySubs == nil {
		return fmt.Errorf("通知订阅未初始化")
	}
	return s.notifySubs.Set(d)
}

// 改名时先确认新别名没有其他主机的记录。主机配置没能提交时，撤回已经迁移的通知数据。
func (s *Hosts) withHostNotificationRename(from, to string, isSameTarget bool, commit func() error) (result error) {
	if from == to {
		return commit()
	}
	s.notifyHostMu.Lock()
	defer s.notifyHostMu.Unlock()
	if (s.notifySubs != nil && s.notifySubs.Get().HasHost(to)) || (s.certNotify != nil && s.certNotify.HasHost(to)) {
		return fmt.Errorf("别名 %s 已有通知记录，请换一个名称。", to)
	}
	if !isSameTarget {
		return commit()
	}
	if s.notifySubs != nil {
		if err := s.notifySubs.RenameHost(from, to); err != nil {
			return fmt.Errorf("迁移主机订阅失败: %w", err)
		}
		defer func() {
			if result != nil {
				if err := s.notifySubs.RenameHost(to, from); err != nil {
					result = errors.Join(result, fmt.Errorf("恢复主机订阅失败: %w", err))
				}
			}
		}()
	}
	if s.certNotify != nil {
		if err := s.certNotify.Rename(from, to); err != nil {
			return fmt.Errorf("迁移证书提醒记录失败: %w", err)
		}
		defer func() {
			if result != nil {
				if err := s.certNotify.Rename(to, from); err != nil {
					result = errors.Join(result, fmt.Errorf("恢复证书提醒记录失败: %w", err))
				}
			}
		}()
	}
	return commit()
}
