package app

import "andrew/internal/localapps"

// LocalApps 本机应用监控服务（macOS / Windows / Linux 本机进程树，不经 SSH）。
type LocalApps App

// Scan 扫描本机应用进程树快照。
func (s *LocalApps) Scan() (*localapps.Snapshot, error) {
	return localapps.Scan()
}

// ProcDetail 查询单个进程详情（含线程）。
func (s *LocalApps) ProcDetail(pid int) (*localapps.ProcNode, error) {
	return localapps.ProcDetail(pid)
}

// Resources 按需查询单个本机进程打开的文件描述符资源。
func (s *LocalApps) Resources(pid int) (*localapps.ResourceSnapshot, error) {
	return localapps.Resources(pid)
}

// Kill 仅结束本次选中的进程，执行前由系统接口复核启动标识。
func (s *LocalApps) Kill(pid int, force bool, identity string) error {
	return localapps.Kill(pid, force, identity)
}
