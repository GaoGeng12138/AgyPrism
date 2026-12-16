//go:build !windows && !darwin && !linux

package shared

import "fmt"

func moveToTrashOS(absPath string) error {
	return fmt.Errorf("moving %s to OS trash is not supported on this platform", absPath)
}
