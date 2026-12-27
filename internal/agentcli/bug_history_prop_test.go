package agentcli

import (
	"fmt"
	mrand "math/rand/v2"
	"reflect"
	"testing"

	"andrew/internal/sshd"
)

func genConnectOpt(r *mrand.Rand) sshd.ConnectOption {
	return sshd.ConnectOption{
		Host:          fmt.Sprintf("h-%d", r.IntN(100)),
		HostName:      fmt.Sprintf("10.0.%d.%d", r.IntN(255), 1+r.IntN(254)),
		User:          fmt.Sprintf("u%d", r.IntN(10)),
		Port:          fmt.Sprintf("%d", 22+r.IntN(1000)),
		Password:      fmt.Sprintf("pw-%d", r.IntN(1000)),
		IdentityFile:  fmt.Sprintf("/keys/id_%d", r.IntN(10)),
		IdentityFiles: []string{fmt.Sprintf("/keys/a_%d", r.IntN(10)), fmt.Sprintf("/keys/b_%d", r.IntN(10))},
		HostKeyAlgos:  fmt.Sprintf("ssh-ed25519,%d", r.IntN(5)),
		ProxyJump:     fmt.Sprintf("jump-%d", r.IntN(5)),
		ProxyCommand:  fmt.Sprintf("nc %%h %%p %d", r.IntN(5)),
		IdentityAgent: fmt.Sprintf("/tmp/agent-%d.sock", r.IntN(5)),
		ForwardAgent:  r.IntN(2) == 1,
	}
}

// 54dae9b 回归测试。相同参数复用 Client，逐项修改连接字段时必须重新创建。
func TestProp_SameConnectOptAndPoolInvalidation_54dae9b(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(54, 9))
	typ := reflect.TypeOf(sshd.ConnectOption{})

	for trial := 0; trial < 50; trial++ {
		base := genConnectOpt(rng)
		// Reflexive.
		if !sameConnectOpt(base, base) {
			t.Fatalf("trial %d: not reflexive", trial)
		}

		// Every single exported field of sshd.ConnectOption must invalidate sameConnectOpt and Pool cache.
		opt := base
		pool := NewPool(sshd.NewManager(), func(string) (sshd.ConnectOption, error) { return opt, nil })
		c0, _, err := pool.Resolve(base.Host)
		if err != nil {
			t.Fatalf("trial %d: initial Resolve failed: %v", trial, err)
		}
		c0Again, _, err := pool.Resolve(base.Host)
		if err != nil || c0Again != c0 {
			t.Fatalf("trial %d: identical opt did not reuse cached client", trial)
		}

		for fi := 0; fi < typ.NumField(); fi++ {
			f := typ.Field(fi)
			if !f.IsExported() {
				continue
			}
			mut := base
			mut.IdentityFiles = append([]string(nil), base.IdentityFiles...)
			v := reflect.ValueOf(&mut).Elem().Field(fi)
			switch v.Kind() {
			case reflect.String:
				v.SetString(v.String() + "-mut")
			case reflect.Bool:
				v.SetBool(!v.Bool())
			case reflect.Chan:
				v.Set(reflect.ValueOf(make(chan struct{})))
			case reflect.Slice:
				v.Set(reflect.Append(v, reflect.ValueOf("/keys/extra")))
			case reflect.Func:
				// Function callbacks (e.g. HostKeyCheck) are not comparable in Go.
				continue
			default:
				t.Fatalf("unhandled field kind %s on sshd.ConnectOption.%s — update sameConnectOpt and test", v.Kind(), f.Name)
			}

			if sameConnectOpt(base, mut) || sameConnectOpt(mut, base) {
				t.Fatalf("trial %d: mutating ConnectOption.%s was NOT detected by sameConnectOpt", trial, f.Name)
			}
			opt = mut
			c1, _, err := pool.Resolve(base.Host)
			if err != nil {
				t.Fatalf("trial %d (%s): Resolve failed: %v", trial, f.Name, err)
			}
			if c1 == c0 {
				t.Fatalf("trial %d: mutating ConnectOption.%s returned stale cached *Client", trial, f.Name)
			}
			// Restore base for next field mutation check.
			opt = base
			c0, _, err = pool.Resolve(base.Host)
			if err != nil || c0 == c1 {
				t.Fatalf("trial %d (%s): restoring original options failed: %v", trial, f.Name, err)
			}
		}
	}
}
