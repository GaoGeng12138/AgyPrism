//go:build darwin

package shared

import (
	"context"
	"os/exec"
)

func sendPlatformNotification(ctx context.Context, title, body, _ string) error {
	script := `on run argv
  set nTitle to item 1 of argv
  set nBody to item 2 of argv
  display notification nBody with title nTitle
end run`
	cmd := exec.CommandContext(ctx, "/usr/bin/osascript", "-e", script, "--", title, body)
	return cmd.Run()
}
