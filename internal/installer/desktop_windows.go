//go:build windows

package installer

import (
	"strings"

	"golang.org/x/sys/windows"
)

// osUserDesktopDir resolves the real Windows Desktop known folder (including OneDrive/custom redirects).
func osUserDesktopDir() string {
	p, err := windows.KnownFolderPath(windows.FOLDERID_Desktop, 0)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(p)
}
