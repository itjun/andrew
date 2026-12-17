package agent

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"andrew/internal/agentapi"
	"andrew/internal/javaproc"
)

func TestJavaSamplerRelease(t *testing.T) {
	root := t.TempDir()
	write := func(name, data string) {
		t.Helper()
		file := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(data), 0700); err != nil {
			t.Fatal(err)
		}
	}
	write("sys/kernel/random/boot_id", "first")
	proc := func(pid, start, ticks, port, version string) {
		write(pid+"/stat", pid+" (java) S "+strings.Repeat("0 ", 10)+ticks+" 0 "+strings.Repeat("0 ", 6)+start+" 10000 5")
		write(pid+"/cmdline", "java\x00-jar\x00/"+version+"/app.jar\x00--server.port="+port+"\x00--spring.application.name=orders\x00")
		write(pid+"/environ", "SPRING_APPLICATION_NAME=other\x00SECRET=private\x00")
		write(pid+"/cgroup", "0::/system.slice/app.service")
	}
	write("jps", "#!/bin/sh\necho \"$$ sun.tools.jps.Jps\"\necho 10 /v1/app.jar\necho 20 /v1/app.jar\n")
	proc("10", "100", "100", "8301", "v1")
	proc("20", "200", "200", "8302", "v1")
	var configs javaproc.Cache
	collect := func(sec int64, prev map[javaRun]cpuPrev) (agentapi.JavaFrame, map[javaRun]cpuPrev) {
		return collectJavaFrame(context.Background(), filepath.Join(root, "jps"), root, time.Unix(sec, 0), prev, &configs)
	}
	first, prev := collect(10, nil)
	if len(first.Processes) != 2 || first.Processes[0].Key != "spring:orders" || first.Processes[0].CPU != nil {
		t.Fatal(first)
	}
	proc("10", "100", "250", "8301", "v1")
	second, prev := collect(25, prev)
	if p := second.Processes[0]; p.CPU == nil || *p.CPU != 10 || p.RSS != uint64(5*os.Getpagesize()) {
		t.Fatal(second)
	}
	write("jps", "#!/bin/sh\necho \"$$ sun.tools.jps.Jps\"\necho 10 /v2/app.jar\necho 40 /v2/app.jar\n")
	proc("10", "300", "750", "8401", "v2")
	proc("40", "400", "850", "8402", "v2")
	third, _ := collect(40, prev)
	if len(third.Processes) != 2 || third.Processes[0].Key != first.Processes[0].Key ||
		third.Processes[0].CPU != nil || third.Processes[1].Key != "spring:orders" {
		t.Fatal(third)
	}
	b, _ := json.Marshal(third)
	if strings.Contains(string(b), "private") || strings.Contains(string(b), "server.port") {
		t.Fatal("采样不应持久化环境变量或启动命令")
	}
	// 未传名称时，Agent 从该进程的工作目录匹配环境配置。
	write("jps", "#!/bin/sh\necho \"$$ sun.tools.jps.Jps\"\necho 10 app.jar\n")
	write("10/cmdline", "java\x00-jar\x00app.jar\x00")
	write("10/environ", "SPRING_PROFILES_ACTIVE=prod\x00")
	write("release/application-prod.yml", "spring:\n  application:\n    name: orders\n")
	if err := os.Symlink(filepath.Join(root, "release"), filepath.Join(root, "10/cwd")); err != nil {
		t.Fatal(err)
	}
	if frame, _ := collect(50, prev); len(frame.Processes) != 1 || frame.Processes[0].Key != "spring:orders" {
		t.Fatal(frame)
	}
	for _, script := range []string{"exit 1", "exit 0", "echo 123"} {
		write("jps", "#!/bin/sh\n"+script)
		if frame, _ := collect(55, prev); frame.Error == "" {
			t.Fatal("采集异常误判为应用离线", frame)
		}
	}
	write("jps", "#!/bin/sh\necho \"$$ sun.tools.jps.Jps\"")
	if frame, _ := collect(70, prev); frame.Error != "" || len(frame.Processes) != 0 {
		t.Fatal(frame)
	}
}

func TestJavaFrameStorage(t *testing.T) {
	dir := t.TempDir()
	open := func() *Store {
		st, err := OpenStore(dir)
		if err != nil {
			t.Fatal(err)
		}
		return st
	}
	store := open()
	now := time.Now().Unix()
	for i := 2; i >= 0; i-- {
		f := agentapi.JavaFrame{TS: now - int64(i)*15, BootID: "boot"}
		if i != 1 {
			f.Processes = []agentapi.JavaProcess{{Key: "spring:orders", PID: 110 + i}, {Key: "spring:other", PID: 200 + i}}
		}
		b, _ := json.Marshal(f)
		store.apply(writeOp{javaFrame: &javaRecord{f.TS, string(b)}})
	}
	store.reader.Close()
	store.writer.Close()
	store = open()
	defer store.reader.Close()
	defer store.writer.Close()
	frames, err := store.javaFrames(context.Background(), now, 60, "spring:orders")
	if err != nil || len(frames) != 3 || len(frames[0].Processes) != 1 || len(frames[1].Processes) != 0 ||
		frames[2].Processes[0].PID != 110 || frames[0].Processes[0].PID != 112 {
		t.Fatal(err, frames)
	}
	if _, err := store.javaFrames(context.Background(), now+60, 0, ""); err == nil {
		t.Fatal("过期数据不能用于告警")
	}
	s := &Server{store: store, token: "token"}
	for _, tc := range []struct {
		query string
		code  int
	}{{"0", 200}, {"3601", 400}, {"-1", 400}} {
		req := httptest.NewRequest("GET", "/components/java?seconds="+tc.query, nil)
		req.Header.Set("Authorization", "Bearer token")
		out := httptest.NewRecorder()
		s.Handler().ServeHTTP(out, req)
		if out.Code != tc.code {
			t.Fatal(out.Code, out.Body.String())
		}
	}
}
