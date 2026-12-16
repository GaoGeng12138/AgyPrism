package bundle

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func stripComments(src string) string {
	blockRe := regexp.MustCompile(`(?s)/\*.*?\*/`)
	noBlock := blockRe.ReplaceAllString(src, "")
	var out []string
	for _, line := range strings.Split(noBlock, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "//") {
			continue
		}
		out = append(out, line)
	}
	return strings.Join(out, "\n")
}

// TestSharedLayersHaveNoHardcodedThemeIDs guards the plugin-decoupled architecture:
// shared CSS, runtime, Studio, and Go engine layers must never hardcode concrete theme IDs
// (only theme folders themselves may mention their own ID).
func TestSharedLayersHaveNoHardcodedThemeIDs(t *testing.T) {
	root := repoRoot(t)
	concreteIDs := []*regexp.Regexp{
		regexp.MustCompile(`(?i)\b(?:washi|eclipse|monolith)\b`),
		regexp.MustCompile(`data-(?:ag-theme|scene-theme)\s*=\s*["']classic["']`),
		regexp.MustCompile(`(?:===|!==|==|!=)\s*["']classic["']`),
		regexp.MustCompile(`["']classic["']\s*(?:===|!==|==|!=)`),
	}

	scanTargets := []string{
		"core/styles",
		"core/pane",
		"core/studio",
		"core/runtime/00-head.js",
		"core/runtime/20-theme-sync.js",
		"core/runtime/22-icon-tagger.js",
		"internal/bundle/pane.go",
		"internal/bundle/traits.go",
		"internal/bundle/host_adapter.go",
		"internal/bundle/dock_adapter.go",
		"internal/bundle/studio_adapter.go",
		"internal/bundle/swarm_adapter.go",
		"internal/bundle/native_tokens.go",
		"internal/bundle/resolve.go",
		"internal/bundle/spec.go",
		"internal/bundle/css_validation.go",
		"internal/bundle/control_contrast.go",
		"internal/bundle/user_themes.go",
		"internal/bundle/palette_compile.go",
		"internal/bundle/palette_validate.go",
	}

	checkFile := func(path string) {
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("read %s: %v", path, err)
		}
		cleaned := stripComments(string(raw))
		rel, _ := filepath.Rel(root, path)
		for _, re := range concreteIDs {
			if m := re.FindString(cleaned); m != "" {
				t.Errorf("%s contains hardcoded theme ID reference %q (must be driven by theme contract)", filepath.ToSlash(rel), m)
			}
		}
	}

	for _, rel := range scanTargets {
		target := filepath.Join(root, filepath.FromSlash(rel))
		info, err := os.Stat(target)
		if err != nil {
			t.Fatalf("stat %s: %v", rel, err)
		}
		if !info.IsDir() {
			checkFile(target)
			continue
		}
		_ = filepath.WalkDir(target, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			if strings.HasSuffix(p, ".css") || strings.HasSuffix(p, ".js") {
				checkFile(p)
			}
			return nil
		})
	}
}

