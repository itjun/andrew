//go:build darwin

package localsys

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// defaultStorageRoots macOS 全盘扫描根：
// 枚举 `/` 下的真实系统与数据目录（跳过 dev / Volumes / autofs / 虚拟目录与符号链接），
// 并补充内置 APFS 容器上的 VM / Update / OTA 目录；
// 扫描 `/System` 时会跳过 `/System/Volumes`（避免把 firmlink 指向的 Data 卷重复统计，
// 也不统计含大量 APFS clone 的 Preboot 卷）。
func defaultStorageRoots() []string {
	var cands []string
	if ents, err := os.ReadDir("/"); err == nil {
		var others []string
		priority := []string{"/Users", "/Applications", "/Library", "/private", "/System", "/opt", "/usr"}
		prioSet := map[string]bool{}
		for _, p := range priority {
			prioSet[p] = true
		}
		present := map[string]bool{}
		for _, ent := range ents {
			name := ent.Name()
			if name == "" || name == "." || name == ".." {
				continue
			}
			if ent.Type()&os.ModeSymlink != 0 || !ent.IsDir() {
				continue
			}
			full := "/" + name
			if isAlwaysSkippedDarwinPath(full) {
				continue
			}
			present[full] = true
			if !prioSet[full] {
				others = append(others, full)
			}
		}
		for _, p := range priority {
			if present[p] {
				cands = append(cands, p)
			}
		}
		sort.Strings(others)
		cands = append(cands, others...)
	}
	if len(cands) == 0 {
		cands = []string{"/Users", "/Applications", "/Library", "/private", "/System", "/opt", "/usr"}
	}
	// 内置 APFS 容器同盘卷：VM（swapfile/kernelcore，实占不克隆）、Update、未 firmlink 的 OTA 目录
	cands = append(cands,
		"/System/Volumes/VM",
		"/System/Volumes/Update",
		"/System/Volumes/Data/MobileSoftwareUpdate",
	)
	var out []string
	seen := map[string]bool{}
	for _, c := range cands {
		if c == "" {
			continue
		}
		c = filepath.Clean(c)
		if seen[c] {
			continue
		}
		st, err := os.Lstat(c)
		if err != nil || !st.IsDir() || st.Mode()&os.ModeSymlink != 0 {
			continue
		}
		seen[c] = true
		out = append(out, c)
	}
	return out
}

// isAlwaysSkippedDarwinPath macOS 扫描中始终跳过的虚拟目录、外置挂载点或重复卷入口。
func isAlwaysSkippedDarwinPath(p string) bool {
	p = filepath.Clean(p)
	switch p {
	case "/dev", "/Volumes", "/home", "/net", "/.vol", "/.resolve", "/.nofollow",
		"/System/Volumes", "/System/Volumes/Data":
		return true
	}
	return false
}

// macOSTCCPromptDirs 返回未授予「完全磁盘访问权限」时会触发 macOS 逐个弹窗的受保护目录。
func macOSTCCPromptDirs(home string) []string {
	if home == "" {
		return nil
	}
	home = filepath.Clean(home)
	rels := []string{
		"Desktop",
		"Documents",
		"Downloads",
		"Pictures",
		"Music",
		"Movies",
		filepath.Join("Library", "Calendars"),
		filepath.Join("Library", "Contacts"),
		filepath.Join("Library", "Reminders"),
		filepath.Join("Library", "Photos"),
		filepath.Join("Library", "Application Support", "AddressBook"),
	}
	out := make([]string, 0, len(rels))
	for _, rel := range rels {
		out = append(out, filepath.Join(home, rel))
	}
	return out
}

// 每轮只构造一次受保护目录列表。目录页直接打开子路径时同样不能触发逐个授权。
func storagePathFilter(isFullAccess bool) func(string) (bool, bool) {
	var protected []string
	if !isFullAccess {
		home, _ := os.UserHomeDir()
		protected = macOSTCCPromptDirs(home)
	}
	return func(path string) (isSkipped, isDenied bool) {
		clean := filepath.Clean(path)
		if isAlwaysSkippedDarwinPath(clean) {
			return true, false
		}
		for _, root := range protected {
			n := len(root)
			if len(clean) >= n && (len(clean) == n || clean[n] == '/') && strings.EqualFold(clean[:n], root) {
				return true, true
			}
		}
		return false, false
	}
}

// macOS 27 不再允许直接访问 TCC 数据库。只验证扫描所需的目录读取能力，
// 不读文件内容，也不用会弹出单独授权提示的桌面、文稿等目录做探测。
func canListStorageDirectory(path string) error {
	// 只检查目录本身，避免探测被替换成链接、普通文件或命名管道的路径。
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_DIRECTORY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.Readdirnames(1)
	if errors.Is(err, io.EOF) {
		return nil
	}
	return err
}

