package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"andrew/internal/agentcli"
	"andrew/internal/appstore"
	"andrew/internal/javaproc"
	"andrew/internal/panelstore"
	"andrew/internal/sshd"
)

func TestComponentCatalog(t *testing.T) {
	c, err := appstore.Default()
	if err != nil {
		t.Fatal(err)
	}
	for _, script := range []string{installationProbe(c.Items), componentSnapshotScript} {
		if out, err := exec.Command("sh", "-n", "-c", script).CombinedOutput(); err != nil {
			t.Fatalf("shell: %s", out)
		}
	}
	views := installedItems(c.Items, "STATUS 0 0\nMATCH 1 1 7.0.15\nSTATUS 1 1\n")
	if views[0].Installed != "missing" || views[1].InstalledVersion != "7.0.15" || views[2].Installed != "unknown" {
		t.Fatal(views)
	}
}

func TestComponentSnapshot(t *testing.T) {
	cid := strings.Repeat("a", 64)
	sample := `TIME 20000
PARENT 123 122
PARENT 122 121
PARENT 121 1
JPS 125 /opt/std/server.jar
PROC 121 1200 1 dev 0.0 1024 102 npm npm start
PROC 123 1230 122 dev 1.5 256 100 node node server.js
CWD 123 /opt/portal
GROUP 123 0::/system.slice/portal.service
PORT LISTEN 0 128 0.0.0.0:8080 0.0.0.0:* users:(("node",pid=123,fd=1))
PROC 125 1250 1 dev 2.0 128 60 java java -jar server.jar
CWD 125 /opt/std
PROC 128 1280 1 dev 2.0 128 60 bun bun run api.ts
PROC 130 1300 1 dev 2.0 128 60 python3 python3 -m http.server
PROC 135 1350 1 dev 2.0 128 60 server /opt/goapi
DOCKER_UP
CONTAINER ` + cid + `|cache-01|docker.io/library/redis:7|running|6379/tcp|Up 1 day
PROC 150 1500 1 dev 2.0 128 60 redis-server redis-server *:6379
GROUP 150 0::/system.slice/docker-` + cid + `.scope
DONE`
	got, err := parseComponentSnapshot(sample, map[int]string{135: "/opt/goapi"})
	if err != nil {
		t.Fatal(err)
	}
	rows := map[string]ComponentInstance{}
	for _, r := range got.Instances {
		rows[r.Name] = r
	}
	if len(got.Instances) != 7 ||
		rows["server.js"].StartedAt != 19900 || rows["server.js"].Launch != "systemd portal.service / npm start" || len(rows["server.js"].Ports) != 1 ||
		rows["server.jar"].Status != "running" || rows["oss"].Status != "" ||
		rows["api.ts"].Component != "bun" || rows["goapi"].Component != "go" ||
		rows["http.server"].Component != "python" || rows["cache-01"].PID != 150 {
		t.Fatalf("%+v", got)
	}
	if _, err := parseComponentSnapshot("TIME 123", nil); err == nil {
		t.Fatal("partial snapshot accepted")
	}
}

func TestComponentJavaDiscovery(t *testing.T) {
	sample := `TIME 1000
JPS 40 com.example.Api
JPS 41 com.example.Api
JPS 42 /opt/my jobs/worker.jar
JPS 43 org.elasticsearch.bootstrap.Elasticsearch
JPS 46 /opt/app.jar
JPS 44
JPS 44
PARENT 40 1
PROC 40 400 1 dev 0 10 20 launcher launcher com.example.Api
PROC 41 410 1 dev 0 10 20 java java com.example.Api
PROC 43 430 1 dev 0 10 20 java java org.elasticsearch.bootstrap.Elasticsearch
PROC 45 450 1 dev 0 10 20 java java -jar hidden.jar
PROC 46 460 1 dev 0 10 20 java java -jar app.jar
SPRING_NAME 46 my service
DONE`
	snap, err := parseComponentSnapshot(sample, nil)
	if err != nil {
		t.Fatal(err)
	}
	rows := map[int]ComponentInstance{}
	for _, row := range snap.Instances {
		if row.Component == "java" {
			rows[row.PID] = row
		}
	}
	if len(rows) != 6 || len(snap.Instances) != 7 || rows[40].Start != "400" ||
		rows[40].Name != "com.example.Api" || rows[41].Name != "com.example.Api" ||
		rows[42].Entry != "/opt/my jobs/worker.jar" || rows[42].Name != "worker.jar" ||
		rows[43].PID != 43 || rows[44].Name == "" || rows[46].Name != "my service" {
		t.Fatalf("%+v", snap)
	}
}

