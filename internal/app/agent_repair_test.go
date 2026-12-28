package app

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"andrew/internal/agentcli"
	"andrew/internal/monitor"
	"andrew/internal/panelstore"
	"andrew/internal/sshd"
)

func TestHostActionsRejectReplacedConnection(t *testing.T) {
	a := newBackupTestApp(t, t.TempDir())
	a.agentPool = agentcli.NewPool(a.sshMgr, a.connectOptionFor)
	agent, files := (*Agent)(a), (*Files)(a)
	host := panelstore.PanelHost{Alias: "web", HostName: "first.invalid", User: "demo", Password: "fixture", IdentityFiles: []string{"key-a", "key-b"}}
	save := func() string {
		t.Helper()
		if err := a.panelStore.Replace(panelstore.State{Hosts: []panelstore.PanelHost{host}}); err != nil {
			t.Fatal(err)
		}
		listed, err := (*Hosts)(a).ListHosts()
		if err != nil || len(listed) != 1 || listed[0].ConnectionID == "" || listed[0].Password != "" {
			t.Fatalf("主机列表应提供连接版本且不包含密码: %v", err)
		}
		return listed[0].ConnectionID
	}
	first := save()
	_, original, err := a.agentPool.Resolve(host.Alias)
	if err != nil {
		t.Fatal(err)
	}
	host.Note, host.Order, host.Port = "更新备注", 5, "22"
	if save() != first || original.CheckCurrent() != nil {
		t.Fatal("更改备注、顺序和默认端口写法不应打断操作")
	}
	host.Password = "changed"
	second := save()
	if second == first || original.CheckCurrent() == nil {
		t.Fatal("凭据变化后，已解析的旧连接必须失效")
	}
	host.IdentityFiles[1] = "key-c"
	if save() == second {
		t.Fatal("备用密钥变化不能沿用旧确认")
	}
	host.HostName = "second.invalid"
	changed := save()
	host.HostName, host.Password, host.IdentityFiles[1] = "first.invalid", "fixture", "key-b"
	current := save()
	if current == first || current == changed {
		t.Fatal("换回原连接也不能复活以前的确认")
	}
	rejected := func(action string, err error) {
		t.Helper()
		if err == nil || !strings.Contains(err.Error(), "连接配置已变化") {
			t.Fatalf("%s 未在连接前拦截旧操作: %v", action, err)
		}
	}
	_, err = agent.AgentBatchUninstall([]AgentTarget{{Host: "web", ConnectionID: first, Action: "uninstall"}}, false)
	rejected("卸载", err)
	_, err = agent.AgentBatchRepair([]AgentTarget{{Host: "web", ConnectionID: first, Action: "install"}})
	rejected("安装", err)
	_, err = agent.AgentGetWatch("web", first)
	rejected("读取监视配置", err)
	_, err = agent.AgentPutWatch("web", "services: []", first)
	rejected("下发监视配置", err)
	_, err = agent.AgentAppShutdown("web", agentcli.AppShutdownReq{Service: "test-ops", PID: 42}, first)
	rejected("下架实例", err)
	hosts := (*Hosts)(a)
	_, err = hosts.GetHostPassword("web", first)
	rejected("编辑预填", err)
	_, err = hosts.UpdateHost(UpdateHostInput{Name: "web", HostName: "first.invalid", User: "demo", Password: "fixture", ConnectionID: first})
	rejected("编辑保存", err)
	rejected("改名", hosts.RenameHost("web", "web-next", first))
	rejected("移动主机", (*Groups)(a).AssignHost("web", "", first))
	rejected("删除主机", hosts.DeleteHost("web", first))
	if _, isPresent := a.panelStore.GetHost("web"); !isPresent {
		t.Fatal("旧确认删除了新的主机记录")
	}
	system := (*System)(a)
	_, err = system.InspectZsh("web", first)
	rejected("检查初始化", err)
	_, err = system.PrepareHostSetupCommand("web", first)
	rejected("准备手动初始化", err)
	_, err = system.StartHostSetup("web", first)
	rejected("启动初始化", err)
	ops := (*Monitor)(a)
	_, err = ops.CollectProcesses("web", 20, first)
	rejected("进程列表", err)
	_, err = ops.CollectRuntimeProcs("web", "go", first)
	rejected("应用进程", err)
	_, err = ops.CollectJavaProcDetail("web", 42, first)
	rejected("进程详情", err)
	rejected("结束进程", ops.KillProcess("web", 42, false, "previous", first))
	_, err = ops.CollectDocker("web", first)
	rejected("容器列表", err)
	err = ops.DockerAction("web", "restart", "abc", first)
	rejected("重启容器", err)
	_, err = ops.CollectCertCheck("web", first)
	rejected("证书提醒", err)
	_, err = ops.CollectCerts("web", first)
	rejected("证书列表", err)
	err = ops.DeleteCertificate("web", monitor.CertInfo{Name: "test.crt"}, first)
	rejected("删除证书", err)
	rejected("上传证书", (*Certs)(a).UploadCertPair("web", "test.crt", "test.key", "reviewed", first))
	rejected("删除", files.DeleteSftpPaths("web", []monitor.FileEntry{{Path: "/test", Name: "test", Revision: "old"}}, first))
	rejected("新建", files.SftpCreateFile("web", "/test", first))
	_, err = files.SftpConflicts(t.Context(), "web", "/demo", []string{"test"}, first)
	rejected("检查覆盖", err)
	_, err = files.NormalizeFileToLinux("web", "/test", first, "reviewed")
	rejected("转换", err)
	_, err = files.PickAndDownloadNginxLogs(t.Context(), "web", "/var/log/nginx", "/var/tmp", "export", first)
	rejected("导出日志", err)
	_, err = files.ListSftp("web", "/", "")
	rejected("连接版本缺失", err)
}