func checkProtectedDirectories(home string, check func(string) error) (isGranted, isUnknown bool) {
	if home == "" {
		return false, true
	}
	// 单独允许某个文件夹不代表全盘可读。EPERM 表示访问受限，
	// 目录不存在或普通文件权限不足（EACCES）时，不能推断系统开关状态。
	readable := 0
	for _, name := range []string{"Mail", "Messages", "Safari"} {
		err := check(filepath.Join(home, "Library", name))
		if errors.Is(err, syscall.EPERM) {
			return false, false
		}
		if err == nil {
			readable++
		}
	}
	return readable >= 2, readable < 2
}

// currentAppBundlePath 返回当前运行进程所属的 `.app` 路径，便于在访达中确认授权对象。
func currentAppBundlePath() string {
	exe, err := os.Executable()
	if err == nil && exe != "" {
		if resolved, err := filepath.EvalSymlinks(exe); err == nil && resolved != "" {
			exe = resolved
		}
		cur := filepath.Clean(exe)
		for {
			if strings.HasSuffix(cur, ".app") {
				return cur
			}
			parent := filepath.Dir(cur)
			if parent == cur {
				break
			}
			cur = parent
		}
	}
	// 裸二进制可能与已安装版并存，不引导用户给另一份应用授权。
	return ""
}

func StorageAccessSnapshot() StorageAccess {
	home, _ := os.UserHomeDir()
	isGranted, isUnknown := checkProtectedDirectories(home, canListStorageDirectory)
	return StorageAccess{
		FullDiskAccess:                 isGranted,
		FullDiskAccessSupported:        true,
		FullDiskAccessUnknown:          isUnknown,
		FullDiskAccessDeepLinkTopLevel: macOSMajorVersion() >= 27,
		AppBundlePath:                  currentAppBundlePath(),
	}
}

func parseMacOSMajorVersion(v string) int {
	v = strings.TrimSpace(v)
	if v == "" {
		return 0
	}
	if dot := strings.IndexByte(v, '.'); dot >= 0 {
		v = v[:dot]
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 0 {
		return 0
	}
	return n
}

func macOSMajorVersion() int {
	v, err := syscall.Sysctl("kern.osproductversion")
	if err != nil {
		return 0
	}
	return parseMacOSMajorVersion(v)
}

func privacyAllFilesURL(major int) string {
	if major >= 13 {
		return "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles"
	}
	return "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
}

// storageContainerSummary 容器容量取 APFS 容器合计；
// 只算本机内置物理盘：磁盘映像（cryptex / 模拟器）与外置盘不计入。
func storageContainerSummary() (total, used, avail uint64) {
	containers := listAPFSContainers()
	var need []string
	for _, d := range containers {
		need = append(need, d.Parent)
	}
	kinds := cachedWholeDiskKinds(need)
	for _, d := range containers {
		if !isPhysicalWholeDisk(kinds, d.Parent) || isExternalWholeDisk(kinds, d.Parent) {
			continue
		}
		total += d.Total
		used += d.Used
		avail += d.Avail
	}
	return
}

// statKey macOS：设备号 + inode + 硬链接数（硬链接去重与跨卷判断用）。
func statKey(info os.FileInfo) (dev, ino uint64, nlink uint64) {
	sys, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return 0, 0, 0
	}
	return uint64(sys.Dev), uint64(sys.Ino), uint64(sys.Nlink)
}

// diskSizeOf macOS：按分配块计占用（st_blocks × 512）。
func diskSizeOf(info os.FileInfo) uint64 {
	sys, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		if info.Size() < 0 {
			return 0
		}
		return uint64(info.Size())
	}
	return uint64(sys.Blocks) * 512
}

func StorageReveal(path string) error {
	if !filepath.IsAbs(path) {
		return os.ErrInvalid
	}
	return openStorageLocation("-R", path)
}

func StorageOpenPrivacy() error {
	// macOS 可能只定位到「隐私与安全」的对应行，不重复打开或干预用户正在操作的页面。
	if err := startStorageReopen(); err != nil {
		return err
	}
	err := openStorageLocation(privacyAllFilesURL(macOSMajorVersion()))
	if err != nil {
		CancelStorageReopen()
	}
	return err
}

func openStorageLocation(args ...string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	// open 向系统提交请求后就会退出。等待退出码，避免把无法打开误报为成功。
	err := exec.CommandContext(ctx, "/usr/bin/open", args...).Run()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return err
}

// ---- 应用归并：.app bundle + Containers/Caches 数据目录 ----

type appMeta struct {
	Name     string
	BundleID string
	Path     string
}

