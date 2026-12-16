package shared

import (
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// InstanceLock holds an OS-managed exclusive advisory lock for single-instance daemon coordination.
type InstanceLock struct {
	file *os.File
}

// TryAcquireInstanceLock attempts a non-blocking exclusive OS lock on path.
// On success, it records the current PID in the file and returns (lock, pid, true, nil).
// If another live process holds the lock, it returns (nil, holderPid, false, nil).
func TryAcquireInstanceLock(path string) (lock *InstanceLock, holderPid int, acquired bool, err error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, 0, false, err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, 0, false, err
	}
	ok, err := tryLockFile(f)
	if err != nil {
		_ = f.Close()
		return nil, 0, false, err
	}
	if !ok {
		pid := readPidFromOpenFile(f)
		_ = f.Close()
		return nil, pid, false, nil
	}
	pid := os.Getpid()
	s := strconv.Itoa(pid) + "\n"
	if err := f.Truncate(0); err != nil {
		_ = unlockFile(f)
		_ = f.Close()
		return nil, 0, false, err
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		_ = unlockFile(f)
		_ = f.Close()
		return nil, 0, false, err
	}
	if _, err := f.Write([]byte(s)); err != nil {
		_ = unlockFile(f)
		_ = f.Close()
		return nil, 0, false, err
	}
	return &InstanceLock{file: f}, pid, true, nil
}

// Release truncates the recorded PID, releases the OS lock, and closes the file descriptor.
// The lock file itself is intentionally left on disk to avoid Unix flock unlink split-brain races.
func (l *InstanceLock) Release() {
	if l == nil || l.file == nil {
		return
	}
	_ = l.file.Truncate(0)
	_ = unlockFile(l.file)
	_ = l.file.Close()
	l.file = nil
}

// ReadActiveLockPid probes whether path is currently locked by a live process and returns its PID.
// It uses a non-blocking shared lock so concurrent probes do not contend with one another.
func ReadActiveLockPid(path string) (int, bool) {
	f, err := os.Open(path)
	if err != nil {
		return 0, false
	}
	defer f.Close()
	ok, err := trySharedLockFile(f)
	if err != nil {
		return 0, false
	}
	if ok {
		_ = unlockFile(f)
		return 0, false
	}
	return readPidFromOpenFile(f), true
}

func readPidFromOpenFile(f *os.File) int {
	var buf [32]byte
	n, _ := f.ReadAt(buf[:], 0)
	pid, err := strconv.Atoi(strings.TrimSpace(string(buf[:n])))
	if err != nil || pid <= 0 {
		return 0
	}
	return pid
}
