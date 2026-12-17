package javaproc

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"strings"
	"sync"
	"time"
)

type Source struct {
	Path, Stamp string
	Size        int64
	info        os.FileInfo
}

func (s Source) unchanged(old Source) bool {
	if s.Size != old.Size || s.Stamp != old.Stamp {
		return false
	}
	if s.info == nil || old.info == nil {
		return s.info == nil && old.info == nil
	}
	return os.SameFile(s.info, old.info)
}

type File interface {
	io.ReaderAt
	io.Closer
}

type Resolver struct {
	Cache *Cache
	Scope string
	Open  func(string) (File, error)
}

type fileKey struct {
	scope, path string
}

type cachedConfig struct {
	source   Source
	ready    chan struct{}
	files    []configFile
	err      error
	lastUsed time.Time
}

type Cache struct {
	mu      sync.Mutex
	entries map[fileKey]*cachedConfig
}

// 同一文件并发首次加载只打开一次；缓存空结果，网络错误短暂退避。
func (r Resolver) load(src Source) ([]configFile, error) {
	key := fileKey{r.Scope, src.Path}
	c := r.Cache
	c.mu.Lock()
	if c.entries == nil {
		c.entries = make(map[fileKey]*cachedConfig)
	}
	now := time.Now()
	if found := c.entries[key]; found != nil && src.unchanged(found.source) {
		if found.err == nil || now.Sub(found.lastUsed) < 5*time.Second {
			if found.err == nil {
				found.lastUsed = now
			}
			c.mu.Unlock()
			<-found.ready
			return found.files, found.err
		}
	}
	if len(c.entries) >= 512 {
		var oldest fileKey
		var when time.Time
		for k, v := range c.entries {
			if when.IsZero() || v.lastUsed.Before(when) {
				oldest, when = k, v.lastUsed
			}
		}
		delete(c.entries, oldest)
	}
	entry := &cachedConfig{source: src, lastUsed: now, ready: make(chan struct{})}
	c.entries[key] = entry
	c.mu.Unlock()

	var configs []configFile
	f, err := r.Open(src.Path)
	if err == nil {
		reader := &readBudget{ReaderAt: f, left: 12 << 20}
		configs, err = readConfigs(src, reader)
		f.Close()
		// 超限的包按无法识别缓存；短暂的读失败不能被永久缓存成无名称。
		if reader.failed != nil {
			err = reader.failed
		} else if reader.left < 0 {
			configs, err = nil, nil
		}
	}
	c.mu.Lock()
	entry.files, entry.err, entry.lastUsed = configs, err, time.Now()
	close(entry.ready)
	c.mu.Unlock()
	return configs, err
}

// 限制异常 ZIP 目录或压缩流的读取量，按偏移读取，不下载整包。
type readBudget struct {
	io.ReaderAt
	left   int
	failed error
}

func (r *readBudget) ReadAt(p []byte, off int64) (int, error) {
	if len(p) > r.left {
		r.left = -1
		return 0, errors.New("Java 配置读取超限")
	}
	r.left -= len(p)
	n, err := r.ReaderAt.ReadAt(p, off)
	if err != nil && !errors.Is(err, io.EOF) {
		r.failed = err
	}
	return n, err
}

func jarPath(entry, cwd string) string {
	if !strings.HasSuffix(strings.ToLower(entry), ".jar") {
		return ""
	}
	if path.IsAbs(entry) {
		return path.Clean(entry)
	}
	if path.IsAbs(cwd) {
		return path.Join(cwd, entry)
	}
	return ""
}

// Agent 只检查常规文件。文件指纹和解析结果独立于进程、端口和激活环境。
func LocalSources(entry, cwd string) []Source {
	var sources []Source
	add := func(name string) {
		if info, err := os.Stat(name); err == nil && info.Mode().IsRegular() {
			sources = append(sources, Source{Path: name, Stamp: info.ModTime().UTC().Format(time.RFC3339Nano), Size: info.Size(), info: info})
		}
	}
	if jar := jarPath(entry, cwd); jar != "" {
		add(jar)
	}
	if path.IsAbs(cwd) {
		for _, pattern := range []string{"application*.*", "config/application*.*", "config/*/application*.*"} {
			names, _ := fs.Glob(os.DirFS(cwd), pattern)
			for _, name := range names {
				if applicationFile.MatchString(path.Base(name)) {
					add(path.Join(cwd, name))
				}
			}
		}
	}
	return sources
}
