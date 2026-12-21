//go:build !windows && !darwin && !linux

package shared

import "context"

func sendPlatformNotification(_ context.Context, _, _, _ string) error {
	return nil
}
