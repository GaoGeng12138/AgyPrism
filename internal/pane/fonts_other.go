//go:build !windows

package pane

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

func scanInstalledSystemFonts() []string {
	// 优先使用 fc-list（Linux 与已装 fontconfig 的 macOS 均极快）
	if out, err := exec.Command("fc-list", ":", "family").Output(); err == nil && len(out) > 0 {
		var names []string
		for _, line := range strings.Split(string(out), "\n") {
			for _, part := range strings.Split(line, ",") {
				if p := strings.TrimSpace(part); p != "" {
					names = append(names, p)
				}
			}
		}
		if len(names) > 0 {
			return names
		}
	}

	// 回退：扫描常见系统与用户字体目录
	home, _ := os.UserHomeDir()
	var dirs []string
	if runtime.GOOS == "darwin" {
		dirs = []string{
			"/System/Library/Fonts",
			"/Library/Fonts",
			filepath.Join(home, "Library", "Fonts"),
		}
	} else {
		dirs = []string{
			"/usr/share/fonts",
			"/usr/local/share/fonts",
			filepath.Join(home, ".local", "share", "fonts"),
			filepath.Join(home, ".fonts"),
		}
	}

	var names []string
	for _, dir := range dirs {
		_ = filepath.WalkDir(dir, func(p string, d os.DirEntry, err error) error {
			if err != nil || d == nil || d.IsDir() {
				return nil
			}
			ext := strings.ToLower(filepath.Ext(d.Name()))
			if ext != ".ttf" && ext != ".otf" && ext != ".ttc" {
				return nil
			}
			if f, err := os.Open(p); err == nil {
				fam := parseSFNTFontFamily(f, ext == ".ttc")
				_ = f.Close()
				if fam != "" {
					names = append(names, fam)
					return nil
				}
			}
			base := strings.TrimSuffix(d.Name(), filepath.Ext(d.Name()))
			names = append(names, strings.ReplaceAll(base, "_", " "))
			return nil
		})
	}
	return names
}
