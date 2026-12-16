//go:build linux

package daemon

import (
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/sys/unix"
)

// startConfigWatcher watches directories holding config.json/custom.css/state.json and user/themes/<id>/
// via Linux inotify so external edits trigger Sync immediately without tight polling.
func startConfigWatcher(dirs []string, onChange func(), _ ...string) (func(), bool) {
	const mask = unix.IN_CLOSE_WRITE |
		unix.IN_MOVED_TO |
		unix.IN_CREATE |
		unix.IN_DELETE |
		unix.IN_MODIFY |
		unix.IN_ATTRIB

	ifd, err := unix.InotifyInit1(unix.IN_CLOEXEC | unix.IN_NONBLOCK)
	if err != nil {
		return func() {}, false
	}

	watched := 0
	seen := map[string]bool{}
	addWatch := func(dir string, refresh bool) {
		if dir == "" || (!refresh && seen[dir]) {
			return
		}
		fi, statErr := os.Stat(dir)
		if statErr != nil || !fi.IsDir() {
			return
		}
		if _, wErr := unix.InotifyAddWatch(ifd, dir, mask); wErr == nil {
			if !seen[dir] {
				seen[dir] = true
				watched++
			}
		}
	}
	syncDirWatches := func() {
		for _, dir := range dirs {
			addWatch(dir, true)
			if filepath.Base(filepath.Clean(dir)) != "user" {
				continue
			}
			themesRoot := filepath.Join(dir, "themes")
			addWatch(themesRoot, true)
			if subs, rErr := os.ReadDir(themesRoot); rErr == nil {
				for _, e := range subs {
					if e.IsDir() {
						addWatch(filepath.Join(themesRoot, e.Name()), true)
					}
				}
			}
		}
	}
	syncDirWatches()
	if watched == 0 {
		_ = unix.Close(ifd)
		return func() {}, false
	}

	var stopPipe [2]int
	if err := unix.Pipe2(stopPipe[:], unix.O_CLOEXEC|unix.O_NONBLOCK); err != nil {
		_ = unix.Close(ifd)
		return func() {}, false
	}

	var stopped atomic.Bool
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer func() {
			_ = unix.Close(ifd)
			_ = unix.Close(stopPipe[0])
			_ = unix.Close(stopPipe[1])
		}()

		var (
			debounceMu sync.Mutex
			debounce   *time.Timer
		)
		cancelDebounce := func() {
			debounceMu.Lock()
			if debounce != nil {
				debounce.Stop()
				debounce = nil
			}
			debounceMu.Unlock()
		}
		defer cancelDebounce()

		buf := make([]byte, 4096)
		pollFds := []unix.PollFd{
			{Fd: int32(stopPipe[0]), Events: unix.POLLIN},
			{Fd: int32(ifd), Events: unix.POLLIN},
		}

		for {
			pollFds[0].Revents = 0
			pollFds[1].Revents = 0
			n, pErr := unix.Poll(pollFds, -1)
			if pErr != nil {
				if pErr == unix.EINTR {
					continue
				}
				return
			}
			if n <= 0 {
				continue
			}
			if pollFds[0].Revents&(unix.POLLIN|unix.POLLHUP|unix.POLLERR) != 0 {
				return
			}
			if pollFds[1].Revents&(unix.POLLERR|unix.POLLNVAL) != 0 {
				return
			}
			if pollFds[1].Revents&unix.POLLIN == 0 {
				continue
			}

			gotEvent := false
			for {
				rn, rErr := unix.Read(ifd, buf)
				if rn > 0 {
					gotEvent = true
					continue
				}
				if rErr == unix.EINTR {
					continue
				}
				break
			}
			if !gotEvent {
				continue
			}
			syncDirWatches()
			// Coalesce atomic temp-write + rename bursts into one Sync wake.
			debounceMu.Lock()
			if debounce != nil {
				debounce.Stop()
			}
			debounce = time.AfterFunc(30*time.Millisecond, func() {
				if !stopped.Load() {
					onChange()
				}
			})
			debounceMu.Unlock()
		}
	}()

	var once sync.Once
	return func() {
		once.Do(func() {
			stopped.Store(true)
			_, _ = unix.Write(stopPipe[1], []byte{1})
			<-done
		})
	}, true
}
