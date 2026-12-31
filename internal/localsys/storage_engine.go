//go:build darwin || linux || windows

package localsys

import (
	"container/heap"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

// 存储扫描通用引擎（macOS / Windows / Linux 共用）：
// 状态机、缓存、目录树、Top-N 大文件堆与扫描骨架都在这里；
// 平台差异（扫描根、容器容量、应用归并、Reveal、文件占用口径、完全磁盘访问权限）由各平台文件提供：
//   - defaultStorageRoots() / storageContainerSummary()
//   - statKey() / diskSizeOf() / buildStorageApps()
//   - StorageReveal() / StorageOpenPrivacy()
//   - StorageAccessSnapshot() / storagePathFilter()

const (
	storageLargeTopN        = 300
	storageDirTopFiles      = 12
	storageTreeMaxKids      = 200
	storageSunburstMaxKids  = 48
	storageSunburstDefDepth = 4
	storageCacheApp         = "Andrew"
	storageCacheFile        = "storage_scan.json"
	storageCacheVer         = 2
)

// 扫描中把目录大小推给扇形图的最短间隔。太密会抢锁，太疏扇区不长。
const storagePublishEvery = 120 * time.Millisecond

// ---- 扫描状态（单例） ----

type storageEngine struct {
	mu        sync.RWMutex
	loadOnce  sync.Once
	cancel    context.CancelFunc
	stopped   chan struct{}
	liveBytes atomic.Uint64
	liveFiles atomic.Int64
	liveDirs  atomic.Int64
	livePath  atomic.Pointer[string]
	storageResult
}

// 每轮使用独立的目录表和堆，停止时可直接恢复上一轮，避免复制整棵树。
type storageResult struct {
	currentPath   string
	state         string
	errMsg        string
	startedAt     int64
	finishedAt    int64
	roots         []string
	scannedBytes  uint64
	scannedFiles  int64
	scannedDirs   int64
	isLimitedScan bool
	deniedDirs    int
	accessIssues  []StorageIssue

	containerTotal uint64
	containerUsed  uint64
	containerAvail uint64

	// path -> 目录节点（仅目录）
	dirs map[string]*scanDir

	large     *fileMinHeap
	largeList []StorageFile // 扫描结束后按 size 倒序
	apps      []StorageApp
}

type scanFile struct {
	Name string `json:"n"`
	Size uint64 `json:"s"`
}

type scanDir struct {
	path  string
	name  string
	size  uint64
	files int
	dirs  int
	// 子目录名（相对本节点）
	kids []string
	// 当前目录最大的若干直属文件（扫描时记录，展示扇形图时不再触碰磁盘）
	topFiles []scanFile

	// 只在扫描协程里用，快照进 dirs 时不带上
	parent  *scanDir
	isDirty bool
	lastPub time.Time
}

// storageCache 落盘记录，下次启动直接加载，免重复全盘扫描。
type storageCache struct {
	Version        int               `json:"version"`
	StartedAt      int64             `json:"startedAt"`
	FinishedAt     int64             `json:"finishedAt"`
	Roots          []string          `json:"roots"`
	ScannedBytes   uint64            `json:"scannedBytes"`
	ScannedFiles   int64             `json:"scannedFiles"`
	ScannedDirs    int64             `json:"scannedDirs"`
	LimitedScan    bool              `json:"limitedScan,omitempty"`
	DeniedDirs     int               `json:"deniedDirs"`
	DeniedPaths    []string          `json:"deniedPaths,omitempty"` // 兼容旧版样例
	AccessIssues   []StorageIssue    `json:"accessIssues,omitempty"`
	ContainerTotal uint64            `json:"containerTotal"`
	ContainerUsed  uint64            `json:"containerUsed"`
	ContainerAvail uint64            `json:"containerAvail"`
	Dirs           []storageCacheDir `json:"dirs"`
	Large          []StorageFile     `json:"large"`
	Apps           []StorageApp      `json:"apps"`
}

type storageCacheDir struct {
	Path     string     `json:"path"`
	Name     string     `json:"name"`
	Size     uint64     `json:"size"`
	Files    int        `json:"files"`
	Dirs     int        `json:"dirs"`
	Kids     []string   `json:"kids"`
	TopFiles []scanFile `json:"topFiles,omitempty"`
}

var storage = &storageEngine{storageResult: storageResult{
	state: "idle",
	dirs:  map[string]*scanDir{},
	large: &fileMinHeap{},
}}

func ensureStorageLoaded() {
	storage.loadOnce.Do(func() {
		_ = storage.loadCache()
	})
}

func storageCachePath() (string, error) {
	base, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(base, storageCacheApp)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	return filepath.Join(dir, storageCacheFile), nil
}

func (e *storageEngine) loadCache() error {
	path, err := storageCachePath()
	if err != nil {
		return err
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var c storageCache
	if err := json.Unmarshal(b, &c); err != nil {
		return err
	}
	if c.Version != storageCacheVer || c.FinishedAt <= 0 || len(c.Dirs) == 0 {
		return errors.New("缓存无效")
	}
	dirs := make(map[string]*scanDir, len(c.Dirs))
	for _, d := range c.Dirs {
		dirs[d.Path] = &scanDir{
			path:     d.Path,
			name:     d.Name,
			size:     d.Size,
			files:    d.Files,
			dirs:     d.Dirs,
			kids:     append([]string(nil), d.Kids...),
			topFiles: append([]scanFile(nil), d.TopFiles...),
		}
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.state == "running" {
		return nil
	}
	e.state = "done"
	e.errMsg = ""
	e.startedAt = c.StartedAt
	e.finishedAt = c.FinishedAt
	e.roots = append([]string(nil), c.Roots...)
	e.scannedBytes = c.ScannedBytes
	e.scannedFiles = c.ScannedFiles
	e.scannedDirs = c.ScannedDirs
	e.isLimitedScan = c.LimitedScan
	e.deniedDirs = c.DeniedDirs
	e.accessIssues = c.AccessIssues
	for _, path := range c.DeniedPaths {
		e.accessIssues = append(e.accessIssues, StorageIssue{Path: path, Category: "legacy", Reason: "旧版扫描未记录原因"})
	}
	e.containerTotal = c.ContainerTotal
	e.containerUsed = c.ContainerUsed
	e.containerAvail = c.ContainerAvail
	e.dirs = dirs
	e.largeList = append([]StorageFile(nil), c.Large...)
	e.apps = append([]StorageApp(nil), c.Apps...)
	return nil
}

func (e *storageEngine) saveCacheLocked() error {
	path, err := storageCachePath()
	if err != nil {
		return err
	}
	dirs := make([]storageCacheDir, 0, len(e.dirs))
	for _, d := range e.dirs {
		dirs = append(dirs, storageCacheDir{
			Path:     d.path,
			Name:     d.name,
			Size:     d.size,
			Files:    d.files,
			Dirs:     d.dirs,
			Kids:     append([]string(nil), d.kids...),
			TopFiles: append([]scanFile(nil), d.topFiles...),
		})
	}
	c := storageCache{
		Version:        storageCacheVer,
		StartedAt:      e.startedAt,
		FinishedAt:     e.finishedAt,
		Roots:          append([]string(nil), e.roots...),
		ScannedBytes:   e.scannedBytes,
		ScannedFiles:   e.scannedFiles,
		ScannedDirs:    e.scannedDirs,
		LimitedScan:    e.isLimitedScan,
		DeniedDirs:     e.deniedDirs,
		AccessIssues:   e.accessIssues,
		ContainerTotal: e.containerTotal,
		ContainerUsed:  e.containerUsed,
		ContainerAvail: e.containerAvail,
		Dirs:           dirs,
		Large:          append([]StorageFile(nil), e.largeList...),
		Apps:           append([]StorageApp(nil), e.apps...),
	}
	b, err := json.Marshal(c)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func StorageScanStart(isLimited bool) (*StorageStatus, error) {
	ensureStorageLoaded()
	roots := defaultStorageRoots()
	ct, cu, ca := storageContainerSummary()
	access := StorageAccessSnapshot()
	// 「暂不授权」是本轮的上限。等待期间权限变化也不能擅自扩大范围。
	isLimited = access.FullDiskAccessSupported && (isLimited || access.AccessLevel != "ready")
	storage.mu.Lock()
	if storage.cancel == nil {
		previous := storage.storageResult
		ctx, cancel := context.WithCancel(context.Background())
		storage.cancel = cancel
		storage.stopped = make(chan struct{})
		storage.liveBytes.Store(0)
		storage.liveFiles.Store(0)
		storage.liveDirs.Store(0)
		storage.livePath.Store(nil)
		storage.storageResult = storageResult{state: "running", isLimitedScan: isLimited, startedAt: time.Now().Unix(), roots: roots,
			containerTotal: ct, containerUsed: cu, containerAvail: ca, dirs: map[string]*scanDir{}, large: &fileMinHeap{}}
		go storage.runScan(ctx, roots, previous, !isLimited)
	}
	storage.mu.Unlock()
	return StorageStatusSnapshot(), nil
}

func StorageScanStop() (*StorageStatus, error) {
	storage.mu.Lock()
	stopped := storage.stopped
	if storage.cancel != nil {
		storage.cancel()
	}
	storage.mu.Unlock()
	if stopped != nil {
		<-stopped
	}
	return StorageStatusSnapshot(), nil
}

func StorageStatusSnapshot() *StorageStatus {
	ensureStorageLoaded()
	ct, cu, ca := storageContainerSummary()
	access := StorageAccessSnapshot()
	storage.mu.RLock()
	defer storage.mu.RUnlock()
	// 扫描中只同步计数，避免每次进度刷新重复传输全部路径。
	var issues []StorageIssue
	if storage.state == "done" {
		issues = append([]StorageIssue(nil), storage.accessIssues...)
	}
	roots := append([]string(nil), storage.roots...)
	total, used, avail := storage.containerTotal, storage.containerUsed, storage.containerAvail
	// 容器容量始终读实时值；扫描结果（已扫描字节等）仍用内存/缓存记录
	if ct > 0 {
		total, used, avail = ct, cu, ca
	}
	currentPath := storage.currentPath
	scannedBytes := storage.scannedBytes
	scannedFiles := storage.scannedFiles
	scannedDirs := storage.scannedDirs
	if storage.state == "running" {
		scannedBytes = storage.liveBytes.Load()
		scannedFiles = storage.liveFiles.Load()
		scannedDirs = storage.liveDirs.Load()
		if p := storage.livePath.Load(); p != nil {
			currentPath = *p
		}
	}
	return &StorageStatus{
		CurrentPath:    currentPath,
		State:          storage.state,
		ScannedBytes:   scannedBytes,
		ScannedFiles:   scannedFiles,
		ScannedDirs:    scannedDirs,
		DeniedDirs:     storage.deniedDirs,
		AccessIssues:   issues,
		Error:          storage.errMsg,
		StartedAt:      storage.startedAt,
		FinishedAt:     storage.finishedAt,
		Roots:          roots,
		ContainerTotal: total,
		ContainerUsed:  used,
		ContainerAvail: avail,
		StorageAccess:  access,
		LimitedScan:    storage.isLimitedScan,
	}
}

func StorageTree(path string) (*StorageNode, error) {
	ensureStorageLoaded()
	storage.mu.RLock()
	defer storage.mu.RUnlock()
	if storage.state != "done" && storage.state != "running" {
		return nil, errors.New("尚未扫描：请先开始扫描")
	}
	path = strings.TrimSpace(path)
	if path == "" || path == "/" {
		return storage.virtualRootLocked(), nil
	}
	path = filepath.Clean(path)

	d := storage.dirs[path]
	node := &StorageNode{
		Name:  storageDirName(path),
		Path:  path,
		IsDir: true,
	}
	if d != nil {
		node.Size = d.size
		node.Files = d.files
		node.Dirs = d.dirs
	}

	var children []StorageNode
	// 已扫到的子目录
	if d != nil {
		for _, name := range d.kids {
			cp := filepath.Join(path, name)
			cd := storage.dirs[cp]
			cn := StorageNode{
				Name:  name,
				Path:  cp,
				IsDir: true,
			}
			if cd != nil {
				cn.Size = cd.size
				cn.Files = cd.files
				cn.Dirs = cd.dirs
			}
			children = append(children, cn)
		}
	}
	// 当前层文件：仅在允许访问时浅层 ReadDir；未授完全磁盘访问权限时避免触发系统文件夹弹窗，回退扫描快照。
	filter := storagePathFilter(!storage.isLimitedScan && StorageAccessSnapshot().AccessLevel == "ready")
	isSkipped := false
	if filter != nil {
		isSkipped, _ = filter(path)
	}
	var entries []os.DirEntry
	var readErr error = os.ErrPermission
	if !isSkipped {
		entries, readErr = os.ReadDir(path)
	}
	if readErr == nil {
		seenDir := map[string]bool{}
		for _, c := range children {
			seenDir[c.Name] = true
		}
		for _, e := range entries {
			name := e.Name()
			if name == "." || name == ".." {
				continue
			}
			full := filepath.Join(path, name)
			if filter != nil {
				if skip, _ := filter(full); skip {
					continue
				}
			}
			info, err := e.Info()
			if err != nil {
				continue
			}
			mode := info.Mode()
			if mode&os.ModeSymlink != 0 {
				continue
			}
			if e.IsDir() {
				if seenDir[name] {
					continue
				}
				cn := StorageNode{Name: name, Path: full, IsDir: true}
				if cd := storage.dirs[full]; cd != nil {
					cn.Size = cd.size
					cn.Files = cd.files
					cn.Dirs = cd.dirs
				}
				children = append(children, cn)
				continue
			}
			sz := diskSizeOf(info)
			children = append(children, StorageNode{
				Name:  name,
				Path:  full,
				Size:  sz,
				IsDir: false,
			})
		}
	} else if d != nil {
		for _, f := range d.topFiles {
			children = append(children, StorageNode{
				Name:  f.Name,
				Path:  filepath.Join(path, f.Name),
				Size:  f.Size,
				IsDir: false,
			})
		}
	}

	sort.Slice(children, func(i, j int) bool {
		if children[i].Size != children[j].Size {
			return children[i].Size > children[j].Size
		}
		return children[i].Name < children[j].Name
	})
	if len(children) > storageTreeMaxKids {
		children = children[:storageTreeMaxKids]
	}
	node.Children = children
	return node, nil
}

// StorageSunburst 从扫描缓存拼多级目录树，供扇形图使用。
// depth≤0 时用默认 4 环；path 空为「本机」虚拟根，并附带容器可用空间。
func StorageSunburst(path string, depth int) (*StorageNode, error) {
	ensureStorageLoaded()
	storage.mu.RLock()
	defer storage.mu.RUnlock()
	if storage.state != "done" && storage.state != "running" {
		return nil, errors.New("尚未扫描：请先开始扫描")
	}
	if depth <= 0 {
		depth = storageSunburstDefDepth
	}
	if depth > 8 {
		depth = 8
	}
	path = strings.TrimSpace(path)
	var node *StorageNode
	if path == "" || path == "/" {
		node = storage.virtualRootLocked()
		node.FreeBytes = storage.containerAvail
	} else {
		path = filepath.Clean(path)
		node = storage.sunburstNodeLocked(path, depth)
		if node == nil {
			return nil, errors.New("路径不在扫描结果中")
		}
	}
	storage.fillSunburstChildrenLocked(node, depth)
	// 子项填完再抬根，避免填充时把「隐藏空间」冲掉。
	// 扫完后根尺寸是容器已用，差额做成「隐藏空间」。对齐 SquirrelDisk add_hidden。
	// 扫描过程中不抬，中心跟着已扫大小走。
	if path == "" || path == "/" {
		storage.attachHiddenLocked(node)
	}
	return node, nil
}

func (e *storageEngine) sunburstNodeLocked(path string, _ int) *StorageNode {
	d := e.dirs[path]
	node := &StorageNode{
		Name:  storageDirName(path),
		Path:  path,
		IsDir: true,
	}
	if home, _ := os.UserHomeDir(); home != "" && path == home {
		node.Name = "~"
	}
	if d != nil {
		node.Size = d.size
		node.Files = d.files
		node.Dirs = d.dirs
	}
	return node
}

func (e *storageEngine) fillSunburstChildrenLocked(node *StorageNode, depthLeft int) {
	if node == nil || !node.IsDir || depthLeft <= 0 || node.IsAggregate {
		return
	}
	children := e.listSunburstChildrenLocked(node.Path)
	if len(children) > storageSunburstMaxKids {
		rest := children[storageSunburstMaxKids:]
		children = children[:storageSunburstMaxKids]
		var restSize uint64
		var restFiles, restDirs int
		for _, c := range rest {
			restSize += c.Size
			restFiles += c.Files
			restDirs += c.Dirs
		}
		children = append(children, StorageNode{
			Name:        "其余项",
			Path:        "",
			Size:        restSize,
			Files:       restFiles,
			Dirs:        restDirs,
			IsDir:       true,
			IsAggregate: true,
		})
	}
	// 小文件未逐个展示时，补齐总量，避免把剩余空间分摊给可见目录。
	if node.Path != "" && e.state == "done" {
		var shown uint64
		for _, child := range children {
			shown += child.Size
		}
		if shown < node.Size {
			children = append(children, StorageNode{Name: "其他文件", Size: node.Size - shown, IsAggregate: true})
			sort.SliceStable(children, func(i, j int) bool { return children[i].Size > children[j].Size })
		}
	}
	node.Children = children
	if depthLeft <= 1 {
		return
	}
	for i := range node.Children {
		c := &node.Children[i]
		if c.IsDir && !c.IsAggregate && c.Path != "" {
			e.fillSunburstChildrenLocked(c, depthLeft-1)
		}
	}
}

func (e *storageEngine) listSunburstChildrenLocked(path string) []StorageNode {
	if path == "" {
		root := e.virtualRootLocked()
		return root.Children
	}
	var children []StorageNode
	d := e.dirs[path]
	if d != nil {
		for _, name := range d.kids {
			cp := filepath.Join(path, name)
			cd := e.dirs[cp]
			cn := StorageNode{Name: name, Path: cp, IsDir: true}
			if cd != nil {
				cn.Size = cd.size
				cn.Files = cd.files
				cn.Dirs = cd.dirs
			}
			children = append(children, cn)
		}
	}
	// 扫描中只读已经发布的目录快照，避免在读锁内触碰磁盘。
	if e.state == "running" {
		sort.SliceStable(children, func(i, j int) bool { return children[i].Size > children[j].Size })
		return children
	}
	// 扫描完成后同样只读扫描快照里缓存的直属大文件，绝不再 os.ReadDir 触碰磁盘
	// （避免打开页面时反复触发 macOS 下载 / 照片 / 音乐等目录权限弹窗）。
	if d != nil {
		for _, f := range d.topFiles {
			if f.Size == 0 {
				continue
			}
			children = append(children, StorageNode{
				Name:  f.Name,
				Path:  filepath.Join(path, f.Name),
				Size:  f.Size,
				IsDir: false,
			})
		}
	}
	sort.Slice(children, func(i, j int) bool {
		if children[i].Size != children[j].Size {
			return children[i].Size > children[j].Size
		}
		return children[i].Name < children[j].Name
	})
	return children
}

func StorageApps() ([]StorageApp, error) {
	ensureStorageLoaded()
	storage.mu.RLock()
	defer storage.mu.RUnlock()
	if storage.state != "done" {
		return nil, errors.New("扫描未完成")
	}
	out := make([]StorageApp, len(storage.apps))
	copy(out, storage.apps)
	return out, nil
}

func StorageLargeFiles() ([]StorageFile, error) {
	ensureStorageLoaded()
	storage.mu.RLock()
	defer storage.mu.RUnlock()
	if storage.state != "done" && storage.state != "running" {
		return nil, errors.New("尚未扫描")
	}
	out := make([]StorageFile, len(storage.largeList))
	copy(out, storage.largeList)
	return out, nil
}

func (e *storageEngine) virtualRootLocked() *StorageNode {
	var children []StorageNode
	for _, r := range e.roots {
		d := e.dirs[r]
		n := StorageNode{
			Name:  displayRootName(r),
			Path:  r,
			IsDir: true,
		}
		if d != nil {
			n.Size = d.size
			n.Files = d.files
			n.Dirs = d.dirs
		}
		children = append(children, n)
	}
	sort.Slice(children, func(i, j int) bool {
		return children[i].Size > children[j].Size
	})
	var total uint64
	var files, dirs int
	for _, c := range children {
		total += c.Size
		files += c.Files
		dirs += c.Dirs
	}
	return &StorageNode{
		Name:     "本机",
		Path:     "",
		Size:     total,
		Files:    files,
		Dirs:     dirs,
		IsDir:    true,
		Children: children,
	}
}

func (e *storageEngine) attachHiddenLocked(node *StorageNode) {
	if e.state != "done" || node == nil || e.containerUsed <= node.Size {
		return
	}
	gap := e.containerUsed - node.Size
	node.Children = append(node.Children, StorageNode{
		Name:        "隐藏空间",
		Size:        gap,
		IsAggregate: true,
	})
	node.Size = e.containerUsed
	sort.Slice(node.Children, func(i, j int) bool {
		return node.Children[i].Size > node.Children[j].Size
	})
}

func displayRootName(r string) string {
	home, _ := os.UserHomeDir()
	if home != "" && r == home {
		return "~"
	}
	if name, ok := windowsDriveRootName(r); ok {
		return name
	}
	return r
}

// storageDirName 返回目录展示名。
// Windows 上 filepath.Base(`D:\`) 会得到 `\`，盘符根应显示为 `D:\`。
// 对 `C:\Users\...` 这类路径在任意 GOOS 都按盘符规则取末段，便于单测与交叉编译。
func storageDirName(path string) string {
	path = strings.TrimSpace(path)
	if path == "" {
		return ""
	}
	if name, ok := windowsDriveRootName(path); ok {
		return name
	}
	if len(path) >= 2 && path[1] == ':' {
		trimmed := strings.TrimRight(path, `\/`)
		if i := strings.LastIndexAny(trimmed, `\/`); i >= 0 {
			return trimmed[i+1:]
		}
		return trimmed
	}
	base := filepath.Base(path)
	if base == "." || base == string(filepath.Separator) || base == "/" || base == `\` {
		return path
	}
	return base
}

// windowsDriveRootName 识别 C: / C:\ / C:/ 形式的盘符根（任意 GOOS 可测）。
func windowsDriveRootName(path string) (string, bool) {
	if len(path) < 2 || path[1] != ':' {
		return "", false
	}
	letter := path[0]
	if !((letter >= 'A' && letter <= 'Z') || (letter >= 'a' && letter <= 'z')) {
		return "", false
	}
	rest := path[2:]
	if rest == "" || rest == `\` || rest == `/` || rest == `\\` || rest == `//` {
		return strings.ToUpper(string(letter)) + `:\`, true
	}
	return "", false
}

func (e *storageEngine) runScan(ctx context.Context, roots []string, previous storageResult, fullDiskAccess bool) {
	var apps []StorageApp
	defer func() {
		e.mu.Lock()
		defer e.mu.Unlock()
		if ctx.Err() != nil {
			e.storageResult = previous
		} else {
			e.scannedBytes = e.liveBytes.Load()
			e.scannedFiles = e.liveFiles.Load()
			e.scannedDirs = e.liveDirs.Load()
			e.currentPath = ""
			e.apps = apps
			e.state = "done"
			e.finishedAt = time.Now().Unix()
			if err := e.saveCacheLocked(); err != nil {
				e.errMsg = "扫描结果未能保存：" + err.Error()
			}
		}
		e.livePath.Store(nil)
		e.cancel()
		e.cancel = nil
		close(e.stopped)
		e.stopped = nil
	}()

	var wg sync.WaitGroup

	seenIno := map[inodeKey]struct{}{}
	var seenMu sync.Mutex

	var largeCount atomic.Int32
	var minLarge atomic.Uint64
	var lastPathNs atomic.Int64

	addDenied := func(issue StorageIssue) {
		e.mu.Lock()
		e.accessIssues = append(e.accessIssues, issue)
		e.deniedDirs = len(e.accessIssues)
		e.mu.Unlock()
	}

	noteFile := func(path string, size uint64, mtime int64) {
		nowNs := time.Now().UnixNano()
		prevNs := lastPathNs.Load()
		if nowNs-prevNs >= int64(50*time.Millisecond) && lastPathNs.CompareAndSwap(prevNs, nowNs) {
			p := path
			e.livePath.Store(&p)
		}
		if size == 0 {
			return
		}
		if largeCount.Load() >= storageLargeTopN && size <= minLarge.Load() {
			return
		}
		e.mu.Lock()
		pushLarge(e.large, StorageFile{Path: path, Size: size, ModTime: mtime}, storageLargeTopN)
		n := e.large.Len()
		largeCount.Store(int32(n))
		if n >= storageLargeTopN {
			minLarge.Store((*e.large)[0].Size)
		}
		e.mu.Unlock()
	}

	bumpProgress := func(bytes uint64, files, dirs int64) {
		if bytes > 0 {
			e.liveBytes.Add(bytes)
		}
		if files > 0 {
			e.liveFiles.Add(files)
		}
		if dirs > 0 {
			e.liveDirs.Add(dirs)
		}
	}

	putDir := func(d *scanDir) {
		e.mu.Lock()
		e.dirs[d.path] = d
		e.mu.Unlock()
	}

	skipFn := storagePathFilter(fullDiskAccess)

	for _, root := range roots {
		root := root
		wg.Add(1)
		go func() {
			defer wg.Done()
			st, err := os.Lstat(root)
			if err != nil {
				addDenied(storageIssue(root, "读取根目录属性", err))
				return
			}
			rootDev, _, _ := statKey(st)
			walkDirWithSkip(ctx, root, storageDirName(root), rootDev, &seenMu, seenIno, putDir, addDenied, noteFile, bumpProgress, nil, skipFn)
		}()
	}
	wg.Wait()
	if ctx.Err() != nil {
		return
	}

	// 大文件定稿
	e.mu.Lock()
	e.largeList = dumpLarge(e.large)
	e.mu.Unlock()

	// 应用归并
	apps = buildStorageApps(func(p string) uint64 {
		e.mu.RLock()
		defer e.mu.RUnlock()
		if d := e.dirs[p]; d != nil {
			return d.size
		}
		return 0
	}, func(p string) uint64 {
		// 单文件：直接 Lstat
		st, err := os.Lstat(p)
		if err != nil {
			return 0
		}
		return diskSizeOf(st)
	})
}

type inodeKey struct {
	dev uint64
	ino uint64
}

func walkDir(
	ctx context.Context,
	path, name string,
	rootDev uint64,
	seenMu *sync.Mutex,
	seen map[inodeKey]struct{},
	putDir func(*scanDir),
	addDenied func(StorageIssue),
	noteFile func(string, uint64, int64),
	bumpProgress func(uint64, int64, int64),
	parent *scanDir,
) (total uint64, nFiles, nDirs int) {
	return walkDirWithSkip(ctx, path, name, rootDev, seenMu, seen, putDir, addDenied, noteFile, bumpProgress, parent, nil)
}

func walkDirWithSkip(
	ctx context.Context,
	path, name string,
	rootDev uint64,
	seenMu *sync.Mutex,
	seen map[inodeKey]struct{},
	putDir func(*scanDir),
	addDenied func(StorageIssue),
	noteFile func(string, uint64, int64),
	bumpProgress func(uint64, int64, int64),
	parent *scanDir,
	shouldSkip func(string) (skip bool, isDenied bool),
) (total uint64, nFiles, nDirs int) {
	if shouldSkip != nil {
		if skip, denied := shouldSkip(path); skip {
			if denied {
				addDenied(StorageIssue{Path: path, Category: "limited", Operation: "跳过", Reason: "本轮仅扫描可访问目录"})
			}
			return 0, 0, 0
		}
	}
	entries, err := os.ReadDir(path)
	if err != nil {
		addDenied(storageIssue(path, "列出目录", err))
		return 0, 0, 0
	}

	node := &scanDir{path: path, name: name, parent: parent}
	var kidNames []string
	var topFiles []scanFile

	for _, ent := range entries {
		if ctx.Err() != nil {
			return 0, 0, 0
		}
		n := ent.Name()
		if n == "." || n == ".." {
			continue
		}
		full := filepath.Join(path, n)
		if shouldSkip != nil {
			if skip, denied := shouldSkip(full); skip {
				if denied {
					addDenied(StorageIssue{Path: full, Category: "limited", Operation: "跳过", Reason: "本轮仅扫描可访问目录"})
				}
				continue
			}
		}
		info, err := ent.Info()
		if err != nil {
			addDenied(storageIssue(full, "读取条目属性", err))
			continue
		}
		mode := info.Mode()
		if mode&os.ModeSymlink != 0 {
			// 不跟随符号链接；链接本身几乎不占空间
			continue
		}
		dev, ino, nlink := statKey(info)
		if dev != rootDev {
			// 不跨卷
			continue
		}

		if ent.IsDir() {
			kidNames = append(kidNames, n)
			node.kids = kidNames
			_, cf, cd := walkDirWithSkip(ctx, full, n, rootDev, seenMu, seen, putDir, addDenied, noteFile, bumpProgress, node, shouldSkip)
			// 子目录的字节已经沿 parent 加到本节点，这里不再加一遍
			nFiles += cf
			nDirs += 1 + cd
			node.dirs = nDirs
			node.isDirty = true
			publishLive(node, putDir, false)
			continue
		}

		// 硬链接去重
		sz := diskSizeOf(info)
		if nlink > 1 {
			key := inodeKey{dev: dev, ino: ino}
			seenMu.Lock()
			_, dup := seen[key]
			if !dup {
				seen[key] = struct{}{}
			}
			seenMu.Unlock()
			if dup {
				continue
			}
		}
		insertTopFile(&topFiles, n, sz, storageDirTopFiles)
		addLive(node, sz, 1)
		nFiles++
		noteFile(full, sz, info.ModTime().Unix())
		bumpProgress(sz, 1, 0)
		if nFiles == 1 || nFiles&31 == 0 {
			publishLive(node, putDir, false)
		}
	}

	node.files = nFiles
	node.dirs = nDirs
	node.kids = kidNames
	node.topFiles = topFiles
	publishLive(node, putDir, true)
	bumpProgress(0, 0, 1)
	return node.size, nFiles, nDirs
}

// insertTopFile 维护当前目录直属大文件有序列表（按大小降序，最多 limit 条）。
func insertTopFile(top *[]scanFile, name string, size uint64, limit int) {
	if size == 0 || limit <= 0 {
		return
	}
	s := *top
	if len(s) >= limit {
		last := s[limit-1]
		if size < last.Size || (size == last.Size && name >= last.Name) {
			return
		}
	}
	item := scanFile{Name: name, Size: size}
	idx := len(s)
	for i, cur := range s {
		if size > cur.Size || (size == cur.Size && name < cur.Name) {
			idx = i
			break
		}
	}
	if len(s) < limit {
		s = append(s, scanFile{})
	}
	if idx < len(s) {
		copy(s[idx+1:], s[idx:])
		s[idx] = item
	}
	*top = s
}

// addLive 把本目录新看到的字节记到自己和所有祖先上，扇形图才能边扫边长。
func addLive(node *scanDir, sz uint64, files int) {
	for n := node; n != nil; n = n.parent {
		n.size += sz
		n.files += files
		n.isDirty = true
	}
}

// publishLive 拷一份快照交给 putDir。活节点继续被扫描协程改，读侧只看见快照。
// force 只作用于当前节点（补上 kids）；祖先仍按 storagePublishEvery 节流。
func publishLive(node *scanDir, putDir func(*scanDir), force bool) {
	now := time.Now()
	for n := node; n != nil; n = n.parent {
		if !force && !n.isDirty {
			continue
		}
		if !force && !n.lastPub.IsZero() && now.Sub(n.lastPub) < storagePublishEvery {
			continue
		}
		putDir(&scanDir{
			path:     n.path,
			name:     n.name,
			size:     n.size,
			files:    n.files,
			dirs:     n.dirs,
			kids:     append([]string(nil), n.kids...),
			topFiles: append([]scanFile(nil), n.topFiles...),
		})
		n.isDirty = false
		n.lastPub = now
		force = false
	}
}

func storageIssue(path, operation string, err error) StorageIssue {
	issue := StorageIssue{Path: path, Operation: operation, Category: "other", Reason: err.Error()}
	var errno syscall.Errno
	if errors.As(err, &errno) {
		issue.Code = "errno " + strconv.Itoa(int(errno))
		issue.Reason = errno.Error()
	}
	switch {
	case errors.Is(err, syscall.EPERM):
		issue.Category, issue.Code = "policy", "EPERM"
	case errors.Is(err, syscall.EACCES):
		issue.Category, issue.Code = "permission", "EACCES"
	case errors.Is(err, os.ErrPermission):
		issue.Category = "permission"
	case errors.Is(err, os.ErrNotExist):
		issue.Category = "missing"
	}
	return issue
}

// ---- Top-N 最小堆 ----

type fileMinHeap []StorageFile

func (h fileMinHeap) Len() int           { return len(h) }
func (h fileMinHeap) Less(i, j int) bool { return h[i].Size < h[j].Size }
func (h fileMinHeap) Swap(i, j int)      { h[i], h[j] = h[j], h[i] }
func (h *fileMinHeap) Push(x any)        { *h = append(*h, x.(StorageFile)) }
func (h *fileMinHeap) Pop() any {
	old := *h
	n := len(old)
	x := old[n-1]
	*h = old[:n-1]
	return x
}

func pushLarge(h *fileMinHeap, f StorageFile, n int) {
	if f.Size == 0 {
		return
	}
	if h.Len() < n {
		heap.Push(h, f)
		return
	}
	if f.Size <= (*h)[0].Size {
		return
	}
	(*h)[0] = f
	heap.Fix(h, 0)
}

func dumpLarge(h *fileMinHeap) []StorageFile {
	out := make([]StorageFile, len(*h))
	copy(out, *h)
	sort.Slice(out, func(i, j int) bool {
		if out[i].Size != out[j].Size {
			return out[i].Size > out[j].Size
		}
		return out[i].Path < out[j].Path
	})
	return out
}

// quickDirSize 扫描未覆盖时的轻量回退（仅一层累加，避免二次全盘）。
func quickDirSize(root string) uint64 {
	var total uint64
	_ = filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		if d.IsDir() {
			return nil
		}
		total += diskSizeOf(info)
		return nil
	})
	return total
}
