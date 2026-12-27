package app

import (
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path"
	"path/filepath"
	"strings"

	"andrew/internal/sshd"

	"github.com/pkg/sftp"
)

// Files 文件服务：上传（SFTP）+ 进度
type Files App

// ============ 文件上传（SFTP）+ 进度 ============

const uploadProgressEvent = "upload:progress" // 前端监听的事件名

// UploadProgress 上传进度事件 payload（整体百分比 + 当前文件）
type UploadProgress struct {
	ConnectionID string `json:"connectionId"`
	Host         string `json:"host"`
	Uploaded     int64  `json:"uploaded"`
	Total        int64  `json:"total"`
	Current      string `json:"current"`
	Done         bool   `json:"done"`
}

// 文件写入后再更新进度。界面只显示整数百分比，单次传输最多发送 100 次进度。
type progressTracker struct {
	UploadProgress
	percent int
	emit    func(UploadProgress)
}

func (p *progressTracker) Write(data []byte) (int, error) {
	p.Uploaded += int64(len(data))
	if p.Total > 0 {
		percent := min(100, int(float64(p.Uploaded)*100/float64(p.Total)+0.5))
		if percent > p.percent {
			p.percent = percent
			p.emit(p.UploadProgress)
		}
	}
	return len(data), nil
}

// UploadPathsAs 按冲突策略上传。只有用户确认过且仍然匹配的目标允许覆盖。
func (s *Files) UploadPathsAs(host string, localPaths []string, remoteDir, mode string, reviewed []FileConflict, connectionID string) error {
	plan, err := newTransferPlan(mode, reviewed)
	if err != nil {
		return err
	}
	remoteDir = path.Clean(remoteDir)
	if !path.IsAbs(remoteDir) {
		return fmt.Errorf("无效的远程目录")
	}
	var total int64
	for _, p := range localPaths {
		err := filepath.Walk(p, func(_ string, info os.FileInfo, walkErr error) error {
			if walkErr == nil && !info.IsDir() {
				total += info.Size()
			}
			return walkErr
		})
		if err != nil {
			return fmt.Errorf("读取本地路径失败: %w", err)
		}
	}
	sc, err := s.openTarget(host, connectionID)
	if err != nil {
		return err
	}
	defer sc.Close()

	prog := &progressTracker{
		UploadProgress: UploadProgress{Host: host, ConnectionID: connectionID, Total: total},
		emit:           func(event UploadProgress) { (*App)(s).emitEvent(uploadProgressEvent, event) },
	}
	defer func() {
		prog.Done = true
		prog.emit(prog.UploadProgress)
	}()
	target := remoteTarget(sc, remoteDir)
	for _, p := range localPaths {
		info, statErr := os.Stat(p)
		if statErr != nil {
			return fmt.Errorf("本地文件不存在: %w", statErr)
		}
		destName, revision, err := plan.destination(filepath.Base(p), target.stat)
		if err != nil {
			return err
		}
		if err := target.write(destName, revision, func(dest string) error {
			if info.IsDir() {
				return uploadDirAs(sc, p, dest, prog)
			}
			prog.Current = destName
			return uploadFile(sc, p, dest, os.O_EXCL, prog)
		}); err != nil {
			return err
		}
	}
	return nil
}

func uploadDirAs(sc *sftp.Client, localDir, dest string, prog *progressTracker) error {
	return filepath.Walk(localDir, func(fp string, fi os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(localDir, fp)
		if err != nil {
			return err
		}
		target := path.Join(dest, filepath.ToSlash(rel))
		if fi.IsDir() {
			return sc.Mkdir(target)
		}
		if prog != nil {
			prog.Current = fi.Name()
		}
		return uploadFile(sc, fp, target, os.O_EXCL, prog)
	})
}

// 从文件选择到确认操作都使用原来的连接版本。重拨也不能路由到同名新主机。
func (s *Files) openTarget(host, connectionID string) (*sftp.Client, error) {
	opt, err := (*App)(s).checkedConnection(host, connectionID)
	if err != nil {
		return nil, err
	}
	return openSFTP(s.sshMgr, host, opt)
}

// openSFTP 建立一次 SFTP 会话（复用 sshd.Manager 的 SSH 长连接）。
// 连接池里的 client 可能已经断了：创建失败时丢掉这只，再拨一次。
func openSFTP(mgr *sshd.Manager, host string, opt sshd.ConnectOption) (*sftp.Client, error) {
	for attempt := 0; ; attempt++ {
		client, err := mgr.GetClient(host, opt)
		if err != nil {
			return nil, fmt.Errorf("连接失败: %w", err)
		}
		sc, err := sftp.NewClient(client)
		if err == nil {
			if err := opt.CheckCurrent(); err != nil {
				_ = sc.Close()
				return nil, err
			}
			return sc, nil
		}
		if attempt != 0 || !sshConnDead(err) {
			return nil, fmt.Errorf("SFTP 会话创建失败: %w", err)
		}
		mgr.DropClient(host, client)
	}
}

// sshConnDead 判断是不是「这条 SSH 已经不能用了」，而不是目录不存在这类业务错误。
func sshConnDead(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, net.ErrClosed) {
		return true
	}
	msg := strings.ToLower(err.Error())
	for _, kw := range []string{
		"eof",
		"use of closed",
		"connection reset",
		"broken pipe",
		"connection lost",
		"forcibly closed",
		"disconnected",
		"unexpected packet",
	} {
		if strings.Contains(msg, kw) {
			return true
		}
	}
	return false
}

// 文件传输必须独占新建。证书配对上传是独立的原位更新，沿用原权限。
func uploadFile(sc *sftp.Client, localPath, remotePath string, flags int, prog *progressTracker) error {
	localFile, err := os.Open(localPath)
	if err != nil {
		return fmt.Errorf("打开本地文件失败: %w", err)
	}
	defer localFile.Close()
	remoteFile, err := sc.OpenFile(remotePath, os.O_WRONLY|os.O_CREATE|flags)
	if err != nil {
		return fmt.Errorf("创建远程文件失败: %w", err)
	}
	var dst io.Writer = remoteFile
	if prog != nil {
		dst = io.MultiWriter(remoteFile, prog)
	}
	_, copyErr := io.Copy(dst, localFile)
	closeErr := remoteFile.Close()
	if copyErr != nil {
		return fmt.Errorf("上传失败: %w", copyErr)
	}
	return closeErr
}
