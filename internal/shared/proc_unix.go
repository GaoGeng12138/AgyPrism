//go:build !windows

package shared

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

func TerminatePid(pid int) error { return syscall.Kill(pid, syscall.SIGTERM) }

func parsePsUidAndComm(output string) (uid int, comm string, ok bool) {
	line := strings.TrimSpace(output)
	if line == "" {
		return 0, "", false
	}
	if nl := strings.IndexByte(line, '\n'); nl >= 0 {
		line = strings.TrimSpace(line[:nl])
	}
	sep := strings.IndexAny(line, " \t")
	if sep <= 0 {
		return 0, "", false
	}
	uid, err := strconv.Atoi(strings.TrimSpace(line[:sep]))
	if err != nil {
		return 0, "", false
	}
	comm = strings.TrimSpace(line[sep:])
	if comm == "" {
		return 0, "", false
	}
	return uid, comm, true
}

func daemonProcessImagePath(pid int) (string, error) {
	if runtime.GOOS == "linux" {
		procDir := filepath.Join("/proc", strconv.Itoa(pid))
		fi, err := os.Stat(procDir)
		if err != nil {
			return "", err
		}
		if st, ok := fi.Sys().(*syscall.Stat_t); ok && st.Uid != uint32(os.Getuid()) {
			return "", fmt.Errorf("process owned by uid %d (current uid %d)", st.Uid, os.Getuid())
		}
		return os.Readlink(filepath.Join(procDir, "exe"))
	}
	psBin := "/bin/ps"
	if _, err := os.Stat(psBin); err != nil {
		if found, lErr := exec.LookPath("ps"); lErr == nil {
			psBin = found
		}
	}
	res := RunCmd(2*time.Second, psBin, "-p", strconv.Itoa(pid), "-o", "uid=,comm=")
	if res.Status != 0 {
		return "", fmt.Errorf("ps exited with status %d", res.Status)
	}
	uid, comm, ok := parsePsUidAndComm(res.Stdout)
	if !ok {
		return "", fmt.Errorf("unable to parse ps output")
	}
	if uid != os.Getuid() {
		return "", fmt.Errorf("process owned by uid %d (current uid %d)", uid, os.Getuid())
	}
	return comm, nil
}

// TerminateDaemonPid verifies that pid belongs to the current user and an AgyPrism binary before terminating it.
func TerminateDaemonPid(pid int) error {
	if pid <= 0 {
		return fmt.Errorf("invalid pid %d", pid)
	}
	img, err := daemonProcessImagePath(pid)
	if err != nil {
		return fmt.Errorf("refusing to terminate pid %d: cannot verify process image: %w", pid, err)
	}
	if !isAgyPrismExecutablePath(img) {
		return fmt.Errorf("refusing to terminate pid %d (%q): %w", pid, img, ErrProcessIdentityMismatch)
	}
	return TerminatePid(pid)
}

// IsLockFileOwnedByCurrentUser ensures path is a regular (non-symlink) file owned by the current UID.
func IsLockFileOwnedByCurrentUser(path string) bool {
	fi, err := os.Lstat(path)
	if err != nil || !fi.Mode().IsRegular() {
		return false
	}
	st, ok := fi.Sys().(*syscall.Stat_t)
	return ok && st.Uid == uint32(os.Getuid())
}

// HideWindow is a no-op on non-Windows platforms.
func HideWindow(cmd *exec.Cmd) {}

func detachProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
}

// WatchParentExit 监听目标进程（通常为父进程）退出事件，当其消失时向 done 发送通知。
func WatchParentExit(ppid int, done chan<- struct{}) func() {
	if ppid <= 1 || done == nil {
		return func() {}
	}
	watchSelfParent := os.Getppid() == ppid
	isGone := func() bool {
		if watchSelfParent && os.Getppid() != ppid {
			return true
		}
		err := syscall.Kill(ppid, 0)
		return err == syscall.ESRCH
	}
	stopCh := make(chan struct{})
	finished := make(chan struct{})
	var stopOnce sync.Once
	go func() {
		defer close(finished)
		ticker := time.NewTicker(250 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-stopCh:
				return
			case <-ticker.C:
				if isGone() {
					select {
					case <-stopCh:
						return
					case done <- struct{}{}:
					default:
					}
					return
				}
			}
		}
	}()
	return func() {
		stopOnce.Do(func() {
			close(stopCh)
		})
		<-finished
	}
}

// IsOrphanProcess 判断指定 PID 是否已沦为孤儿进程（PPID == 1）。
func IsOrphanProcess(pid int) bool {
	if pid <= 0 {
		return false
	}
	if runtime.GOOS == "linux" {
		raw, err := os.ReadFile(filepath.Join("/proc", strconv.Itoa(pid), "stat"))
		if err != nil {
			return false
		}
		s := string(raw)
		rp := strings.LastIndexByte(s, ')')
		if rp < 0 || rp+2 >= len(s) {
			return false
		}
		fields := strings.Fields(s[rp+2:])
		if len(fields) < 2 {
			return false
		}
		ppid, err := strconv.Atoi(fields[1])
		return err == nil && ppid == 1
	}
	psBin := "/bin/ps"
	if _, err := os.Stat(psBin); err != nil {
		if found, lErr := exec.LookPath("ps"); lErr == nil {
			psBin = found
		}
	}
	res := RunCmd(2*time.Second, psBin, "-p", strconv.Itoa(pid), "-o", "ppid=")
	if res.Status != 0 {
		return false
	}
	ppid, err := strconv.Atoi(strings.TrimSpace(res.Stdout))
	return err == nil && ppid == 1
}
