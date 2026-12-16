package pane

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
)

func TestAPIReadsDropInUserThemesAndErrors(t *testing.T) {
	tmp := t.TempDir()
	userThemes := filepath.Join(tmp, "user", "themes")
	validDir := filepath.Join(userThemes, "jade")
	brokenDir := filepath.Join(userThemes, "broken")
	if err := os.MkdirAll(validDir, 0o755); err != nil {
		t.Fatalf("mkdir valid: %v", err)
	}
	if err := os.MkdirAll(brokenDir, 0o755); err != nil {
		t.Fatalf("mkdir broken: %v", err)
	}

	if err := os.WriteFile(filepath.Join(validDir, "theme.json"), []byte(`{
  "id": "jade",
  "name": "翠玉",
  "subtitle": "Jade",
  "order": 80
}`), 0o644); err != nil {
		t.Fatalf("write theme.json: %v", err)
	}
	if err := os.WriteFile(filepath.Join(validDir, "palette.json"), []byte(`{
  "version": 2,
  "light": {
    "base": {
      "surfaces": {
        "shell": "#E7F0EC",
        "background": "#F5FAF8",
        "card": "#EDF5F2",
        "popover": "#F9FCFB",
        "secondary": "#E2ECE8",
        "muted": "#EAF2EF",
        "sidebarSecondary": "#DCE9E4",
        "sidebarMuted": "#E2EEE9"
      },
      "ink": {
        "foreground": "#162A24",
        "secondary": "#334E47",
        "muted": "#4A655D",
        "placeholder": "#607B73"
      },
      "brand": {
        "primary": "#1E6B55",
        "primaryForeground": "#FFFFFF",
        "accent": "#1E6B55",
        "accentForeground": "#FFFFFF"
      }
    }
  },
  "dark": {
    "base": {
      "surfaces": {
        "shell": "#0E1715",
        "background": "#14211E",
        "card": "#1A2B27",
        "popover": "#1F332E",
        "secondary": "#213631",
        "muted": "#182824",
        "sidebarSecondary": "#1E322D",
        "sidebarMuted": "#162622"
      },
      "ink": {
        "foreground": "#E5F2EE",
        "secondary": "#B9D1CA",
        "muted": "#93B0A8",
        "placeholder": "#76938B"
      },
      "brand": {
        "primary": "#6BC9AF",
        "primaryForeground": "#0C1815",
        "accent": "#6BC9AF",
        "accentForeground": "#0C1815",
        "error": "#FF9BA5"
      }
    }
  }
}`), 0o644); err != nil {
		t.Fatalf("write palette.json: %v", err)
	}
	if err := os.WriteFile(filepath.Join(brokenDir, "theme.json"), []byte(`{"id":"broken","name":"Broken"}`), 0o644); err != nil {
		t.Fatalf("write broken theme.json: %v", err)
	}

	api := &API{RootDir: tmp, Source: bundle.EmbeddedSource()}

	settings := api.ReadSettings()
	if settings.UserThemesDir != userThemes {
		t.Errorf("expected UserThemesDir=%q, got %q", userThemes, settings.UserThemesDir)
	}
	foundJade := false
	for _, mf := range settings.Themes {
		if mf.ID == "jade" && mf.Source == "user" {
			foundJade = true
		}
	}
	if !foundJade {
		t.Errorf("expected jade in SettingsView.Themes")
	}
	if len(settings.ThemeErrors) != 1 || settings.ThemeErrors[0].ID != "broken" {
		t.Errorf("expected 1 ThemeError for broken, got %+v", settings.ThemeErrors)
	}

	themesView := api.ReadThemes()
	if len(themesView.ThemeErrors) != 1 || themesView.ThemeErrors[0].ID != "broken" {
		t.Errorf("expected ThemesView.ThemeErrors to report broken, got %+v", themesView.ThemeErrors)
	}

	if css := api.ReadThemeCSS("jade", "studio"); !strings.Contains(css, `html[data-ag-theme="jade"]`) {
		t.Errorf("ReadThemeCSS(jade, studio) missing compiled studio CSS")
	}
	if preview := api.ReadStudioPreviewCSS(); !strings.Contains(preview, `.ag-st-stage[data-scene-theme="jade"]`) {
		t.Errorf("ReadStudioPreviewCSS missing jade preview tokens")
	}
}

