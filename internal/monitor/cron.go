package monitor

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

var cronEnv = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*[ \t]*=`)

func isCronEnvLine(line string) bool { return cronEnv.MatchString(line) }

func parseCrons(text string) []Cron {
	return parseCronFile(text, "user", "", "")
}

func parseCronFile(text, source, path, username string) []Cron {
	rows := []Cron{}
	for _, raw := range strings.Split(text, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "#") || isCronEnvLine(line) {
			continue
		}
		fields := strings.Fields(line)
		n := 5
		if strings.HasPrefix(line, "@") {
			n = 1
		}
		owner := username
		if source != "user" {
			if len(fields) <= n {
				continue
			}
			owner = fields[n]
			n++
		}
		if len(fields) > n {
			rows = append(rows, Cron{User: owner, Line: line, Source: source, Path: path})
		}
	}
	return rows
}

var cronFileName = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.-]*\$?$`)

func LocalCrons() ([]Cron, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if runtime.GOOS == "windows" {
		return windowsTasks(ctx)
	}
	current, err := user.Current()
	if err != nil {
		return nil, err
	}
	rows, isCurrentRead, err := readCronFiles("/", current.Username)
	if err != nil {
		return nil, err
	}
	// Debian 普通用户不能遍历 spool，但可以通过 crontab 读取自己的表。
	if !isCurrentRead {
		cmd := exec.CommandContext(ctx, "crontab", "-l")
		cmd.Env = append(os.Environ(), "LC_ALL=C")
		data, err := cmd.Output()
		var exit *exec.ExitError
		if err == nil {
			rows = append(rows, parseCronFile(string(data), "user", "crontab -l", current.Username)...)
		} else if errors.As(err, &exit) && strings.Contains(string(exit.Stderr), "no crontab for") {
			// 当前用户未配置任务。
		} else if !errors.Is(err, exec.ErrNotFound) {
			return nil, fmt.Errorf("读取用户 crontab 失败：%w", err)
		}
	}
	if runtime.GOOS == "darwin" {
		jobs, err := launchTasks(current)
		if err != nil {
			return nil, err
		}
		rows = append(rows, jobs...)
	}
	return rows, nil
}

func readCronFiles(root, username string) ([]Cron, bool, error) {
	rows := []Cron{}
	isCurrentRead := false
	read := func(path, source, owner string) error {
		info, err := os.Lstat(filepath.Join(root, path))
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return nil
		}
		data, err := os.ReadFile(filepath.Join(root, path))
		if err != nil {
			return err
		}
		rows = append(rows, parseCronFile(string(data), source, path, owner)...)
		if source == "user" && owner == username {
			isCurrentRead = true
		}
		return nil
	}
	if err := read("/etc/crontab", "etc-crontab", ""); err != nil {
		return nil, false, err
	}
	for _, dir := range []string{"/etc/cron.d", "/var/spool/cron/crontabs", "/var/spool/cron", "/usr/lib/cron/tabs"} {
		entries, err := os.ReadDir(filepath.Join(root, dir))
		if errors.Is(err, os.ErrNotExist) || errors.Is(err, os.ErrPermission) {
			continue
		}
		if err != nil {
			return nil, false, err
		}
		for _, entry := range entries {
			name := entry.Name()
			if !entry.Type().IsRegular() || !cronFileName.MatchString(name) {
				continue
			}
			source, owner := "user", name
			if dir == "/etc/cron.d" {
				if strings.Contains(name, ".") {
					continue
				}
				source, owner = "etc-cron.d", ""
			}
			if err := read(filepath.Join(dir, name), source, owner); err != nil && !errors.Is(err, os.ErrPermission) {
				return nil, false, err
			}
		}
	}
	return rows, isCurrentRead, nil
}
