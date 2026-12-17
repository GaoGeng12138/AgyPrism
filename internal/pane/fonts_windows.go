//go:build windows

package pane

import "golang.org/x/sys/windows/registry"

const winFontsRegPath = `SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts`

func scanInstalledSystemFonts() []string {
	var names []string
	readKey := func(root registry.Key) {
		k, err := registry.OpenKey(root, winFontsRegPath, registry.QUERY_VALUE)
		if err != nil {
			return
		}
		defer k.Close()
		vals, err := k.ReadValueNames(0)
		if err != nil {
			return
		}
		names = append(names, vals...)
	}
	readKey(registry.LOCAL_MACHINE)
	readKey(registry.CURRENT_USER)
	return names
}
