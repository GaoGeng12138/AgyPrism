package shared

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

var trashFuncOverride func(absPath string) error

// SetTrashFuncForTest overrides the OS trash backend during tests so temporary fixtures
// do not pollute the developer's real Recycle Bin / Trash.
func SetTrashFuncForTest(fn func(absPath string) error) func() {
	prev := trashFuncOverride
	trashFuncOverride = fn
	return func() { trashFuncOverride = prev }
}

func samePath(a, b string) bool {
	ca, cb := filepath.Clean(a), filepath.Clean(b)
	if runtime.GOOS == "windows" {
		return strings.EqualFold(ca, cb)
	}
	return ca == cb
}

// ValidateTrashTarget ensures a path is safe to move to the OS Trash / Recycle Bin
// (non-empty, not filesystem root, not the user's home/parent directory, and not the OS temp root).
func ValidateTrashTarget(path string) (string, error) {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return "", errors.New("refusing to trash empty path")
	}
	abs, err := filepath.Abs(trimmed)
	if err != nil {
		return "", err
	}
	abs = filepath.Clean(abs)
	if abs == "" || abs == "." || abs == string(filepath.Separator) || filepath.Dir(abs) == abs {
		return "", fmt.Errorf("refusing to trash root path %q", abs)
	}
	if home, err := os.UserHomeDir(); err == nil && strings.TrimSpace(home) != "" {
		cleanHome := filepath.Clean(home)
		if samePath(abs, cleanHome) {
			return "", fmt.Errorf("refusing to trash home directory %q", abs)
		}
		if parent := filepath.Dir(cleanHome); parent != "" && parent != cleanHome && samePath(abs, parent) {
			return "", fmt.Errorf("refusing to trash users directory %q", abs)
		}
	}
	if tmp := strings.TrimSpace(os.TempDir()); tmp != "" {
		if tmpAbs, err := filepath.Abs(tmp); err == nil && samePath(abs, tmpAbs) {
			return "", fmt.Errorf("refusing to trash system temp directory %q", abs)
		}
	}
	return abs, nil
}

func pathGone(absPath string) bool {
	_, err := os.Lstat(absPath)
	return os.IsNotExist(err)
}

// MoveToTrash moves an existing file or directory to the OS Recycle Bin / Trash.
// It is idempotent when the target does not exist and never permanently deletes files.
func MoveToTrash(path string) error {
	abs, err := ValidateTrashTarget(path)
	if err != nil {
		return err
	}
	if _, err := os.Lstat(abs); err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	if trashFuncOverride != nil {
		return trashFuncOverride(abs)
	}
	return moveToTrashOS(abs)
}
