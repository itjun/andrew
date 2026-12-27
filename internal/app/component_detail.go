package app

import (
	"fmt"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"

	"andrew/internal/javaproc"
	"andrew/internal/sshd"
	"github.com/pkg/sftp"
)

// 只接受进程身份；日志路径、容器 ID 和 systemd 单元均从主机重新解析。
type ComponentTarget struct {
	PID   int    `json:"pid"`
	Start string `json:"start"`
}

type ComponentDetail struct {
	Command    string `json:"command"`
	Executable string `json:"executable"`
	WorkDir    string `json:"workDir"`
	Heap       string `json:"heap"`
	IO         string `json:"io"`
	LogKind    string `json:"logKind"`
	Source     string `json:"source"`
}

func (t ComponentTarget) check(fs appLogFS) (int, error) {
	if t.PID <= 0 || t.Start == "" {
		return 0, fmt.Errorf("缺少进程身份，请刷新列表")
	}
	parent, start, err := appLogIdentity(fs, t.PID)
	if err != nil {
		return 0, err
	}
	if start != t.Start {
		return 0, fmt.Errorf("进程已更换，请刷新列表")
	}
	return parent, nil
}

var sensitiveArg = regexp.MustCompile(`(?i)(password|passwd|secret|token|credential|api[-_]?key|authorization|^-p$)`)
var urlPassword = regexp.MustCompile(`(://[^/@\s:]+:)[^/@\s]*@`)

func displayCommand(args []string) string {
	safe := append([]string(nil), args...)
	for i := 0; i < len(safe); i++ {
		key, _, hasValue := strings.Cut(safe[i], "=")
		if sensitiveArg.MatchString(key) {
			if hasValue {
				safe[i] = key + "=******"
			} else if i+1 < len(safe) {
				i++
				safe[i] = "******"
			}
		} else {
			safe[i] = urlPassword.ReplaceAllString(safe[i], "${1}******@")
		}
	}
	return strings.Join(safe, " ")
}

func componentDetail(fs appLogFS, t ComponentTarget) (ComponentDetail, error) {
	var d ComponentDetail
	parent, err := t.check(fs)
	if err != nil {
		return d, err
	}
	base := fmt.Sprintf("/proc/%d/", t.PID)
	args, err := appLogArgs(fs, t.PID)
	if err != nil {
		return d, fmt.Errorf("无法读取启动命令: %w", err)
	}
	d.Command = displayCommand(args)
	d.WorkDir, _ = fs.ReadLink(base + "cwd")
	d.Executable, _ = fs.ReadLink(base + "exe")
	for _, a := range args {
		if strings.HasPrefix(a, "-Xms") || strings.HasPrefix(a, "-Xmx") || strings.HasPrefix(a, "-XX:MaxHeapSize=") || strings.HasPrefix(a, "-XX:InitialHeapSize=") {
			d.Heap = strings.TrimSpace(d.Heap + " " + a)
		}
	}
	if data, err := appLogReadSmall(fs, base+"io"); err == nil {
		var io []string
		for _, line := range strings.Split(string(data), "\n") {
			key, val, ok := strings.Cut(line, ": ")
			if !ok {
				continue
			}
			if key == "read_bytes" {
				io = append(io, "读 "+val+" B")
			}
			if key == "write_bytes" {
				io = append(io, "写 "+val+" B")
			}
		}
		d.IO = strings.Join(io, "，")
	}
	d.LogKind, d.Source = componentLogSource(fs, t.PID, parent)
	if _, err = t.check(fs); err != nil {
		return ComponentDetail{}, err
	}
	return d, nil
}

