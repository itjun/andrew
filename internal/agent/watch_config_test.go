package agent

import "testing"

func TestMatchServiceJarAndPort(t *testing.T) {
	s := ServiceWatch{Name: "std", JarContains: "diteng-std", PortFrom: 8301, PortTo: 8309}
	cmd := "java -Xmx2g -jar /root/workspace/x/diteng-std-202409.01.jar --server.port=8301"
	if !matchService(s, cmd, []int{8301}) {
		t.Fatal("应匹配 jar 名")
	}
	if matchService(s, "java -jar diteng-oss.jar --server.port=8011", []int{8011}) {
		t.Fatal("不应匹配 oss")
	}
	if !matchService(s, "java -jar app.jar --server.port=8302", []int{8302}) {
		t.Fatal("应按端口区间匹配")
	}
}

func TestMatchServiceSpringApplicationName(t *testing.T) {
	std := ServiceWatch{Name: "std", JarContains: "diteng-std", PortFrom: 8301, PortTo: 8309}
	fpl := ServiceWatch{Name: "fpl", JarContains: "custom-fpl", PortFrom: 8401, PortTo: 8409}
	zhetai := ServiceWatch{Name: "zhetai", JarContains: "custom-zhetai", PortFrom: 8501, PortTo: 8509}

	fplCmd := "java -jar /root/workspace/x/diteng-std-202409.01.jar --spring.application.name=fpl --server.port=8601"
	zhetaiCmd := "java -Dspring.application.name=zhetai -jar /root/workspace/x/diteng-std.jar --server.port=8602"
	stdCmd := "java -jar /root/workspace/x/diteng-std.jar --server.port=8301"

	if matchService(std, fplCmd, []int{8601}) {
		t.Fatal("带 spring.application.name=fpl 的 std.jar 不应归 std")
	}
	if !matchService(fpl, fplCmd, []int{8601}) {
		t.Fatal("应归 fpl")
	}
	if matchService(zhetai, fplCmd, []int{8601}) {
		t.Fatal("fpl 进程不应归 zhetai")
	}

	if matchService(std, zhetaiCmd, []int{8602}) {
		t.Fatal("带 spring.application.name=zhetai 的 std.jar 不应归 std")
	}
	if !matchService(zhetai, zhetaiCmd, []int{8602}) {
		t.Fatal("应归 zhetai")
	}
	if matchService(fpl, zhetaiCmd, []int{8602}) {
		t.Fatal("zhetai 进程不应归 fpl")
	}

	if !matchService(std, stdCmd, []int{8301}) {
		t.Fatal("无 spring.application.name 时仍应按 jar 归 std")
	}
	if matchService(fpl, stdCmd, []int{8301}) {
		t.Fatal("普通 std 不应归 fpl")
	}
}

func TestParseDefaultWatchYAML(t *testing.T) {
	c, err := parseWatchYAML([]byte(defaultWatchYAML))
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Services) != 6 {
		t.Fatalf("services=%d", len(c.Services))
	}
	names := map[string]bool{}
	for _, s := range c.Services {
		names[s.Name] = true
	}
	for _, n := range []string{"im", "std", "ai-agent", "sapi-agent"} {
		if !names[n] {
			t.Fatalf("缺服务 %s", n)
		}
	}
	for _, n := range []string{"oss", "csp"} {
		if names[n] {
			t.Fatalf("不应再默认监视 %s", n)
		}
	}
	var bun, sapi, std ServiceWatch
	for _, s := range c.Services {
		if s.Name == "ai-agent" {
			bun = s
		}
		if s.Name == "sapi-agent" {
			sapi = s
		}
		if s.Name == "std" {
			std = s
		}
	}
	if bun.Runtime != "bun" || bun.HealthPath != "/health" {
		t.Fatalf("ai-agent 应为 bun: %+v", bun)
	}
	if sapi.Runtime != "java" || sapi.HealthPath != "" {
		t.Fatalf("sapi-agent 应为 java 且无 healthPath: %+v", sapi)
	}
	if std.Name != "std" || std.HealthPath != "" {
		t.Fatalf("std 应为纯端口探活: %+v", std)
	}
	if c.IntervalSec != 15 || c.FailStreak != 2 {
		t.Fatalf("默认间隔/失败次数: %+v", c)
	}
}

