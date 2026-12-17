package appstore

import (
	"testing"
	"testing/fstest"
)

func TestDefaultCatalogLoads(t *testing.T) {
	c, err := Default()
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Items) != 13 || len(c.Categories) != 6 || IsDebianFamily("fedora") {
		t.Fatal("组件目录或系统范围不符")
	}
}

func TestRejectInstaller(t *testing.T) {
	_, err := Load(fstest.MapFS{"catalog/items.yaml": {Data: []byte("items:\n- methods:\n  - script: install.sh")}})
	if err == nil {
		t.Fatal("不应接受安装脚本字段")
	}
}
