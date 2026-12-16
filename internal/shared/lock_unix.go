//go:build !windows

package shared

import (
	"errors"
	"os"
	"syscall"
)

func tryLockFile(f *os.File) (bool, error) {
	return flockNonBlocking(f, syscall.LOCK_EX|syscall.LOCK_NB)
}

func trySharedLockFile(f *os.File) (bool, error) {
	return flockNonBlocking(f, syscall.LOCK_SH|syscall.LOCK_NB)
}

func flockNonBlocking(f *os.File, how int) (bool, error) {
	err := syscall.Flock(int(f.Fd()), how)
	if err == nil {
		return true, nil
	}
	if errors.Is(err, syscall.EWOULDBLOCK) || errors.Is(err, syscall.EAGAIN) {
		return false, nil
	}
	return false, err
}

func unlockFile(f *os.File) error {
	return syscall.Flock(int(f.Fd()), syscall.LOCK_UN)
}