func sampleValidThemeFiles(id, name string) map[string]string {
	var icoLines []string
	for _, slot := range RequiredIconSlots {
		icoLines = append(icoLines, fmt.Sprintf(`  %s: url("data:image/svg+xml,%%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%%3E%%3Ccircle cx='8' cy='8' r='5'/%%3E%%3C/svg%%3E");`, slot))
	}
	iconsCSS := fmt.Sprintf("html[data-ag-theme=\"%s\"] {\n%s\n}\n", id, strings.Join(icoLines, "\n"))

	themeJSON := fmt.Sprintf(`{
  "id": %q,
  "name": %q,
  "subtitle": "青瓷测试主题",
  "sceneSubtitle": {
    "light": "天青 · 晨雾",
    "dark": "影青 · 夜瓷"
  },
  "stageFallback": {
    "light": "linear-gradient(145deg, #EEF4F2 0%%, #DCE9E5 100%%)",
    "dark": "linear-gradient(145deg, #101A19 0%%, #192927 100%%)"
  },
  "description": "Drop-in celadon theme fixture for contract verification.",
  "order": 50,
  "version": "1.0.0",
  "preview": {
    "greetingSlot": {
      "width": "6px",
      "height": "6px",
      "borderRadius": "50%%",
      "background": "var(--sk-accent)"
    },
    "composerSlot": {
      "top": "0",
      "left": "0",
      "right": "0",
      "height": "2px",
      "background": "var(--sk-crest-bg, var(--sk-accent))",
      "opacity": "0.88"
    }
  }
}`, id, name)

	paletteJSON := `{
  "version": 2,
  "typography": {
    "display": "\"Georgia\", serif",
    "numFont": "\"Inter\", sans-serif"
  },
  "radius": {
    "base": "8px",
    "card": "10px",
    "btn": "7px",
    "row": "7px",
    "composer": "14px",
    "send": "9px",
    "bar": "999px",
    "pill": "7px",
    "studioGallery": "14px",
    "studioSeg": "9px",
    "studioPill": "7px"
  },
  "traits": {
    "borderStyle": "borderless"
  },
  "dockStyle": {
    "titleTracking": "0.08em",
    "titleDotSize": "4px",
    "titleDotRadius": "50%",
    "barHeight": "9px",
    "barRadius": "999px",
    "curveWidth": "1.9"
  },
  "light": {
    "base": {
      "surfaces": {
        "shell": "#E7F0ED",
        "background": "#F5FAF8",
        "card": "#EDF5F2",
        "popover": "#F9FCFB",
        "secondary": "#E2ECE8",
        "muted": "#EAF2EF",
        "sidebarSecondary": "#DCE9E4",
        "sidebarMuted": "#E2EEE9"
      },
      "ink": {
        "foreground": "#162A27",
        "secondary": "#334E4A",
        "muted": "#4A6560",
        "placeholder": "#607B76"
      },
      "brand": {
        "primary": "#1E6B61",
        "primaryForeground": "#FFFFFF",
        "accent": "#1E6B61",
        "accentForeground": "#FFFFFF",
        "link": "#185C53",
        "error": "#A62B38",
        "warning": "#8A5000",
        "success": "#1B6652"
      }
    },
    "traits": {
      "sidebarActionStyle": "truncate"
    },
    "components": {
      "borders": {
        "border": "rgba(22, 42, 39, 0.08)"
      },
      "shadows": {
        "composer": "0 8px 24px rgba(22, 42, 39, 0.08)"
      },
      "controls": {
        "sendBg": "linear-gradient(135deg, #277E73 0%, #195E55 100%)",
        "sendDisabledBg": "rgba(22, 42, 39, 0.08)",
        "sendDisabledFg": "#4A6560"
      },
      "markdown": {
        "lineHeight": "1.75",
        "greetingWeight": "500"
      },
      "telemetry": {
        "cache": "#1B6652",
        "fresh": "#1E5F7A",
        "think": "#5D4B8A",
        "resp": "#9E4D24",
        "mcp": "#236863",
        "bars": {
          "cache": "linear-gradient(180deg, #2E8A72 0%, #1B6652 100%)",
          "fresh": "linear-gradient(180deg, #327B99 0%, #1E5F7A 100%)",
          "think": "linear-gradient(180deg, #7763A8 0%, #5D4B8A 100%)",
          "resp": "linear-gradient(180deg, #BD6438 0%, #9E4D24 100%)",
          "mcp": "linear-gradient(180deg, #358781 0%, #236863 100%)"
        }
      },
      "dock": {
        "bg": "#E7F0ED",
        "cardBg": "#F5FAF8",
        "frowBg": "#EDF5F2"
      },
      "studio": {
        "appBg": "linear-gradient(180deg, #EDF6F3 0%, #F5FAF8 100%)",
        "topbarBg": "rgba(237, 246, 243, 0.82)",
        "cardActiveBody": "#E8F3EF"
      }
    },
    "art": {
      "wallpaper": "linear-gradient(180deg, #DCEEE9 0%, #F5FAF8 100%)",
      "backdrop": {
        "style": "scenic",
        "chrome": 66,
        "chromeEnd": 48,
        "chromeBlur": 14,
        "chatCore": 92,
        "chatEdge": 46,
        "ambientBlur": 16,
        "edgeReveal": 60
      },
      "crest": {
        "bg": "linear-gradient(90deg, #1E6B61 0%, #4BA397 100%)"
      }
    }
  },
  "dark": {
    "base": {
      "surfaces": {
        "shell": "#0E1716",
        "background": "#142120",
        "card": "#1A2B29",
        "popover": "#1F3330",
        "secondary": "#213633",
        "muted": "#182826",
        "sidebarSecondary": "#1E3230",
        "sidebarMuted": "#162624"
      },
      "ink": {
        "foreground": "#E5F2EF",
        "secondary": "#B9D1CC",
        "muted": "#93B0AA",
        "placeholder": "#76938D"
      },
      "brand": {
        "primary": "#6CC9BC",
        "primaryForeground": "#0C1817",
        "accent": "#6CC9BC",
        "accentForeground": "#0C1817",
        "link": "#7AD4C8",
        "error": "#FF9BA5",
        "warning": "#F2C063",
        "success": "#6CC9BC"
      }
    },
    "traits": {
      "sidebarActionStyle": "fade"
    },
    "components": {
      "borders": {
        "border": "rgba(229, 242, 239, 0.08)"
      },
      "shadows": {
        "composer": "0 12px 32px rgba(0, 0, 0, 0.55)"
      },
      "telemetry": {
        "cache": "#6CC9BC",
        "fresh": "#7BC4E6",
        "think": "#B7A6EB",
        "resp": "#EDAA77",
        "mcp": "#7AD4C8"
      },
      "dock": {
        "bg": "#0E1716",
        "cardBg": "#142120",
        "frowBg": "#1A2B29"
      },
      "studio": {
        "appBg": "#142120",
        "cardActiveBody": "#1F3330"
      }
    },
    "art": {
      "crest": {
        "bg": "linear-gradient(90deg, #6CC9BC 0%, #3E8E83 100%)"
      }
    }
  }
}`

	baseCSS := fmt.Sprintf("html[data-ag-theme=\"%s\"] .celadon-craft-marker { opacity: 0.99; }\n", id)
	telCSS := fmt.Sprintf("html[data-ag-theme=\"%s\"] #ag-telemetry-dock .celadon-dock-extra { opacity: 0.95; }\n", id)
	hookJS := `return {
  createLiveScene: function () { return { dispose: function () {} }; },
  onMount: function (ctx) {
    if (ctx && typeof ctx.setVar === 'function') ctx.setVar('--ag-celadon-live', '1');
    if (ctx && typeof ctx.registerDisposer === 'function') ctx.registerDisposer('celadon-test', function () {});
  }
};`

	return map[string]string{
		"theme.json":    themeJSON,
		"palette.json":  paletteJSON,
		"icons.css":     iconsCSS,
		"base.css":      baseCSS,
		"telemetry.css": telCSS,
		"hook.js":       hookJS,
	}
}

