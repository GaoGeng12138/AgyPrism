package bundle

import (
	"bytes"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"testing"
)

func repoRoot(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("cannot resolve caller path")
	}
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", ".."))
}

func assertNoDuplicateDeclsPerBlock(t *testing.T, label, css string) {
	t.Helper()
	for bi, blk := range strings.Split(css, "}") {
		open := strings.IndexByte(blk, '{')
		if open < 0 {
			continue
		}
		seen := map[string]bool{}
		for _, line := range strings.Split(blk[open+1:], "\n") {
			trimmed := strings.TrimSpace(line)
			if !strings.HasPrefix(trimmed, "--") {
				continue
			}
			colon := strings.IndexByte(trimmed, ':')
			if colon < 0 {
				continue
			}
			prop := strings.TrimSpace(trimmed[:colon])
			if seen[prop] {
				t.Fatalf("%s block %d emitted duplicate CSS property %q", label, bi, prop)
			}
			seen[prop] = true
		}
	}
}

func TestEmbeddedThemesI18nAndDefaultConfig(t *testing.T) {
	src := EmbeddedSource()
	packs, errs := src.DiscoverThemesWithErrors()
	if len(errs) != 0 {
		t.Fatalf("unexpected embedded theme errors: %+v", errs)
	}
	if len(packs) < 4 {
		t.Fatalf("expected >=4 embedded themes, got %d", len(packs))
	}
	hasClassic := false
	for _, pack := range packs {
		mf := pack.Manifest
		if mf.ID == "classic" {
			hasClassic = true
		}
		if mf.Source != "builtin" {
			t.Fatalf("embedded theme %s expected source=builtin, got %q", mf.ID, mf.Source)
		}
		pal, err := ParsePalette(src.read("themes/" + mf.ID + "/palette.json"))
		if err != nil {
			t.Fatalf("theme %s ParsePalette: %v", mf.ID, err)
		}
		if err := ValidatePalette(mf.ID, pal); err != nil {
			t.Fatalf("theme %s ValidatePalette: %v", mf.ID, err)
		}
		if pack.Palette == nil {
			t.Fatalf("embedded theme %s failed to compile palette", mf.ID)
		}
		if mf.Preview != nil {
			if err := validatePreviewSlot(mf.ID, "preview.greetingSlot", mf.Preview.GreetingSlot); err != nil {
				t.Fatalf("theme %s preview.greetingSlot: %v", mf.ID, err)
			}
			if err := validatePreviewSlot(mf.ID, "preview.composerSlot", mf.Preview.ComposerSlot); err != nil {
				t.Fatalf("theme %s preview.composerSlot: %v", mf.ID, err)
			}
		}
		if err := ValidateThemeCSS(mf.ID, "base.css", src.read("themes/"+mf.ID+"/base.css")); err != nil {
			t.Fatalf("theme %s base.css: %v", mf.ID, err)
		}
		if err := ValidateThemeCSS(mf.ID, "craft.css", src.read("themes/"+mf.ID+"/craft.css")); err != nil {
			t.Fatalf("theme %s craft.css: %v", mf.ID, err)
		}
		if err := ValidateThemeCSS(mf.ID, "telemetry.css", src.read("themes/"+mf.ID+"/telemetry.css")); err != nil {
			t.Fatalf("theme %s telemetry.css: %v", mf.ID, err)
		}
		if err := ValidateIconsCSS(mf.ID, src.read("themes/"+mf.ID+"/icons.css")); err != nil {
			t.Fatalf("theme %s icons.css: %v", mf.ID, err)
		}
		assertNoDuplicateDeclsPerBlock(t, mf.ID+"/palette", pack.HostTokenCSS())
		assertNoDuplicateDeclsPerBlock(t, mf.ID+"/host", pack.HostCSS())
		assertNoDuplicateDeclsPerBlock(t, mf.ID+"/pane", pack.PaneCSS())
		assertNoDuplicateDeclsPerBlock(t, mf.ID+"/studio", pack.StudioCSS())
		assertBuiltinThemeParity(t, mf, *pack.Palette)
	}
	if !hasClassic {
		t.Fatal("classic fallback theme is required")
	}

	root := repoRoot(t)
	for _, schemaRel := range []string{"schemas/theme.schema.json", "schemas/palette.schema.json"} {
		rawSchema, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(schemaRel)))
		if err != nil {
			t.Fatalf("read %s: %v", schemaRel, err)
		}
		var doc map[string]any
		if err := json.Unmarshal(rawSchema, &doc); err != nil {
			t.Fatalf("%s invalid JSON: %v", schemaRel, err)
		}
	}

	var dict map[string]any
	if err := json.Unmarshal([]byte(src.read("i18n.json")), &dict); err != nil {
		t.Fatalf("core/i18n.json invalid JSON: %v", err)
	}
	if len(dict) < 2500 {
		t.Fatalf("core/i18n.json too small: %d entries", len(dict))
	}
	for _, keepEnglish := range []string{"Minimal", "Low", "Medium", "High", "Extra", "Extra High", "XHigh", "Max", "Worktree"} {
		if _, exists := dict[keepEnglish]; exists {
			t.Fatalf("core/i18n.json must not translate %q", keepEnglish)
		}
	}

	var cfg map[string]any
	rawCfg, err := os.ReadFile(filepath.Join(root, "user", "config.json"))
	if err != nil {
		t.Fatalf("read user/config.json: %v", err)
	}
	if err := json.Unmarshal(rawCfg, &cfg); err != nil {
		t.Fatalf("user/config.json invalid JSON: %v", err)
	}
	if cfg["autoUpdate"] != false || cfg["autoRelaunch"] != false || cfg["dynamicBackground"] != true {
		t.Fatalf("unsafe defaults in user/config.json: autoUpdate=%v autoRelaunch=%v dynamicBackground=%v",
			cfg["autoUpdate"], cfg["autoRelaunch"], cfg["dynamicBackground"])
	}
}

