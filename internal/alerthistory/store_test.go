package alerthistory

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestRetiredChecksAreHiddenFromHistoryAndUnreadCount(t *testing.T) {
	path := filepath.Join(t.TempDir(), historyFile)
	data := []byte(`[
		{"id":"check","host":"巡检","kind":"inspect:check"},
		{"id":"menu","host":"菜单检查","kind":"menu:check"},
		{"id":"cpu","host":"h1","kind":"cpu"},
		{"id":"cert","host":"h2","kind":"cert","read":true}
	]`)
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	s := &Store{path: path}
	if err := s.load(); err != nil {
		t.Fatal(err)
	}
	if got := s.List(1); len(got) != 1 || got[0].ID != "cpu" {
		t.Fatalf("List(1) = %+v", got)
	}
	if got := s.List(0); len(got) != 2 || got[1].ID != "cert" {
		t.Fatalf("List(0) = %+v", got)
	}
	if got := s.ListByHost("巡检", 0); len(got) != 0 {
		t.Fatalf("ListByHost(巡检) = %+v", got)
	}
	if got := s.UnreadCount(); got != 1 {
		t.Fatalf("UnreadCount = %d, want 1", got)
	}
	saved, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(saved, data) {
		t.Fatal("reading history changed the original file")
	}
}

