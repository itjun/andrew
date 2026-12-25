package wecom

import (
	"fmt"
	mrand "math/rand/v2"
	"strings"
	"testing"
	"time"
)

// Property test for commit 2051d4e:
// NormalizeWebhook is idempotent (f(f(x)) == f(x)); FormatWatchMarkdown is deterministic
// and never panics on empty/unicode inputs; EntryFromCmdline strips secrets/flags.
func TestProp_WeComWebhookIdempotencyAndMarkdown_2051d4e(t *testing.T) {
	rng := mrand.New(mrand.NewPCG(2051, 4))
	samples := []string{
		"",
		"   ",
		"abc-123-key",
		"  https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test-key  ",
		"http://example.internal/hook",
	}
	for i := 0; i < 100; i++ {
		in := samples[rng.IntN(len(samples))]
		if rng.IntN(3) == 0 {
			in = fmt.Sprintf("  key-%d  ", rng.IntN(9999))
		}
		once := NormalizeWebhook(in)
		twice := NormalizeWebhook(once)
		if once != twice {
			t.Fatalf("trial %d: NormalizeWebhook not idempotent: f(%q)=%q, f(f)=%q", i, in, once, twice)
		}

		n := WatchNotify{
			Host:        fmt.Sprintf("主机-%d", i),
			Service:     fmt.Sprintf("svc-%d", i),
			Kind:        []string{"down", "up", "restart"}[rng.IntN(3)],
			Level:       []string{"ok", "warn", "critical", ""}[rng.IntN(4)],
			TitleSuffix: "状态变更",
			Detail:      "负载升高\n第二行",
			NotifyAt:    time.Unix(1700000000+int64(i), 0),
		}
		md1 := FormatWatchMarkdown(n)
		md2 := FormatWatchMarkdown(n)
		if md1 != md2 || strings.TrimSpace(md1) == "" {
			t.Fatalf("trial %d: FormatWatchMarkdown non-deterministic or empty", i)
		}

		secret := fmt.Sprintf("SECRET_TOKEN_%d", i)
		cmd := fmt.Sprintf("java -Ddb.password=%s -jar /opt/app/service-%d.jar --token=%s", secret, i, secret)
		entry := EntryFromCmdline(cmd)
		if strings.Contains(entry, secret) {
			t.Fatalf("trial %d: EntryFromCmdline leaked secret: %q", i, entry)
		}
	}
}
