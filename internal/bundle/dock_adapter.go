package bundle

import (
	"fmt"
	"strings"
)

// CompileDockTraitsCSS compiles only the generic borderless focus/hover behavior for Pane Dock.
// All visual knobs (title font/dot, bar shape/height/gradients, legend shape, curve stroke) are
// open CSS custom-property slots consumed directly by core/pane/dock.css.
func CompileDockTraitsCSS(themeID string, p ThemePalette) string {
	if !isValidThemeID(themeID) {
		return ""
	}
	if strings.TrimSpace(p.Traits.BorderStyle) != "borderless" {
		return ""
	}
	return fmt.Sprintf(`html[data-ag-theme="%s"] #ag-telemetry-dock .ag-dk-pills button:focus-visible,
html[data-ag-theme="%s"] #ag-telemetry-dock .ag-dk-crow:focus-visible,
html[data-ag-theme="%s"] #ag-telemetry-dock .ag-dk-pin:focus-visible {
  box-shadow: none;
  background-color: var(--ag-focus-bg, var(--ag-tt-accent-bg));
}

html[data-ag-theme="%s"] #ag-telemetry-dock .ag-dk-pills button.is-active:focus-visible {
  box-shadow: var(--ag-dk-pill-active-shadow);
  background: color-mix(in srgb, var(--ag-tt-accent) 14%%, var(--ag-dk-pill-active-bg));
}

html[data-ag-theme="%s"] #ag-telemetry-hover {
  border: none;
  isolation: isolate;
}`, themeID, themeID, themeID, themeID, themeID)
}

func (r ResolvedTheme) DockTokenCSS() string {
	p := r.Palette
	d := newCSSDeclList(48)
	d.set("--ag-radius", p.Radius.Base)
	d.set("--ag-radius-card", p.Radius.Card)
	d.set("--ag-theme-bar-radius", p.Radius.Bar)
	d.set("--ag-theme-pill-radius", p.Radius.Pill)
	d.optional("--ag-theme-num-font", p.Typography.NumFont)
	d.set("--ag-dk-bar-radius", p.Radius.Bar)
	d.set("--ag-dk-pill-radius", p.Radius.Pill)
	d.optional("--ag-font-display", p.Typography.Display)
	d.optional("--ag-dk-num-font", p.Typography.NumFont)
	ds := p.DockStyle
	addSharedVar := d.optional
	addSharedVar("--ag-dk-title-font", ds.TitleFont)
	addSharedVar("--ag-dk-title-size", ds.TitleSize)
	addSharedVar("--ag-dk-title-weight", ds.TitleWeight)
	addSharedVar("--ag-dk-title-tracking", ds.TitleTracking)
	addSharedVar("--ag-dk-title-transform", ds.TitleTransform)
	addSharedVar("--ag-dk-title-color", ds.TitleColor)
	if strings.TrimSpace(ds.TitleDotSize) != "" {
		d.set("--ag-dk-title-dot-display", "inline-block")
		addSharedVar("--ag-dk-title-dot-size", ds.TitleDotSize)
	}
	addSharedVar("--ag-dk-title-dot-radius", ds.TitleDotRadius)
	addSharedVar("--ag-dk-title-dot-color", ds.TitleDotColor)
	addSharedVar("--ag-dk-title-dot-opacity", ds.TitleDotOpacity)
	addSharedVar("--ag-dk-num-weight", ds.NumWeight)
	addSharedVar("--ag-dk-cpct-size", ds.CpctSize)
	addSharedVar("--ag-dk-cpct-tracking", ds.CpctTracking)
	addSharedVar("--ag-dk-dtot-tracking", ds.DtotTracking)
	addSharedVar("--ag-dk-bar-h", ds.BarHeight)
	addSharedVar("--ag-dk-bar-radius-custom", ds.BarRadius)
	addSharedVar("--ag-dk-bar-seg-radius", ds.BarSegRadius)
	addSharedVar("--ag-dk-bar-cap-radius", ds.BarCapRadius)
	addSharedVar("--ag-dk-tlbar-radius", ds.TlbarRadius)
	addSharedVar("--ag-dk-tlthumb-color", ds.TlthumbColor)
	addSharedVar("--ag-dk-tlthumb-opacity", ds.TlthumbOpacity)
	addSharedVar("--ag-dk-dot-radius", ds.LegendRadius)
	addSharedVar("--ag-dk-fdot-size", ds.FdotSize)
	addSharedVar("--ag-dk-hc-dot-radius", ds.HcDotRadius)
	addSharedVar("--ag-dk-pills-radius", ds.PillsRadius)
	addSharedVar("--ag-dk-pill-btn-radius", ds.PillBtnRadius)
	addSharedVar("--ag-dk-pill-active-weight", ds.PillActiveWeight)
	addSharedVar("--ag-dk-badge-radius", ds.BadgeRadius)
	addSharedVar("--ag-dk-row-radius", ds.RowRadius)
	addSharedVar("--ag-dk-curve-w", ds.CurveWidth)
	addSharedVar("--ag-dk-curve-opacity", ds.CurveOpacity)
	addSharedVar("--ag-dk-curve-fill-opacity", ds.CurveFillOpacity)
	addSharedVar("--ag-dk-hover-border", ds.HoverBorder)
	addSharedVar("--ag-dk-hover-radius", ds.HoverRadius)
	addSharedVar("--ag-dk-hover-title-font", ds.HoverTitleFont)
	addSharedVar("--ag-dk-hover-title-tracking", ds.HoverTitleTracking)
	addSharedVar("--ag-dk-wf-radius", ds.WfRadius)

	return r.frameCSS(d, ":is(#ag-telemetry-dock, #ag-telemetry-hover)", dockModeTokens)
}

