package bundle

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestResolvedThemeInheritanceAndOverrides(t *testing.T) {
	p := minimalDropInPalette()
	p.Light.State = StateTokens{Hover: "#E1EBE4", Selected: "#CDDCD2", DisabledFg: "#54685F"}
	p.Light.Surfaces.SidebarHover = "#D8E7E1"
	r, err := ResolveTheme("mint", p)
	if err != nil {
		t.Fatal(err)
	}
	m := r.Palette.Light
	if m.Controls.SendFg != m.Brand.PrimaryForeground || m.Surfaces.MenuHover != p.Light.State.Hover ||
		m.Surfaces.SidebarHover != p.Light.Surfaces.SidebarHover || m.Dock.RowActiveBg != p.Light.State.Selected ||
		m.Studio.Hover != p.Light.State.Hover || m.Controls.SendDisabledFg != p.Light.State.DisabledFg {
		t.Fatal("component overrides must stay local and the remaining surfaces must inherit state")
	}
	p.Light.Controls.SendFg = "#FEFFFD"
	p.Light.Controls.SendBg = "#123456"
	p.Light.Extensions = map[string]string{"--theme-ornament": "#ABCDEF"}
	r, err = ResolveTheme("mint", p)
	if err != nil {
		t.Fatal(err)
	}
	host := r.HostTokenCSS()
	preview := CompileStudioPreviewTokensFromPacks([]ThemePack{{Manifest: ThemeManifest{ManifestSpec: ManifestSpec{ID: r.ID}}, Palette: &r.Palette}})
	for _, kv := range []struct{ css, needle string }{
		{host, "--ag-send-btn-fg: #FEFFFD"}, {host, "--ag-send-btn-bg: #123456"},
		{host, "--primary-foreground: #FFFFFF"}, {host, "--theme-ornament: #ABCDEF"},
		{preview, "--sk-send-fg: #FEFFFD"}, {preview, "--sk-send-bg: #123456"},
	} {
		if !strings.Contains(kv.css, kv.needle) {
			t.Errorf("missing %s", kv.needle)
		}
	}
}

func TestRejectThemeConflicts(t *testing.T) {
	if err := ValidateThemeCSS("mint", "base.css", "button { --ag-send-btn-fg: pink; }"); err == nil {
		t.Fatal("reserved variable overridden in craft CSS")
	}
	for _, tc := range []struct {
		name, field string
		change      func(*ModePalette)
	}{
		{"reserved", "--ag-send-btn-fg", func(m *ModePalette) { m.Extensions = map[string]string{"--ag-send-btn-fg": "#ABCDEF"} }},
		{"explicit", "telemetry.cache vs dock.cardBg", func(m *ModePalette) { m.Dock.CardBg = "#F7F9F7"; m.Telemetry.Cache = m.Dock.CardBg }},
		{"inherited", "telemetry.cache vs dock.cardBg", func(m *ModePalette) { m.Brand.Success = m.Surfaces.Background }},
		{"backdrop range", "art.backdrop.chatCore", func(m *ModePalette) { m.Backdrop.ChatCore = 40 }},
		{"backdrop style", "art.backdrop.style", func(m *ModePalette) { m.Backdrop.Style = "neon" }},
		{"state", "state.hover", func(m *ModePalette) { m.State.Hover = m.Surfaces.SidebarSecondary }},
		{"syntax", "state.disabledFg", func(m *ModePalette) { m.State.DisabledFg = "red; color:white" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := minimalDropInPalette()
			tc.change(&p.Light)
			if _, err := ResolveTheme("mint", p); err == nil || !strings.Contains(err.Error(), tc.field) {
				t.Fatalf("want %s, got %v", tc.field, err)
			}
		})
	}
	if _, err := ParsePalette(`{"version":2,"light":{"extra":{"--ag-send-btn-fg":"red"}}}`); err == nil {
		t.Fatal("legacy override accepted")
	}
	if _, err := ParsePalette(`{"version":1}`); !errors.Is(err, errUnsupportedPalette) {
		t.Fatal(err)
	}
}

