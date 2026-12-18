package app

import (
	_ "embed"
	"fmt"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"andrew/internal/javaproc"
	"andrew/internal/sshd"

	"github.com/pkg/sftp"
)

//go:embed component_snapshot.sh
var componentSnapshotScript string

type ComponentInstance struct {
	JavaKey     string   `json:"javaKey,omitempty"`
	BootID      string   `json:"bootId,omitempty"`
	Component   string   `json:"component"`
	Project     string   `json:"project"`
	Name        string   `json:"name"`
	Status      string   `json:"status"`
	PID         int      `json:"pid"`
	Start       string   `json:"start"`
	StartedAt   int64    `json:"startedAt"`
	Elapsed     int64    `json:"elapsed"`
	User        string   `json:"user"`
	CPU         float64  `json:"cpu"`
	RSS         int64    `json:"rss"`
	Ports       []string `json:"ports"`
	Launch      string   `json:"launch"`
	Entry       string   `json:"entry"`
	WorkDir     string   `json:"workDir"`
	ContainerID string   `json:"containerId"`
	Image       string   `json:"image"`
}

type ComponentSnapshot struct {
	Instances   []ComponentInstance `json:"instances"`
	DockerState string              `json:"dockerState"`
	GoError     string              `json:"goError"`
	JavaError   string              `json:"javaError,omitempty"`
	Warnings    []string            `json:"warnings"`
}

type componentProcess struct {
	ComponentInstance
	comm, args, cgroup string
	springName         string
	springProfiles     string
	javaFiles          []javaproc.Source
	argv               []string
}

var (
	dockerGroupID    = regexp.MustCompile(`docker[-/]([0-9a-f]{12,64})`)
	componentPortPID = regexp.MustCompile(`pid=(\d+),`)
)

func (s *AppStore) Snapshot(host string) (ComponentSnapshot, error) {
	opt, err := (*App)(s).connectOptionFor(host)
	if err != nil {
		return ComponentSnapshot{}, err
	}
	// 复用 Agent 已缓存的 ELF buildinfo 检测结果，绝不触发安装或升级。
	goRows, goErr := (*Monitor)(s).CollectRuntimeProcs(host, "go")
	goPaths := map[int]string{}
	var ids []string
	for _, p := range goRows {
		goPaths[int(p.PID)] = p.Entry
		ids = append(ids, strconv.Itoa(int(p.PID)))
	}
	cmd := "sh -c " + shellQuoteAppstore(componentSnapshotScript) + " -- " + strings.Join(ids, " ")
	out, err := s.sshMgr.Run(host, opt, cmd, sshd.RunOptions{Timeout: 9 * time.Second})
	if err != nil {
		return ComponentSnapshot{}, fmt.Errorf("读取运行状态失败: %w", err)
	}
	// 一次快照最多开一个只读 SFTP 会话，所有文件命中缓存时不建立会话。
	var sc *sftp.Client
	var openErr error
	resolver := javaproc.Resolver{Scope: host, Cache: &s.javaConfigs, Open: func(name string) (javaproc.File, error) {
		if sc == nil && openErr == nil {
			sc, openErr = openSFTP(s.sshMgr, host, (*App)(s).connectOptionFor)
		}
		if openErr != nil {
			return nil, openErr
		}
		return sc.Open(name)
	}}
	result, err := parseSnapshotWithJava(string(out), goPaths, resolver)
	if sc != nil {
		sc.Close()
	}
	if goErr != nil {
		result.GoError = "无法获取 Go 进程，请检查 Agent 连接"
	}
	return result, err
}

func serviceComponent(name string) string {
	name = strings.TrimSuffix(name, ".service")
	switch name {
	case "mysqld":
		return "mysql"
	case "redis", "redis-server", "mysql", "rabbitmq", "rabbitmq-server", "emqx", "elasticsearch":
		return strings.TrimSuffix(name, "-server")
	}
	return ""
}

func containerComponent(name, image string) string {
	repo := strings.Split(path.Base(image), "@")[0]
	repo = strings.Split(repo, ":")[0]
	if id := serviceComponent(repo); id != "" {
		return id
	}
	for _, prefix := range []string{"andrew-", "1panel-"} {
		if strings.HasPrefix(name, prefix) {
			return serviceComponent(strings.TrimPrefix(name, prefix))
		}
	}
	return ""
}