func assertBuiltinThemeParity(t *testing.T, mf ThemeManifest, pal ThemePalette) {
	t.Helper()
	id := mf.ID
	if mf.SceneSubtitle == nil || strings.TrimSpace(mf.SceneSubtitle.Light) == "" || strings.TrimSpace(mf.SceneSubtitle.Dark) == "" {
		t.Errorf("builtin theme %s missing sceneSubtitle.light/dark", id)
	}
	if mf.StageFallback == nil || strings.TrimSpace(mf.StageFallback.Light) == "" || strings.TrimSpace(mf.StageFallback.Dark) == "" {
		t.Errorf("builtin theme %s missing stageFallback.light/dark", id)
	}
	if len(mf.Swatches.Light) != 4 || len(mf.Swatches.Dark) != 4 {
		t.Errorf("builtin theme %s swatches must have 4 entries [shell, background, composer-or-popover, accent]", id)
	} else {
		checkSwatches := func(mode string, sw []string, mfAccent string, m ModePalette) {
			if !strings.EqualFold(sw[0], m.Surfaces.Shell) || !strings.EqualFold(sw[1], m.Surfaces.Background) {
				t.Errorf("builtin theme %s %s swatches[0..1] (%v) must match surfaces.shell/background (%s, %s)",
					id, mode, sw[:2], m.Surfaces.Shell, m.Surfaces.Background)
			}
			if !strings.EqualFold(sw[2], m.Surfaces.Composer) && !strings.EqualFold(sw[2], m.Surfaces.Popover) {
				t.Errorf("builtin theme %s %s swatches[2] (%s) must match surfaces.composer (%s) or surfaces.popover (%s)",
					id, mode, sw[2], m.Surfaces.Composer, m.Surfaces.Popover)
			}
			if !strings.EqualFold(sw[3], mfAccent) || !strings.EqualFold(sw[3], m.Brand.Accent) || !strings.EqualFold(mfAccent, m.Brand.Accent) {
				t.Errorf("builtin theme %s %s swatch coherence failed: swatches[3]=%s accent=%s brand.accent=%s",
					id, mode, sw[3], mfAccent, m.Brand.Accent)
			}
		}
		checkSwatches("light", mf.Swatches.Light, mf.Accent.Light, pal.Light)
		checkSwatches("dark", mf.Swatches.Dark, mf.Accent.Dark, pal.Dark)
	}
	if strings.TrimSpace(pal.Traits.BorderStyle) == "" {
		t.Errorf("builtin theme %s must explicitly declare traits.borderStyle", id)
	}
	if strings.TrimSpace(pal.Radius.Menu) == "" || strings.TrimSpace(pal.Radius.StudioGallery) == "" || strings.TrimSpace(pal.Radius.StudioSeg) == "" || strings.TrimSpace(pal.Radius.StudioPill) == "" {
		t.Errorf("builtin theme %s missing radius.menu/studioGallery/studioSeg/studioPill", id)
	}
	if strings.TrimSpace(pal.DockStyle.BarHeight) == "" || strings.TrimSpace(pal.DockStyle.CurveWidth) == "" || strings.TrimSpace(pal.DockStyle.HoverRadius) == "" {
		t.Errorf("builtin theme %s missing core dockStyle slots (barHeight/curveWidth/hoverRadius)", id)
	}

	insetRingRe := regexp.MustCompile(`(?i)\binset\s+0\s+0\s+0\b`)

	checkMode := func(mode string, m ModePalette) {
		isDark := mode == "dark"
		reqNonEmpty := func(name, val string) {
			if strings.TrimSpace(val) == "" {
				t.Errorf("builtin theme %s (%s) missing required Tier-1 open slot %s", id, mode, name)
			}
		}

		reqNonEmpty("traits.sidebarActionStyle", m.Traits.SidebarActionStyle)
		reqNonEmpty("art.backdrop.style", m.Backdrop.Style)

		// Interactive, dialog, control, tooltip, and sidebar open surface slots.
		for _, f := range []struct{ name, val string }{
			{"surfaces.sidebarHover", m.Surfaces.SidebarHover},
			{"surfaces.sidebarSelected", m.Surfaces.SidebarSelected},
			{"surfaces.sidebarRaised", m.Surfaces.SidebarRaised},
			{"surfaces.sidebarRaisedHover", m.Surfaces.SidebarRaisedHover},
			{"surfaces.menuBg", m.Surfaces.MenuBg},
			{"surfaces.menuHover", m.Surfaces.MenuHover},
			{"surfaces.menuSelected", m.Surfaces.MenuSelected},
			{"surfaces.tooltipBg", m.Surfaces.TooltipBg},
			{"surfaces.dialogBg", m.Surfaces.DialogBg},
			{"surfaces.dialogSidebar", m.Surfaces.DialogSidebar},
			{"surfaces.dialogCard", m.Surfaces.DialogCard},
			{"surfaces.controlBg", m.Surfaces.ControlBg},
			{"surfaces.controlHoverBg", m.Surfaces.ControlHoverBg},
			{"surfaces.segTrack", m.Surfaces.SegTrack},
			{"surfaces.segActiveBg", m.Surfaces.SegActiveBg},
			{"surfaces.choiceBg", m.Surfaces.ChoiceBg},
			{"surfaces.choiceHoverBg", m.Surfaces.ChoiceHoverBg},
			{"surfaces.choiceSelectedBg", m.Surfaces.ChoiceSelectedBg},
			{"surfaces.composerCtrlHover", m.Surfaces.ComposerCtrlHover},
			{"surfaces.codeBlockHeader", m.Surfaces.CodeBlockHeader},
		} {
			reqNonEmpty(f.name, f.val)
		}

		// Core and dialog/form control slots.
		for _, f := range []struct{ name, val string }{
			{"controls.sendBg", m.Controls.SendBg},
			{"controls.sendFg", m.Controls.SendFg},
			{"controls.sendHoverBg", m.Controls.SendHoverBg},
			{"controls.cancelBg", m.Controls.CancelBg},
			{"controls.cancelFg", m.Controls.CancelFg},
			{"controls.sendDisabledBg", m.Controls.SendDisabledBg},
			{"controls.sendDisabledFg", m.Controls.SendDisabledFg},
			{"controls.scrollbarThumb", m.Controls.ScrollbarThumb},
			{"controls.menuCheckColor", m.Controls.MenuCheckColor},
			{"controls.segActiveFg", m.Controls.SegActiveFg},
			{"controls.choiceSelectedFg", m.Controls.ChoiceSelectedFg},
			{"controls.switchTrackBg", m.Controls.SwitchTrackBg},
			{"controls.switchThumbBg", m.Controls.SwitchThumbBg},
			{"controls.switchCheckedBg", m.Controls.SwitchCheckedBg},
			{"controls.sliderTrackBg", m.Controls.SliderTrackBg},
			{"controls.sliderFillBg", m.Controls.SliderFillBg},
			{"controls.focusBg", m.Controls.FocusBg},
		} {
			reqNonEmpty(f.name, f.val)
		}

		// Tooltip/control shadow slots and borderless send-shadow invariant.
		for _, f := range []struct{ name, val string }{
			{"shadows.tooltip", m.Shadows.Tooltip},
			{"shadows.segActive", m.Shadows.SegActive},
			{"shadows.choiceSelected", m.Shadows.ChoiceSelected},
		} {
			reqNonEmpty(f.name, f.val)
		}
		for _, f := range []struct{ name, val string }{
			{"shadows.send", m.Shadows.Send},
			{"shadows.sendHover", m.Shadows.SendHover},
			{"shadows.sendActive", m.Shadows.SendActive},
		} {
			if insetRingRe.MatchString(f.val) {
				t.Errorf("builtin theme %s (%s) %s must not contain inset 0 0 0 border stroke: %q", id, mode, f.name, f.val)
			}
		}

		// Core and typography/table markdown slots.
		for _, f := range []struct{ name, val string }{
			{"markdown.lineHeight", m.Markdown.LineHeight},
			{"markdown.linkUnderline", m.Markdown.LinkUnderline},
			{"markdown.linkDecorationStyle", m.Markdown.LinkDecorationStyle},
			{"markdown.markerColor", m.Markdown.MarkerColor},
			{"markdown.quoteRadius", m.Markdown.QuoteRadius},
			{"markdown.quoteFont", m.Markdown.QuoteFont},
			{"markdown.quoteStyle", m.Markdown.QuoteStyle},
			{"markdown.preRadius", m.Markdown.PreRadius},
			{"markdown.codeRadius", m.Markdown.CodeRadius},
			{"markdown.tableHeadWeight", m.Markdown.TableHeadWeight},
			{"markdown.tableCellPadding", m.Markdown.TableCellPadding},
			{"markdown.tableHeadTransform", m.Markdown.TableHeadTransform},
			{"markdown.tableHeadTracking", m.Markdown.TableHeadTracking},
			{"markdown.greetingWeight", m.Markdown.GreetingWeight},
		} {
			reqNonEmpty(f.name, f.val)
		}

		// Dock open slots (including dock.surfaceDeep).
		for _, f := range []struct{ name, val string }{
			{"dock.bg", m.Dock.Bg},
			{"dock.cardBg", m.Dock.CardBg},
			{"dock.surfaceDeep", m.Dock.SurfaceDeep},
			{"dock.segTrack", m.Dock.SegTrack},
			{"dock.rowHoverBg", m.Dock.RowHoverBg},
			{"dock.rowActiveBg", m.Dock.RowActiveBg},
			{"dock.frowBg", m.Dock.FrowBg},
			{"dock.pillHoverBg", m.Dock.PillHoverBg},
			{"dock.pillActiveBg", m.Dock.PillActiveBg},
			{"dock.pillActiveFg", m.Dock.PillActiveFg},
			{"dock.ttBg", m.Dock.TtBg},
			{"dock.ttSurface", m.Dock.TtSurface},
		} {
			reqNonEmpty(f.name, f.val)
		}

		// Studio open slots (including swThumbBg, topbarBg, elevatedHover).
		for _, f := range []struct{ name, val string }{
			{"studio.topbarBg", m.Studio.TopbarBg},
			{"studio.surface", m.Studio.Surface},
			{"studio.elevated", m.Studio.Elevated},
			{"studio.elevatedHover", m.Studio.ElevatedHover},
			{"studio.swThumbBg", m.Studio.SwThumbBg},
			{"studio.cardBg", m.Studio.CardBg},
			{"studio.cardActiveBody", m.Studio.CardActiveBody},
			{"studio.toastBg", m.Studio.ToastBg},
		} {
			reqNonEmpty(f.name, f.val)
		}

		// Unified backdrop defaults parity for scene/wallpaper themes.
		if mf.HasBackdrop {
			if mf.Backdrop == nil || !mf.Backdrop.Enabled {
				t.Errorf("builtin theme %s (%s) HasBackdrop=true must project enabled Backdrop manifest", id, mode)
			}
			if m.Backdrop.ChatCore < 80 || m.Backdrop.ChatEdge < 20 {
				t.Errorf("builtin theme %s (%s) invalid resolved backdrop defaults: %+v", id, mode, m.Backdrop)
			}
		}

		// Borderless floating menus & tonal studio selection.
		if strings.TrimSpace(m.Borders.Menu) != "transparent" {
			t.Errorf("builtin theme %s (%s) borders.menu must be \"transparent\", got %q", id, mode, m.Borders.Menu)
		}
		if strings.Contains(m.Studio.CardActiveShadow, "0 0 0 1") {
			t.Errorf("builtin theme %s (%s) studio.cardActiveShadow must use tonal elevation without border-line ring", id, mode)
		}

		// Structural CIE L* polarity & anti-collapse invariants for built-in themes.
		bgR, bgG, bgB, _ := parseOpaqueHex(m.Surfaces.Background)
		mustL := func(name, raw string) float64 {
			r, g, b, ok := resolveRGBOver(raw, bgR, bgG, bgB)
			if !ok {
				t.Errorf("builtin theme %s (%s) %s must be parseable color, got %q", id, mode, name, raw)
				return 0
			}
			return cieLightnessRGB(r, g, b)
		}
		checkStep := func(label string, a, b, minDiff float64) {
			if diff := b - a; diff < minDiff {
				t.Errorf("builtin theme %s (%s) ladder %s ΔL*=%.2f < %.2f (from %.2f to %.2f)", id, mode, label, diff, minDiff, a, b)
			}
		}

		lShell := mustL("surfaces.shell", m.Surfaces.Shell)
		lBg := mustL("surfaces.background", m.Surfaces.Background)
		lCard := mustL("surfaces.card", m.Surfaces.Card)
		lMuted := mustL("surfaces.muted", m.Surfaces.Muted)
		lSec := mustL("surfaces.secondary", m.Surfaces.Secondary)
		lPop := mustL("surfaces.popover", m.Surfaces.Popover)
		lMenu := mustL("surfaces.menuBg", m.Surfaces.MenuBg)
		lTooltip := mustL("surfaces.tooltipBg", m.Surfaces.TooltipBg)

		lDlgSb := mustL("surfaces.dialogSidebar", m.Surfaces.DialogSidebar)
		lDlgBg := mustL("surfaces.dialogBg", m.Surfaces.DialogBg)
		lDlgCard := mustL("surfaces.dialogCard", m.Surfaces.DialogCard)
		lSegT := mustL("surfaces.segTrack", m.Surfaces.SegTrack)
		lSegA := mustL("surfaces.segActiveBg", m.Surfaces.SegActiveBg)
		lCh := mustL("surfaces.choiceBg", m.Surfaces.ChoiceBg)
		lChS := mustL("surfaces.choiceSelectedBg", m.Surfaces.ChoiceSelectedBg)

		lSbM := mustL("surfaces.sidebarMuted", m.Surfaces.SidebarMuted)
		lSbH := mustL("surfaces.sidebarHover", m.Surfaces.SidebarHover)
		lSbS := mustL("surfaces.sidebarSecondary", m.Surfaces.SidebarSecondary)
		lSbSel := mustL("surfaces.sidebarSelected", m.Surfaces.SidebarSelected)

		lDkBg := mustL("dock.bg", m.Dock.Bg)
		lDkCard := mustL("dock.cardBg", m.Dock.CardBg)
		lDkSegT := mustL("dock.segTrack", m.Dock.SegTrack)
		lDkPillH := mustL("dock.pillHoverBg", m.Dock.PillHoverBg)
		lDkPillA := mustL("dock.pillActiveBg", m.Dock.PillActiveBg)
		lDkRowH := mustL("dock.rowHoverBg", m.Dock.RowHoverBg)
		lDkRowA := mustL("dock.rowActiveBg", m.Dock.RowActiveBg)
		lDkTt := mustL("dock.ttBg", m.Dock.TtBg)
		lDkTtS := mustL("dock.ttSurface", m.Dock.TtSurface)

		if !isDark {
			// Light polarity: floating surfaces > background > card > muted > secondary; shell < background.
			checkStep("shell->background", lShell, lBg, 1.5)
			checkStep("background->popover", lBg, lPop, 1.0)
			checkStep("background->menuBg", lBg, lMenu, 1.0)
			checkStep("background->tooltipBg", lBg, lTooltip, 1.0)
			checkStep("card->background", lCard, lBg, 1.5)
			checkStep("muted->card", lMuted, lCard, 1.0)
			checkStep("secondary->muted", lSec, lMuted, 1.0)
			checkStep("dialogSidebar->dialogBg", lDlgSb, lDlgBg, 1.5)
			checkStep("dialogCard->dialogBg", lDlgCard, lDlgBg, 1.5)
			checkStep("segTrack->segActiveBg", lSegT, lSegA, 4.0)
			if lChS < 85.0 {
				t.Errorf("builtin theme %s (%s) surfaces.choiceSelectedBg L*=%.2f is too dark for light mode", id, mode, lChS)
			}
			checkStep("sidebarHover->shell", lSbH, lShell, 1.5)
			checkStep("sidebarSelected->sidebarHover", lSbSel, lSbH, 1.5)
			checkStep("sidebarSecondary->sidebarMuted", lSbS, lSbM, 1.5)
			checkStep("dock.bg->dock.cardBg", lDkBg, lDkCard, 2.0)
			checkStep("dock.segTrack->dock.pillActiveBg", lDkSegT, lDkPillA, 4.0)
			checkStep("dock.pillHoverBg->dock.pillActiveBg", lDkPillH, lDkPillA, 2.0)
			checkStep("dock.rowActiveBg->dock.rowHoverBg", lDkRowA, lDkRowH, 2.0)
			checkStep("dock.cardBg->dock.ttBg", lDkCard, lDkTt, 1.5)
			checkStep("dock.ttSurface->dock.ttBg", lDkTtS, lDkTt, 2.0)
		} else {
			// Dark polarity: shell < background < muted < card < popover < secondary.
			checkStep("shell->background", lShell, lBg, 1.5)
			checkStep("background->muted", lBg, lMuted, 1.5)
			checkStep("muted->card", lMuted, lCard, 1.0)
			checkStep("card->popover", lCard, lPop, 1.5)
			checkStep("card->menuBg", lCard, lMenu, 1.5)
			checkStep("card->tooltipBg", lCard, lTooltip, 1.5)
			checkStep("popover->secondary", lPop, lSec, 1.0)
			checkStep("dialogSidebar->dialogBg", lDlgSb, lDlgBg, 1.5)
			checkStep("dialogBg->dialogCard", lDlgBg, lDlgCard, 2.0)
			checkStep("segTrack->segActiveBg", lSegT, lSegA, 6.0)
			checkStep("choiceBg->choiceSelectedBg", lCh, lChS, 2.0)
			checkStep("shell->sidebarMuted", lShell, lSbM, 2.0)
			checkStep("sidebarHover->sidebarSelected", lSbH, lSbSel, 2.0)
			checkStep("sidebarMuted->sidebarSecondary", lSbM, lSbS, 2.0)
			checkStep("dock.bg->dock.cardBg", lDkBg, lDkCard, 2.0)
			checkStep("dock.segTrack->dock.pillActiveBg", lDkSegT, lDkPillA, 6.0)
			checkStep("dock.pillHoverBg->dock.pillActiveBg", lDkPillH, lDkPillA, 2.0)
			checkStep("dock.rowHoverBg->dock.rowActiveBg", lDkRowH, lDkRowA, 2.0)
			checkStep("dock.cardBg->dock.ttBg", lDkCard, lDkTt, 2.0)
			checkStep("dock.ttSurface->dock.ttBg", lDkTtS, lDkTt, 2.0)
		}

		// Built-in WCAG contrast floors (ink.muted, iconAccent, and telemetry series).
		checkCR := func(label, fg, bg string, minCR float64) {
			br, bgC, bb, okBg := resolveRGBOver(bg, bgR, bgG, bgB)
			if !okBg {
				t.Errorf("builtin theme %s (%s) %s unparseable bg %q", id, mode, label, bg)
				return
			}
			fr, fgC, fb, okFg := resolveRGBOver(fg, br, bgC, bb)
			if !okFg {
				t.Errorf("builtin theme %s (%s) %s unparseable fg %q", id, mode, label, fg)
				return
			}
			if ratio := contrastRatioRGB(fr, fgC, fb, br, bgC, bb); ratio < minCR {
				t.Errorf("builtin theme %s (%s) %s contrast %.2f:1 < %.1f:1 (%s on %s)", id, mode, label, ratio, minCR, fg, bg)
			}
		}

		checkCR("ink.muted vs surfaces.background", m.Ink.Muted, m.Surfaces.Background, MinWCAGContrast)
		checkCR("ink.muted vs surfaces.card", m.Ink.Muted, m.Surfaces.Card, MinWCAGContrast)
		checkCR("ink.muted vs surfaces.dialogBg", m.Ink.Muted, m.Surfaces.DialogBg, MinWCAGContrast)

		reqNonEmpty("brand.iconAccent", m.Brand.IconAccent)
		if strings.TrimSpace(m.Brand.IconAccent) != "" {
			checkCR("brand.iconAccent vs surfaces.background", m.Brand.IconAccent, m.Surfaces.Background, MinWCAGContrast)
			checkCR("brand.iconAccent vs surfaces.card", m.Brand.IconAccent, m.Surfaces.Card, MinWCAGContrast)
			checkCR("brand.iconAccent vs surfaces.shell", m.Brand.IconAccent, m.Surfaces.Shell, MinWCAGContrast)
		}

		for _, ts := range []struct{ name, val string }{
			{"telemetry.cache", m.Telemetry.Cache},
			{"telemetry.fresh", m.Telemetry.Fresh},
			{"telemetry.think", m.Telemetry.Think},
			{"telemetry.resp", m.Telemetry.Resp},
			{"telemetry.mcp", m.Telemetry.MCP},
			{"telemetry.cp", m.Telemetry.CP},
			{"telemetry.curve", m.Telemetry.Curve},
		} {
			reqNonEmpty(ts.name, ts.val)
			if strings.TrimSpace(ts.val) == "" {
				continue
			}
			checkCR(ts.name+" vs dock.bg", ts.val, m.Dock.Bg, 3.0)
			checkCR(ts.name+" vs dock.cardBg", ts.val, m.Dock.CardBg, 3.0)
			checkCR(ts.name+" vs dock.frowBg", ts.val, m.Dock.FrowBg, 3.0)
			checkCR(ts.name+" vs dock.ttBg", ts.val, m.Dock.TtBg, 3.0)
		}
	}
	checkMode("light", pal.Light)
	checkMode("dark", pal.Dark)
}

