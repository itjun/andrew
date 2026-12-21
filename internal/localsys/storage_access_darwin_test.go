//go:build darwin

package localsys

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

func TestProtectedDirectoryAccess(t *testing.T) {
	for _, tc := range []struct {
		name      string
		results   []error
		isGranted bool
		isUnknown bool
	}{
		{"多个独立目录可用", []error{nil, nil, nil}, true, false},
		{"未使用的应用没有目录", []error{os.ErrNotExist, nil, nil}, true, false},
		{"单独开放一个文件夹", []error{nil, syscall.EPERM, syscall.EPERM}, false, false},
		{"部分受限", []error{nil, nil, &os.PathError{Op: "open", Err: syscall.EPERM}}, false, false},
		{"未开放", []error{syscall.EPERM, syscall.EPERM, syscall.EPERM}, false, false},
		{"没有足够的目录", []error{os.ErrNotExist, nil, os.ErrNotExist}, false, true},
		{"无法判断", []error{syscall.EIO, os.ErrNotExist, syscall.EACCES}, false, true},
		{"普通文件权限不能代表系统隐私开关", []error{syscall.EACCES, nil, nil}, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			i := 0
			isGranted, isUnknown := checkProtectedDirectories("/Users/demo", func(path string) error {
				if filepath.Dir(path) != "/Users/demo/Library" {
					t.Fatalf("unexpected probe %s", path)
				}
				result := tc.results[i]
				i++
				return result
			})
			if isGranted != tc.isGranted || isUnknown != tc.isUnknown {
				t.Fatalf("granted=%v, unknown=%v", isGranted, isUnknown)
			}
		})
	}
}

func TestStorageAccessDoesNotUseInstallationOrDiskSnapshot(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	access := StorageAccessSnapshot()
	if !access.FullDiskAccessSupported || access.FullDiskAccess || !access.FullDiskAccessUnknown {
		t.Fatalf("empty home: %+v", access)
	}
	if access.AppBundlePath != "" {
		t.Fatalf("a bare test executable must not target another application: %s", access.AppBundlePath)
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
