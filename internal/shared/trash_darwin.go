//go:build darwin

package shared

import (
	"context"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

func moveToTrashOS(absPath string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if FileExists("/usr/bin/trash") {
		out, err := exec.CommandContext(ctx, "/usr/bin/trash", absPath).CombinedOutput()
		if err == nil || pathGone(absPath) {
			return nil
		}
		return fmt.Errorf("trash %s failed: %v (%s)", absPath, err, strings.TrimSpace(string(out)))
	}
	if _, err := exec.LookPath("/usr/bin/osascript"); err == nil {
		out, err := exec.CommandContext(ctx, "/usr/bin/osascript",
			"-e", "on run argv",
			"-e", `tell application "Finder" to delete POSIX file (item 1 of argv)`,
			"-e", "end run",
			absPath,
		).CombinedOutput()
		if err == nil || pathGone(absPath) {
			return nil
		}
		return fmt.Errorf("Finder trash %s failed: %v (%s)", absPath, err, strings.TrimSpace(string(out)))
	}
	return fmt.Errorf("no macOS trash utility available for %s", absPath)
}
