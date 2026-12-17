package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"

	"andrew/internal/monitor"
)

const (
	diskTreeDefaultDepth    = 6
	diskTreeDefaultChildren = 48
	diskTreeMaxNodes        = 8_000
	diskTreeKeepFiles       = 12
	diskTreeTimeout         = 120 * time.Second
)

func (s *Server) handleDiskTree(w http.ResponseWriter, r *http.Request) {
	if !s.isScanning.CompareAndSwap(false, true) {
		writeErr(w, http.StatusConflict, "已有磁盘扫描正在运行，请稍后重试")
		return
	}
	defer s.isScanning.Store(false)

	root := r.URL.Query().Get("root")
	if root == "" {
		root = "/"
	}
	maxDepth := queryInt(r.URL.Query(), "maxDepth", diskTreeDefaultDepth)
	maxChildren := queryInt(r.URL.Query(), "maxChildren", diskTreeDefaultChildren)
	ctx, cancel := context.WithTimeout(r.Context(), diskTreeTimeout)
	defer cancel()
	if r.URL.Query().Get("stream") == "1" {
		w.Header().Set("Content-Type", "application/x-ndjson")
		encoder := json.NewEncoder(w)
		controller := http.NewResponseController(w)
		// 避免客户端停止读取时一直占用扫描互斥位。
		deadline, _ := ctx.Deadline()
		_ = controller.SetWriteDeadline(deadline.Add(5 * time.Second))
		defer controller.SetWriteDeadline(time.Time{})
		hasStarted := false
		result, err := scanDiskTreeLive(ctx, root, maxDepth, maxChildren, func(update monitor.DiskTreeProgress) error {
			hasStarted = true
			if err := encoder.Encode(monitor.DiskTreeFrame{Progress: &update}); err != nil {
				return err
			}
			return controller.Flush()
		})
		if err != nil {
			if !hasStarted {
				writeErr(w, http.StatusBadRequest, err.Error())
			}
			return
		}
		_ = encoder.Encode(monitor.DiskTreeFrame{Result: &result})
		return
	}
	result, err := scanDiskTree(ctx, root, maxDepth, maxChildren)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func scanDiskTree(ctx context.Context, root string, maxDepth, maxChildren int) (monitor.DiskTreeResult, error) {
	return scanDiskTreeLive(ctx, root, maxDepth, maxChildren, nil)
}

func scanDiskTreeLive(ctx context.Context, root string, maxDepth, maxChildren int, emit func(monitor.DiskTreeProgress) error) (monitor.DiskTreeResult, error) {
	start := time.Now()
	result := monitor.DiskTreeResult{}
	if !filepath.IsAbs(root) {
		return result, fmt.Errorf("扫描路径必须是绝对路径")
	}
	root = filepath.Clean(root)
	info, err := os.Lstat(root)
	if err != nil {
		return result, fmt.Errorf("无法读取扫描目录: %w", err)
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return result, fmt.Errorf("扫描路径必须是目录，不能是符号链接")
	}
	if maxDepth <= 0 {
		maxDepth = diskTreeDefaultDepth
	}
	if maxDepth > 10 {
		maxDepth = 10
	}
	if maxChildren <= 0 {
		maxChildren = diskTreeDefaultChildren
	}
	if maxChildren > 100 {
		maxChildren = 100
	}

	dev := info.Sys().(*syscall.Stat_t).Dev
	nodes := 0
	markIncomplete := func(msg string) {
		result.Incomplete = true
		if result.Message == "" {
			result.Message = msg
		}
	}

	// 递归期间父目录不会追加兄弟节点，当前路径上的指针在返回前始终有效。
	var stack []*monitor.DiskTreeNode
	var next time.Time
	var sendErr error
	files := 0
	result.ScannedFiles = &files
	var walk func(node *monitor.DiskTreeNode, depth int)
	walk = func(node *monitor.DiskTreeNode, depth int) {
		path := node.Path
		stack = append(stack, node)
		defer func() { stack = stack[:len(stack)-1] }()
		if ctx.Err() != nil {
			markIncomplete("扫描已取消或超时")
			return
		}
		if nodes >= diskTreeMaxNodes {
			markIncomplete("节点数达到上限，结果可能不完整")
			return
		}
		nodes++

		switch path {
		case "/proc", "/sys", "/dev", "/run", "/snap":
			return
		}

		entries, err := os.ReadDir(path)
		if err != nil {
			if isDiskTreePermErr(err) {
				markIncomplete("部分目录无权限，已跳过")
			}
			return
		}

		var smallFiles uint64
		var smallCount int
		fileKept := 0

		for _, ent := range entries {
			if ctx.Err() != nil {
				markIncomplete("扫描已取消或超时")
				break
			}
			n := ent.Name()
			if n == "." || n == ".." {
				continue
			}
			full := filepath.Join(path, n)
			fi, err := ent.Info()
			if err != nil {
				continue
			}
			if fi.Mode()&os.ModeSymlink != 0 {
				continue
			}
			st, ok := fi.Sys().(*syscall.Stat_t)
			if ok && st.Dev != dev {
				continue
			}
			if ent.IsDir() {
				node.Children = append(node.Children, monitor.DiskTreeNode{Name: n, Path: full, IsDir: true})
				if depth >= maxDepth {
					// 到达深度上限：不再下钻，目录大小记 0（incomplete）
					markIncomplete("已达扫描深度上限")
					continue
				}
				walk(&node.Children[len(node.Children)-1], depth+1)
				if sendErr != nil {
					return
				}
				continue
			}
			sz := diskTreeSize(fi)
			if sz == 0 {
				continue
			}
			files++
			for _, parent := range stack {
				parent.Size += sz
			}
			if fileKept >= diskTreeKeepFiles && sz < 256*1024 {
				smallFiles += sz
				smallCount++
			} else {
				fileKept++
				node.Children = append(node.Children, monitor.DiskTreeNode{
					Name:  n,
					Path:  full,
					Size:  sz,
					IsDir: false,
				})
			}
			if emit != nil && !time.Now().Before(next) {
				progress := monitor.DiskTreeProgress{
					Root:        diskTreePreview(*stack[0], maxChildren, 4, 480),
					Files:       files,
					CurrentPath: full,
				}
				if sendErr = emit(progress); sendErr != nil {
					return
				}
				// 短扫描也要能看到中间过程，长扫描限制带宽。
				interval := 100 * time.Millisecond
				if time.Since(start) < 500*time.Millisecond {
					interval = 40 * time.Millisecond
				}
				next = time.Now().Add(interval)
			}
		}

		if smallCount > 0 {
			node.Children = append(node.Children, monitor.DiskTreeNode{
				Name:        fmt.Sprintf("%d 个小文件", smallCount),
				Size:        smallFiles,
				IsDir:       true,
				IsAggregate: true,
			})
		}

		children := node.Children
		sortDiskChildren(children)

		if len(children) > maxChildren {
			rest := children[maxChildren:]
			node.Children = children[:maxChildren]
			var restSize uint64
			for _, r := range rest {
				restSize += r.Size
			}
			node.Children = append(node.Children, monitor.DiskTreeNode{
				Name:        fmt.Sprintf("其余 %d 项", len(rest)),
				Size:        restSize,
				IsDir:       true,
				IsAggregate: true,
			})
		}
	}
	result.Root = monitor.DiskTreeNode{Name: filepath.Base(root), Path: root, IsDir: true}
	walk(&result.Root, 1)
	if sendErr != nil {
		return result, sendErr
	}
	result.ElapsedMs = time.Since(start).Milliseconds()
	return result, nil
}

func diskTreeSize(info os.FileInfo) uint64 {
	st, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return uint64(info.Size())
	}
	if st.Blocks > 0 {
		return uint64(st.Blocks) * 512
	}
	if info.Size() > 0 {
		return uint64(info.Size())
	}
	return 0
}

