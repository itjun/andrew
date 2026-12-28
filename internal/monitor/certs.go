package monitor

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

// CertDir 统一证书目录：所有主机的证书（证书 + 私钥）都放在这里
const CertDir = "/etc/nginx/cert"

// CertInfo 单张证书的识别结果（参考 Andrew 证书列表字段）
type CertInfo struct {
	subjectCN   string   // 使用者 CN，仅解析过程内部使用，不序列化
	issuerCN    string   // 颁发者 CN，仅解析过程内部使用，不序列化
	publicKey   string   // 仅在 Agent 内识别不同文件名下的共用私钥
	isCombined  bool     // 同一份 PEM 内含有私钥
	isKeyInUse  bool     // 组合 PEM 本身也被其他证书当作私钥使用
	Name        string   `json:"name"`       // 证书文件名
	Domains     []string `json:"domains"`    // CN + SAN 域名（去重）
	Issuer      string   `json:"issuer"`     // 颁发者（CN 优先，回退 O）
	NotAfter    int64    `json:"notAfter"`   // 到期时间（Unix 秒）
	DaysLeft    int      `json:"daysLeft"`   // 剩余天数（负数 = 已过期）
	SelfSigned  bool     `json:"selfSigned"` // 颁发者 == 使用者 视为自签名
	HasKey      bool     `json:"hasKey"`     // 同名 .key 是否存在
	KeyName     string   `json:"keyName"`    // 匹配到的私钥文件名
	Revision    string   `json:"revision"`
	KeyRevision string   `json:"keyRevision"`
	IsKeyShared bool     `json:"isKeyShared"`
	Size        int64    `json:"size"`  // 证书文件大小（字节）
	Mtime       int64    `json:"mtime"` // 文件修改时间（Unix 秒）
}

// CertListResult /etc/nginx/cert 的整体识别结果
type CertListResult struct {
	Installed bool       `json:"installed"` // 目录是否存在
	NoOpenssl bool       `json:"noOpenssl"` // 远程缺少 openssl，无法解析证书内容
	Certs     []CertInfo `json:"certs"`
	// UnparsedCerts 不是私钥、但 openssl 没解析出证书的文件数。不进证书页 JSON。
	UnparsedCerts int `json:"-"`
}

var ErrCertificateChanged = errors.New("证书或配对信息已变化，请重新确认删除。")

// ReadCertificates 与删除操作使用同一套文件读取和配对逻辑，私钥内容不离开 Agent。
func ReadCertificates(ctx context.Context, dir string) (CertListResult, error) {
	root, err := os.OpenRoot(dir)
	if os.IsNotExist(err) {
		return CertListResult{}, nil
	}
	if err != nil {
		return CertListResult{}, err
	}
	defer root.Close()
	return listCertificates(ctx, root)
}

func certFile(root *os.Root, name string) ([]byte, CertInfo, error) {
	info, err := root.Lstat(name)
	const maxSize = 8 << 20
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxSize {
		return nil, CertInfo{}, ErrCertificateChanged
	}
	f, err := root.Open(name)
	if err != nil {
		return nil, CertInfo{}, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxSize+1))
	if err != nil {
		return nil, CertInfo{}, err
	}
	latest, err := f.Stat()
	if err != nil || !os.SameFile(info, latest) || int64(len(data)) != info.Size() ||
		!info.ModTime().Equal(latest.ModTime()) || latest.Size() != info.Size() {
		return nil, CertInfo{}, ErrCertificateChanged
	}
	version := fmt.Sprintf("%x:%d", sha256.Sum256(data), info.ModTime().UnixNano())
	return data, CertInfo{Name: name, Size: info.Size(), Mtime: info.ModTime().Unix(), Revision: version}, nil
}

