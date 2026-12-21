package localsys

import (
	"os"
	"testing"
	"time"
)

func TestStorageReopenPipe(t *testing.T) {
	for _, tc := range []struct {
		name                      string
		isCancel, isExpired, want bool
	}{
		{"system exit", false, false, true}, {"cancel", true, false, false}, {"timeout", false, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r, w, err := os.Pipe()
			if err != nil {
				t.Fatal(err)
			}
			defer r.Close()
			defer w.Close()
			deadline := time.Now().Add(time.Second)
			if tc.isExpired {
				deadline = time.Now()
			} else if tc.isCancel {
				reopenWatch.writer = w
				CancelStorageReopen()
			} else {
				w.Close()
			}
			if waitForStorageExit(r, deadline) != tc.want {
				t.Fatal("重开状态错误")
			}
		})
	}
}
