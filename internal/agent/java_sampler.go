package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"andrew/internal/agentapi"
	"andrew/internal/javaproc"
)

type javaRecord struct {
	ts      int64
	payload string
}

type javaRun struct {
	pid   int
	start string
}

// 每台主机只有一个采集循环。保留上一轮计数和应用名配置缓存，不保存完整启动参数。
func RunJavaSampler(ctx context.Context, store *Store) {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	var previous map[javaRun]cpuPrev
	var configs javaproc.Cache
	for {
		bin, err := exec.LookPath("jps")
		if err != nil && filepath.IsAbs(os.Getenv("JAVA_HOME")) {
			bin, err = exec.LookPath(filepath.Join(os.Getenv("JAVA_HOME"), "bin", "jps"))
		}
		if err == nil {
			frame, next := collectJavaFrame(ctx, bin, "/proc", time.Now(), previous, &configs)
			previous = next
			if ctx.Err() != nil {
				return
			}
			body, err := json.Marshal(frame)
			if err != nil {
				store.LastWriteErr.Store(err.Error())
			} else if !store.enqueue(writeOp{javaFrame: &javaRecord{frame.TS, string(body)}}) {
				store.DroppedSamples.Add(1)
			}
		} else {
			previous = nil
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func collectJavaFrame(ctx context.Context, bin, root string, now time.Time, previous map[javaRun]cpuPrev, configs *javaproc.Cache) (agentapi.JavaFrame, map[javaRun]cpuPrev) {
	resolver := javaproc.Resolver{Cache: configs, Open: func(name string) (javaproc.File, error) { return os.Open(name) }}
	frame := agentapi.JavaFrame{TS: now.Unix()}
	fail := func(reason string) (agentapi.JavaFrame, map[javaRun]cpuPrev) {
		return agentapi.JavaFrame{TS: frame.TS, Error: reason}, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, "-l")
	cmd.Env = append(os.Environ(), "LC_ALL=C")
	cmd.WaitDelay = time.Second
	out, err := cmd.Output()
	if err != nil {
		return fail("jps -l 执行失败或超时")
	}
	boot, err := os.ReadFile(root + "/sys/kernel/random/boot_id")
	if err != nil {
		return fail("读取系统启动标识失败")
	}
	frame.BootID = strings.TrimSpace(string(boot))
	next := make(map[javaRun]cpuPrev)
	seenSelf := false
	for _, line := range strings.Split(string(out), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		id, entry, _ := strings.Cut(strings.TrimSpace(line), " ")
		pid, err := strconv.Atoi(id)
		if err != nil || pid <= 0 {
			return fail("无法解析 jps 输出")
		}
		if pid == cmd.Process.Pid {
			seenSelf = true
			continue
		}
		base := filepath.Join(root, strconv.Itoa(pid))
		stat, err := os.ReadFile(base + "/stat")
		if os.IsNotExist(err) {
			continue
		}
		end := bytes.LastIndexByte(stat, ')')
		fields := strings.Fields(string(stat[end+1:]))
		if err != nil || end < 0 || len(fields) < 22 {
			return fail("无法读取 JVM 进程状态")
		}
		if fields[0] == "Z" {
			continue
		}
		user, e1 := strconv.ParseUint(fields[11], 10, 64)
		system, e2 := strconv.ParseUint(fields[12], 10, 64)
		rss, e3 := strconv.ParseUint(fields[21], 10, 64)
		if e1 != nil || e2 != nil || e3 != nil {
			return fail("JVM 资源采样不完整")
		}
		run := javaRun{pid, fields[19]}
		cmdline, err := os.ReadFile(base + "/cmdline")
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return fail("无法读取 JVM 启动参数")
		}
		var envName, envProfiles string
		env, err := os.ReadFile(base + "/environ")
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return fail("无法读取 JVM 应用标识")
		}
		for _, pair := range bytes.Split(env, []byte{0}) {
			if value, ok := bytes.CutPrefix(pair, []byte("SPRING_APPLICATION_NAME=")); ok {
				envName = string(value)
			} else if value, ok := bytes.CutPrefix(pair, []byte("SPRING_PROFILES_ACTIVE=")); ok {
				envProfiles = string(value)
			}
		}
		cgroup, err := os.ReadFile(base + "/cgroup")
		if err != nil {
			return fail("无法确认 JVM 服务单元")
		}
		cwd, err := os.Readlink(base + "/cwd")
		if err != nil && !filepath.IsAbs(entry) && strings.HasSuffix(strings.ToLower(entry), ".jar") {
			return fail("无法确认 JVM 启动目录")
		}
		proc := javaproc.Process{Entry: strings.TrimSpace(entry), Cwd: cwd, Cgroup: string(cgroup), Args: splitCmdline(cmdline), EnvName: envName, EnvProfiles: envProfiles}
		_, key, err := resolver.Identity(proc, func() []javaproc.Source {
			return javaproc.LocalSources(proc.Entry, cwd)
		})
		if err != nil {
			return fail("无法完整读取 JVM 应用配置")
		}
		if _, exists := next[run]; exists {
			continue
		}
		next[run] = cpuPrev{ticks: user + system, at: now}
		p := agentapi.JavaProcess{Key: key, PID: pid, Start: run.start, RSS: rss * uint64(os.Getpagesize())}
		if prev, ok := previous[run]; ok && user+system >= prev.ticks && now.After(prev.at) {
			// Linux /proc/stat 使用 USER_HZ=100，换算单核百分比。
			cpu := float64(user+system-prev.ticks) / now.Sub(prev.at).Seconds()
			p.CPU = &cpu
		}
		frame.Processes = append(frame.Processes, p)
	}
	// jps 自己也不可见时，不能把空输出当作全部应用离线。
	if !seenSelf {
		return fail("无法确认 jps 的进程可见性")
	}
	return frame, next
}

// seconds=0 只读最新一帧供订阅轮询，历史查询按身份过滤后返回。
func (s *Server) handleJavaFrames(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	seconds, err := strconv.Atoi(q.Get("seconds"))
	if err != nil || seconds < 0 || seconds > 3600 {
		writeErr(w, 400, "采样区间无效")
		return
	}
	frames, err := s.store.javaFrames(r.Context(), time.Now().Unix(), seconds, q.Get("key"))
	if err != nil {
		writeErr(w, 503, err.Error())
		return
	}
	writeJSON(w, 200, frames)
}

func (st *Store) javaFrames(ctx context.Context, now int64, seconds int, key string) ([]agentapi.JavaFrame, error) {
	sql := "SELECT payload FROM java_frames WHERE ts BETWEEN ? AND ? ORDER BY ts"
	from := now - int64(seconds)
	if seconds == 0 {
		from = now - 40
		sql += " DESC LIMIT 1"
	}
	rows, err := st.reader.QueryContext(ctx, sql, from, now)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	frames := []agentapi.JavaFrame{}
	for rows.Next() {
		var data []byte
		var f agentapi.JavaFrame
		if err := rows.Scan(&data); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(data, &f); err != nil {
			return nil, err
		}
		if key != "" {
			keep := f.Processes[:0]
			for _, p := range f.Processes {
				if p.Key == key {
					keep = append(keep, p)
				}
			}
			f.Processes = keep
		}
		frames = append(frames, f)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if seconds == 0 && len(frames) == 0 {
		return nil, fmt.Errorf("没有近期 Java 采样，请检查 Agent 的 JDK 和 jps")
	}
	return frames, nil
}