func isDiskTreePermErr(err error) bool {
	if err == nil {
		return false
	}
	if os.IsPermission(err) {
		return true
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "permission") || strings.Contains(msg, "denied")
}

// 预览按占比分配节点预算，避免把深层文件列表反复传过 SSH。
// 还没归并的小文件也计入父目录，保证每一帧的大小都能对上。
func diskTreePreview(node monitor.DiskTreeNode, limit, depth, budget int) monitor.DiskTreeNode {
	children := node.Children
	node.Children = nil
	if depth == 0 || budget < 2 || node.Size == 0 || len(children) == 0 {
		return node
	}
	// 目录很宽时先略去占比过小的子项，避免为每一帧复制整个列表。
	minSize := uint64(1)
	if len(children) > limit || len(children) >= budget {
		minSize = max(1, node.Size/uint64(budget))
	}
	for _, child := range children {
		if child.Size >= minSize {
			node.Children = append(node.Children, child)
		}
	}
	kids := node.Children
	sortDiskChildren(kids)
	kids = kids[:min(len(kids), limit, budget-1)]
	remaining := node.Size
	for i, child := range kids {
		share := int(float64(budget-len(kids)-1) * (float64(child.Size) / float64(node.Size)))
		kids[i] = diskTreePreview(child, limit, depth-1, share)
		remaining -= child.Size
	}
	if remaining > 0 {
		kids = append(kids, monitor.DiskTreeNode{Name: "其他", Size: remaining, IsDir: true, IsAggregate: true})
	}
	node.Children = kids
	return node
}

func sortDiskChildren(kids []monitor.DiskTreeNode) {
	sort.Slice(kids, func(i, j int) bool {
		if kids[i].Size != kids[j].Size {
			return kids[i].Size > kids[j].Size
		}
		return kids[i].Name < kids[j].Name
	})
}
