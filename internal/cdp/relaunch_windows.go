//go:build windows

package cdp

import (
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
	"golang.org/x/sys/windows"
)

const (
	// ProcessCommandLineInformation (Win8.1+) reads command line with only PROCESS_QUERY_LIMITED_INFORMATION.
	winProcessCommandLineInfo = 60
	winStatusSuccess          = 0
	winStatusInfoLenMismatch  = 0xC0000004
	winStatusBufferOverflow   = 0x80000005
	winStatusBufferTooSmall   = 0xC0000023
	winStillActive            = 259
	wmClose                   = 0x0010
)

var (
	modNtdll                      = windows.NewLazySystemDLL("ntdll.dll")
	procNtQueryInformationProcess = modNtdll.NewProc("NtQueryInformationProcess")
	modUser32                     = windows.NewLazySystemDLL("user32.dll")
	procEnumWindows               = modUser32.NewProc("EnumWindows")
	procGetWindowThreadProcessId  = modUser32.NewProc("GetWindowThreadProcessId")
	procIsWindowVisible           = modUser32.NewProc("IsWindowVisible")
	procPostMessageW              = modUser32.NewProc("PostMessageW")
)

type winUnicodeString struct {
	Length        uint16
	MaximumLength uint16
	Buffer        *uint16
}

func readWindowsProcCommandLine(h windows.Handle) string {
	size := uint32(4096)
	for attempt := 0; attempt < 3; attempt++ {
		buf := make([]byte, size)
		var retLen uint32
		r1, _, _ := procNtQueryInformationProcess.Call(
			uintptr(h),
			uintptr(winProcessCommandLineInfo),
			uintptr(unsafe.Pointer(&buf[0])),
			uintptr(size),
			uintptr(unsafe.Pointer(&retLen)),
		)
		status := uint32(r1)
		if status == winStatusInfoLenMismatch || status == winStatusBufferOverflow || status == winStatusBufferTooSmall {
			if retLen > size && retLen <= 1<<20 {
				size = retLen + 64
				continue
			}
			return ""
		}
		if status != winStatusSuccess {
			return ""
		}
		if len(buf) < int(unsafe.Sizeof(winUnicodeString{})) {
			return ""
		}
		us := (*winUnicodeString)(unsafe.Pointer(&buf[0]))
		if us.Length == 0 || us.Buffer == nil {
			return ""
		}
		baseAddr := uintptr(unsafe.Pointer(&buf[0]))
		bufAddr := uintptr(unsafe.Pointer(us.Buffer))
		endAddr := baseAddr + uintptr(len(buf))
		if bufAddr < baseAddr || bufAddr+uintptr(us.Length) > endAddr {
			return ""
		}
		return windows.UTF16ToString(unsafe.Slice(us.Buffer, int(us.Length/2)))
	}
	return ""
}

func readWindowsProcImagePath(h windows.Handle) string {
	buf := make([]uint16, windows.MAX_LONG_PATH)
	size := uint32(len(buf))
	if err := windows.QueryFullProcessImageName(h, 0, &buf[0], &size); err != nil {
		return ""
	}
	return windows.UTF16ToString(buf[:size])
}

func readWindowsProcElapsedSec(h windows.Handle) float64 {
	var creation, exitT, kernel, user windows.Filetime
	if err := windows.GetProcessTimes(h, &creation, &exitT, &kernel, &user); err != nil {
		return math.NaN()
	}
	created := time.Unix(0, creation.Nanoseconds())
	elapsed := time.Since(created).Seconds()
	if elapsed < 0 {
		return 0
	}
	return elapsed
}

func probeWindowsSinglePid(pid int, allowStable, allowInsiders bool) (HostProc, bool) {
	if pid <= 0 {
		return HostProc{}, false
	}
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return HostProc{}, false
	}
	defer windows.CloseHandle(h)
	exePath := readWindowsProcImagePath(h)
	if exePath == "" {
		return HostProc{}, false
	}
	cmdLine := readWindowsProcCommandLine(h)
	if cmdLine == "" {
		return HostProc{}, false
	}
	elapsed := readWindowsProcElapsedSec(h)
	return ParseWindowsHostProc(pid, exePath, cmdLine, elapsed, allowStable, allowInsiders)
}

type winAntigravitySnapEntry struct {
	pid  uint32
	ppid uint32
}

