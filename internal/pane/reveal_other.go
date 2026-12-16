//go:build !windows

package pane

import (
	"os/exec"
	"path/filepath"
	"runtime"
)

func revealPathInOS(targetPath string) error {
	if runtime.GOOS != "darwin" {
		return openFolderInOS(filepath.Dir(targetPath))
	}
	cmd := exec.Command("/usr/bin/open", "-R", targetPath)
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
