package app

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"hash"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"

	"github.com/pkg/sftp"
)

// 上传和下载共用同一套目标校验。远端始终用 POSIX 路径，本机保留平台路径语义。
type transferTarget struct {
	dir       string
	join      func(...string) string
	lstat     func(string) (os.FileInfo, error)
	readDir   func(context.Context, string) ([]os.FileInfo, error)
	check     func(string) error
	mkdir     func(string) error
	rename    func(string, string) error
	remove    func(string) error
	removeDir func(string) error
}

func localTarget(dir string) transferTarget {
	return transferTarget{
		dir: dir, join: filepath.Join, lstat: os.Lstat, check: rejectLocalDelete,
		mkdir:  func(p string) error { return os.Mkdir(p, 0700) },
		rename: renameExclusive, remove: os.Remove, removeDir: os.Remove,
		readDir: func(ctx context.Context, p string) ([]os.FileInfo, error) {
			entries, err := os.ReadDir(p)
			if err != nil {
				return nil, err
			}
			infos := make([]os.FileInfo, 0, len(entries))
			for _, entry := range entries {
				if err := ctx.Err(); err != nil {
					return nil, err
				}
				info, err := entry.Info()
				if err != nil {
					return nil, err
				}
				infos = append(infos, info)
			}
			return infos, nil
		},
	}
}

func remoteTarget(sc *sftp.Client, dir string) transferTarget {
	return transferTarget{
		dir: dir, join: path.Join, lstat: sc.Lstat, readDir: sc.ReadDirContext,
		check: rejectRemoteDelete, remove: sc.Remove, removeDir: sc.RemoveDirectory,
		mkdir: func(p string) error {
			if err := sc.Mkdir(p); err != nil {
				return err
			}
			if err := sc.Chmod(p, 0700); err != nil {
				return errors.Join(err, sc.RemoveDirectory(p))
			}
			return nil
		},
		// 使用标准 SFTP rename。PosixRename 会替换并发创建的同名项。
		rename: func(from, to string) error {
			if _, err := sc.Lstat(to); !os.IsNotExist(err) {
				if err != nil {
					return err
				}
				return os.ErrExist
			}
			return sc.Rename(from, to)
		},
	}
}

func (t transferTarget) stat(name string) (os.FileInfo, error) {
	return t.lstat(t.join(t.dir, name))
}

type transferEntry struct {
	name     string
	revision string
	children []transferEntry
}

// 检查原目录不会把子项复制到另一端。远程的反斜杠等合法字符不受本机系统限制。
func isEntryName(name string) bool {
	return name != "" && name != "." && name != ".." && !strings.ContainsAny(name, "/\x00")
}

// 第一次检查只保留摘要，不把大量子项传给前端。落盘前再次核对，并记下允许清理的确切路径。
func (t transferTarget) snapshot(ctx context.Context, p string, info os.FileInfo, isCollecting bool) (string, transferEntry, error) {
	digest := sha256.New()
	fmt.Fprintf(digest, "%q\n", p)
	root, err := t.inspect(ctx, p, info, digest, isCollecting)
	if err != nil {
		return "", transferEntry{}, err
	}
	return fmt.Sprintf("%x", digest.Sum(nil)), root, nil
}

func (t transferTarget) inspect(ctx context.Context, p string, info os.FileInfo, digest hash.Hash, isCollecting bool) (transferEntry, error) {
	entry := transferEntry{name: info.Name(), revision: fileRevision(info)}
	if err := ctx.Err(); err != nil {
		return entry, err
	}
	fmt.Fprintf(digest, "%q %s\n", entry.name, entry.revision)
	if !info.IsDir() {
		return entry, nil
	}
	children, err := t.readDir(ctx, p)
	if err != nil {
		return entry, err
	}
	sort.Slice(children, func(i, j int) bool { return children[i].Name() < children[j].Name() })
	for _, child := range children {
		name := child.Name()
		if !isEntryName(name) {
			return entry, fmt.Errorf("无效的目录项 %q", name)
		}
		item, err := t.inspect(ctx, t.join(p, name), child, digest, isCollecting)
		if err != nil {
			return entry, err
		}
		if isCollecting {
			entry.children = append(entry.children, item)
		}
	}
	fmt.Fprintln(digest, "/")
	return entry, nil
}

