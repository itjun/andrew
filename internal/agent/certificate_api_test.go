package agent

import (
	"bytes"
	"context"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"andrew/internal/monitor"
)

type certDirectory struct {
	t       *testing.T
	dir     string
	handler http.Handler
}

func newCertDirectory(t *testing.T) certDirectory {
	t.Helper()
	dir := t.TempDir()
	server := &Server{certDir: dir, store: &Store{}}
	return certDirectory{t, dir, server.Handler()}
}

func (d certDirectory) write(name string, data []byte) {
	t := d.t
	t.Helper()
	path := filepath.Join(d.dir, name)
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	when := time.Unix(1760000000, 0)
	if err := os.Chtimes(path, when, when); err != nil {
		t.Fatal(err)
	}
}

func (d certDirectory) check(name string, want []byte) {
	t := d.t
	t.Helper()
	got, err := os.ReadFile(filepath.Join(d.dir, name))
	if want == nil && os.IsNotExist(err) {
		return
	}
	if err != nil || want == nil || !bytes.Equal(got, want) {
		t.Fatalf("%s 内容或存在状态不符合预期: %v", name, err)
	}
}

func (d certDirectory) list(name string) monitor.CertInfo {
	t := d.t
	t.Helper()
	rec := httptest.NewRecorder()
	d.handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/collect/certs", nil))
	var result monitor.CertListResult
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &result) != nil || !result.Installed {
		t.Fatalf("读取证书: %d %s", rec.Code, rec.Body)
	}
	for i, row := range result.Certs {
		if i > 0 && result.Certs[i-1].Name >= row.Name {
			t.Fatal("证书应按文件名排列")
		}
	}
	for _, row := range result.Certs {
		if row.Name == name {
			info, err := os.Stat(filepath.Join(d.dir, name))
			if err != nil || row.Size != info.Size() || row.Mtime != info.ModTime().Unix() {
				t.Fatalf("%s 列表中的文件信息与实际文件不符: %v", name, err)
			}
			return row
		}
	}
	t.Fatalf("未找到 %s: %+v", name, result)
	return monitor.CertInfo{}
}

func (d certDirectory) remove(row monitor.CertInfo, expect int) {
	t := d.t
	t.Helper()
	body, err := json.Marshal(row)
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	d.handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/op/delete-certificate", bytes.NewReader(body)))
	if rec.Code != expect {
		t.Fatalf("删除 %s: %d，预期 %d %s", row.Name, rec.Code, expect, rec.Body)
	}
}