func TestScrubObsoleteWatchYAML(t *testing.T) {
	old := []byte(`wecomWebhook: "keep-me"
gcPauseMarkMs: 200
services:
  - name: std
    jarContains: diteng-std
    portFrom: 8301
    portTo: 8309
    healthPath: /actuator/health
    scrapeMetrics: true
    ingress:
      enabled: true
      url: http://127.0.0.1/
      hostHeader: beta-erp.cdcp.site
`)
	out, changed, err := mergeMissingServices(old)
	if err != nil || !changed {
		t.Fatalf("changed=%v err=%v", changed, err)
	}
	if watchRawHasObsoleteKeys(out) {
		t.Fatalf("洗完仍有废弃键:\n%s", out)
	}
	c, err := parseWatchYAML(out)
	if err != nil {
		t.Fatal(err)
	}
	if c.WecomWebhook != "keep-me" {
		t.Fatalf("webhook 被覆盖: %q", c.WecomWebhook)
	}
	for _, s := range c.Services {
		if s.Name == "std" && s.HealthPath != "" {
			t.Fatalf("std healthPath 应清空: %+v", s)
		}
		if s.Name == "ai-agent" && s.HealthPath != "/health" {
			t.Fatalf("ai-agent 应保留 /health: %+v", s)
		}
	}
}

func TestMergeMissingRavenclawServices(t *testing.T) {
	old := []byte(`wecomWebhook: "keep-me"
services:
  - name: oss
    jarContains: diteng-oss
    portFrom: 8011
    portTo: 8019
  - name: csp
    jarContains: diteng-csp
    portFrom: 8201
    portTo: 8209
`)
	out, changed, err := mergeMissingServices(old)
	if err != nil || !changed {
		t.Fatalf("changed=%v err=%v", changed, err)
	}
	c, err := parseWatchYAML(out)
	if err != nil {
		t.Fatal(err)
	}
	if c.WecomWebhook != "keep-me" {
		t.Fatalf("webhook 被覆盖: %q", c.WecomWebhook)
	}
	have := map[string]bool{}
	for _, s := range c.Services {
		have[s.Name] = true
	}
	if have["oss"] || have["csp"] {
		t.Fatalf("应剔除已退役的 oss/csp: %+v", have)
	}
	if !have["im"] || !have["ai-agent"] || !have["sapi-agent"] {
		t.Fatalf("未合并 ravenclaw 服务: %+v", have)
	}
}

func TestMatchWatchedRuntime(t *testing.T) {
	bun := ServiceWatch{Name: "ai-agent", Runtime: "bun", JarContains: "ai-agent", PortFrom: 3060, PortTo: 3060}
	java := ServiceWatch{Name: "sapi-agent", Runtime: "java", JarContains: "sapi-agent", PortFrom: 50000, PortTo: 50000}
	bunProc := javaProc{Comm: "bun", Cmdline: "/root/ai-agent/src/server.ts", Ports: []int{3060}}
	javaProcSapi := javaProc{Comm: "java", Cmdline: "java -jar sapi-agent-0.0.1.jar", Ports: []int{50000}}
	if !matchWatched(bun, bunProc) {
		t.Fatal("bun 应匹配 ai-agent")
	}
	if matchWatched(bun, javaProcSapi) {
		t.Fatal("bun 监视不应吃 java")
	}
	if !matchWatched(java, javaProcSapi) {
		t.Fatal("java 应匹配 sapi-agent")
	}
	if matchWatched(java, bunProc) {
		t.Fatal("java 监视不应吃 bun")
	}
}
