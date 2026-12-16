package bundle

import (
	"fmt"
	"math"
	"reflect"
	"strconv"
	"strings"
)

func validateBackdrop(id, mode string, b PaletteBackdrop) error {
	if err := validateEnum(id, mode, "art.backdrop.style", b.Style, "off", "soft", "scenic", "immersive"); err != nil {
		return err
	}
	ranges := []struct {
		name        string
		val, lo, hi int
	}{
		{"art.backdrop.chrome", b.Chrome, 20, 98},
		{"art.backdrop.chromeEnd", b.ChromeEnd, 15, 98},
		{"art.backdrop.chromeBlur", b.ChromeBlur, 0, 24},
		{"art.backdrop.chatCore", b.ChatCore, 80, 100},
		{"art.backdrop.chatEdge", b.ChatEdge, 20, 98},
		{"art.backdrop.chatFeather", b.ChatFeather, 0, 100},
		{"art.backdrop.ambientBlur", b.AmbientBlur, 0, 40},
		{"art.backdrop.edgeReveal", b.EdgeReveal, 0, 100},
		{"art.backdrop.sidePanel", b.SidePanel, 65, 100},
	}
	for _, r := range ranges {
		if r.val < r.lo || r.val > r.hi {
			return fmt.Errorf("theme %q (%s) %s must be in [%d, %d], got %d", id, mode, r.name, r.lo, r.hi, r.val)
		}
	}
	return nil
}

func validateEnum(id, scope, field, val string, allowed ...string) error {
	v := strings.TrimSpace(val)
	if v == "" {
		return nil
	}
	for _, a := range allowed {
		if v == a {
			return nil
		}
	}
	return fmt.Errorf("theme %q (%s) %s must be one of [%s], got %q", id, scope, field, strings.Join(allowed, ", "), v)
}

func ValidatePalette(id string, p ThemePalette) error {
	_, err := ResolveTheme(id, p)
	return err
}

func validateResolved(id string, p ThemePalette) error {
	if !isValidThemeID(id) {
		return fmt.Errorf("invalid theme id %q", id)
	}
	if p.Version != PaletteVersion {
		return fmt.Errorf("theme %q palette version must be %d, got %d", id, PaletteVersion, p.Version)
	}
	if err := validateEnum(id, "shared", "traits.borderStyle", p.Traits.BorderStyle, "hairline", "borderless"); err != nil {
		return err
	}
	if err := validateCSSFields(id, "shared", "", reflect.ValueOf(p)); err != nil {
		return err
	}
	if err := validateModePalette(id, "light", p.Light); err != nil {
		return err
	}
	if err := validateModePalette(id, "dark", p.Dark); err != nil {
		return err
	}
	for k, v := range p.Variants {
		if !isValidThemeID(k) {
			return fmt.Errorf("theme %q invalid variant key %q", id, k)
		}
		modeLabel := "light"
		if inferModeIsDark(v) {
			modeLabel = "dark"
		}
		if err := validateModePaletteWithScope(id, "variant:"+k, modeLabel == "dark", v); err != nil {
			return err
		}
	}
	return nil
}

// Walk every resolved string field, including embedded surface overrides.
// Extension maps have their own namespace and value checks in validateModePalette.
func validateCSSFields(id, scope, prefix string, obj reflect.Value) error {
	typ := obj.Type()
	for i := 0; i < obj.NumField(); i++ {
		field := typ.Field(i)
		val := obj.Field(i)
		key, _, _ := strings.Cut(field.Tag.Get("json"), ",")
		if field.Anonymous {
			if err := validateCSSFields(id, scope, prefix, val); err != nil {
				return err
			}
			continue
		}
		switch val.Kind() {
		case reflect.Struct:
			childScope, childPrefix := scope, prefix+key+"."
			if scope == "shared" && (key == "light" || key == "dark") {
				childScope, childPrefix = key, ""
			}
			if err := validateCSSFields(id, childScope, childPrefix, val); err != nil {
				return err
			}
		case reflect.String:
			if val.Len() == 0 {
				continue
			}
			name := prefix + key
			if err := validateCSSSyntax(id, scope, name, val.String()); err != nil {
				return err
			}
		}
	}
	return nil
}

func validateCSSSyntax(id, scope, field, val string) error {
	if err := scanThemeCSS(val, true, nil); err != nil {
		return fmt.Errorf("theme %q (%s) %s contains disallowed CSS syntax: %w", id, scope, field, err)
	}
	return nil
}

