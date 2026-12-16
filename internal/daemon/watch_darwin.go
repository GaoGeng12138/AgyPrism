//go:build darwin

package daemon

import (
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/sys/unix"
)

var darwinWatchedFiles = [...]string{
	"config.json",
	"custom.css",
	"custom.js",
	"i18n.override.json",
	"state.json",
	"DevToolsActivePort",
	"theme.json",
	"palette.json",
	"base.css",
	"craft.css",
	"icons.css",
	"telemetry.css",
	"hook.js",
}

// startConfigWatcher watches directories and known config files via macOS kqueue (EVFILT_VNODE)
// so both atomic renames and in-place edits trigger Sync immediately without tight polling.
func startConfigWatcher(dirs []string, onChange func(), extraFiles ...string) (func(), bool) {
	const vnodeMask = unix.NOTE_WRITE |
		unix.NOTE_EXTEND |
		unix.NOTE_ATTRIB |
		unix.NOTE_RENAME |
		unix.NOTE_DELETE |
		unix.NOTE_LINK

	kq, err := unix.Kqueue()
	if err != nil {
		return func() {}, false
	}
	unix.CloseOnExec(kq)

	var stopPipe [2]int
	if err := unix.Pipe(stopPipe[:]); err != nil {
		_ = unix.Close(kq)
		return func() {}, false
	}
	unix.CloseOnExec(stopPipe[0])
	unix.CloseOnExec(stopPipe[1])
	_ = unix.SetNonblock(stopPipe[0], true)
	_ = unix.SetNonblock(stopPipe[1], true)

	seen := map[string]bool{}
	dirFDs := map[int]string{}
	dirToFD := map[string]int{}
	fileFDs := map[string]int{} // path -> fd
	fdToFile := map[int]string{}

	registerFD := func(fd int, filter int16, fflags uint32) error {
		ev := unix.Kevent_t{
			Ident:  uint64(fd),
			Filter: filter,
			Flags:  unix.EV_ADD | unix.EV_CLEAR,
			Fflags: fflags,
		}
		_, kErr := unix.Kevent(kq, []unix.Kevent_t{ev}, nil, nil)
		return kErr
	}

	if err := registerFD(stopPipe[0], unix.EVFILT_READ, 0); err != nil {
		_ = unix.Close(stopPipe[0])
		_ = unix.Close(stopPipe[1])
		_ = unix.Close(kq)
		return func() {}, false
	}

	watchDir := func(dir string) bool {
		if dir == "" {
			return false
		}
		if _, exists := dirToFD[dir]; exists {
			return true
		}
		fi, statErr := os.Stat(dir)
		if statErr != nil || !fi.IsDir() {
			return false
		}
		fd, oErr := unix.Open(dir, unix.O_EVTONLY|unix.O_CLOEXEC, 0)
		if oErr != nil {
			return false
		}
		if kErr := registerFD(fd, unix.EVFILT_VNODE, vnodeMask); kErr != nil {
			_ = unix.Close(fd)
			return false
		}
		dirFDs[fd] = dir
		dirToFD[dir] = fd
		return true
	}

	for _, dir := range dirs {
		if dir == "" || seen[dir] {
			continue
		}
		seen[dir] = true
		watchDir(dir)
	}
	if len(dirToFD) == 0 {
		_ = unix.Close(stopPipe[0])
		_ = unix.Close(stopPipe[1])
		_ = unix.Close(kq)
		return func() {}, false
	}

	watchedNames := make([]string, 0, len(darwinWatchedFiles)+len(extraFiles))
	seenName := make(map[string]bool, len(darwinWatchedFiles)+len(extraFiles))
	for _, name := range darwinWatchedFiles {
		seenName[name] = true
		watchedNames = append(watchedNames, name)
	}
	for _, name := range extraFiles {
		name = filepath.Base(name)
		if name == "" || name == "." || seenName[name] {
			continue
		}
		seenName[name] = true
		watchedNames = append(watchedNames, name)
	}

	// Watch requested directories (including user/ created after startup), known config files,
	// and user/themes/<id>/ folders directly, because kqueue directory vnodes do not fire on in-place file writes.
	syncFileWatches := func() {
		for _, dir := range dirs {
			watchDir(dir)
			if filepath.Base(filepath.Clean(dir)) == "user" {
				themesRoot := filepath.Join(dir, "themes")
				if watchDir(themesRoot) {
					if subs, rErr := os.ReadDir(themesRoot); rErr == nil {
						for _, e := range subs {
							if e.IsDir() {
								watchDir(filepath.Join(themesRoot, e.Name()))
							}
						}
					}
				}
			}
		}
		for dir := range dirToFD {
			for _, name := range watchedNames {
				p := filepath.Join(dir, name)
				if _, already := fileFDs[p]; already {
					continue
				}
				fd, oErr := unix.Open(p, unix.O_EVTONLY|unix.O_CLOEXEC, 0)
				if oErr != nil {
					continue
				}
				if kErr := registerFD(fd, unix.EVFILT_VNODE, vnodeMask); kErr != nil {
					_ = unix.Close(fd)
					continue
				}
				fileFDs[p] = fd
				fdToFile[fd] = p
			}
		}
	}
	syncFileWatches()

	var stopped atomic.Bool
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer func() {
			for fd := range dirFDs {
				_ = unix.Close(fd)
			}
			for fd := range fdToFile {
				_ = unix.Close(fd)
			}
			_ = unix.Close(stopPipe[0])
			_ = unix.Close(stopPipe[1])
			_ = unix.Close(kq)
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

		events := make([]unix.Kevent_t, 32)
		for {
			n, kErr := unix.Kevent(kq, nil, events, nil)
			if kErr != nil {
				if kErr == unix.EINTR {
					continue
				}
				return
			}
			if n <= 0 {
				continue
			}

			gotEvent := false
			needResync := false
			for i := 0; i < n; i++ {
				ev := events[i]
				fd := int(ev.Ident)
				if fd == stopPipe[0] {
					return
				}
				if ev.Filter != unix.EVFILT_VNODE {
					continue
				}
				gotEvent = true
				if dirPath, isDir := dirFDs[fd]; isDir {
					if ev.Fflags&(unix.NOTE_DELETE|unix.NOTE_RENAME) != 0 {
						delete(dirFDs, fd)
						if curFD, ok := dirToFD[dirPath]; ok && curFD == fd {
							delete(dirToFD, dirPath)
						}
						_ = unix.Close(fd)
					}
					needResync = true
				} else if p, isFile := fdToFile[fd]; isFile && (ev.Fflags&(unix.NOTE_DELETE|unix.NOTE_RENAME) != 0) {
					delete(fdToFile, fd)
					delete(fileFDs, p)
					_ = unix.Close(fd)
					needResync = true
				}
			}
			if needResync {
				syncFileWatches()
			}
			if !gotEvent {
				continue
			}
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
