package app

import (
	"bytes"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"

	"andrew/internal/monitor"

	"github.com/pkg/sftp"
)

type certUpload struct {
	dest, incoming, original string
	revision                 string
	access                   certAccess
	body                     []byte
	isBackedUp, isPublished  bool
}

var errCertAccess = errors.New("无法安全保留原文件的权限或归属，已停止上传。")

type certAccess struct {
	mode     os.FileMode
	uid, gid uint32
}

func certFileAccess(info os.FileInfo) (certAccess, error) {
	stat, ok := info.Sys().(*sftp.FileStat)
	if !ok || !info.Mode().IsRegular() {
		return certAccess{}, errCertAccess
	}
	return certAccess{mode: info.Mode(), uid: stat.UID, gid: stat.GID}, nil
}

// 文件写入时仅私有暂存目录可达。发布前回读属性，不能只依赖服务端的成功响应。
func (c certUpload) prepareAccess(sc *sftp.Client) error {
	info, err := sc.Lstat(c.incoming)
	if err != nil {
		return errCertAccess
	}
	actual, err := certFileAccess(info)
	if err != nil {
		return err
	}
	want := c.access
	if c.revision == "" {
		want.uid, want.gid = actual.uid, actual.gid
	} else if actual.uid != want.uid || actual.gid != want.gid {
		if err := sc.Chown(c.incoming, int(want.uid), int(want.gid)); err != nil {
			return errCertAccess
		}
	}
	if actual == want {
		return nil
	}
	if err := sc.Chmod(c.incoming, want.mode); err != nil {
		return errCertAccess
	}
	info, err = sc.Lstat(c.incoming)
	if err != nil {
		return errCertAccess
	}
	if actual, err = certFileAccess(info); err != nil || actual != want {
		return errCertAccess
	}
	return nil
}

// SFTP 不能一次替换两个路径。两份新文件都写好后才动原件，第二次改名失败时倒序恢复。
func publishCertPair(sc *sftp.Client, pair CertPairCheck, files map[string][]byte, checkCurrent func() error) (result error) {
	if err := sc.MkdirAll(monitor.CertDir); err != nil {
		return fmt.Errorf("创建远程目录失败: %w", err)
	}
	target := remoteTarget(sc, monitor.CertDir)
	stage := path.Join(target.dir, ".andrew-cert-"+rand.Text())
	if err := target.mkdir(stage); err != nil {
		return fmt.Errorf("创建证书临时目录失败: %w", err)
	}
	changes := make([]certUpload, 0, len(files))
	defer func() {
		isCommitted := result == nil
		for i := len(changes) - 1; i >= 0; i-- {
			change := changes[i]
			if !isCommitted {
				if err := change.restore(sc, target); err != nil {
					result = errors.Join(result, fmt.Errorf("恢复 %s 失败，请检查 %s: %w", change.dest, stage, err))
					continue
				}
				if err := sc.Remove(change.incoming); err != nil && !os.IsNotExist(err) {
					result = errors.Join(result, err)
				}
			} else if change.isBackedUp {
				result = errors.Join(result, sc.Remove(change.original))
			}
		}
		if err := sc.RemoveDirectory(stage); err != nil {
			result = errors.Join(result, fmt.Errorf("请检查证书临时目录 %s: %w", stage, err))
		}
	}()

	if info, err := sc.Lstat(stage); err != nil || info.Mode() != os.ModeDir|0700 {
		return errCertAccess
	}
	paths := []string{pair.CertPath}
	if pair.KeyPath != pair.CertPath {
		paths = append(paths, pair.KeyPath)
	}
	for i, local := range paths {
		if err := checkCurrent(); err != nil {
			return err
		}
		dest := path.Join(target.dir, filepath.Base(local))
		change := certUpload{dest: dest, body: files[local],
			incoming: path.Join(stage, fmt.Sprintf("new-%d", i)),
			original: path.Join(stage, fmt.Sprintf("original-%d", i))}
		allowed := os.FileMode(0644)
		change.access.mode = 0644
		if local == pair.KeyPath || bytes.Contains(change.body, []byte("PRIVATE KEY-----")) {
			change.access.mode, allowed = 0600, 0640
		}
		info, err := sc.Lstat(dest)
		if err == nil {
			change.access, err = certFileAccess(info)
			if err != nil || change.access.mode&^allowed != 0 || change.access.mode&0400 == 0 {
				return errCertAccess
			}
			change.revision = fileRevision(info)
		} else if !os.IsNotExist(err) {
			return errCertAccess
		}
		out, err := sc.OpenFile(change.incoming, os.O_CREATE|os.O_EXCL|os.O_WRONLY)
		if err != nil {
			return err
		}
		changes = append(changes, change)
		_, err = out.Write(change.body)
		if err = errors.Join(err, out.Close()); err != nil {
			return fmt.Errorf("写入 %s 失败: %w", dest, err)
		}
		if err = change.prepareAccess(sc); err != nil {
			return err
		}
	}
	for i := range changes {
		if err := checkCurrent(); err != nil {
			return err
		}
		change := &changes[i]
		if change.revision != "" {
			if err := target.rename(change.dest, change.original); err != nil {
				return fmt.Errorf("暂存 %s 失败: %w", change.dest, err)
			}
			change.isBackedUp = true
			info, err := sc.Lstat(change.original)
			if err != nil {
				return err
			}
			if fileRevision(info) != change.revision {
				return fmt.Errorf("%s 已变化，请重新检查。", change.dest)
			}
			if access, err := certFileAccess(info); err != nil || access != change.access {
				return errCertAccess
			}
		}
		if err := target.rename(change.incoming, change.dest); err != nil {
			return fmt.Errorf("替换 %s 失败: %w", change.dest, err)
		}
		change.isPublished = true
	}
	return nil
}

func (c certUpload) restore(sc *sftp.Client, target transferTarget) error {
	if c.isPublished {
		// 先移到私有暂存目录再比对，避免检查完成后误删并发写入的第三方文件。
		if err := target.rename(c.dest, c.incoming); err != nil {
			return err
		}
		info, err := sc.Lstat(c.incoming)
		if err == nil && !info.Mode().IsRegular() {
			err = fmt.Errorf("%s 已变化", c.dest)
		}
		if err == nil {
			var raw []byte
			raw, _, err = readRemoteFileBytes(sc, c.incoming, len(c.body)+1)
			if err == nil && !bytes.Equal(raw, c.body) {
				err = fmt.Errorf("%s 已变化", c.dest)
			}
		}
		if err != nil {
			return errors.Join(err, target.rename(c.incoming, c.dest))
		}
	}
	if c.isBackedUp {
		return target.rename(c.original, c.dest)
	}
	return nil
}
