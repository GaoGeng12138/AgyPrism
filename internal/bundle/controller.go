package bundle

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	agyprism "github.com/GaoGeng12138/AgyPrism"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

type Options struct {
	RootDir  string
	Source   Source
	Cli      CliOpts
	SidePane bool
}

type bootPayloadWire struct {
	DockRevisions      json.RawMessage                  `json:"dockRevisions,omitempty"`
	Version            string                           `json:"version"`
	Platform           string                           `json:"platform"`
	Enabled            bool                             `json:"enabled"`
	Theme              string                           `json:"theme"`
	Themes             json.RawMessage                  `json:"themes,omitempty"`
	ThemeTokensCSS     json.RawMessage                  `json:"themeTokensCss,omitempty"`
	ThemeCraftCSS      json.RawMessage                  `json:"themeCraftCss,omitempty"`
	Preset             string                           `json:"preset"`
	TelemetryLayout    string                           `json:"telemetryLayout"`
	TelemetryCacheMode string                           `json:"telemetryCacheMode"`
	DynamicBackground  bool                             `json:"dynamicBackground"`
	SceneResolution    string                           `json:"sceneResolution"`
	SceneQuality       string                           `json:"sceneQuality"`
	ThemeSettings      map[string]ThemeBackdropOverride `json:"themeSettings,omitempty"`
	Typography         TypographyConfig                 `json:"typography,omitempty"`
	PrivacyMode        string                           `json:"privacyMode,omitempty"`
	TaskNotifySound    bool                             `json:"taskNotifySound"`
	TaskNotifyDesktop  bool                             `json:"taskNotifyDesktop"`
	SendEffect         bool                             `json:"sendEffect"`
	IntroAnimation     bool                             `json:"introAnimation"`
	AdaptivePower      bool                             `json:"adaptivePower"`
	AutoTheme          AutoThemeConfig                  `json:"autoTheme,omitempty"`
	Prompts            []PromptTemplate                 `json:"prompts,omitempty"`
	CSSText            string                           `json:"cssText"`
	CustomCSS          string                           `json:"customCss"`
	ThemeVars          map[string]any                   `json:"themeVars"`
	I18nDict           json.RawMessage                  `json:"i18nDict"`
	Modules            map[string]any                   `json:"modules"`
	Selectors          map[string]any                   `json:"selectors"`
	UserConfig         bootUserConfig                   `json:"userConfig"`
	CustomJS           string                           `json:"customJs"`
	SidePane           bool                             `json:"sidePane"`
	EphemeralLease     bool                             `json:"ephemeralLease,omitempty"`
}

type lazyScriptPlan struct {
	baseTemplate string
	hooksCode    string
	boot         bootPayloadWire
}

type stageBuildState struct {
	swarmPlan      *lazyScriptPlan
	baseTemplate   string
	baseBoot       bootPayloadWire
	installedTheme bool
	activePack     *ThemePack
}

func assembleScript(plan *lazyScriptPlan) string {
	if plan == nil {
		return ""
	}
	bootJSON, err := shared.MarshalNoEscape(plan.boot)
	if err != nil {
		bootJSON = []byte("{}")
	}
	tpl := plan.baseTemplate
	hookIdx := strings.Index(tpl, hooksPlaceholder)
	bootIdx := strings.LastIndex(tpl, placeholder)
	var b strings.Builder
	b.Grow(len(tpl) + len(plan.hooksCode) + len(bootJSON) + 8)
	pos := 0
	if hookIdx >= 0 && (bootIdx < 0 || hookIdx < bootIdx) {
		b.WriteString(tpl[:hookIdx])
		b.WriteString(plan.hooksCode)
		pos = hookIdx + len(hooksPlaceholder)
	}
	if bootIdx >= pos {
		b.WriteString(tpl[pos:bootIdx])
		b.WriteString("})(")
		b.Write(bootJSON)
		b.WriteString(");")
		pos = bootIdx + len(placeholder)
	}
	b.WriteString(tpl[pos:])
	return b.String()
}

type Controller struct {
	dockUpdateJS string
	rebuildMu    sync.Mutex
	opts         Options

	mu               sync.RWMutex
	sig              string
	hasBuilt         bool
	scriptBuilt      bool
	scriptPlan       *lazyScriptPlan
	stage            *stageBuildState
	newDocShimBuilt  bool
	newDocShim       string
	activeHostBuilt  bool
	activeHostScript string
	swarmBuilt       bool
	swarmScript      string
	cachedCoreKey    string
	cachedBaseCSS    string
	cachedBaseTpl    string
	activeThemes     map[string]ThemePack
	script           string
	patchVersion     string
	activeConfig     ActiveConfig
	explicitPreset   string
}

const (
	PresetLight   = "light"
	PresetDark    = "dark"
	DefaultTheme  = "washi"
	FallbackTheme = "classic"
)

func NormalizePreset(raw string) string {
	if strings.TrimSpace(raw) == PresetDark {
		return PresetDark
	}
	return PresetLight
}

func NewController(opts Options) *Controller {
	c := &Controller{opts: opts}
	c.activeConfig = ActiveConfig{
		Enabled:              true,
		Channel:              "auto",
		Theme:                DefaultTheme,
		Preset:               PresetLight,
		TelemetryLayout:      "compact",
		TelemetryCacheMode:   "session",
		DynamicBackground:    true,
		SceneResolution:      DefaultSceneResolution,
		SceneQuality:         DefaultSceneQuality,
		ThemeSettings:        map[string]ThemeBackdropOverride{},
		TaskNotifySound:      true,
		TaskNotifyDesktop:    true,
		SendEffect:           true,
		AdaptivePower:        true,
		AutoTheme:            AutoThemeConfig{DayStartHour: 7, NightStartHour: 19, LateNightStartHour: 23},
		Prompts:              DefaultPromptTemplates(),
		AutoRelaunch:         DefaultAutoRelaunch,
		ContextLimit:         "auto",
		FallbackContextLimit: 256000,
		Modules:              defaultModules(),
		ThemeVars:            map[string]any{},
		Selectors:            map[string]any{},
		AllowedOrigins:       shared.DefaultAllowedOrigins,
	}
	return c
}

func defaultModules() map[string]any {
	m := map[string]any{}
	for _, k := range ModuleKeys {
		m[k] = true
	}
	return m
}

func (c *Controller) UserDir() string { return filepath.Join(c.opts.RootDir, "user") }

// HostInjection binds the rendered script to its own version and Dock lookup.
// A rebuild during CDP evaluation must not acknowledge a newer Dock update.
type HostInjection struct {
	Config                        ActiveConfig
	Script, Version, DockUpdateJS string
}