func TestJavaComponentName(t *testing.T) {
	for _, tc := range []struct{ entry, args, want string }{
		{"/srv/app.jar", "java -Dspring.application.name=orders -jar app.jar", "orders"},
		{"/srv/app.jar", "java -Dspring.application.name=default -jar app.jar --spring.application.name=billing", "billing"},
		{"com.example.Worker", "java com.example.Worker --spring.application.name=worker", "worker"},
		{"app.jar", "java\x1f-jar\x1fapp.jar\x1f--spring.application.name=Order API\x1f", "Order API"},
		{"/opt/apps/std/versions/1/app.jar", "java -jar app.jar --server.port=8302", "app.jar"},
		{"/srv/main.jar", "java -jar main.jar --spring.application.name= --secret=hidden", "main.jar"},
		{"com.example.Main", "java com.example.Main --spring.application.name.extra=other", "com.example.Main"},
		{"com.example.Main", "java com.example.Main --spring.application.name --password=hidden", "com.example.Main"},
	} {
		t.Run(tc.args, func(t *testing.T) {
			data := "TIME 1000\nPARENT 42 1\nJPS 42 " + tc.entry + "\nPROC 42 123 1 dev 0 10 20 java " + tc.args + "\nDONE"
			snap, err := parseComponentSnapshot(data, nil)
			if err != nil || len(snap.Instances) != 1 {
				t.Fatal(snap, err)
			}
			row := snap.Instances[0]
			if row.Name != tc.want || row.Entry != tc.entry || row.Project != "42" {
				t.Fatalf("got %+v, want %q", row, tc.want)
			}
		})
	}
}

func TestJavaComponentSpringEnvironment(t *testing.T) {
	dir := t.TempDir()
	for name, data := range map[string]string{
		"stat":    "42 (java) S " + strings.Repeat("0 ", 18) + "1010\n",
		"cmdline": "java\x00-jar\x00app.jar\x00",
		"environ": "OTHER=private\x00SPRING_APPLICATION_NAME=order service\x00PASSWORD=private\x00",
		"cgroup":  "0::/\n",
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	// 隔离主机工具和 /proc，验证只有目标环境变量进入快照。
	script := `ps() { echo '42 1 dev 1.5 2000 5 java'; }
timeout() { echo 100; echo '42 /opt/app.jar'; }
ss() { :; }
systemctl() { :; }
` + strings.Replace(componentSnapshotScript, "base=/proc/$pid", "base=$TEST_PROC", 1)
	cmd := exec.Command("sh", "-c", script)
	cmd.Env = append(os.Environ(), "TEST_PROC="+dir, "JAVA_HOME="+dir)
	if err := os.Mkdir(filepath.Join(dir, "bin"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "bin", "jps"), nil, 0700); err != nil {
		t.Fatal(err)
	}
	out, err := cmd.Output()
	if err != nil || strings.Contains(string(out), "private") {
		t.Fatal("快照失败或包含其他环境变量", err)
	}
	snap, err := parseComponentSnapshot(string(out), nil)
	if err != nil || len(snap.Instances) != 1 || snap.Instances[0].Name != "order service" {
		t.Fatal(err, snap)
	}
}

func TestJavaSnapshotConfigurationCache(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "java app")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	config := filepath.Join(dir, "application-prod.yaml")
	if err := os.WriteFile(config, []byte("spring.application.name: orders"), 0600); err != nil {
		t.Fatal(err)
	}
	sample := `TIME 123
BOOT boot-a
PARENT 15 1
JPS 15 app.jar
PROC 15 123 1 user 1 2 3 java java -jar app.jar
SPRING_PROFILES 15 prod
JAVA_FILE 15 81a4|31|1:123:2026-12-15 09:22:00 +0800|application-prod.yaml
JAVA_FILE 15 81a4|31|1:1|../application-prod.yaml
CWD 15 ` + dir + "\nDONE"
	opens := 0
	r := javaproc.Resolver{Cache: &javaproc.Cache{}, Scope: "host", Open: func(name string) (javaproc.File, error) {
		opens++
		if name != config {
			t.Fatal("unexpected path", name)
		}
		return os.Open(name)
	}}
	for _, data := range []string{sample, sample, strings.Replace(sample, "boot-a", "boot-b", 1)} {
		snap, err := parseSnapshotWithJava(data, nil, r)
		if err != nil || len(snap.Instances) != 1 || snap.Instances[0].JavaKey != "spring:orders" {
			t.Fatal(snap, err)
		}
	}
	if opens != 2 {
		t.Fatal("配置打开次数", opens)
	}
}

