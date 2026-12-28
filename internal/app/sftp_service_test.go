package app

import (
	"crypto/rand"
	"errors"
	"net"
	"testing"

	"andrew/internal/panelstore"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

type inMemoryCommands struct{ sftp.FileCmder }

func (h inMemoryCommands) Filecmd(r *sftp.Request) error {
	if r.Method == "Setstat" && r.AttrFlags().Permissions {
		return nil
	}
	return h.FileCmder.Filecmd(r)
}

func newTestFileService(t *testing.T) (*Files, string) {
	t.Helper()
	handlers := sftp.InMemHandler()
	handlers.FileCmd = inMemoryCommands{handlers.FileCmd}
	return newTestSFTPService(t, handlers)
}

func newTestSFTPService(t *testing.T, handlers sftp.Handlers) (*Files, string) {
	t.Helper()
	a := newBackupTestApp(t, t.TempDir())
	t.Setenv("SSH_AUTH_SOCK", "")
	key, _ := newHostLifecycleSigner(t)
	password := rand.Text()
	config := &ssh.ServerConfig{PasswordCallback: func(c ssh.ConnMetadata, b []byte) (*ssh.Permissions, error) {
		if c.User() != "qa" || string(b) != password {
			return nil, errors.New("测试主机登录失败")
		}
		return nil, nil
	}}
	config.AddHostKey(key)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.sshMgr.CloseAll(); ln.Close() })
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go serveTestSFTP(conn, config, handlers)
		}
	}()
	host, port, err := net.SplitHostPort(ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	err = a.panelStore.Replace(panelstore.State{Hosts: []panelstore.PanelHost{{Alias: "isolated", HostName: host, Port: port, User: "qa", Password: password}}})
	if err != nil {
		t.Fatal(err)
	}
	listed, err := (*Hosts)(a).ListHosts()
	if err != nil || len(listed) != 1 {
		t.Fatal(err)
	}
	return (*Files)(a), listed[0].ConnectionID
}

func serveTestSFTP(conn net.Conn, config *ssh.ServerConfig, handlers sftp.Handlers) {
	defer conn.Close()
	_, chs, reqs, err := ssh.NewServerConn(conn, config)
	if err != nil {
		return
	}
	go ssh.DiscardRequests(reqs)
	for ch := range chs {
		if ch.ChannelType() != "session" {
			ch.Reject(ssh.UnknownChannelType, "")
			continue
		}
		c, rs, err := ch.Accept()
		if err != nil {
			return
		}
		go func() {
			defer c.Close()
			for r := range rs {
				var cmd struct{ Name string }
				isSFTP := r.Type == "subsystem" && ssh.Unmarshal(r.Payload, &cmd) == nil && cmd.Name == "sftp"
				r.Reply(isSFTP, nil)
				if isSFTP {
					go ssh.DiscardRequests(rs)
					server := sftp.NewRequestServer(c, handlers)
					server.Serve()
					server.Close()
					return
				}
			}
		}()
	}
}

func requireFileSuccess(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func putTestFile(t *testing.T, sc *sftp.Client, file string, body string) {
	t.Helper()
	w, err := sc.Create(file)
	requireFileSuccess(t, err)
	_, err = w.Write([]byte(body))
	requireFileSuccess(t, err)
	requireFileSuccess(t, w.Close())
}