func parseComponentSnapshot(data string, goPaths map[int]string) (ComponentSnapshot, error) {
	return parseSnapshotWithJava(data, goPaths, javaproc.Resolver{})
}

func parseSnapshotWithJava(data string, goPaths map[int]string, resolver javaproc.Resolver) (ComponentSnapshot, error) {
	result := ComponentSnapshot{DockerState: "stopped"}
	parents := map[int]int{}
	procs := map[int]*componentProcess{}
	jvms := map[int]string{}
	containers := map[string]*ComponentInstance{}
	var now int64
	var bootID string
	var isDone bool
	for _, line := range strings.Split(data, "\n") {
		tag, text, _ := strings.Cut(line, " ")
		fields := strings.Fields(text)
		switch tag {
		case "BOOT":
			bootID = text
		case "TIME":
			now, _ = strconv.ParseInt(text, 10, 64)
		case "DONE":
			isDone = true
		case "NO_PORTS":
			result.Warnings = append(result.Warnings, "无法读取监听端口")
		case "JPS_MISSING":
			result.JavaError = "未找到 jps，请检查主机的 JDK 和 PATH"
		case "JPS_ERROR":
			result.JavaError = "执行 jps -l 失败或超时"
		case "JPS":
			id, entry, _ := strings.Cut(strings.TrimSpace(text), " ")
			pid, err := strconv.Atoi(id)
			if err == nil && pid > 0 {
				jvms[pid] = strings.TrimSpace(entry)
			}
		case "DOCKER_UP":
			result.DockerState = "running"
		case "DOCKER_ERROR":
			result.DockerState = "unknown"
			result.Warnings = append(result.Warnings, "无法读取 Docker 容器列表")
		case "PARENT":
			if len(fields) == 2 {
				pid, _ := strconv.Atoi(fields[0])
				parents[pid], _ = strconv.Atoi(fields[1])
			}
		case "PROC":
			if len(fields) < 8 {
				continue
			}
			pid, _ := strconv.Atoi(fields[0])
			if pid <= 0 {
				continue
			}
			p := &componentProcess{comm: fields[7], argv: fields[8:]}
			if parts := strings.SplitN(text, " ", 9); len(parts) == 9 && strings.Contains(parts[8], "\x1f") {
				p.argv = strings.Split(strings.TrimRight(parts[8], "\x1f"), "\x1f")
			}
			p.args = strings.Join(p.argv, " ")
			p.PID, p.Start, p.User, p.Status = pid, fields[1], fields[3], "running"
			p.CPU, _ = strconv.ParseFloat(fields[4], 64)
			rss, _ := strconv.ParseInt(fields[5], 10, 64)
			p.RSS = rss * 1024
			p.Elapsed, _ = strconv.ParseInt(fields[6], 10, 64)
			p.StartedAt = now - p.Elapsed
			procs[pid] = p
		case "GROUP", "CWD", "SPRING_NAME", "SPRING_PROFILES", "JAVA_FILE":
			id, value, _ := strings.Cut(text, " ")
			pid, _ := strconv.Atoi(id)
			if p := procs[pid]; p != nil {
				switch tag {
				case "SPRING_NAME":
					p.springName = strings.TrimSpace(value)
				case "SPRING_PROFILES":
					p.springProfiles = strings.TrimSpace(value)
				case "JAVA_FILE":
					fields := strings.SplitN(value, "|", 4)
					if len(fields) != 4 {
						continue
					}
					mode, e1 := strconv.ParseUint(fields[0], 16, 32)
					size, e2 := strconv.ParseInt(fields[1], 10, 64)
					if e1 == nil && e2 == nil && mode&0170000 == 0100000 && size >= 0 {
						p.javaFiles = append(p.javaFiles, javaproc.Source{Path: fields[3], Size: size, Stamp: fields[2]})
					}
				case "CWD":
					p.WorkDir = value
				case "GROUP":
					p.cgroup += value + "\n"
				}
			}
		case "PORT":
			if len(fields) < 4 {
				continue
			}
			for _, match := range componentPortPID.FindAllStringSubmatch(text, -1) {
				pid, _ := strconv.Atoi(match[1])
				if p := procs[pid]; p != nil && !slices.Contains(p.Ports, fields[3]) {
					p.Ports = append(p.Ports, fields[3])
				}
			}
		case "CONTAINER":
			f := strings.SplitN(text, "|", 6)
			if len(f) != 6 || len(f[0]) != 64 {
				continue
			}
			status := "stopped"
			if f[3] == "running" {
				status = "running"
			}
			if strings.Contains(f[5], "(unhealthy)") || f[3] == "restarting" || f[3] == "dead" {
				status = "unhealthy"
			}
			c := &ComponentInstance{Component: "docker", Project: f[0], Name: f[1], ContainerID: f[0], Image: f[2], Status: status, Launch: "Docker"}
			if f[4] != "" {
				c.Ports = []string{f[4]}
			}
			containers[c.ContainerID] = c
		case "FAILED":
			if text == "docker.service" {
				result.DockerState = "unhealthy"
			}
			if id := serviceComponent(text); id != "" {
				result.Instances = append(result.Instances, ComponentInstance{Component: id, Project: text, Name: text, Status: "unhealthy", Launch: "systemd"})
			}
		}
	}
	if !isDone || now <= 0 || len(parents) == 0 {
		return ComponentSnapshot{}, fmt.Errorf("主机进程快照不完整")
	}
	for pid, p := range procs {
		p.identify(goPaths[pid])
		p.Launch = "普通进程"
		if unit := javaproc.Unit(p.cgroup); unit != "" {
			p.Launch = "systemd " + unit
		}
		if m := dockerGroupID.FindStringSubmatch(p.cgroup); m != nil {
			p.ContainerID = m[1]
			p.Launch = "Docker"
			if c := containers[p.ContainerID]; c != nil {
				p.Launch += " " + c.Name
				p.Image = c.Image
				// 容器列表保留主进程；服务容器优先展示实际服务进程。
				isService := p.Component != "" && containerComponent(c.Name, c.Image) == p.Component
				if isService || c.PID == 0 || (pid < c.PID && containerComponent(c.Name, c.Image) == "") {
					c.PID, c.Start, c.StartedAt, c.Elapsed = p.PID, p.Start, p.StartedAt, p.Elapsed
					c.Entry, c.WorkDir, c.User, c.CPU, c.RSS = p.Entry, p.WorkDir, p.User, p.CPU, p.RSS
					if len(c.Ports) == 0 {
						c.Ports = p.Ports
					}
				}
				if isService {
					continue
				}
			}
		}
		if _, isJVM := jvms[pid]; p.Component == "" && !isJVM {
			continue
		}
		var npm string
		for id, depth := parents[pid], 0; id > 1 && depth < 12; id, depth = parents[id], depth+1 {
			parent := procs[id]
			if parent == nil {
				continue
			}
			if p.Component == "node" && (parent.comm == "npm" || strings.HasPrefix(parent.args, "npm ") || strings.Contains(parent.args, "npm-cli.js")) {
				npm = npmLabel(parent.args)
			}
			if strings.EqualFold(parent.comm, "screen") {
				p.Launch = "screen " + screenSession(parent.argv)
				break
			}
			if parent.comm == "PM2" || strings.Contains(parent.args, "God Daemon") {
				p.Launch = "PM2"
				break
			}
		}
		if p.Component == "" {
			continue
		}
		if npm != "" {
			if p.Launch == "普通进程" {
				p.Launch = npm
			} else {
				p.Launch += " / " + npm
			}
		}
		result.Instances = append(result.Instances, p.ComponentInstance)
	}
	// 以 jps 为准。读不到 /proc 时仍列出 PID，Elasticsearch 也同时保留自己的服务视图。
	resolver.Scope += "\x00" + bootID
	for pid, entry := range jvms {
		row := ComponentInstance{PID: pid, Status: "running"}
		if p := procs[pid]; p != nil {
			row = p.ComponentInstance
		}
		row.Component, row.Project, row.Entry = "java", strconv.Itoa(pid), entry
		p := procs[pid]
		if p == nil {
			p = &componentProcess{}
		}
		row.BootID = bootID
		proc := javaproc.Process{Entry: entry, Cwd: p.WorkDir, Cgroup: p.cgroup, Args: p.argv, EnvName: p.springName, EnvProfiles: p.springProfiles}
		var configErr error
		row.Name, row.JavaKey, configErr = resolver.Identity(proc, func() []javaproc.Source {
			for i, file := range p.javaFiles {
				if !path.IsAbs(file.Path) {
					p.javaFiles[i].Path = path.Join(p.WorkDir, file.Path)
				}
			}
			return p.javaFiles
		})
		if configErr != nil {
			result.Warnings = append(result.Warnings, fmt.Sprintf("无法完整读取 Java 应用配置（PID %d）", pid))
		}
		if row.Name == "" {
			row.Name = "JVM " + row.Project
		}
		result.Instances = append(result.Instances, row)
	}
	for _, c := range containers {
		result.Instances = append(result.Instances, *c)
		if id := containerComponent(c.Name, c.Image); id != "" {
			row := *c
			row.Component = id
			result.Instances = append(result.Instances, row)
		}
	}
	slices.SortFunc(result.Instances, func(a, b ComponentInstance) int {
		if a.Name != b.Name {
			return strings.Compare(a.Name, b.Name)
		}
		return a.PID - b.PID
	})
	return result, nil
}

