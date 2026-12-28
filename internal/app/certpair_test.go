package app

import (
	"bytes"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"os"
	"path"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"andrew/internal/monitor"
)

// 生成测试用自签名证书和私钥 PEM 文件
func writeTestCertPair(t *testing.T, dir string, cn string) (certPath, keyPath string) {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: cn},
		DNSNames:     []string{cn, "www." + cn},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(90 * 24 * time.Hour),
	}
	der, err := x509.CreateCertificate(rand.Reader, &tmpl, &tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	certPath = filepath.Join(dir, cn+".pem")
	keyPath = filepath.Join(dir, cn+".key")
	os.WriteFile(certPath, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0600)
	os.WriteFile(keyPath, pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)}), 0600)
	return
}

func TestCheckCertPairMatch(t *testing.T) {
	dir := t.TempDir()
	certPath, keyPath := writeTestCertPair(t, dir, "example.com")
	s := &Certs{}

	// 顺序打乱也应正确识别
	res, err := s.CheckCertPair([]string{keyPath, certPath})
	if err != nil {
		t.Fatalf("配对校验失败: %v", err)
	}
	if res.CertPath != certPath || res.KeyPath != keyPath {
		t.Errorf("证书/私钥识别错误: cert=%s key=%s", res.CertPath, res.KeyPath)
	}
	if len(res.Domains) != 2 || res.Domains[0] != "example.com" || res.Domains[1] != "www.example.com" {
		t.Errorf("域名解析错误: %v", res.Domains)
	}
	if !res.SelfSigned {
		t.Error("自签名证书应判定 SelfSigned=true")
	}
	if res.DaysLeft < 89 || res.DaysLeft > 90 {
		t.Errorf("剩余天数异常: %d", res.DaysLeft)
	}
}

func TestCheckCertPairMismatch(t *testing.T) {
	dir := t.TempDir()
	cert1, key1 := writeTestCertPair(t, dir, "a.com")
	_, key2 := writeTestCertPair(t, dir, "b.com")
	s := &Certs{}

	if _, err := s.CheckCertPair([]string{cert1, key2}); err == nil {
		t.Fatal("不匹配的私钥不应通过校验")
	}
	// 只传证书不传私钥
	if _, err := s.CheckCertPair([]string{cert1}); err == nil {
		t.Fatal("缺少私钥不应通过校验")
	}
	// 只传私钥
	if _, err := s.CheckCertPair([]string{key1}); err == nil {
		t.Fatal("缺少证书不应通过校验")
	}
}

func TestCertPairRequiresDistinctDestinations(t *testing.T) {
	crt, key := writeTestCertPair(t, t.TempDir(), "site.invalid")
	other := filepath.Join(t.TempDir(), filepath.Base(crt))
	requireFileSuccess(t, os.Rename(key, other))
	if _, err := (&Certs{}).CheckCertPair([]string{crt, other}); err == nil {
		t.Fatal("两个文件会覆盖同一路径，不能通过校验")
	}
}

func TestUploadReviewedCertPair(t *testing.T) {
	for _, scenario := range []string{"pair", "combined", "replaced", "invalid", "directory", "rollback"} {
		t.Run(scenario, func(t *testing.T) {
			crt, key := writeTestCertPair(t, t.TempDir(), "site.invalid")
			certBytes, err := os.ReadFile(crt)
			requireFileSuccess(t, err)
			keyBytes, err := os.ReadFile(key)
			requireFileSuccess(t, err)
			if scenario == "combined" {
				certBytes = append(certBytes, keyBytes...)
				keyBytes = certBytes
				key = crt
				requireFileSuccess(t, os.WriteFile(crt, certBytes, 0600))
			}
			rc := path.Join(monitor.CertDir, filepath.Base(crt))
			rk := path.Join(monitor.CertDir, filepath.Base(key))
			var failRenameTo string
			if scenario == "rollback" {
				failRenameTo = rk
			}
			files, id := newCertTestService(t, &certTestFS{failRenameTo: failRenameTo})
			s := (*Certs)(files)
			pair, err := s.CheckCertPair([]string{key, crt})
			requireFileSuccess(t, err)
			sc, err := files.openTarget("isolated", id)
			requireFileSuccess(t, err)
			defer sc.Close()
			requireFileSuccess(t, sc.MkdirAll(monitor.CertDir))
			putTestFile(t, sc, rc, "old cert")
			if scenario == "directory" {
				requireFileSuccess(t, sc.Mkdir(rk))
			} else if rc != rk {
				putTestFile(t, sc, rk, "old key")
			}
			if scenario == "replaced" {
				// 新文件依然可以配对，只有核对内容才能识别。
				requireFileSuccess(t, os.WriteFile(key, append(keyBytes, '\n'), 0600))
			}
			if scenario == "invalid" {
				requireFileSuccess(t, os.WriteFile(key, []byte("incomplete"), 0600))
			}
			err = s.UploadCertPair("isolated", pair.CertPath, pair.KeyPath, pair.Revision, id)
			if (scenario == "invalid" || scenario == "replaced") && (err == nil || !strings.Contains(err.Error(), "重新校验")) {
				t.Fatalf("源内容变化后应使旧校验失效: %v", err)
			}
			if scenario == "pair" || scenario == "combined" {
				requireFileSuccess(t, err)
			} else {
				if err == nil {
					t.Fatal("未拦截不安全的上传")
				}
				certBytes, keyBytes = []byte("old cert"), []byte("old key")
			}
			check := func(name string, expected []byte) {
				t.Helper()
				actual, _, err := readRemoteFileBytes(sc, name, maxTextPreviewBytes)
				requireFileSuccess(t, err)
				if !bytes.Equal(expected, actual) {
					t.Fatalf("%s 内容不符", name)
				}
			}
			check(rc, certBytes)
			if scenario != "directory" {
				check(rk, keyBytes)
			}
			list, err := sc.ReadDir(monitor.CertDir)
			requireFileSuccess(t, err)
			for _, entry := range list {
				p := path.Join(monitor.CertDir, entry.Name())
				if p != rc && p != rk {
					t.Fatalf("残留临时文件 %q", p)
				}
			}
		})
	}
}