// hostInjectionLocked reads all fields of one publication under c.mu.
func (c *Controller) hostInjectionLocked(full bool) HostInjection {
	script := c.activeHostScript
	if full {
		script = c.script
	}
	return HostInjection{Config: c.activeConfig, Script: script, Version: c.patchVersion, DockUpdateJS: c.dockUpdateJS}
}

func (c *Controller) HostInjection(full bool) HostInjection {
	c.mu.RLock()
	built := c.hasBuilt
	if (full && c.scriptBuilt) || (!full && c.activeHostBuilt) {
		host := c.hostInjectionLocked(full)
		c.mu.RUnlock()
		return host
	}
	c.mu.RUnlock()
	if !built {
		c.RebuildIfNeeded()
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if full {
		if !c.scriptBuilt && c.scriptPlan != nil {
			c.script = assembleScript(c.scriptPlan)
			c.scriptBuilt = true
			c.scriptPlan = nil
		}
	} else if !c.activeHostBuilt {
		c.activeHostScript = buildActiveHostScript(c.activeConfig, c.stage)
		c.activeHostBuilt = true
	}
	return c.hostInjectionLocked(full)
}

func (c *Controller) State() (ActiveConfig, string, string) {
	host := c.HostInjection(true)
	return host.Config, host.Script, host.Version
}

func (c *Controller) ConfigAndVersion(swarm bool) (ActiveConfig, string) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if swarm && c.stage != nil {
		return c.activeConfig, c.stage.swarmPlan.boot.Version
	}
	return c.activeConfig, c.patchVersion
}

func (c *Controller) Config() ActiveConfig {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.activeConfig
}

func (c *Controller) PatchVersion() string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.patchVersion
}

