package bundle

import "fmt"

// Swarm is a native Antigravity document. It needs the same semantic colors
// as the host, but no host decorations, hooks, telemetry or Studio state.
func (r ResolvedTheme) SwarmTokenCSS() string {
	block := func(mode string, m ModePalette) string {
		d := newCSSDeclList(96)
		d.set("color-scheme", mode)
		applyNativeTokens(d, m, mode == "dark")
		d.set("--ag-scrollbar-thumb", m.Controls.ScrollbarThumb)
		d.set("--ag-scrollbar-thumb-hover", m.Controls.ScrollbarHover)
		d.optional("--ag-scrollbar-size", m.Controls.ScrollbarSize)
		d.optional("--ag-scrollbar-radius", m.Controls.ScrollbarRadius)
		d.optional("--ag-scrollbar-thumb-active", m.Controls.ScrollbarActive)
		d.extensions(m)
		return fmt.Sprintf("%s {\n%s\n}", nativeModeSelectors(r.ID, mode, false), d.join())
	}
	return joinCSS(block("light", r.Palette.Light), block("dark", r.Palette.Dark))
}
