//go:build !windows

package skills

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

func revealPathInOS(targetPath string) error {
	targetPath = strings.TrimSpace(targetPath)
	fi, err := os.Stat(targetPath)
	if err != nil {
		return err
	}
	var cmd *exec.Cmd
	if runtime.GOOS == "darwin" {
		if fi.IsDir() {
			cmd = exec.Command("open", targetPath)
		} else {
			cmd = exec.Command("open", "-R", targetPath)
		}
	} else {
		dir := targetPath
		if !fi.IsDir() {
			dir = filepath.Dir(targetPath)
		}
		cmd = exec.Command("xdg-open", dir)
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
	var cmd *exec.Cmd
	if runtime.GOOS == "darwin" {
		cmd = exec.Command("open", targetPath)
	} else {
		cmd = exec.Command("xdg-open", targetPath)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
