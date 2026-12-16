//go:build darwin

package cdp

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

func probeHostProcs(channelMode string) []HostProc {
	return probeDarwinHostProcs(channelMode)
}

func probeDarwinHostProcs(channelMode string) []HostProc {
	allowStable := channelMode != "insiders"
	allowInsiders := channelMode != "stable"
	res := shared.RunCmd(3*time.Second, "/bin/ps", "-axo", "pid=,etime=,command=")
	if res.Status != 0 {
		return nil
	}
	return ParseDarwinHostProcs(res.Stdout, allowStable, allowInsiders)
}

func isDarwinPidAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	err := syscall.Kill(pid, 0)
	return err == nil || errors.Is(err, syscall.EPERM)
}

func verifyDarwinHostPid(pid int, appPath string) bool {
	res := shared.RunCmd(2*time.Second, "/bin/ps", "-p", strconv.Itoa(pid), "-o", "pid=,etime=,command=")
	if res.Status != 0 {
		return false
	}
	procs := ParseDarwinHostProcs(res.Stdout, true, true)
	for _, p := range procs {
		if p.Pid == pid && p.AppPath == appPath && !p.HasCdpFlag {
			return true
		}
	}
	return false
}

func openDarwinAppWithCdp(appPath string, origArgs []string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmdArgs := append([]string{"-a", appPath, "--args"}, RelaunchArgs(origArgs)...)
	out, err := exec.CommandContext(ctx, "/usr/bin/open", cmdArgs...).CombinedOutput()
	if err != nil {
		msg := strings.TrimSpace(string(out))
		if msg == "" {
			msg = err.Error()
		}
		return fmt.Errorf("open -a %s failed: %s", appPath, msg)
	}
	return nil
}

func LaunchAppWithCdp(appPath string, origArgs []string, _ string) error {
	return openDarwinAppWithCdp(appPath, origArgs)
}

func ExecuteRelaunchHost(pid int, appPath string) error {
	return ExecuteRelaunchHostWithArgs(pid, appPath, nil, "")
}

func ExecuteRelaunchHostWithArgs(pid int, appPath string, origArgs []string, _ string) error {
	return executeRelaunchHostWith(pid, appPath, relaunchHostOps{
		verifyPid:    verifyDarwinHostPid,
		terminate:    shared.TerminatePid,
		isAlive:      isDarwinPidAlive,
		openApp:      func(path string) error { return openDarwinAppWithCdp(path, origArgs) },
		sleep:        time.Sleep,
		exitTimeout:  GracefulExitTimeout,
		pollInterval: GracefulPollInterval,
		settleDelay:  PostExitSettleDelay,
	})
}
