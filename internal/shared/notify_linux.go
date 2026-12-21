//go:build linux

package shared

import (
	"context"
	"os/exec"
)

func sendPlatformNotification(ctx context.Context, title, body, kind string) error {
	bin, err := exec.LookPath("notify-send")
	if err != nil {
		return err
	}
	urgency := "normal"
	if kind == "error" || kind == "approval" {
		urgency = "critical"
	}
	cmd := exec.CommandContext(ctx, bin, "--app-name=AgyPrism", "--urgency="+urgency, "--", title, body)
	return cmd.Run()
}
