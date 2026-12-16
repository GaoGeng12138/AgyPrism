//go:build windows

package daemon

import (
	"os"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/sys/windows"
)

// startConfigWatcher watches directories holding config.json/custom.css/state.json and optional --core-dir
// via Win32 change notifications so external edits trigger Sync immediately without tight polling.
func startConfigWatcher(dirs []watchDirSpec, onChange func(), _ ...string) (func(), bool) {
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
	wantedDirs := make([]watchDirSpec, 0, len(dirs))
	seen := map[string]int{}
	for _, spec := range dirs {
		if spec.path == "" {
			continue
		}
		if idx, exists := seen[spec.path]; exists {
			if spec.recursive {
				wantedDirs[idx].recursive = true
			}
			continue
		}
		seen[spec.path] = len(wantedDirs)
		wantedDirs = append(wantedDirs, spec)
	}
	watched := map[string]bool{}
	syncDirWatches := func() {
		for _, spec := range wantedDirs {
			if watched[spec.path] || len(handles) >= maxWaitObjects {
				continue
			}
			fi, statErr := os.Stat(spec.path)
			if statErr != nil || !fi.IsDir() {
				continue
			}
			h, fErr := windows.FindFirstChangeNotification(spec.path, spec.recursive, notifyMask)
			if fErr != nil || h == windows.InvalidHandle {
				continue
			}
			handles = append(handles, h)
			handleDirs = append(handleDirs, spec.path)
			watched[spec.path] = true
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
