package app

import (
	"context"
	"andrew/internal/aptsource"
	"andrew/internal/localsys"
)

// LocalSys 本机系统信息（macOS / Windows / Linux，不经 SSH）。
type LocalSys App

func (s *LocalSys) Overview() (*localsys.Overview, error) {
	return localsys.CollectOverview()
}

func (s *LocalSys) Network() (*localsys.NetworkSnapshot, error) {
	return localsys.CollectNetwork()
}

func (s *LocalSys) Packages() ([]localsys.Package, error) {
	return localsys.CollectPackages()
}

// PackageSizes 已安装应用的本体与数据占用（较慢，前端在列表出来后单独拉取）。
func (s *LocalSys) PackageSizes() ([]localsys.PackageSize, error) {
	return localsys.CollectPackageSizes()
}

// PackageIcon 已安装应用图标（PNG data URL）；取不到返回空串。
func (s *LocalSys) PackageIcon(path string) string {
	return localsys.AppIcon(path)
}

func (s *LocalSys) Nginx() (*localsys.NginxInfo, error) {
	return localsys.CollectNginx()
}

func (s *LocalSys) NginxRead(path string) (string, error) {
	return localsys.NginxRead(path)
}

func (s *LocalSys) NginxLog(ctx context.Context, kind string, lines int) (localsys.NginxLogResult, error) {
	return localsys.ReadNginxLog(ctx, kind, lines)
}

func (s *LocalSys) Hosts() (*localsys.HostsInfo, error) {
	return localsys.CollectHosts()
}

// AptSources 本机 /etc/apt 源文件 + 发行版（只读查看，仅 Linux 侧栏入口）。
func (s *LocalSys) AptSources() (*aptsource.Snapshot, error) {
	snap, err := aptsource.Collect()
	if err != nil {
		return nil, err
	}
	return &snap, nil
}

func (s *LocalSys) StorageScanStop() (*localsys.StorageStatus, error) {
	return localsys.StorageScanStop()
}

func (s *LocalSys) StorageScanStart(isLimited bool) (*localsys.StorageStatus, error) {
	return localsys.StorageScanStart(isLimited)
}

func (s *LocalSys) StorageAccess() localsys.StorageAccess {
	return localsys.StorageAccessSnapshot()
}

func (s *LocalSys) StorageStatus() *localsys.StorageStatus {
	return localsys.StorageStatusSnapshot()
}

func (s *LocalSys) StorageTree(path string) (*localsys.StorageNode, error) {
	return localsys.StorageTree(path)
}

// StorageSunburst 多级目录树，供扇形图使用；depth≤0 用默认 4。
func (s *LocalSys) StorageSunburst(path string, depth int) (*localsys.StorageNode, error) {
	return localsys.StorageSunburst(path, depth)
}

func (s *LocalSys) StorageApps() ([]localsys.StorageApp, error) {
	return localsys.StorageApps()
}

func (s *LocalSys) StorageLargeFiles() ([]localsys.StorageFile, error) {
	return localsys.StorageLargeFiles()
}

func (s *LocalSys) StorageReveal(path string) error {
	return localsys.StorageReveal(path)
}

func (s *LocalSys) StorageOpenPrivacy() error {
	return localsys.StorageOpenPrivacy()
}
