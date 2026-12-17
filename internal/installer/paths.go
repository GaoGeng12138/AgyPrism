package installer

import (
	"bytes"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

const (
	InstallDirName  = "agyprism"
	binaryBaseName  = "agyprism"
	daemonPidPrefix = "agyprism-daemon-"
)

func DefaultTargetDir() string {
	if pd := strings.TrimSpace(os.Getenv("PLUGIN_DATA")); pd != "" && !strings.Contains(pd, "${") {
		clean := filepath.Clean(pd)
		// 仅采纳属于 AgyPrism 自身的 PLUGIN_DATA，避免在其他插件子进程（如 agy-fast）中运行 CLI 时被误污染。
		if strings.EqualFold(filepath.Base(clean), InstallDirName) {
			return clean
		}
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".gemini", "antigravity", "plugin_data", InstallDirName)
}

func LegacyTargetDir() string {
	home, _ := os.UserHomeDir()
	if home == "" {
		return ""
	}
	return filepath.Join(home, ".gemini", "antigravity", InstallDirName)
}

func SidecarHostDataDir() string {
	home, _ := os.UserHomeDir()
	if home == "" {
		return ""
	}
	return filepath.Join(home, ".gemini", "antigravity", "sidecar_data", PluginName)
}

func PathsEqual(a, b string) bool {
	ca, cb := filepath.Clean(a), filepath.Clean(b)
	if runtime.GOOS == "windows" {
		return strings.EqualFold(ca, cb)
	}
	return ca == cb
}

// MigrateLegacyDataDir moves user/ and state.json from ~/.gemini/antigravity/agyprism
// into targetDir (PLUGIN_DATA) without overwriting existing files, then cleans obsolete
// runtime directories and removes the legacy directory if empty.
//
// While a pre-migration process still holds a lock under legacy/run, it only copies: that
// process keeps reading its legacy config and stays discoverable by its PID lock so callers
// can stop it first. A later call (after it exits) finishes the cleanup.
func MigrateLegacyDataDir(targetDir string) (bool, error) {
	legacy := LegacyTargetDir()
	if legacy == "" || strings.TrimSpace(targetDir) == "" || PathsEqual(targetDir, legacy) {
		return false, nil
	}
	if !shared.FileExists(legacy) {
		return false, nil
	}

	legacyBusy := legacyRuntimeInUse(filepath.Join(legacy, "run"))
	migrated := false
	dstUserDir := filepath.Join(targetDir, "user")
	legacyUserDir := filepath.Join(legacy, "user")
	if userMigrated, err := migrateLegacyUserTree(legacyUserDir, dstUserDir, true, legacyBusy); err != nil {
		return userMigrated, err
	} else if userMigrated {
		migrated = true
	}

	legacyState := filepath.Join(legacy, "state.json")
	dstState := filepath.Join(targetDir, "state.json")
	if fi, err := os.Lstat(legacyState); err == nil && fi.Mode().IsRegular() {
		if stateMigrated, err := migrateLegacyFile(legacyState, dstState, 0o755, 0o644, legacyBusy); err == nil && stateMigrated {
			migrated = true
		}
	}
	if legacyBusy {
		return migrated, nil
	}

	_ = shared.MoveToTrash(filepath.Join(legacy, "logs"))
	_ = shared.MoveToTrash(filepath.Join(legacy, "run"))
	// Remove legacy root only when empty so unrelated or conflicting user files are never deleted.
	_ = os.Remove(legacy)
	return migrated, nil
}

func filesByteIdentical(a, b string) bool {
	fiA, errA := os.Stat(a)
	fiB, errB := os.Stat(b)
	if errA != nil || errB != nil || !fiA.Mode().IsRegular() || !fiB.Mode().IsRegular() {
		return false
	}
	if fiA.Size() != fiB.Size() {
		return false
	}
	dataA, errA := os.ReadFile(a)
	dataB, errB := os.ReadFile(b)
	if errA != nil || errB != nil {
		return false
	}
	return bytes.Equal(dataA, dataB)
}

func migrateLegacyFile(srcPath, dstPath string, dirPerm, filePerm os.FileMode, legacyBusy bool) (migrated bool, err error) {
	if !shared.FileExists(dstPath) {
		if err := os.MkdirAll(filepath.Dir(dstPath), dirPerm); err != nil {
			return false, err
		}
		data, err := os.ReadFile(srcPath)
		if err != nil {
			return false, err
		}
		if err := WriteFileAtomic(dstPath, data, filePerm); err != nil {
			return false, err
		}
		if !legacyBusy {
			_ = shared.MoveToTrash(srcPath)
		}
		return true, nil
	}
	if !legacyBusy && filesByteIdentical(srcPath, dstPath) {
		_ = shared.MoveToTrash(srcPath)
	}
	return false, nil
}

func migrateLegacyUserTree(srcDir, dstDir string, isUserRoot, legacyBusy bool) (bool, error) {
	entries, err := os.ReadDir(srcDir)
	if err != nil {
		if os.IsNotExist(err) {
			return false, nil
		}
		return false, err
	}
	migrated := false
	for _, e := range entries {
		if e.Type()&os.ModeSymlink != 0 {
			continue
		}
		srcPath := filepath.Join(srcDir, e.Name())
		dstPath := filepath.Join(dstDir, e.Name())
		if e.IsDir() {
			subMigrated, subErr := migrateLegacyUserTree(srcPath, dstPath, false, legacyBusy)
			if subMigrated {
				migrated = true
			}
			if subErr != nil {
				return migrated, subErr
			}
			continue
		}
		perm := os.FileMode(0o644)
		if isUserRoot && e.Name() == "config.json" {
			perm = 0o600
		}
		fileMigrated, fErr := migrateLegacyFile(srcPath, dstPath, 0o700, perm, legacyBusy)
		if fileMigrated {
			migrated = true
		}
		if fErr != nil {
			return migrated, fErr
		}
	}
	if !legacyBusy {
		if remaining, rErr := os.ReadDir(srcDir); rErr == nil && len(remaining) == 0 {
			_ = shared.MoveToTrash(srcDir)
		}
	}
	return migrated, nil
}

// legacyRuntimeInUse reports whether any lock under legacy/run is held. Current versions never lock
// there (RuntimeDir moved), so any holder is a pre-migration process.
func legacyRuntimeInUse(runDir string) bool {
	entries, err := os.ReadDir(runDir)
	if err != nil {
		return false
	}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		if _, active := shared.ReadActiveLockPid(filepath.Join(runDir, e.Name())); active {
			return true
		}
	}
	return false
}

