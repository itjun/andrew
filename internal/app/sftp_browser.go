package app

import (
	"context"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"

	"andrew/internal/monitor"
	"andrew/internal/sshd"

	"github.com/pkg/sftp"
)

// ListSftp 用 SFTP 列远程目录（不走 agent）。
func (s *Files) ListSftp(host, dir, connectionID string) ([]monitor.FileEntry, error) {
	if dir == "" {
		dir = "/"
	}
	opt, err := (*App)(s).checkedConnection(host, connectionID)
	if err != nil {
		return nil, err
	}
	var entries []monitor.FileEntry
	err = s.readSFTP(host, opt, func(sc *sftp.Client) error {
		var e error
		entries, e = readSftpDir(sc, dir)
		return e
	})
	return entries, err
}

// SftpHomeDir 远程登录用户家目录。
func (s *Files) SftpHomeDir(host, connectionID string) (string, error) {
	opt, err := (*App)(s).checkedConnection(host, connectionID)
	if err != nil {
		return "", err
	}
	var wd string
	err = s.readSFTP(host, opt, func(sc *sftp.Client) error {
		got, e := sc.Getwd()
		if e != nil {
			return e
		}
		wd = got
		return nil
	})
	if err != nil || strings.TrimSpace(wd) == "" {
		if err != nil {
			return "", err
		}
		return "/", nil
	}
	return wd, nil
}

// withSFTPRead 只重试读取。创建或删除后的断线必须先回读，不能重放写操作。
func (s *Files) withSFTPRead(host string, fn func(*sftp.Client) error) error {
	opt, err := (*App)(s).connectOptionFor(host)
	if err != nil {
		return err
	}
	return s.readSFTP(host, opt, fn)
}

// 断线重试必须使用原连接版本，不能断开同名主机的新连接。
func (s *Files) readSFTP(host string, opt sshd.ConnectOption, fn func(*sftp.Client) error) error {
	for attempt := 0; ; attempt++ {
		client, err := s.sshMgr.GetClient(host, opt)
		if err != nil {
			return fmt.Errorf("连接失败: %w", err)
		}
		sc, err := sftp.NewClient(client)
		if err == nil {
			err = fn(sc)
			_ = sc.Close()
		} else {
			err = fmt.Errorf("SFTP 会话创建失败: %w", err)
		}
		if err == nil {
			return opt.CheckCurrent()
		}
		if attempt != 0 || !sshConnDead(err) {
			return err
		}
		s.sshMgr.DropClient(host, client)
	}
}

