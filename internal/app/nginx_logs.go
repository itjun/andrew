package app

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"andrew/internal/nginxlogs"
)

// PickAndDownloadNginxLogs selects a local destination, then checks, compresses and downloads logs.
// Wails cancellation propagates through ctx without closing the host's shared SSH connection.
func (s *Files) PickAndDownloadNginxLogs(ctx context.Context, host, logDir, temporaryDir, requestID, connectionID string) (string, error) {
	if _, err := nginxlogs.Command(logDir, temporaryDir); err != nil {
		return "", err
	}
	opt, err := (*App)(s).checkedConnection(host, connectionID)
	if err != nil {
		return "", err
	}
	if s.app == nil {
		return "", fmt.Errorf("应用未初始化")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	start := filepath.Join(home, "Downloads")
	if info, err := os.Stat(start); err != nil || !info.IsDir() {
		start = home
	}
	filename := "nginx-logs-" + time.Now().Format("20060102-150405") + ".tar.zst"
	dialog := s.app.Dialog.SaveFile().SetMessage("保存 Nginx 日志压缩包").
		SetDirectory(start).SetFilename(filename).
		SetButtonText("保存").CanCreateDirectories(true).AddFilter("Nginx 日志 (*.tar.zst)", "*.tar.zst")
	if s.mainWindow != nil {
		dialog.AttachToWindow(s.mainWindow)
	}
	destination, err := promptSaveFile(dialog, filename)
	if err != nil || destination == "" {
		return "", err
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	// 系统保存框可能停留很久。沿用打开前的连接，不能按别名重新选主机。
	if err := opt.CheckCurrent(); err != nil {
		return "", err
	}
	client, err := s.sshMgr.Get(host, opt)
	if err != nil {
		return "", err
	}
	if err := opt.CheckCurrent(); err != nil {
		return "", err
	}
	err = nginxlogs.Export(ctx, client, logDir, temporaryDir, destination, func(p nginxlogs.Progress) {
		s.app.Event.Emit("nginx-log-progress", map[string]any{
			"host": host, "requestID": requestID, "progress": p,
		})
	})
	if err != nil {
		return "", err
	}
	return destination, nil
}