func TestStoreAppendCapAndRead(t *testing.T) {
	dir := t.TempDir()
	// NewStore 用 UserConfigDir；这里直接构造指向临时文件
	s := &Store{
		path:   filepath.Join(dir, "alert_history.json"),
		events: nil,
	}

	for i := 0; i < 5; i++ {
		_, err := s.Append(Event{
			Host:  "h1",
			Kind:  "cpu",
			State: "down",
			Title: "t",
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	if got := s.UnreadCount(); got != 5 {
		t.Fatalf("UnreadCount=%d want 5", got)
	}
	list := s.List(2)
	if len(list) != 2 {
		t.Fatalf("List(2) len=%d", len(list))
	}
	if err := s.MarkRead(list[0].ID); err != nil {
		t.Fatal(err)
	}
	if got := s.UnreadCount(); got != 4 {
		t.Fatalf("after MarkRead UnreadCount=%d want 4", got)
	}
	if err := s.MarkAllRead("h1"); err != nil {
		t.Fatal(err)
	}
	if got := s.UnreadCount(); got != 0 {
		t.Fatalf("after MarkAllRead UnreadCount=%d want 0", got)
	}

	// 重新加载
	s2 := &Store{path: s.path}
	if err := s2.load(); err != nil {
		t.Fatal(err)
	}
	if len(s2.events) != 5 {
		t.Fatalf("reload len=%d", len(s2.events))
	}
	_ = os.Remove(s.path)
}

func TestAppendIncidentDefaultsToOwnID(t *testing.T) {
	s := &Store{path: filepath.Join(t.TempDir(), historyFile)}
	down, err := s.Append(Event{Host: "h", Kind: "cpu", State: "down", Value: " 93.4% "})
	if err != nil {
		t.Fatal(err)
	}
	if down.IncidentID != down.ID || down.Value != "93.4%" || down.Channels == nil {
		t.Fatalf("down=%#v", down)
	}
	up, err := s.Append(Event{Host: "h", Kind: "cpu", State: "up", IncidentID: down.ID})
	if err != nil {
		t.Fatal(err)
	}
	if up.IncidentID != down.ID {
		t.Fatalf("up incident=%q want %q", up.IncidentID, down.ID)
	}
}

func TestStoreMaxEvents(t *testing.T) {
	dir := t.TempDir()
	s := &Store{path: filepath.Join(dir, "alert_history.json")}
	old := maxEvents
	// 用真实常量测：追加超过上限后长度封顶
	for i := 0; i < maxEvents+10; i++ {
		_, err := s.Append(Event{Host: "h", Kind: "mem", State: "down", Title: "x"})
		if err != nil {
			t.Fatal(err)
		}
	}
	if len(s.events) != old {
		t.Fatalf("len=%d want %d", len(s.events), old)
	}
}

func TestStoreDelete(t *testing.T) {
	s := &Store{path: filepath.Join(t.TempDir(), "alert_history.json")}
	var ids []string
	for i := 0; i < 3; i++ {
		e, err := s.Append(Event{Host: "本机", Kind: "disk", State: "down"})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, e.ID)
	}
	n, err := s.Delete([]string{ids[0], ids[2], "不存在", ""})
	if err != nil || n != 2 {
		t.Fatalf("Delete = %d, %v；期望删除 2 条", n, err)
	}
	left := s.List(0)
	if len(left) != 1 || left[0].ID != ids[1] {
		t.Fatalf("剩余事件不符: %+v", left)
	}
	reloaded := &Store{path: s.path}
	if err := reloaded.load(); err != nil || len(reloaded.events) != 1 {
		t.Fatalf("删除未落盘: %v %d", err, len(reloaded.events))
	}
	if n, _ := s.Delete(nil); n != 0 {
		t.Fatalf("空列表应删除 0 条，实际 %d", n)
	}
}

func TestMarkReadBatchPersistsOnlySelectedEvents(t *testing.T) {
	path := filepath.Join(t.TempDir(), historyFile)
	s := &Store{path: path, events: []Event{
		{ID: "new", Host: "h1", Kind: "cpu"},
		{ID: "down", Host: "h1", Kind: "cpu"},
		{ID: "up", Host: "h1", Kind: "cpu", IncidentID: "down"},
		{ID: "other", Host: "h1", Kind: "mem"},
		{ID: "read", Host: "h2", Kind: "cpu", Read: true},
	}}
	if err := s.MarkReadBatch([]string{" down ", "down", "up", "read"}); err != nil {
		t.Fatal(err)
	}
	reloaded := &Store{path: path}
	if err := reloaded.load(); err != nil {
		t.Fatal(err)
	}
	for _, store := range []*Store{s, reloaded} {
		if store.UnreadCount() != 2 || len(store.events) != 5 || store.events[0].Read ||
			!store.events[1].Read || !store.events[2].Read || store.events[3].Read {
			t.Fatalf("unexpected read state: %+v", store.events)
		}
	}
	// 列表可能在提交前被其他窗口清理。其余有效 ID 仍需落盘，并向调用方报告缺失。
	if err := s.MarkReadBatch([]string{"missing", "other", "missing"}); err == nil {
		t.Fatal("expected missing ID error")
	}
	if err := reloaded.load(); err != nil || reloaded.UnreadCount() != 1 || reloaded.events[0].Read {
		t.Fatalf("valid targets not saved independently: %v %+v", err, reloaded.events)
	}
}

func TestMarkReadBatchDoesNotPublishFailedWrites(t *testing.T) {
	s := &Store{path: t.TempDir(), events: []Event{{ID: "a"}, {ID: "b"}, {ID: "seen", Read: true}}}
	if err := s.MarkReadBatch(nil); err != nil {
		t.Fatal(err)
	}
	if err := s.MarkReadBatch([]string{"seen", "seen"}); err != nil {
		t.Fatal("already read IDs must not trigger a write", err)
	}
	if err := s.MarkReadBatch([]string{"a", " "}); err == nil || s.UnreadCount() != 2 {
		t.Fatal("invalid ID accepted")
	}
	if err := s.MarkReadBatch([]string{"a", "b"}); err == nil || s.UnreadCount() != 2 {
		t.Fatal("failed write must leave unread state intact")
	}
	s.path = filepath.Join(s.path, historyFile)
	if err := s.MarkReadBatch([]string{"a", "b"}); err != nil || s.UnreadCount() != 0 {
		t.Fatalf("retry: %v, %d unread", err, s.UnreadCount())
	}
}

func TestHistoryWriteFailurePreservesVisibleList(t *testing.T) {
	for _, action := range []string{"append", "delete", "clear", "mark-all"} {
		t.Run(action, func(t *testing.T) {
			dir := t.TempDir()
			// 把目标设为已有目录。模拟写临时文件成功、替换正式文件失败。
			path := filepath.Join(dir, "unwritable")
			if err := os.Mkdir(path, 0700); err != nil {
				t.Fatal(err)
			}
			s := &Store{path: path, events: []Event{{ID: "existing"}}}
			var err error
			switch action {
			case "append":
				_, err = s.Append(Event{ID: "new", Kind: "cpu"})
			case "delete":
				var count int
				count, err = s.Delete([]string{"existing"})
				if count != 0 {
					t.Errorf("写入失败不应报告删除 %d 条", count)
				}
			case "clear":
				err = s.Clear()
			case "mark-all":
				err = s.MarkAllRead("")
			}
			if rows := s.List(0); err == nil || len(rows) != 1 || rows[0].ID != "existing" || rows[0].Read {
				t.Fatalf("保存失败后列表发生变化，err=%v，rows=%+v", err, rows)
			}
			if files, err := os.ReadDir(dir); err != nil || len(files) != 1 {
				t.Fatalf("临时文件没有清理完，%v %v", err, files)
			}
		})
	}
}
