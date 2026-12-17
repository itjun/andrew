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
	"strings"
	"sync"
	"syscall"
	"time"
)

// 存储扫描通用引擎（macOS / Windows / Linux 共用）：
// 状态机、缓存、目录树、Top-N 大文件堆与扫描骨架都在这里；
// 平台差异（扫描根、容器容量、应用归并、Reveal、文件占用口径）由各平台文件提供：
//   - defaultStorageRoots() / storageContainerSummary()
//   - statKey() / diskSizeOf() / buildStorageApps()
//   - StorageReveal() / StorageOpenPrivacy()

const (
	storageLargeTopN        = 300
	storageTreeMaxKids      = 200
	storageSunburstMaxKids  = 48
	storageSunburstDefDepth = 4
	storageDeniedKeep       = 40
	storageCacheApp         = "Andrew"
	storageCacheFile        = "storage_scan.json"
	storageCacheVer         = 1
)

// 扫描中把目录大小推给扇形图的最短间隔。太密会抢锁，太疏扇区不长。
const storagePublishEvery = 120 * time.Millisecond

// ---- 扫描状态（单例） ----

type storageEngine struct {
	mu       sync.RWMutex
	loadOnce sync.Once
	cancel   context.CancelFunc
	stopped  chan struct{}
	storageResult
}

// 每轮使用独立的目录表和堆，停止时可直接恢复上一轮，避免复制整棵树。
type storageResult struct {
	currentPath  string
	state        string
	errMsg       string
	startedAt    int64
	finishedAt   int64
	roots        []string
	scannedBytes uint64
	scannedFiles int64
	scannedDirs  int64
	deniedDirs   int
	deniedPaths  []string

	containerTotal uint64
	containerUsed  uint64
	containerAvail uint64

	// path -> 目录节点（仅目录）
	dirs map[string]*scanDir

	large     *fileMinHeap
	largeList []StorageFile // 扫描结束后按 size 倒序
	apps      []StorageApp
}

type scanDir struct {
	path  string
	name  string
	size  uint64
	files int
	dirs  int
	// 子目录名（相对本节点）
	kids []string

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
	DeniedDirs     int               `json:"deniedDirs"`
	DeniedPaths    []string          `json:"deniedPaths"`
	ContainerTotal uint64            `json:"containerTotal"`
	ContainerUsed  uint64            `json:"containerUsed"`
	ContainerAvail uint64            `json:"containerAvail"`
	Dirs           []storageCacheDir `json:"dirs"`
	Large          []StorageFile     `json:"large"`
	Apps           []StorageApp      `json:"apps"`
}

