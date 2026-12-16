package bundle

import (
	"fmt"
	"strings"
)

// ResolvedTheme is built once per candidate, before any target can observe it.
type ResolvedTheme struct {
	ID      string
	Palette ThemePalette
}

func ResolveTheme(id string, p ThemePalette) (ResolvedTheme, error) {
	p = resolveTokens(p)
	if err := validateResolved(id, p); err != nil {
		return ResolvedTheme{}, err
	}
	return ResolvedTheme{ID: id, Palette: p}, nil
}

func resolveTokens(p ThemePalette) ThemePalette {
	p.Traits.BorderStyle = pickStr(p.Traits.BorderStyle, "hairline")
	p.Typography.NumFont = pickStr(p.Typography.NumFont, p.Typography.Display)
	r := &p.Radius
	r.Base = pickStr(r.Base, "8px")
	r.Card = pickStr(r.Card, r.Base)
	r.Menu = pickStr(r.Menu, r.Card)
	r.Btn = pickStr(r.Btn, r.Base)
	r.Row = pickStr(r.Row, r.Base)
	r.Composer = pickStr(r.Composer, r.Card)
	r.Send = pickStr(r.Send, r.Btn)
	r.Bar = pickStr(r.Bar, "2px")
	r.Pill = pickStr(r.Pill, r.Btn)
	r.StudioGallery = pickStr(r.StudioGallery, r.Card)
	r.StudioSeg = pickStr(r.StudioSeg, r.Base)
	r.StudioPill = pickStr(r.StudioPill, r.Pill)
	p.Light = resolveMode(p.Light, false, p.Traits)
	p.Dark = resolveMode(p.Dark, true, p.Traits)
	if len(p.Variants) > 0 {
		resolvedVariants := make(map[string]ModePalette, len(p.Variants))
		for k, v := range p.Variants {
			resolvedVariants[k] = resolveMode(v, inferModeIsDark(v), p.Traits)
		}
		p.Variants = resolvedVariants
	}
	return p
}

func inferModeIsDark(m ModePalette) bool {
	if r, g, b, ok := parseOpaqueHex(m.Surfaces.Background); ok {
		return cieLightnessRGB(r, g, b) < 50.0
	}
	return false
}