func writeSampleJadeTheme(t *testing.T, userThemesDir string) string {
	t.Helper()
	jadeDir := filepath.Join(userThemesDir, "jade")
	if err := os.MkdirAll(jadeDir, 0o755); err != nil {
		t.Fatalf("mkdir jade: %v", err)
	}
	files := map[string]string{
		"theme.json": `{
  "id": "jade",
  "name": "翠玉",
  "subtitle": "Jade",
  "order": 80
}`,
		"palette.json": `{
  "version": 2,
  "light": {
    "base": {
      "surfaces": {
        "shell": "#E7F0EC",
        "background": "#F5FAF8",
        "card": "#EDF5F2",
        "popover": "#F9FCFB",
        "secondary": "#E2ECE8",
        "muted": "#EAF2EF",
        "sidebarSecondary": "#DCE9E4",
        "sidebarMuted": "#E2EEE9"
      },
      "ink": {
        "foreground": "#162A24",
        "secondary": "#334E47",
        "muted": "#4A655D",
        "placeholder": "#607B73"
      },
      "brand": {
        "primary": "#1E6B55",
        "primaryForeground": "#FFFFFF",
        "accent": "#1E6B55",
        "accentForeground": "#FFFFFF"
      }
    }
  },
  "dark": {
    "base": {
      "surfaces": {
        "shell": "#0E1715",
        "background": "#14211E",
        "card": "#1A2B27",
        "popover": "#1F332E",
        "secondary": "#213631",
        "muted": "#182824",
        "sidebarSecondary": "#1E322D",
        "sidebarMuted": "#162622"
      },
      "ink": {
        "foreground": "#E5F2EE",
        "secondary": "#B9D1CA",
        "muted": "#93B0A8",
        "placeholder": "#76938B"
      },
      "brand": {
        "primary": "#6BC9AF",
        "primaryForeground": "#0C1815",
        "accent": "#6BC9AF",
        "accentForeground": "#0C1815",
        "error": "#FF9BA5"
      }
    }
  }
}`,
		"base.css": `html[data-ag-theme="jade"] .jade-v1 { opacity: 0.99; }`,
		"hook.js":  `return { createLiveScene: function () { return { dispose: function () {} }; } };`,
	}
	for name, content := range files {
		if err := os.WriteFile(filepath.Join(jadeDir, name), []byte(content), 0o644); err != nil {
			t.Fatalf("write jade/%s: %v", name, err)
		}
	}
	return jadeDir
}

