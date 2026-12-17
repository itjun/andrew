package app

import (
	"fmt"
	"strings"
	"time"

	"andrew/internal/appstore"
	"andrew/internal/sshd"
)

// AppStore 只读组件监测。沿用原有服务标识和工作区路由。
type AppStore App

// AppStoreCategory 分类（前端绑定）。
type AppStoreCategory struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

// AppStoreItemView 组件列表项。
type AppStoreItemView struct {
	ID               string   `json:"id"`
	Name             string   `json:"name"`
	Category         string   `json:"category"`
	Summary          string   `json:"summary"`
	Description      string   `json:"description,omitempty"`
	License          string   `json:"license,omitempty"`
	Website          string   `json:"website,omitempty"`
	Installed        string   `json:"installed"`                  // installed | missing | unknown
	InstalledMethods []string `json:"installedMethods,omitempty"` // 当前已探测到的方式 label，如 ["APT 源"]
	InstalledVersion string   `json:"installedVersion,omitempty"` // 优先展示的已装版本摘要
}

// AppStoreListResult 列表结果。
type AppStoreListResult struct {
	Host        string             `json:"host"`
	OS          string             `json:"os"`
	Arch        string             `json:"arch"`
	Supported   bool               `json:"supported"`
	Unsupported string             `json:"unsupported,omitempty"`
	Categories  []AppStoreCategory `json:"categories"`
	Items       []AppStoreItemView `json:"items"`
}

func shellQuoteAppstore(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'"'"'`) + "'"
}

func (s *AppStore) probeHostIdentity(host string, opt sshd.ConnectOption) (osID, arch string, err error) {
	out, err := s.sshMgr.Run(host, opt, `sh -c '. /etc/os-release 2>/dev/null; printf "OS=%s\nARCH=%s\n" "$ID" "$(uname -m)"'`, sshd.RunOptions{Timeout: 20 * time.Second})
	if err != nil {
		return "", "", err
	}
	for _, line := range strings.Split(string(out), "\n") {
		if k, v, ok := strings.Cut(line, "="); ok {
			switch k {
			case "OS":
				osID = strings.TrimSpace(v)
			case "ARCH":
				arch = strings.TrimSpace(v)
			}
		}
	}
	if osID == "" || arch == "" {
		return "", "", fmt.Errorf("无法识别发行版或架构")
	}
	return osID, arch, nil
}

// 一次 SSH 往返检查所有安装来源。用索引关联目录，版本文字不参与命令拼接。
func installationProbe(items []appstore.Item) string {
	var b strings.Builder
	b.WriteString("command -v dpkg-query >/dev/null || exit 1\n")
	for i, it := range items {
		b.WriteString("found=0\n")
		for j, m := range it.Methods {
			fmt.Fprintf(&b, `if %s; then
  found=1
  v=$(%s)
  printf 'MATCH %d %d %%s\n' "$v"
fi
`, m.Detect, m.VersionCmd, i, j)
		}
		fmt.Fprintf(&b, "echo STATUS %d $found\n", i)
	}
	return b.String()
}

func installedItems(items []appstore.Item, output string) []AppStoreItemView {
	views := make([]AppStoreItemView, len(items))
	for i, it := range items {
		views[i] = AppStoreItemView{ID: it.ID, Name: it.Name, Category: it.Category, Summary: it.Summary, Description: it.Description, License: it.License, Website: it.Website, Installed: "unknown"}
	}
	for _, line := range strings.Split(output, "\n") {
		var kind string
		var i, j int
		if n, _ := fmt.Sscan(line, &kind, &i, &j); n != 3 || i < 0 || i >= len(items) {
			continue
		}
		v := &views[i]
		if kind == "STATUS" && j == 0 {
			v.Installed = "missing"
		}
		if kind != "MATCH" || j < 0 || j >= len(items[i].Methods) {
			continue
		}
		v.Installed = "installed"
		v.InstalledMethods = append(v.InstalledMethods, items[i].Methods[j].Label)
		ver := strings.Join(strings.Fields(line)[3:], " ")
		if ver != "" {
			if v.InstalledVersion != "" {
				v.InstalledVersion += ", "
			}
			v.InstalledVersion += ver
		}
	}
	return views
}

func (s *AppStore) ListItems(host string) (AppStoreListResult, error) {
	host = strings.TrimSpace(host)
	result := AppStoreListResult{Host: host}
	cat, err := appstore.Default()
	if err != nil {
		return result, err
	}
	opt, err := (*App)(s).connectOptionFor(host)
	if err != nil {
		return result, err
	}
	result.OS, result.Arch, err = s.probeHostIdentity(host, opt)
	if err != nil {
		return result, err
	}
	for _, c := range cat.Categories {
		result.Categories = append(result.Categories, AppStoreCategory(c))
	}
	result.Supported = appstore.IsDebianFamily(result.OS)
	if !result.Supported {
		result.Unsupported = fmt.Sprintf("当前仅支持 Debian/Ubuntu，主机为 %s", result.OS)
		return result, nil
	}
	out, err := s.sshMgr.Run(host, opt, "sh -c "+shellQuoteAppstore(installationProbe(cat.Items)), sshd.RunOptions{Timeout: 40 * time.Second})
	if err != nil {
		return result, fmt.Errorf("检测已安装组件失败: %w", err)
	}
	result.Items = installedItems(cat.Items, string(out))
	return result, nil
}
