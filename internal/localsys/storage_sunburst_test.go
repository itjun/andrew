//go:build darwin || linux || windows

package localsys

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestStorageSunburstFromDirs(t *testing.T) {
	root := t.TempDir()
	a := filepath.Join(root, "a")
	b := filepath.Join(root, "a", "b")
	if err := os.MkdirAll(b, 0o755); err != nil {
		t.Fatal(err)
	}

	eng := &storageEngine{storageResult: storageResult{
		state: "done",
		dirs: map[string]*scanDir{
			root: {path: root, name: filepath.Base(root), size: 300, kids: []string{"a"}},
			a:    {path: a, name: "a", size: 300, kids: []string{"b"}},
			b:    {path: b, name: "b", size: 100, kids: nil},
		},
		roots:          []string{root},
		containerAvail: 50,
	}}
	// 跳过 ensureStorageLoaded 读本机缓存，避免污染夹具
	eng.loadOnce.Do(func() {})
	prev := storage
	storage = eng
	t.Cleanup(func() { storage = prev })

	node, err := StorageSunburst("", 3)
	if err != nil {
		t.Fatal(err)
	}
	if node.Name != "本机" {
		t.Fatalf("name=%q", node.Name)
	}
	if node.FreeBytes != 50 {
		t.Fatalf("free=%d", node.FreeBytes)
	}
	if len(node.Children) == 0 {
		t.Fatal("no children")
	}
	child := node.Children[0]
	if child.Path != root {
		t.Fatalf("child path=%q want %q", child.Path, root)
	}
	if len(child.Children) == 0 {
		t.Fatal("expected nested children")
	}
	if node.Size != 300 {
		t.Fatalf("size=%d want walked total when container used is unknown", node.Size)
	}
}

func TestStorageSunburstHiddenRaisesRootToContainerUsed(t *testing.T) {
	root := t.TempDir()
	eng := &storageEngine{storageResult: storageResult{
		state: "done",
		dirs: map[string]*scanDir{
			root: {path: root, name: filepath.Base(root), size: 300},
		},
		roots:          []string{root},
		containerUsed:  500,
		containerAvail: 50,
	}}
	eng.loadOnce.Do(func() {})
	prev := storage
	storage = eng
	t.Cleanup(func() { storage = prev })

	node, err := StorageSunburst("", 2)
	if err != nil {
		t.Fatal(err)
	}
	if node.Size != 500 {
		t.Fatalf("size=%d want container used", node.Size)
	}
	var hidden *StorageNode
	for i := range node.Children {
		if node.Children[i].Name == "隐藏空间" {
			hidden = &node.Children[i]
		}
	}
	if hidden == nil || hidden.Size != 200 || !hidden.IsAggregate {
		t.Fatalf("hidden=%+v", hidden)
	}
}

func TestStopRestoresLastStorageResult(t *testing.T) {
	root := t.TempDir()
	previous := storageResult{state: "done", finishedAt: 10, roots: []string{root}, dirs: map[string]*scanDir{root: {path: root, size: 1024}}, scannedBytes: 1024}
	ctx, cancel := context.WithCancel(context.Background())
	eng := &storageEngine{storageResult: storageResult{state: "running", dirs: map[string]*scanDir{}, large: &fileMinHeap{}}, cancel: cancel, stopped: make(chan struct{})}
	eng.loadOnce.Do(func() {})
	old := storage
	storage = eng
	t.Cleanup(func() { storage = old; cancel() })
	go func() {
		<-ctx.Done()
		eng.runScan(ctx, []string{root}, previous, true)
	}()
	status, err := StorageScanStop()
	if err != nil || status.State != "done" || status.ScannedBytes != 1024 || status.FinishedAt != 10 {
		t.Fatalf("stop: %+v, %v", status, err)
	}
	if eng.cancel != nil || eng.dirs[root].size != 1024 {
		t.Fatal("previous tree was not restored")
	}
}

func TestSunburstLiveSnapshotDoesNotReadAhead(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "later"), []byte("pending"), 0600); err != nil {
		t.Fatal(err)
	}
	child := filepath.Join(root, "scanned")
	e := &storageEngine{storageResult: storageResult{state: "running", dirs: map[string]*scanDir{
		root: {path: root, kids: []string{"scanned"}}, child: {path: child, size: 123},
	}}}
	got := e.listSunburstChildrenLocked(root)
	if len(got) != 1 || got[0].Size != 123 {
		t.Fatalf("unexpected children: %+v", got)
	}
}

func TestSunburstDoneDoesNotTouchDisk(t *testing.T) {
	root := t.TempDir()
	// 磁盘上有一个未进扫描快照的文件；done 态构树绝不应 ReadDir 触碰磁盘（防 macOS TCC 弹窗）。
	if err := os.WriteFile(filepath.Join(root, "untouched-on-disk"), []byte("secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	e := &storageEngine{storageResult: storageResult{
		state: "done",
		dirs: map[string]*scanDir{
			root: {
				path:     root,
				name:     filepath.Base(root),
				size:     500,
				topFiles: []scanFile{{Name: "cached.bin", Size: 400}},
			},
		},
	}}
	got := e.listSunburstChildrenLocked(root)
	if len(got) != 1 || got[0].Name != "cached.bin" || got[0].Size != 400 || got[0].IsDir {
		t.Fatalf("unexpected children: %+v", got)
	}
}
