package javaproc

import (
	"archive/zip"
	"bytes"
	"errors"
	"io"
	"path"
	"regexp"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
)

// 只保存归组所需的字段。配置正文可能包含凭据，不进入缓存、快照或日志。
type document struct {
	name, active, onProfile string
}

type configFile struct {
	dir, profile, ext string
	docs              []document
}

var applicationFile = regexp.MustCompile(`^application(?:-([[:alnum:]_.+-]+))?\.(yaml|yml|properties)$`)

const maxConfig = 512 << 10

func isExternalConfig(cwd, file string) bool {
	if !path.IsAbs(cwd) || !applicationFile.MatchString(path.Base(file)) {
		return false
	}
	dir := path.Dir(file)
	config := path.Join(cwd, "config")
	return dir == path.Clean(cwd) || dir == config || path.Dir(dir) == config
}

func (d *document) set(key, value string) {
	value = strings.TrimSpace(value)
	if len(value) > 256 || strings.ContainsAny(value, "\r\n\x00") {
		return
	}
	switch key {
	case "spring.application.name":
		d.name = strings.Clone(value)
	case "spring.profiles.active":
		d.active = strings.Clone(value)
	case "spring.config.activate.on-profile", "spring.profiles":
		d.onProfile = strings.Clone(value)
	}
}

func (d *document) yamlFields(prefix string, n *yaml.Node) {
	switch n.Kind {
	case yaml.MappingNode:
		for i := 0; i+1 < len(n.Content); i += 2 {
			key := n.Content[i].Value
			if prefix != "" {
				key = prefix + "." + key
			}
			if key == "spring" || strings.HasPrefix(key, "spring.") && len(key) <= 64 {
				d.yamlFields(key, n.Content[i+1])
			}
		}
	case yaml.ScalarNode:
		if n.Tag != "!!null" {
			d.set(prefix, n.Value)
		}
	case yaml.SequenceNode:
		if prefix == "spring.profiles.active" || prefix == "spring.config.activate.on-profile" {
			var values []string
			for _, v := range n.Content {
				if v.Kind == yaml.ScalarNode {
					values = append(values, v.Value)
				}
			}
			d.set(prefix, strings.Join(values, ","))
		}
	}
}

func parseConfig(name string, data []byte) configFile {
	m := applicationFile.FindStringSubmatch(path.Base(name))
	f := configFile{dir: path.Dir(name), profile: m[1], ext: m[2]}
	data = bytes.TrimPrefix(data, []byte("\xef\xbb\xbf"))
	if f.ext == "properties" {
		var d document
		for line := range strings.Lines(string(data)) {
			line = strings.TrimSpace(line)
			if line == "#---" || line == "!---" {
				if len(f.docs) >= 64 {
					return f
				}
				f.docs = append(f.docs, d)
				d = document{}
			} else if i := strings.IndexAny(line, "=: \t"); i > 0 && strings.HasPrefix(line, "spring.") {
				value := strings.TrimSpace(line[i:])
				if len(value) > 0 && (value[0] == '=' || value[0] == ':') {
					value = value[1:]
				}
				d.set(line[:i], value)
			}
		}
		f.docs = append(f.docs, d)
		return f
	}
	dec := yaml.NewDecoder(bytes.NewReader(data))
	for len(f.docs) < 64 {
		var root yaml.Node
		if dec.Decode(&root) != nil || len(root.Content) == 0 {
			break
		}
		var d document
		d.yamlFields("", root.Content[0])
		f.docs = append(f.docs, d)
	}
	return f
}

func readConfigs(src Source, r io.ReaderAt) ([]configFile, error) {
	if !strings.HasSuffix(strings.ToLower(src.Path), ".jar") {
		if src.Size > maxConfig {
			return nil, nil
		}
		b, err := io.ReadAll(io.NewSectionReader(r, 0, src.Size))
		if err != nil {
			return nil, err
		}
		return []configFile{parseConfig(src.Path, b)}, nil
	}
	archive, err := zip.NewReader(r, src.Size)
	if errors.Is(err, zip.ErrFormat) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var files []configFile
	budget := uint64(4 << 20)
	for _, item := range archive.File {
		name := strings.TrimPrefix(item.Name, "BOOT-INF/classes/")
		if path.Dir(name) != "." && path.Dir(name) != "config" {
			continue
		}
		if !applicationFile.MatchString(path.Base(name)) || item.UncompressedSize64 > maxConfig || item.UncompressedSize64 > budget {
			continue
		}
		if len(files) >= 64 {
			break
		}
		budget -= item.UncompressedSize64
		rc, err := item.Open()
		if err != nil {
			continue
		}
		data, err := io.ReadAll(io.LimitReader(rc, maxConfig+1))
		rc.Close()
		if err == nil && len(data) <= maxConfig {
			files = append(files, parseConfig(name, data))
		}
	}
	return files, nil
}

// 从低到高合并。外部配置覆盖包内配置，后激活的 profile 优先。
func configName(packaged, external []configFile, active string) string {
	files := [][]configFile{packaged, external}
	for _, group := range files {
		slices.SortStableFunc(group, func(a, b configFile) int {
			if a.dir != b.dir {
				return strings.Compare(a.dir, b.dir)
			}
			return strings.Compare(b.ext, a.ext) // 同目录 properties 优先
		})
	}
	if active == "" {
		for _, group := range files {
			for _, f := range group {
				if f.profile != "" {
					continue
				}
				for _, d := range f.docs {
					if d.onProfile == "" && d.active != "" {
						active = d.active
					}
				}
			}
		}
	}
	if active == "" {
		active = "default"
	}
	profiles := strings.Split(active, ",")
	for i := range profiles {
		profiles[i] = strings.TrimSpace(profiles[i])
	}
	var name string
	for _, group := range files {
		for _, profile := range append([]string{""}, profiles...) {
			for _, f := range group {
				if f.profile != profile {
					continue
				}
				for _, d := range f.docs {
					if d.name != "" && matchesProfile(d.onProfile, profiles) {
						name = d.name
					}
				}
			}
		}
	}
	if strings.Contains(name, "${") {
		return ""
	}
	return name
}

func matchesProfile(condition string, active []string) bool {
	if condition == "" {
		return true
	}
	for _, v := range strings.FieldsFunc(condition, func(r rune) bool { return r == ',' || r == '|' }) {
		v = strings.TrimSpace(v)
		isNegated := strings.HasPrefix(v, "!")
		if strings.ContainsAny(v, "&()") {
			continue
		}
		if slices.Contains(active, strings.TrimPrefix(v, "!")) != isNegated {
			return true
		}
	}
	return false
}
