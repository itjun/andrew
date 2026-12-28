package app

import (
	"fmt"

	"andrew/internal/alerthistory"
)

// AlertHistory 应用内告警历史服务（本地落盘）。
type AlertHistory App

// List 返回最近 limit 条（新→旧）；limit≤0 表示全部。
func (s *AlertHistory) List(limit int) []alerthistory.Event {
	if s.alertHistory == nil {
		return []alerthistory.Event{}
	}
	return s.alertHistory.List(limit)
}

// Append 追加一条告警历史，返回带 id / at 的完整事件。
func (s *AlertHistory) Append(event alerthistory.Event) (alerthistory.Event, error) {
	if s.alertHistory == nil {
		return alerthistory.Event{}, fmt.Errorf("告警历史未初始化")
	}
	return s.alertHistory.Append(event)
}

// MarkReadBatch 按当前筛选结果的事件 ID 批量标记已读。
func (s *AlertHistory) MarkReadBatch(ids []string) error {
	if s.alertHistory == nil {
		return fmt.Errorf("告警历史未初始化")
	}
	return s.alertHistory.MarkReadBatch(ids)
}

// Delete 删除指定事件，返回实际删除条数。
func (s *AlertHistory) Delete(ids []string) (int, error) {
	if s.alertHistory == nil {
		return 0, fmt.Errorf("告警历史未初始化")
	}
	return s.alertHistory.Delete(ids)
}
