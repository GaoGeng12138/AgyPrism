package bundle

import (
	"encoding/json"
	"html"
	"regexp"
	"strings"
	"sync"

	agyprism "github.com/GaoGeng12138/AgyPrism"
)

var (
	paneStyles       = []string{"styles/30-telemetry.css", "pane/dock.css", "pane/pane.css"}
	paneScripts      = []string{"runtime/45-telemetry-render.js", "pane/dock-render.js", "pane/pane.js"}
	paneAssets       = append(append([]string{}, paneStyles...), paneScripts...)
	studioStyles     = []string{"studio/00-tokens.css", "studio/10-gallery.css", "studio/20-settings.css"}
	studioMCPScripts = []string{
		"studio/mcp-app-sdk.js",
		"runtime/23-live-scene-gl.js",
		"studio/00-state.js",
		"studio/10-scene-engine.js",
		"studio/15-theme-sync.js",
		"studio/20-dom.js",
		"studio/30-gallery.js",
		"studio/40-settings.js",
		"studio/50-boot.js",
	}
	studioMCPAssets = append(append([]string{}, studioStyles...), studioMCPScripts...)
)

type PanePage struct {
	src  Source
	mu   sync.RWMutex
	sig  string
	page []byte
}

func NewPanePage(src Source) *PanePage { return &PanePage{src: src} }

func (p *PanePage) Bytes() []byte {
	if p.src.Dir == "" {
		p.mu.RLock()
		if p.page != nil {
			page := p.page
			p.mu.RUnlock()
			return page
		}
		p.mu.RUnlock()
	}
	sig := p.src.sig(paneAssets)
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.page == nil || sig != p.sig {
		p.page = buildHTMLPage(p.src, "用量统计", "", "", "", "", paneStyles, paneScripts)
		p.sig = sig
	}
	return p.page
}

type StudioPage struct {
	src     Source
	mu      sync.RWMutex
	mcpSig  string
	mcpPage []byte
}

func NewStudioPage(src Source) *StudioPage { return &StudioPage{src: src} }

func studioSigFiles(src Source, base []string) []string {
	if src.Dir == "" {
		return base
	}
	themeFiles := src.listThemeFiles()
	out := make([]string, 0, len(base)+len(themeFiles))
	out = append(out, base...)
	for _, f := range themeFiles {
		if strings.HasSuffix(f, "/hook.js") || strings.HasSuffix(f, "/palette.json") {
			out = append(out, f)
		}
	}
	return out
}

var bareFontSansRe = regexp.MustCompile(`var\(\s*--font-sans\s*\)`)

func normalizePreviewFontDisplay(raw string) string {
	v := strings.TrimSpace(raw)
	if v == "" {
		return ""
	}
	return bareFontSansRe.ReplaceAllString(v, "var(--font-sans, var(--st-font-sans))")
}

// stripInsetShadows removes inset box-shadow layers so thick host inset rings
// do not crowd the miniature 15x15px Studio preview send button.
func stripInsetShadows(raw string) string {
	v := strings.TrimSpace(raw)
	if v == "" || strings.EqualFold(v, "none") {
		return v
	}
	var kept []string
	depth := 0
	start := 0
	flush := func(seg string) {
		part := strings.TrimSpace(seg)
		if part == "" {
			return
		}
		low := strings.ToLower(part)
		if low == "inset" || strings.HasPrefix(low, "inset ") || strings.HasPrefix(low, "inset\t") ||
			strings.HasSuffix(low, " inset") || strings.HasSuffix(low, "\tinset") {
			return
		}
		kept = append(kept, part)
	}
	for i := 0; i < len(v); i++ {
		switch v[i] {
		case '(':
			depth++
		case ')':
			if depth > 0 {
				depth--
			}
		case ',':
			if depth == 0 {
				flush(v[start:i])
				start = i + 1
			}
		}
	}
	flush(v[start:])
	return strings.Join(kept, ", ")
}

// Only immutable built-in factories can be embedded in the cached bootstrap.
// User factories arrive over the app-only connection after checking permissions.
func compileStudioSceneHooksFromPacks(packs []ThemePack) string {
	var builtin []ThemePack
	versions := map[string]string{}
	for _, p := range packs {
		m := p.Manifest
		if m.Source == "builtin" && m.HasScene {
			builtin = append(builtin, p)
			versions[m.ID] = m.Source + ":" + m.HookRevision
		}
	}
	raw, _ := json.Marshal(versions)
	return "var THEME_HOOKS=Object.create(null);\n" + compileThemeHooks(builtin) + "window.__AG_STUDIO_SCENE_HOOKS__=THEME_HOOKS;\nconst studioHookKeys=Object.assign(Object.create(null)," + string(raw) + ");\n"
}

