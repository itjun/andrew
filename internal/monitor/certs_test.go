package monitor

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestCertificateDetails(t *testing.T) {
	now := time.Date(2025, 8, 15, 0, 0, 0, 0, time.UTC)
	certs := []CertInfo{{Name: "example.com.pem"}, {Name: "self.pem"}}
	certs[0].parseCertificateText(`Certificate:
    Data:
        Version: 3 (0x2)
        Issuer: C = US, O = Let's Encrypt, CN = R3
        Validity
            Not Before: Jul 17 00:00:00 2025 GMT
            Not After : Oct 15 00:00:00 2025 GMT
        Subject: CN = example.com
        X509v3 extensions:
            X509v3 Subject Alternative Name:
                DNS:example.com, DNS:*.example.com
`, now)
	certs[1].parseCertificateText(`Certificate:
    Data:
        Version: 3 (0x2)
        Issuer: CN = self, O = Self
        Validity
            Not Before: Jan  1 00:00:00 2025 GMT
            Not After : Dec 31 23:59:59 2035 GMT
        Subject: CN = self
`, now)
	pairCertificates(certs, map[string]string{"example.com.pem": "c", "example.com.key": "v1", "self.pem": "s"}, nil)
	first, second := certs[0], certs[1]

	if len(first.Domains) != 2 || first.Domains[0] != "example.com" || first.Domains[1] != "*.example.com" {
		t.Errorf("域名解析错误: %v", first.Domains)
	}
	if first.Issuer != "R3" {
		t.Errorf("颁发者应为 R3，实际 %q", first.Issuer)
	}
	if first.SelfSigned {
		t.Error("CA 颁发的证书不应判定为自签名")
	}
	if !first.HasKey || first.KeyName != "example.com.key" {
		t.Errorf("应匹配到 example.com.key，实际 hasKey=%v key=%q", first.HasKey, first.KeyName)
	}
	// 2025-10-15 距 2025-08-15 剩 61 天
	if first.DaysLeft != 61 {
		t.Errorf("剩余天数应为 61，实际 %d", first.DaysLeft)
	}

	if !second.SelfSigned {
		t.Error("颁发者 CN == 使用者 CN 应判定为自签名")
	}
	if second.HasKey {
		t.Error("没有同名 .key，不应判定有私钥")
	}

	if first.KeyRevision != "v1" || first.IsKeyShared {
		t.Fatalf("私钥版本或共用标识错误: %+v", first)
	}
}

func TestCertificatesDirectory(t *testing.T) {
	dir := t.TempDir()
	result, err := ReadCertificates(t.Context(), filepath.Join(dir, "missing"))
	if err != nil || result.Installed || len(result.Certs) != 0 {
		t.Fatalf("无目录: %+v %v", result, err)
	}
	for _, name := range []string{"bad.crt", "a.key"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("x"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	result, err = ReadCertificates(t.Context(), dir)
	if err != nil || result.UnparsedCerts != 1 || len(result.Certs) != 0 {
		t.Fatalf("未识别: %+v %v", result, err)
	}
	t.Setenv("PATH", dir)
	result, err = ReadCertificates(t.Context(), dir)
	if err != nil || !result.Installed || !result.NoOpenssl {
		t.Fatalf("缺 openssl: %+v %v", result, err)
	}
}

func TestParseCertsOldDNFormat(t *testing.T) {
	var c CertInfo
	c.parseCertificateText(`Certificate:
    Data:
        Issuer: /C=US/O=Old CA/CN=Old Root
        Validity
            Not After : Aug 15 12:00:00 2026 GMT
        Subject: /C=CN/CN=old.example.com
`, time.Now())
	if c.Issuer != "Old Root" {
		t.Errorf("旧格式颁发者解析错误: %q", c.Issuer)
	}
	if len(c.Domains) != 1 || c.Domains[0] != "old.example.com" {
		t.Errorf("旧格式域名解析错误: %v", c.Domains)
	}
}

func TestCertificateDeleteReviewsCurrentPair(t *testing.T) {
	reviewed := CertInfo{Name: "site.crt", HasKey: true, KeyName: "site.key", Domains: []string{"demo.test"}, Mtime: 11, NotAfter: 23, DaysLeft: 2, Size: 51, Revision: "a", KeyRevision: "b"}
	current := reviewed
	current.DaysLeft--
	paths, err := certificateDeleteNames(reviewed, []CertInfo{current})
	if err != nil || len(paths) != 2 || paths[0] != "site.crt" || paths[1] != "site.key" {
		t.Fatalf("剩余天数变化不影响同一对文件的删除，得到 %v %v", paths, err)
	}
	for _, change := range []func(*CertInfo){
		func(c *CertInfo) { c.Name = "other.crt" },
		func(c *CertInfo) { c.Mtime++ },
		func(c *CertInfo) { c.Revision = "different" },
		func(c *CertInfo) { c.KeyRevision = "different" },
		func(c *CertInfo) { c.IsKeyShared = true },
		func(c *CertInfo) { c.NotAfter++ },
		func(c *CertInfo) { c.Domains = []string{"new.test"} },
		func(c *CertInfo) { c.KeyName = "other.key" },
		func(c *CertInfo) { c.HasKey = false },
	} {
		changed := current
		change(&changed)
		if paths, err := certificateDeleteNames(reviewed, []CertInfo{changed}); err == nil || len(paths) != 0 {
			t.Fatalf("证书或私钥改变后仍会删除 %v", paths)
		}
	}
	for _, name := range []string{"", "..", "../other.key", "dir/file.key"} {
		invalid := current
		invalid.KeyName = name
		if _, err := certificateDeleteNames(invalid, []CertInfo{invalid}); err == nil {
			t.Fatalf("接受了非法私钥文件名 %q", name)
		}
	}
	current.HasKey, current.KeyName, current.KeyRevision = false, "", ""
	if paths, err := certificateDeleteNames(current, []CertInfo{current}); err != nil || len(paths) != 1 {
		t.Fatalf("无独立私钥时只删除证书本身，得到 %v %v", paths, err)
	}
}