// CleanupPluginBin removes leftover updater/rollback/staged binaries from pluginDir/bin.
func CleanupPluginBin(binDir string) []string {
	removed := []string{}
	entries, err := os.ReadDir(binDir)
	if err != nil {
		return removed
	}
	keep := map[string]bool{BinaryName(): true, BinaryName() + ".prev": true}
	for _, e := range entries {
		name := e.Name()
		if keep[name] || e.IsDir() {
			continue
		}
		isManaged := false
		if strings.HasPrefix(name, binaryBaseName) {
			isManaged = strings.HasPrefix(name, binaryBaseName+"-") ||
				strings.HasSuffix(name, ".old") ||
				strings.HasSuffix(name, ".tmp") ||
				strings.HasSuffix(name, ".failed") ||
				strings.HasSuffix(name, ".rollback")
		} else if strings.HasPrefix(name, "."+binaryBaseName) {
			isManaged = strings.HasSuffix(name, ".new") || strings.HasSuffix(name, ".tmp")
		}
		if isManaged && os.Remove(filepath.Join(binDir, name)) == nil {
			removed = append(removed, name)
		}
	}
	return removed
}

func BinaryNameForOS(goos string) string {
	if strings.EqualFold(strings.TrimSpace(goos), "windows") {
		return binaryBaseName + ".exe"
	}
	return binaryBaseName
}

func BinaryName() string {
	return BinaryNameForOS(runtime.GOOS)
}

func StopRunningDaemonProcesses() []int {
	stopped := []int{}
	var activePaths []string
	candidates := []string{shared.RuntimeDir()}
	if legacy := LegacyTargetDir(); legacy != "" {
		candidates = append(candidates, filepath.Join(legacy, "run"))
	}
	if tmp := os.TempDir(); tmp != "" {
		candidates = append(candidates, tmp)
	}
	dirs := make([]string, 0, len(candidates))
	for _, d := range candidates {
		if d == "" {
			continue
		}
		dup := false
		for _, prev := range dirs {
			if PathsEqual(prev, d) {
				dup = true
				break
			}
		}
		if !dup {
			dirs = append(dirs, d)
		}
	}
	for _, dir := range dirs {
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, e := range entries {
			name := e.Name()
			if !strings.HasPrefix(name, daemonPidPrefix) || !strings.HasSuffix(name, ".pid") {
				continue
			}
			pidPath := filepath.Join(dir, name)
			if !shared.IsLockFileOwnedByCurrentUser(pidPath) {
				continue
			}
			pid, active := shared.ReadActiveLockPid(pidPath)
			if active && pid > 0 && pid != os.Getpid() {
				if shared.TerminateDaemonPid(pid) == nil {
					stopped = append(stopped, pid)
					activePaths = append(activePaths, pidPath)
				}
			}
		}
	}
	for _, pidPath := range activePaths {
		for i := 0; i < 20; i++ {
			if _, active := shared.ReadActiveLockPid(pidPath); !active {
				break
			}
			shared.SleepMs(100)
		}
	}
	return stopped
}
