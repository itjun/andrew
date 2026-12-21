package localsys

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"syscall"
	"time"
)

const reopenWindow = 15 * time.Minute

// 系统设置可能直接终止进程，不能依赖退出回调。管道有数据表示主动取消，
// 只有原进程消失导致的 EOF 才检查新权限。没有登录项或常驻服务。
var reopenWatch struct {
	sync.Mutex
	writer *os.File
}

func CancelStorageReopen() {
	reopenWatch.Lock()
	defer reopenWatch.Unlock()
	cancelWatchLocked()
}

func cancelWatchLocked() {
	if w := reopenWatch.writer; w != nil {
		_, _ = w.Write([]byte{1})
		_ = w.Close()
		reopenWatch.writer = nil
	}
}

func startStorageReopen() error {
	reopenWatch.Lock()
	defer reopenWatch.Unlock()
	cancelWatchLocked()
	if currentAppBundlePath() == "" || StorageAccessSnapshot().FullDiskAccess {
		return nil
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	r, w, err := os.Pipe()
	if err != nil {
		return err
	}
	defer r.Close()
	cmd := exec.Command(exe, "--disk-access-reopen", strconv.Itoa(os.Getpid()))
	cmd.Stdin = r
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := cmd.Start(); err != nil {
		w.Close()
		return err
	}
	reopenWatch.writer = w
	go func() {
		_ = cmd.Wait()
		reopenWatch.Lock()
		defer reopenWatch.Unlock()
		if reopenWatch.writer == w {
			w.Close()
			reopenWatch.writer = nil
		}
	}()
	return nil
}

func waitForStorageExit(r *os.File, deadline time.Time) bool {
	result := make(chan bool, 1)
	go func() {
		var b [1]byte
		n, err := r.Read(b[:])
		result <- n == 0 && errors.Is(err, io.EOF)
	}()
	timer := time.NewTimer(time.Until(deadline))
	defer timer.Stop()
	select {
	case exited := <-result:
		return exited && time.Now().Before(deadline)
	case <-timer.C:
		return false
	}
}

func RunStorageReopen() {
	if len(os.Args) != 3 {
		return
	}
	pid, err := strconv.Atoi(os.Args[2])
	if err != nil || pid <= 1 || pid != os.Getppid() {
		return
	}
	bundle := currentAppBundlePath()
	exe, err := os.Executable()
	if bundle == "" || err != nil {
		return
	}
	original, err := os.Stat(exe)
	if err != nil || !waitForStorageExit(os.Stdin, time.Now().Add(reopenWindow)) {
		return
	}
	// 等待 LaunchServices 注销旧实例。若系统已经重开，open 会复用已有实例。
	time.Sleep(time.Second)
	current, err := os.Stat(exe)
	if err != nil || !os.SameFile(original, current) || !errors.Is(syscall.Kill(pid, 0), syscall.ESRCH) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	// 旧进程的权限可能已缓存，必须以同一签名的新进程检测。
	if exec.CommandContext(ctx, exe, "--disk-access-check").Run() != nil {
		return
	}
	_ = exec.CommandContext(ctx, "/usr/bin/open", filepath.Clean(bundle)).Run()
}
