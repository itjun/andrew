// Package agentinstall 面板侧的 spanel-agent 安装/更新/卸载。
// 全部经既有 SSH 通道完成（sftp 传二进制 + 一次性管理命令），与数据面（agent HTTP）解耦。
package agentinstall

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"andrew/internal/sshd"

	"github.com/pkg/sftp"
)

// 部署路径常量（与 agent 默认值一致）
const (
	remoteBin      = "/usr/local/bin/spanel-agent"
	remoteBinNew   = "/tmp/spanel-agent.new"
	remoteBinOld   = "/usr/local/bin/spanel-agent.old"
	remoteDataDir  = "/var/lib/spanel-agent"
	remoteUnit     = "/etc/systemd/system/spanel-agent.service"
	remoteUnitLink = "/etc/systemd/system/multi-user.target.wants/spanel-agent.service"
	remoteUnitTmp  = "/tmp/spanel-agent.service.new"

	// diskWatermarkPct 与 agent 停写水位一致：剩余低于该百分比会丢弃全部采样
	diskWatermarkPct = 5.0
	minDataAvailKB   = 64 * 1024  // 数据分区至少 64 MB，避免 5% 在超小盘上仍不够落库
	minTmpAvailKB    = 32 * 1024  // 上传二进制约 10MB，/tmp 再留余量
	minMemAvailKB    = 256 * 1024 // 与 systemd MemoryMax 对齐
)

// systemd unit：含资源硬限制（宁可 agent 降级/退出，也不挤压业务）
const unitContent = `[Unit]
Description=SPanel Agent (server metrics collector)
After=network.target

[Service]
Type=simple
ExecStart=` + remoteBin + `
Restart=always
RestartSec=3
Nice=10
# 按需采集（进程/Docker 等）会 fork ps/ss/docker 等子进程，都在本 cgroup 内；
# 25% 上限足够按需命令秒回，同时仍是防失控硬顶（持续采集本身 <0.1% CPU）
CPUQuota=25%
CPUWeight=50
IOWeight=50
MemoryHigh=192M
MemoryMax=256M
OOMScoreAdjust=500
Environment=GOMEMLIMIT=128MiB

[Install]
WantedBy=multi-user.target
`

// Installer 经 SSH 管理目标主机上的 agent
type Installer struct {
	mgr *sshd.Manager
}

// ProgressFn 安装过程进度回调：step 阶段（upload/replace）、percent 进度百分比
// （不确定时为 -1）、text 展示文案。允许为 nil。
type ProgressFn func(step string, percent int, text string)

func New(mgr *sshd.Manager) *Installer {
	return &Installer{mgr: mgr}
}

// ProbeInfo 安装前探测（架构、systemd、磁盘水位、内存、写权限）
type ProbeInfo struct {
	Arch         string // uname -m
	OS           string // uname -s
	HasSystemd   bool
	InitMode     string // systemd：PID 1 是 systemd；supervisor：容器 / OpenRC / sysvinit 等，走自带守护循环
	HasCron      bool   // 有 crontab，守护方式可挂 @reboot + 每分钟 ensure
	HasOpenRC    bool   // 有 rc-update，守护方式可挂 local.d 开机自启
	HasBinary    bool
	BinaryKnown  bool   // 探测输出明确返回了二进制是否存在
	ServiceState string // active / inactive / failed / not-found
	DataMount    string
	DataTotalKB  uint64
	DataAvailKB  uint64
	TmpAvailKB   uint64
	BinAvailKB   uint64
	MemTotalKB   uint64
	MemAvailKB   uint64
	UID          int
	WritableBin  bool
	WritableTmp  bool
}