// 不对原目录使用 RemoveAll。只清理清单中的未变化项，迟到的文件会让删除空目录失败并保留在原件中。
func (t transferTarget) removeReviewed(p string, entry transferEntry) error {
	info, err := t.lstat(p)
	if err != nil {
		return err
	}
	if fileRevision(info) != entry.revision {
		return fmt.Errorf("%s 已变化", p)
	}
	if !info.IsDir() {
		return t.remove(p)
	}
	for _, child := range entry.children {
		if err := t.removeReviewed(t.join(p, child.name), child); err != nil {
			return err
		}
	}
	return t.removeDir(p)
}

// 新建和保留副本仍是一次独占写入。只有用户明确选择覆盖时才在同一文件系统暂存。
func (t transferTarget) write(name, revision string, copyTo func(string) error) (result error) {
	if !isTransferName(name) {
		return fmt.Errorf("无效文件名: %s", name)
	}
	dest := t.join(t.dir, name)
	if revision == "" {
		return copyTo(dest)
	}
	if err := t.check(dest); err != nil {
		return err
	}
	stage := t.join(t.dir, ".andrew-transfer-"+rand.Text())
	if err := t.mkdir(stage); err != nil {
		return fmt.Errorf("创建传输临时目录失败: %w", err)
	}
	incoming := t.join(stage, "new")
	previous := t.join(stage, "original")
	isPublished := false
	defer func() {
		// 失败时仅清理本次传输的新内容，绝不递归删除存有原件的临时目录。
		if !isPublished {
			if err := t.removeTree(incoming); err != nil && !os.IsNotExist(err) {
				result = errors.Join(result, fmt.Errorf("请检查临时文件 %s: %w", incoming, err))
				return
			}
		}
		if err := t.removeDir(stage); err != nil {
			result = errors.Join(result, fmt.Errorf("请检查临时目录 %s: %w", stage, err))
		}
	}()
	if err := copyTo(incoming); err != nil {
		return err
	}
	info, err := t.lstat(dest)
	if err != nil {
		return fmt.Errorf("无法核对原文件 %s: %w", dest, err)
	}
	current, approved, err := t.snapshot(context.Background(), dest, info, true)
	if err != nil {
		return fmt.Errorf("无法核对 %s: %w", dest, err)
	}
	if current != revision {
		return fmt.Errorf("目标目录已变化，已停止覆盖。请重新检查后再试。")
	}
	if err := t.rename(dest, previous); err != nil {
		return fmt.Errorf("暂存原件失败，请核对 %s 和 %s: %w", dest, previous, err)
	}
	restore := func(cause error) error {
		if err := t.rename(previous, dest); err != nil {
			return fmt.Errorf("替换失败，原件保留在 %s: %w", previous, errors.Join(cause, err))
		}
		return fmt.Errorf("替换失败，已恢复原件: %w", cause)
	}
	// 从核对到改名之间目标也可能被替换。旧路径若被抢占，恢复操作同样不能覆盖它。
	moved, err := t.lstat(previous)
	if err != nil {
		return restore(err)
	}
	if fileRevision(moved) != approved.revision {
		return restore(fmt.Errorf("目标已变化"))
	}
	if err := t.rename(incoming, dest); err != nil {
		return restore(err)
	}
	isPublished = true
	if err := t.removeReviewed(previous, approved); err != nil {
		return fmt.Errorf("传输已完成，原件未清理完，请核对 %s: %w", previous, err)
	}
	return nil
}

// 仅用于用户主动删除的目录或传输失败留下的新内容。遇到链接只删链接。
func (t transferTarget) removeTree(p string) error {
	info, err := t.lstat(p)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return t.remove(p)
	}
	children, err := t.readDir(context.Background(), p)
	if err != nil {
		return err
	}
	for _, child := range children {
		if name := child.Name(); !isEntryName(name) {
			return fmt.Errorf("无效的目录项 %q", name)
		}
		if err := t.removeTree(t.join(p, child.Name())); err != nil {
			return err
		}
	}
	return t.removeDir(p)
}