func TestSessionRejectsPartialThemeAndRevokesScripts(t *testing.T) {
	root := t.TempDir()
	files := sampleValidThemeFiles("classic", "custom")
	dir := writeThemeFolder(t, root, "classic", files)
	src := EmbeddedSource().WithUserThemes(root, false)
	first, ok := src.FindExactThemePack("classic")
	if !ok || first.Manifest.Source != "user" || first.HookJS == "" {
		t.Fatal("missing override")
	}
	update := func(file, body string) {
		t.Helper()
		writeThemeFolder(t, root, "classic", map[string]string{file: body})
	}
	update("hook.js", "return (")
	builtinCount := len(EmbeddedSource().DiscoverThemes())
	packs, issues := src.DiscoverThemesWithErrors()
	if len(issues) != 1 || !strings.Contains(issues[0].Error, "hook.js") || len(packs) != builtinCount {
		t.Fatalf("isolation: %v", issues)
	}
	retained, _ := src.FindExactThemePack("classic")
	if retained.Manifest.Revision != first.Manifest.Revision {
		t.Fatal("lost valid theme after invalid script")
	}
	update("palette.json", "{}")
	disabled, _ := src.WithUserThemes(root, true).FindExactThemePack("classic")
	if disabled.HookJS != "" || disabled.Manifest.HookRevision != "" || disabled.Manifest.Revision == first.Manifest.Revision {
		t.Fatal("revoked code survived rollback")
	}
	update("hook.js", files["hook.js"])
	update("palette.json", files["palette.json"])
	fixed, _ := src.FindExactThemePack("classic")
	if fixed.Manifest.Revision != first.Manifest.Revision || fixed.HookJS == "" {
		t.Fatal("repair did not restore exact candidate")
	}
	update("palette.json", `{"version":1}`)
	fallback, _ := src.FindExactThemePack("classic")
	if fallback.Manifest.Source != "builtin" || fallback.HookJS == first.HookJS {
		t.Fatal("old format retained user script")
	}
	update("palette.json", files["palette.json"])
	_, _ = src.FindExactThemePack("classic")
	if err := os.Rename(dir, filepath.Join(root, ".inactive")); err != nil {
		t.Fatal(err)
	}
	fallback, _ = src.FindExactThemePack("classic")
	if fallback.Manifest.Source != "builtin" {
		t.Fatal("deleted override still present")
	}
}

func TestDockEditPublishesAtomicPatch(t *testing.T) {
	root := t.TempDir()
	themes := filepath.Join(root, "user", "themes")
	writeThemeFolder(t, themes, "mint", sampleValidThemeFiles("mint", "mint"))
	c := NewController(Options{RootDir: root, Source: EmbeddedSource()})
	c.RebuildIfNeeded()
	before, ok := c.ThemeChunkJS("mint")
	if !ok {
		t.Fatal("missing initial chunk")
	}
	version := c.PatchVersion()
	initial, _, _ := c.PublishedTheme("mint")
	oldHost := c.HostInjection(false)
	dockBefore := oldHost.DockUpdateJS
	originalSwarm := c.SwarmScript()
	_, swarmVersion := c.ConfigAndVersion(true)
	writeThemeFolder(t, themes, "mint", map[string]string{"telemetry.css": ".new-dock { opacity:.9 }"})
	if got, _ := c.ThemeChunkJS("mint"); got != before {
		t.Fatal("lazy chunk read uncommitted disk state")
	}
	changes := c.RebuildDiff()
	for _, full := range []bool{true, false} {
		host := c.HostInjection(full)
		if host.DockUpdateJS == dockBefore || host.DockUpdateJS != c.DockUpdateJS() || host.Version != oldHost.Version ||
			!strings.Contains(oldHost.Script, initial.DockRevision) || strings.Contains(host.Script, initial.DockRevision) {
			t.Fatalf("Dock update and injected script disagree (full=%t)", full)
		}
	}
	after, _ := c.ThemeChunkJS("mint")
	swarm, _ := c.ThemeTokenChunkJS("mint")
	pack, _, _ := c.PublishedTheme("mint")
	if changes != (RuntimeChanges{Dock: true}) || version != c.PatchVersion() || before != after || !strings.Contains(swarm, pack.SwarmRevision) ||
		c.SwarmScript() != originalSwarm || c.DockUpdateJS() == dockBefore || !strings.Contains(c.ActiveHostScript(), pack.DockRevision) ||
		pack.DockRevision == initial.DockRevision || pack.StudioRevision != initial.StudioRevision ||
		!strings.Contains(pack.PaneCSS(), ".new-dock") || strings.Contains(after, ".new-dock") {
		t.Fatal("Dock-only edit did not publish a consistent scoped revision")
	}
	writeThemeFolder(t, themes, "mint", map[string]string{"base.css": ".host-only { opacity:.7 }"})
	if got := c.RebuildDiff(); got != (RuntimeChanges{Host: true}) {
		t.Fatalf("unexpected host-only diff: %+v", got)
	}
	_, currentSwarm := c.ConfigAndVersion(true)
	if version == c.PatchVersion() || swarmVersion != currentSwarm || originalSwarm != c.SwarmScript() {
		t.Fatal("host-only change leaked to Swarm")
	}
}