func screenSession(args []string) string {
	if session := appLogArg(args, "-dmS"); session != "" {
		return session
	}
	return appLogArg(args, "-S")
}

func npmLabel(args string) string {
	parts := strings.Fields(args)
	if len(parts) > 1 && strings.HasSuffix(parts[1], "npm-cli.js") {
		parts = parts[1:]
	}
	if len(parts) >= 3 && parts[1] == "run" {
		return "npm run " + parts[2]
	}
	if len(parts) >= 2 && parts[1] == "start" {
		return "npm start"
	}
	return "npm"
}

func (p *componentProcess) identify(goPath string) {
	args := p.argv
	switch {
	case p.comm == "dockerd":
		return
	case p.comm == "java" && strings.Contains(p.args, "org.elasticsearch.bootstrap.Elasticsearch"):
		p.Component = "elasticsearch"
		p.Entry = appLogArg(args, "-jar")
		p.Name = appLogArg(args, "--spring.application.name")
		if p.Name == "" {
			p.Name = appLogArg(args, "-Dspring.application.name")
		}
	case p.comm == "node" || p.comm == "nodejs":
		if strings.Contains(p.args, "npm-cli.js") || strings.HasPrefix(p.args, "npm ") || strings.Contains(p.args, "God Daemon") {
			return
		}
		p.Component = "node"
	case p.comm == "bun" || p.comm == "bun-debug":
		p.Component = "bun"
	case strings.HasPrefix(p.comm, "python"):
		p.Component = "python"
	case p.comm == "mysqld":
		p.Component = "mysql"
	case p.comm == "redis-server":
		p.Component = "redis"
	case p.comm == "beam.smp" && strings.Contains(p.args, "rabbit"):
		p.Component = "rabbitmq"
	case p.comm == "beam.smp" && strings.Contains(p.args, "emqx"):
		p.Component = "emqx"
	case goPath != "":
		p.Component = "go"
		p.Entry = goPath
	default:
		return
	}
	if p.Component == "node" || p.Component == "bun" || p.Component == "python" {
		for i := 1; i < len(args); i++ {
			arg := args[i]
			if arg == "-m" && i+1 < len(args) {
				p.Name = args[i+1]
				break
			}
			if arg == "-e" || arg == "-c" {
				break
			}
			if arg == "--require" || arg == "--import" || arg == "-r" || arg == "--loader" || arg == "-W" || arg == "-X" {
				i++
				continue
			}
			if strings.HasPrefix(arg, "-") || (p.Component == "bun" && arg == "run") {
				continue
			}
			p.Entry = arg
			break
		}
	}
	if p.Entry != "" && !path.IsAbs(p.Entry) && path.IsAbs(p.WorkDir) {
		p.Entry = path.Join(p.WorkDir, p.Entry)
	}
	if p.Name == "" && p.Entry != "" {
		p.Name = path.Base(p.Entry)
	}
	if p.Name == "" && p.WorkDir != "" && p.WorkDir != "/" {
		p.Name = path.Base(p.WorkDir)
	}
	if p.Name == "" {
		p.Name = p.comm
	}
	p.Project = p.Name + "|" + p.WorkDir + "|" + p.Entry
}
