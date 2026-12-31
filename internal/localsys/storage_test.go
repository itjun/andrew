//go:build darwin

package localsys

import (
	"container/heap"
	"context"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"syscall"
	"testing"
)

func TestPushLargeTopN(t *testing.T) {
	h := &fileMinHeap{}
	heap.Init(h)
	for i := 1; i <= 50; i++ {
		pushLarge(h, StorageFile{
			Path: filepath.Join("/f", filepath.Join("x", string(rune('0'+i%10)))),
			Size: uint64(i * 100),
		}, 10)
	}
	out := dumpLarge(h)
	if len(out) != 10 {
		t.Fatalf("len=%d want 10", len(out))
	}
	if out[0].Size != 5000 {
		t.Fatalf("top=%d want 5000", out[0].Size)
	}
	if out[9].Size != 4100 {
		t.Fatalf("10th=%d want 4100", out[9].Size)
	}
}

func TestWalkDirAggregateAndHardlink(t *testing.T) {
	root := t.TempDir()
	mustWrite := func(rel string, n int) {
		p := filepath.Join(root, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		b := make([]byte, n)
		for i := range b {
			b[i] = 'x'
		}
		if err := os.WriteFile(p, b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mustWrite("a/big.bin", 8192)
	mustWrite("a/small.bin", 100)
	mustWrite("b/other.bin", 4096)

	src := filepath.Join(root, "a/big.bin")
	link := filepath.Join(root, "b/big-link.bin")
	if err := os.Link(src, link); err != nil {
		t.Fatal(err)
	}

	dirs := map[string]*scanDir{}
	seen := map[inodeKey]struct{}{}
	var filesNoted int

	info, err := os.Lstat(root)
	if err != nil {
		t.Fatal(err)
	}
	stat := info.Sys().(*syscall.Stat_t)

	total, nFiles, nDirs := walkDir(
		context.Background(), root, filepath.Base(root), uint64(stat.Dev),
		&sync.Mutex{}, seen,
		func(d *scanDir) { dirs[d.path] = d },
		func(StorageIssue) {},
		func(string, uint64, int64) { filesNoted++ },
		func(uint64, int64, int64) {},
		nil,
	)

	if nFiles != 3 {
		t.Fatalf("nFiles=%d want 3 (hardlink dedup)", nFiles)
	}
	if nDirs < 2 {
		t.Fatalf("nDirs=%d", nDirs)
	}
	if total == 0 {
		t.Fatal("total=0")
	}
	a := dirs[filepath.Join(root, "a")]
	if a == nil || a.size == 0 {
		t.Fatalf("dir a missing: %+v", a)
	}
	bigSz := diskSizeOf(mustStat(t, src))
	smallSz := diskSizeOf(mustStat(t, filepath.Join(root, "a/small.bin")))
	otherSz := diskSizeOf(mustStat(t, filepath.Join(root, "b/other.bin")))
	if total >= bigSz*2+smallSz+otherSz {
		t.Fatalf("hardlink not deduped: total=%d big=%d", total, bigSz)
	}
	if filesNoted != 3 {
		t.Fatalf("filesNoted=%d want 3", filesNoted)
	}
}

func TestWalkDirPublishesWhileScanning(t *testing.T) {
	root := t.TempDir()
	for i := 0; i < 40; i++ {
		p := filepath.Join(root, filepath.Base(root)+"-f"+string(rune('a'+i%26))+string(rune('0'+i/26)))
		if err := os.WriteFile(p, []byte("scan-partial"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	info, err := os.Lstat(root)
	if err != nil {
		t.Fatal(err)
	}
	stat := info.Sys().(*syscall.Stat_t)

	var sizes []uint64
	total, nFiles, _ := walkDir(
		context.Background(), root, filepath.Base(root), uint64(stat.Dev),
		&sync.Mutex{}, map[inodeKey]struct{}{},
		func(d *scanDir) {
			if d.path == root && d.size > 0 {
				sizes = append(sizes, d.size)
			}
		},
		func(StorageIssue) {},
		func(string, uint64, int64) {},
		func(uint64, int64, int64) {},
		nil,
	)
	if nFiles != 40 || total == 0 {
		t.Fatalf("nFiles=%d total=%d", nFiles, total)
	}
	if len(sizes) < 2 {
		t.Fatalf("publishes=%d want at least 2", len(sizes))
	}
	if sizes[0] >= sizes[len(sizes)-1] {
		t.Fatalf("size did not grow: %v", sizes)
	}
	if sizes[len(sizes)-1] != total {
		t.Fatalf("last=%d total=%d", sizes[len(sizes)-1], total)
	}
}

func mustStat(t *testing.T, p string) os.FileInfo {
	t.Helper()
	st, err := os.Lstat(p)
	if err != nil {
		t.Fatal(err)
	}
	return st
}

func TestCollectAppPartsMatch(t *testing.T) {
	home := t.TempDir()
	bid := "com.example.Demo"
	name := "Demo"
	paths := []string{
		filepath.Join(home, "Library", "Containers", bid),
		filepath.Join(home, "Library", "Application Support", bid),
		filepath.Join(home, "Library", "Caches", bid),
		filepath.Join(home, "Library", "Group Containers", "TEAM."+bid),
		filepath.Join(home, "Library", "Logs", name),
	}
	for _, p := range paths {
		if err := os.MkdirAll(p, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(p, "data"), []byte("hello-world-data"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	pref := filepath.Join(home, "Library", "Preferences", bid+".plist")
	if err := os.MkdirAll(filepath.Dir(pref), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(pref, []byte("plist"), 0o644); err != nil {
		t.Fatal(err)
	}

	sizes := map[string]uint64{}
	for _, p := range paths {
		sizes[p] = 1000
	}
	parts := collectAppParts(home, appMeta{Name: name, BundleID: bid, Path: "/Applications/Demo.app"},
		func(p string) uint64 { return sizes[p] },
		func(p string) uint64 {
			if p == pref {
				return 50
			}
			return 0
		},
	)
	var sum uint64
	labels := map[string]bool{}
	for _, p := range parts {
		sum += p.Size
		labels[p.Label] = true
	}
	if sum < 4050 {
		t.Fatalf("sum=%d parts=%+v", sum, parts)
	}
	if !labels["Containers"] || !labels["Group Containers"] || !labels["Preferences"] {
		t.Fatalf("missing labels: %v", labels)
	}
}

func TestDefaultStorageRootsFullSystemDarwin(t *testing.T) {
	roots := defaultStorageRoots()
	has := map[string]bool{}
	for _, r := range roots {
		has[r] = true
	}
	for _, want := range []string{"/Users", "/Applications", "/Library", "/private", "/System", "/usr"} {
		if !has[want] {
			t.Fatalf("missing root %q in %v", want, roots)
		}
	}
	for _, forbid := range []string{"/dev", "/Volumes", "/home", "/System/Volumes", "/System/Volumes/Data", "/System/Volumes/Preboot"} {
		if has[forbid] {
			t.Fatalf("forbidden root %q in %v", forbid, roots)
		}
	}
}

func TestShouldSkipStoragePathDarwin(t *testing.T) {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		t.Skip("no home dir")
	}
	for _, p := range []string{"/System/Volumes", "/System/Volumes/Data", "/Volumes", "/dev", "/.vol"} {
		skip, denied := storagePathFilter(true)(p)
		if !skip || denied {
			t.Fatalf("path %q with FDA: got skip=%v denied=%v, want skip=true denied=false", p, skip, denied)
		}
	}
	for _, rel := range []string{"Downloads", "Pictures", "Music", "Desktop", "Documents", "Library/Calendars"} {
		p := filepath.Join(home, rel)
		skip, denied := storagePathFilter(false)(p)
		if !skip || !denied {
			t.Fatalf("path %q without FDA: got skip=%v denied=%v, want skip=true denied=true", p, skip, denied)
		}
		skip2, denied2 := storagePathFilter(true)(p)
		if skip2 || denied2 {
			t.Fatalf("path %q with FDA: got skip=%v denied=%v, want skip=false denied=false", p, skip2, denied2)
		}
	}
	// /System/Volumes/VM 作为独立根不应被跳过
	if skip, denied := storagePathFilter(true)("/System/Volumes/VM"); skip || denied {
		t.Fatalf("/System/Volumes/VM should not be skipped: skip=%v denied=%v", skip, denied)
	}
}

func TestWalkDirWithSkipAndTopFiles(t *testing.T) {
	root := t.TempDir()
	mustWrite := func(rel string, n int) {
		p := filepath.Join(root, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, make([]byte, n), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mustWrite("small.bin", 4096)
	mustWrite("big.bin", 32768)
	mustWrite("skipped/secret.bin", 65536)
	mustWrite("virtual/dup.bin", 65536)

	dirs := map[string]*scanDir{}
	var denied []string
	st := mustStat(t, root)
	dev, _, _ := statKey(st)

	walkDirWithSkip(
		context.Background(), root, filepath.Base(root), dev,
		&sync.Mutex{}, map[inodeKey]struct{}{},
		func(d *scanDir) { dirs[d.path] = d },
		func(issue StorageIssue) { denied = append(denied, issue.Path) },
		func(string, uint64, int64) {},
		func(uint64, int64, int64) {},
		nil,
		func(p string) (bool, bool) {
			switch p {
			case filepath.Join(root, "skipped"):
				return true, true
			case filepath.Join(root, "virtual"):
				return true, false
			}
			return false, false
		},
	)

	if len(denied) != 1 || denied[0] != filepath.Join(root, "skipped") {
		t.Fatalf("denied=%v", denied)
	}
	rd := dirs[root]
	if rd == nil || len(rd.kids) != 0 {
		t.Fatalf("root dir=%+v want no kids", rd)
	}
	if len(rd.topFiles) != 2 || rd.topFiles[0].Name != "big.bin" || rd.topFiles[1].Name != "small.bin" {
		t.Fatalf("topFiles=%+v", rd.topFiles)
	}
}

func TestParseMacOSMajorVersionAndPrivacyURL(t *testing.T) {
	cases := []struct {
		raw  string
		want int
	}{
		{"27.3", 27},
		{"15.4.1", 15},
		{"13.0", 13},
		{"12.7.6", 12},
		{"  14.2\n", 14},
		{"", 0},
		{"invalid", 0},
	}
	for _, tc := range cases {
		if got := parseMacOSMajorVersion(tc.raw); got != tc.want {
			t.Fatalf("parseMacOSMajorVersion(%q) = %d, want %d", tc.raw, got, tc.want)
		}
	}
	if got := privacyAllFilesURL(12); got != "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles" {
		t.Fatalf("macOS 12 url = %q", got)
	}
	if got := privacyAllFilesURL(15); got != "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles" {
		t.Fatalf("macOS 15 url = %q", got)
	}
	if got := privacyAllFilesURL(27); got != "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles" {
		t.Fatalf("macOS 27 url = %q", got)
	}
}

func TestStorageIssueCategoriesAndCache(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	cases := []struct {
		err            error
		category, code string
	}{
		{syscall.EACCES, "permission", "EACCES"},
		{syscall.EPERM, "policy", "EPERM"},
		{syscall.ENOENT, "missing", "errno 2"},
		{syscall.EIO, "other", "errno 5"},
	}
	e := &storageEngine{}
	e.finishedAt = 123
	e.dirs = map[string]*scanDir{"/": {path: "/"}}
	for i := 0; i < 315; i++ {
		c := cases[i%len(cases)]
		path := filepath.Join("/test", strconv.Itoa(i))
		issue := storageIssue(path, "读取条目属性", &os.PathError{Op: "lstat", Path: path, Err: c.err})
		if issue.Category != c.category || issue.Code != c.code || issue.Reason != c.err.Error() {
			t.Fatalf("分类或系统错误不匹配: %+v", issue)
		}
		e.accessIssues = append(e.accessIssues, issue)
	}
	e.deniedDirs = len(e.accessIssues)
	if err := e.saveCacheLocked(); err != nil {
		t.Fatal(err)
	}
	var restored storageEngine
	if err := restored.loadCache(); err != nil {
		t.Fatal(err)
	}
	if restored.deniedDirs != 315 || !slices.Equal(restored.accessIssues, e.accessIssues) {
		t.Fatal("重新加载后失败路径或原因有缺失")
	}
}
