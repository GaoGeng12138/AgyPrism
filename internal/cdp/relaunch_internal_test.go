package cdp

import (
	"errors"
	"testing"
	"time"
)

func TestExecuteRelaunchHostBeforeExitErrorsWrapSentinel(t *testing.T) {
	baseOps := func() relaunchHostOps {
		return relaunchHostOps{
			verifyPid:    func(int, string) bool { return true },
			terminate:    func(int) error { return nil },
			isAlive:      func(int) bool { return true },
			openApp:      func(string) error { return nil },
			sleep:        func(time.Duration) {},
			exitTimeout:  200 * time.Millisecond,
			pollInterval: 100 * time.Millisecond,
		}
	}

	// 场景 1：旧进程超时未退出（原窗口未关闭）应返回 ErrRelaunchAbortedBeforeExit
	if err := executeRelaunchHostWith(1001, "/app/Antigravity", baseOps()); !errors.Is(err, ErrRelaunchAbortedBeforeExit) {
		t.Fatalf("expected ErrRelaunchAbortedBeforeExit on exit timeout, got %v", err)
	}

	// 场景 2：verifyPid 失败应返回 ErrRelaunchAbortedBeforeExit
	opsVerify := baseOps()
	opsVerify.verifyPid = func(int, string) bool { return false }
	if err := executeRelaunchHostWith(1002, "/app/Antigravity", opsVerify); !errors.Is(err, ErrRelaunchAbortedBeforeExit) {
		t.Fatalf("expected ErrRelaunchAbortedBeforeExit on verifyPid failure, got %v", err)
	}

	// 场景 3：发送关闭信号失败且进程仍存活应返回 ErrRelaunchAbortedBeforeExit
	opsTerm := baseOps()
	opsTerm.terminate = func(int) error { return errors.New("no window") }
	if err := executeRelaunchHostWith(1003, "/app/Antigravity", opsTerm); !errors.Is(err, ErrRelaunchAbortedBeforeExit) {
		t.Fatalf("expected ErrRelaunchAbortedBeforeExit on terminate failure, got %v", err)
	}

	// 场景 4：旧进程已退出但重新拉起失败，绝不能标记为 ErrRelaunchAbortedBeforeExit（需保留 1 小时退避保护）
	opsOpen := baseOps()
	opsOpen.isAlive = func(int) bool { return false }
	opsOpen.openApp = func(string) error { return errors.New("spawn failed") }
	err := executeRelaunchHostWith(1004, "/app/Antigravity", opsOpen)
	if err == nil || errors.Is(err, ErrRelaunchAbortedBeforeExit) {
		t.Fatalf("expected non-sentinel error when openApp fails after host exit, got %v", err)
	}
}
