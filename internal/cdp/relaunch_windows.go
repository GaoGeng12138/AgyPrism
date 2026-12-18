//go:build windows

package cdp

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
	"golang.org/x/sys/windows"
)

const (
	// ProcessCommandLineInformation (Win8.1+) reads command line with only PROCESS_QUERY_LIMITED_INFORMATION.
	winProcessCommandLineInfo  = 60
	winStatusSuccess           = 0
	winStatusInfoLenMismatch   = 0xC0000004
	winStatusBufferOverflow    = 0x80000005
	winStatusBufferTooSmall    = 0xC0000023
	winStillActive             = 259
	wmClose                    = 0x0010
	createUnicodeEnvironment   = 0x00000400
)

var (
	modNtdll                      = windows.NewLazySystemDLL("ntdll.dll")
	procNtQueryInformationProcess = modNtdll.NewProc("NtQueryInformationProcess")
	modUser32                     = windows.NewLazySystemDLL("user32.dll")
	procEnumWindows               = modUser32.NewProc("EnumWindows")
	procGetShellWindow            = modUser32.NewProc("GetShellWindow")
	procGetWindowThreadProcessId  = modUser32.NewProc("GetWindowThreadProcessId")
	procIsWindowVisible           = modUser32.NewProc("IsWindowVisible")
	procPostMessageW              = modUser32.NewProc("PostMessageW")
	modAdvapi32                   = windows.NewLazySystemDLL("advapi32.dll")
	procCreateProcessWithTokenW   = modAdvapi32.NewProc("CreateProcessWithTokenW")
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

// isCurrentProcessElevated 判断当前进程是否处于管理员提权（High Integrity）态。
// 若用户右键“以管理员身份运行”安装包，直接拉起 Antigravity 会导致其运行在管理员上下文，
// 进而引发用户凭证域不匹配提示重新登录，以及浏览器普通权限无法写入 antigravity:// 单实例命名管道导致登录回调失败。
func isCurrentProcessElevated() bool {
	var tok windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_QUERY, &tok); err != nil {
		return false
	}
	defer tok.Close()
	return tok.IsElevated()
}

func buildUTF16EnvBlock(env []string) []uint16 {
	var block []uint16
	for _, entry := range env {
		if entry == "" || strings.IndexByte(entry, 0) >= 0 {
			continue
		}
		u, err := windows.UTF16FromString(entry)
		if err != nil {
			continue
		}
		block = append(block, u...)
	}
	block = append(block, 0)
	return block
}

// startDeElevatedViaShell 借用桌面 Shell (explorer.exe) 的标准用户（Medium Integrity）主令牌启动 GUI 进程，
// 确保即使外层安装器被管理员提权，Antigravity 也始终以原始普通桌面用户权限运行。
func startDeElevatedViaShell(appPath string, args []string, env []string, dir string) error {
	shellHwnd, _, _ := procGetShellWindow.Call()
	if shellHwnd == 0 {
		return errors.New("desktop shell window unavailable")
	}
	var shellPid uint32
	_, _, _ = procGetWindowThreadProcessId.Call(shellHwnd, uintptr(unsafe.Pointer(&shellPid)))
	if shellPid == 0 || int(shellPid) == os.Getpid() {
		return errors.New("desktop shell pid unavailable")
	}
	hProc, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, shellPid)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(hProc)

	var shellTok windows.Token
	if err := windows.OpenProcessToken(hProc, windows.TOKEN_DUPLICATE, &shellTok); err != nil {
		return err
	}
	defer shellTok.Close()

	var primaryTok windows.Token
	const tokenAccess = windows.TOKEN_QUERY | windows.TOKEN_DUPLICATE | windows.TOKEN_ASSIGN_PRIMARY |
		windows.TOKEN_ADJUST_DEFAULT | windows.TOKEN_ADJUST_SESSIONID
	if err := windows.DuplicateTokenEx(shellTok, tokenAccess, nil, windows.SecurityImpersonation, windows.TokenPrimary, &primaryTok); err != nil {
		return err
	}
	defer primaryTok.Close()

	if primaryTok.IsElevated() {
		return errors.New("shell token itself is elevated")
	}

	parts := make([]string, 0, len(args)+1)
	parts = append(parts, syscall.EscapeArg(appPath))
	for _, a := range args {
		parts = append(parts, syscall.EscapeArg(a))
	}
	cmdBuf, err := windows.UTF16FromString(strings.Join(parts, " "))
	if err != nil {
		return err
	}
	appPtr, err := windows.UTF16PtrFromString(appPath)
	if err != nil {
		return err
	}
	var dirPtr *uint16
	if dir != "" {
		dirPtr, _ = windows.UTF16PtrFromString(dir)
	}
	envBlock := buildUTF16EnvBlock(env)
	var si windows.StartupInfo
	si.Cb = uint32(unsafe.Sizeof(si))
	var pi windows.ProcessInformation

	r1, _, callErr := procCreateProcessWithTokenW.Call(
		uintptr(primaryTok),
		0,
		uintptr(unsafe.Pointer(appPtr)),
		uintptr(unsafe.Pointer(&cmdBuf[0])),
		uintptr(createUnicodeEnvironment|windows.CREATE_NEW_PROCESS_GROUP),
		uintptr(unsafe.Pointer(&envBlock[0])),
		uintptr(unsafe.Pointer(dirPtr)),
		uintptr(unsafe.Pointer(&si)),
		uintptr(unsafe.Pointer(&pi)),
	)
	if r1 == 0 {
		if callErr != nil && callErr != syscall.Errno(0) {
			return callErr
		}
		return errors.New("CreateProcessWithTokenW failed")
	}
	_ = windows.CloseHandle(pi.Thread)
	_ = windows.CloseHandle(pi.Process)
	return nil
}