const probeScript = `echo "=OS=$(uname -s)"
echo "=ARCH=$(uname -m)"
echo "=UID=$(id -u)"
command -v systemctl >/dev/null 2>&1 && echo "=SYSTEMD=1" || echo "=SYSTEMD=0"
[ -d /run/systemd/system ] && echo "=INIT=systemd" || echo "=INIT=supervisor"
command -v crontab >/dev/null 2>&1 && echo "=CRON=1"
command -v rc-update >/dev/null 2>&1 && echo "=OPENRC=1"
[ -f /usr/local/bin/spanel-agent ] && echo "=BIN=1" || echo "=BIN=0"
if [ -d /usr/local/bin ]; then
  [ -w /usr/local/bin ] && echo "=WR_BIN=1" || echo "=WR_BIN=0"
else
  [ -w /usr/local ] && echo "=WR_BIN=1" || echo "=WR_BIN=0"
fi
[ -w /tmp ] && echo "=WR_TMP=1" || echo "=WR_TMP=0"
if [ -x /usr/local/bin/spanel-agent-ctl ]; then
  echo "=SVC=$(/usr/local/bin/spanel-agent-ctl status 2>/dev/null)"
else
  echo "=SVC=$(systemctl is-active spanel-agent 2>/dev/null || true)"
fi
DATA=/var/lib/spanel-agent
[ -e "$DATA" ] || DATA=/var/lib
[ -e "$DATA" ] || DATA=/
df -Pk "$DATA" 2>/dev/null | awk 'NR==2 {print "=DATA_TOTAL_KB="$2; print "=DATA_AVAIL_KB="$4; print "=DATA_MNT="$6}'
df -Pk /tmp 2>/dev/null | awk 'NR==2 {print "=TMP_AVAIL_KB="$4}'
df -Pk /usr/local 2>/dev/null | awk 'NR==2 {print "=BIN_AVAIL_KB="$4}'
if [ -r /proc/meminfo ]; then
  awk '/^MemAvailable:/ {a=$2} /^MemFree:/ {f=$2} /^MemTotal:/ {t=$2} END { if(a!="") print "=MEM_AVAIL_KB="a; else print "=MEM_AVAIL_KB="f; print "=MEM_TOTAL_KB="t }' /proc/meminfo
fi
`

// Probe 探测主机架构、agent 状态与安装环境（磁盘/内存/权限）
func (i *Installer) Probe(host string, opt sshd.ConnectOption) (ProbeInfo, error) {
	out, err := i.mgr.Run(host, opt, probeScript)
	if err != nil {
		return ProbeInfo{}, fmt.Errorf("探测失败: %w", err)
	}
	return parseProbe(string(out)), nil
}

func parseProbe(out string) ProbeInfo {
	var info ProbeInfo
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimSpace(line)
		switch {
		case strings.HasPrefix(line, "=OS="):
			info.OS = strings.TrimPrefix(line, "=OS=")
		case strings.HasPrefix(line, "=ARCH="):
			info.Arch = strings.TrimPrefix(line, "=ARCH=")
		case strings.HasPrefix(line, "=UID="):
			_, _ = fmt.Sscanf(strings.TrimPrefix(line, "=UID="), "%d", &info.UID)
		case line == "=SYSTEMD=1":
			info.HasSystemd = true
		case strings.HasPrefix(line, "=INIT="):
			info.InitMode = strings.TrimPrefix(line, "=INIT=")
		case line == "=CRON=1":
			info.HasCron = true
		case line == "=OPENRC=1":
			info.HasOpenRC = true
		case line == "=BIN=1":
			info.HasBinary = true
			info.BinaryKnown = true
		case line == "=BIN=0":
			info.BinaryKnown = true
		case line == "=WR_BIN=1":
			info.WritableBin = true
		case line == "=WR_TMP=1":
			info.WritableTmp = true
		case strings.HasPrefix(line, "=SVC="):
			info.ServiceState = strings.TrimPrefix(line, "=SVC=")
		case strings.HasPrefix(line, "=DATA_TOTAL_KB="):
			_, _ = fmt.Sscanf(strings.TrimPrefix(line, "=DATA_TOTAL_KB="), "%d", &info.DataTotalKB)
		case strings.HasPrefix(line, "=DATA_AVAIL_KB="):
			_, _ = fmt.Sscanf(strings.TrimPrefix(line, "=DATA_AVAIL_KB="), "%d", &info.DataAvailKB)
		case strings.HasPrefix(line, "=DATA_MNT="):
			info.DataMount = strings.TrimPrefix(line, "=DATA_MNT=")
		case strings.HasPrefix(line, "=TMP_AVAIL_KB="):
			_, _ = fmt.Sscanf(strings.TrimPrefix(line, "=TMP_AVAIL_KB="), "%d", &info.TmpAvailKB)
		case strings.HasPrefix(line, "=BIN_AVAIL_KB="):
			_, _ = fmt.Sscanf(strings.TrimPrefix(line, "=BIN_AVAIL_KB="), "%d", &info.BinAvailKB)
		case strings.HasPrefix(line, "=MEM_AVAIL_KB="):
			_, _ = fmt.Sscanf(strings.TrimPrefix(line, "=MEM_AVAIL_KB="), "%d", &info.MemAvailKB)
		case strings.HasPrefix(line, "=MEM_TOTAL_KB="):
			_, _ = fmt.Sscanf(strings.TrimPrefix(line, "=MEM_TOTAL_KB="), "%d", &info.MemTotalKB)
		}
	}
	if info.ServiceState == "" {
		info.ServiceState = "not-found"
	}
	if info.InitMode != InitSystemd {
		info.InitMode = InitSupervisor
	}
	if info.UID == 0 {
		info.WritableBin = true
		info.WritableTmp = true
	}
	return info
}