// ListLocalDir 列本机目录，给 SFTP 左栏用。
func (s *Files) ListLocalDir(dir string) ([]monitor.FileEntry, error) {
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, err
		}
		dir = home
	}
	dir, err := filepath.Abs(dir)
	if err != nil {
		return nil, fmt.Errorf("解析本机目录失败: %w", err)
	}
	ents, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("读本机目录失败: %w", err)
	}
	out := make([]monitor.FileEntry, 0, len(ents))
	for _, e := range ents {
		// 隐藏文件也返回，由 SFTP 界面的开关决定是否显示。
		if e.Name() == "." || e.Name() == ".." {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		full := filepath.Join(dir, e.Name())
		mode := info.Mode().String()
		out = append(out, monitor.FileEntry{
			Name:    e.Name(),
			Path:    full,
			IsDir:   e.IsDir(),
			Size:    uint64(info.Size()),
			Mode:    mode,
			ModTime: info.ModTime().Format("2006-01-02 15:04"),
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].IsDir != out[j].IsDir {
			return out[i].IsDir
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, nil
}

// LocalHomeDir 本机用户家目录。
func (s *Files) LocalHomeDir() (string, error) {
	return os.UserHomeDir()
}

// FileConflict 只允许覆盖在冲突提示中核对过的文件。
type FileConflict struct {
	Name     string `json:"name"`
	Revision string `json:"revision"`
}

func (s *Files) LocalConflicts(ctx context.Context, dir string, remotePaths []string) ([]FileConflict, error) {
	if !filepath.IsAbs(dir) {
		return nil, fmt.Errorf("无效的本机目录")
	}
	return localTarget(dir).conflicts(ctx, remotePaths, path.Base)
}

func (s *Files) SftpConflicts(ctx context.Context, host, dir string, localPaths []string, connectionID string) ([]FileConflict, error) {
	if !path.IsAbs(dir) {
		return nil, fmt.Errorf("无效的远程目录")
	}
	sc, err := s.openTarget(host, connectionID)
	if err != nil {
		return nil, err
	}
	defer sc.Close()
	return remoteTarget(sc, dir).conflicts(ctx, localPaths, filepath.Base)
}

// DownloadSftpPathsAs 按冲突策略下载。只有用户确认过且仍然匹配的目标允许覆盖。
func (s *Files) DownloadSftpPathsAs(host string, remotePaths []string, localDir, mode string, reviewed []FileConflict, connectionID string) error {
	plan, err := newTransferPlan(mode, reviewed)
	if err != nil {
		return err
	}
	if len(remotePaths) == 0 {
		return fmt.Errorf("没有要下载的路径")
	}
	localDir, err = prepareLocalDownloadDir(localDir)
	if err != nil {
		return err
	}
	sc, err := s.openTarget(host, connectionID)
	if err != nil {
		return err
	}
	defer sc.Close()

	target := localTarget(localDir)
	for _, rp := range remotePaths {
		rp = path.Clean(rp)
		if !path.IsAbs(rp) || rp == "/" {
			return fmt.Errorf("不能下载该路径")
		}
		info, statErr := sc.Stat(rp)
		if statErr != nil {
			return fmt.Errorf("打开远程路径失败: %w", statErr)
		}
		destName, revision, err := plan.destination(path.Base(rp), target.stat)
		if err != nil {
			return err
		}
		if err := target.write(destName, revision, func(dest string) error {
			return writeSftpToLocal(sc, rp, dest, info.IsDir())
		}); err != nil {
			return err
		}
	}
	return nil
}

// SftpMkdir 用 SFTP 在远程创建目录（不走 agent）。
func (s *Files) SftpMkdir(host, dir, connectionID string) error {
	dir = path.Clean(dir)
	if dir == "" || dir == "/" || dir == "." {
		return fmt.Errorf("目录名不能为空")
	}
	sc, err := s.openTarget(host, connectionID)
	if err != nil {
		return err
	}
	defer sc.Close()
	if _, err := sc.Lstat(dir); err == nil {
		return fmt.Errorf("「%s」已存在", path.Base(dir))
	} else if !os.IsNotExist(err) {
		return fmt.Errorf("检查目录失败: %w", err)
	}
	if err := sc.Mkdir(dir); err != nil {
		return fmt.Errorf("创建目录失败: %w", err)
	}
	return nil
}

// SftpCreateFile 用 SFTP 在远程创建空文件；名字已被占用时报错，不覆盖已有内容。
func (s *Files) SftpCreateFile(host, file, connectionID string) error {
	file = path.Clean(file)
	if file == "" || file == "/" || file == "." {
		return fmt.Errorf("文件名不能为空")
	}
	sc, err := s.openTarget(host, connectionID)
	if err != nil {
		return err
	}
	defer sc.Close()
	f, err := sc.OpenFile(file, os.O_CREATE|os.O_EXCL|os.O_WRONLY)
	if err != nil {
		if !sshConnDead(err) {
			if _, statErr := sc.Lstat(file); statErr == nil {
				return fmt.Errorf("「%s」已存在", path.Base(file))
			}
		}
		return fmt.Errorf("创建文件失败: %w", err)
	}
	return f.Close()
}

// PreviewSftpDelete 只在选中目录并准备删除时检查子项，普通浏览不进入子目录。
func (s *Files) PreviewSftpDelete(ctx context.Context, host string, entries []monitor.FileEntry, connectionID string) ([]monitor.FileEntry, error) {
	opt, err := (*App)(s).checkedConnection(host, connectionID)
	if err != nil {
		return nil, err
	}
	var reviewed []monitor.FileEntry
	err = s.readSFTP(host, opt, func(sc *sftp.Client) error {
		reviewed = append([]monitor.FileEntry(nil), entries...)
		for i, entry := range entries {
			if !entry.IsDir {
				continue
			}
			info, err := checkDeleteEntry(sc, entry)
			if err != nil {
				return err
			}
			if sftpEntryRevision(entry.Path, info) != entry.Revision {
				return fmt.Errorf("%s 已变化，请重新选择", entry.Path)
			}
			revision, _, err := remoteTarget(sc, path.Dir(entry.Path)).snapshot(ctx, entry.Path, info, false)
			if err != nil {
				return fmt.Errorf("检查目录 %s 失败: %w", entry.Path, err)
			}
			reviewed[i].Revision = revision
		}
		return nil
	})
	return reviewed, err
}

// DeleteSftpPaths 用 SFTP 删除远程文件或目录（递归，不走 agent）。
func (s *Files) DeleteSftpPaths(host string, entries []monitor.FileEntry, connectionID string) error {
	if len(entries) == 0 {
		return fmt.Errorf("没有要删除的路径")
	}
	opt, err := (*App)(s).checkedConnection(host, connectionID)
	if err != nil {
		return err
	}
	sc, err := openSFTP(s.sshMgr, host, opt)
	if err != nil {
		return err
	}
	defer sc.Close()
	return deleteSftpEntries(sc, entries, opt.CheckCurrent)
}

func prepareLocalDownloadDir(localDir string) (string, error) {
	if localDir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		localDir = filepath.Join(home, "Downloads")
	}
	if !filepath.IsAbs(localDir) {
		return "", fmt.Errorf("无效的本机目录")
	}
	if err := os.MkdirAll(localDir, 0o755); err != nil {
		return "", fmt.Errorf("创建本机目录失败: %w", err)
	}
	return localDir, nil
}

func writeSftpToLocal(sc *sftp.Client, remotePath, localPath string, isDir bool) error {
	if isDir {
		return downloadSftpDir(sc, remotePath, localPath, map[string]bool{})
	}
	return downloadSftpFile(sc, remotePath, localPath)
}

func downloadSftpFile(sc *sftp.Client, remotePath, localPath string) error {
	rf, err := sc.Open(remotePath)
	if err != nil {
		return fmt.Errorf("打开远程文件失败: %w", err)
	}
	defer rf.Close()
	if err := os.MkdirAll(filepath.Dir(localPath), 0o755); err != nil {
		return fmt.Errorf("创建本机目录失败: %w", err)
	}
	lf, err := os.OpenFile(localPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o666)
	if err != nil {
		return fmt.Errorf("创建本机文件失败: %w", err)
	}
	_, copyErr := io.Copy(lf, rf)
	closeErr := lf.Close()
	if copyErr != nil {
		return fmt.Errorf("下载失败: %w", copyErr)
	}
	return closeErr
}

func downloadSftpDir(sc *sftp.Client, remoteDir, localDir string, seen map[string]bool) error {
	if seen[remoteDir] {
		return nil
	}
	seen[remoteDir] = true
	if err := os.Mkdir(localDir, 0o755); err != nil {
		return fmt.Errorf("创建本机目录失败: %w", err)
	}
	ents, err := sc.ReadDir(remoteDir)
	if err != nil {
		return fmt.Errorf("读取远程目录失败: %w", err)
	}
	for _, e := range ents {
		name := e.Name()
		if !isTransferName(name) {
			return fmt.Errorf("无效文件名: %s", name)
		}
		remoteChild := path.Join(remoteDir, name)
		localChild := filepath.Join(localDir, name)
		if e.IsDir() {
			if err := downloadSftpDir(sc, remoteChild, localChild, seen); err != nil {
				return err
			}
			continue
		}
		if err := downloadSftpFile(sc, remoteChild, localChild); err != nil {
			return err
		}
	}
	return nil
}

func rejectLocalDelete(abs string) error {
	if !filepath.IsAbs(abs) || filepath.Dir(abs) == abs {
		return fmt.Errorf("拒绝删除: %s", abs)
	}
	home, err := os.UserHomeDir()
	if err == nil && filepath.Clean(home) == abs {
		return fmt.Errorf("拒绝删除用户主目录")
	}
	parent := filepath.Dir(abs)
	if parent == string(filepath.Separator) {
		blocked := map[string]bool{
			"System": true, "Applications": true, "Library": true,
			"Users": true, "Volumes": true, "private": true,
			"opt": true, "usr": true, "bin": true, "sbin": true,
			"etc": true, "var": true, "tmp": true, "dev": true,
			"cores": true, "home": true,
		}
		if blocked[filepath.Base(abs)] {
			return fmt.Errorf("拒绝删除系统目录: %s", abs)
		}
	}
	return nil
}

// SFTP v3 不提供稳定的 inode。用服务端原始精度复核属性，不能只比界面上显示到分钟的时间。
func fileRevision(info os.FileInfo) string {
	return fmt.Sprintf("%d:%d:%d", info.Mode(), info.Size(), info.ModTime().UnixNano())
}

func sftpEntryRevision(p string, info os.FileInfo) string {
	return fileRevision(info) + ":" + p
}

func checkDeleteEntry(sc *sftp.Client, entry monitor.FileEntry) (os.FileInfo, error) {
	p := entry.Path
	if !path.IsAbs(p) || path.Clean(p) != p {
		return nil, fmt.Errorf("无效的删除路径: %s", p)
	}
	if err := rejectRemoteDelete(p); err != nil {
		return nil, err
	}
	if entry.Revision == "" || entry.Name != path.Base(p) {
		return nil, fmt.Errorf("文件信息不完整，请刷新后重试")
	}
	// 只删链接本身。文件名结尾的空格也必须原样保留。
	info, err := sc.Lstat(p)
	if err != nil {
		return nil, fmt.Errorf("找不到 %s: %w", p, err)
	}
	if info.IsDir() != entry.IsDir {
		return nil, fmt.Errorf("%s 已变化，请重新选择", p)
	}
	return info, nil
}

// 先核对全部目标，再按清单删除。核对后新建的文件也不会被递归删除。
func deleteSftpEntries(sc *sftp.Client, entries []monitor.FileEntry, checkCurrent func() error) error {
	target := remoteTarget(sc, "/")
	approved := make([]transferEntry, len(entries))
	for i, entry := range entries {
		info, err := checkDeleteEntry(sc, entry)
		if err != nil {
			return err
		}
		revision := sftpEntryRevision(entry.Path, info)
		if info.IsDir() {
			revision, approved[i], err = target.snapshot(context.Background(), entry.Path, info, true)
			if err != nil {
				return fmt.Errorf("核对目录 %s 失败: %w", entry.Path, err)
			}
		} else {
			approved[i] = transferEntry{name: entry.Name, revision: fileRevision(info)}
		}
		if revision != entry.Revision {
			return fmt.Errorf("%s 已变化，请重新选择", entry.Path)
		}
	}
	for i, entry := range entries {
		if err := checkCurrent(); err != nil {
			return err
		}
		if err := target.removeReviewed(entry.Path, approved[i]); err != nil {
			return fmt.Errorf("删除 %s 失败: %w", entry.Path, err)
		}
	}
	return nil
}

func rejectRemoteDelete(p string) error {
	if p == "/" || p == "." || p == "" {
		return fmt.Errorf("拒绝删除根目录")
	}
	if path.Dir(p) == "/" {
		blocked := map[string]bool{
			"bin": true, "boot": true, "dev": true, "etc": true,
			"lib": true, "lib64": true, "proc": true, "sbin": true,
			"sys": true, "usr": true, "run": true, "var": true,
			"opt": true, "tmp": true,
		}
		if blocked[path.Base(p)] {
			return fmt.Errorf("拒绝删除系统目录: %s", p)
		}
	}
	return nil
}

func readSftpDir(sc *sftp.Client, dir string) ([]monitor.FileEntry, error) {
	ents, err := sc.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("列目录失败: %w", err)
	}
	out := make([]monitor.FileEntry, 0, len(ents))
	for _, info := range ents {
		name := info.Name()
		if name == "." || name == ".." {
			continue
		}
		full := path.Join(dir, name)
		out = append(out, monitor.FileEntry{
			Name:     name,
			Path:     full,
			Revision: sftpEntryRevision(full, info),
			IsDir:    info.IsDir(),
			Size:     uint64(info.Size()),
			Mode:     info.Mode().String(),
			ModTime:  info.ModTime().Format("2006-01-02 15:04"),
			Owner:    "",
			Group:    "",
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].IsDir != out[j].IsDir {
			return out[i].IsDir
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, nil
}

func isTransferName(name string) bool {
	return isEntryName(name) && filepath.IsLocal(name) && filepath.Base(name) == name
}

func (t transferTarget) conflicts(ctx context.Context, sources []string, base func(string) string) ([]FileConflict, error) {
	var hits []FileConflict
	seen := make(map[string]bool)
	for _, src := range sources {
		name := base(src)
		if seen[name] {
			continue
		}
		seen[name] = true
		if !isTransferName(name) {
			return nil, fmt.Errorf("无效文件名: %s", name)
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		info, err := t.stat(name)
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("检查同名文件 %s 失败: %w", name, err)
		}
		revision, _, err := t.snapshot(ctx, t.join(t.dir, name), info, false)
		if err != nil {
			return nil, fmt.Errorf("核对 %s 失败: %w", name, err)
		}
		hits = append(hits, FileConflict{Name: name, Revision: revision})
	}
	return hits, nil
}

type transferPlan struct {
	isRename bool
	reviewed map[string]string
}

func newTransferPlan(mode string, reviewed []FileConflict) (transferPlan, error) {
	switch mode {
	case "rename":
		return transferPlan{isRename: true}, nil
	case "overwrite":
		plan := transferPlan{reviewed: make(map[string]string, len(reviewed))}
		for _, entry := range reviewed {
			if !isTransferName(entry.Name) || entry.Revision == "" || plan.reviewed[entry.Name] != "" {
				return transferPlan{}, fmt.Errorf("无效的覆盖确认，请重新检查同名文件")
			}
			plan.reviewed[entry.Name] = entry.Revision
		}
		return plan, nil
	default:
		return transferPlan{}, fmt.Errorf("冲突处理只能是 overwrite 或 rename")
	}
}

// 空版本表示只能新建。一次确认只能用于同名目标一次，后续创建均使用独占模式。
func (p transferPlan) destination(name string, lstat func(string) (os.FileInfo, error)) (string, string, error) {
	if !isTransferName(name) {
		return "", "", fmt.Errorf("无效文件名: %s", name)
	}
	if !p.isRename {
		revision := p.reviewed[name]
		delete(p.reviewed, name)
		return name, revision, nil
	}
	candidate := name
	for n := 1; n <= 10000; n++ {
		_, err := lstat(candidate)
		if os.IsNotExist(err) {
			return candidate, "", nil
		}
		if err != nil {
			return "", "", fmt.Errorf("检查同名文件 %s 失败: %w", candidate, err)
		}
		candidate = numberedName(name, n)
	}
	return "", "", fmt.Errorf("找不到可用的文件名: %s", name)
}

func numberedName(name string, n int) string {
	ext := path.Ext(name)
	if ext == "" || ext == name {
		return fmt.Sprintf("%s %d", name, n)
	}
	return fmt.Sprintf("%s %d%s", strings.TrimSuffix(name, ext), n, ext)
}