func resolveMode(m ModePalette, dark bool, traits ThemeTraits) ModePalette {
	s, i, b, c := &m.Surfaces, &m.Ink, &m.Brand, &m.Controls
	st, d, t := &m.Studio, &m.Dock, &m.Telemetry
	def := func(field *string, v string) { *field = pickStr(*field, v) }
	mode := func(light, night string) string {
		if dark {
			return night
		}
		return light
	}
	def(&m.Traits.SidebarActionStyle, "fade")
	def(&i.Heading, i.Foreground)
	def(&i.Strong, i.Foreground)
	def(&i.Code, i.Foreground)
	def(&i.InlineCode, i.Code)
	def(&b.AccentHover, b.Accent)
	def(&b.IconAccent, b.Accent)
	def(&b.Link, b.Accent)
	def(&b.LinkHover, b.AccentHover)
	def(&b.Error, defaultModeErrColor(dark))
	def(&b.Success, defaultModeSuccessColor(dark))
	def(&b.Warning, defaultModeWarnColor(dark))
	def(&m.State.Hover, s.SidebarMuted)
	def(&m.State.Selected, s.SidebarSecondary)
	def(&m.State.Focus, fmt.Sprintf("color-mix(in srgb, %s %s, transparent)", b.Accent, mode("13%", "19%")))
	def(&s.SidebarHover, m.State.Hover)
	def(&s.SidebarSelected, m.State.Selected)
	def(&s.SidebarRaised, s.Card)
	def(&s.SidebarRaisedHover, s.Popover)
	def(&s.MenuBg, s.Popover)
	def(&s.MenuHover, m.State.Hover)
	def(&s.MenuSelected, m.State.Selected)
	def(&s.TooltipBg, s.MenuBg)
	def(&s.DialogBg, s.Background)
	def(&s.DialogSidebar, s.Shell)
	def(&s.DialogCard, s.Card)
	def(&s.Composer, s.Popover)
	def(&s.ComposerTop, s.Card)
	def(&s.ComposerCtrlHover, m.State.Hover)
	def(&s.ControlBg, mode(s.Muted, s.Card))
	def(&s.ControlHoverBg, m.State.Hover)
	def(&s.SegTrack, mode(s.Secondary, s.Shell))
	def(&s.SegActiveBg, mode(s.Popover, s.Secondary))
	def(&s.ChoiceBg, s.DialogCard)
	def(&s.ChoiceHoverBg, m.State.Hover)
	def(&s.ChoiceSelectedBg, m.State.Selected)
	def(&s.InlineCodeBg, s.Muted)
	def(&c.SegActiveFg, i.Foreground)
	def(&c.ChoiceSelectedFg, i.Foreground)
	def(&c.SwitchThumbBg, mode("#FFFFFF", i.Foreground))
	def(&c.SwitchCheckedBg, b.Accent)
	def(&c.SliderTrackBg, s.SegTrack)
	def(&c.SliderFillBg, b.Accent)
	def(&c.FocusBg, m.State.Focus)
	def(&c.SendBg, b.Primary)
	def(&c.SendFg, b.PrimaryForeground)
	def(&m.State.DisabledFg, i.Muted)
	def(&m.State.DisabledBg, s.Muted)
	def(&c.SendDisabledFg, m.State.DisabledFg)
	def(&c.SendDisabledBg, m.State.DisabledBg)
	def(&st.Surface, s.Card)
	def(&st.SwThumbBg, c.SwitchThumbBg)
	def(&st.Hover, m.State.Hover)
	def(&st.HoverBlock, m.State.Hover)
	def(&st.CardActiveBody, m.State.Selected)
	def(&st.SegTrack, s.SegTrack)
	def(&d.Bg, s.Shell)
	def(&d.CardBg, s.Background)
	def(&d.SegTrack, s.Shell)
	def(&d.SurfaceDeep, d.SegTrack)
	def(&d.TrackBg, pickStr(d.TtTrack, d.SegTrack))
	def(&d.RowHoverBg, m.State.Hover)
	def(&d.RowActiveBg, m.State.Selected)
	def(&d.PillHoverBg, m.State.Hover)
	def(&d.PillActiveBg, m.State.Selected)
	def(&d.PillActiveFg, i.Foreground)
	def(&d.PillActiveShadow, mode("0 1px 3px rgba(0, 0, 0, 0.09)", "0 1px 3px rgba(0, 0, 0, 0.36)"))
	def(&d.TtBg, s.Popover)
	def(&d.TtSurface, s.Card)
	def(&d.TtSurfaceHover, m.State.Hover)
	def(&d.TtSurfaceActive, m.State.Selected)
	def(&d.TtTrack, d.TrackBg)
	def(&d.FrowBg, d.SurfaceDeep)
	def(&d.FrowActiveBg, m.State.Selected)
	def(&t.Cache, b.Success)
	def(&t.Good, t.Cache)
	def(&t.Fresh, b.Accent)
	def(&t.Think, mode("#7540CC", "#A78BFA"))
	def(&t.Resp, b.Primary)
	def(&t.MCP, b.Warning)
	def(&t.Wait, fmt.Sprintf("color-mix(in srgb, %s 34%%, transparent)", i.Muted))
	def(&t.CP, b.Link)
	def(&t.Curve, b.Accent)
	m.Backdrop = resolveBackdrop(m.Backdrop, dark)
	if traits.BorderStyle == "borderless" {
		m.Borders = PaletteBorders{Border: "transparent", Menu: "transparent", Focus: "transparent", Hairline: "transparent", HairlineStrong: "transparent"}
	} else {
		def(&m.Borders.Border, mode("rgba(17, 19, 24, 0.08)", "rgba(255, 255, 255, 0.08)"))
		def(&m.Borders.Hairline, m.Borders.Border)
		def(&m.Borders.HairlineStrong, pickStr(m.Borders.Menu, m.Borders.Border))
		def(&m.Borders.Menu, "transparent")
		def(&m.Borders.Focus, "transparent")
	}
	def(&b.Selection, fmt.Sprintf("color-mix(in srgb, %s %s, transparent)", b.Accent, mode("16%", "26%")))
	def(&b.CommentSelection, fmt.Sprintf("color-mix(in srgb, %s 18%%, transparent)", b.Warning))
	def(&s.Scrim, mode("rgba(17, 19, 24, 0.34)", "rgba(0, 0, 0, 0.74)"))
	sh := &m.Shadows
	def(&sh.Composer, mode("0 6px 22px -6px rgba(17, 19, 24, 0.09), 0 1px 4px rgba(17, 19, 24, 0.05)", "0 10px 30px -10px rgba(0, 0, 0, 0.52), 0 2px 6px rgba(0, 0, 0, 0.30)"))
	def(&sh.ComposerFocus, sh.Composer)
	def(&sh.Menu, mode("0 16px 38px rgba(17, 19, 24, 0.13), 0 3px 8px rgba(17, 19, 24, 0.06)", "0 20px 48px rgba(0, 0, 0, 0.72), 0 4px 12px rgba(0, 0, 0, 0.42)"))
	def(&sh.Tooltip, mode("0 8px 20px -6px rgba(17, 19, 24, 0.12)", "0 10px 24px -6px rgba(0, 0, 0, 0.52)"))
	def(&sh.SegActive, d.PillActiveShadow)
	def(&sh.ChoiceSelected, "none")
	def(&sh.Send, "none")
	def(&sh.SendHover, sh.Send)
	def(&sh.SendActive, "none")
	hover := b.AccentHover
	if !strings.EqualFold(c.SendBg, b.Accent) || strings.EqualFold(hover, c.SendBg) {
		hover = fmt.Sprintf("color-mix(in srgb, %s 88%%, %s)", c.SendBg, c.SendFg)
	}
	if strings.Contains(strings.ToLower(c.SendBg), "gradient(") {
		hover = c.SendBg
	}
	def(&c.SendHoverBg, hover)
	def(&c.SendActiveBg, c.SendHoverBg)
	def(&s.CodeBlock, s.Muted)
	def(&s.CodeBlockHeader, fmt.Sprintf("color-mix(in srgb, %s 3.5%%, transparent)", i.Foreground))
	def(&s.UserBubble, s.Muted)
	def(&s.BlockquoteBg, s.Card)
	def(&s.TableHeadBg, s.Card)
	def(&m.Markdown.LinkUnderline, fmt.Sprintf("color-mix(in srgb, %s 42%%, transparent)", b.Link))
	def(&c.SwitchTrackBg, fmt.Sprintf("color-mix(in srgb, %s 16%%, %s)", i.Foreground, s.DialogBg))
	def(&c.CancelBg, s.Secondary)
	def(&c.CancelHoverBg, m.State.Hover)
	def(&c.CancelFg, i.Secondary)
	def(&c.CancelHoverFg, i.Foreground)
	def(&m.Markdown.HeadingRule, m.Borders.Hairline)
	def(&m.Markdown.PreShadow, "none")
	def(&m.Markdown.HrLine, m.Borders.Hairline)
	def(&m.Markdown.TableRuleStrong, m.Borders.HairlineStrong)
	def(&m.Markdown.TableRowHover, fmt.Sprintf("color-mix(in srgb, %s 3.5%%, transparent)", i.Foreground))
	def(&c.ScrollbarThumb, fmt.Sprintf("color-mix(in srgb, %s 16%%, transparent)", i.Foreground))
	def(&c.ScrollbarHover, fmt.Sprintf("color-mix(in srgb, %s 44%%, transparent)", b.Accent))
	return m
}