func snapshotAntigravityWindowsPids() (entries []winAntigravitySnapEntry, pidSet map[uint32]bool) {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil, nil
	}
	defer windows.CloseHandle(snap)

	var pe windows.ProcessEntry32
	pe.Size = uint32(unsafe.Sizeof(pe))
	if err := windows.Process32First(snap, &pe); err != nil {
		return nil, nil
	}
	pidSet = map[uint32]bool{}
	for {
		exeName := windows.UTF16ToString(pe.ExeFile[:])
		if _, ok := isAntigravityHostExeName(exeName); ok {
			entries = append(entries, winAntigravitySnapEntry{pid: pe.ProcessID, ppid: pe.ParentProcessID})
			pidSet[pe.ProcessID] = true
		}
		if err := windows.Process32Next(snap, &pe); err != nil {
			break
		}
	}
	return entries, pidSet
}

func probeHostProcs(channelMode string) []HostProc {
	allowStable := channelMode != "insiders"
	allowInsiders := channelMode != "stable"
	entries, pidSet := snapshotAntigravityWindowsPids()
	var found []HostProc
	for _, e := range entries {
		// Electron child processes (renderer, utility, ELECTRON_RUN_AS_NODE) share Antigravity.exe
		// and are always descendants of the root browser process; skip any child of another Antigravity PID.
		if pidSet[e.ppid] {
			continue
		}
		if proc, ok := probeWindowsSinglePid(int(e.pid), allowStable, allowInsiders); ok {
			found = append(found, proc)
		}
	}
	return found
}

func isWindowsPidAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return false
	}
	defer windows.CloseHandle(h)
	var code uint32
	if err := windows.GetExitCodeProcess(h, &code); err != nil {
		return false
	}
	return code == winStillActive
}

func verifyWindowsHostPid(pid int, appPath string) bool {
	if pid <= 0 {
		return false
	}
	entries, pidSet := snapshotAntigravityWindowsPids()
	for _, e := range entries {
		if int(e.pid) == pid && pidSet[e.ppid] {
			return false
		}
	}
	proc, ok := probeWindowsSinglePid(pid, true, true)
	return ok && proc.Pid == pid && strings.EqualFold(proc.AppPath, appPath) && !proc.HasCdpFlag
}

// gracefulCloseWindowsPid posts WM_CLOSE to top-level windows owned by pid (never TerminateProcess).
func gracefulCloseWindowsPid(pid int) error {
	targetPid := uint32(pid)
	var visible, anyWin []uintptr
	cb := syscall.NewCallback(func(hwnd uintptr, _ uintptr) uintptr {
		var winPid uint32
		_, _, _ = procGetWindowThreadProcessId.Call(hwnd, uintptr(unsafe.Pointer(&winPid)))
		if winPid == targetPid {
			anyWin = append(anyWin, hwnd)
			vis, _, _ := procIsWindowVisible.Call(hwnd)
			if vis != 0 {
				visible = append(visible, hwnd)
			}
		}
		return 1
	})
	_, _, _ = procEnumWindows.Call(cb, 0)
	targets := visible
	if len(targets) == 0 {
		targets = anyWin
	}
	if len(targets) == 0 {
		return errors.New("no top-level window found for graceful WM_CLOSE")
	}
	for _, hwnd := range targets {
		_, _, _ = procPostMessageW.Call(hwnd, wmClose, 0, 0)
	}
	return nil
}

func openWindowsAppWithCdp(appPath string, origArgs []string, workDir string) error {
	cmd := exec.Command(appPath, RelaunchArgs(origArgs)...)
	cmd.Env = SanitizeRelaunchEnv(os.Environ())
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.DETACHED_PROCESS,
	}
	if workDir != "" && shared.FileExists(workDir) {
		cmd.Dir = workDir
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("relaunch %s failed: %w", appPath, err)
	}
	_ = cmd.Process.Release()
	return nil
}

func ExecuteRelaunchHost(pid int, appPath string) error {
	return ExecuteRelaunchHostWithArgs(pid, appPath, nil, "")
}

func ExecuteRelaunchHostWithArgs(pid int, appPath string, origArgs []string, workDir string) error {
	return executeRelaunchHostWith(pid, appPath, relaunchHostOps{
		verifyPid:    verifyWindowsHostPid,
		terminate:    gracefulCloseWindowsPid,
		isAlive:      isWindowsPidAlive,
		openApp:      func(path string) error { return openWindowsAppWithCdp(path, origArgs, workDir) },
		sleep:        time.Sleep,
		exitTimeout:  GracefulExitTimeout,
		pollInterval: GracefulPollInterval,
		settleDelay:  PostExitSettleDelay,
	})
}