const (
	minLightModeBgL    = 65.0
	maxDarkModeBgL     = 35.0
	minCorePairDeltaL  = 0.8
	minNonTextContrast = 3.0
)

func validateModePalette(id, mode string, m ModePalette) error {
	return validateModePaletteWithScope(id, mode, mode == "dark", m)
}

func validateModePaletteWithScope(id, mode string, isDark bool, m ModePalette) error {
	coreSurfaces := [8]struct {
		name string
		val  string
	}{
		{"surfaces.shell", m.Surfaces.Shell},
		{"surfaces.background", m.Surfaces.Background},
		{"surfaces.card", m.Surfaces.Card},
		{"surfaces.popover", m.Surfaces.Popover},
		{"surfaces.secondary", m.Surfaces.Secondary},
		{"surfaces.muted", m.Surfaces.Muted},
		{"surfaces.sidebarSecondary", m.Surfaces.SidebarSecondary},
		{"surfaces.sidebarMuted", m.Surfaces.SidebarMuted},
	}
	for _, s := range coreSurfaces {
		if _, _, _, ok := parseOpaqueHex(s.val); !ok {
			return fmt.Errorf("theme %q (%s) %s must be opaque #RRGGBB hex, got %q", id, mode, s.name, s.val)
		}
	}

	requiredHex := []struct {
		name string
		val  string
	}{
		{"ink.foreground", m.Ink.Foreground},
		{"ink.secondary", m.Ink.Secondary},
		{"ink.muted", m.Ink.Muted},
		{"ink.placeholder", m.Ink.Placeholder},
		{"brand.primary", m.Brand.Primary},
		{"brand.primaryForeground", m.Brand.PrimaryForeground},
		{"brand.accent", m.Brand.Accent},
		{"brand.accentForeground", m.Brand.AccentForeground},
	}
	for _, item := range requiredHex {
		if _, _, _, ok := parseOpaqueHex(item.val); !ok {
			return fmt.Errorf("theme %q (%s) %s must be opaque #RRGGBB hex, got %q", id, mode, item.name, item.val)
		}
	}

	optionalInk := []struct {
		name string
		val  string
	}{
		{"ink.heading", m.Ink.Heading},
		{"ink.code", m.Ink.Code},
		{"ink.inlineCode", m.Ink.InlineCode},
		{"ink.strong", m.Ink.Strong},
	}
	for _, item := range optionalInk {
		if strings.TrimSpace(item.val) == "" {
			continue
		}
		if _, _, _, ok := parseOpaqueHex(item.val); !ok {
			return fmt.Errorf("theme %q (%s) %s must be opaque #RRGGBB hex, got %q", id, mode, item.name, item.val)
		}
	}

	if err := validateEnum(id, mode, "traits.sidebarActionStyle", m.Traits.SidebarActionStyle, "fade", "truncate"); err != nil {
		return err
	}
	if err := validateBackdrop(id, mode, m.Backdrop); err != nil {
		return err
	}

	for k, v := range m.Extensions {
		if !strings.HasPrefix(k, "--theme-") || len(k) <= 8 || !isSafeCSSVarName(k) {
			return fmt.Errorf("theme %q (%s) extensions key %q is not a valid CSS custom property", id, mode, k)
		}
		if err := validateCSSSyntax(id, mode, "extensions "+k, v); err != nil {
			return err
		}
	}

	bgR, bgG, bgB, _ := parseOpaqueHex(m.Surfaces.Background)
	cardR, cardG, cardB, _ := parseOpaqueHex(m.Surfaces.Card)
	bgL := cieLightnessRGB(bgR, bgG, bgB)
	cardL := cieLightnessRGB(cardR, cardG, cardB)

	// Universal mode polarity safety rail: prevent light/dark theme inversion.
	if !isDark && bgL < minLightModeBgL {
		return fmt.Errorf("theme %q (%s) surfaces.background L*=%.1f is too dark for light mode (expected >= %.0f)",
			id, mode, bgL, minLightModeBgL)
	}
	if isDark && bgL > maxDarkModeBgL {
		return fmt.Errorf("theme %q (%s) surfaces.background L*=%.1f is too light for dark mode (expected <= %.0f)",
			id, mode, bgL, maxDarkModeBgL)
	}

	// Non-collapsed core surface pairs: ensure baseline separation without constraining creative palettes.
	corePairs := []struct {
		nameA, valA string
		nameB, valB string
	}{
		{"surfaces.shell", m.Surfaces.Shell, "surfaces.background", m.Surfaces.Background},
		{"surfaces.background", m.Surfaces.Background, "surfaces.card", m.Surfaces.Card},
		{"surfaces.background", m.Surfaces.Background, "surfaces.secondary", m.Surfaces.Secondary},
		{"surfaces.sidebarMuted", m.Surfaces.SidebarMuted, "surfaces.sidebarSecondary", m.Surfaces.SidebarSecondary},
	}
	for _, pair := range corePairs {
		r1, g1, b1, ok1 := resolveRGBOver(pair.valA, bgR, bgG, bgB)
		r2, g2, b2, ok2 := resolveRGBOver(pair.valB, bgR, bgG, bgB)
		if !ok1 || !ok2 {
			continue
		}
		if dL := math.Abs(cieLightnessRGB(r1, g1, b1) - cieLightnessRGB(r2, g2, b2)); dL < minCorePairDeltaL {
			return fmt.Errorf("theme %q (%s) %s and %s collapse in lightness (|ΔL*|=%.2f < %.1f: %s vs %s)",
				id, mode, pair.nameA, pair.nameB, dL, minCorePairDeltaL, pair.valA, pair.valB)
		}
	}

	// Floating elevation sanity: floating popovers, menus, and tooltips must not sink below card.
	floatingSurfaces := []struct {
		name string
		val  string
	}{
		{"surfaces.popover", m.Surfaces.Popover},
		{"surfaces.menuBg", m.Surfaces.MenuBg},
		{"dock.ttBg", m.Dock.TtBg},
	}
	for _, fs := range floatingSurfaces {
		if strings.TrimSpace(fs.val) == "" {
			continue
		}
		fr, fgC, fb, ok := resolveRGBOver(fs.val, bgR, bgG, bgB)
		if !ok {
			continue
		}
		if floatL := cieLightnessRGB(fr, fgC, fb); floatL < cardL {
			return fmt.Errorf("theme %q (%s) floating %s L*=%.1f sinks below surfaces.card L*=%.1f (%s vs %s)",
				id, mode, fs.name, floatL, cardL, fs.val, m.Surfaces.Card)
		}
	}

	// Check both ordinary and painted surfaces after state inheritance.
	statePairs := []struct {
		nameA, valA string
		nameB, valB string
		backdrop    string
	}{
		{"state.hover", m.State.Hover, "state.selected", m.State.Selected, m.Surfaces.Background},
		{"surfaces.menuHover", m.Surfaces.MenuHover, "surfaces.menuSelected", m.Surfaces.MenuSelected, m.Surfaces.MenuBg},
		{"surfaces.sidebarHover", m.Surfaces.SidebarHover, "surfaces.sidebarSelected", m.Surfaces.SidebarSelected, m.Surfaces.Shell},
		{"dock.rowHoverBg", m.Dock.RowHoverBg, "dock.rowActiveBg", m.Dock.RowActiveBg, m.Dock.CardBg},
		{"dock.pillHoverBg", m.Dock.PillHoverBg, "dock.pillActiveBg", m.Dock.PillActiveBg, m.Dock.SegTrack},
	}
	for _, pair := range statePairs {
		a := strings.TrimSpace(pair.valA)
		b := strings.TrimSpace(pair.valB)
		if a == "" || b == "" {
			continue
		}
		if strings.EqualFold(a, b) {
			return fmt.Errorf("theme %q (%s) %s and %s must not be identical (%q)", id, mode, pair.nameA, pair.nameB, a)
		}
		r, g, bg, ok := resolveRGBOver(pair.backdrop, bgR, bgG, bgB)
		if !ok {
			continue
		}
		r1, g1, b1, ok1 := resolveRGBOver(a, r, g, bg)
		r2, g2, b2, ok2 := resolveRGBOver(b, r, g, bg)
		if ok1 && ok2 && r1 == r2 && g1 == g2 && b1 == b2 {
			return fmt.Errorf("theme %q (%s) %s and %s resolve to identical color (%s vs %s)", id, mode, pair.nameA, pair.nameB, a, b)
		}
	}

	checkOpaque := func(label, fg, bg string) error {
		ratio, ok := contrastRatioHex(fg, bg)
		if !ok || ratio < MinWCAGContrast {
			return fmt.Errorf("theme %q (%s) %s contrast %.2f:1 is below WCAG AA %.1f:1 (%s on %s)",
				id, mode, label, ratio, MinWCAGContrast, fg, bg)
		}
		return nil
	}
	checkContrastOn := func(label, fg, bg string, baseR, baseG, baseB uint8, minRatio float64) error {
		if strings.TrimSpace(fg) != "" && strings.TrimSpace(fg) == strings.TrimSpace(bg) {
			return fmt.Errorf("theme %q (%s) %s contrast is 1:1 (same color %s)", id, mode, label, fg)
		}
		br, bgC, bb, okBg := resolveRGBOver(bg, baseR, baseG, baseB)
		if !okBg {
			return nil
		}
		fr, fgC, fb, okFg := resolveRGBOver(fg, br, bgC, bb)
		if !okFg {
			return nil
		}
		if ratio := contrastRatioRGB(fr, fgC, fb, br, bgC, bb); ratio < minRatio {
			return fmt.Errorf("theme %q (%s) %s contrast %.2f:1 is below %.1f:1 (%s on %s)",
				id, mode, label, ratio, minRatio, fg, bg)
		}
		return nil
	}
	checkTinted := func(label, fg, bg string, alpha float64) error {
		br, bgC, bb, ok2 := resolveRGBOver(bg, bgR, bgG, bgB)
		if !ok2 {
			return nil
		}
		fr, fgC, fb, fa, ok1 := parseRGBAColor(fg)
		if !ok1 {
			return nil
		}
		mr, mg, mb := blendRGB(fr, fgC, fb, alpha*fa, br, bgC, bb)
		efr, efg, efb := blendRGB(fr, fgC, fb, fa, mr, mg, mb)
		ratio := contrastRatioRGB(efr, efg, efb, mr, mg, mb)
		if ratio < MinWCAGContrast {
			return fmt.Errorf("theme %q (%s) %s contrast %.2f:1 is below WCAG AA %.1f:1 (%s on %.0f%% tint over %s)",
				id, mode, label, ratio, MinWCAGContrast, fg, alpha*100, bg)
		}
		return nil
	}

	contrastPairs := []struct {
		label string
		fg    string
		bg    string
	}{
		{"ink.foreground vs surfaces.background", m.Ink.Foreground, m.Surfaces.Background},
		{"ink.foreground vs surfaces.card", m.Ink.Foreground, m.Surfaces.Card},
		{"ink.foreground vs surfaces.popover", m.Ink.Foreground, m.Surfaces.Popover},
		{"ink.foreground vs surfaces.secondary", m.Ink.Foreground, m.Surfaces.Secondary},
		{"ink.foreground vs surfaces.muted", m.Ink.Foreground, m.Surfaces.Muted},
		{"ink.foreground vs surfaces.shell", m.Ink.Foreground, m.Surfaces.Shell},
		{"ink.foreground vs surfaces.sidebarSecondary", m.Ink.Foreground, m.Surfaces.SidebarSecondary},
		{"ink.secondary vs surfaces.background", m.Ink.Secondary, m.Surfaces.Background},
		{"ink.secondary vs surfaces.secondary", m.Ink.Secondary, m.Surfaces.Secondary},
		{"ink.secondary vs surfaces.muted", m.Ink.Secondary, m.Surfaces.Muted},
		{"ink.secondary vs surfaces.shell", m.Ink.Secondary, m.Surfaces.Shell},
		{"ink.secondary vs surfaces.sidebarSecondary", m.Ink.Secondary, m.Surfaces.SidebarSecondary},
		{"brand.primaryForeground vs brand.primary", m.Brand.PrimaryForeground, m.Brand.Primary},
		{"brand.accentForeground vs brand.accent", m.Brand.AccentForeground, m.Brand.Accent},
	}
	for _, pair := range contrastPairs {
		if err := checkOpaque(pair.label, pair.fg, pair.bg); err != nil {
			return err
		}
	}

	// Optional dialog & control surface contrast when populated with parseable colors.
	optionalTextSurfaces := []struct {
		name string
		val  string
	}{
		{"surfaces.dialogBg", m.Surfaces.DialogBg},
		{"surfaces.dialogCard", m.Surfaces.DialogCard},
		{"surfaces.controlBg", m.Surfaces.ControlBg},
		{"surfaces.segActiveBg", m.Surfaces.SegActiveBg},
		{"surfaces.choiceSelectedBg", m.Surfaces.ChoiceSelectedBg},
	}
	for _, surf := range optionalTextSurfaces {
		if strings.TrimSpace(surf.val) == "" {
			continue
		}
		if err := checkContrastOn("ink.foreground vs "+surf.name, m.Ink.Foreground, surf.val, bgR, bgG, bgB, MinWCAGContrast); err != nil {
			return err
		}
		if err := checkContrastOn("ink.secondary vs "+surf.name, m.Ink.Secondary, surf.val, bgR, bgG, bgB, MinWCAGContrast); err != nil {
			return err
		}
	}
	if strings.TrimSpace(m.Controls.SegActiveFg) != "" && strings.TrimSpace(m.Surfaces.SegActiveBg) != "" {
		if err := checkContrastOn("controls.segActiveFg vs surfaces.segActiveBg", m.Controls.SegActiveFg, m.Surfaces.SegActiveBg, bgR, bgG, bgB, MinWCAGContrast); err != nil {
			return err
		}
	}
	if strings.TrimSpace(m.Controls.ChoiceSelectedFg) != "" && strings.TrimSpace(m.Surfaces.ChoiceSelectedBg) != "" {
		if err := checkContrastOn("controls.choiceSelectedFg vs surfaces.choiceSelectedBg", m.Controls.ChoiceSelectedFg, m.Surfaces.ChoiceSelectedBg, bgR, bgG, bgB, MinWCAGContrast); err != nil {
			return err
		}
	}

	// Universal gentle contrast rail for muted ink (>= 3.0; built-in themes enforce >= 4.5 in Tier B).
	mutedSurfaces := []struct {
		name string
		val  string
	}{
		{"surfaces.background", m.Surfaces.Background},
		{"surfaces.card", m.Surfaces.Card},
		{"surfaces.dialogBg", m.Surfaces.DialogBg},
	}
	for _, surf := range mutedSurfaces {
		if strings.TrimSpace(surf.val) == "" {
			continue
		}
		if err := checkContrastOn("ink.muted vs "+surf.name, m.Ink.Muted, surf.val, bgR, bgG, bgB, minNonTextContrast); err != nil {
			return err
		}
	}

	// Icon accent readability (supports RGBA composited over background & card).
	if strings.TrimSpace(m.Brand.IconAccent) != "" {
		if err := checkContrastOn("brand.iconAccent vs surfaces.background", m.Brand.IconAccent, m.Surfaces.Background, bgR, bgG, bgB, minNonTextContrast); err != nil {
			return err
		}
		if err := checkContrastOn("brand.iconAccent vs surfaces.card", m.Brand.IconAccent, m.Surfaces.Card, bgR, bgG, bgB, minNonTextContrast); err != nil {
			return err
		}
	}

	// Resolve the actual surfaces beneath translucent control backgrounds.
	cr, cg, cb, knownComposer := resolveRGBOver(m.Surfaces.Composer, bgR, bgG, bgB)
	for _, state := range []struct{ name, background string }{
		{"sendBg", m.Controls.SendBg}, {"sendHoverBg", m.Controls.SendHoverBg}, {"sendActiveBg", m.Controls.SendActiveBg},
	} {
		for _, color := range controlBackgroundColors(state.background, cr, cg, cb, knownComposer) {
			if err := checkContrastOn("controls.sendFg vs controls."+state.name, m.Controls.SendFg, color, cr, cg, cb, MinWCAGContrast); err != nil {
				return err
			}
		}
	}
	tr, tg, tb, knownTrack := resolveRGBOver(m.Dock.SegTrack, bgR, bgG, bgB)
	for _, color := range controlBackgroundColors(m.Dock.PillActiveBg, tr, tg, tb, knownTrack) {
		if err := checkContrastOn("dock.pillActiveFg vs dock.pillActiveBg", m.Dock.PillActiveFg, color, tr, tg, tb, MinWCAGContrast); err != nil {
			return err
		}
	}
	// Markdown link and inline code readability on card surfaces.
	linkCol := m.Brand.Link
	if _, _, _, ok := parseOpaqueHex(linkCol); ok {
		if err := checkOpaque("brand.link vs surfaces.card", linkCol, m.Surfaces.Card); err != nil {
			return err
		}
		if err := checkOpaque("brand.link vs surfaces.background", linkCol, m.Surfaces.Background); err != nil {
			return err
		}
	}
	inlineCodeFg := m.Ink.InlineCode
	if err := checkOpaque("ink.inlineCode vs surfaces.card", inlineCodeFg, m.Surfaces.Card); err != nil {
		return err
	}
	if bgRaw := strings.TrimSpace(m.Surfaces.InlineCodeBg); bgRaw != "" {
		if err := checkContrastOn("ink.inlineCode vs surfaces.inlineCodeBg", inlineCodeFg, bgRaw, cardR, cardG, cardB, MinWCAGContrast); err != nil {
			return err
		}
	}

	if menuBgRaw := strings.TrimSpace(m.Surfaces.MenuBg); menuBgRaw != "" {
		if err := checkContrastOn("ink.foreground vs surfaces.menuBg", m.Ink.Foreground, menuBgRaw, bgR, bgG, bgB, MinWCAGContrast); err != nil {
			return err
		}
	}

	// Telemetry series readability vs dock card & dock root background (>= 3.0).
	dkBg := m.Dock.Bg
	dkCardBg := m.Dock.CardBg
	dkFrowBg := m.Dock.FrowBg
	telemetrySeries := []struct {
		name string
		val  string
	}{
		{"telemetry.cache", m.Telemetry.Cache},
		{"telemetry.good", m.Telemetry.Good},
		{"telemetry.fresh", m.Telemetry.Fresh},
		{"telemetry.think", m.Telemetry.Think},
		{"telemetry.resp", m.Telemetry.Resp},
		{"telemetry.mcp", m.Telemetry.MCP},
		{"telemetry.cp", m.Telemetry.CP},
		{"telemetry.curve", m.Telemetry.Curve},
	}
	for _, ts := range telemetrySeries {
		if strings.TrimSpace(ts.val) == "" {
			continue
		}
		if err := checkContrastOn(ts.name+" vs dock.cardBg", ts.val, dkCardBg, bgR, bgG, bgB, minNonTextContrast); err != nil {
			return err
		}
		if err := checkContrastOn(ts.name+" vs dock.bg", ts.val, dkBg, bgR, bgG, bgB, minNonTextContrast); err != nil {
			return err
		}
	}

	// Telemetry live chip, wait/error note, and good badge contrast over tinted surfaces.
	ttCheckBg := m.Dock.TtBg
	if err := checkContrastOn("ink.foreground vs dock.ttBg", m.Ink.Foreground, ttCheckBg, bgR, bgG, bgB, MinWCAGContrast); err != nil {
		return err
	}
	accentTint := 0.11
	if isDark {
		accentTint = 0.16
	}
	if err := checkTinted("telemetry live-chip (brand.accent)", m.Brand.Accent, ttCheckBg, accentTint); err != nil {
		return err
	}
	errCol := m.Brand.Error
	if err := checkTinted("telemetry error note (brand.error)", errCol, ttCheckBg, 0.14); err != nil {
		return err
	}
	warnCol := m.Brand.Warning
	if err := checkTinted("telemetry warn note (brand.warning)", warnCol, ttCheckBg, 0.14); err != nil {
		return err
	}
	if err := checkTinted("telemetry warn badge (brand.warning)", warnCol, dkCardBg, 0.14); err != nil {
		return err
	}
	goodFg := m.Telemetry.Good
	if _, _, _, _, ok := parseRGBAColor(goodFg); ok {
		if err := checkContrastOn("telemetry good text vs tooltip surface", goodFg, ttCheckBg, bgR, bgG, bgB, MinWCAGContrast); err != nil {
			return err
		}
		if err := checkTinted("telemetry good badge vs dkCardBg", goodFg, dkCardBg, 0.14); err != nil {
			return err
		}
		if err := checkTinted("telemetry good badge vs dkFrowBg", goodFg, dkFrowBg, 0.14); err != nil {
			return err
		}
	}
	return nil
}

