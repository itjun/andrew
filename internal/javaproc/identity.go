// Package javaproc 统一 SSH 列表和 Agent 后台采样的 Java 身份判定。
package javaproc

import (
	"path"
	"strings"
)

func Unit(cgroup string) string {
	for _, line := range strings.Split(cgroup, "\n") {
		for _, part := range strings.Split(line, "/") {
			if strings.HasSuffix(part, ".service") && !strings.HasPrefix(part, "user@") {
				return part
			}
		}
	}
	return ""
}

// 显式指定的名称无需打开任何配置或 JAR。
func option(args []string, key, env string) string {
	value := strings.TrimSpace(env)
	for _, arg := range args {
		k, v, ok := strings.Cut(arg, "=")
		v = strings.TrimSpace(v)
		if !ok || v == "" {
			continue
		}
		if k == "--"+key {
			return v
		}
		if k == "-D"+key {
			value = v
		}
	}
	return value
}

type Process struct {
	Entry, Cwd, Cgroup   string
	Args                 []string
	EnvName, EnvProfiles string
}

// Identity 只有 Spring 名称默认归组。其他键由用户确认后才用于跨进程跟踪。
func (r Resolver) Identity(p Process, sources func() []Source) (name, key string, err error) {
	name = option(p.Args, "spring.application.name", p.EnvName)
	if name == "" && r.Cache != nil && sources != nil {
		var packaged, external []configFile
		jar := jarPath(p.Entry, p.Cwd)
		for _, src := range sources() {
			src.Path = path.Clean(src.Path)
			isJar := jar != "" && src.Path == jar
			if !isJar && !isExternalConfig(p.Cwd, src.Path) {
				continue
			}
			files, e := r.load(src)
			if e != nil {
				err = e
				continue
			}
			if isJar {
				packaged = append(packaged, files...)
			} else {
				external = append(external, files...)
			}
		}
		name = configName(packaged, external, option(p.Args, "spring.profiles.active", p.EnvProfiles))
	}
	if name != "" {
		return name, "spring:" + name, err
	}
	entry := p.Entry
	name = entry
	if jar := jarPath(entry, p.Cwd); jar != "" {
		entry = jar
		name = path.Base(entry)
	} else if strings.HasSuffix(strings.ToLower(entry), ".jar") {
		name = path.Base(entry)
	}
	if unit := Unit(p.Cgroup); unit != "" {
		return name, "unit:" + unit, err
	}
	if entry == "" || entry == "Unknown" || strings.HasPrefix(entry, "-- ") {
		return name, "", err
	}
	return name, "entry:" + entry, err
}