func writeThemeFolder(t *testing.T, rootDir, id string, files map[string]string) string {
	t.Helper()
	dir := filepath.Join(rootDir, id)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", dir, err)
	}
	for name, content := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
			t.Fatalf("write %s/%s: %v", id, name, err)
		}
	}
	return dir
}

func TestDropInUserThemeEndToEnd(t *testing.T) {
	tmp := t.TempDir()
	userThemesDir := filepath.Join(tmp, "user", "themes")
	writeThemeFolder(t, userThemesDir, "celadon", sampleValidThemeFiles("celadon", "青瓷"))
	if err := os.WriteFile(filepath.Join(tmp, "user", "config.json"), []byte(`{
  "enabled": true,
  "theme": "celadon",
  "preset": "auto",
  "modules": { "theme": true, "customJs": true }
}`), 0o644); err != nil {
		t.Fatalf("write config.json: %v", err)
	}

	src := EmbeddedSource().WithUserThemes(userThemesDir, false)
	packs, errs := src.DiscoverThemesWithErrors()
	if len(errs) != 0 {
		t.Fatalf("unexpected theme load errors: %+v", errs)
	}

	var celadon *ThemePack
	for i := range packs {
		if packs[i].Manifest.ID == "celadon" {
			celadon = &packs[i]
			break
		}
	}
	if celadon == nil {
		t.Fatal("drop-in user theme celadon was not discovered")
	}
	if celadon.Manifest.Source != "user" {
		t.Errorf("expected source=user, got %q", celadon.Manifest.Source)
	}
	if !celadon.Manifest.HasIconPack || !celadon.Manifest.HasScene || !celadon.Manifest.Borderless {
		t.Errorf("unexpected derived manifest flags: hasIconPack=%v hasScene=%v borderless=%v",
			celadon.Manifest.HasIconPack, celadon.Manifest.HasScene, celadon.Manifest.Borderless)
	}

	if celadon.Manifest.Backdrop == nil || celadon.Manifest.Backdrop.Light.Chrome != 66 || celadon.Manifest.Backdrop.Light.ChromeBlur != 14 {
		t.Errorf("unexpected celadon backdrop manifest: %+v", celadon.Manifest.Backdrop)
	}
	hostCSS := celadon.HostCSS()
	for _, want := range []string{
		`html[data-ag-theme="celadon"]`,
		`--ag-send-btn-bg:`,
		`--ag-static-wallpaper:`,
		`padding-right: 42px !important;`,
		`.celadon-craft-marker`,
		`--ag-ico-send:`,
	} {
		if !strings.Contains(hostCSS, want) {
			t.Errorf("celadon HostCSS missing %q", want)
		}
	}

	paneCSS := celadon.PaneCSS()
	for _, want := range []string{
		`--ag-dk-title-dot-display: inline-block;`,
		`--ag-bar-cache:`,
		`--ag-bar-ctx-sys:`,
		`#ag-telemetry-hover {`,
		`.celadon-dock-extra`,
	} {
		if !strings.Contains(paneCSS, want) {
			t.Errorf("celadon PaneCSS missing %q", want)
		}
	}

	studioCSS := celadon.StudioCSS()
	for _, want := range []string{
		`--ag-studio-radius-gallery: 14px;`,
		`--ag-studio-card-active-body: #E8F3EF;`,
		`--st-border: transparent;`,
		`--ag-studio-app-bg:`,
		`--ag-studio-topbar-bg:`,
	} {
		if !strings.Contains(studioCSS, want) {
			t.Errorf("celadon StudioCSS missing %q", want)
		}
	}
	if strings.Contains(studioCSS, `#ag-studio-app {`) {
		t.Errorf("celadon StudioCSS should use --ag-studio-app-bg token instead of raw #ag-studio-app element rule")
	}

	assertNoDuplicateDeclsPerBlock(t, "celadon/host", hostCSS)
	assertNoDuplicateDeclsPerBlock(t, "celadon/pane", paneCSS)
	assertNoDuplicateDeclsPerBlock(t, "celadon/studio", studioCSS)

	previewCSS := CompileStudioPreviewTokens(src)
	if !strings.Contains(previewCSS, `.ag-st-stage[data-scene-theme="celadon"][data-scene-mode="light"]`) ||
		!strings.Contains(previewCSS, `--sk-crest-bg: linear-gradient(90deg, #1E6B61 0%, #4BA397 100%);`) {
		t.Errorf("CompileStudioPreviewTokens missing celadon light preview tokens")
	}

	studioPage := NewStudioPage(EmbeddedSource())
	htmlBytes := string(studioPage.MCPBytesWithSource(src))
	if !strings.Contains(htmlBytes, `.ag-st-stage[data-scene-theme="celadon"]`) {
		t.Errorf("StudioPage.MCPBytesWithSource missing celadon preview CSS")
	}
	if strings.Contains(htmlBytes, `THEME_HOOKS["celadon"]`) {
		t.Errorf("user scene must not be embedded in cached Studio HTML")
	}

	ctrl := NewController(Options{RootDir: tmp, Source: EmbeddedSource()})
	ctrl.RebuildIfNeeded()
	_, script, _ := ctrl.State()
	if !strings.Contains(script, `"celadon"`) {
		t.Errorf("Controller bundle script missing celadon manifest/hook")
	}
	if chunk, ok := ctrl.ThemeChunkJS("celadon"); !ok || !strings.Contains(chunk, ".celadon-craft-marker") {
		t.Errorf("Controller.ThemeChunkJS(celadon) missing craft CSS (ok=%v)", ok)
	}
	if tokChunk, ok := ctrl.ThemeTokenChunkJS("celadon"); !ok || !strings.Contains(tokChunk, "--primary:") || strings.Contains(tokChunk, "--ag-send-btn") {
		t.Errorf("Controller.ThemeTokenChunkJS(celadon) missing palette tokens (ok=%v)", ok)
	}
}