// NewDocShim returns a lightweight (~4-10 KB) FOUC-prevention script for Page.addScriptToEvaluateOnNewDocument.
func (c *Controller) NewDocShim() string {
	c.mu.RLock()
	built := c.hasBuilt
	if built && c.newDocShimBuilt {
		s := c.newDocShim
		c.mu.RUnlock()
		return s
	}
	c.mu.RUnlock()
	if !built {
		c.RebuildIfNeeded()
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if c.newDocShimBuilt {
		return c.newDocShim
	}
	c.newDocShim = buildNewDocShim(c.activeConfig, c.stage)
	c.newDocShimBuilt = true
	return c.newDocShim
}

// ActiveHostScript returns the full host runtime carrying ONLY the active theme's CSS and hook.
func (c *Controller) ActiveHostScript() string {
	return c.HostInjection(false).Script
}

// SwarmScript returns the Swarm Lite bundle (00-head + 20-theme-sync + 90-tail + 00-base.css + active TokenCSS).
func (c *Controller) SwarmScript() string {
	c.mu.RLock()
	built := c.hasBuilt
	if built && c.swarmBuilt {
		s := c.swarmScript
		c.mu.RUnlock()
		return s
	}
	c.mu.RUnlock()
	if !built {
		c.RebuildIfNeeded()
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if c.swarmBuilt {
		return c.swarmScript
	}
	c.swarmScript = assembleScript(c.stage.swarmPlan)
	c.swarmBuilt = true
	return c.swarmScript
}

// TeardownScript returns a compact script that runs 00-head.js with enabled=false to restore the host UI.
func (c *Controller) TeardownScript() string {
	head := c.opts.Source.read("runtime/00-head.js")
	if strings.TrimSpace(head) == "" {
		return ""
	}
	ver := c.PatchVersion()
	if ver == "" {
		ver = agyprism.Version
	}
	bootJSON, err := shared.MarshalNoEscape(map[string]any{
		"version": ver,
		"enabled": false,
	})
	if err != nil {
		bootJSON = []byte(`{"enabled":false}`)
	}
	return head + "\n})(" + string(bootJSON) + ");\n"
}

func (c *Controller) UserThemesDir() string { return filepath.Join(c.UserDir(), "themes") }

// DockUpdateJS is small and deterministic, so unchanged notifications can be skipped.
func (c *Controller) DockUpdateJS() string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.dockUpdateJS
}

// PublishedTheme serves Dock from the same snapshot as the two lazy chunk APIs.
func (c *Controller) PublishedTheme(id string) (ThemePack, string, bool) {
	c.mu.RLock()
	built := c.hasBuilt
	c.mu.RUnlock()
	if !built {
		c.RebuildIfNeeded()
	}
	c.mu.RLock()
	defer c.mu.RUnlock()
	if !c.activeConfig.Enabled {
		return ThemePack{}, "", false
	}
	if id == "" {
		id = c.activeConfig.Theme
	}
	pack, ok := c.activeThemes[id]
	if !ok {
		// A Dock request can outlive its theme. Resolve the fallback and its
		// revision under the same publication lock, before the host rebinds.
		pack, ok = c.activeThemes[FallbackTheme]
		if !ok {
			pack, ok = c.activeThemes[c.activeConfig.Theme]
		}
	}
	return pack, c.explicitPreset, ok
}

// Lazy chunks must belong to the manifest published with the active patch.
// Never reopen a theme folder here: a save may be in progress.
func (c *Controller) activeTheme(id string) (ThemePack, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	p, ok := c.activeThemes[id]
	return p, ok
}

// ThemeChunkJS builds a lazy theme-push snippet calling window.__ag_load_theme_chunk for host windows.
func (c *Controller) ThemeChunkJS(themeID string) (string, bool) {
	pack, ok := c.activeTheme(themeID)
	if !ok {
		return "", false
	}
	idJSON, _ := shared.MarshalNoEscape(pack.Manifest.ID)
	tokJSON, _ := shared.MarshalNoEscape(pack.HostTokenCSS())
	craftJSON, _ := shared.MarshalNoEscape(pack.CraftCSS())
	var b strings.Builder
	b.WriteString("(function(){if(typeof window.__ag_load_theme_chunk!=='function')return false;return !!window.__ag_load_theme_chunk(")
	b.Write(idJSON)
	b.WriteString(",{revision:")
	revJSON, _ := json.Marshal(pack.HostRevision)
	b.Write(revJSON)
	b.WriteString(",tokensCss:")
	b.Write(tokJSON)
	b.WriteString(",craftCss:")
	b.Write(craftJSON)
	if body := strings.TrimSpace(pack.HookJS); body != "" {
		b.WriteString(",hookFn:")
		b.WriteString(themeHookFactory(pack.HookJS))
	} else {
		b.WriteString(",hookFn:null")
	}
	b.WriteString("});})();")
	return b.String(), true
}

// ThemeTokenChunkJS builds a token-only lazy theme-push snippet for Swarm Lite iframes.
func (c *Controller) ThemeTokenChunkJS(themeID string) (string, bool) {
	pack, ok := c.activeTheme(themeID)
	if !ok {
		return "", false
	}
	idJSON, _ := shared.MarshalNoEscape(pack.Manifest.ID)
	tokJSON, _ := shared.MarshalNoEscape(pack.SwarmCSS())
	var b strings.Builder
	b.WriteString("(function(){if(typeof window.__ag_load_theme_chunk!=='function')return false;return !!window.__ag_load_theme_chunk(")
	b.Write(idJSON)
	b.WriteString(",{revision:")
	revJSON, _ := json.Marshal(pack.SwarmRevision)
	b.Write(revJSON)
	b.WriteString(",tokensCss:")
	b.Write(tokJSON)
	b.WriteString("});})();")
	return b.String(), true
}

const swarmLiteBaseCSS = `html[data-ag-theme]:not([data-ag-native-theme="active"]) ::-webkit-scrollbar {
  width: var(--ag-scrollbar-size, 6px);
  height: var(--ag-scrollbar-size, 6px);
}
html[data-ag-theme]:not([data-ag-native-theme="active"]) ::-webkit-scrollbar-track,
html[data-ag-theme]:not([data-ag-native-theme="active"]) ::-webkit-scrollbar-corner {
  background: transparent;
}
html[data-ag-theme]:not([data-ag-native-theme="active"]) ::-webkit-scrollbar-thumb {
  background-color: var(--ag-scrollbar-thumb, rgba(128, 128, 128, 0.28));
  border-radius: var(--ag-scrollbar-radius, 999px);
  border: 1px solid transparent;
  background-clip: padding-box;
}
html[data-ag-theme]:not([data-ag-native-theme="active"]) ::-webkit-scrollbar-thumb:hover {
  background-color: var(--ag-scrollbar-thumb-hover, rgba(128, 128, 128, 0.44));
}
html[data-ag-theme]:not([data-ag-native-theme="active"]) ::-webkit-scrollbar-thumb:active {
  background-color: var(--ag-scrollbar-thumb-active, var(--ag-scrollbar-thumb-hover, rgba(128, 128, 128, 0.44)));
}
html[data-ag-theme]:not([data-ag-native-theme="active"]) ::selection {
  background-color: var(--editor-selection-background);
}`

func buildNewDocShim(cfg ActiveConfig, st *stageBuildState) string {
	if !cfg.Enabled {
		return ""
	}
	platJSON, _ := shared.MarshalNoEscape(shared.Platform())
	themeOn := cfg.ModuleOn("theme") && cfg.Theme != "" && (st == nil || st.installedTheme)
	yieldOn := cfg.ModuleOn("nativeThemeYield")
	themeIDJSON, _ := shared.MarshalNoEscape(cfg.Theme)
	presetJSON, _ := shared.MarshalNoEscape(cfg.Preset)
	dynVal := "off"
	if cfg.DynamicBackground {
		dynVal = "on"
	}
	dynJSON, _ := shared.MarshalNoEscape(dynVal)
	resJSON, _ := shared.MarshalNoEscape(ResolveSceneResolution(cfg.SceneResolution))
	qualJSON, _ := shared.MarshalNoEscape(ResolveSceneQuality(cfg.SceneQuality))
	tokenCSS := ""
	if themeOn && st != nil && st.activePack != nil {
		tokenCSS = st.activePack.HostTokenCSS()
	}
	tokJSON, _ := shared.MarshalNoEscape(tokenCSS)

	var b strings.Builder
	b.Grow(len(tokJSON) + 1600)
	b.WriteString("(()=>{if(window.top!==window)return;const r=document.documentElement;if(!r)return;r.setAttribute('data-ag-os',")
	b.Write(platJSON)
	b.WriteString(");")
	if themeOn {
		b.WriteString("let yieldActive=false;")
		if yieldOn {
			b.WriteString("try{const bd=document.body;const h=e=>!!(e&&((e.getAttribute('data-plugin-theme')||'').trim()||(e.getAttribute('data-custom-theme')||'').trim()));")
			b.WriteString("if(h(r)||h(bd)||(typeof document.querySelector==='function'&&document.querySelector('style[data-plugin-theme], style[data-ag-official-theme]'))){yieldActive=true;r.setAttribute('data-ag-native-theme','active');}}catch(e){}")
		}
		b.WriteString("if(!yieldActive){let m=")
		b.Write(presetJSON)
		b.WriteString(";try{const c=r.classList,cs=(r.style&&r.style.colorScheme)||'';if(c&&(c.contains('dark')||c.contains('theme-dark')||c.contains('dark-theme')))m='dark';")
		b.WriteString("else if(c&&(c.contains('light')||c.contains('theme-light')||c.contains('light-theme')))m='light';")
		b.WriteString("else if(r.getAttribute('data-theme')==='dark')m='dark';else if(r.getAttribute('data-theme')==='light')m='light';")
		b.WriteString("else if(cs==='dark'||cs==='light')m=cs;")
		b.WriteString("else{const s=Storage.prototype.getItem.call(localStorage,'theme-mode');if(s==='dark'||s==='light')m=s;")
		b.WriteString("else if(s==='system'||s==='auto')m=(typeof window.matchMedia==='function'&&window.matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light';")
		b.WriteString("else if(typeof window.matchMedia==='function'&&window.matchMedia('(prefers-color-scheme: dark)').matches)m='dark';}}catch(e){}")
		b.WriteString("r.setAttribute('data-ag-theme',")
		b.Write(themeIDJSON)
		b.WriteString(");r.setAttribute('data-ag-theme-mode',m);r.setAttribute('data-ag-preset',m);r.setAttribute('data-ag-dynamic-bg',")
		b.Write(dynJSON)
		b.WriteString(");r.setAttribute('data-ag-scene-res',")
		b.Write(resJSON)
		b.WriteString(");r.setAttribute('data-ag-scene-quality',")
		b.Write(qualJSON)
		b.WriteString(");const css=")
		b.Write(tokJSON)
		b.WriteString(";if(css){if(typeof CSSStyleSheet==='function'&&Array.isArray(document.adoptedStyleSheets)&&typeof CSSStyleSheet.prototype.replaceSync==='function'){try{")
		b.WriteString("const sm=window.__ag_style_sheets||(window.__ag_style_sheets=Object.create(null));let sh=sm['ag-theme-tokens'];")
		b.WriteString("if(!sh){sh=new CSSStyleSheet();sh.__ag_slot_id='ag-theme-tokens';sm['ag-theme-tokens']=sh;}sh.replaceSync(css);sh.__ag_css_text=css;")
		b.WriteString("if(document.adoptedStyleSheets.indexOf(sh)===-1)document.adoptedStyleSheets=document.adoptedStyleSheets.concat([sh]);}catch(e){}}")
		b.WriteString("else{try{let el=document.getElementById('ag-theme-tokens');if(!el){el=document.createElement('style');el.id='ag-theme-tokens';(document.head||r).appendChild(el);}el.textContent=css;}catch(e){}}}}")
	}
	b.WriteString("try{if(typeof window.__agRequestBoot==='function')window.__agRequestBoot('host');}catch(e){}})();")
	return b.String()
}

func buildActiveHostScript(cfg ActiveConfig, st *stageBuildState) string {
	if st == nil {
		return ""
	}
	boot := st.baseBoot
	hooksCode := ""
	if cfg.ModuleOn("theme") && st.activePack != nil {
		tokRaw, _ := shared.MarshalNoEscape(map[string]string{st.activePack.Manifest.ID: st.activePack.HostTokenCSS()})
		craftRaw, _ := shared.MarshalNoEscape(map[string]string{st.activePack.Manifest.ID: st.activePack.CraftCSS()})
		boot.ThemeTokensCSS = json.RawMessage(tokRaw)
		boot.ThemeCraftCSS = json.RawMessage(craftRaw)
		hooksCode = compileThemeHooks([]ThemePack{*st.activePack})
	} else {
		boot.ThemeTokensCSS = nil
		boot.ThemeCraftCSS = nil
	}
	return assembleScript(&lazyScriptPlan{
		baseTemplate: st.baseTemplate,
		hooksCode:    hooksCode,
		boot:         boot,
	})
}

// Freeze the Swarm template alongside the host snapshot. Its patch version
// excludes host-only CSS, artwork, hook source and live preferences.
func buildSwarmPlan(src Source, cfg ActiveConfig, st *stageBuildState, manifests json.RawMessage) *lazyScriptPlan {
	parts := make([]string, 0, 3)
	for _, f := range []string{"runtime/00-head.js", "runtime/20-theme-sync.js", "runtime/90-tail.js"} {
		if f == "runtime/20-theme-sync.js" && !st.installedTheme {
			continue
		}
		if body := src.read(f); body != "" {
			parts = append(parts, body)
		}
	}
	tpl := strings.Join(parts, "\n")

	baseCSS := ""
	var tokensRaw json.RawMessage
	if cfg.ModuleOn("theme") && st.installedTheme {
		baseCSS = joinCSS(src.read("styles/00-base.css"), swarmLiteBaseCSS)
		if st.activePack != nil {
			raw, _ := shared.MarshalNoEscape(map[string]string{st.activePack.Manifest.ID: st.activePack.SwarmCSS()})
			tokensRaw = json.RawMessage(raw)
		}
	}

	swarmMods := map[string]any{
		"theme":         cfg.ModuleOn("theme") && st.installedTheme,
		"i18n":          false,
		"metrics":       false,
		"zoomShortcuts": false,
		"customCss":     cfg.ModuleOn("customCss"),
		"customJs":      false,
	}
	if v, ok := cfg.Modules["nativeThemeYield"]; ok {
		swarmMods["nativeThemeYield"] = v
	}

	sceneRes := ResolveSceneResolution(cfg.SceneResolution)
	boot := bootPayloadWire{
		Platform:           st.baseBoot.Platform,
		Enabled:            cfg.Enabled,
		Theme:              cfg.Theme,
		Themes:             manifests,
		ThemeTokensCSS:     tokensRaw,
		Preset:             cfg.Preset,
		TelemetryLayout:    cfg.TelemetryLayout,
		TelemetryCacheMode: cfg.TelemetryCacheMode,
		DynamicBackground:  false,
		SceneResolution:    sceneRes,
		SceneQuality:       cfg.SceneQuality,
		Typography:         cfg.Typography,
		CSSText:            baseCSS,
		CustomCSS:          st.baseBoot.CustomCSS,
		ThemeVars:          cfg.ThemeVars,
		I18nDict:           json.RawMessage("{}"),
		Modules:            swarmMods,
		Selectors:          map[string]any{},
		UserConfig: bootUserConfig{
			Enabled: cfg.Enabled, Channel: cfg.Channel, Theme: cfg.Theme, Preset: cfg.Preset,
			TelemetryLayout: cfg.TelemetryLayout, TelemetryCacheMode: cfg.TelemetryCacheMode,
			DynamicBackground: false, SceneResolution: sceneRes, SceneQuality: cfg.SceneQuality,
			Typography:   cfg.Typography,
			ContextLimit: cfg.ContextLimit,
			Modules:      swarmMods, ThemeVars: cfg.ThemeVars,
		},
		SidePane: false,
	}
	structural, _ := json.Marshal([]any{cfg.Enabled, cfg.Channel, cfg.Preset, swarmMods, cfg.ThemeVars})
	boot.Version = agyprism.Version + "-swarm-" + contentRevision(tpl, baseCSS, boot.CustomCSS, string(manifests), string(structural))
	return &lazyScriptPlan{baseTemplate: tpl, boot: boot}
}

type bootPayload struct {
	Version            string                           `json:"version"`
	Platform           string                           `json:"platform"`
	Enabled            bool                             `json:"enabled"`
	Theme              string                           `json:"theme"`
	Themes             []ThemeManifest                  `json:"themes,omitempty"`
	ThemeTokensCSS     map[string]string                `json:"themeTokensCss,omitempty"`
	ThemeCraftCSS      map[string]string                `json:"themeCraftCss,omitempty"`
	Preset             string                           `json:"preset"`
	TelemetryLayout    string                           `json:"telemetryLayout"`
	TelemetryCacheMode string                           `json:"telemetryCacheMode"`
	DynamicBackground  bool                             `json:"dynamicBackground"`
	SceneResolution    string                           `json:"sceneResolution"`
	SceneQuality       string                           `json:"sceneQuality"`
	ThemeSettings      map[string]ThemeBackdropOverride `json:"themeSettings,omitempty"`
	Typography         TypographyConfig                 `json:"typography,omitempty"`
	PrivacyMode        string                           `json:"privacyMode,omitempty"`
	TaskNotifySound    bool                             `json:"taskNotifySound"`
	TaskNotifyDesktop  bool                             `json:"taskNotifyDesktop"`
	SendEffect         bool                             `json:"sendEffect"`
	IntroAnimation     bool                             `json:"introAnimation"`
	AdaptivePower      bool                             `json:"adaptivePower"`
	AutoTheme          AutoThemeConfig                  `json:"autoTheme,omitempty"`
	Prompts            []PromptTemplate                 `json:"prompts,omitempty"`
	CSSText            string                           `json:"cssText"`
	CustomCSS          string                           `json:"customCss"`
	ThemeVars          map[string]any                   `json:"themeVars"`
	I18nDict           map[string]string                `json:"i18nDict"`
	Modules            map[string]any                   `json:"modules"`
	Selectors          map[string]any                   `json:"selectors"`
	UserConfig         bootUserConfig                   `json:"userConfig"`
	CustomJS           string                           `json:"customJs"`
	SidePane           bool                             `json:"sidePane"`
	EphemeralLease     bool                             `json:"ephemeralLease,omitempty"`
}

type bootUserConfig struct {
	Enabled            bool                             `json:"enabled"`
	Channel            string                           `json:"channel"`
	Theme              string                           `json:"theme"`
	Preset             string                           `json:"preset"`
	TelemetryLayout    string                           `json:"telemetryLayout"`
	TelemetryCacheMode string                           `json:"telemetryCacheMode"`
	DynamicBackground  bool                             `json:"dynamicBackground"`
	SceneResolution    string                           `json:"sceneResolution"`
	SceneQuality       string                           `json:"sceneQuality"`
	ThemeSettings      map[string]ThemeBackdropOverride `json:"themeSettings,omitempty"`
	Typography         TypographyConfig                 `json:"typography,omitempty"`
	PrivacyMode        string                           `json:"privacyMode,omitempty"`
	TaskNotifySound    bool                             `json:"taskNotifySound"`
	TaskNotifyDesktop  bool                             `json:"taskNotifyDesktop"`
	SendEffect         bool                             `json:"sendEffect"`
	IntroAnimation     bool                             `json:"introAnimation"`
	AdaptivePower      bool                             `json:"adaptivePower"`
	AutoTheme          AutoThemeConfig                  `json:"autoTheme,omitempty"`
	Prompts            []PromptTemplate                 `json:"prompts,omitempty"`
	ContextLimit       any                              `json:"contextLimit"`
	Modules            map[string]any                   `json:"modules"`
	ThemeVars          map[string]any                   `json:"themeVars"`
}

const (
	placeholder      = "})(__AG_BOOT_PAYLOAD__);"
	hooksPlaceholder = "/*__AG_THEME_HOOKS__*/"
)

// RuntimeChanges describes one atomic publication. Dock updates and live
// preferences can be delivered without replacing either runtime.
type RuntimeChanges struct {
	Host, Swarm, Dock, Preferences bool
}

func (c *Controller) RebuildIfNeeded() bool {
	return c.RebuildDiff() != (RuntimeChanges{})
}

func (c *Controller) RebuildDiff() RuntimeChanges {
	c.rebuildMu.Lock()
	defer c.rebuildMu.Unlock()
	src := c.opts.Source
	safe := c.opts.Cli.SafeMode
	userDir := c.UserDir()
	userThemesDir := ""
	if !safe {
		userThemesDir = c.UserThemesDir()
	}
	userFiles := []string{}
	if !safe {
		userFiles = []string{
			filepath.Join(userDir, "config.json"),
			filepath.Join(userDir, "custom.css"),
			filepath.Join(userDir, "i18n.override.json"),
			filepath.Join(userDir, "custom.js"),
		}
	}
	statePath := filepath.Join(c.opts.RootDir, "state.json")
	userSigs := make([]string, 0, len(userFiles)+2)
	for _, f := range userFiles {
		userSigs = append(userSigs, fileSig(f))
	}
	userSigs = append(userSigs, fileSig(statePath))
	if userThemesDir != "" {
		userSigs = append(userSigs, src.WithUserThemes(userThemesDir, false).userThemesSig())
	}

	var styleFiles, runtimeFiles []string
	coreSig := "embedded"
	if src.Dir != "" {
		styleFiles = src.list("styles", ".css")
		runtimeFiles = src.list("runtime", ".js")
		coreFiles := append(append(append([]string{}, styleFiles...), "i18n.json"), runtimeFiles...)
		coreFiles = append(coreFiles, src.listThemeFiles()...)
		coreSig = src.sig(coreFiles)
	}
	sig := coreSig + "|" + strings.Join(userSigs, "|") +
		fmt.Sprintf("|safe:%v|disable:%v|once:%v|cli:%s|sidePane:%v", safe, c.opts.Cli.Disable, c.opts.Cli.RunOnce, c.opts.Cli.Channel, c.opts.SidePane)

	c.mu.RLock()
	unchanged := sig == c.sig && c.hasBuilt
	prevCoreKey := c.cachedCoreKey
	prevBaseCSS := c.cachedBaseCSS
	prevBaseTpl := c.cachedBaseTpl
	c.mu.RUnlock()
	if unchanged {
		return RuntimeChanges{}
	}

	var userCfg map[string]any
	cfgCorrupt := false
	if !safe {
		cfgPath := filepath.Join(userDir, "config.json")
		exists, err := shared.ReadJSONFileStrict(cfgPath, &userCfg)
		if exists && (err != nil || userCfg == nil) {
			cfgCorrupt = true
			if err == nil {
				err = fmt.Errorf("root JSON value must be an object")
			}
			fmt.Fprintf(os.Stderr, "[AgyPrism] warning: failed to parse %s: %v; failing closed (enabled=false, customJs=false)\n", cfgPath, err)
		}
	}
	if userCfg == nil {
		userCfg = map[string]any{}
	}
	var state InstallState
	shared.ReadJSONFile(statePath, &state)

	modules := defaultModules()
	if cfgCorrupt {
		modules["customJs"] = false
	} else {
		if feats, ok := userCfg["features"].(map[string]any); ok {
			for k, v := range feats {
				modules[k] = v
			}
		}
		rawMods, _ := userCfg["modules"].(map[string]any)
		for k, v := range rawMods {
			modules[k] = v
		}
		if mc, ok := modules["metricsCapsule"].(bool); ok {
			if _, isBool := rawModsBool(userCfg, "metrics"); !isBool {
				modules["metrics"] = mc
			}
		}
	}

	effectiveSrc := src.WithUserThemes(userThemesDir, safe || cfgCorrupt || !Truthy(modules["customJs"]))
	embedded := effectiveSrc.isEmbedded()
	var hasBaseCSSFile, hasI18nFiles, hasMetricsFile, hasGuardsFile bool
	if embedded {
		styleFiles, runtimeFiles, hasBaseCSSFile, hasI18nFiles, hasMetricsFile, hasGuardsFile = loadEmbeddedFileMeta(effectiveSrc)
	} else {
		if effectiveSrc.Dir == "" {
			styleFiles = effectiveSrc.list("styles", ".css")
			runtimeFiles = effectiveSrc.list("runtime", ".js")
		}
		hasBaseCSSFile = effectiveSrc.exists("styles/00-base.css")
		hasI18nFiles = effectiveSrc.exists("i18n.json") && effectiveSrc.exists("runtime/60-i18n-engine.js")
		hasMetricsFile = effectiveSrc.exists("runtime/50-telemetry-ui.js")
		hasGuardsFile = effectiveSrc.exists("runtime/10-guards.js")
	}
	themePacks := effectiveSrc.DiscoverThemes()
	enabled := true
	if c.opts.Cli.Disable || cfgCorrupt {
		enabled = false
	} else if !safe {
		if v, ok := userCfg["enabled"].(bool); ok && !v {
			enabled = false
		}
	}
	channel := c.opts.Cli.Channel
	if channel == "" {
		channel = strOf(userCfg["channel"])
	}
	if channel == "" {
		channel = "auto"
	}
	themeID := ResolveThemeID(strOf(userCfg["theme"]), themePacks)
	explicitPreset := ""
	if rawPreset := strings.TrimSpace(strings.ToLower(strOf(userCfg["preset"]))); rawPreset == PresetDark || rawPreset == PresetLight {
		explicitPreset = rawPreset
	}
	preset := NormalizePreset(explicitPreset)
	telemetryLayout := "compact"
	if strOf(userCfg["telemetryLayout"]) == "detailed" {
		telemetryLayout = "detailed"
	}
	telemetryCacheMode := "session"
	if strOf(userCfg["telemetryCacheMode"]) == "step" {
		telemetryCacheMode = "step"
	}
	dynamicBackground := true
	if v, ok := userCfg["dynamicBackground"].(bool); ok {
		dynamicBackground = v
	}
	sceneResolution := ResolveSceneResolution(strOf(userCfg["sceneResolution"]))
	sceneQuality := ResolveSceneQuality(strOf(userCfg["sceneQuality"]))
	themeSettings := map[string]ThemeBackdropOverride{}
	typography := TypographyConfig{}
	privacyMode := DefaultPrivacyMode
	taskNotifySound := true
	taskNotifyDesktop := true
	sendEffect := true
	introAnimation := true
	adaptivePower := true
	autoTheme := AutoThemeConfig{DayStartHour: 7, NightStartHour: 19, LateNightStartHour: 23}
	prompts := DefaultPromptTemplates()
	if !safe {
		themeSettings = ParseThemeSettingsMap(userCfg["themeSettings"])
		typography = ParseTypographyConfig(userCfg["typography"])
		privacyMode = ResolvePrivacyMode(userCfg["privacyMode"])
		if v, ok := userCfg["taskNotifySound"].(bool); ok {
			taskNotifySound = v
		}
		if v, ok := userCfg["taskNotifyDesktop"].(bool); ok {
			taskNotifyDesktop = v
		}
		if v, ok := userCfg["sendEffect"].(bool); ok {
			sendEffect = v
		}
		if v, ok := userCfg["introAnimation"].(bool); ok {
			introAnimation = v
		}
		if v, ok := userCfg["adaptivePower"].(bool); ok {
			adaptivePower = v
		}
		autoTheme = ParseAutoThemeConfig(userCfg["autoTheme"])
		prompts = ParsePromptTemplates(userCfg["prompts"])
	}

	rawLimit, hasLimit := userCfg["contextLimit"]
	limitStr := strings.TrimSpace(strOf(rawLimit))
	isAuto := !hasLimit || rawLimit == nil || limitStr == "" || strings.ToLower(limitStr) == "auto"
	manual := 0.0
	if !isAuto {
		if n := ToNumber(rawLimit); n > 0 {
			manual = n
		}
	}
	fallback := 256000.0
	if n := ToNumber(userCfg["fallbackContextLimit"]); n > 0 {
		fallback = n
	}
	var contextLimit any = "auto"
	if manual > 0 {
		contextLimit = manual
	}

	installed := func(feature string) bool {
		if state.Features == nil {
			return true
		}
		v, ok := state.Features[feature]
		return !ok || v
	}
	hasTheme := installed("theme") && (hasBaseCSSFile || len(themePacks) > 0)
	hasI18n := installed("i18n") && hasI18nFiles
	hasMetrics := installed("metrics") && hasMetricsFile
	hasGuards := installed("fixes") && hasGuardsFile
	if !hasTheme {
		modules["theme"] = false
	}
	if !hasI18n {
		modules["i18n"] = false
	}
	if !hasMetrics {
		modules["metrics"] = false
	}
	if !hasGuards {
		modules["zoomShortcuts"] = false
	}

	themeVars := map[string]any{}
	if !safe {
		if tv, ok := userCfg["themeVars"].(map[string]any); ok {
			themeVars = tv
		}
	}
	endpoints := ResolveActiveChannelEndpoints(channel, userCfg, c.opts.Cli)

	selectors := map[string]any{}
	if sel, ok := userCfg["selectors"].(map[string]any); ok {
		for k, v := range sel {
			selectors[k] = v
		}
	}
	if v, ok := selectors["branchPillInBox"]; ok && Truthy(v) && !strings.Contains(strOf(v), "project-branch-picker") {
		delete(selectors, "branchPillInBox")
	}
	if v, ok := selectors["homeGreeting"]; ok && Truthy(v) && !strings.Contains(strOf(v), "home-splash-content") {
		delete(selectors, "homeGreeting")
	}
	if s, ok := selectors["excludeI18n"].(string); ok && strings.TrimSpace(s) != "" && !strings.Contains(s, ".monaco-editor") {
		selectors["excludeI18n"] = s + `, .monaco-editor, .monaco-diff-editor, .xterm, [data-markdown-root], [data-testid="user-message-content"], .agy-user-bubble, [class*="onyx-key"]`
	}

	allowed := shared.DefaultAllowedOrigins
	if arr, ok := userCfg["allowedOrigins"].([]any); ok {
		allowed = make([]string, 0, len(arr))
		for _, a := range arr {
			allowed = append(allowed, strOf(a))
		}
	}

	rawAutoRelaunch, hasAutoRelaunch := userCfg["autoRelaunch"]
	cfg := ActiveConfig{
		Enabled:              enabled,
		Channel:              channel,
		Theme:                themeID,
		Preset:               preset,
		TelemetryLayout:      telemetryLayout,
		TelemetryCacheMode:   telemetryCacheMode,
		DynamicBackground:    dynamicBackground,
		SceneResolution:      sceneResolution,
		SceneQuality:         sceneQuality,
		ThemeSettings:        themeSettings,
		Typography:           typography,
		PrivacyMode:          privacyMode,
		TaskNotifySound:      taskNotifySound,
		TaskNotifyDesktop:    taskNotifyDesktop,
		SendEffect:           sendEffect,
		IntroAnimation:       introAnimation,
		AdaptivePower:        adaptivePower,
		AutoTheme:            autoTheme,
		Prompts:              prompts,
		AutoRelaunch:         ResolveAutoRelaunch(rawAutoRelaunch, hasAutoRelaunch, strOf(userCfg["launchMode"]), modules),
		ContextLimit:         contextLimit,
		ManualContextLimit:   manual,
		FallbackContextLimit: fallback,
		Modules:              modules,
		ThemeVars:            themeVars,
		Selectors:            selectors,
		AllowedOrigins:       allowed,
		Endpoints:            endpoints,
	}

	themeModOff := !cfg.ModuleOn("theme")
	coreKey := fmt.Sprintf("%s|ft:%v,%v,%v,%v|m:%v,%v",
		coreSig, installed("theme"), installed("i18n"), installed("metrics"), installed("fixes"),
		!themeModOff, cfg.ModuleOn("metrics"))

	var baseCSS, baseTemplate string
	if coreKey == prevCoreKey && prevBaseTpl != "" {
		baseCSS = prevBaseCSS
		baseTemplate = prevBaseTpl
	} else {
		var cssParts []string
		for _, f := range styleFiles {
			if feat, ok := FeatureOfCoreFile(f); ok && !installed(feat) {
				continue
			}
			base := f[strings.LastIndex(f, "/")+1:]
			if base == "30-telemetry.css" {
				if !cfg.ModuleOn("metrics") {
					continue
				}
			} else if themeModOff {
				continue
			}
			cssParts = append(cssParts, src.read(f))
		}
		baseCSS = strings.Join(cssParts, "\n\n")

		runtimeParts := make([]string, 0, len(runtimeFiles))
		for _, f := range runtimeFiles {
			if feat, ok := FeatureOfCoreFile(f); ok && !installed(feat) {
				continue
			}
			runtimeParts = append(runtimeParts, src.read(f))
		}
		baseTemplate = strings.Join(runtimeParts, "\n")
	}

	customCSS := ""
	if !safe && cfg.ModuleOn("customCss") {
		customCSS = readText(filepath.Join(userDir, "custom.css"))
	}
	var dictHash []byte
	i18nDictRaw := json.RawMessage("{}")
	if cfg.ModuleOn("i18n") {
		var overrideMap map[string]string
		if !safe {
			var override map[string]any
			if shared.ReadJSONFile(filepath.Join(userDir, "i18n.override.json"), &override) {
				overrideMap = NormalizeOverrideDict(override)
			}
		}
		if embedded {
			baseDict, baseSum, baseRaw := loadEmbeddedI18n(src)
			if len(overrideMap) == 0 {
				dictHash = baseSum[:]
				i18nDictRaw = baseRaw
			} else {
				merged := make(map[string]string, len(baseDict)+len(overrideMap))
				for k, v := range baseDict {
					merged[k] = v
				}
				for k, v := range overrideMap {
					merged[k] = v
				}
				dictJSON, _ := json.Marshal(merged)
				sum := sha256.Sum256(dictJSON)
				dictHash = sum[:]
				noEsc, _ := shared.MarshalNoEscape(merged)
				i18nDictRaw = json.RawMessage(noEsc)
			}
		} else {
			merged := map[string]string{}
			var base map[string]any
			_ = json.Unmarshal([]byte(shared.StripUtf8Bom(src.read("i18n.json"))), &base)
			for k, v := range base {
				if s, ok := v.(string); ok {
					merged[k] = s
				}
			}
			for k, v := range overrideMap {
				merged[k] = v
			}
			dictJSON, _ := json.Marshal(merged)
			sum := sha256.Sum256(dictJSON)
			dictHash = sum[:]
			noEsc, _ := shared.MarshalNoEscape(merged)
			i18nDictRaw = json.RawMessage(noEsc)
		}
	} else {
		sum := sha256.Sum256([]byte("{}"))
		dictHash = sum[:]
	}

	customJS := ""
	if !safe && cfg.ModuleOn("customJs") {
		customJS = readText(filepath.Join(userDir, "custom.js"))
	}
	cfg.HasCustomJS = strings.TrimSpace(customJS) != ""

	// Project manifests before hashing. Dock and Studio changes must not
	// replace the host runtime, including running WebGL scenes.
	var themesRaw, themeTokensRaw, themeCraftRaw, swarmRaw, dockRaw json.RawMessage
	hooksCode := ""
	activeThemes := make(map[string]ThemePack, len(themePacks))
	var activePack *ThemePack
	if cfg.ModuleOn("theme") && len(themePacks) > 0 {
		manifests := make([]ThemeManifest, 0, len(themePacks))
		swarm := make([]ThemeManifest, 0, len(themePacks))
		tokens, craft, dock := map[string]string{}, map[string]string{}, map[string]string{}
		for i := range themePacks {
			pack := &themePacks[i]
			m := pack.Manifest
			activeThemes[m.ID] = *pack
			if m.ID == themeID {
				activePack = pack
			}
			m.Revision = pack.HostRevision
			manifests = append(manifests, m)
			swarm = append(swarm, ThemeManifest{ManifestSpec: ManifestSpec{ID: m.ID, Name: m.Name, Order: m.Order}, Source: m.Source, Revision: pack.SwarmRevision})
			tokens[m.ID], craft[m.ID], dock[m.ID] = pack.HostTokenCSS(), pack.CraftCSS(), pack.DockRevision
		}
		themesRaw, _ = shared.MarshalNoEscape(manifests)
		swarmRaw, _ = shared.MarshalNoEscape(swarm)
		dockRaw, _ = shared.MarshalNoEscape(dock)
		themeTokensRaw, _ = shared.MarshalNoEscape(tokens)
		themeCraftRaw, _ = shared.MarshalNoEscape(craft)
		hooksCode = compileThemeHooks(themePacks)
	}

	// Exclude theme/telemetryLayout/telemetryCacheMode/dynamicBackground from patchVersion so switching them
	// uses lightweight live patching instead of full bundle re-injection.
	structuralCfgJSON, _ := json.Marshal(map[string]any{
		"preset": preset, "modules": modules, "themeVars": themeVars, "selectors": selectors,
	})
	ephemeralLease := enabled && !c.opts.Cli.RunOnce
	h := sha256.New()
	fmt.Fprint(h, enabled)
	fmt.Fprint(h, c.opts.SidePane)
	fmt.Fprint(h, ephemeralLease)
	h.Write([]byte(baseTemplate))
	h.Write([]byte(baseCSS))
	h.Write(themesRaw)
	h.Write([]byte(hooksCode))
	h.Write(themeTokensRaw)
	h.Write(themeCraftRaw)
	h.Write([]byte(customCSS))
	h.Write(dictHash)
	h.Write([]byte(customJS))
	h.Write(structuralCfgJSON)
	hash := hex.EncodeToString(h.Sum(nil))[:32]

	channelTag := "stable"
	if channel == "insiders" {
		channelTag = "insiders"
	}
	patchVersion := fmt.Sprintf("%s-%s-%s", agyprism.Version, channelTag, hash)

	bootWire := bootPayloadWire{
		DockRevisions:      dockRaw,
		Version:            patchVersion,
		Platform:           shared.Platform(),
		Enabled:            enabled,
		Theme:              themeID,
		Themes:             themesRaw,
		ThemeTokensCSS:     themeTokensRaw,
		ThemeCraftCSS:      themeCraftRaw,
		Preset:             preset,
		TelemetryLayout:    telemetryLayout,
		TelemetryCacheMode: telemetryCacheMode,
		DynamicBackground:  dynamicBackground,
		SceneResolution:    sceneResolution,
		SceneQuality:       sceneQuality,
		ThemeSettings:      themeSettings,
		Typography:         typography,
		PrivacyMode:        privacyMode,
		TaskNotifySound:    taskNotifySound,
		TaskNotifyDesktop:  taskNotifyDesktop,
		SendEffect:         sendEffect,
		IntroAnimation:     introAnimation,
		AdaptivePower:      adaptivePower,
		AutoTheme:          autoTheme,
		Prompts:            prompts,
		CSSText:            baseCSS,
		CustomCSS:          customCSS,
		ThemeVars:          themeVars,
		I18nDict:           i18nDictRaw,
		Modules:            modules,
		Selectors:          selectors,
		UserConfig: bootUserConfig{
			Enabled: enabled, Channel: channel, Theme: themeID, Preset: preset,
			TelemetryLayout: telemetryLayout, TelemetryCacheMode: telemetryCacheMode, DynamicBackground: dynamicBackground,
			SceneResolution: sceneResolution, SceneQuality: sceneQuality, ThemeSettings: themeSettings,
			Typography: typography, PrivacyMode: privacyMode, TaskNotifySound: taskNotifySound, TaskNotifyDesktop: taskNotifyDesktop, SendEffect: sendEffect, IntroAnimation: introAnimation,
			AdaptivePower: adaptivePower, AutoTheme: autoTheme, Prompts: prompts, ContextLimit: contextLimit, Modules: modules, ThemeVars: themeVars,
		},
		CustomJS:       customJS,
		SidePane:       c.opts.SidePane,
		EphemeralLease: enabled && !c.opts.Cli.RunOnce,
	}

	plan := &lazyScriptPlan{
		baseTemplate: baseTemplate,
		hooksCode:    hooksCode,
		boot:         bootWire,
	}

	stageBoot := bootWire
	stageBoot.ThemeTokensCSS = nil
	stageBoot.ThemeCraftCSS = nil
	stage := &stageBuildState{
		baseTemplate:   baseTemplate,
		baseBoot:       stageBoot,
		installedTheme: installed("theme"),
		activePack:     activePack,
	}

	stage.swarmPlan = buildSwarmPlan(src, cfg, stage, swarmRaw)
	c.mu.Lock()
	prev := c.activeConfig
	changes := RuntimeChanges{
		Host:  !c.hasBuilt || c.patchVersion != patchVersion,
		Swarm: c.stage == nil || c.stage.swarmPlan.boot.Version != stage.swarmPlan.boot.Version,
		Preferences: c.hasBuilt && (prev.Theme != themeID || prev.TelemetryLayout != telemetryLayout ||
			prev.TelemetryCacheMode != telemetryCacheMode || prev.DynamicBackground != dynamicBackground ||
			prev.SceneResolution != sceneResolution || prev.SceneQuality != sceneQuality ||
			!ThemeSettingsEqual(prev.ThemeSettings, themeSettings) ||
			!TypographyConfigEqual(prev.Typography, typography) ||
			prev.PrivacyMode != privacyMode ||
			prev.TaskNotifySound != taskNotifySound ||
			prev.TaskNotifyDesktop != taskNotifyDesktop ||
			prev.SendEffect != sendEffect ||
			prev.IntroAnimation != introAnimation ||
			prev.AdaptivePower != adaptivePower ||
			!AutoThemeConfigEqual(prev.AutoTheme, autoTheme) ||
			!PromptTemplatesEqual(prev.Prompts, prompts)),
	}
	c.activeConfig = cfg
	c.explicitPreset = explicitPreset
	c.hasBuilt = true
	c.scriptBuilt = false
	c.script = ""
	c.scriptPlan = plan
	c.stage = stage
	c.newDocShimBuilt = false
	c.newDocShim = ""
	c.activeHostBuilt = false
	c.activeHostScript = ""
	c.swarmBuilt = false
	c.swarmScript = ""
	c.cachedCoreKey = coreKey
	c.cachedBaseCSS = baseCSS
	c.cachedBaseTpl = baseTemplate
	c.activeThemes = activeThemes
	prevDock := c.dockUpdateJS
	c.dockUpdateJS = ""
	if len(dockRaw) > 0 {
		c.dockUpdateJS = "window.__ag_update_dock && window.__ag_update_dock(" + string(dockRaw) + ")"
	}
	c.patchVersion = patchVersion
	c.sig = sig
	changes.Dock = prevDock != c.dockUpdateJS
	c.mu.Unlock()
	return changes
}

func rawModsBool(userCfg map[string]any, key string) (bool, bool) {
	merged := map[string]any{}
	if feats, ok := userCfg["features"].(map[string]any); ok {
		for k, v := range feats {
			merged[k] = v
		}
	}
	if mods, ok := userCfg["modules"].(map[string]any); ok {
		for k, v := range mods {
			merged[k] = v
		}
	}
	b, ok := merged[key].(bool)
	return b, ok
}

func readText(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return string(b)
}