type storageCacheDir struct {
	Path  string   `json:"path"`
	Name  string   `json:"name"`
	Size  uint64   `json:"size"`
	Files int      `json:"files"`
	Dirs  int      `json:"dirs"`
	Kids  []string `json:"kids"`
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
			path:  d.Path,
			name:  d.Name,
			size:  d.Size,
			files: d.Files,
			dirs:  d.Dirs,
			kids:  append([]string(nil), d.Kids...),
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
	e.deniedDirs = c.DeniedDirs
	e.deniedPaths = append([]string(nil), c.DeniedPaths...)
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
			Path:  d.path,
			Name:  d.name,
			Size:  d.size,
			Files: d.files,
			Dirs:  d.dirs,
			Kids:  append([]string(nil), d.kids...),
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
		DeniedDirs:     e.deniedDirs,
		DeniedPaths:    append([]string(nil), e.deniedPaths...),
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
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func StorageScanStart() (*StorageStatus, error) {
	ensureStorageLoaded()
	roots := defaultStorageRoots()
	ct, cu, ca := storageContainerSummary()
	storage.mu.Lock()
	if storage.cancel == nil {
		previous := storage.storageResult
		ctx, cancel := context.WithCancel(context.Background())
		storage.cancel = cancel
		storage.stopped = make(chan struct{})
		storage.storageResult = storageResult{state: "running", startedAt: time.Now().Unix(), roots: roots,
			containerTotal: ct, containerUsed: cu, containerAvail: ca, dirs: map[string]*scanDir{}, large: &fileMinHeap{}}
		go storage.runScan(ctx, roots, previous)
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
	storage.mu.RLock()
	defer storage.mu.RUnlock()
	denied := append([]string(nil), storage.deniedPaths...)
	roots := append([]string(nil), storage.roots...)
	total, used, avail := storage.containerTotal, storage.containerUsed, storage.containerAvail
	// 容器容量始终读实时值；扫描结果（已扫描字节等）仍用内存/缓存记录
	if ct > 0 {
		total, used, avail = ct, cu, ca
	}
	return &StorageStatus{
		CurrentPath:    storage.currentPath,
		State:          storage.state,
		ScannedBytes:   storage.scannedBytes,
		ScannedFiles:   storage.scannedFiles,
		ScannedDirs:    storage.scannedDirs,
		DeniedDirs:     storage.deniedDirs,
		DeniedPaths:    denied,
		Error:          storage.errMsg,
		StartedAt:      storage.startedAt,
		FinishedAt:     storage.finishedAt,
		Roots:          roots,
		ContainerTotal: total,
		ContainerUsed:  used,
		ContainerAvail: avail,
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
	// 当前层文件：浅层 ReadDir（不递归）
	entries, err := os.ReadDir(path)
	if err == nil {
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
	seenDir := map[string]bool{}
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
			seenDir[name] = true
		}
	}
	// 扫描中只读已经发布的快照，避免每次轮询在读锁内重复遍历磁盘。
	if e.state == "running" {
		sort.SliceStable(children, func(i, j int) bool { return children[i].Size > children[j].Size })
		return children
	}
	// 当前层大文件：浅读目录，避免扇形缺「大文件扇区」；小文件不逐个展开
	entries, err := os.ReadDir(path)
	if err == nil {
		type fileHit struct {
			name string
			full string
			size uint64
		}
		var files []fileHit
		for _, ent := range entries {
			name := ent.Name()
			if name == "." || name == ".." || seenDir[name] {
				continue
			}
			full := filepath.Join(path, name)
			info, err := ent.Info()
			if err != nil {
				continue
			}
			mode := info.Mode()
			if mode&os.ModeSymlink != 0 {
				continue
			}
			if ent.IsDir() {
				cn := StorageNode{Name: name, Path: full, IsDir: true}
				if cd := e.dirs[full]; cd != nil {
					cn.Size = cd.size
					cn.Files = cd.files
					cn.Dirs = cd.dirs
				}
				children = append(children, cn)
				continue
			}
			sz := diskSizeOf(info)
			if sz == 0 {
				continue
			}
			files = append(files, fileHit{name: name, full: full, size: sz})
		}
		sort.Slice(files, func(i, j int) bool { return files[i].size > files[j].size })
		const keepFiles = 12
		for i, f := range files {
			if i >= keepFiles {
				break
			}
			children = append(children, StorageNode{
				Name:  f.name,
				Path:  f.full,
				Size:  f.size,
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

func (e *storageEngine) runScan(ctx context.Context, roots []string, previous storageResult) {
	var apps []StorageApp
	defer func() {
		e.mu.Lock()
		defer e.mu.Unlock()
		if ctx.Err() != nil {
			e.storageResult = previous
		} else {
			e.currentPath = ""
			e.apps = apps
			e.state = "done"
			e.finishedAt = time.Now().Unix()
			_ = e.saveCacheLocked()
		}
		e.cancel()
		e.cancel = nil
		close(e.stopped)
		e.stopped = nil
	}()

	var wg sync.WaitGroup

	seenIno := map[inodeKey]struct{}{}
	var seenMu sync.Mutex

	addDenied := func(p string) {
		e.mu.Lock()
		e.deniedDirs++
		if len(e.deniedPaths) < storageDeniedKeep {
			e.deniedPaths = append(e.deniedPaths, p)
		}
		e.mu.Unlock()
	}

	noteFile := func(path string, size uint64, mtime int64) {
		e.mu.Lock()
		defer e.mu.Unlock()
		e.currentPath = path
		pushLarge(e.large, StorageFile{Path: path, Size: size, ModTime: mtime}, storageLargeTopN)
	}

	bumpProgress := func(bytes uint64, files, dirs int64) {
		e.mu.Lock()
		e.scannedBytes += bytes
		e.scannedFiles += files
		e.scannedDirs += dirs
		e.mu.Unlock()
	}

	putDir := func(d *scanDir) {
		e.mu.Lock()
		e.dirs[d.path] = d
		e.mu.Unlock()
	}

	for _, root := range roots {
		root := root
		wg.Add(1)
		go func() {
			defer wg.Done()
			st, err := os.Lstat(root)
			if err != nil {
				addDenied(root)
				return
			}
			rootDev, _, _ := statKey(st)
			walkDir(ctx, root, storageDirName(root), rootDev, &seenMu, seenIno, putDir, addDenied, noteFile, bumpProgress, nil)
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
	addDenied func(string),
	noteFile func(string, uint64, int64),
	bumpProgress func(uint64, int64, int64),
	parent *scanDir,
) (total uint64, nFiles, nDirs int) {
	entries, err := os.ReadDir(path)
	if err != nil {
		if isPermErr(err) {
			addDenied(path)
		}
		return 0, 0, 0
	}

	node := &scanDir{path: path, name: name, parent: parent}
	var kidNames []string

	for _, ent := range entries {
		if ctx.Err() != nil {
			return 0, 0, 0
		}
		n := ent.Name()
		if n == "." || n == ".." {
			continue
		}
		full := filepath.Join(path, n)
		info, err := ent.Info()
		if err != nil {
			if isPermErr(err) {
				addDenied(full)
			}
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
			_, cf, cd := walkDir(ctx, full, n, rootDev, seenMu, seen, putDir, addDenied, noteFile, bumpProgress, node)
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
	publishLive(node, putDir, true)
	bumpProgress(0, 0, 1)
	return node.size, nFiles, nDirs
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
			path:  n.path,
			name:  n.name,
			size:  n.size,
			files: n.files,
			dirs:  n.dirs,
			kids:  append([]string(nil), n.kids...),
		})
		n.isDirty = false
		n.lastPub = now
		force = false
	}
}

func isPermErr(err error) bool {
	return errors.Is(err, os.ErrPermission) || errors.Is(err, syscall.EPERM) || errors.Is(err, syscall.EACCES)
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