func TestAPIMasterKillSwitchOnThemesCSS(t *testing.T) {
	tmp := t.TempDir()
	userDir := filepath.Join(tmp, "user")
	if err := os.MkdirAll(userDir, 0o755); err != nil {
		t.Fatalf("mkdir user: %v", err)
	}
	if err := os.WriteFile(filepath.Join(userDir, "config.json"), []byte(`{
  "enabled": true,
  "theme": "washi",
  "preset": "dark",
  "modules": { "theme": true }
}`), 0o600); err != nil {
		t.Fatalf("write config.json: %v", err)
	}

	const tok = "test-sidecar-token"
	src := bundle.EmbeddedSource()
	api := &API{RootDir: tmp, Source: src}
	handler := NewHandlerWithAPI(bundle.NewPanePage(src), tok, api)

	fetchCSS := func(target string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, target, nil)
		req.Header.Set("x-sidecar-token", tok)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s expected 200, got %d (%s)", target, rec.Code, rec.Body.String())
		}
		return rec
	}

	// 1. Enabled: serves active theme CSS + X-AgyPrism-Theme & X-AgyPrism-Preset headers.
	recOn := fetchCSS("/api/themes/css?scope=pane")
	if got := recOn.Header().Get("X-AgyPrism-Theme"); got != "washi" {
		t.Errorf("enabled: expected X-AgyPrism-Theme=washi, got %q", got)
	}
	if got := recOn.Header().Get("X-AgyPrism-Preset"); got != "dark" {
		t.Errorf("enabled: expected X-AgyPrism-Preset=dark, got %q", got)
	}
	if !strings.Contains(recOn.Body.String(), `html[data-ag-theme="washi"]`) {
		t.Errorf("enabled: expected washi CSS body")
	}

	// 2. Master kill-switch OFF (Config.Enabled == false): empty CSS & cleared headers for active dock query.
	off := false
	saved, err := api.SaveSettings(SettingsPatch{Enabled: &off})
	if err != nil {
		t.Fatalf("SaveSettings(enabled=false): %v", err)
	}
	if saved.Config.Enabled {
		t.Fatal("expected Config.Enabled == false after SaveSettings")
	}
	recOff := fetchCSS("/api/themes/css?scope=pane")
	if recOff.Body.Len() != 0 {
		t.Errorf("kill-switch OFF: expected empty CSS body, got %d bytes", recOff.Body.Len())
	}
	if got := recOff.Header().Get("X-AgyPrism-Theme"); got != "" {
		t.Errorf("kill-switch OFF: expected empty X-AgyPrism-Theme, got %q", got)
	}
	if got := recOff.Header().Get("X-AgyPrism-Preset"); got != "" {
		t.Errorf("kill-switch OFF: expected empty X-AgyPrism-Preset, got %q", got)
	}

	// Explicit ?theme= query (e.g. Studio preview) still resolves requested theme CSS.
	recExplicit := fetchCSS("/api/themes/css?theme=washi&scope=studio")
	if got := recExplicit.Header().Get("X-AgyPrism-Theme"); got != "washi" {
		t.Errorf("explicit theme fetch: expected X-AgyPrism-Theme=washi, got %q", got)
	}
	if !strings.Contains(recExplicit.Body.String(), `html[data-ag-theme="washi"]`) {
		t.Errorf("explicit theme fetch: expected washi studio CSS")
	}

	// 3. Re-enable master switch but turn modules.theme OFF: active dock CSS stays empty.
	on := true
	if _, err := api.SaveSettings(SettingsPatch{Enabled: &on, Modules: map[string]bool{"theme": false}}); err != nil {
		t.Fatalf("SaveSettings(modules.theme=false): %v", err)
	}
	recModOff := fetchCSS("/api/themes/css?scope=pane")
	if recModOff.Body.Len() != 0 {
		t.Errorf("modules.theme OFF: expected empty CSS body, got %d bytes", recModOff.Body.Len())
	}
	if got := recModOff.Header().Get("X-AgyPrism-Theme"); got != "" {
		t.Errorf("modules.theme OFF: expected empty X-AgyPrism-Theme, got %q", got)
	}
}

func TestAPIThemeHashesMatchStudioRevisions(t *testing.T) {
	tmp := t.TempDir()
	jadeDir := writeSampleJadeTheme(t, filepath.Join(tmp, "user", "themes"))
	api := &API{RootDir: tmp, Source: bundle.EmbeddedSource()}

	s1 := api.ReadSettings()
	snap1 := api.ReadStudioSnapshot()
	h1 := s1.ThemeHashes["jade"]
	classic1 := s1.ThemeHashes["classic"]
	if len(h1) != 32 {
		t.Fatalf("expected 32-char theme hash for jade, got %q", h1)
	}
	if snap1.Settings.ThemeHashes["jade"] != h1 {
		t.Errorf("ReadStudioSnapshot hash mismatch: snapshot=%q vs ReadSettings=%q", snap1.Settings.ThemeHashes["jade"], h1)
	}
	if len(classic1) != 32 {
		t.Fatalf("expected 32-char theme hash for builtin classic, got %q", classic1)
	}

	// Changes outside Studio still advance discovery, but not its assets.
	if snap1.Cursor == "" {
		t.Fatal("missing initial cursor")
	}
	cursor := snap1.Cursor
	for _, file := range []string{"base.css", "telemetry.css"} {
		if err := os.WriteFile(filepath.Join(jadeDir, file), []byte(`html[data-ag-theme="jade"] .jade-v2 { opacity: 0.95; }`), 0o644); err != nil {
			t.Fatal(err)
		}
		snap, changed := api.ReadStudioSnapshotSince(cursor)
		if !changed || snap.Cursor == cursor || len(snap.Settings.ThemeErrors) != 0 {
			t.Fatalf("missed %s edit or invalid fixture", file)
		}
		cursor = snap.Cursor
		for _, theme := range snap.Settings.Themes {
			if snap.Settings.ThemeHashes[theme.ID] != theme.Revision || theme.Revision != s1.ThemeHashes[theme.ID] {
				t.Errorf("%s edit leaked to %s Studio revision", file, theme.ID)
			}
		}
	}

	// A shared palette edit must change the Studio revision.
	palPath := filepath.Join(jadeDir, "palette.json")
	rawPal, err := os.ReadFile(palPath)
	if err != nil {
		t.Fatalf("read jade/palette.json: %v", err)
	}
	updatedPal := strings.Replace(string(rawPal), `"#F5FAF8"`, `"#F4FAF7"`, 1)
	if err := os.WriteFile(palPath, []byte(updatedPal), 0o644); err != nil {
		t.Fatalf("write jade/palette.json: %v", err)
	}
	s3 := api.ReadSettings()
	h3 := s3.ThemeHashes["jade"]
	if h3 == "" || h3 == h1 {
		t.Errorf("expected jade ThemeHash to change after palette.json edit (before=%q after=%q)", h1, h3)
	}

	// Disabling modules.customJs strips user hook.js and updates jade hash.
	s4, err := api.SaveSettings(SettingsPatch{Modules: map[string]bool{"customJs": false}})
	if err != nil {
		t.Fatalf("SaveSettings(customJs=false): %v", err)
	}
	h4 := s4.ThemeHashes["jade"]
	if h4 == "" || h4 == h3 {
		t.Errorf("expected jade ThemeHash to change when modules.customJs disables hook.js (before=%q after=%q)", h3, h4)
	}
}

