package agentinstall

import (
	"os/exec"
	"strings"
	"testing"
)

func TestUninstallScriptRemovesEverything(t *testing.T) {
	script := uninstallScript(false)
	for _, path := range []string{remoteBin, remoteBinOld, remoteBinNew, remoteCtl, remoteUnit, remoteUnitLink, remoteUnitTmp,
		remoteDataDir, "/etc/local.d/spanel-agent.start", "/run/spanel-agent.pid"} {
		if strings.Count(script, path) < 2 {
			t.Errorf("%s 必须既删除又核对", path)
		}
	}
	if !strings.Contains(script, "grep -v '# spanel-agent' | crontab -") {
		t.Error("没有 ctl 时也要清掉 crontab 自启项")
	}
	if strings.Contains(script, "cmdline") {
		t.Error("按 cmdline 杀进程会误杀执行本脚本的 shell")
	}
	if out, err := exec.Command("sh", "-n", "-c", script).CombinedOutput(); err != nil {
		t.Fatalf("脚本语法错误: %v\n%s", err, out)
	}
}

func TestUninstallScriptKeepData(t *testing.T) {
	if strings.Contains(uninstallScript(true), remoteDataDir) {
		t.Error("keepData=true 时不能删数据目录")
	}
}