func (p ProbeInfo) dataAvailPct() float64 {
	if p.DataTotalKB == 0 {
		return 100
	}
	return float64(p.DataAvailKB) / float64(p.DataTotalKB) * 100
}

// InstallBlockReason 环境不足以安装或采集时返回中文原因；空串表示可以装。
func (p ProbeInfo) InstallBlockReason() string {
	osname := strings.ToLower(p.OS)
	if osname != "" && osname != "linux" {
		return fmt.Sprintf("目标系统是 %s，spanel-agent 仅支持 Linux", p.OS)
	}
	// 无 systemd 不阻断：Install 改用自带守护循环（InitSupervisor）
	// /usr/local/bin 不可写不在这里阻断：Install 会经 sudo 提权写入
	if !p.WritableTmp {
		return "当前用户不能写入 /tmp，无法上传 Agent 二进制"
	}
	if p.TmpAvailKB > 0 && p.TmpAvailKB < minTmpAvailKB {
		return fmt.Sprintf("/tmp 剩余 %s，上传 Agent 至少需要 %s，请清理后再安装",
			fmtKB(p.TmpAvailKB), fmtKB(minTmpAvailKB))
	}
	if p.BinAvailKB > 0 && p.BinAvailKB < minTmpAvailKB {
		return fmt.Sprintf("/usr/local 剩余 %s，安装 Agent 至少需要 %s，请清理后再安装",
			fmtKB(p.BinAvailKB), fmtKB(minTmpAvailKB))
	}
	if p.DataTotalKB > 0 {
		pct := p.dataAvailPct()
		mnt := p.DataMount
		if mnt == "" {
			mnt = "/var/lib"
		}
		if pct < diskWatermarkPct {
			return fmt.Sprintf("数据分区 %s 剩余 %.1f%%（%s / %s），低于采集停写水位 %.0f%%。装上后也无法落库，请先清理磁盘再安装",
				mnt, pct, fmtKB(p.DataAvailKB), fmtKB(p.DataTotalKB), diskWatermarkPct)
		}
		if p.DataAvailKB < minDataAvailKB {
			return fmt.Sprintf("数据分区 %s 剩余 %s，至少需要 %s 才能落库，请先清理磁盘再安装",
				mnt, fmtKB(p.DataAvailKB), fmtKB(minDataAvailKB))
		}
	}
	if p.MemAvailKB > 0 && p.MemAvailKB < minMemAvailKB {
		return fmt.Sprintf("内存可用 %s，Agent 需要至少 %s，请释放内存后再安装",
			fmtKB(p.MemAvailKB), fmtKB(minMemAvailKB))
	}
	return ""
}

func fmtKB(kb uint64) string {
	if kb >= 1024*1024 {
		return fmt.Sprintf("%.1f GB", float64(kb)/1024/1024)
	}
	if kb >= 1024 {
		return fmt.Sprintf("%.0f MB", float64(kb)/1024)
	}
	return fmt.Sprintf("%d KB", kb)
}

// systemdUnitWriteScript 覆盖写入 systemd unit（不含启动）。
func systemdUnitWriteScript() string {
	return fmt.Sprintf(`cat > %[1]s <<'UNIT'
%[2]sUNIT
`, remoteUnit, unitContent)
}

