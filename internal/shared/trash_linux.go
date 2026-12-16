//go:build linux

package shared

import (
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

func moveToTrashOS(absPath string) error {
	if gio, err := exec.LookPath("gio"); err == nil {
		res := RunCmd(10*time.Second, gio, "trash", absPath)
		if res.Status == 0 || pathGone(absPath) {
			return nil
		}
	}
	if trashPut, err := exec.LookPath("trash-put"); err == nil {
		res := RunCmd(10*time.Second, trashPut, absPath)
		if res.Status == 0 || pathGone(absPath) {
			return nil
		}
	}
	return moveToFreeDesktopTrash(absPath)
}

// moveToFreeDesktopTrash implements the FreeDesktop.org Trash v1.0 layout in pure Go
// for headless Linux systems without gio/trash-put installed.
func moveToFreeDesktopTrash(absPath string) error {
	dataHome := strings.TrimSpace(os.Getenv("XDG_DATA_HOME"))
	if dataHome == "" {
		home, err := os.UserHomeDir()
		if err != nil || home == "" {
			return fmt.Errorf("cannot locate user trash directory for %s", absPath)
		}
		dataHome = filepath.Join(home, ".local", "share")
	}
	trashDir := filepath.Join(dataHome, "Trash")
	filesDir := filepath.Join(trashDir, "files")
	infoDir := filepath.Join(trashDir, "info")
	if err := os.MkdirAll(filesDir, 0o700); err != nil {
		return err
	}
	if err := os.MkdirAll(infoDir, 0o700); err != nil {
		return err
	}
	base := filepath.Base(absPath)
	now := time.Now().Format("2006-01-02T15:04:05")
	encodedPath := escapeTrashPath(absPath)
	for n := 0; n < 10000; n++ {
		name := base
		if n > 0 {
			name = fmt.Sprintf("%s.%d", base, n)
		}
		infoPath := filepath.Join(infoDir, name+".trashinfo")
		f, err := os.OpenFile(infoPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			if os.IsExist(err) {
				continue
			}
			return err
		}
		infoBody := fmt.Sprintf("[Trash Info]\nPath=%s\nDeletionDate=%s\n", encodedPath, now)
		_, wErr := f.WriteString(infoBody)
		cErr := f.Close()
		if wErr != nil || cErr != nil {
			_ = os.Remove(infoPath)
			if wErr != nil {
				return wErr
			}
			return cErr
		}
		dst := filepath.Join(filesDir, name)
		if err := os.Rename(absPath, dst); err != nil {
			_ = os.Remove(infoPath)
			return err
		}
		return nil
	}
	return fmt.Errorf("exhausted trash filename slots for %s", absPath)
}

func escapeTrashPath(absPath string) string {
	parts := strings.Split(absPath, "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return strings.Join(parts, "/")
}