func TestFloatingSurfaceOpenSlotsCompileAndValidate(t *testing.T) {
	src := EmbeddedSource()
	pal, err := ParsePalette(src.read("themes/eclipse/palette.json"))
	if err != nil {
		t.Fatalf("parse eclipse palette: %v", err)
	}
	pal.Radius.Menu = "14px"
	pal.Light.Surfaces.MenuBg = "rgba(248, 234, 239, 0.92)"
	pal.Light.Controls.MenuBackdrop = "blur(14px) saturate(1.15)"
	pal.Light.Dock.TtBg = "#F8EDF1"
	if err := ValidatePalette("custom-float", pal); err != nil {
		t.Fatalf("expected valid floating surface slots, got: %v", err)
	}
	resolved, err := ResolveTheme("custom-float", pal)
	if err != nil {
		t.Fatal(err)
	}
	css := resolved.HostTokenCSS()
	for _, want := range []string{
		"--ag-radius-menu: 14px;",
		"--ag-menu-bg: rgba(248, 234, 239, 0.92) !important;",
		"--ag-menu-backdrop: blur(14px) saturate(1.15);",
		"--ag-tt-bg: #F8EDF1;",
	} {
		if !strings.Contains(css, want) {
			t.Fatalf("compiled CSS missing expected declaration %q", want)
		}
	}

	// Unreadable menuBg or ttBg must be rejected by WCAG AA validation.
	badMenu := pal
	badMenu.Light.Surfaces.MenuBg = "#2D2A3E"
	if err := ValidatePalette("bad-menu", badMenu); err == nil {
		t.Fatal("expected WCAG contrast error for unreadable surfaces.menuBg")
	}
	badTt := pal
	badTt.Light.Dock.TtBg = "#2D2A3E"
	if err := ValidatePalette("bad-tt", badTt); err == nil {
		t.Fatal("expected WCAG contrast error for unreadable dock.ttBg")
	}
}