func componentLogSource(fs appLogFS, pid, parent int) (string, string) {
	base := fmt.Sprintf("/proc/%d/", pid)
	cgroup, _ := appLogReadSmall(fs, base+"cgroup")
	if match := dockerGroupID.FindStringSubmatch(string(cgroup)); match != nil {
		return "Docker", match[1]
	}
	for _, fd := range []string{"1", "2"} {
		src, err := fs.ReadLink(base + "fd/" + fd)
		if err != nil || !path.IsAbs(src) || strings.HasPrefix(src, "/dev/") || strings.HasSuffix(src, " (deleted)") {
			continue
		}
		if info, err := fs.Stat(src); err == nil && info.Mode().IsRegular() {
			return "重定向文件", src
		}
	}
	for depth := 0; parent > 1 && depth < 12; depth++ {
		args, err := appLogArgs(fs, parent)
		if err != nil {
			break
		}
		if len(args) > 0 && strings.EqualFold(path.Base(args[0]), "screen") {
			if log := appLogArg(args, "-Logfile"); log != "" {
				if src, err := appLogAbsolute(fs, parent, log); err == nil {
					return "screen", src
				}
			}
			break
		}
		parent, _, err = appLogIdentity(fs, parent)
		if err != nil {
			break
		}
	}
	if unit := javaproc.Unit(string(cgroup)); unit != "" {
		return "systemd", unit
	}
	return "", ""
}

func (s *AppStore) Detail(host string, target ComponentTarget) (ComponentDetail, error) {
	var detail ComponentDetail
	err := (*Files)(s).withSFTPRead(host, func(sc *sftp.Client) error {
		var err error
		detail, err = componentDetail(appLogSFTP{sc}, target)
		return err
	})
	return detail, err
}

func (s *AppStore) ReadLog(host string, target ComponentTarget, lines int) (AppLogResult, error) {
	if lines < 1 || lines > 5000 {
		lines = 500
	}
	var result AppLogResult
	err := (*Files)(s).withSFTPRead(host, func(sc *sftp.Client) error {
		fs := appLogSFTP{sc}
		parent, err := target.check(fs)
		if err != nil {
			return err
		}
		kind, source := componentLogSource(fs, target.PID, parent)
		result = AppLogResult{PID: target.PID, ProcessStart: target.Start, Source: kind + " " + source}
		switch kind {
		case "screen", "重定向文件":
			result.Content, result.Truncated, err = appLogTail(fs, source, lines)
		case "systemd", "Docker":
			result.Content, result.Truncated, err = s.readComponentStream(host, target, kind, source, lines)
		default:
			return fmt.Errorf("未找到可确认的独立日志来源，或当前用户无权读取")
		}
		if err != nil {
			return err
		}
		after, err := target.check(fs)
		if err != nil || after != parent {
			return fmt.Errorf("读取期间进程已更换，请刷新列表")
		}
		return nil
	})
	if err != nil {
		return AppLogResult{}, err
	}
	return result, nil
}

// 限制在当前启动周期，按 PID 和单元过滤 journal。禁止传入任意日志命令。
func (s *AppStore) readComponentStream(host string, t ComponentTarget, kind, source string, lines int) (string, bool, error) {
	opt, err := (*App)(s).connectOptionFor(host)
	if err != nil {
		return "", false, err
	}
	ticks, err := strconv.ParseUint(t.Start, 10, 64)
	if err != nil {
		return "", false, fmt.Errorf("进程启动时间无效")
	}
	command := fmt.Sprintf("journalctl --no-pager -q -b --since \"@$start\" -n %d _PID=%d %s", lines, t.PID, shellQuoteAppstore("_SYSTEMD_UNIT="+source))
	if kind == "Docker" {
		command = fmt.Sprintf("docker logs --since \"$start\" --tail %d %s", lines, shellQuoteAppstore(source))
	}
	script := fmt.Sprintf(`set -eo pipefail
boot=$(awk '$1=="btime"{print $2}' /proc/stat)
hz=$(getconf CLK_TCK)
test -n "$boot"
start=$((boot + %d / hz))
%s 2>&1 | tail -c %d`, ticks, command, appLogMaxBytes+1)
	out, err := s.sshMgr.Run(host, opt, "bash -c "+shellQuoteAppstore(script), sshd.RunOptions{Timeout: 12 * time.Second})
	if err != nil {
		return "", false, fmt.Errorf("读取 %s 日志失败，请检查权限: %w", kind, err)
	}
	isTruncated := len(out) > appLogMaxBytes
	if isTruncated {
		out = out[1:]
	}
	return strings.ToValidUTF8(string(out), "�"), isTruncated, nil
}
