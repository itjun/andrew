package appstore

import (
	"fmt"
	"io/fs"
	"net/url"
	"strings"
	"sync"

	"gopkg.in/yaml.v3"
)

type Category struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

// Method 只用于匹配已安装的组件，不向前端提供命令。
type Method struct {
	Label      string
	Detect     string
	VersionCmd string `yaml:"versionCmd"`
}

type Item struct {
	ID          string
	Name        string
	Category    string
	Summary     string
	Description string
	License     string
	Website     string
	Methods     []Method
}

type Catalog struct {
	Categories []Category
	Items      []Item
}

var Default = sync.OnceValues(func() (*Catalog, error) { return Load(catalogFS) })

func Load(fsys fs.FS) (*Catalog, error) {
	f, err := fsys.Open("catalog/items.yaml")
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var c Catalog
	decoder := yaml.NewDecoder(f)
	decoder.KnownFields(true)
	if err := decoder.Decode(&c); err != nil {
		return nil, err
	}
	categories := map[string]bool{}
	for _, cat := range c.Categories {
		if cat.ID == "" || cat.Label == "" || categories[cat.ID] {
			return nil, fmt.Errorf("无效的组件分类 %q", cat.ID)
		}
		categories[cat.ID] = true
	}
	seen := map[string]bool{}
	for _, it := range c.Items {
		u, err := url.Parse(it.Website)
		if it.ID == "" || it.Name == "" || !categories[it.Category] || seen[it.ID] || len(it.Methods) == 0 || err != nil || u.Scheme != "https" || u.Host == "" {
			return nil, fmt.Errorf("无效的组件信息 %q", it.ID)
		}
		seen[it.ID] = true
		for _, m := range it.Methods {
			if m.Label == "" || strings.TrimSpace(m.Detect) == "" || strings.TrimSpace(m.VersionCmd) == "" {
				return nil, fmt.Errorf("组件 %s 缺少检测信息", it.ID)
			}
		}
	}
	return &c, nil
}

func IsDebianFamily(osID string) bool {
	switch strings.ToLower(strings.TrimSpace(osID)) {
	case "debian", "ubuntu":
		return true
	}
	return false
}