func TestRepoForbidsPermanentDeleteCommands(t *testing.T) {
	root := repoRoot(t)
	banned := []*regexp.Regexp{
		regexp.MustCompile(`\brm\s+-[a-zA-Z]*[rf]`),
		regexp.MustCompile(`(?i)\bRemove-Item\b`),
		regexp.MustCompile(`\bos\.RemoveAll\s*\(`),
		regexp.MustCompile(`\bshutil\.rmtree\s*\(`),
	}
	scanTargets := []string{
		"cmd", "internal", "scripts", "references",
		"README.md", "SKILL.md", "SECURITY.md",
	}
	for _, rel := range scanTargets {
		target := filepath.Join(root, rel)
		info, err := os.Stat(target)
		if err != nil {
			continue
		}
		checkFile := func(p string) {
			if strings.HasSuffix(p, "_test.go") {
				return
			}
			data, err := os.ReadFile(p)
			if err != nil {
				t.Fatalf("read %s: %v", p, err)
			}
			for _, re := range banned {
				if re.Match(data) {
					relPath, _ := filepath.Rel(root, p)
					t.Errorf("%s matched forbidden permanent-delete pattern %s (must use OS Trash)", relPath, re)
				}
			}
		}
		if !info.IsDir() {
			checkFile(target)
			continue
		}
		_ = filepath.WalkDir(target, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			checkFile(p)
			return nil
		})
	}
}

