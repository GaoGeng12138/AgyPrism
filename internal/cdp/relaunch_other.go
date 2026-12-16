//go:build !darwin && !linux && !windows

package cdp

import "errors"

func probeHostProcs(string) []HostProc { return nil }

func LaunchAppWithCdp(string, []string, string) error {
	return errors.New("launch with cdp is not supported on this platform")
}

func ExecuteRelaunchHost(int, string) error {
	return errors.New("relaunch-host is not supported on this platform")
}

func ExecuteRelaunchHostWithArgs(int, string, []string, string) error {
	return errors.New("relaunch-host is not supported on this platform")
}
