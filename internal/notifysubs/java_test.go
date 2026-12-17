package notifysubs

import (
	"path/filepath"
	"testing"
)

func TestJavaSubscriptionRoundTrip(t *testing.T) {
	file := filepath.Join(t.TempDir(), "notify_subs.json")
	s := &Store{path: file}
	r := JavaSubscription{Host: "qa", Key: "spring:orders", Name: "orders", Minimum: 2, Grace: 120, Shortage: true, Offline: true, Recover: true, Legacy: "old", Cutover: 123}
	if err := s.Set(Data{JavaSubscriptions: []JavaSubscription{r}}); err != nil {
		t.Fatal(err)
	}
	restored := &Store{path: file}
	if err := restored.load(); err != nil {
		t.Fatal(err)
	}
	got := restored.Get()
	if len(got.JavaSubscriptions) != 1 || got.JavaSubscriptions[0] != r {
		t.Fatal(got.JavaSubscriptions)
	}
	got.JavaSubscriptions[0].Minimum = 3
	if restored.Get().JavaSubscriptions[0].Minimum != 2 {
		t.Fatal("订阅被外部修改")
	}
	restored.path = filepath.Join(file, "invalid")
	if err := restored.Set(Data{}); err == nil || len(restored.Get().JavaSubscriptions) != 1 {
		t.Fatal("写盘失败应保留原订阅")
	}
}