func openWindowsAppWithCdp(appPath string, origArgs []string, workDir string) error {
	launchArgs := RelaunchArgs(origArgs)
	sanitizedEnv := SanitizeRelaunchEnv(os.Environ())
	dir := strings.TrimSpace(workDir)
	if dir == "" || !shared.FileExists(dir) {
		dir = filepath.Dir(appPath)
	}
	if isCurrentProcessElevated() {
		if err := startDeElevatedViaShell(appPath, launchArgs, sanitizedEnv, dir); err == nil {
			return nil
		}
	}
	cmd := exec.Command(appPath, launchArgs...)
	cmd.Env = sanitizedEnv
	// GUI 应用绝不传入 HideWindow / CREATE_NO_WINDOW，确保主窗口正常前台显示
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.DETACHED_PROCESS,
	}
	if dir != "" && shared.FileExists(dir) {
		cmd.Dir = dir
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("relaunch %s failed: %w", appPath, err)
	}
	_ = cmd.Process.Release()
	return nil
}

// LaunchAppWithCdp 以普通桌面用户权限直接启动带 --remote-debugging-port=0 的 Antigravity GUI 进程。
func LaunchAppWithCdp(appPath string, origArgs []string, workDir string) error {
	return openWindowsAppWithCdp(appPath, origArgs, workDir)
}

// parseRunInBackgroundValue 解析 app_storage.json 中的 runInBackground 字段。
// Antigravity 在 Windows 下既可能以 JSON 字符串（"true"/"false"）也可能以布尔值（true/false）存储该项。
// 返回值为：(当前是否启用, 对应的禁用态 JSON 原始值)。
func parseRunInBackgroundValue(raw json.RawMessage) (bool, json.RawMessage) {
	var b bool
	if err := json.Unmarshal(raw, &b); err == nil {
		return b, json.RawMessage("false")
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		if strings.EqualFold(strings.TrimSpace(s), "true") {
			return true, json.RawMessage(`"false"`)
		}
	}
	return false, nil
}

// temporarilyDisableRunInBackground 在优雅发送 WM_CLOSE 前临时关闭 app_storage.json 中的 runInBackground，
// 防止 Antigravity 将关闭信号处理为最小化到系统托盘而不退出；待旧进程退出后立即原样恢复。
func temporarilyDisableRunInBackground(appPath string) func() {
	appData := strings.TrimSpace(os.Getenv("APPDATA"))
	if appData == "" {
		return func() {}
	}
	folder := "Antigravity"
	if strings.Contains(strings.ToLower(appPath), "insiders") {
		folder = "Antigravity - Insiders"
	}
	return temporarilyDisableRunInBackgroundAt(filepath.Join(appData, folder, "app_storage.json"))
}

func temporarilyDisableRunInBackgroundAt(storagePath string) func() {
	raw, err := os.ReadFile(storagePath)
	if err != nil || !bytes.Contains(raw, []byte(`"runInBackground"`)) {
		return func() {}
	}
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(raw, &doc); err != nil {
		return func() {}
	}
	valRaw, ok := doc["runInBackground"]
	if !ok {
		return func() {}
	}
	enabled, disabledVal := parseRunInBackgroundValue(valRaw)
	if !enabled {
		return func() {}
	}
	origVal := append(json.RawMessage(nil), valRaw...)
	doc["runInBackground"] = disabledVal
	updated, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return func() {}
	}
	if err := os.WriteFile(storagePath, updated, 0o600); err != nil {
		return func() {}
	}
	restored := false
	return func() {
		if restored {
			return
		}
		restored = true
		curRaw, err := os.ReadFile(storagePath)
		if err != nil {
			return
		}
		var curDoc map[string]json.RawMessage
		if err := json.Unmarshal(curRaw, &curDoc); err != nil {
			return
		}
		curDoc["runInBackground"] = origVal
		if out, err := json.MarshalIndent(curDoc, "", "  "); err == nil {
			_ = os.WriteFile(storagePath, out, 0o600)
		}
	}
}

func ExecuteRelaunchHost(pid int, appPath string) error {
	return ExecuteRelaunchHostWithArgs(pid, appPath, nil, "")
}

func ExecuteRelaunchHostWithArgs(pid int, appPath string, origArgs []string, workDir string) error {
	restoreBg := temporarilyDisableRunInBackground(appPath)
	defer restoreBg()
	return executeRelaunchHostWith(pid, appPath, relaunchHostOps{
		verifyPid: verifyWindowsHostPid,
		terminate: gracefulCloseWindowsPid,
		isAlive:   isWindowsPidAlive,
		openApp: func(path string) error {
			restoreBg()
			return openWindowsAppWithCdp(path, origArgs, workDir)
		},
		sleep:        time.Sleep,
		exitTimeout:  GracefulExitTimeout,
		pollInterval: GracefulPollInterval,
		settleDelay:  PostExitSettleDelay,
	})
}