func TestComponentJpsProbe(t *testing.T) {
	for _, tc := range []struct{ name, script, want, problem string }{
		{"success", `test "$#" = 1 && test "$1" = -l || exit 1
echo "$$ jdk.jcmd/sun.tools.jps.Jps"
echo '9000001 /opt/jobs with spaces/app.jar'
echo '9000002 sun.tools.jps.Jps'`, "JPS 9000001 /opt/jobs with spaces/app.jar\nJPS 9000002 sun.tools.jps.Jps", ""},
		{"empty", `echo "$$ sun.tools.jps.Jps"`, "DONE", ""},
		{"missing", "", "JPS_MISSING", "未找到 jps"},
		{"error", "echo '9000003 incomplete'; exit 1", "JPS_ERROR", "执行 jps -l 失败"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			if tc.script != "" {
				if err := os.WriteFile(filepath.Join(dir, "jps"), []byte("#!/bin/sh\n"+tc.script), 0700); err != nil {
					t.Fatal(err)
				}
			}
			// 隔离本机 JDK、Docker、systemd 和网络端口，只测试快照协议。
			cmd := exec.Command("sh", "-c", `ps() { echo '1 0 root 0 1 10 init'; }
date() { echo 1000; }
awk() { command -p awk "$@"; }
timeout() { shift; command -p "$@"; }
`+componentSnapshotScript)
			cmd.Env = append(os.Environ(), "PATH="+dir, "JAVA_HOME=")
			out, err := cmd.Output()
			data := string(out)
			if err != nil || !strings.Contains(data, tc.want) || strings.Contains(data, "jdk.jcmd") || strings.Contains(data, "incomplete") {
				t.Fatal(err, data)
			}
			snap, err := parseComponentSnapshot(data, nil)
			if err != nil || !strings.HasPrefix(snap.JavaError, tc.problem) || (tc.problem == "" && snap.JavaError != "") {
				t.Fatal(err, snap.JavaError)
			}
			if tc.name != "success" && len(snap.Instances) != 0 {
				t.Fatal(snap.Instances)
			}
		})
	}
}

func TestComponentDetail(t *testing.T) {
	fs, req := appLogFixture(t)
	target := ComponentTarget{PID: req.PID, Start: "1010"}
	detail, err := componentDetail(fs, target)
	if err != nil || detail.LogKind != "screen" || detail.Source != "/deploy/logs/std-8301.log" {
		t.Fatal(detail, err)
	}
	target.Start = "wrong"
	if _, err := componentDetail(fs, target); err == nil {
		t.Fatal("accepted stale PID")
	}
	if strings.Contains(displayCommand([]string{"java", "--password=private", "--token", "private", "https://dev:private@server"}), "private") {
		t.Fatal("credentials visible")
	}
}

