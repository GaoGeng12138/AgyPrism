//go:build windows

package pane

import (
	"os/exec"
	"strings"
	"syscall"
)

// formatWindowsExplorerSelectCmdLine produces an explorer.exe command line where /select, stays
// unquoted while the target path is quoted, because explorer.exe rejects quoted "/select,<path>".
func formatWindowsExplorerSelectCmdLine(targetPath string) string {
	escaped := strings.ReplaceAll(strings.TrimSpace(targetPath), `"`, `\"`)
	return `explorer.exe /select,"` + escaped + `"`
}

func revealPathInOS(targetPath string) error {
	cmd := exec.Command("explorer.exe")
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CmdLine: formatWindowsExplorerSelectCmdLine(targetPath),
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