// SyncSystemdUnit 把面板内置 unit 同步到远端；内容有变才 daemon-reload 并重启。
// 用于「二进制已是最新」时仍能把旧 MemoryMax 等配置抬上来。
func (i *Installer) SyncSystemdUnit(host string, opt sshd.ConnectOption) error {
	script := fmt.Sprintf(`set -e
cat > /tmp/spanel-agent.service.new <<'UNIT'
%[1]sUNIT
if [ -f %[2]s ] && cmp -s /tmp/spanel-agent.service.new %[2]s; then
  rm -f /tmp/spanel-agent.service.new
  echo unchanged
  exit 0
fi
mv -f /tmp/spanel-agent.service.new %[2]s
echo changed
`, unitContent, remoteUnit)
	out, err := i.mgr.RunAsRoot(host, opt, script, sshd.RunOptions{Timeout: 20 * time.Second})
	if err != nil {
		return fmt.Errorf("同步 Agent systemd 配置失败: %v\n%s", err, strings.TrimSpace(string(out)))
	}
	if lastNonEmptyLine(string(out)) != "changed" {
		return nil
	}
	if out, err := i.mgr.RunAsRoot(host, opt, startCmd, sshd.RunOptions{Timeout: 30 * time.Second}); err != nil {
		return fmt.Errorf("应用 Agent systemd 配置失败: %v\n%s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func lastNonEmptyLine(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if line := strings.TrimSpace(lines[i]); line != "" {
			return line
		}
	}
	return ""
}

