package daemon

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestStartConfigWatcherRecursiveCoreDir(t *testing.T) {
	tmp := t.TempDir()
	rootDir := filepath.Join(tmp, "root")
	logsDir := filepath.Join(rootDir, "logs")
	coreDir := filepath.Join(tmp, "custom-core")
	stylesDir := filepath.Join(coreDir, "styles")
	if err := os.MkdirAll(logsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(stylesDir, 0o755); err != nil {
		t.Fatal(err)
	}

	changed := make(chan struct{}, 8)
	stop, ok := startConfigWatcher([]watchDirSpec{
		{path: rootDir, recursive: false},
		{path: coreDir, recursive: true},
	}, func() {
		select {
		case changed <- struct{}{}:
		default:
		}
	})
	if !ok {
		t.Skip("config watcher unavailable on this platform")
	}
	defer stop()

	// Writes inside rootDir/logs/ must not wake the watcher (prevents sidecar.log feedback loops).
	if err := os.WriteFile(filepath.Join(logsDir, "sidecar.log"), []byte("log line\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	select {
	case <-changed:
		t.Fatal("non-recursive rootDir watcher unexpectedly fired on logs/sidecar.log write")
	case <-time.After(150 * time.Millisecond):
	}

	// Writes inside a nested subdirectory of --core-dir must wake the watcher immediately.
	if err := os.WriteFile(filepath.Join(stylesDir, "base.css"), []byte("body { color: red; }\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	select {
	case <-changed:
	case <-time.After(2 * time.Second):
		t.Fatal("recursive coreDir watcher did not fire on nested styles/base.css write")
	}
}