func parseRGBAColor(raw string) (r, g, b uint8, a float64, ok bool) {
	s := strings.TrimSpace(raw)
	if r8, g8, b8, hexOK := parseOpaqueHex(s); hexOK {
		return r8, g8, b8, 1.0, true
	}
	lower := strings.ToLower(s)
	var inner string
	switch {
	case strings.HasPrefix(lower, "rgba(") && strings.HasSuffix(lower, ")"):
		inner = s[5 : len(s)-1]
	case strings.HasPrefix(lower, "rgb(") && strings.HasSuffix(lower, ")"):
		inner = s[4 : len(s)-1]
	default:
		return 0, 0, 0, 0, false
	}
	parts := strings.Split(inner, ",")
	if len(parts) != 3 && len(parts) != 4 {
		return 0, 0, 0, 0, false
	}
	rf, err1 := strconv.ParseFloat(strings.TrimSpace(parts[0]), 64)
	gf, err2 := strconv.ParseFloat(strings.TrimSpace(parts[1]), 64)
	bf, err3 := strconv.ParseFloat(strings.TrimSpace(parts[2]), 64)
	if err1 != nil || err2 != nil || err3 != nil || rf < 0 || rf > 255 || gf < 0 || gf > 255 || bf < 0 || bf > 255 {
		return 0, 0, 0, 0, false
	}
	alpha := 1.0
	if len(parts) == 4 {
		af, err4 := strconv.ParseFloat(strings.TrimSpace(parts[3]), 64)
		if err4 != nil || af < 0 || af > 1 {
			return 0, 0, 0, 0, false
		}
		alpha = af
	}
	return uint8(math.Round(rf)), uint8(math.Round(gf)), uint8(math.Round(bf)), alpha, true
}

