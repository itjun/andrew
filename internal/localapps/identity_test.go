package localapps

import (
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

// 只向测试自己创建的子进程提交无效标识。子进程在管道关闭后自行退出。
func TestLocalProcessIdentity(t *testing.T) {
	if os.Getenv("ANDREW_TEST_WAIT_STDIN") == "1" {
		_, _ = os.Stdin.Read(make([]byte, 1))
		return
	}
	child := exec.Command(os.Args[0], "-test.run=^TestLocalProcessIdentity$")
	child.Env = append(os.Environ(), "ANDREW_TEST_WAIT_STDIN=1")
	input, err := child.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := child.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		input.Close()
		if err := child.Wait(); err != nil {
			t.Errorf("测试进程未正常退出: %v", err)
		}
	}()
	pid := child.Process.Pid
	before, err := ProcDetail(pid)
	if err != nil || before.Identity == "" {
		t.Fatalf("缺少进程启动标识: %v", err)
	}
	for _, id := range []string{"", before.Identity + "-old"} {
		if err := Kill(pid, true, id); err == nil || !strings.Contains(err.Error(), "重新选择") {
			t.Fatalf("必须拒绝空标识和同 PID 的旧标识: %v", err)
		}
	}
	after, err := ProcDetail(pid)
	if err != nil || after.Identity != before.Identity {
		t.Fatalf("进程未变时标识应保持一致: %v", err)
	}
}

func TestRatesDoNotFollowReusedPID(t *testing.T) {
	const pid = 987654
	defer delete(rateHistory, pid)
	now := time.Now()
	first := RawProc{PID: pid, Identity: "old", DiskRead: 100}
	applyRates(&first, now)
	next := RawProc{PID: pid, Identity: "new", DiskRead: 1000}
	applyRates(&next, now.Add(time.Second))
	if next.RateKnown || next.DiskReadRate != 0 {
		t.Fatal("新进程不能沿用旧 PID 的 IO 基线")
	}
	next.DiskRead += 8
	applyRates(&next, now.Add(3*time.Second))
	if !next.RateKnown || next.DiskReadRate != 4 {
		t.Fatal("同一进程的两次采样应正常计算速率")
	}
}