func TestAgentQueueRejectsReplacedConnection(t *testing.T) {
	for _, action := range []string{"upgrade", "uninstall"} {
		t.Run(action, func(t *testing.T) {
			a := newBackupTestApp(t, t.TempDir())
			s := (*Agent)(a)
			var state panelstore.State
			for i := 0; i <= agentBatchConcurrency; i++ {
				state.Hosts = append(state.Hosts, panelstore.PanelHost{
					Alias: fmt.Sprintf("node-%02d", i), HostName: "first.invalid", User: "demo",
				})
			}
			if err := a.panelStore.Replace(state); err != nil {
				t.Fatal(err)
			}
			var targets []AgentTarget
			for _, host := range state.Hosts {
				current, _ := a.panelStore.ResolveHost(host.Alias)
				targets = append(targets, AgentTarget{Host: host.Alias, ConnectionID: current.ConnectionID, Action: action})
			}
			// 入口已经验过整批。首个任务取连接时更换仍在排队的最后一台，其余任务止于模拟错误。
			last := &state.Hosts[agentBatchConcurrency]
			var replace sync.Once
			a.agentPool = agentcli.NewPool(a.sshMgr, func(host string) (sshd.ConnectOption, error) {
				replace.Do(func() {
					last.HostName = "second.invalid"
					if err := a.panelStore.Replace(state); err != nil {
						t.Error(err)
					}
				})
				if host == last.Alias {
					return a.connectOptionFor(host)
				}
				return sshd.ConnectOption{}, errors.New("模拟离线")
			})
			var results []AgentBatchResult
			var err error
			if action == "uninstall" {
				results, err = s.AgentBatchUninstall(targets, false)
			} else {
				results, err = s.AgentBatchRepair(targets)
			}
			if err != nil || len(results) != len(targets) {
				t.Fatal(results, err)
			}
			got := results[agentBatchConcurrency]
			if got.OK || got.Host != last.Alias || !strings.Contains(got.Error, "连接配置已变化") {
				t.Fatalf("排队期间换机必须终止旧任务: %+v", got)
			}
		})
	}
}

func TestAgentBatchRepairRejectsInvalidTargets(t *testing.T) {
	s := new(Agent)
	for _, targets := range [][]AgentTarget{nil, {{Host: "a", Action: "other"}}, {{Host: "", Action: "install"}}, {{Host: "a", Action: "install"}, {Host: " a ", Action: "upgrade"}}} {
		if _, err := s.AgentBatchRepair(targets); err == nil {
			t.Fatalf("accepted %+v", targets)
		}
	}
}

func TestAgentBatchRepairUsesCurrentStateInsteadOfPreviousAction(t *testing.T) {
	processed := make(chan string, 2)
	results := runAgentBatch([]AgentTarget{
		{Host: "now-installed", Action: "install", ConnectionID: "first"},
		{Host: "now-missing", Action: "upgrade", ConnectionID: "second"},
	}, func(host, connectionID string) (string, error) {
		if (host == "now-installed" && connectionID != "first") || (host == "now-missing" && connectionID != "second") {
			return "", errors.New("排队期间丢失原连接")
		}
		processed <- host
		return "0.2.53", nil
	})
	if len(results) != 2 || !results[0].OK || !results[1].OK || len(processed) != 2 {
		t.Fatalf("处理结果: %+v", results)
	}
}

func TestAgentOperationPreventsConcurrentChanges(t *testing.T) {
	s := new(Agent)
	if !s.beginAgentOperation("host-a") || s.beginAgentOperation("host-a") || !s.beginAgentOperation("host-b") {
		t.Fatal("operations on the same host must not overlap")
	}
	s.endAgentOperation("host-a")
	if !s.beginAgentOperation("host-a") {
		t.Fatal("host should be available after operation ends")
	}
}

func TestAgentRepairConcurrency(t *testing.T) {
	for _, tc := range []struct{ total, parallel int }{{6, 6}, {20, 16}} {
		t.Run(fmt.Sprintf("%d hosts", tc.total), func(t *testing.T) {
			targets := make([]AgentTarget, tc.total)
			for i := range targets {
				targets[i] = AgentTarget{Host: fmt.Sprintf("host-%02d", i), ConnectionID: fmt.Sprintf("check-%02d", i), Action: "upgrade"}
			}
			started := make(chan string, tc.total)
			release := make(chan struct{})
			done := make(chan []AgentBatchResult, 1)
			go func() {
				done <- runAgentBatch(targets, func(host, connectionID string) (string, error) {
					started <- host
					<-release
					if connectionID != strings.Replace(host, "host-", "check-", 1) {
						return "", errors.New("出队时丢失原连接")
					}
					if host == "host-02" {
						return "", errors.New("failed")
					}
					return "0.2.53", nil
				})
			}()
			observed := 0
			for observed < tc.parallel {
				select {
				case <-started:
					observed++
				case <-time.After(2 * time.Second):
					close(release)
					<-done
					t.Fatalf("started %d, want %d concurrent hosts", observed, tc.parallel)
				}
			}
			select {
			case name := <-started:
				close(release)
				<-done
				t.Fatalf("exceeded %d concurrent hosts: %s", tc.parallel, name)
			case <-time.After(100 * time.Millisecond):
			}
			close(release)
			results := <-done
			if len(results) != len(targets) {
				t.Fatalf("results=%d", len(results))
			}
			for i, result := range results {
				if result.Host != targets[i].Host || result.OK == (i == 2) {
					t.Fatalf("result %d: %+v", i, result)
				}
			}
		})
	}
}
