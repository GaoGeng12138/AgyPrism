//go:build windows

package skills

import (
	"os"
	"os/exec"
	"strings"
	"syscall"
)

func revealPathInOS(targetPath string) error {
	targetPath = strings.TrimSpace(targetPath)
	fi, err := os.Stat(targetPath)
	if err != nil {
		return err
	}
	if fi.IsDir() {
		cmd := exec.Command("explorer.exe", targetPath)
		if err := cmd.Start(); err != nil {
			return err
		}
		go func() { _ = cmd.Wait() }()
		return nil
	}
	escaped := strings.ReplaceAll(targetPath, `"`, `\"`)
	cmd := exec.Command("explorer.exe")
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CmdLine: `explorer.exe /select,"` + escaped + `"`,
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

func openPathInOS(targetPath string) error {
	targetPath = strings.TrimSpace(targetPath)
	if _, err := os.Stat(targetPath); err != nil {
		return err
	}
	cmd := exec.Command("cmd.exe", "/c", "start", "", targetPath)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
