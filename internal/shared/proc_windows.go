//go:build windows

package shared

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"syscall"
	"unsafe"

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

// WatchParentExit 监听父进程退出事件，在父进程终止时向 done 发送通知。
// Windows 下通过内核对象 WaitForMultipleObjects 阻塞等待，静置时零 CPU 空转。
func WatchParentExit(ppid int, done chan<- struct{}) func() {
	if ppid <= 1 || done == nil {
		return func() {}
	}
	notify := func() {
		select {
		case done <- struct{}{}:
		default:
		}
	}
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(ppid))
	if err != nil {
		// ERROR_INVALID_PARAMETER 表示目标 PID 已不存在（父进程在监听建立前已退出）。
		if errors.Is(err, windows.ERROR_INVALID_PARAMETER) {
			go notify()
		}
		return func() {}
	}
	cancelEvent, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		_ = windows.CloseHandle(h)
		return func() {}
	}
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		defer windows.CloseHandle(h)
		defer windows.CloseHandle(cancelEvent)
		handles := []windows.Handle{h, cancelEvent}
		event, wErr := windows.WaitForMultipleObjects(handles, false, windows.INFINITE)
		if wErr == nil && event == windows.WAIT_OBJECT_0 {
			notify()
		}
	}()
	return func() {
		_ = windows.SetEvent(cancelEvent)
		<-finished
	}
}

// IsOrphanProcess 判断指定 PID 的父进程是否已退出（用于识别宿主重启后残留的孤儿 sidecar）。
func IsOrphanProcess(pid int) bool {
	if pid <= 0 {
		return false
	}
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return false
	}
	defer windows.CloseHandle(snap)

	var entry windows.ProcessEntry32
	entry.Size = uint32(unsafe.Sizeof(entry))
	if err := windows.Process32First(snap, &entry); err != nil {
		return false
	}
	alive := make(map[uint32]struct{}, 128)
	var parentPid uint32
	found := false
	for {
		alive[entry.ProcessID] = struct{}{}
		if entry.ProcessID == uint32(pid) {
			parentPid = entry.ParentProcessID
			found = true
		}
		if err := windows.Process32Next(snap, &entry); err != nil {
			break
		}
	}
	if !found || parentPid == 0 {
		return false
	}
	_, parentAlive := alive[parentPid]
	return !parentAlive
}