func buildStorageApps(dirSize func(string) uint64, fileSize func(string) uint64) []StorageApp {
	home, _ := os.UserHomeDir()
	metas := listAppBundles(home)
	var apps []StorageApp
	for _, m := range metas {
		parts := collectAppParts(home, m, dirSize, fileSize)
		var data uint64
		var kept []StorageAppPart
		for _, p := range parts {
			if p.Size == 0 {
				continue
			}
			data += p.Size
			kept = append(kept, p)
		}
		bundle := dirSize(m.Path)
		if bundle == 0 {
			// .app 在扫描根内应已有；缺失时轻量回退一次
			bundle = quickDirSize(m.Path)
		}
		total := bundle + data
		if total == 0 {
			continue
		}
		apps = append(apps, StorageApp{
			Name:       m.Name,
			BundleID:   m.BundleID,
			Path:       m.Path,
			BundleSize: bundle,
			DataSize:   data,
			Total:      total,
			Parts:      kept,
		})
	}
	sort.Slice(apps, func(i, j int) bool {
		if apps[i].Total != apps[j].Total {
			return apps[i].Total > apps[j].Total
		}
		return apps[i].Name < apps[j].Name
	})
	return apps
}

func collectAppParts(home string, m appMeta, dirSize, fileSize func(string) uint64) []StorageAppPart {
	var parts []StorageAppPart
	addDir := func(label, p string) {
		if p == "" {
			return
		}
		sz := dirSize(p)
		parts = append(parts, StorageAppPart{Label: label, Path: p, Size: sz})
	}
	addFile := func(label, p string) {
		sz := fileSize(p)
		parts = append(parts, StorageAppPart{Label: label, Path: p, Size: sz})
	}

	if m.BundleID != "" {
		addDir("Containers", filepath.Join(home, "Library", "Containers", m.BundleID))
		addDir("Application Support", filepath.Join(home, "Library", "Application Support", m.BundleID))
		addDir("Caches", filepath.Join(home, "Library", "Caches", m.BundleID))
		addDir("Saved State", filepath.Join(home, "Library", "Saved Application State", m.BundleID+".savedState"))
		addFile("Preferences", filepath.Join(home, "Library", "Preferences", m.BundleID+".plist"))
	}
	if m.Name != "" {
		addDir("Application Support", filepath.Join(home, "Library", "Application Support", m.Name))
		addDir("Caches", filepath.Join(home, "Library", "Caches", m.Name))
		addDir("Logs", filepath.Join(home, "Library", "Logs", m.Name))
	}

	// Group Containers：名称包含 bundleId
	gc := filepath.Join(home, "Library", "Group Containers")
	if ents, err := os.ReadDir(gc); err == nil && m.BundleID != "" {
		for _, e := range ents {
			if !e.IsDir() {
				continue
			}
			n := e.Name()
			if strings.Contains(n, m.BundleID) {
				addDir("Group Containers", filepath.Join(gc, n))
			}
		}
	}

	// 去重同 path
	seen := map[string]bool{}
	var out []StorageAppPart
	for _, p := range parts {
		if seen[p.Path] {
			continue
		}
		seen[p.Path] = true
		out = append(out, p)
	}
	return out
}

func listAppBundles(home string) []appMeta {
	var roots []string
	roots = append(roots, "/Applications")
	if home != "" {
		roots = append(roots, filepath.Join(home, "Applications"))
	}
	var out []appMeta
	seen := map[string]bool{}
	for _, root := range roots {
		ents, err := os.ReadDir(root)
		if err != nil {
			continue
		}
		for _, e := range ents {
			name := e.Name()
			full := filepath.Join(root, name)
			if strings.HasSuffix(name, ".app") && e.IsDir() {
				if m, ok := readAppMeta(full); ok && !seen[m.Path] {
					seen[m.Path] = true
					out = append(out, m)
				}
				continue
			}
			// 一层子目录（如 /Applications/Utilities）
			if !e.IsDir() {
				continue
			}
			sub, err := os.ReadDir(full)
			if err != nil {
				continue
			}
			for _, s := range sub {
				if strings.HasSuffix(s.Name(), ".app") && s.IsDir() {
					ap := filepath.Join(full, s.Name())
					if m, ok := readAppMeta(ap); ok && !seen[m.Path] {
						seen[m.Path] = true
						out = append(out, m)
					}
				}
			}
		}
	}
	return out
}

func readAppMeta(appPath string) (appMeta, bool) {
	plist := filepath.Join(appPath, "Contents", "Info.plist")
	out, err := exec.Command("plutil", "-convert", "json", "-o", "-", plist).Output()
	name := strings.TrimSuffix(filepath.Base(appPath), ".app")
	meta := appMeta{Name: name, Path: appPath}
	if err != nil {
		return meta, true
	}
	var m map[string]any
	if json.Unmarshal(out, &m) != nil {
		return meta, true
	}
	if v, ok := m["CFBundleIdentifier"].(string); ok {
		meta.BundleID = v
	}
	if v, ok := m["CFBundleDisplayName"].(string); ok && v != "" {
		meta.Name = v
	} else if v, ok := m["CFBundleName"].(string); ok && v != "" {
		meta.Name = v
	}
	return meta, true
}