func dockModeTokens(telDecls *cssDeclList, m ModePalette, dark bool) {
	frameControls(telDecls, m)
	applyTelemetryTokens(telDecls, m, dark)
	dk := m.Dock
	telDecls.set("--ag-tt-pill-shadow", dk.PillActiveShadow)
	telDecls.set("--ag-dk-bg", dk.Bg)
	telDecls.set("--ag-dk-surface-deep", dk.SurfaceDeep)
	telDecls.set("--ag-dk-csub-bg", dk.SurfaceDeep)
	telDecls.set("--ag-dk-seg-track", dk.SegTrack)
	telDecls.set("--ag-dk-track-bg", dk.TrackBg)
	telDecls.set("--ag-dk-card-bg", dk.CardBg)
	telDecls.set("--ag-dk-row-hover-bg", dk.RowHoverBg)
	telDecls.set("--ag-dk-row-active-bg", dk.RowActiveBg)
	telDecls.set("--ag-dk-frow-bg", dk.FrowBg)
	telDecls.set("--ag-dk-frow-active-bg", dk.FrowActiveBg)
	telDecls.set("--ag-dk-pill-tray-bg", dk.SegTrack)
	telDecls.set("--ag-dk-pill-hover-bg", dk.PillHoverBg)
	telDecls.set("--ag-dk-pill-active-bg", dk.PillActiveBg)
	if v := strings.TrimSpace(dk.PillActiveFg); v != "" {
		telDecls.set("--ag-dk-pill-active-fg", v)
	}
	telDecls.set("--ag-dk-pill-active-shadow", dk.PillActiveShadow)
}

// The host tooltip and the standalone Dock display the same data series.
func applyTelemetryTokens(telDecls *cssDeclList, m ModePalette, dark bool) {
	tel, dk, bd, sh, ink, br := m.Telemetry, m.Dock, m.Borders, m.Shadows, m.Ink, m.Brand
	accentSoft := accentTint(m, dark)
	telDecls.set("--ag-theme-c-cache", tel.Cache)
	telDecls.set("--ag-theme-c-fresh", tel.Fresh)
	telDecls.set("--ag-theme-c-think", tel.Think)
	telDecls.set("--ag-theme-c-resp", tel.Resp)
	telDecls.set("--ag-theme-c-mcp", tel.MCP)
	telDecls.set("--ag-theme-c-wait", tel.Wait)
	telDecls.set("--ag-theme-c-cp", tel.CP)
	telDecls.set("--ag-theme-c-curve", tel.Curve)
	telDecls.set("--ag-tt-bg", dk.TtBg)
	telDecls.set("--ag-tt-border", bd.Menu)
	telDecls.set("--ag-tt-border-strong", bd.HairlineStrong)
	telDecls.set("--ag-tt-shadow", sh.Menu)
	telDecls.set("--ag-tt-surface", dk.TtSurface)
	telDecls.set("--ag-tt-surface-hover", dk.TtSurfaceHover)
	telDecls.set("--ag-tt-surface-active", dk.TtSurfaceActive)
	telDecls.set("--ag-tt-hairline", bd.Hairline)
	telDecls.set("--ag-tt-ink", ink.Foreground)
	telDecls.set("--ag-tt-ink-2", ink.Secondary)
	telDecls.set("--ag-tt-ink-3", ink.Muted)
	telDecls.set("--ag-tt-ink-4", ink.Placeholder)
	telDecls.set("--ag-tt-track", dk.TtTrack)
	telDecls.set("--ag-tt-accent", br.Accent)
	telDecls.set("--ag-tt-accent-bg", accentSoft)
	telDecls.set("--ag-c-cache", tel.Cache)
	telDecls.set("--ag-c-good", tel.Good)
	telDecls.set("--ag-c-fresh", tel.Fresh)
	telDecls.set("--ag-c-think", tel.Think)
	telDecls.set("--ag-c-ctx-sys", tel.Think)
	telDecls.set("--ag-c-resp", tel.Resp)
	telDecls.set("--ag-c-mcp", tel.MCP)
	telDecls.set("--ag-c-wait", tel.Wait)
	telDecls.set("--ag-c-cp", tel.CP)
	telDecls.set("--ag-c-curve", tel.Curve)
	telDecls.set("--ag-c-warn", br.Warning)
	telDecls.set("--ag-c-warn-bg", fmt.Sprintf("color-mix(in srgb, %s 14%%, transparent)", br.Warning))
	telDecls.set("--ag-c-crit", br.Error)
	telDecls.set("--ag-c-crit-bg", fmt.Sprintf("color-mix(in srgb, %s 14%%, transparent)", br.Error))
	if v := strings.TrimSpace(tel.Bars.Cache); v != "" {
		telDecls.set("--ag-bar-cache", v)
	}
	if v := strings.TrimSpace(tel.Bars.Fresh); v != "" {
		telDecls.set("--ag-bar-fresh", v)
	}
	if v := strings.TrimSpace(tel.Bars.Think); v != "" {
		telDecls.set("--ag-bar-think", v)
		telDecls.set("--ag-bar-ctx-sys", v)
	}
	if v := strings.TrimSpace(tel.Bars.Resp); v != "" {
		telDecls.set("--ag-bar-resp", v)
	}
	if v := strings.TrimSpace(tel.Bars.MCP); v != "" {
		telDecls.set("--ag-bar-mcp", v)
	}

}
