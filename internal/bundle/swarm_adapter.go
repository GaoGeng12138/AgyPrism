package bundle

import (
	"fmt"
	"sort"
)

// Swarm is a native Antigravity document. It needs the same semantic colors
// as the host, but no host decorations, hooks, telemetry or Studio state.
func (r ResolvedTheme) SwarmTokenCSS() string {
	block := func(selectors, mode string, isDark bool, m ModePalette) string {
		d := newCSSDeclList(96)
		d.set("color-scheme", mode)
		applyNativeTokens(d, m, isDark)
		d.set("--ag-scrollbar-thumb", m.Controls.ScrollbarThumb)
		d.set("--ag-scrollbar-thumb-hover", m.Controls.ScrollbarHover)
		d.optional("--ag-scrollbar-size", m.Controls.ScrollbarSize)
		d.optional("--ag-scrollbar-radius", m.Controls.ScrollbarRadius)
		d.optional("--ag-scrollbar-thumb-active", m.Controls.ScrollbarActive)
		d.extensions(m)
		return fmt.Sprintf("%s {\n%s\n}", selectors, d.join())
	}
	parts := []string{
		block(nativeModeSelectors(r.ID, "light", false), "light", false, r.Palette.Light),
		block(nativeModeSelectors(r.ID, "dark", false), "dark", true, r.Palette.Dark),
	}
	if len(r.Palette.Variants) > 0 {
		keys := make([]string, 0, len(r.Palette.Variants))
		for k := range r.Palette.Variants {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			m := r.Palette.Variants[k]
			isDark := inferModeIsDark(m)
			mode := "light"
			if isDark {
				mode = "dark"
			}
			parts = append(parts, block(nativeVariantSelectors(r.ID, k, false), mode, isDark, m))
		}
	}
	return joinCSS(parts...)
}
