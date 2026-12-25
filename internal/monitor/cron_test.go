package monitor

import (
	"os"
	"path/filepath"
	"testing"

	"howett.net/plist"
)

func TestCronFilesIncludeDebianSpool(t *testing.T) {
	root := t.TempDir()
	for name, content := range map[string]string{
		"/etc/crontab":                    "SHELL=/bin/sh\n0 2 * * * root daily",
		"/etc/cron.d/backup":              "@reboot backup restore",
		"/etc/cron.d/.placeholder":        "@daily nobody skip",
		"/var/spool/cron/crontabs/debian": "# comment\npath = /bin\n0 3 * * * run --a=b",
		"/var/spool/cron/crontabs/root":   "@daily cleanup",
		"/var/spool/cron/alice":           "@hourly report",
	} {
		file := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	rows, isRead, err := readCronFiles(root, "root")
	if err != nil || !isRead || len(rows) != 5 {
		t.Fatalf("rows=%+v current=%v err=%v", rows, isRead, err)
	}
	if rows[1].User != "backup" || rows[2] != (Cron{User: "debian", Source: "user", Path: "/var/spool/cron/crontabs/debian", Line: "0 3 * * * run --a=b"}) || rows[3].User != "root" || rows[4].User != "alice" {
		t.Fatalf("unexpected rows: %+v", rows)
	}
	_, isRead, err = readCronFiles(root, "bob")
	if err != nil || isRead {
		t.Fatalf("missing user should use crontab -l: %v %v", isRead, err)
	}
}

func TestCronLaunchSchedules(t *testing.T) {
	for _, format := range []int{plist.XMLFormat, plist.BinaryFormat} {
		data, err := plist.Marshal(map[string]any{
			"UserName": "alice", "ProgramArguments": []string{"/bin/job", "--run"},
			"StartInterval":         3600,
			"StartCalendarInterval": []map[string]int{{"Hour": 3, "Minute": 5}, {"Weekday": 1}},
		}, format)
		if err != nil {
			t.Fatal(err)
		}
		rows := parseLaunchTask(data, "job.plist", "root")
		if len(rows) != 3 || rows[0].User != "alice" || rows[0].Description != "每 1 小时执行" || rows[1].Schedule != "5 3 * * *" || rows[2].Schedule != "* * * * 1" || rows[2].Line != "/bin/job --run" {
			t.Fatalf("unexpected launchd tasks: %+v", rows)
		}
	}
}