func resolveSchemaRef(t *testing.T, rootDoc, node map[string]any) map[string]any {
	t.Helper()
	ref, ok := node["$ref"].(string)
	if !ok || ref == "" {
		return node
	}
	if !strings.HasPrefix(ref, "#/") {
		t.Fatalf("unsupported $ref %q", ref)
	}
	cur := any(rootDoc)
	for _, seg := range strings.Split(strings.TrimPrefix(ref, "#/"), "/") {
		m, ok := cur.(map[string]any)
		if !ok {
			t.Fatalf("cannot resolve $ref %q at segment %q", ref, seg)
		}
		next, exists := m[seg]
		if !exists {
			t.Fatalf("missing $ref target %q at segment %q", ref, seg)
		}
		cur = next
	}
	resolved, ok := cur.(map[string]any)
	if !ok {
		t.Fatalf("$ref %q did not resolve to object", ref)
	}
	return resolved
}

func assertSchemaStructParity(
	t *testing.T,
	label string,
	rootDoc map[string]any,
	schemaNode map[string]any,
	goType reflect.Type,
	schemaOnlyKeys map[string]bool,
	goOnlyKeys map[string]bool,
) {
	t.Helper()
	for goType.Kind() == reflect.Pointer {
		goType = goType.Elem()
	}
	node := resolveSchemaRef(t, rootDoc, schemaNode)

	if goType.Kind() == reflect.Map {
		if _, ok := node["additionalProperties"]; !ok {
			t.Errorf("%s: Go map type %s expects schema additionalProperties", label, goType)
		}
		return
	}
	if goType.Kind() != reflect.Struct {
		return
	}

	propsRaw, ok := node["properties"].(map[string]any)
	if !ok {
		t.Errorf("%s: schema node missing properties map for Go struct %s", label, goType.Name())
		return
	}

	// Verify all required keys exist in schema properties.
	if reqRaw, ok := node["required"].([]any); ok {
		for _, r := range reqRaw {
			if reqKey, ok := r.(string); ok {
				if _, exists := propsRaw[reqKey]; !exists {
					t.Errorf("%s: schema required key %q missing from properties", label, reqKey)
				}
			}
		}
	}

	goFields := make(map[string]reflect.StructField, goType.NumField())
	for i := 0; i < goType.NumField(); i++ {
		f := goType.Field(i)
		if !f.IsExported() {
			continue
		}
		tag := f.Tag.Get("json")
		if tag == "-" {
			continue
		}
		jsonName := strings.Split(tag, ",")[0]
		if jsonName == "" {
			jsonName = f.Name
		}
		goFields[jsonName] = f
	}

	// Verify allowlists stay accurate and never mask stale keys.
	for k := range goOnlyKeys {
		if _, ok := goFields[k]; !ok {
			t.Errorf("%s: goOnlyKeys entry %q does not exist on Go struct %s", label, k, goType.Name())
		}
	}

	// Go -> Schema direction.
	goNames := make([]string, 0, len(goFields))
	for k := range goFields {
		goNames = append(goNames, k)
	}
	sort.Strings(goNames)
	for _, k := range goNames {
		if goOnlyKeys[k] {
			continue
		}
		propRaw, exists := propsRaw[k]
		if !exists {
			t.Errorf("%s: Go struct %s field %q is missing from JSON Schema", label, goType.Name(), k)
			continue
		}
		propObj, ok := propRaw.(map[string]any)
		if !ok {
			t.Errorf("%s.%s: schema property is not an object", label, k)
			continue
		}
		assertSchemaStructParity(t, label+"."+k, rootDoc, propObj, goFields[k].Type, nil, nil)
	}

	// Schema -> Go direction.
	schemaNames := make([]string, 0, len(propsRaw))
	for k := range propsRaw {
		schemaNames = append(schemaNames, k)
	}
	sort.Strings(schemaNames)
	for _, k := range schemaNames {
		if schemaOnlyKeys[k] {
			continue
		}
		if _, exists := goFields[k]; !exists {
			t.Errorf("%s: JSON Schema property %q is missing from Go struct %s", label, k, goType.Name())
		}
	}
}