func TestUserThemeOverrideAndErrorIsolation(t *testing.T) {
	tmp := t.TempDir()
	userThemesDir := filepath.Join(tmp, "user", "themes")

	// 1. Valid user override of built-in washi.
	writeThemeFolder(t, userThemesDir, "washi", sampleValidThemeFiles("washi", "自定义宣墨"))

	// 2. Invalid user override of built-in monolith (broken palette contrast) must NOT break built-in monolith.
	badMonolith := sampleValidThemeFiles("monolith", "坏厚涂")
	badMonolith["palette.json"] = strings.Replace(badMonolith["palette.json"], `"foreground": "#162A27"`, `"foreground": "#F0F5F3"`, 1)
	writeThemeFolder(t, userThemesDir, "monolith", badMonolith)

	// 3. Invalid enum.
	badEnum := sampleValidThemeFiles("bad-enum", "Bad Enum")
	badEnum["palette.json"] = strings.Replace(badEnum["palette.json"], `"borderStyle": "borderless"`, `"borderStyle": "neon"`, 1)
	writeThemeFolder(t, userThemesDir, "bad-enum", badEnum)

	// 4. Missing icon slot.
	badIcons := sampleValidThemeFiles("bad-icons", "Bad Icons")
	badIcons["icons.css"] = `html[data-ag-theme="bad-icons"] { --ag-ico-send: url("data:image/svg+xml,%3Csvg/%3E"); }`
	writeThemeFolder(t, userThemesDir, "bad-icons", badIcons)

	// 5. Disallowed external URL in base.css.
	badURL := sampleValidThemeFiles("bad-url", "Bad URL")
	badURL["base.css"] = `html[data-ag-theme="bad-url"] body { background-image: url("https://evil.example/a.png"); }`
	writeThemeFolder(t, userThemesDir, "bad-url", badURL)

	// 6. Disallowed :has() selector in telemetry.css.
	badHas := sampleValidThemeFiles("bad-has", "Bad Has")
	badHas["telemetry.css"] = `html[data-ag-theme="bad-has"] div:has(span) { color: red; }`
	writeThemeFolder(t, userThemesDir, "bad-has", badHas)

	// 7. Folder name != theme.json id.
	badID := sampleValidThemeFiles("other-id", "Mismatch")
	writeThemeFolder(t, userThemesDir, "id-mismatch", badID)

	src := EmbeddedSource().WithUserThemes(userThemesDir, false)
	packs, errs := src.DiscoverThemesWithErrors()

	errByID := map[string]string{}
	for _, e := range errs {
		errByID[e.ID] = e.Error
	}
	for _, expectErrID := range []string{"monolith", "bad-enum", "bad-icons", "bad-url", "bad-has", "id-mismatch"} {
		if _, ok := errByID[expectErrID]; !ok {
			t.Errorf("expected ThemeLoadError for %q, got errors=%+v", expectErrID, errs)
		}
	}

	packByID := map[string]ThemePack{}
	for _, p := range packs {
		packByID[p.Manifest.ID] = p
	}
	if p, ok := packByID["washi"]; !ok || p.Manifest.Source != "user" || p.Manifest.Name != "自定义宣墨" {
		t.Errorf("expected valid user override for washi, got ok=%v source=%q name=%q", ok, p.Manifest.Source, p.Manifest.Name)
	}
	if p, ok := packByID["monolith"]; !ok || p.Manifest.Source != "builtin" {
		t.Errorf("expected broken user override to preserve builtin monolith, got ok=%v source=%q", ok, p.Manifest.Source)
	}
	if _, ok := packByID["classic"]; !ok {
		t.Errorf("expected builtin classic to remain intact")
	}
}