func resolveRGBOver(raw string, baseR, baseG, baseB uint8) (uint8, uint8, uint8, bool) {
	r, g, b, a, ok := parseRGBAColor(raw)
	if !ok {
		return 0, 0, 0, false
	}
	if a < 1.0 {
		r, g, b = blendRGB(r, g, b, a, baseR, baseG, baseB)
	}
	return r, g, b, true
}

func cieLightnessRGB(r, g, b uint8) float64 {
	y := relLuminance(r, g, b)
	const epsilon = 216.0 / 24389.0
	const kappa = 24389.0 / 27.0
	if y <= epsilon {
		return kappa * y
	}
	return 116.0*math.Cbrt(y) - 16.0
}

func blendRGB(fgR, fgG, fgB uint8, alpha float64, bgR, bgG, bgB uint8) (uint8, uint8, uint8) {
	mix := func(f, b uint8) uint8 {
		v := math.Round(float64(f)*alpha + float64(b)*(1-alpha))
		if v < 0 {
			return 0
		}
		if v > 255 {
			return 255
		}
		return uint8(v)
	}
	return mix(fgR, bgR), mix(fgG, bgG), mix(fgB, bgB)
}

func contrastRatioRGB(r1, g1, b1, r2, g2, b2 uint8) float64 {
	l1 := relLuminance(r1, g1, b1)
	l2 := relLuminance(r2, g2, b2)
	if l1 < l2 {
		l1, l2 = l2, l1
	}
	return (l1 + 0.05) / (l2 + 0.05)
}

