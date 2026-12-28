package app

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"time"

	"andrew/internal/filetext"

	"github.com/pkg/sftp"
)

// ============ 远程文本预览 / 规范化 / 本地编码检测 ============

const maxTextPreviewBytes = filetext.MaxPreviewBytes

// ReadFilePreview 读取远程文本、编码和换行格式，供预览抽屉使用。
func (s *Files) ReadFilePreview(host, file, connectionID string) (filetext.Preview, error) {
	sc, err := s.openTarget(host, connectionID)
	if err != nil {
		return filetext.Preview{}, err
	}
	defer sc.Close()
	raw, name, err := readRemoteFileBytes(sc, file, maxTextPreviewBytes+1)
	if err != nil {
		return filetext.Preview{}, err
	}
	return filetext.BuildPreview(file, name, raw)
}

// NormalizeFileToLinux 将远程文本文件规范为 UTF-8（无 BOM）+ LF
// 写前自动备份为 <file>.bak.YYYYMMDD-HHMMSS
// 成功后返回新的预览结果（needsNormalize=false）
func (s *Files) NormalizeFileToLinux(host, file, connectionID, revision string) (filetext.Preview, error) {
	if !path.IsAbs(file) {
		return filetext.Preview{}, fmt.Errorf("无效路径: %s", file)
	}
	opt, err := (*App)(s).checkedConnection(host, connectionID)
	if err != nil {
		return filetext.Preview{}, err
	}
	sc, err := openSFTP(s.sshMgr, host, opt)
	if err != nil {
		return filetext.Preview{}, err
	}
	defer sc.Close()
	return normalizeTextFile(file, path.Base(file), revision, false, func(name string, flags int) (textFile, error) {
		if err := opt.CheckCurrent(); err != nil {
			return nil, err
		}
		return sc.OpenFile(name, flags)
	}, opt.CheckCurrent)
}

func readRemoteFileBytes(sc *sftp.Client, file string, maxSize int) ([]byte, string, error) {
	if !path.IsAbs(file) {
		return nil, "", fmt.Errorf("无效路径: %s", file)
	}
	st, err := sc.Stat(file)
	if err != nil {
		return nil, "", fmt.Errorf("无法访问文件: %w", err)
	}
	if st.IsDir() {
		return nil, "", fmt.Errorf("不是普通文件: %s", file)
	}
	f, err := sc.Open(file)
	if err != nil {
		return nil, "", fmt.Errorf("打开失败: %w", err)
	}
	defer f.Close()

	raw, err := io.ReadAll(io.LimitReader(f, int64(maxSize)))
	if err != nil {
		return nil, "", fmt.Errorf("读取失败: %w", err)
	}
	return raw, path.Base(file), nil
}

// ReadLocalFilePreview 读取本机文本文件，供 SFTP 左栏双击预览。
func (s *Files) ReadLocalFilePreview(file string) (filetext.Preview, error) {
	raw, name, err := readLocalFileBytes(file, maxTextPreviewBytes+1)
	if err != nil {
		return filetext.Preview{}, err
	}
	if !filetext.IsLikelyText(raw) {
		return filetext.Preview{}, fmt.Errorf("不是文本文件")
	}
	return filetext.BuildPreview(filepath.Clean(file), name, raw)
}

// NormalizeLocalFileToLinux 将本机文本规范为 UTF-8（无 BOM）+ LF，写前备份。
func (s *Files) NormalizeLocalFileToLinux(file, revision string) (filetext.Preview, error) {
	file = filepath.Clean(file)
	return normalizeTextFile(file, filepath.Base(file), revision, true, func(name string, flags int) (textFile, error) {
		return os.OpenFile(name, flags, 0600)
	}, nil)
}