func listCertificates(ctx context.Context, root *os.Root) (CertListResult, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	result := CertListResult{Installed: true}
	openssl, err := exec.LookPath("openssl")
	if err != nil {
		result.NoOpenssl = true
		return result, nil
	}
	entries, err := fs.ReadDir(root.FS(), ".")
	if err != nil {
		return CertListResult{}, err
	}
	now := time.Now()
	files := make(map[string]string, len(entries))
	linked := map[string]bool{}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return CertListResult{}, err
		}
		name := entry.Name()
		if !entry.Type().IsRegular() {
			if entry.Type()&fs.ModeSymlink != 0 {
				// 只读取链接指向的名字。即使另一张证书尚未写完，也要保留它引用的私钥。
				files[name] = ""
				target, err := root.Readlink(name)
				if err != nil {
					return CertListResult{}, ErrCertificateChanged
				}
				if !filepath.IsAbs(target) {
					target = filepath.Join(root.Name(), target)
				}
				if filepath.Dir(target) == filepath.Clean(root.Name()) {
					linked[filepath.Base(target)] = true
				}
			}
			continue
		}
		data, row, err := certFile(root, name)
		if err == nil {
			files[name] = row.Revision
			// 避免为纯私钥启动 openssl。组合 PEM 中的证书仍应列出。
			if !certFileIsKey(name) || bytes.Contains(data, []byte("CERTIFICATE-----")) {
				cmd := exec.CommandContext(ctx, openssl, "x509", "-noout", "-text", "-pubkey")
				cmd.Stdin = bytes.NewReader(data)
				if out, err := cmd.Output(); err == nil {
					row.isCombined = bytes.Contains(data, []byte("PRIVATE KEY-----"))
					if block, _ := pem.Decode(out); block != nil && block.Type == "PUBLIC KEY" {
						row.publicKey = string(block.Bytes)
					}
					row.parseCertificateText(string(out), now)
				} else if ctx.Err() != nil {
					return CertListResult{}, ctx.Err()
				} else if _, isUnparsed := err.(*exec.ExitError); !isUnparsed {
					return CertListResult{}, fmt.Errorf("读取证书 %s 失败: %w", name, err)
				}
			}
		} else {
			// 不能读取的文件也可能是配对私钥，缺少版本时不能确认删除。
			files[name] = ""
		}
		if row.NotAfter > 0 {
			result.Certs = append(result.Certs, row)
		} else if !certFileIsKey(name) {
			result.UnparsedCerts++
		}
	}
	pairCertificates(result.Certs, files, linked)
	return result, nil
}

func pairCertificates(certs []CertInfo, files map[string]string, linked map[string]bool) {
	// 按目录中的候选文件计数。另一份证书暂时不完整时也保留共用的私钥。
	refs := map[string]int{}
	pairs := make(map[string]string)
	for name := range files {
		stem := strings.TrimSuffix(name, filepath.Ext(name))
		if stem == "" {
			stem = name
		}
		key := stem + ".key"
		if _, ok := files[key]; !ok && (stem == "fullchain" || stem == "cert") {
			key = "privkey.pem"
		}
		if _, ok := files[key]; ok && key != name {
			pairs[name] = key
			refs[key]++
		}
	}
	// 另一张证书可能使用不同文件名。它没有自己的私钥时，保留公钥相同的配对文件。
	unpaired := make(map[string]bool)
	for i := range certs {
		row := &certs[i]
		if refs[row.Name] > 0 {
			row.isKeyInUse = true
			refs[row.Name]++
		}
		if key, ok := pairs[row.Name]; ok {
			row.HasKey, row.KeyName, row.KeyRevision = true, key, files[key]
		}
		if row.KeyRevision == "" && !row.isCombined && row.publicKey != "" {
			unpaired[row.publicKey] = true
		}
	}
	for i := range certs {
		row := &certs[i]
		row.IsKeyShared = row.HasKey && (refs[row.KeyName] > 1 || linked[row.KeyName] || unpaired[row.publicKey])
		if row.isCombined && (linked[row.Name] || unpaired[row.publicKey]) {
			row.isKeyInUse = true
		}
	}
}

func (ci *CertInfo) parseCertificateText(text string, now time.Time) {
	for line := range strings.SplitSeq(text, "\n") {
		ci.parseTextLine(line)
	}
	ci.SelfSigned = ci.issuerCN != "" && ci.issuerCN == ci.subjectCN
	ci.DaysLeft = int(time.Unix(ci.NotAfter, 0).Sub(now).Hours() / 24)
}

func (ci CertInfo) CanReviewDeletion() bool {
	return ci.Revision != "" && (!ci.HasKey || ci.KeyRevision != "")
}

func certificateDeleteNames(reviewed CertInfo, current []CertInfo) ([]string, error) {
	if !reviewed.CanReviewDeletion() {
		return nil, ErrCertificateChanged
	}
	for _, cert := range current {
		if cert.Name != reviewed.Name {
			continue
		}
		// 剩余天数随时钟变化，核对实际到期时间、文件版本及配对信息。
		if cert.isKeyInUse || !filepath.IsLocal(cert.Name) || filepath.Base(cert.Name) != cert.Name || cert.Name == "." ||
			cert.Revision != reviewed.Revision || cert.Mtime != reviewed.Mtime || cert.Size != reviewed.Size ||
			cert.NotAfter != reviewed.NotAfter || cert.Issuer != reviewed.Issuer || cert.SelfSigned != reviewed.SelfSigned ||
			!slices.Equal(cert.Domains, reviewed.Domains) || cert.HasKey != reviewed.HasKey || cert.KeyName != reviewed.KeyName ||
			cert.KeyRevision != reviewed.KeyRevision || cert.IsKeyShared != reviewed.IsKeyShared {
			break
		}
		if !cert.HasKey || cert.IsKeyShared {
			return []string{cert.Name}, nil
		}
		if !filepath.IsLocal(cert.KeyName) || filepath.Base(cert.KeyName) != cert.KeyName || cert.KeyName == "." || cert.KeyName == cert.Name {
			break
		}
		return []string{cert.Name, cert.KeyName}, nil
	}
	return nil, ErrCertificateChanged
}

