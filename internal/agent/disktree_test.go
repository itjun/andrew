package agent

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"testing"

	"andrew/internal/monitor"
)

func TestScanDiskTreeBasic(t *testing.T) {
	root := t.TempDir()
	mustWrite := func(rel string, n int) {
		p := filepath.Join(root, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		b := make([]byte, n)
		if err := os.WriteFile(p, b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mustWrite("a/big.bin", 8192)
	mustWrite("a/nested/x.bin", 4096)
	mustWrite("b/small.bin", 100)

	result, err := scanDiskTree(context.Background(), root, 4, 20)
	if err != nil {
		t.Fatal(err)
	}
	if result.Root.Size == 0 {
		t.Fatalf("root size=0: %+v", result.Root)
	}
	if len(result.Root.Children) == 0 {
		t.Fatal("no children")
	}
	var foundA bool
	for _, c := range result.Root.Children {
		if c.Name == "a" && c.IsDir && c.Size > 0 {
			foundA = true
			if len(c.Children) == 0 {
				t.Fatal("dir a has no children")
			}
		}
	}
	if !foundA {
		t.Fatalf("missing dir a: %+v", result.Root.Children)
	}
}

func TestLiveDiskTreeReportsFirstFileBeforeWalkingNextDirectory(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"a", "b"} {
		if err := os.Mkdir(filepath.Join(root, name), 0755); err != nil {
			t.Fatal(err)
		}
	}
	write := func(rel string) {
		if err := os.WriteFile(filepath.Join(root, rel), make([]byte, 8192), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("a/first")
	var first monitor.DiskTreeProgress
	result, err := scanDiskTreeLive(context.Background(), root, 6, 48, func(p monitor.DiskTreeProgress) error {
		if first.Files == 0 {
			first = p
			// 第二个文件只能在收到第一帧之后才出现。
			write("b/second")
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if first.Files != 1 || first.CurrentPath != filepath.Join(root, "a/first") || len(first.Root.Children) != 1 || first.Root.Children[0].Children[0].Size != first.Root.Size {
		t.Fatalf("first=%+v", first)
	}
	if *result.ScannedFiles != 2 || result.Root.Size != first.Root.Size*2 {
		t.Fatalf("result=%+v", result)
	}
	plain, err := scanDiskTree(context.Background(), root, 6, 48)
	if err != nil || !reflect.DeepEqual(plain.Root, result.Root) {
		t.Fatalf("plain=%+v, err=%v", plain, err)
	}
}

func TestDiskTreeProgressIsBoundedAndDoesNotChangeTotals(t *testing.T) {
	root := monitor.DiskTreeNode{Path: "/", IsDir: true}
	for i := 1; i <= 200; i++ {
		child := monitor.DiskTreeNode{Size: uint64(i), Name: strconv.Itoa(i), IsDir: true}
		child.Children = []monitor.DiskTreeNode{{Name: "file", Size: child.Size}}
		root.Children = append(root.Children, child)
		root.Size += child.Size
	}
	root.Size += 10 // 正在累加的小文件
	preview := diskTreePreview(root, 48, 4, 60)
	var check func(monitor.DiskTreeNode) int
	check = func(n monitor.DiskTreeNode) int {
		var total uint64
		count := 0
		for _, c := range n.Children {
			total += c.Size
			count += 1 + check(c)
		}
		if len(n.Children) > 0 && total != n.Size {
			t.Fatalf("inconsistent size %d vs %d", n.Size, total)
		}
		return count
	}
	if check(preview) > 60 || preview.Size != root.Size || root.Children[0].Size != 1 {
		t.Fatal("preview overflow or mutated live tree")
	}
}

func TestLiveDiskTreeStopsOnWriteFailure(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"a", "b"} {
		if err := os.WriteFile(filepath.Join(root, name), []byte("file"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	result, err := scanDiskTreeLive(context.Background(), root, 6, 48, func(monitor.DiskTreeProgress) error { return io.ErrClosedPipe })
	if err != io.ErrClosedPipe || *result.ScannedFiles != 1 {
		t.Fatalf("err=%v, result=%+v", err, result)
	}
}