func TestSceneEditPublishesOnlyValidatedHostAndStudioCode(t *testing.T) {
	root := t.TempDir()
	themes := filepath.Join(root, "user", "themes")
	writeThemeFolder(t, themes, "mint", sampleValidThemeFiles("mint", "mint"))
	if err := os.WriteFile(filepath.Join(root, "user", "config.json"), []byte(`{"theme":"mint","modules":{"theme":true,"customJs":true}}`), 0600); err != nil {
		t.Fatal(err)
	}
	c := NewController(Options{RootDir: root, Source: EmbeddedSource()})
	initial, _, ok := c.PublishedTheme("")
	if !ok || initial.Manifest.ID != "mint" || initial.HookJS == "" {
		t.Fatal("expected active user scene")
	}
	original := c.ActiveHostScript()
	writeThemeFolder(t, themes, "mint", map[string]string{"hook.js": "return ("})
	if got := c.RebuildDiff(); got != (RuntimeChanges{}) || c.ActiveHostScript() != original {
		t.Fatalf("broken edit disturbed published runtime: %+v", got)
	}
	const marker = "mint-scene-repaired"
	writeThemeFolder(t, themes, "mint", map[string]string{"hook.js": initial.HookJS + "\n// " + marker + "\n"})
	if got := c.RebuildDiff(); got != (RuntimeChanges{Host: true}) {
		t.Fatalf("scene repair affected other runtimes: %+v", got)
	}
	fixed, _, _ := c.PublishedTheme("")
	chunk, _ := c.ThemeChunkJS("mint")
	if fixed.StudioRevision == initial.StudioRevision || fixed.Manifest.HookRevision == initial.Manifest.HookRevision ||
		!strings.Contains(c.ActiveHostScript(), marker) || !strings.Contains(chunk, marker) || strings.Contains(c.SwarmScript(), marker) {
		t.Fatal("scene revision and published assets disagree")
	}
}

func TestAuthoringExample(t *testing.T) {
	doc, err := os.ReadFile("../../references/theme-authoring.md")
	if err != nil {
		t.Fatal(err)
	}
	blocks := strings.Split(string(doc), strings.Repeat("`", 3)+"json")
	if len(blocks) < 3 {
		t.Fatal("missing manifest or palette example")
	}
	files := map[string]string{}
	for i, name := range []string{"theme.json", "palette.json"} {
		body, _, _ := strings.Cut(blocks[i+1], strings.Repeat("`", 3))
		files[name] = body
	}
	_, err = compilePack("mint", "user", false, func(name string) (string, error) { return files[name], nil })
	if err != nil {
		t.Fatal(err)
	}
}

func TestPublishedThemeWithConcurrentColdReaders(t *testing.T) {
	c := NewController(Options{RootDir: t.TempDir(), Source: EmbeddedSource()})
	done := make(chan bool, 8)
	for i := 0; i < cap(done); i++ {
		go func() {
			p, _, ok := c.PublishedTheme("")
			done <- ok && p.PaneCSS() != "" && p.DockRevision != ""
		}()
	}
	for i := 0; i < cap(done); i++ {
		if !<-done {
			t.Error("cold Dock received empty CSS")
		}
	}
}

