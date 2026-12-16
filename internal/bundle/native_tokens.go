package bundle

import (
	"fmt"
	"strings"
)

// Both Antigravity documents can redeclare native tokens on body. Keep the
// Tailwind aliases at the same scope to avoid inheriting a stale root color.
// Only the main window needs the extra Onyx selectors.
func nativeVariantSelectors(themeID, variant string, onyx bool) string {
	// 重复一次 data-ag-theme-variant 属性选择器以提升特异性，确保多变体主题在宿主 .dark/.light 兜底规则下稳定胜出。
	root := fmt.Sprintf(`html[data-ag-theme=%q][data-ag-theme-variant=%q][data-ag-theme-variant]`, themeID, variant)
	selectors := []string{root, root + " body", root + " body[data-agy-theme]"}
	if onyx {
		selectors = append(selectors, root+` body[data-agy-theme][data-newux-theme="onyx"]`)
	}
	return strings.Join(selectors, ",\n")
}

func nativeModeSelectors(themeID, mode string, onyx bool) string {
	root := fmt.Sprintf(`html[data-ag-theme=%q]`, themeID)
	explicit := root + fmt.Sprintf(`[data-ag-theme-mode=%q]`, mode)
	selectors := []string{explicit, explicit + " body", explicit + " body[data-agy-theme]"}
	if onyx {
		selectors = append(selectors, explicit+` body[data-agy-theme][data-newux-theme="onyx"]`)
	}

	// Cover the first paint before the runtime resolves the observed mode.
	if mode == "dark" {
		parent := root + `:not([data-ag-theme-mode="light"]):is(.dark, .theme-dark, .dark-theme, [data-theme="dark"])`
		body := root + `:not([data-ag-theme-mode="light"]) `
		selectors = append(selectors, parent, parent+" body", parent+" body[data-agy-theme]",
			body+`:is(body.dark, body.theme-dark, body.dark-theme)`,
			body+`body:is([data-theme="dark"], [data-agy-theme="dark"])`,
			body+`body[data-agy-theme]:is(.dark, .theme-dark, .dark-theme)`)
		if onyx {
			selectors = append(selectors, parent+` body[data-agy-theme][data-newux-theme="onyx"]`,
				body+`body[data-agy-theme][data-newux-theme="onyx"]:is(.dark, .theme-dark, .dark-theme)`)
		}
	} else {
		parent := root + `:not([data-ag-theme-mode="dark"], [data-theme="dark"], .dark, .theme-dark, .dark-theme)`
		light := `:not(.dark, .theme-dark, .dark-theme, [data-theme="dark"], [data-agy-theme="dark"])`
		selectors = append(selectors, parent, parent+" body"+light, parent+" body[data-agy-theme]"+light,
			root+`:not([data-ag-theme-mode="dark"]) :is(body.light, body.theme-light)`)
		if onyx {
			selectors = append(selectors, parent+` body[data-agy-theme][data-newux-theme="onyx"]`+light)
		}
	}
	return strings.Join(selectors, ",\n")
}

func applyNativeTokens(decls *cssDeclList, m ModePalette, dark bool) {
	s, ink, br := m.Surfaces, m.Ink, m.Brand
	border, menuBorder := m.Borders.Border, m.Borders.Menu
	controlBg, codeFg := s.ControlBg, ink.Code
	errCol, warnCol, link := br.Error, br.Warning, br.Link
	scrim, selection, commentSelection := s.Scrim, br.Selection, br.CommentSelection
	glassHighlight := "rgba(255, 255, 255, 0.92)"
	if dark {
		glassHighlight = "rgba(255, 255, 255, 0.06)"
	}
	destructiveFg := "#FFFFFF"
	if light, ok := contrastRatioHex(destructiveFg, errCol); ok {
		if dim, ok := contrastRatioHex("#111318", errCol); ok && dim > light {
			destructiveFg = "#111318"
		}
	}
	setHostImp := decls.setImp
	setHostColor := func(name, def string) {
		setHostImp(name, def)
		decls.setImp("--color-"+strings.TrimPrefix(name, "--"), "var("+name+")")
	}

	// Native host semantic CSS variables + mirrored Tailwind v4 --color-* aliases.
	setHostColor("--background", s.Background)
	setHostColor("--content", s.Background)
	setHostColor("--foreground", ink.Foreground)
	setHostColor("--secondary-foreground", ink.Secondary)
	setHostColor("--muted-foreground", ink.Muted)
	setHostColor("--placeholder", ink.Placeholder)
	setHostColor("--shell", s.Shell)
	setHostColor("--shell-canvas", s.Shell)
	setHostColor("--sidebar", s.Shell)
	setHostColor("--sidebar-foreground", ink.Foreground)
	setHostColor("--sidebar-primary", br.Accent)
	setHostColor("--sidebar-primary-foreground", br.AccentForeground)
	setHostColor("--sidebar-accent", s.SidebarHover)
	setHostColor("--sidebar-accent-foreground", ink.Foreground)
	setHostColor("--sidebar-secondary", s.SidebarSecondary)
	setHostColor("--sidebar-muted", s.SidebarMuted)
	setHostColor("--sidebar-border", "transparent")
	setHostColor("--border", border)
	setHostColor("--input", controlBg)
	setHostColor("--ring", "transparent")
	setHostColor("--card", s.Card)
	setHostColor("--card-foreground", ink.Foreground)
	setHostColor("--card-border", "transparent")
	setHostImp("--card-edge", "transparent")
	setHostImp("--sash-line", "transparent")
	setHostColor("--popover", s.Popover)
	setHostColor("--popover-foreground", ink.Foreground)
	setHostColor("--primary", br.Primary)
	setHostColor("--primary-foreground", br.PrimaryForeground)
	setHostColor("--secondary", s.Secondary)
	setHostColor("--muted", s.Muted)
	setHostColor("--accent", s.Secondary)
	setHostColor("--accent-foreground", ink.Foreground)
	setHostColor("--destructive", errCol)
	setHostColor("--destructive-foreground", destructiveFg)
	setHostImp("--glass", s.Popover)
	setHostImp("--glass-border", menuBorder)
	setHostImp("--glass-highlight", glassHighlight)
	setHostImp("--scrim", scrim)
	setHostImp("--code-foreground", codeFg)
	setHostImp("--editor-selection-background", selection)
	setHostImp("--editor-comment-selection-background", commentSelection)
	setHostColor("--error", errCol)
	setHostColor("--warning", warnCol)
	setHostColor("--link", link)
	setHostColor("--success", br.Success)
}
