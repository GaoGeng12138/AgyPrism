//go:build linux

package cdp

import (
	"bytes"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

const linuxUserHz = 100.0

func readLinuxUptimeSec() float64 {
	raw, err := os.ReadFile("/proc/uptime")
	if err != nil {
		return math.NaN()
	}
	fields := strings.Fields(string(raw))
	if len(fields) == 0 {
		return math.NaN()
	}
	v, err := strconv.ParseFloat(fields[0], 64)
	if err != nil {
		return math.NaN()
	}
	return v
}

func readLinuxProcStat(procDir string, uptimeSec float64) (ppid int, elapsedSec float64) {
	raw, err := os.ReadFile(filepath.Join(procDir, "stat"))
	if err != nil {
		return 0, math.NaN()
	}
	// Field 2 (comm) is wrapped in parentheses and may contain spaces or parens.
	closeParen := bytes.LastIndexByte(raw, ')')
	if closeParen < 0 || closeParen+2 >= len(raw) {
		return 0, math.NaN()
	}
	fields := strings.Fields(string(raw[closeParen+2:]))
	// After comm (field 2): state is field 3 (index 0), ppid is field 4 (index 1), starttime is field 22 (index 19).
	if len(fields) <= 19 {
		return 0, math.NaN()
	}
	ppid, _ = strconv.Atoi(fields[1])
	if math.IsNaN(uptimeSec) {
		return ppid, math.NaN()
	}
	startTicks, err := strconv.ParseUint(fields[19], 10, 64)
	if err != nil {
		return ppid, math.NaN()
	}
	elapsed := uptimeSec - float64(startTicks)/linuxUserHz
	if elapsed < 0 {
		elapsed = 0
	}
	return ppid, elapsed
}

func isLinuxAntigravityPid(pid int) bool {
	if pid <= 0 {
		return false
	}
	exe, err := os.Readlink(filepath.Join("/proc", strconv.Itoa(pid), "exe"))
	if err != nil || exe == "" {
		return false
	}
	exe = strings.TrimSuffix(strings.TrimSpace(exe), " (deleted)")
	_, ok := isAntigravityHostExeName(filepath.Base(exe))
	return ok
}

func readLinuxProcEnvVar(procDir, key string) string {
	raw, err := os.ReadFile(filepath.Join(procDir, "environ"))
	if err != nil {
		return ""
	}
	prefix := key + "="
	for _, entry := range strings.Split(string(raw), "\x00") {
		if strings.HasPrefix(entry, prefix) {
			return strings.TrimPrefix(entry, prefix)
		}
	}
	return ""
}

func probeLinuxSinglePid(pid int, uptimeSec float64, uid uint32, allowStable, allowInsiders bool) (HostProc, bool) {
	procDir := filepath.Join("/proc", strconv.Itoa(pid))
	fi, err := os.Stat(procDir)
	if err != nil {
		return HostProc{}, false
	}
	if st, ok := fi.Sys().(*syscall.Stat_t); ok && st.Uid != uid {
		return HostProc{}, false
	}
	if shared.FileExists(filepath.Join(procDir, "root", ".flatpak-info")) {
		return HostProc{}, false
	}
	if strings.TrimSpace(readLinuxProcEnvVar(procDir, "ELECTRON_RUN_AS_NODE")) != "" {
		return HostProc{}, false
	}
	cmdline, err := os.ReadFile(filepath.Join(procDir, "cmdline"))
	if err != nil || len(cmdline) == 0 || bytes.Contains(cmdline, []byte("--type=")) {
		return HostProc{}, false
	}
	exe, err := os.Readlink(filepath.Join(procDir, "exe"))
	if err != nil || exe == "" {
		return HostProc{}, false
	}
	ppid, elapsed := readLinuxProcStat(procDir, uptimeSec)
	if ppid > 0 && isLinuxAntigravityPid(ppid) {
		return HostProc{}, false
	}
	appImg := ""
	if strings.HasPrefix(exe, "/tmp/.mount_") {
		if candidate := strings.TrimSpace(readLinuxProcEnvVar(procDir, "APPIMAGE")); candidate != "" && shared.FileExists(candidate) {
			appImg = candidate
		}
	}
	cwd, _ := os.Readlink(filepath.Join(procDir, "cwd"))
	return ParseLinuxProcEntryWithAppImage(pid, exe, appImg, cwd, cmdline, elapsed, allowStable, allowInsiders)
}

func probeHostProcs(channelMode string) []HostProc {
	allowStable := channelMode != "insiders"
	allowInsiders := channelMode != "stable"
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil
	}
	uptime := readLinuxUptimeSec()
	uid := uint32(os.Getuid())
	var found []HostProc
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		pid, err := strconv.Atoi(e.Name())
		if err != nil || pid <= 0 {
			continue
		}
		if proc, ok := probeLinuxSinglePid(pid, uptime, uid, allowStable, allowInsiders); ok {
			found = append(found, proc)
		}
	}
	return found
}

func isLinuxPidAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	err := syscall.Kill(pid, 0)
	return err == nil || errors.Is(err, syscall.EPERM)
}

func verifyLinuxHostPid(pid int, appPath string) bool {
	proc, ok := probeLinuxSinglePid(pid, readLinuxUptimeSec(), uint32(os.Getuid()), true, true)
	return ok && proc.Pid == pid && proc.AppPath == appPath && !proc.HasCdpFlag
}

func openLinuxAppWithCdp(appPath string, origArgs []string, workDir string) error {
	cmd := exec.Command(appPath, RelaunchArgs(origArgs)...)
	cmd.Env = SanitizeRelaunchEnv(os.Environ())
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if workDir != "" && shared.FileExists(workDir) {
		cmd.Dir = workDir
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("relaunch %s failed: %w", appPath, err)
	}
	_ = cmd.Process.Release()
	return nil
}

func LaunchAppWithCdp(appPath string, origArgs []string, workDir string) error {
	return openLinuxAppWithCdp(appPath, origArgs, workDir)
}

func ExecuteRelaunchHost(pid int, appPath string) error {
	return ExecuteRelaunchHostWithArgs(pid, appPath, nil, "")
}

func ExecuteRelaunchHostWithArgs(pid int, appPath string, origArgs []string, workDir string) error {
	return executeRelaunchHostWith(pid, appPath, relaunchHostOps{
		verifyPid:    verifyLinuxHostPid,
		terminate:    shared.TerminatePid,
		isAlive:      isLinuxPidAlive,
		openApp:      func(path string) error { return openLinuxAppWithCdp(path, origArgs, workDir) },
		sleep:        time.Sleep,
		exitTimeout:  GracefulExitTimeout,
		pollInterval: GracefulPollInterval,
		settleDelay:  PostExitSettleDelay,
	})
}
