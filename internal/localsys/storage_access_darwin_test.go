//go:build darwin

package localsys

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"testing"
)

func TestProtectedDirectoryAccess(t *testing.T) {
	for _, tc := range []struct {
		name    string
		results []error
		level   string
	}{
		{"多个独立目录可用", []error{nil, nil, nil, nil}, "ready"},
		{"未使用的应用没有目录", []error{nil, os.ErrNotExist, nil, os.ErrNotExist}, "ready"},
		{"单独开放一个文件夹", []error{nil, syscall.EPERM, syscall.EPERM, syscall.EPERM}, "partial"},
		{"部分受限", []error{nil, nil, nil, &os.PathError{Op: "open", Err: syscall.EPERM}}, "partial"},
		{"未开放", []error{syscall.EPERM, syscall.EPERM, syscall.EPERM, syscall.EPERM}, "restricted"},
		{"没有足够的目录", []error{os.ErrNotExist, nil, os.ErrNotExist, os.ErrNotExist}, "unknown"},
		{"IO 失败", []error{syscall.EIO, nil, nil, os.ErrNotExist}, "unknown"},
		{"普通文件权限不足", []error{syscall.EACCES, nil, nil, nil}, "partial"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			i := 0
			access := checkProtectedDirectories("/Users/demo", func(path string) error {
				if path != "/Users/demo/.Trash" && filepath.Dir(path) != "/Users/demo/Library" {
					t.Fatalf("unexpected probe %s", path)
				}
				result := tc.results[i]
				i++
				return result
			})
			if access.AccessLevel != tc.level {
				t.Fatalf("unexpected access: %+v", access)
			}
		})
	}
}

func TestStorageAccessDoesNotUseInstallationOrDiskSnapshot(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	access := StorageAccessSnapshot()
	if !access.FullDiskAccessSupported || access.AccessLevel != "unknown" {
		t.Fatalf("empty home: %+v", access)
	}
	if _, err := os.Stat(filepath.Join(home, "Library")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("permission check touched the scan cache: %v", err)
	}
}

func TestAccessProbeOnlyListsRealDirectories(t *testing.T) {
	root := t.TempDir()
	if err := canListStorageDirectory(root); err != nil {
		t.Fatalf("empty directory: %v", err)
	}
	file := filepath.Join(root, "file")
	if err := os.WriteFile(file, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "link")
	if err := os.Symlink(root, link); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{file, link, filepath.Join(root, "missing")} {
		if err := canListStorageDirectory(path); err == nil {
			t.Fatalf("expected unavailable directory: %s", path)
		}
	}
	if err := canListStorageDirectory(root); err != nil {
		t.Fatalf("non-empty directory: %v", err)
	}
}

func TestRestrictedScanDoesNotReadProtectedChildren(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	for _, rel := range []string{"Documents/private", "downloads/subdir", "Library/Calendars/2026"} {
		if isSkipped, isDenied := storagePathFilter(false)(filepath.Join(home, rel)); !isSkipped || !isDenied {
			t.Fatalf("should not read %s in limited mode", rel)
		}
	}
	for _, rel := range []string{"Downloads-old", "Documents2", "Library/CalendarsBackup"} {
		if isSkipped, _ := storagePathFilter(false)(filepath.Join(home, rel)); isSkipped {
			t.Fatalf("directory with a similar name was skipped: %s", rel)
		}
	}
}

func TestStorageTreeRespectsScanScopeAndCurrentAccess(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	private := filepath.Join(home, "Documents", "work")
	if err := os.MkdirAll(private, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(private, "report"), []byte("test"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"Mail", "Messages", "Safari"} {
		if err := os.MkdirAll(filepath.Join(home, "Library", name), 0o700); err != nil {
			t.Fatal(err)
		}
	}

	previous := storage
	storage = &storageEngine{storageResult: storageResult{state: "done", isLimitedScan: true}}
	storage.loadOnce.Do(func() {})
	t.Cleanup(func() { storage = previous })

	check := func(path, name string, isExpected bool) {
		t.Helper()
		node, err := StorageTree(path)
		if err != nil {
			t.Fatal(err)
		}
		isFound := false
		for _, child := range node.Children {
			if child.Name == name {
				isFound = true
			}
		}
		if isFound != isExpected {
			t.Fatalf("child %q visible=%v, want %v", name, isFound, isExpected)
		}
	}
	// 已获得权限也不能扩大上一次受限扫描的范围。
	check(home, "Documents", false)
	check(private, "report", false)
	storage.isLimitedScan = false
	check(home, "Documents", true)
	check(private, "report", true)
	// 后续无法确认权限时，已有的完整扫描也不能触发新的目录读取。
	if err := os.RemoveAll(filepath.Join(home, "Library")); err != nil {
		t.Fatal(err)
	}
	check(private, "report", false)
}

func TestDiskAccessChecksAllSamplesAfterDenial(t *testing.T) {
	var checked []string
	checkProtectedDirectories("/Users/demo", func(path string) error {
		checked = append(checked, path)
		return syscall.EPERM
	})
	if len(checked) < 3 {
		t.Fatalf("first denial ended verification, checked %d directories", len(checked))
	}
}

func TestScanWithoutPermissionSkipsProtectedFolders(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	filter := storagePathFilter(false)
	for _, name := range []string{"Public", "Documents", "Desktop", "Pictures", "Downloads"} {
		if err := os.Mkdir(filepath.Join(home, name), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(home, name, "example"), []byte("test"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	dev, _, _ := statKey(mustStat(t, home))
	var files []string
	walkDirWithSkip(context.Background(), home, "home", dev, &sync.Mutex{}, map[inodeKey]struct{}{},
		func(*scanDir) {}, func(StorageIssue) {},
		func(path string, _ uint64, _ int64) { files = append(files, path) },
		func(uint64, int64, int64) {}, nil, filter)
	if len(files) != 1 || files[0] != filepath.Join(home, "Public", "example") {
		t.Fatalf("unexpected files: %v", files)
	}
}

func TestPrivacySettingsFallback(t *testing.T) {
	for _, failures := range []int{0, 1, 2} {
		var calls []string
		err := openPrivacySettings(27, func(url string) error {
			calls = append(calls, url)
			if len(calls) <= failures {
				return os.ErrPermission
			}
			return nil
		})
		if (err != nil) != (failures == 2) || len(calls) != min(2, failures+1) || calls[0] != privacyAllFilesURL(27) {
			t.Fatalf("failures=%d calls=%v err=%v", failures, calls, err)
		}
		if len(calls) == 2 && calls[1] != "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension" {
			t.Fatalf("wrong fallback: %v", calls)
		}
	}
}