// Install 安装或更新（幂等）。流程：sftp 上传 → sha256 校验 → 备份旧版 → 原子替换
// → 写入 spanel-agent-ctl（systemd 主机另写 unit，其余挂 cron / OpenRC 自启）→ 启动。健康检查由调用方（app_agent）走 agentcli 隧道完成，
// 失败时调用 Rollback。prog 可为 nil；上传阶段回调 0~100 百分比，校验替换阶段回调 -1。
func (i *Installer) Install(host string, opt sshd.ConnectOption, bin []byte, wantSHA string, prog ProgressFn) error {
	info, err := i.Probe(host, opt)
	if err != nil {
		return err
	}
	if reason := info.InstallBlockReason(); reason != "" {
		return fmt.Errorf("%s", reason)
	}
	// 上传前先确认能拿到 root，顺带清掉上次以 root 身份留下的临时文件（/tmp 粘滞位下普通用户覆盖不了）
	if out, err := i.mgr.RunAsRoot(host, opt, "rm -f "+remoteBinNew); err != nil {
		if errors.Is(err, sshd.ErrNoRoot) {
			return err
		}
		return fmt.Errorf("提权检查失败: %v\n%s", err, strings.TrimSpace(string(out)))
	}

	// 1) 上传 + 校验
	if err := i.upload(host, opt, bin, prog); err != nil {
		return err
	}
	sumOut, err := i.mgr.Run(host, opt, "sha256sum "+remoteBinNew)
	if err != nil {
		return fmt.Errorf("校验失败: %w", err)
	}
	got := strings.Fields(strings.TrimSpace(string(sumOut)))
	if len(got) == 0 || got[0] != wantSHA {
		return fmt.Errorf("sha256 不匹配（远端 %s）", firstOr(got, "空"))
	}

	// 2) 原子替换 + unit + 启动（组合命令一次往返）
	// 清理可能的异常残留：上次中断可能把 bin 留成目录形态（会挡住 mv 并导致 203/EXEC）
	if prog != nil {
		prog("replace", -1, "校验并替换二进制、启动服务")
	}
	script := fmt.Sprintf(`set -e
mkdir -p %[6]s && chmod 700 %[6]s
[ -d %[1]s ] && rm -rf %[1]s || true
[ -f %[1]s ] && mv %[1]s %[2]s || true
mv %[3]s %[1]s
chown root:root %[1]s
chmod 755 %[1]s
cat > %[7]s <<'SPANEL_CTL'
%[8]sSPANEL_CTL
chown root:root %[7]s
chmod 755 %[7]s
`, remoteBin, remoteBinOld, remoteBinNew, remoteUnit, unitContent, remoteDataDir, remoteCtl, ctlScriptFor(info.InitMode))
	if info.InitMode == InitSystemd {
		// 每次安装/更新都覆盖 unit，避免旧 MemoryMax 等限制残留。
		script += systemdUnitWriteScript()
	}
	script += remoteCtl + " install-hooks\n" + remoteCtl + " start\n"
	if out, err := i.mgr.RunAsRoot(host, opt, script, sshd.RunOptions{Timeout: 60 * time.Second}); err != nil {
		return fmt.Errorf("安装命令失败: %v\n%s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

// startCmd / statusCmd 兼容旧安装（无 ctl 时退回 systemctl）
const (
	startCmd  = `if [ -x ` + remoteCtl + ` ]; then ` + remoteCtl + ` start; else systemctl restart spanel-agent; fi`
	statusCmd = `if [ -x ` + remoteCtl + ` ]; then ` + remoteCtl + ` status; else systemctl is-active spanel-agent 2>/dev/null; fi`
)

// Rollback 健康检查失败后恢复旧版（无旧版时停止服务并报错）
func (i *Installer) Rollback(host string, opt sshd.ConnectOption) error {
	script := fmt.Sprintf(`if [ -f %[1]s ]; then mv -f %[1]s %[2]s && { %[3]s; }; else
  if [ -x %[4]s ]; then %[4]s stop; else systemctl stop spanel-agent 2>/dev/null; fi
  true
fi`, remoteBinOld, remoteBin, startCmd, remoteCtl)
	out, err := i.mgr.RunAsRoot(host, opt, script, sshd.RunOptions{Timeout: 30 * time.Second})
	if err != nil {
		return fmt.Errorf("回滚失败: %v\n%s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

// uninstallScript 停服务、删自启和全部文件，最后逐项核对，残留以 =LEFT= 行输出。
// 进程按 comm 匹配（守护循环的 comm 是截断后的 spanel-agent-ct），不能按 cmdline，
// 否则会匹配到正在执行本脚本的 shell。
func uninstallScript(keepData bool) string {
	paths := []string{remoteUnit, remoteUnitLink, remoteBin, remoteBinOld, remoteBinNew, remoteCtl, remoteUnitTmp,
		"/etc/local.d/spanel-agent.start", "/run/spanel-agent.pid", "/var/run/spanel-agent.pid"}
	if !keepData {
		paths = append(paths, remoteDataDir)
	}
	return fmt.Sprintf(`if [ -x %[1]s ]; then %[1]s stop >/dev/null 2>&1; %[1]s uninstall-hooks >/dev/null 2>&1; fi
if command -v systemctl >/dev/null 2>&1; then
  systemctl disable --now spanel-agent >/dev/null 2>&1
fi
kill_spanel() {
  for d in /proc/[0-9]*; do
    case "$(cat "$d/comm" 2>/dev/null)" in spanel-agent-ct|spanel-agent) kill -9 "${d#/proc/}" 2>/dev/null ;; esac
  done
}
kill_spanel
sleep 1
kill_spanel
if command -v crontab >/dev/null 2>&1 && crontab -l 2>/dev/null | grep -q '# spanel-agent'; then
  crontab -l 2>/dev/null | grep -v '# spanel-agent' | crontab - 2>/dev/null
fi
rm -rf %[2]s
if command -v systemctl >/dev/null 2>&1; then
  systemctl daemon-reload >/dev/null 2>&1
  systemctl reset-failed spanel-agent >/dev/null 2>&1
fi
for p in %[2]s; do
  if [ -e "$p" ] || [ -L "$p" ]; then echo "=LEFT=$p"; fi
done
if command -v crontab >/dev/null 2>&1 && crontab -l 2>/dev/null | grep -q '# spanel-agent'; then echo "=LEFT=crontab 自启项"; fi
for d in /proc/[0-9]*; do
  case "$(cat "$d/comm" 2>/dev/null)" in spanel-agent-ct|spanel-agent) echo "=LEFT=进程 ${d#/proc/}" ;; esac
done
true
`, remoteCtl, strings.Join(paths, " "))
}

// Uninstall 卸载 agent；keepData=false 时连同 /var/lib/spanel-agent（采样库、token、日志）一起删掉。
// 删完会逐项核对，仍有残留时返回错误并列出残留项。
func (i *Installer) Uninstall(host string, opt sshd.ConnectOption, keepData bool) error {
	out, err := i.mgr.RunAsRoot(host, opt, uninstallScript(keepData), sshd.RunOptions{Timeout: 30 * time.Second})
	if err != nil {
		return fmt.Errorf("卸载失败: %v\n%s", err, strings.TrimSpace(string(out)))
	}
	var left []string
	for _, line := range strings.Split(string(out), "\n") {
		if item, ok := strings.CutPrefix(strings.TrimSpace(line), "=LEFT="); ok {
			left = append(left, item)
		}
	}
	if len(left) > 0 {
		return fmt.Errorf("卸载后仍有残留：%s", strings.Join(left, "、"))
	}
	return nil
}

// upload sftp 上传二进制到远端临时路径（0644，安装命令再 chmod 755）。
// 分块写入并按 ~2% 步进回调上传百分比（prog 可为 nil）。
func (i *Installer) upload(host string, opt sshd.ConnectOption, bin []byte, prog ProgressFn) error {
	client, err := i.mgr.GetClient(host, opt)
	if err != nil {
		return fmt.Errorf("建立 SSH 连接失败: %w", err)
	}
	sc, err := sftp.NewClient(client)
	if err != nil {
		return fmt.Errorf("建立 sftp 通道失败: %w", err)
	}
	defer sc.Close()

	f, err := sc.Create(remoteBinNew)
	if err != nil {
		return fmt.Errorf("创建远端临时文件失败: %w", err)
	}
	const chunk = 512 * 1024
	total := len(bin)
	nextAt := 0 // 下次回调的百分比阈值（约每 2% 一次）
	for off := 0; off < total; off += chunk {
		end := off + chunk
		if end > total {
			end = total
		}
		if _, err := f.Write(bin[off:end]); err != nil {
			_ = f.Close()
			return fmt.Errorf("上传失败: %w", err)
		}
		pct := end * 100 / total
		if prog != nil && pct >= nextAt {
			prog("upload", pct, fmt.Sprintf("上传 Agent 二进制 %d%%（共 %.1f MB）", pct, float64(total)/1024/1024))
			nextAt = pct + 2
		}
	}
	if err := f.Chmod(0o644); err != nil {
		_ = f.Close()
		return err
	}
	return f.Close()
}

// WaitHealthy 轮询远端 spanel-agent-ctl status 直到 agent 服务 active（安装后拉起需要一点时间）。
// pid 文件 0644 且状态按 /proc 判断，普通用户无需提权即可查询。
// 不依赖 curl 等外部工具——无 curl 的
// 最小化系统上 curl 探测会 exit 127 导致安装被误判失败；真正的 HTTP/版本
// 校验由调用方经隧道 GetJSON /health 完成，失败走回滚。
// prog 可为 nil；按已等待时长回调 0~100 百分比。
func (i *Installer) WaitHealthy(host string, opt sshd.ConnectOption, timeout time.Duration, prog ProgressFn) error {
	start := time.Now()
	deadline := start.Add(timeout)
	nextAt := 0
	// active 后再稳定等 1s，给 HTTP 监听一点就绪余量
	for time.Now().Before(deadline) {
		out, err := i.mgr.Run(host, opt, statusCmd, sshd.RunOptions{Timeout: 5 * time.Second})
		if err := opt.CheckCurrent(); err != nil {
			return err
		}
		if err == nil && strings.TrimSpace(string(out)) == "active" {
			time.Sleep(1 * time.Second)
			return nil
		}
		if prog != nil {
			elapsed := int(time.Since(start).Seconds() * 100 / timeout.Seconds())
			if elapsed >= nextAt {
				prog("start", elapsed, "等待 agent 服务就绪…")
				nextAt = elapsed + 5
			}
		}
		time.Sleep(500 * time.Millisecond)
	}
	return fmt.Errorf("agent 服务未在 %s 内进入 active", timeout)
}

func firstOr(ss []string, def string) string {
	if len(ss) > 0 {
		return ss[0]
	}
	return def
}