func TestThemeCursorTracksDiagnostics(t *testing.T) {
	dir := t.TempDir()
	src := EmbeddedSource().WithUserThemes(dir, false)
	cursor := func() string { return src.ThemeCursor(nil) }
	initial := cursor()
	bad := writeThemeFolder(t, dir, "not valid", nil)
	_, errs := src.DiscoverThemesWithErrors()
	if cursor() == initial || len(errs) != 1 {
		t.Fatal("invalid name invisible to polling")
	}
	if err := os.Rename(bad, filepath.Join(dir, ".hidden")); err != nil {
		t.Fatal(err)
	}
	if cursor() != initial {
		t.Fatal("hidden folders must not keep errors alive")
	}
	t.Run("directory symlink", func(t *testing.T) {
		target := t.TempDir()
		if err := os.Symlink(target, filepath.Join(dir, "mint")); err != nil {
			t.Skip(err)
		}
		_, errs := src.DiscoverThemesWithErrors()
		if cursor() == initial || len(errs) != 1 || !strings.Contains(errs[0].Error, "symlink") {
			t.Fatal("directory symlink invisible to diagnostics")
		}
		linked := cursor()
		writeThemeFolder(t, filepath.Dir(target), filepath.Base(target), map[string]string{"hook.js": "invalid"})
		if cursor() != linked {
			t.Fatal("cursor followed symlink target")
		}
	})
}

func TestFrameTokenDependencies(t *testing.T) {
	src := EmbeddedSource()
	styles := func(files []string) string {
		var parts []string
		for _, name := range files {
			parts = append(parts, src.read(name))
		}
		return joinCSS(parts...)
	}
	// var() references with a fallback may intentionally be undefined.
	required := regexp.MustCompile(`var\((--[\w-]+)\)`)
	decl := regexp.MustCompile(`(--[\w-]+)\s*:`)
	for _, pack := range src.DiscoverThemes() {
		for target, css := range map[string]string{
			"studio": pack.StudioCSS() + styles(studioStyles),
			"dock":   pack.PaneCSS() + styles(paneStyles),
			"swarm":  pack.SwarmCSS() + src.read("styles/00-base.css") + swarmLiteBaseCSS,
		} {
			defined := map[string]bool{}
			for _, m := range decl.FindAllStringSubmatch(css, -1) {
				defined[m[1]] = true
			}
			for _, m := range required.FindAllStringSubmatch(css, -1) {
				if !defined[m[1]] {
					t.Errorf("%s %s requires %s", pack.Manifest.ID, target, m[1])
				}
			}
		}
	}
}

func TestScopedThemeOutputs(t *testing.T) {
	for _, p := range EmbeddedSource().DiscoverThemes() {
		for target, css := range map[string]string{"studio": p.StudioCSS(), "dock": p.PaneCSS(), "swarm": p.SwarmCSS()} {
			if !strings.Contains(css, "--foreground:") {
				t.Errorf("%s missing common colors", target)
			}
			for _, forbidden := range []string{"data-newux-theme", "--ag-md-", "--ag-send-btn-", "--vscode-sideBar-"} {
				if strings.Contains(css, forbidden) {
					t.Errorf("%s leaked %s", target, forbidden)
				}
			}
			if (target == "studio") != strings.Contains(css, "--ag-studio-bg:") || (target == "dock") != strings.Contains(css, "--ag-dk-card-bg:") {
				t.Errorf("incorrect scope %s", target)
			}
		}
		if strings.Contains(p.HostTokenCSS(), "--ag-dk-") || strings.Contains(p.HostCSS(), "--ag-studio-bg:") || !strings.Contains(p.HostCSS(), "--ag-c-cache:") {
			t.Fatal("host must retain tooltip colors only")
		}
	}
}