// 显式指定测试主机后才读取真实数据。使用面板快照，不执行面板初始化、Agent 部署或远程写操作。
func TestComponentLiveReadOnly(t *testing.T) {
	host := os.Getenv("ANDREW_COMPONENT_LIVE_HOST")
	if host == "" {
		t.Skip("未指定只读验证主机")
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	state, err := panelstore.LoadStateFile(filepath.Join(dir, "Andrew", "panel.json"))
	if err != nil {
		t.Fatal(err)
	}
	store, err := panelstore.NewStoreAt(filepath.Join(t.TempDir(), "panel.json"))
	if err != nil {
		t.Fatal(err)
	}
	for _, h := range state.Hosts {
		if h.Alias == host {
			h.GroupID = ""
			if err = store.Update(func(s *panelstore.State) error { s.Hosts = append(s.Hosts, h); return nil }); err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, ok := store.GetHost(host); !ok {
		t.Fatal("未找到主机")
	}
	core := &App{sshMgr: sshd.NewManager(), panelStore: store}
	defer core.sshMgr.CloseAll()
	core.agentPool = agentcli.NewPool(core.sshMgr, core.connectOptionFor)
	s := (*AppStore)(core)
	l, err := s.ListItems(host)
	if err != nil {
		t.Fatal(err)
	}
	if len(l.Items) != 13 {
		t.Fatal(l.Unsupported)
	}
	snap, err := s.Snapshot(host)
	if err != nil {
		t.Fatal(err)
	}
	counts := map[string]int{}
	for _, r := range snap.Instances {
		counts[r.Component+"/"+r.Status]++
	}
	t.Logf("os=%s catalog=%d instances=%v warnings=%v go=%s", l.OS, len(l.Items), counts, snap.Warnings, snap.GoError)
	checked := map[string]bool{}
	for _, r := range snap.Instances {
		if checked[r.Component] || r.PID == 0 || (r.Component != "java" && r.Component != "bun" && r.Component != "node") {
			continue
		}
		target := ComponentTarget{PID: r.PID, Start: r.Start}
		d, err := s.Detail(host, target)
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("%s start=%t dir=%t ports=%d logKind=%s", r.Component, r.StartedAt > 0, d.WorkDir != "", len(r.Ports), d.LogKind)
		if d.Source == "" {
			continue
		}
		log, err := s.ReadLog(host, target, 10)
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("log bytes=%d", len(log.Content))
		checked[r.Component] = true
	}
}

func TestComponentLaunchAndIdentity(t *testing.T) {
	data := "TIME 10000\nPARENT 23 22\nPARENT 32 31\n" +
		"PROC 22 2100 1 dev 0 10 30 PM2 PM2 v5: God Daemon\n" +
		"PROC 23 2200 22 dev 0 10 20 node node\x1f/opt/my project/server.js\x1f\n" +
		"PROC 31 3000 1 dev 0 10 10 SCREEN SCREEN -dmS api\n" +
		"JPS 32 api.jar\nPROC 32 3100 31 dev 0 10 9 java java -jar api.jar\nDONE"
	snap, err := parseComponentSnapshot(data, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Instances) != 2 {
		t.Fatal(snap.Instances)
	}
	if row := snap.Instances[0]; row.Launch != "screen api" || row.Name != "api.jar" {
		t.Fatal(row)
	}
	if row := snap.Instances[1]; row.Launch != "PM2" || row.Entry != "/opt/my project/server.js" {
		t.Fatal(row)
	}
}

func TestComponentLogSource(t *testing.T) {
	fs := &appLogTestFS{root: t.TempDir()}
	if kind, _ := componentLogSource(fs, 12, 1); kind != "" {
		t.Fatal("不应猜测日志路径")
	}
	fs.write(t, "/proc/12/cgroup", "0::/system.slice/server.service\n")
	if kind, src := componentLogSource(fs, 12, 1); kind != "systemd" || src != "server.service" {
		t.Fatal(kind, src)
	}
	fs.write(t, "/var/log/server.log", "ok")
	dir := filepath.Join(fs.root, "proc/12/fd")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("/var/log/server.log", filepath.Join(dir, "1")); err != nil {
		t.Fatal(err)
	}
	if kind, src := componentLogSource(fs, 12, 1); kind != "重定向文件" || src != "/var/log/server.log" {
		t.Fatal(kind, src)
	}
	id := strings.Repeat("a", 64)
	fs.write(t, "/proc/12/cgroup", "0::/system.slice/docker-"+id+".scope\n")
	if kind, src := componentLogSource(fs, 12, 1); kind != "Docker" || src != id {
		t.Fatal(kind, src)
	}
}