func TestSchemasMatchGoStructs1To1(t *testing.T) {
	root := repoRoot(t)
	loadSchema := func(rel string) map[string]any {
		t.Helper()
		raw, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(rel)))
		if err != nil {
			t.Fatalf("read %s: %v", rel, err)
		}
		var doc map[string]any
		if err := json.Unmarshal(raw, &doc); err != nil {
			t.Fatalf("unmarshal %s: %v", rel, err)
		}
		return doc
	}

	palDoc := loadSchema("schemas/palette.schema.json")
	assertSchemaStructParity(
		t,
		"palette.schema.json",
		palDoc,
		palDoc,
		reflect.TypeOf(PaletteSpec{}),
		map[string]bool{"$schema": true},
		nil,
	)

	themeDoc := loadSchema("schemas/theme.schema.json")
	assertSchemaStructParity(
		t,
		"theme.schema.json",
		themeDoc,
		themeDoc,
		reflect.TypeOf(ManifestSpec{}),
		map[string]bool{"$schema": true},
		nil,
	)

	// Verify built-in theme.json and palette.json files contain zero unknown keys.
	src := EmbeddedSource()
	for _, mf := range src.ThemeManifests() {
		rawTheme := src.read("themes/" + mf.ID + "/theme.json")
		decT := json.NewDecoder(bytes.NewBufferString(rawTheme))
		decT.DisallowUnknownFields()
		var checkMF ThemeManifest
		if err := decT.Decode(&checkMF); err != nil {
			t.Errorf("builtin %s/theme.json contains unknown or invalid field: %v", mf.ID, err)
		}

		rawPal := src.read("themes/" + mf.ID + "/palette.json")
		decP := json.NewDecoder(bytes.NewBufferString(rawPal))
		decP.DisallowUnknownFields()
		var checkPal PaletteSpec
		if err := decP.Decode(&checkPal); err != nil {
			t.Errorf("builtin %s/palette.json contains unknown or invalid field: %v", mf.ID, err)
		}
	}
}

