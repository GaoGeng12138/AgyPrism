//go:build windows

package shared

import (
	"fmt"
	"os"
	"os/exec"
	"syscall"

	"golang.org/x/sys/windows"
)

func TerminatePid(pid int) error {
	p, err := os.FindProcess(pid)
	if err != nil {
		return err
	}
	return p.Kill()
}

func queryWindowsProcessImagePath(h windows.Handle) (string, error) {
	buf := make([]uint16, windows.MAX_LONG_PATH)
	size := uint32(len(buf))
	if err := windows.QueryFullProcessImageName(h, 0, &buf[0], &size); err != nil {
		return "", err
	}
	return windows.UTF16ToString(buf[:size]), nil
}

// TerminateDaemonPid verifies that pid belongs to an AgyPrism binary before terminating it.
func TerminateDaemonPid(pid int) error {
	if pid <= 0 {
		return fmt.Errorf("invalid pid %d", pid)
	}
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.PROCESS_TERMINATE, false, uint32(pid))
	if err != nil {
		if qh, qErr := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid)); qErr == nil {
			defer windows.CloseHandle(qh)
			if img, imgErr := queryWindowsProcessImagePath(qh); imgErr == nil && !isAgyPrismExecutablePath(img) {
				return fmt.Errorf("refusing to terminate pid %d (%q): %w", pid, img, ErrProcessIdentityMismatch)
			}
		}
		return fmt.Errorf("refusing to terminate pid %d: cannot open process: %w", pid, err)
	}
	defer windows.CloseHandle(h)

	img, err := queryWindowsProcessImagePath(h)
	if err != nil {
		return fmt.Errorf("refusing to terminate pid %d: cannot query process image: %w", pid, err)
	}
	if !isAgyPrismExecutablePath(img) {
		return fmt.Errorf("refusing to terminate pid %d (%q): %w", pid, img, ErrProcessIdentityMismatch)
	}
	return windows.TerminateProcess(h, 1)
}

// IsLockFileOwnedByCurrentUser rejects symlinks, directories, and non-regular files.
func IsLockFileOwnedByCurrentUser(path string) bool {
	fi, err := os.Lstat(path)
	return err == nil && fi.Mode().IsRegular()
}

// HideWindow configures cmd so spawning it on Windows does not flash a console window.
func HideWindow(cmd *exec.Cmd) {
	if cmd == nil {
		return
	}
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.HideWindow = true
	cmd.SysProcAttr.CreationFlags |= windows.CREATE_NO_WINDOW
}

func detachProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    false,
		CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.DETACHED_PROCESS,
	}
}