func (p *StudioPage) MCPBytes() []byte {
	return p.MCPBytesWithSource(p.src)
}

func (p *StudioPage) MCPBytesWithSource(src Source) []byte {
	return p.MCPBytesWithSnapshot(src, nil, "")
}

// MCPBytesWithSnapshot builds or returns the cached Studio MCP HTML page, reusing pre-discovered
// theme packs and preview tokens when supplied so callers avoid duplicate disk scans.
func (p *StudioPage) MCPBytesWithSnapshot(src Source, packs []ThemePack, previewCSS string) []byte {
	if src.FS == nil {
		src = p.src
	}
	if src.isEmbeddedThemesOnly() {
		p.mu.RLock()
		if p.mcpPage != nil && p.mcpSig == "embedded" {
			page := p.mcpPage
			p.mu.RUnlock()
			return page
		}
		p.mu.RUnlock()
	}
	sig := src.sig(studioSigFiles(src, studioMCPAssets))
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.mcpPage == nil || sig != p.mcpSig {
		if packs == nil {
			packs = src.DiscoverThemes()
		}
		if previewCSS == "" {
			previewCSS = CompileStudioPreviewTokensFromPacks(packs)
		}
		extraMeta := "<meta name=\"ag-studio-transport\" content=\"mcp-app\">\n" +
			"<meta name=\"ag-version\" content=\"" + html.EscapeString(agyprism.Version) + "\">\n"
		p.mcpPage = buildHTMLPage(
			src,
			"AgyPrism Studio",
			extraMeta,
			"ag-studio-preview-tokens",
			previewCSS,
			compileStudioSceneHooksFromPacks(packs),
			studioStyles,
			studioMCPScripts,
		)
		p.mcpSig = sig
	}
	return p.mcpPage
}

func buildHTMLPage(src Source, title, extraMeta, extraStyleID, extraStyle, preambleScript string, styles, scripts []string) []byte {
	var b strings.Builder
	b.WriteString("<!doctype html>\n<html lang=\"zh-CN\" data-ag-page-type=\"plugin\">\n<head>\n<meta charset=\"utf-8\">\n" +
		"<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n" +
		"<meta name=\"color-scheme\" content=\"light dark\">\n" + extraMeta + "<title>" + title + "</title>\n<style>\n")
	for _, name := range styles {
		if css := src.read(name); css != "" {
			b.WriteString(inertIn(css, inertStyleRe))
			b.WriteString("\n")
		}
	}
	if extraStyleID == "" && extraStyle != "" {
		b.WriteString(inertIn(extraStyle, inertStyleRe))
		b.WriteString("\n")
	}
	b.WriteString("</style>\n")
	if extraStyleID != "" {
		b.WriteString("<style id=\"" + html.EscapeString(extraStyleID) + "\">\n")
		if extraStyle != "" {
			b.WriteString(inertIn(extraStyle, inertStyleRe))
			b.WriteString("\n")
		}
		b.WriteString("</style>\n")
	}
	// Keep mode/theme bootstrap inside the single <script> tag to satisfy strict single-tag escaping tests.
	b.WriteString("</head>\n<body>\n<script>\n(function () {\n" +
		"try{var _sp=new URLSearchParams(window.location.search||''),_m=_sp.get('mode'),_t=_sp.get('theme');" +
		"if(_m!=='dark'&&_m!=='light')_m=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';" +
		"document.documentElement.setAttribute('data-ag-theme-mode',_m);document.documentElement.style.colorScheme=_m;" +
		"if(document.body)document.body.classList.toggle('dark',_m==='dark');" +
		"if(_t&&/^[a-zA-Z0-9_-]+$/.test(_t))document.documentElement.setAttribute('data-ag-theme',_t);}catch(_e){}\n")
	if preambleScript != "" {
		b.WriteString(inertIn(preambleScript, inertScriptRe))
		b.WriteString("\n")
	}
	for _, name := range scripts {
		if js := src.read(name); js != "" {
			b.WriteString(inertIn(js, inertScriptRe))
			b.WriteString("\n")
		}
	}
	b.WriteString("})();\n</script>\n</body>\n</html>\n")
	return []byte(b.String())
}

var (
	inertStyleRe  = regexp.MustCompile(`(?i)</style`)
	inertScriptRe = regexp.MustCompile(`(?i)</script`)
)

// Escape closing tags case-insensitively so inlined JS/CSS cannot terminate the enclosing element.
func inertIn(s string, re *regexp.Regexp) string {
	return re.ReplaceAllStringFunc(s, func(match string) string {
		return "<\\/" + match[2:]
	})
}
