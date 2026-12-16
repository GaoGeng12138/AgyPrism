package shared

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	if os.Getenv("AGYPRISM_TEST_HELPER_SLEEP") == "1" {
		time.Sleep(30 * time.Second)
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func TestValidateTrashTargetRejectsProtectedPaths(t *testing.T) {
	if _, err := ValidateTrashTarget(""); err == nil {
		t.Fatal("empty path must be rejected")
	}
	if _, err := ValidateTrashTarget(string(filepath.Separator)); err == nil {
		t.Fatal("root path must be rejected")
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		if _, err := ValidateTrashTarget(home); err == nil {
			t.Fatalf("home directory %q must be rejected", home)
		}
		if parent := filepath.Dir(filepath.Clean(home)); parent != "" && parent != filepath.Clean(home) {
			if _, err := ValidateTrashTarget(parent); err == nil {
				t.Fatalf("home parent directory %q must be rejected", parent)
			}
		}
	}
	if tmp := os.TempDir(); tmp != "" {
		if _, err := ValidateTrashTarget(tmp); err == nil {
			t.Fatalf("system temp root %q must be rejected", tmp)
		}
	}
	if err := MoveToTrash(filepath.Join(t.TempDir(), "does-not-exist")); err != nil {
		t.Fatalf("MoveToTrash on missing path should be idempotent, got %v", err)
	}
}

func TestInstanceLockTruncatesStaleLongerPid(t *testing.T) {
	lockPath := filepath.Join(t.TempDir(), "agyprism-daemon-default.pid")
	if err := os.WriteFile(lockPath, []byte("999999999999"), 0o600); err != nil {
		t.Fatal(err)
	}
	lock, pid, acquired, err := TryAcquireInstanceLock(lockPath)
	if err != nil || !acquired {
		t.Fatalf("TryAcquireInstanceLock = (%v, %d, %v, %v), want acquired", lock, pid, acquired, err)
	}
	defer lock.Release()

	wantPid := os.Getpid()
	if pid != wantPid {
		t.Fatalf("pid = %d, want %d", pid, wantPid)
	}
	raw, err := os.ReadFile(lockPath)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := string(raw), strconv.Itoa(wantPid)+"\n"; got != want {
		t.Fatalf("lock file content = %q, want %q", got, want)
	}
	if activePid, active := ReadActiveLockPid(lockPath); !active || activePid != wantPid {
		t.Fatalf("ReadActiveLockPid = (%d, %v), want (%d, true)", activePid, active, wantPid)
	}
	lock.Release()
	if activePid, active := ReadActiveLockPid(lockPath); active || activePid != 0 {
		t.Fatalf("after Release, ReadActiveLockPid = (%d, %v), want (0, false)", activePid, active)
	}
}

func TestTerminateDaemonPidRefusesNonAgyPrismProcess(t *testing.T) {
	if err := TerminateDaemonPid(0); err == nil {
		t.Fatal("expected error for pid 0")
	}
	if err := TerminateDaemonPid(-1); err == nil {
		t.Fatal("expected error for negative pid")
	}

	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(exe)
	cmd.Env = append(os.Environ(), "AGYPRISM_TEST_HELPER_SLEEP=1")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	t.Cleanup(func() {
		_ = cmd.Process.Kill()
		<-done
	})

	err = TerminateDaemonPid(cmd.Process.Pid)
	if !errors.Is(err, ErrProcessIdentityMismatch) {
		t.Fatalf("expected ErrProcessIdentityMismatch, got: %v", err)
	}
	select {
	case wErr := <-done:
		t.Fatalf("non-agyprism child process exited unexpectedly: %v", wErr)
	case <-time.After(150 * time.Millisecond):
	}
}