func TestCertificateDeleteHTTP(t *testing.T) {
	// 使用 Go 测试服务器自己的临时凭据，所有读写都限制在临时目录。
	fixture := httptest.NewTLSServer(http.NotFoundHandler())
	defer fixture.Close()
	keyDER, err := x509.MarshalPKCS8PrivateKey(fixture.TLS.Certificates[0].PrivateKey)
	if err != nil {
		t.Fatal(err)
	}
	crt := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: fixture.Certificate().Raw})
	key := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER})

	d := newCertDirectory(t)
	d.write("privkey.pem", key)
	d.write("cert.pem", crt)
	one := d.list("cert.pem")
	if one.IsKeyShared || one.KeyRevision == "" || one.Revision == "" {
		t.Fatalf("缺少可复核的配对版本: %+v", one)
	}
	// 保持文件大小、时间与名字不变。
	newKey := bytes.Clone(key)
	newKey[len(newKey)-1] = ' '
	d.write("privkey.pem", newKey)
	d.remove(one, http.StatusConflict)
	d.check("cert.pem", crt)
	d.check("privkey.pem", newKey)
	d.write("privkey.pem", key)
	one = d.list("cert.pem")
	d.write("fullchain.pem", crt)
	d.remove(one, http.StatusConflict)
	both := d.list("cert.pem")
	if !both.IsKeyShared || both.KeyName != "privkey.pem" {
		t.Fatalf("应显示共用私钥: %+v", both)
	}
	d.remove(both, http.StatusOK)
	d.check("cert.pem", nil)
	d.check("privkey.pem", key)
	d.check("fullchain.pem", crt)
	last := d.list("fullchain.pem")
	legacy := last
	legacy.KeyRevision = ""
	d.remove(legacy, http.StatusConflict)
	last.DaysLeft--
	d.remove(last, http.StatusOK)
	d.check("privkey.pem", nil)
	d.check("fullchain.pem", nil)

	t.Run("证书同大小同时间替换", func(t *testing.T) {
		d := newCertDirectory(t)
		d.write("site.pem", crt)
		row := d.list("site.pem")
		changed := bytes.Clone(crt)
		changed[len(changed)-1] = ' '
		d.write("site.pem", changed)
		d.remove(row, http.StatusConflict)
		d.check("site.pem", changed)
	})
	t.Run("同名私钥内容不匹配", func(t *testing.T) {
		d := newCertDirectory(t)
		d.write("broken.pem", crt)
		d.write("broken.key", []byte("invalid key"))
		d.remove(d.list("broken.pem"), http.StatusConflict)
		d.check("broken.pem", crt)
		d.check("broken.key", []byte("invalid key"))
	})
	t.Run("私钥改成符号链接", func(t *testing.T) {
		d := newCertDirectory(t)
		d.write("link.pem", crt)
		d.write("link.key", key)
		row := d.list("link.pem")
		keyFile := filepath.Join(d.dir, "link.key")
		if err := os.Rename(keyFile, keyFile+".saved"); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink("link.key.saved", keyFile); err != nil {
			t.Skipf("无法创建测试用链接: %v", err)
		}
		d.remove(row, http.StatusConflict)
		d.check("link.pem", crt)
		d.check("link.key", key)
		d.check("link.key.saved", key)
	})
	t.Run("独立组合文件", func(t *testing.T) {
		d := newCertDirectory(t)
		d.write("combined.pem", bytes.Join([][]byte{crt, key}, nil))
		row := d.list("combined.pem")
		if row.HasKey {
			t.Fatal("组合文件不应关联其他私钥")
		}
		d.remove(row, http.StatusOK)
		d.check("combined.pem", nil)
	})
	t.Run("另一张证书暂时无法解析", func(t *testing.T) {
		d := newCertDirectory(t)
		d.write("multi.key", key)
		d.write("multi.pem", crt)
		row := d.list("multi.pem")
		d.write("multi.crt", []byte("partial"))
		d.remove(row, http.StatusConflict)
		d.check("multi.pem", crt)
		d.remove(d.list("multi.pem"), http.StatusOK)
		d.check("multi.key", key)
		d.check("multi.crt", []byte("partial"))
	})
	t.Run("组合文件同时用作另一张证书的私钥", func(t *testing.T) {
		d := newCertDirectory(t)
		combined := bytes.Join([][]byte{crt, key}, nil)
		d.write("both.key", combined)
		d.write("both.pem", crt)
		d.remove(d.list("both.key"), http.StatusConflict)
		d.remove(d.list("both.pem"), http.StatusOK)
		d.check("both.key", combined)
		d.remove(d.list("both.key"), http.StatusOK)
		d.check("both.key", nil)
	})
	t.Run("不同文件名的证书仍使用同一把私钥", func(t *testing.T) {
		d := newCertDirectory(t)
		d.write("site.key", key)
		d.write("site.pem", crt)
		one := d.list("site.pem")
		d.write("other.crt", crt)
		d.remove(one, http.StatusConflict)
		shared := d.list("site.pem")
		if !shared.IsKeyShared {
			t.Fatal("别名不同但公钥相同，且另一份没有自己的私钥，应保留原私钥")
		}
		d.remove(shared, http.StatusOK)
		d.check("site.key", key)
		d.check("other.crt", crt)
	})
	t.Run("另一张证书通过链接共用私钥", func(t *testing.T) {
		d := newCertDirectory(t)
		d.write("site.key", key)
		d.write("site.pem", crt)
		one := d.list("site.pem")
		d.write("alias.crt", []byte("partial"))
		if err := os.Symlink("site.key", filepath.Join(d.dir, "alias.key")); err != nil {
			t.Skipf("无法创建测试用链接: %v", err)
		}
		d.remove(one, http.StatusConflict)
		d.write("alias.crt", crt)
		shared := d.list("site.pem")
		if !shared.IsKeyShared {
			t.Fatal("指向配对私钥的链接也要保留")
		}
		d.remove(shared, http.StatusOK)
		d.check("site.pem", nil)
		d.check("site.key", key)
		d.check("alias.crt", crt)
		d.check("alias.key", key)
	})
	t.Run("取消请求后不执行删除", func(t *testing.T) {
		d := newCertDirectory(t)
		d.write("cancel.crt", crt)
		body, err := json.Marshal(d.list("cancel.crt"))
		if err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		req := httptest.NewRequestWithContext(ctx, http.MethodPost, "/op/delete-certificate", bytes.NewReader(body))
		res := httptest.NewRecorder()
		d.handler.ServeHTTP(res, req)
		if res.Code == http.StatusOK {
			t.Fatal("已取消的请求返回成功")
		}
		d.check("cancel.crt", crt)
	})
}