func stripCSSCommentsAndDataURIs(src string) string {
	noComments := regexp.MustCompile(`(?s)/\*.*?\*/`).ReplaceAllString(src, "")
	return regexp.MustCompile(`url\((?:"data:[^"]*"|'data:[^']*'|data:[^)]*)\)`).ReplaceAllString(noComments, `url("data:stripped")`)
}

// TestStaticBorderlessCSSGuard enforces universal borderless tonal hierarchy across
// shared Host, Dock, and Studio stylesheets as well as compiled built-in theme outputs.
func TestStaticBorderlessCSSGuard(t *testing.T) {
	root := repoRoot(t)
	banned := []struct {
		label string
		re    *regexp.Regexp
	}{
		{"border-left stroke", regexp.MustCompile(`(?i)\bborder-left(?:-width|-style|-color)?\s*:`)},
		{"1px/ring box-shadow stroke", regexp.MustCompile(`(?i)\b0\s+0\s+0\s+[0-9.]+px\b`)},
		{"solid focus outline stroke", regexp.MustCompile(`(?i)\boutline\s*:\s*[0-9.]+px\s+solid\b`)},
		{"inset 0 0 0 ring stroke", regexp.MustCompile(`(?i)\binset\s+0\s+0\s+0\b`)},
	}

	checkCSS := func(label, raw string) {
		cleaned := stripCSSCommentsAndDataURIs(raw)
		for _, rule := range banned {
			if m := rule.re.FindString(cleaned); m != "" {
				t.Errorf("%s violates borderless tonal guard (%s): matched %q", label, rule.label, m)
			}
		}
	}

	for _, dir := range []string{"core/styles", "core/pane", "core/studio"} {
		absDir := filepath.Join(root, filepath.FromSlash(dir))
		entries, err := os.ReadDir(absDir)
		if err != nil {
			t.Fatalf("readdir %s: %v", dir, err)
		}
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(e.Name(), ".css") {
				continue
			}
			raw, err := os.ReadFile(filepath.Join(absDir, e.Name()))
			if err != nil {
				t.Fatalf("read %s/%s: %v", dir, e.Name(), err)
			}
			checkCSS(dir+"/"+e.Name(), string(raw))
		}
	}

	src := EmbeddedSource()
	for _, pack := range src.DiscoverThemes() {
		id := pack.Manifest.ID
		checkCSS("compiled "+id+"/HostCSS", pack.HostCSS())
		checkCSS("compiled "+id+"/PaneCSS", pack.PaneCSS())
		checkCSS("compiled "+id+"/StudioCSS", pack.StudioCSS())
	}
}