func readLocalFileBytes(file string, maxSize int) ([]byte, string, error) {
	file = filepath.Clean(file)
	if file == "" || file == "." || file == string(filepath.Separator) {
		return nil, "", fmt.Errorf("无效路径: %s", file)
	}
	info, err := os.Stat(file)
	if err != nil {
		return nil, "", fmt.Errorf("无法访问文件: %w", err)
	}
	if info.IsDir() {
		return nil, "", fmt.Errorf("不是普通文件: %s", file)
	}
	f, err := os.Open(file)
	if err != nil {
		return nil, "", fmt.Errorf("打开失败: %w", err)
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, int64(maxSize)))
	if err != nil {
		return nil, "", fmt.Errorf("读取失败: %w", err)
	}
	return raw, filepath.Base(file), nil
}

// 本机文件和 SFTP 文件都支持按句柄读写。确认转换后即使路径被换掉，也不会截断同名的新文件。
type textFile interface {
	io.ReadWriteCloser
	io.ReaderAt
	io.WriterAt
	Stat() (os.FileInfo, error)
	Truncate(int64) error
}

func normalizeTextFile(file, name, revision string, isLocal bool, open func(string, int) (textFile, error), checkCurrent func() error) (preview filetext.Preview, err error) {
	if revision == "" {
		return preview, fmt.Errorf("文件已变化，请重新预览")
	}
	src, err := open(file, os.O_RDWR)
	if err != nil {
		return preview, fmt.Errorf("打开源文件失败: %w", err)
	}
	defer func() { err = errors.Join(err, src.Close()) }()
	info, err := src.Stat()
	if err != nil {
		return preview, fmt.Errorf("无法访问文件: %w", err)
	}
	if !info.Mode().IsRegular() {
		return preview, fmt.Errorf("不是普通文件: %s", file)
	}
	if info.Size() > maxTextPreviewBytes {
		return preview, fmt.Errorf("文件超过 %dKB，不能整文件转换", maxTextPreviewBytes/1024)
	}
	// 预览允许只读开头，转换必须拿到全文。实际多读一字节防止 Stat 后文件增长。
	raw, err := io.ReadAll(io.LimitReader(src, info.Size()+1))
	if err != nil {
		return preview, fmt.Errorf("读取失败: %w", err)
	}
	if int64(len(raw)) != info.Size() {
		return preview, fmt.Errorf("文件已变化，请重新预览")
	}
	if isLocal && !filetext.IsLikelyText(raw) {
		return preview, fmt.Errorf("不是文本文件")
	}
	preview, err = filetext.BuildPreview(file, name, raw)
	if err != nil {
		return preview, err
	}
	if preview.Revision != revision {
		return preview, fmt.Errorf("文件已变化，请重新预览")
	}
	if !preview.NeedsNormalize {
		return preview, nil
	}
	normalized := []byte(filetext.NormalizeLinux(preview.Content))
	bak := file + ".bak." + time.Now().Format("20060102-150405")
	dst, err := open(bak, os.O_WRONLY|os.O_CREATE|os.O_EXCL)
	if err != nil {
		return preview, fmt.Errorf("创建备份失败: %w", err)
	}
	n, writeErr := dst.Write(raw)
	if n != len(raw) && writeErr == nil {
		writeErr = io.ErrShortWrite
	}
	if err := errors.Join(writeErr, dst.Close()); err != nil {
		return preview, fmt.Errorf("备份写入失败: %w", err)
	}
	// 备份期间文件可能被其他进程写入。按原句柄校对完整内容，避免依赖秒级修改时间。
	current, err := io.ReadAll(io.NewSectionReader(src, 0, int64(len(raw))+1))
	if err != nil {
		return preview, fmt.Errorf("核对原文件失败: %w", err)
	}
	if !bytes.Equal(raw, current) {
		return preview, fmt.Errorf("文件已变化，请重新预览")
	}
	if checkCurrent != nil {
		if err := checkCurrent(); err != nil {
			return preview, err
		}
	}
	if _, err = src.WriteAt(normalized, 0); err == nil && len(normalized) < len(raw) {
		err = src.Truncate(int64(len(normalized)))
	}
	if err != nil {
		return preview, fmt.Errorf("写入失败，原件已备份到 %s: %w", bak, err)
	}
	return filetext.BuildPreview(file, name, normalized)
}
