//go:build windows

package daemon

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/sys/windows"
)

// startConfigWatcher watches directories holding config.json/custom.css/state.json via Win32
// change notifications so external edits trigger Sync immediately without tight polling.
func startConfigWatcher(dirs []string, onChange func(), _ ...string) (func(), bool) {
	const notifyMask = windows.FILE_NOTIFY_CHANGE_FILE_NAME |
		windows.FILE_NOTIFY_CHANGE_DIR_NAME |
		windows.FILE_NOTIFY_CHANGE_LAST_WRITE |
		windows.FILE_NOTIFY_CHANGE_SIZE

	stopEv, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		return func() {}, false
	}

	const maxWaitObjects = 64

	handles := []windows.Handle{stopEv}
	handleDirs := []string{""}
	wantedDirs := make([]string, 0, len(dirs))
	seen := map[string]bool{}
	for _, dir := range dirs {
		if dir == "" || seen[dir] {
			continue
		}
		seen[dir] = true
		wantedDirs = append(wantedDirs, dir)
	}
	watched := map[string]bool{}
	syncDirWatches := func() {
		for _, dir := range wantedDirs {
			if watched[dir] || len(handles) >= maxWaitObjects {
				continue
			}
			fi, statErr := os.Stat(dir)
			if statErr != nil || !fi.IsDir() {
				continue
			}
			// Watch user/ recursively so drop-in user/themes/<id>/* edits wake Sync immediately,
			// while keeping rootDir non-recursive so logs/sidecar.log writes never cause wake loops.
			base := strings.ToLower(filepath.Base(filepath.Clean(dir)))
			watchSubtree := base == "user" || base == "themes"
			h, fErr := windows.FindFirstChangeNotification(dir, watchSubtree, notifyMask)
			if fErr != nil || h == windows.InvalidHandle {
				continue
			}
			handles = append(handles, h)
			handleDirs = append(handleDirs, dir)
			watched[dir] = true
		}
	}
	syncDirWatches()
	if len(handles) < 2 {
		_ = windows.CloseHandle(stopEv)
		return func() {}, false
	}

	var stopped atomic.Bool
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer func() {
			for i := 1; i < len(handles); i++ {
				_ = windows.FindCloseChangeNotification(handles[i])
			}
			_ = windows.CloseHandle(stopEv)
		}()
		var debounce *time.Timer
		defer func() {
			if debounce != nil {
				debounce.Stop()
			}
		}()
		for {
			event, waitErr := windows.WaitForMultipleObjects(handles, false, windows.INFINITE)
			if waitErr != nil || event == windows.WAIT_OBJECT_0 {
				return
			}
			idx := int(event - windows.WAIT_OBJECT_0)
			if idx < 1 || idx >= len(handles) {
				continue
			}
			if err := windows.FindNextChangeNotification(handles[idx]); err != nil {
				_ = windows.FindCloseChangeNotification(handles[idx])
				deadDir := handleDirs[idx]
				delete(watched, deadDir)
				handles = append(handles[:idx], handles[idx+1:]...)
				handleDirs = append(handleDirs[:idx], handleDirs[idx+1:]...)
				syncDirWatches()
				if len(handles) < 2 {
					return
				}
				continue
			}
			if len(watched) < len(wantedDirs) {
				syncDirWatches()
			}
			// Coalesce atomic temp-write + rename bursts into one Sync wake.
			if debounce != nil {
				debounce.Stop()
			}
			debounce = time.AfterFunc(30*time.Millisecond, func() {
				if !stopped.Load() {
					onChange()
				}
			})
		}
	}()

	var once sync.Once
	return func() {
		once.Do(func() {
			stopped.Store(true)
			_ = windows.SetEvent(stopEv)
			<-done
		})
	}, true
}