func TestStudioPreviewTokensSingleStyleTagEmission(t *testing.T) {
	tmp := t.TempDir()
	writeSampleJadeTheme(t, filepath.Join(tmp, "user", "themes"))

	api := &API{RootDir: tmp, Source: bundle.EmbeddedSource()}
	snap := api.ReadStudioSnapshot()
	studioPage := bundle.NewStudioPage(bundle.EmbeddedSource())

	pages := map[string]string{
		"MCPBytesWithSnapshot": string(studioPage.MCPBytesWithSnapshot(snap.Source, snap.Packs, snap.PreviewCSS)),
		"MCPBytesWithSource":   string(studioPage.MCPBytesWithSource(snap.Source)),
	}

	const previewOpenTag = `<style id="ag-studio-preview-tokens">`
	for label, htmlDoc := range pages {
		if got := strings.Count(htmlDoc, previewOpenTag); got != 1 {
			t.Errorf("%s: expected exactly 1 %s tag, got %d", label, previewOpenTag, got)
		}

		idx := strings.Index(htmlDoc, previewOpenTag)
		if idx < 0 {
			continue
		}
		beforePreview := htmlDoc[:idx]
		afterOpen := htmlDoc[idx+len(previewOpenTag):]
		endIdx := strings.Index(afterOpen, "</style>")
		if endIdx < 0 {
			t.Fatalf("%s: missing closing </style> for preview tokens", label)
		}
		previewBlock := afterOpen[:endIdx]
		afterPreview := afterOpen[endIdx+len("</style>"):]

		if strings.Contains(beforePreview, `.ag-st-stage[data-scene-theme=`) {
			t.Errorf("%s: base <style> must not duplicate Studio preview tokens", label)
		}
		if strings.Contains(afterPreview, `.ag-st-stage[data-scene-theme=`) {
			t.Errorf("%s: inline <script>/body must not duplicate Studio preview tokens", label)
		}
		for _, wantRule := range []string{
			`.ag-st-stage[data-scene-theme="jade"][data-scene-mode="light"]`,
			`.ag-st-stage[data-scene-theme="jade"][data-scene-mode="dark"]`,
			`.ag-st-stage[data-scene-theme="classic"][data-scene-mode="light"]`,
			`.ag-st-stage[data-scene-theme="classic"][data-scene-mode="dark"]`,
		} {
			if got := strings.Count(previewBlock, wantRule); got != 1 {
				t.Errorf("%s: expected %q once inside #ag-studio-preview-tokens, got %d", label, wantRule, got)
			}
		}
	}
}