func TestUserThemeSecurityBoundariesAndHotReload(t *testing.T) {
	tmp := t.TempDir()
	userDir := filepath.Join(tmp, "user")
	userThemesDir := filepath.Join(userDir, "themes")
	writeThemeFolder(t, userThemesDir, "celadon", sampleValidThemeFiles("celadon", "青瓷"))

	// 1. modules.customJs=false strips user theme hook.js while keeping CSS/tokens/icons.
	if err := os.WriteFile(filepath.Join(userDir, "config.json"), []byte(`{
  "enabled": true,
  "theme": "celadon",
  "modules": { "theme": true, "customJs": false }
}`), 0o644); err != nil {
		t.Fatalf("write config.json: %v", err)
	}
	ctrlNoJS := NewController(Options{RootDir: tmp, Source: EmbeddedSource()})
	ctrlNoJS.RebuildIfNeeded()
	_, scriptNoJS, ver1 := ctrlNoJS.State()
	if strings.Contains(scriptNoJS, "--ag-celadon-live") {
		t.Errorf("user theme hook.js must be stripped when modules.customJs=false")
	}
	if chunk, ok := ctrlNoJS.ThemeChunkJS("celadon"); !ok || !strings.Contains(chunk, ".celadon-craft-marker") {
		t.Errorf("user theme CSS should remain active when modules.customJs=false (ok=%v)", ok)
	}

	// 2. Modifying a file inside user/themes/celadon/ triggers structuralChanged on RebuildDiff.
	if err := os.WriteFile(filepath.Join(userThemesDir, "celadon", "base.css"),
		[]byte(`html[data-ag-theme="celadon"] .celadon-v2-marker { opacity: 0.98; }`), 0o644); err != nil {
		t.Fatalf("update base.css: %v", err)
	}
	if changes := ctrlNoJS.RebuildDiff(); !changes.Host {
		t.Errorf("expected RebuildDiff to detect user theme edit (%+v)", changes)
	}
	if ctrlNoJS.PatchVersion() == ver1 {
		t.Errorf("expected PatchVersion to change after user theme edit")
	}
	if chunk, ok := ctrlNoJS.ThemeChunkJS("celadon"); !ok || !strings.Contains(chunk, ".celadon-v2-marker") {
		t.Errorf("expected updated celadon base.css after RebuildDiff (ok=%v)", ok)
	}

	// 3. SafeMode completely ignores user/themes/.
	ctrlSafe := NewController(Options{
		RootDir: tmp,
		Source:  EmbeddedSource(),
		Cli:     CliOpts{SafeMode: true},
	})
	ctrlSafe.RebuildIfNeeded()
	_, safeScript, _ := ctrlSafe.State()
	if strings.Contains(safeScript, "celadon-v2-marker") || strings.Contains(safeScript, "--ag-celadon-live") {
		t.Errorf("SafeMode must ignore user/themes")
	}
	if chunk, ok := ctrlSafe.ThemeChunkJS("celadon"); ok || chunk != "" {
		t.Errorf("SafeMode must not serve user theme chunk CSS (ok=%v)", ok)
	}
}