// RemoveCertificate 只接受已查阅的证书记录。扫描期间目录有增删，或任一文件发生变化，均要求重新确认。
func RemoveCertificate(ctx context.Context, dir string, reviewed CertInfo) ([]string, error) {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, ErrCertificateChanged
	}
	defer root.Close()
	before, err := root.Stat(".")
	if err != nil {
		return nil, err
	}
	current, err := listCertificates(ctx, root)
	if err != nil {
		return nil, err
	}
	names, err := certificateDeleteNames(reviewed, current.Certs)
	if err != nil {
		return nil, err
	}
	certData, cert, err := certFile(root, reviewed.Name)
	if err != nil || cert.Revision != reviewed.Revision {
		return nil, ErrCertificateChanged
	}
	if reviewed.HasKey {
		keyData, key, err := certFile(root, reviewed.KeyName)
		if err != nil || key.Revision != reviewed.KeyRevision {
			return nil, ErrCertificateChanged
		}
		if !reviewed.IsKeyShared {
			if _, err := tls.X509KeyPair(certData, keyData); err != nil {
				return nil, ErrCertificateChanged
			}
		}
	}
	after, err := os.Lstat(dir)
	if err != nil || !os.SameFile(before, after) || !after.ModTime().Equal(before.ModTime()) {
		return nil, ErrCertificateChanged
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	for _, name := range names {
		if err := root.Remove(name); err != nil {
			return nil, fmt.Errorf("删除 %s 失败: %w", name, err)
		}
	}
	return names, nil
}

// certFileIsKey 私钥文件。解析失败的证书不能算成私钥，否则会把「解析不出」当成证书已删除。
func certFileIsKey(name string) bool {
	n := strings.ToLower(strings.TrimSpace(name))
	return strings.HasSuffix(n, ".key") || n == "privkey.pem"
}

var (
	certDomainPattern = regexp.MustCompile(`DNS:([^,\s]+)`)
	certCNPattern     = regexp.MustCompile(`(?:^|[/,\s])CN\s*=\s*("[^"]*"|[^,/]+)`)
	certOrgPattern    = regexp.MustCompile(`(?:^|[/,\s])O\s*=\s*("[^"]*"|[^,/]+)`)
)

// parseTextLine 从 openssl x509 -text 的输出行中提取证书字段
func (ci *CertInfo) parseTextLine(line string) {
	l := strings.TrimSpace(line)
	switch {
	case strings.HasPrefix(l, "Subject:"):
		ci.subjectCN = dnValue(strings.TrimPrefix(l, "Subject:"), certCNPattern)
		ci.Domains = appendUnique(ci.Domains, ci.subjectCN)
	case strings.HasPrefix(l, "Issuer:"):
		issuer := strings.TrimPrefix(l, "Issuer:")
		ci.issuerCN = dnValue(issuer, certCNPattern)
		ci.Issuer = ci.issuerCN
		if ci.Issuer == "" {
			ci.Issuer = dnValue(issuer, certOrgPattern)
		}
	case strings.HasPrefix(l, "Not After :"):
		if t, err := time.Parse("Jan 2 15:04:05 2006 MST", strings.TrimSpace(strings.TrimPrefix(l, "Not After :"))); err == nil {
			ci.NotAfter = t.Unix()
		}
	}
	// SAN 行形如 "DNS:example.com, DNS:*.example.com"（可能带 IP Address 等其他条目）
	if strings.Contains(l, "DNS:") {
		for _, m := range certDomainPattern.FindAllStringSubmatch(l, -1) {
			ci.Domains = appendUnique(ci.Domains, m[1])
		}
	}
}

// dnValue 从 DN 串中取指定键的值
// 兼容三种 openssl 格式：/C=US/CN=foo（1.0）、C = US, CN = foo（1.1+）、C=US, CN=foo（3.x）
func dnValue(dn string, pattern *regexp.Regexp) string {
	m := pattern.FindStringSubmatch(dn)
	if m == nil {
		return ""
	}
	return strings.Trim(strings.TrimSpace(m[1]), `"`)
}

func appendUnique(list []string, v string) []string {
	if v == "" {
		return list
	}
	for _, x := range list {
		if x == v {
			return list
		}
	}
	return append(list, v)
}