func resolveBackdrop(in PaletteBackdrop, dark bool) PaletteBackdrop {
	if in.resolved {
		return in
	}
	out := PaletteBackdrop{
		Dynamic:          true,
		Interactive:      true,
		Style:            "scenic",
		Chrome:           80,
		ChromeEnd:        75,
		ChromeBlur:       12,
		ChatCore:         90,
		ChatEdge:         50,
		ChatFeather:      80,
		AmbientBlur:      6,
		EdgeReveal:       100,
		SidePanel:        86,
		CleanChat:        false,
		HasChromeBlurOpt: true,
		resolved:         true,
	}
	if dark {
		out.SidePanel = 88
	}

	if in.rawSpec != nil {
		raw := in.rawSpec
		if raw.Dynamic != nil {
			out.Dynamic = *raw.Dynamic
		}
		if raw.Interactive != nil {
			out.Interactive = *raw.Interactive
		}
		if s := strings.TrimSpace(raw.Style); s != "" {
			out.Style = s
		}
		if raw.Chrome != nil {
			out.Chrome = *raw.Chrome
			if raw.ChromeEnd == nil {
				out.ChromeEnd = max(15, out.Chrome-5)
			}
		}
		if raw.ChromeEnd != nil {
			out.ChromeEnd = *raw.ChromeEnd
		}
		if raw.ChromeBlur != nil {
			out.ChromeBlur = *raw.ChromeBlur
			out.HasChromeBlurOpt = *raw.ChromeBlur > 0
		}
		if raw.ChatCore != nil {
			out.ChatCore = *raw.ChatCore
		}
		if raw.ChatEdge != nil {
			out.ChatEdge = *raw.ChatEdge
		}
		if raw.ChatFeather != nil {
			out.ChatFeather = *raw.ChatFeather
		}
		if raw.AmbientBlur != nil {
			out.AmbientBlur = *raw.AmbientBlur
		}
		if raw.EdgeReveal != nil {
			out.EdgeReveal = *raw.EdgeReveal
		}
		if raw.SidePanel != nil {
			out.SidePanel = *raw.SidePanel
		}
		if raw.CleanChat != nil {
			out.CleanChat = *raw.CleanChat
			out.HasCleanChatOpt = true
		}
		return out
	}

	// Direct Go struct initialization path (used in tests).
	if s := strings.TrimSpace(in.Style); s != "" {
		out.Style = s
	}
	if in.Chrome != 0 {
		out.Chrome = in.Chrome
		if in.ChromeEnd == 0 {
			out.ChromeEnd = max(15, out.Chrome-5)
		}
	}
	if in.ChromeEnd != 0 {
		out.ChromeEnd = in.ChromeEnd
	}
	if in.ChromeBlur != 0 {
		out.ChromeBlur = in.ChromeBlur
		out.HasChromeBlurOpt = in.ChromeBlur > 0
	}
	if in.ChatCore != 0 {
		out.ChatCore = in.ChatCore
	}
	if in.ChatEdge != 0 {
		out.ChatEdge = in.ChatEdge
	}
	if in.ChatFeather != 0 {
		out.ChatFeather = in.ChatFeather
	}
	if in.AmbientBlur != 0 {
		out.AmbientBlur = in.AmbientBlur
	}
	if in.EdgeReveal != 0 {
		out.EdgeReveal = in.EdgeReveal
	}
	if in.SidePanel != 0 {
		out.SidePanel = in.SidePanel
	}
	if in.CleanChat {
		out.CleanChat = true
		out.HasCleanChatOpt = true
	}
	if in.HasCleanChatOpt {
		out.HasCleanChatOpt = true
	}
	return out
}

func defaultModeErrColor(isDark bool) string {
	if isDark {
		return "#F47B7B"
	}
	return "#B81B1B"
}

func defaultModeWarnColor(isDark bool) string {
	if isDark {
		return "#FBBF24"
	}
	return "#934D03"
}

func defaultModeSuccessColor(isDark bool) string {
	if isDark {
		return "#34D399"
	}
	return "#036347"
}

func pickStr(vals ...string) string {
	for _, v := range vals {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}