func TestColdPublishedCSSMatchesScopeRevision(t *testing.T) {
	src := bundle.EmbeddedSource()
	root := t.TempDir()
	c := bundle.NewController(bundle.Options{RootDir: root, Source: src, SidePane: true})
	api := &API{RootDir: root, Source: src, PublishedTheme: c.PublishedTheme}
	handler := NewHandlerWithAPI(bundle.NewPanePage(src), "test", api)
	// The first request intentionally precedes any explicit build.
	for _, scope := range []string{"pane", "studio", "swarm", "host"} {
		req := httptest.NewRequest(http.MethodGet, "/api/themes/css?scope="+scope, nil)
		req.Header.Set("x-sidecar-token", "test")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		p, _, ok := c.PublishedTheme("")
		if !ok || rec.Code != http.StatusOK || rec.Header().Get("X-AgyPrism-Theme") != p.Manifest.ID {
			t.Fatalf("%s: missing active theme", scope)
		}
		asset := map[string]struct{ css, revision string }{
			"pane":   {p.PaneCSS(), p.DockRevision},
			"studio": {p.StudioCSS(), p.StudioRevision},
			"swarm":  {p.SwarmCSS(), p.SwarmRevision},
			"host":   {p.HostCSS(), p.HostRevision},
		}[scope]
		if asset.css == "" || rec.Body.String() != asset.css || asset.revision == "" || rec.Header().Get("X-AgyPrism-Revision") != asset.revision {
			t.Errorf("%s: wrong published body or revision", scope)
		}
	}
}