func TestResolvedBorderAndBackdropOverrides(t *testing.T) {
	p := minimalDropInPalette()
	p.Traits.BorderStyle = "borderless"
	p.Light.Borders = PaletteBorders{Menu: "red", Border: "pink", Focus: "black", Hairline: "blue"}
	p.Light.Surfaces.SidebarRaised = "#ddeeff"
	p.Light.Wallpaper = "linear-gradient(135deg, #DDEEF4 0%, #F8E8EE 100%)"
	p.Light.Backdrop.Chrome = 60
	p.Light.Backdrop.ChromeBlur = 14
	p.Light.Backdrop.ChatEdge = 42
	r, err := ResolveTheme("mint", p)
	if err != nil {
		t.Fatal(err)
	}
	b := r.Palette.Light.Borders
	if b.Menu != "transparent" || b.Border != "transparent" || b.HairlineStrong != "transparent" || b.Focus != "transparent" || b.Hairline != "transparent" {
		t.Fatalf("borderless leaked %+v", b)
	}
	if r.Palette.Light.Surfaces.SidebarRaised != "#ddeeff" || r.Palette.Light.Surfaces.SidebarSelected != r.Palette.Light.State.Selected {
		t.Fatal("unexpected sidebar precedence")
	}
	bd := r.Palette.Light.Backdrop
	if bd.Chrome != 60 || bd.ChromeEnd != 55 || bd.ChromeBlur != 14 || bd.ChatCore != 90 || bd.ChatEdge != 42 || bd.ChatFeather != 80 || bd.AmbientBlur != 6 || bd.EdgeReveal != 100 || !bd.HasChromeBlurOpt {
		t.Fatalf("unexpected resolved backdrop: %+v", bd)
	}
	tok := r.HostTokenCSS()
	if !strings.Contains(tok, "--ag-static-wallpaper:") {
		t.Fatalf("HostTokenCSS missing --ag-static-wallpaper:")
	}
}

func TestSendGradientChecksLiteralStops(t *testing.T) {
	for _, bg := range []string{
		"linear-gradient(90deg, #123456 0%, #FEFEFE 75%, #000000 100%)",
		"linear-gradient(to top, var(--theme-stop), rgba(0, 0, 0, 0.04) 80%)",
	} {
		p := minimalDropInPalette()
		p.Light.Controls.SendBg = bg
		_, err := ResolveTheme("mint", p)
		if err == nil || !strings.Contains(err.Error(), "controls.sendFg vs controls.sendBg") {
			t.Fatalf("unchecked stop in %q: %v", bg, err)
		}
	}
}

func TestControlLayerContrast(t *testing.T) {
	for _, bg := range []string{
		"radial-gradient(circle, #123456, #FFFFFF)",
		"conic-gradient(from 45deg, #000000, #FFFFFF 60deg)",
		"color-mix(in srgb, #FFFFFF 88%, #000000)",
		"color-mix(in srgb, 88% #FFFFFF, #000000)",
		"color-mix(in srgb, color-mix(in srgb, #FFFFFF 95%, #000000) 90%, #000000)",
		"linear-gradient(180deg, #123456 0%, #FFFFFF calc(100% - 2px))",
		"linear-gradient(180deg, #123456, rgba(255, 255, 255, 0.95) calc(50% + 1px)) no-repeat",
		"linear-gradient(rgba(0,0,0,.1), transparent) #FFFFFF",
		"linear-gradient(rgba(0,0,0,.1), transparent), linear-gradient(#222222, #FFFFFF)",
	} {
		p := minimalDropInPalette()
		p.Light.Controls.SendHoverBg = bg
		if _, err := ResolveTheme("mint", p); err == nil || !strings.Contains(err.Error(), "controls.sendHoverBg") {
			t.Errorf("unchecked hover %s: %v", bg, err)
		}
	}
	p := minimalDropInPalette()
	p.Light.Controls.SendBg = "linear-gradient(rgba(255,255,255,.2),transparent), linear-gradient(#111111,#222222)"
	if _, err := ResolveTheme("mint", p); err != nil {
		t.Fatalf("overlay composited against page: %v", err)
	}
	p.Light.Dock.PillActiveBg = "#111111"
	if _, err := ResolveTheme("mint", p); err == nil || !strings.Contains(err.Error(), "dock.pillActiveFg") {
		t.Fatalf("missing default pill contrast: %v", err)
	}
	p.Light.Dock.PillActiveFg = "#FFFFFF"
	if _, err := ResolveTheme("mint", p); err != nil {
		t.Fatal(err)
	}
}

