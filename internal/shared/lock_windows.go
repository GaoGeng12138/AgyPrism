//go:build windows

package shared

import (
	"errors"
	"os"

	"golang.org/x/sys/windows"
)

// Lock a single sentinel byte far past EOF so Windows mandatory range locks do not block
// doctor/install from reading the PID bytes at offset 0.
const winLockByteOffset = 0x7FFFFFFF

func tryLockFile(f *os.File) (bool, error) {
	return lockSentinelByte(f, windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY)
}

func trySharedLockFile(f *os.File) (bool, error) {
	return lockSentinelByte(f, windows.LOCKFILE_FAIL_IMMEDIATELY)
}

func lockSentinelByte(f *os.File, flags uint32) (bool, error) {
	var ol windows.Overlapped
	ol.Offset = winLockByteOffset
	err := windows.LockFileEx(
		windows.Handle(f.Fd()),
		flags,
		0, 1, 0, &ol,
	)
	if err == nil {
		return true, nil
	}
	if errors.Is(err, windows.ERROR_LOCK_VIOLATION) {
		return false, nil
	}
	return false, err
}

func unlockFile(f *os.File) error {
	var ol windows.Overlapped
	ol.Offset = winLockByteOffset
	return windows.UnlockFileEx(windows.Handle(f.Fd()), 0, 1, 0, &ol)
}