func minimalDropInPalette() ThemePalette {
	return ThemePalette{
		Version: PaletteVersion,
		Light: ModePalette{
			Surfaces: PaletteSurfaces{BaseSurfaces: BaseSurfaces{
				Shell:            "#E7EFEA",
				Background:       "#F6FAF7",
				Card:             "#EDF4EF",
				Popover:          "#FBFDFC",
				Secondary:        "#E2EBE5",
				Muted:            "#E9F1EC",
				SidebarSecondary: "#DCE7E0",
				SidebarMuted:     "#E4EEE8",
			}},
			Ink: PaletteInk{
				Foreground:  "#15261F",
				Secondary:   "#344C42",
				Muted:       "#536B60",
				Placeholder: "#6B8278",
			},
			Brand: PaletteBrand{
				Primary:           "#1B6B50",
				PrimaryForeground: "#FFFFFF",
				Accent:            "#1B6B50",
				AccentForeground:  "#FFFFFF",
			},
		},
		Dark: ModePalette{
			Surfaces: PaletteSurfaces{BaseSurfaces: BaseSurfaces{
				Shell:            "#0A100D",
				Background:       "#101915",
				Card:             "#18251F",
				Popover:          "#1D2A25",
				Secondary:        "#22312B",
				Muted:            "#14201B",
				SidebarSecondary: "#1E2C26",
				SidebarMuted:     "#131E19",
			}},
			Ink: PaletteInk{
				Foreground:  "#E8F3EE",
				Secondary:   "#BDD1C8",
				Muted:       "#8EA89D",
				Placeholder: "#718B80",
			},
			Brand: PaletteBrand{
				Primary:           "#67C7A3",
				PrimaryForeground: "#0B1612",
				Accent:            "#67C7A3",
				AccentForeground:  "#0B1612",
			},
		},
	}
}