func TestUserThemeDirectoryUnavailableThenRestored(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "themes")
	backup := filepath.Join(root, "saved")
	src := EmbeddedSource().WithUserThemes(dir, false)
	writeThemeFolder(t, dir, "mint", sampleValidThemeFiles("mint", "Mint"))
	first, ok := src.FindExactThemePack("mint")
	if !ok || first.HookJS == "" {
		t.Fatal("missing valid theme")
	}
	if err := os.Rename(dir, backup); err != nil {
		t.Fatal(err)
	}
	// Replace the root with a regular file to make directory reads fail on
	// every platform without relying on permission bits or the current UID.
	if err := os.WriteFile(dir, []byte("busy"), 0600); err != nil {
		t.Fatal(err)
	}
	_, issues := src.DiscoverThemesWithErrors()
	if p, ok := src.FindExactThemePack("mint"); !ok || p.Manifest.Revision != first.Manifest.Revision || len(issues) == 0 {
		t.Fatal("lost history on directory error")
	}
	if p, ok := src.WithUserThemes(dir, true).FindExactThemePack("mint"); !ok || p.HookJS != "" {
		t.Fatal("rollback ignored permission revocation")
	}
	if err := os.Rename(dir, filepath.Join(root, "blocked")); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(backup, dir); err != nil {
		t.Fatal(err)
	}
	if p, ok := src.FindExactThemePack("mint"); !ok || p.Manifest.Revision != first.Manifest.Revision {
		t.Fatal("directory recovery failed")
	}
	if err := os.Rename(dir, backup); err != nil {
		t.Fatal(err)
	}
	if _, ok := src.FindExactThemePack("mint"); ok {
		t.Fatal("confirmed removal retained old theme")
	}
}

func TestHookFactoryUsesStrictModeEverywhere(t *testing.T) {
	root := t.TempDir()
	writeThemeFolder(t, filepath.Join(root, "user", "themes"), "mint", sampleValidThemeFiles("mint", "Mint"))
	c := NewController(Options{RootDir: root, Source: EmbeddedSource()})
	p, _, ok := c.PublishedTheme("mint")
	if !ok || p.HookJS == "" {
		t.Fatal("missing scene")
	}
	_, full, _ := c.State()
	chunk, _ := c.ThemeChunkJS("mint")
	for _, script := range []string{full, chunk, compileThemeHooks([]ThemePack{p})} {
		if !strings.Contains(script, "function(ctx) {\n\"use strict\";\n"+p.HookJS) {
			t.Fatal("inconsistent strict hook context")
		}
	}
}

func TestThemeSettingsChangeUsesLivePatchOnly(t *testing.T) {
	root := t.TempDir()
	userDir := filepath.Join(root, "user")
	if err := os.MkdirAll(userDir, 0o755); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(userDir, "config.json")
	if err := os.WriteFile(cfgPath, []byte(`{"enabled":true,"theme":"eclipse"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	c := NewController(Options{RootDir: root, Source: EmbeddedSource()})
	c.RebuildIfNeeded()
	verBefore := c.PatchVersion()

	if err := os.WriteFile(cfgPath, []byte(`{"enabled":true,"theme":"eclipse","themeSettings":{"eclipse":{"dynamic":false,"interactive":true,"style":"immersive","chatEdge":36}}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	changes := c.RebuildDiff()
	if changes != (RuntimeChanges{Preferences: true}) || c.PatchVersion() != verBefore {
		t.Fatalf("themeSettings edit should only trigger live preference patch without bundle re-injection: changes=%+v verChanged=%v", changes, c.PatchVersion() != verBefore)
	}
	ov := c.Config().ThemeSettings["eclipse"]
	if ov.Dynamic == nil || *ov.Dynamic != false || ov.Interactive == nil || *ov.Interactive != true {
		t.Fatalf("expected per-theme dynamic=false and interactive=true overrides, got %+v", ov)
	}
}