func TestStudioCursorUsesSnapshotConfigBytes(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "user", "config.json")
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	write := func(theme string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(`{"theme":"`+theme+`"}`), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("classic")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	api := &API{RootDir: root, Source: bundle.EmbeddedSource()}
	first := api.ReadStudioSnapshot()
	write("eclipse")
	if err := os.Chtimes(path, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	second, changed := api.ReadStudioSnapshotSince(first.Cursor)
	if !changed || second.Settings.Config.Theme != "eclipse" || first.Cursor == second.Cursor {
		t.Fatal("same-size config edit with a preserved timestamp went undetected")
	}
	if _, changed := api.ReadStudioSnapshotSince(second.Cursor); changed {
		t.Fatal("unchanged snapshot resent")
	}
}

func TestFailedSaveDoesNotRevokeRollbackFactory(t *testing.T) {
	root := t.TempDir()
	dir := writeSampleJadeTheme(t, filepath.Join(root, "user", "themes"))
	api := &API{RootDir: root, Source: bundle.EmbeddedSource()}
	active := func() bundle.ThemePack {
		t.Helper()
		p, ok := api.ThemeSource().FindExactThemePack("jade")
		if !ok || p.HookJS == "" {
			t.Fatal("lost user scene")
		}
		return p
	}
	first := active()
	if err := os.WriteFile(filepath.Join(dir, "palette.json"), []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"missing", "jade"} {
		if name == "jade" {
			// A directory in place of config.json forces the atomic write to fail.
			if err := os.Mkdir(filepath.Join(root, "user", "config.json"), 0700); err != nil {
				t.Fatal(err)
			}
		}
		_, err := api.SaveSettingsSnapshot(SettingsPatch{Theme: &name, Modules: map[string]bool{"customJs": false}})
		if err == nil {
			t.Fatalf("unexpected successful save for %s", name)
		}
		if name == "jade" {
			// Move the synthetic unreadable config.json directory aside so active() checks
			// the rollback cache rather than fail-closed corrupt-config handling.
			cfgDir := filepath.Join(root, "user", "config.json")
			if err := os.Rename(cfgDir, cfgDir+".removed"); err != nil {
				t.Fatal(err)
			}
		}
		if active().Manifest.Revision != first.Manifest.Revision {
			t.Fatal("failed save changed previous published pack")
		}
	}
}

func TestPublishedDockRequestOutlivesTheme(t *testing.T) {
	root := t.TempDir()
	dir := writeSampleJadeTheme(t, filepath.Join(root, "user", "themes"))
	src := bundle.EmbeddedSource()
	c := bundle.NewController(bundle.Options{RootDir: root, Source: src, SidePane: true})
	api := &API{RootDir: root, Source: src, PublishedTheme: c.PublishedTheme}
	handler := NewHandlerWithAPI(bundle.NewPanePage(src), "test", api)
	check := func(want string) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/themes/css?theme=jade&scope=pane", nil)
		req.Header.Set("x-sidecar-token", "test")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		p, _, ok := c.PublishedTheme(want)
		if !ok || rec.Code != 200 || rec.Header().Get("X-AgyPrism-Theme") != want || rec.Header().Get("X-AgyPrism-Revision") != p.DockRevision || rec.Body.Len() == 0 || rec.Body.String() != p.PaneCSS() {
			t.Fatalf("expected published %s", want)
		}
		if got := rec.Header().Get("X-AgyPrism-Preset"); got != "" {
			t.Fatalf("unset preset leaked header %q", got)
		}
	}
	check("jade")
	if err := os.Rename(dir, filepath.Join(root, "hidden")); err != nil {
		t.Fatal(err)
	}
	c.RebuildIfNeeded()
	check(bundle.FallbackTheme)
	if err := os.WriteFile(filepath.Join(root, "user", "config.json"), []byte(`{"preset":"dark"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	c.RebuildIfNeeded()
	req := httptest.NewRequest(http.MethodGet, "/api/themes/css?scope=pane", nil)
	req.Header.Set("x-sidecar-token", "test")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if got := rec.Header().Get("X-AgyPrism-Preset"); got != "dark" {
		t.Fatalf("explicit preset header = %q, want dark", got)
	}
}

func TestPerThemeBackdropSettingsPersistenceAndReset(t *testing.T) {
	root := t.TempDir()
	api := &API{RootDir: root, Source: bundle.EmbeddedSource()}

	intPtr := func(v int) *int { return &v }
	boolPtr := func(v bool) *bool { return &v }

	// 1. Save independent settings for eclipse and washi.
	v1, err := api.SaveSettings(SettingsPatch{
		ThemeSettings: map[string]*bundle.ThemeBackdropOverride{
			"eclipse": {Style: "immersive", ChatEdge: intPtr(38), ChatFeather: intPtr(0), ChromeBlur: intPtr(12)},
			"washi":   {CleanChat: boolPtr(false)},
		},
	})
	if err != nil {
		t.Fatalf("SaveSettings(themeSettings): %v", err)
	}
	if v1.Config.ThemeSettings["eclipse"].Style != "immersive" ||
		v1.Config.ThemeSettings["eclipse"].ChatEdge == nil || *v1.Config.ThemeSettings["eclipse"].ChatEdge != 38 ||
		v1.Config.ThemeSettings["eclipse"].ChatFeather == nil || *v1.Config.ThemeSettings["eclipse"].ChatFeather != 0 ||
		v1.Config.ThemeSettings["washi"].CleanChat == nil || *v1.Config.ThemeSettings["washi"].CleanChat {
		t.Fatalf("unexpected saved themeSettings: %+v", v1.Config.ThemeSettings)
	}

	// 2. Partial merge preserves untouched fields on the same theme and leaves other themes isolated.
	v2, err := api.SaveSettings(SettingsPatch{
		ThemeSettings: map[string]*bundle.ThemeBackdropOverride{
			"eclipse": {AmbientBlur: intPtr(24)},
		},
	})
	if err != nil {
		t.Fatalf("SaveSettings(partial merge): %v", err)
	}
	ec := v2.Config.ThemeSettings["eclipse"]
	if ec.Style != "immersive" || ec.ChatEdge == nil || *ec.ChatEdge != 38 || ec.ChatFeather == nil || *ec.ChatFeather != 0 || ec.AmbientBlur == nil || *ec.AmbientBlur != 24 {
		t.Fatalf("partial merge lost sibling fields: %+v", ec)
	}

	// 3. Invalid out-of-range value is rejected cleanly.
	if _, err := api.SaveSettings(SettingsPatch{
		ThemeSettings: map[string]*bundle.ThemeBackdropOverride{
			"eclipse": {ChatCore: intPtr(40)},
		},
	}); err == nil {
		t.Fatal("expected out-of-range chatCore to fail validation")
	}
	if _, err := api.SaveSettings(SettingsPatch{
		ThemeSettings: map[string]*bundle.ThemeBackdropOverride{
			"eclipse": {ChatFeather: intPtr(101)},
		},
	}); err == nil {
		t.Fatal("expected out-of-range chatFeather to fail validation")
	}

	// 4. Null patch resets only the target theme while keeping other themes intact.
	v3, err := api.SaveSettings(SettingsPatch{
		ThemeSettings: map[string]*bundle.ThemeBackdropOverride{
			"eclipse": nil,
		},
	})
	if err != nil {
		t.Fatalf("SaveSettings(reset eclipse): %v", err)
	}
	if _, exists := v3.Config.ThemeSettings["eclipse"]; exists {
		t.Fatalf("reset theme still present: %+v", v3.Config.ThemeSettings)
	}
	if _, exists := v3.Config.ThemeSettings["washi"]; !exists {
		t.Fatalf("resetting eclipse wiped sibling washi settings: %+v", v3.Config.ThemeSettings)
	}
}

func TestCorruptConfigRefusedOnSaveAndFailsClosed(t *testing.T) {
	freshRoot := t.TempDir()
	writeSampleJadeTheme(t, filepath.Join(freshRoot, "user", "themes"))
	freshAPI := &API{RootDir: freshRoot, Source: bundle.EmbeddedSource()}
	if s := freshAPI.ReadSettings(); !s.Config.Enabled || !s.Config.Modules["customJs"] {
		t.Fatalf("missing config should preserve defaults: enabled=%v customJs=%v", s.Config.Enabled, s.Config.Modules["customJs"])
	}

	cases := []struct {
		name string
		raw  []byte
	}{
		{name: "trailing_comma", raw: []byte("{\"enabled\":false,\"theme\":\"eclipse\",\"modules\":{\"customJs\":false},}\n")},
		{name: "null_root", raw: []byte("null\n")},
		{name: "empty_file", raw: []byte("")},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			writeSampleJadeTheme(t, filepath.Join(root, "user", "themes"))
			cfgPath := filepath.Join(root, "user", "config.json")
			if err := os.WriteFile(cfgPath, tc.raw, 0o600); err != nil {
				t.Fatal(err)
			}

			src := bundle.EmbeddedSource()
			api := &API{RootDir: root, Source: src}

			on := true
			theme := "washi"
			if _, err := api.SaveSettings(SettingsPatch{Enabled: &on, Theme: &theme}); err == nil {
				t.Fatalf("expected SaveSettings to reject corrupt config.json")
			}
			after, err := os.ReadFile(cfgPath)
			if err != nil || !bytes.Equal(after, tc.raw) {
				t.Fatalf("SaveSettings altered corrupt config.json: err=%v got=%q want=%q", err, after, tc.raw)
			}

			snap := api.ReadStudioSnapshot()
			if snap.Settings.Config.Enabled || snap.Settings.Config.Modules["customJs"] || !snap.Source.DisableUserJS {
				t.Fatalf("ReadStudioSnapshot failed open: enabled=%v customJs=%v disableUserJS=%v",
					snap.Settings.Config.Enabled, snap.Settings.Config.Modules["customJs"], snap.Source.DisableUserJS)
			}
			for _, p := range snap.Packs {
				if p.Manifest.ID == "jade" && (p.HookJS != "" || p.Manifest.HasScene) {
					t.Errorf("ReadStudioSnapshot leaked jade hook.js on corrupt config")
				}
			}
			if s := api.ReadSettings(); s.Config.Enabled || s.Config.Modules["customJs"] {
				t.Errorf("ReadSettings failed open: enabled=%v customJs=%v", s.Config.Enabled, s.Config.Modules["customJs"])
			}
			if p, ok := api.ThemeSource().FindExactThemePack("jade"); !ok || p.HookJS != "" {
				t.Errorf("ThemeSource leaked jade hook.js on corrupt config")
			}
			for _, m := range api.ReadThemes().Themes {
				if m.ID == "jade" && m.HasScene {
					t.Errorf("ReadThemes leaked jade HasScene on corrupt config")
				}
			}

			const tok = "test-corrupt-token"
			handler := NewHandlerWithAPI(bundle.NewPanePage(src), tok, api)
			req := httptest.NewRequest(http.MethodGet, "/api/themes/css?scope=pane", nil)
			req.Header.Set("x-sidecar-token", tok)
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK || rec.Body.Len() != 0 || rec.Header().Get("X-AgyPrism-Theme") != "" {
				t.Errorf("/api/themes/css failed open: code=%d body=%d theme=%q",
					rec.Code, rec.Body.Len(), rec.Header().Get("X-AgyPrism-Theme"))
			}
		})
	}
}

type sseFlushRecorder struct {
	header  http.Header
	flushed chan struct{}
	once    sync.Once
}

func newSSEFlushRecorder() *sseFlushRecorder {
	return &sseFlushRecorder{header: make(http.Header), flushed: make(chan struct{})}
}

func (r *sseFlushRecorder) Header() http.Header         { return r.header }
func (r *sseFlushRecorder) WriteHeader(int)             {}
func (r *sseFlushRecorder) Write(p []byte) (int, error) { return len(p), nil }
func (r *sseFlushRecorder) Flush()                      { r.once.Do(func() { close(r.flushed) }) }

func TestMetricsOneShotPreservesActiveStreams(t *testing.T) {
	const tok = "test-metrics-token"
	var mu sync.Mutex
	var lastWatched []string
	watchCidCalls := 0

	api := &API{
		RootDir: t.TempDir(),
		Source:  bundle.EmbeddedSource(),
		WatchCid: func(cid string) {
			mu.Lock()
			watchCidCalls++
			mu.Unlock()
		},
		SetPaneWatched: func(cids []string) {
			mu.Lock()
			lastWatched = slices.Clone(cids)
			mu.Unlock()
		},
	}
	handler := NewHandlerWithAPI(bundle.NewPanePage(api.Source), tok, api)
	watched := func() []string {
		mu.Lock()
		defer mu.Unlock()
		return slices.Clone(lastWatched)
	}

	ctxA, cancelA := context.WithCancel(context.Background())
	reqA := httptest.NewRequest(http.MethodGet, "/api/metrics/stream?cid=cid-A", nil).WithContext(ctxA)
	reqA.Header.Set("x-sidecar-token", tok)
	recA := newSSEFlushRecorder()
	doneA := make(chan struct{})
	go func() {
		handler.ServeHTTP(recA, reqA)
		close(doneA)
	}()
	<-recA.flushed

	reqB := httptest.NewRequest(http.MethodGet, "/api/metrics?cid=cid-B", nil)
	reqB.Header.Set("x-sidecar-token", tok)
	recB := httptest.NewRecorder()
	handler.ServeHTTP(recB, reqB)
	if recB.Code != http.StatusOK {
		t.Fatalf("GET /api/metrics?cid=cid-B status=%d", recB.Code)
	}
	mu.Lock()
	gotWatchCidCalls := watchCidCalls
	mu.Unlock()
	if gotWatchCidCalls != 0 {
		t.Errorf("expected WatchCid not to be called when SetPaneWatched is wired, got %d", gotWatchCidCalls)
	}
	if merged := watched(); len(merged) != 2 || !slices.Contains(merged, "cid-A") || !slices.Contains(merged, "cid-B") {
		t.Fatalf("expected merged watched [cid-A cid-B], got %v", merged)
	}

	cancelA()
	<-doneA
	if remaining := watched(); len(remaining) != 0 {
		t.Fatalf("expected empty watched list after stream close, got %v", remaining)
	}

	var fallbackCid string
	fallbackAPI := &API{
		RootDir:  t.TempDir(),
		Source:   bundle.EmbeddedSource(),
		WatchCid: func(cid string) { fallbackCid = cid },
	}
	fallbackHandler := NewHandlerWithAPI(bundle.NewPanePage(fallbackAPI.Source), tok, fallbackAPI)
	reqFB := httptest.NewRequest(http.MethodGet, "/api/metrics?cid=cid-fallback", nil)
	reqFB.Header.Set("x-sidecar-token", tok)
	fallbackHandler.ServeHTTP(httptest.NewRecorder(), reqFB)
	if fallbackCid != "cid-fallback" {
		t.Fatalf("expected fallback WatchCid(cid-fallback), got %q", fallbackCid)
	}
}