func TestMinimalUserDropInAndValidationSafetyRails(t *testing.T) {
	// 1. Minimal user drop-in theme (only required fields) must pass ValidatePalette & discover cleanly.
	minPal := minimalDropInPalette()
	if err := ValidatePalette("moss-min", minPal); err != nil {
		t.Fatalf("minimal drop-in palette must pass ValidatePalette cleanly, got: %v", err)
	}

	tmp := t.TempDir()
	userThemesDir := filepath.Join(tmp, "user", "themes")
	writeThemeFolder(t, userThemesDir, "moss-min", map[string]string{
		"theme.json": `{
  "id": "moss-min",
  "name": "Minimal Moss"
}`,
		"palette.json": `{
  "version": 2,
  "light": {
    "base": {
      "surfaces": {
        "shell": "#E7EFEA",
        "background": "#F6FAF7",
        "card": "#EDF4EF",
        "popover": "#FBFDFC",
        "secondary": "#E2EBE5",
        "muted": "#E9F1EC",
        "sidebarSecondary": "#DCE7E0",
        "sidebarMuted": "#E4EEE8"
      },
      "ink": {
        "foreground": "#15261F",
        "secondary": "#344C42",
        "muted": "#536B60",
        "placeholder": "#6B8278"
      },
      "brand": {
        "primary": "#1B6B50",
        "primaryForeground": "#FFFFFF",
        "accent": "#1B6B50",
        "accentForeground": "#FFFFFF"
      }
    }
  },
  "dark": {
    "base": {
      "surfaces": {
        "shell": "#0A100D",
        "background": "#101915",
        "card": "#18251F",
        "popover": "#1D2A25",
        "secondary": "#22312B",
        "muted": "#14201B",
        "sidebarSecondary": "#1E2C26",
        "sidebarMuted": "#131E19"
      },
      "ink": {
        "foreground": "#E8F3EE",
        "secondary": "#BDD1C8",
        "muted": "#8EA89D",
        "placeholder": "#718B80"
      },
      "brand": {
        "primary": "#67C7A3",
        "primaryForeground": "#0B1612",
        "accent": "#67C7A3",
        "accentForeground": "#0B1612"
      }
    }
  }
}`,
	})

	src := EmbeddedSource().WithUserThemes(userThemesDir, false)
	packs, errs := src.DiscoverThemesWithErrors()
	if len(errs) != 0 {
		t.Fatalf("minimal drop-in theme should discover with 0 errors, got: %+v", errs)
	}
	var moss *ThemePack
	for i := range packs {
		if packs[i].Manifest.ID == "moss-min" {
			moss = &packs[i]
			break
		}
	}
	if moss == nil {
		t.Fatal("minimal user drop-in theme moss-min not discovered")
	}
	for _, want := range []string{
		"--ag-dialog-bg:",
		"--ag-ctrl-bg:",
		"--ag-seg-track-bg:",
		"--ag-choice-selected-bg:",
		"--ag-tooltip-bg:",
		"--ag-studio-sw-thumb-bg:",
	} {
		target := moss.HostCSS()
		if strings.HasPrefix(want, "--ag-studio-") {
			target = moss.StudioCSS()
		}
		if !strings.Contains(target, want) {
			t.Errorf("minimal user theme HostCSS missing derived default %q", want)
		}
	}
	assertNoDuplicateDeclsPerBlock(t, "moss-min/host", moss.HostCSS())
	assertNoDuplicateDeclsPerBlock(t, "moss-min/pane", moss.PaneCSS())
	assertNoDuplicateDeclsPerBlock(t, "moss-min/studio", moss.StudioCSS())

	// 2. User drop-in defining explicit new Dialog / Control / Tooltip / Markdown / Studio slots.
	richPal := minimalDropInPalette()
	richPal.Light.Surfaces.DialogBg = "#F5F9F6"
	richPal.Light.Surfaces.DialogSidebar = "#E5EEE8"
	richPal.Light.Surfaces.DialogCard = "#ECF4EE"
	richPal.Light.Surfaces.ControlBg = "#E8F1EB"
	richPal.Light.Surfaces.ControlHoverBg = "#DFEAE3"
	richPal.Light.Surfaces.SegTrack = "#E3EDE7"
	richPal.Light.Surfaces.SegActiveBg = "#FCFEFD"
	richPal.Light.Surfaces.ChoiceBg = "#ECF4EE"
	richPal.Light.Surfaces.ChoiceHoverBg = "#E1ECE5"
	richPal.Light.Surfaces.ChoiceSelectedBg = "#D9ECE2"
	richPal.Light.Surfaces.MenuSelected = "#DCEEE5"
	richPal.Light.Surfaces.TooltipBg = "#FCFEFD"
	richPal.Light.Surfaces.CodeBlockHeader = "rgba(21, 38, 31, 0.045)"
	richPal.Light.Surfaces.SidebarRaised = "#F3F8F5"
	richPal.Light.Surfaces.SidebarRaisedHover = "#FCFEFD"
	richPal.Light.Controls.SegActiveFg = "#15261F"
	richPal.Light.Controls.ChoiceSelectedFg = "#15261F"
	richPal.Light.Controls.SwitchTrackBg = "#D2DFD7"
	richPal.Light.Controls.SwitchThumbBg = "#FFFFFF"
	richPal.Light.Controls.SwitchCheckedBg = "#1B6B50"
	richPal.Light.Controls.SliderTrackBg = "#DCE7E0"
	richPal.Light.Controls.SliderFillBg = "#1B6B50"
	richPal.Light.Controls.FocusBg = "rgba(27, 107, 80, 0.12)"
	richPal.Light.Shadows.Tooltip = "0 8px 20px -6px rgba(21, 38, 31, 0.12)"
	richPal.Light.Shadows.SegActive = "0 1.5px 4px rgba(21, 38, 31, 0.09)"
	richPal.Light.Shadows.ChoiceSelected = "0 3px 10px -4px rgba(27, 107, 80, 0.14)"
	richPal.Light.Markdown.TableHeadWeight = "600"
	richPal.Light.Markdown.TableCellPadding = "0.5em 0.8em"
	richPal.Light.Markdown.TableHeadTransform = "uppercase"
	richPal.Light.Markdown.TableHeadTracking = "0.06em"
	richPal.Light.Markdown.LinkDecorationStyle = "dotted"
	richPal.Light.Markdown.QuoteFont = "Georgia, serif"
	richPal.Light.Markdown.QuoteStyle = "italic"
	richPal.Light.Studio.SwThumbBg = "#FCFEFD"
	richPal.Light.Brand.IconAccent = "rgba(27, 107, 80, 0.92)"

	if err := ValidatePalette("moss-rich", richPal); err != nil {
		t.Fatalf("rich drop-in palette with Dialog/Control slots should pass, got: %v", err)
	}
	rich, resolveErr := ResolveTheme("moss-rich", richPal)
	if resolveErr != nil {
		t.Fatal(resolveErr)
	}
	richCSS := rich.HostTokenCSS()
	for _, want := range []string{
		"--ag-dialog-bg: #F5F9F6;",
		"--ag-dialog-sidebar-bg: #E5EEE8;",
		"--ag-dialog-card-bg: #ECF4EE;",
		"--ag-ctrl-bg: #E8F1EB;",
		"--ag-ctrl-hover-bg: #DFEAE3;",
		"--ag-seg-track-bg: #E3EDE7;",
		"--ag-seg-active-bg: #FCFEFD;",
		"--ag-seg-active-fg: #15261F;",
		"--ag-choice-selected-bg: #D9ECE2;",
		"--ag-choice-selected-fg: #15261F;",
		"--ag-switch-thumb-bg: #FFFFFF;",
		"--ag-focus-bg: rgba(27, 107, 80, 0.12);",
		"--ag-tooltip-bg: #FCFEFD;",
		"--ag-tooltip-shadow: 0 8px 20px -6px rgba(21, 38, 31, 0.12);",
		"--ag-md-th-weight: 600;",
		"--ag-md-link-style: dotted;",
		"--ag-md-quote-style: italic;",
		"--ag-studio-sw-thumb-bg: #FCFEFD;",
	} {
		target := richCSS
		if strings.HasPrefix(want, "--ag-studio-") {
			target = rich.StudioTokenCSS()
		}
		if !strings.Contains(target, want) {
			t.Errorf("rich drop-in compiled CSS missing %q", want)
		}
	}

	// 3. Tier-A safety rails must reject polarity inversions, collapsed surfaces, bad elevation,
	// identical dock states, WCAG failures, RGBA tinted failures, and syntax/external URL injection.
	badCases := []struct {
		name   string
		mutate func(*ThemePalette)
	}{
		{
			name: "light mode dark background polarity inversion",
			mutate: func(p *ThemePalette) {
				p.Light.Surfaces.Background = "#14181D"
				p.Light.Ink.Foreground = "#F5F7FA"
				p.Light.Ink.Secondary = "#CFD6DF"
				p.Light.Ink.Muted = "#9AA4B2"
			},
		},
		{
			name: "dark mode light background polarity inversion",
			mutate: func(p *ThemePalette) {
				p.Dark.Surfaces.Background = "#F6F8FA"
				p.Dark.Ink.Foreground = "#111318"
				p.Dark.Ink.Secondary = "#3B404A"
				p.Dark.Ink.Muted = "#555B67"
			},
		},
		{
			name: "collapsed shell and background",
			mutate: func(p *ThemePalette) {
				p.Light.Surfaces.Shell = p.Light.Surfaces.Background
			},
		},
		{
			name: "collapsed background and card",
			mutate: func(p *ThemePalette) {
				p.Light.Surfaces.Card = "#F5FAF7"
			},
		},
		{
			name: "collapsed background and secondary",
			mutate: func(p *ThemePalette) {
				p.Dark.Surfaces.Secondary = p.Dark.Surfaces.Background
			},
		},
		{
			name: "collapsed sidebarMuted and sidebarSecondary",
			mutate: func(p *ThemePalette) {
				p.Dark.Surfaces.SidebarMuted = p.Dark.Surfaces.SidebarSecondary
			},
		},
		{
			name: "floating popover sinks below card",
			mutate: func(p *ThemePalette) {
				p.Light.Surfaces.Popover = "#DCE6E0"
			},
		},
		{
			name: "floating menuBg RGBA sinks below card",
			mutate: func(p *ThemePalette) {
				p.Light.Surfaces.MenuBg = "rgba(180, 195, 188, 0.90)"
			},
		},
		{
			name: "floating dock.ttBg sinks below card",
			mutate: func(p *ThemePalette) {
				p.Dark.Dock.TtBg = "#14201B"
			},
		},
		{
			name: "identical dock rowHoverBg and rowActiveBg",
			mutate: func(p *ThemePalette) {
				p.Dark.Dock.RowHoverBg = "#22362D"
				p.Dark.Dock.RowActiveBg = "#22362D"
			},
		},
		{
			name: "equivalent hex and rgb dock pillHoverBg/pillActiveBg",
			mutate: func(p *ThemePalette) {
				p.Dark.Dock.PillHoverBg = "#22362D"
				p.Dark.Dock.PillActiveBg = "rgb(34, 54, 45)"
			},
		},
		{
			name: "unreadable ink.secondary on choiceSelectedBg",
			mutate: func(p *ThemePalette) {
				p.Light.Surfaces.ChoiceSelectedBg = "#4A665C"
			},
		},
		{
			name: "unreadable ink.muted below 3.0",
			mutate: func(p *ThemePalette) {
				p.Light.Ink.Muted = "#B8C7C0"
			},
		},
		{
			name: "low-contrast RGBA brand.iconAccent",
			mutate: func(p *ThemePalette) {
				p.Light.Brand.IconAccent = "rgba(27, 107, 80, 0.25)"
			},
		},
		{
			name: "low-contrast telemetry.resp vs dock.cardBg",
			mutate: func(p *ThemePalette) {
				p.Light.Dock.CardBg = "#F6FAF7"
				p.Light.Telemetry.Resp = "#BFD4C9"
			},
		},
		{
			name: "RGBA checkTinted fails on translucent dock.ttBg",
			mutate: func(p *ThemePalette) {
				p.Light.Dock.TtBg = "rgba(255, 255, 255, 0.92)"
				p.Light.Brand.Warning = "#D4A73A"
			},
		},
		{
			name: "external URL in new open slot",
			mutate: func(p *ThemePalette) {
				p.Light.Surfaces.DialogBg = `url("https://evil.example/bg.png")`
			},
		},
		{
			name: "disallowed CSS syntax injection in new open slot",
			mutate: func(p *ThemePalette) {
				p.Light.Controls.FocusBg = "red; body { display: none }"
			},
		},
	}

	for _, tc := range badCases {
		p := minimalDropInPalette()
		tc.mutate(&p)
		if err := ValidatePalette("bad-case", p); err == nil {
			t.Errorf("case %q: expected ValidatePalette error, got nil", tc.name)
		}
	}
}
