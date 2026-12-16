package bundle

import (
	"fmt"
	"sort"
	"strings"
)

type cssDeclList struct {
	order []string
	lines map[string]string
}

func newCSSDeclList(capHint int) *cssDeclList {
	return &cssDeclList{
		order: make([]string, 0, capHint),
		lines: make(map[string]string, capHint),
	}
}

func (l *cssDeclList) setLine(k, line string) {
	if _, exists := l.lines[k]; !exists {
		l.order = append(l.order, k)
	}
	l.lines[k] = line
}

func (l *cssDeclList) set(k, v string) {
	l.setLine(k, fmt.Sprintf("  %s: %s;", k, strings.TrimSpace(v)))
}

func (l *cssDeclList) setImp(k, v string) {
	l.setLine(k, fmt.Sprintf("  %s: %s !important;", k, strings.TrimSpace(v)))
}

func (l *cssDeclList) join() string {
	out := make([]string, len(l.order))
	for i, k := range l.order {
		out[i] = l.lines[k]
	}
	return strings.Join(out, "\n")
}

func (l *cssDeclList) optional(k, v string) {
	if strings.TrimSpace(v) != "" {
		l.set(k, v)
	}
}

func (l *cssDeclList) extensions(m ModePalette) {
	keys := make([]string, 0, len(m.Extensions))
	for k := range m.Extensions {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		l.set(k, m.Extensions[k])
	}
}

// Only Studio and Dock own their entire document and inherit tokens from html.
func (r ResolvedTheme) frameCSS(shared *cssDeclList, descendants string, emit func(*cssDeclList, ModePalette, bool)) string {
	var blocks []string
	root := fmt.Sprintf("html[data-ag-theme=%q]", r.ID)
	if len(shared.order) > 0 {
		selector := root
		if descendants != "" {
			selector += ",\n" + root + " " + descendants
		}
		blocks = append(blocks, selector+" {\n"+shared.join()+"\n}")
	}
	for _, mode := range []string{"light", "dark"} {
		dark := mode == "dark"
		m := r.Palette.Light
		selector := root + `:not([data-ag-theme-mode="dark"])`
		if dark {
			m = r.Palette.Dark
			selector = root + `[data-ag-theme-mode="dark"]`
		}
		blocks = append(blocks, buildFrameBlock(selector, descendants, mode, m, dark, emit))
	}
	if len(r.Palette.Variants) > 0 {
		keys := make([]string, 0, len(r.Palette.Variants))
		for k := range r.Palette.Variants {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			m := r.Palette.Variants[k]
			dark := inferModeIsDark(m)
			mode := "light"
			if dark {
				mode = "dark"
			}
			selector := fmt.Sprintf(`html[data-ag-theme=%q][data-ag-theme-variant=%q]`, r.ID, k)
			blocks = append(blocks, buildFrameBlock(selector, descendants, mode, m, dark, emit))
		}
	}
	return joinCSS(blocks...)
}

func buildFrameBlock(selector, descendants, mode string, m ModePalette, dark bool, emit func(*cssDeclList, ModePalette, bool)) string {
	d := newCSSDeclList(96)
	d.set("color-scheme", mode)
	d.set("--background", m.Surfaces.Background)
	d.set("--card", m.Surfaces.Card)
	d.set("--foreground", m.Ink.Foreground)
	d.set("--muted-foreground", m.Ink.Muted)
	d.set("--ag-scrollbar-thumb", m.Controls.ScrollbarThumb)
	d.set("--ag-scrollbar-thumb-hover", m.Controls.ScrollbarHover)
	d.extensions(m)
	emit(d, m, dark)
	if descendants != "" {
		selector += ",\n" + selector + " " + descendants
	}
	return selector + " {\n" + d.join() + "\n}"
}

func frameControls(d *cssDeclList, m ModePalette) {
	d.set("--ag-disabled-bg", m.State.DisabledBg)
	d.set("--ag-disabled-fg", m.State.DisabledFg)
	d.set("--ag-focus-bg", m.Controls.FocusBg)
}

func accentTint(m ModePalette, dark bool) string {
	strength := "11%"
	if dark {
		strength = "16%"
	}
	return fmt.Sprintf("color-mix(in srgb, %s %s, transparent)", m.Brand.Accent, strength)
}