func TestNativeTokenAndTailwindV4Emission(t *testing.T) {
	src := EmbeddedSource()
	packs := src.DiscoverThemes()
	if len(packs) == 0 {
		t.Fatal("expected embedded themes")
	}

	newlyWiredHostVars := []string{
		"--accent",
		"--accent-foreground",
		"--destructive",
		"--destructive-foreground",
		"--ring",
		"--input",
		"--card-foreground",
		"--sidebar-foreground",
		"--sidebar-primary",
		"--sidebar-primary-foreground",
		"--sidebar-accent",
		"--sidebar-accent-foreground",
		"--shell-canvas",
	}
	coreTailwindMirrors := []string{
		"--background",
		"--content",
		"--foreground",
		"--secondary-foreground",
		"--muted-foreground",
		"--placeholder",
		"--shell",
		"--sidebar",
		"--sidebar-secondary",
		"--sidebar-muted",
		"--sidebar-border",
		"--border",
		"--card",
		"--card-border",
		"--popover",
		"--popover-foreground",
		"--primary",
		"--primary-foreground",
		"--secondary",
		"--muted",
		"--error",
		"--warning",
		"--link",
		"--success",
	}
	allMirroredHostVars := append(append([]string{}, newlyWiredHostVars...), coreTailwindMirrors...)

	newOpenSlotVars := []string{
		"--ag-dialog-bg:",
		"--ag-dialog-sidebar-bg:",
		"--ag-dialog-card-bg:",
		"--ag-ctrl-bg:",
		"--ag-ctrl-hover-bg:",
		"--ag-seg-track-bg:",
		"--ag-seg-active-bg:",
		"--ag-seg-active-fg:",
		"--ag-seg-active-shadow:",
		"--ag-choice-bg:",
		"--ag-choice-hover-bg:",
		"--ag-choice-selected-bg:",
		"--ag-choice-selected-fg:",
		"--ag-choice-selected-shadow:",
		"--ag-switch-track-bg:",
		"--ag-switch-thumb-bg:",
		"--ag-switch-checked-bg:",
		"--ag-slider-track-bg:",
		"--ag-slider-fill-bg:",
		"--ag-focus-bg:",
		"--ag-menu-selected-bg:",
		"--ag-tooltip-bg:",
		"--ag-tooltip-shadow:",
		"--ag-codeblock-header-bg:",
		"--ag-sidebar-raised-bg:",
		"--ag-sidebar-raised-hover-bg:",
		"--ag-md-th-weight:",
		"--ag-md-cell-padding:",
		"--ag-md-th-transform:",
		"--ag-md-th-tracking:",
		"--ag-md-link-style:",
		"--ag-md-quote-font:",
		"--ag-md-quote-style:",
		"--ag-studio-sw-thumb-bg:",
		"--ag-studio-topbar-bg:",
		"--ag-studio-toast-bg:",
		"--ag-studio-toast-err-bg:",
		"--ag-studio-ink-2:",
		"--ag-studio-elevated-hover:",
		"--ag-c-ctx-sys:",
		"--ag-dk-csub-bg:",
		"--ag-dk-bar-radius:",
		"--ag-dk-pill-radius:",
	}

	for _, pack := range packs {
		if pack.Palette == nil {
			t.Fatalf("theme %s missing compiled palette", pack.Manifest.ID)
		}
		id := pack.Manifest.ID
		css := pack.HostTokenCSS()

		// Verify dark/light selector parity for html.dark, html[data-theme="dark"], body.dark-theme.
		for _, wantSel := range []string{
			`html[data-ag-theme="` + id + `"]:not([data-ag-theme-mode="light"]):is(.dark, .theme-dark, .dark-theme, [data-theme="dark"])`,
			`html[data-ag-theme="` + id + `"]:not([data-ag-theme-mode="light"]) :is(body.dark, body.theme-dark, body.dark-theme)`,
			`html[data-ag-theme="` + id + `"]:not([data-ag-theme-mode="dark"], [data-theme="dark"], .dark, .theme-dark, .dark-theme)`,
		} {
			if !strings.Contains(css, wantSel) {
				t.Errorf("theme %s adapter missing selector parity %q", id, wantSel)
			}
		}

		// Native declarations and aliases must win in both modes at body scope.
		for target, tokens := range map[string]string{"host": css, "swarm": pack.SwarmCSS()} {
			for _, mode := range []string{"light", "dark"} {
				body := `html[data-ag-theme="` + id + `"][data-ag-theme-mode="` + mode + `"] body`
				_, rest, ok := strings.Cut(tokens, body+",")
				_, block, opened := strings.Cut(rest, "{")
				block, _, closed := strings.Cut(block, "}")
				if !ok || !opened || !closed {
					t.Fatalf("%s %s missing %s body scope", id, target, mode)
				}
				for _, name := range allMirroredHostVars {
					_, value, found := strings.Cut(block, "  "+name+": ")
					value, _, _ = strings.Cut(value, ";")
					alias := "--color-" + strings.TrimPrefix(name, "--") + ": var(" + name + ") !important;"
					if !found || !strings.HasSuffix(value, " !important") || !strings.Contains(block, alias) {
						t.Errorf("%s %s %s missing important native color or alias for %s", id, target, mode, name)
					}
				}
			}
		}
		if !strings.Contains(css, "--ring: transparent !important;") {
			t.Errorf("theme %s HostTokenCSS must set --ring: transparent !important;", id)
		}

		// Verify all newly wired Dialog / Control / Tooltip / Markdown / Studio / Dock vars.
		for _, wantVar := range newOpenSlotVars {
			target := css
			if strings.HasPrefix(wantVar, "--ag-studio-") {
				target = pack.StudioCSS()
			}
			if strings.HasPrefix(wantVar, "--ag-dk-") {
				target = pack.PaneCSS()
			}
			if !strings.Contains(target, wantVar) {
				t.Errorf("theme %s adapter missing open-slot var %q", id, wantVar)
			}
		}
	}
}

func TestSeasonsVariantsCompileAndConfig(t *testing.T) {
	src := EmbeddedSource()
	pack, ok := src.FindExactThemePack("seasons")
	if !ok {
		t.Fatal("missing builtin seasons theme")
	}
	if len(pack.Manifest.Variants) != 5 {
		t.Fatalf("expected 5 variants in seasons manifest, got %d", len(pack.Manifest.Variants))
	}
	preview := CompileStudioPreviewTokensFromPacks([]ThemePack{pack})
	for _, key := range []string{"all", "spring", "summer", "autumn", "winter"} {
		sel := `html[data-ag-theme="seasons"][data-ag-theme-variant="` + key + `"]`
		if !strings.Contains(pack.HostTokenCSS(), sel) {
			t.Errorf("HostTokenCSS missing variant selector %s", sel)
		}
		if !strings.Contains(pack.StudioCSS(), sel) {
			t.Errorf("StudioCSS missing variant selector %s", sel)
		}
		if !strings.Contains(pack.PaneCSS(), sel) {
			t.Errorf("PaneCSS missing variant selector %s", sel)
		}
		if !strings.Contains(pack.SwarmCSS(), sel) {
			t.Errorf("SwarmCSS missing variant selector %s", sel)
		}
		pvSel := `.ag-st-stage[data-scene-theme="seasons"][data-scene-mode="` + key + `"]`
		if !strings.Contains(preview, pvSel) {
			t.Errorf("preview tokens missing %s", pvSel)
		}
	}
	ts := ParseThemeSettingsMap(map[string]any{
		"seasons": map[string]any{"variant": "autumn"},
	})
	if ts["seasons"].Variant != "autumn" {
		t.Fatalf("expected variant autumn, got %q", ts["seasons"].Variant)
	}
	invalid := ParseThemeSettingsMap(map[string]any{
		"seasons": map[string]any{"variant": "bad variant!"},
	})
	if _, exists := invalid["seasons"]; exists {
		t.Fatal("expected invalid variant key to be rejected")
	}
}