func parseOpaqueHex(raw string) (r, g, b uint8, ok bool) {
	s := strings.TrimSpace(raw)
	if len(s) != 7 || s[0] != '#' {
		return 0, 0, 0, false
	}
	v, err := strconv.ParseUint(s[1:], 16, 32)
	if err != nil {
		return 0, 0, 0, false
	}
	return uint8(v >> 16), uint8((v >> 8) & 0xff), uint8(v & 0xff), true
}

func relLuminance(r, g, b uint8) float64 {
	lin := func(c uint8) float64 {
		s := float64(c) / 255.0
		if s <= 0.04045 {
			return s / 12.92
		}
		return math.Pow((s+0.055)/1.055, 2.4)
	}
	return 0.2126*lin(r) + 0.7152*lin(g) + 0.0722*lin(b)
}

func contrastRatioHex(c1, c2 string) (float64, bool) {
	r1, g1, b1, ok1 := parseOpaqueHex(c1)
	r2, g2, b2, ok2 := parseOpaqueHex(c2)
	if !ok1 || !ok2 {
		return 0, false
	}
	l1 := relLuminance(r1, g1, b1)
	l2 := relLuminance(r2, g2, b2)
	if l1 < l2 {
		l1, l2 = l2, l1
	}
	return (l1 + 0.05) / (l2 + 0.05), true
}

func isSafeCSSVarName(k string) bool {
	if len(k) < 3 || !strings.HasPrefix(k, "--") {
		return false
	}
	for i := 2; i < len(k); i++ {
		c := k[i]
		ok := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_'
		if !ok {
			return false
		}
	}
	return true
}
