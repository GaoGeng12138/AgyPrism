package bundle

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

var ModuleKeys = []string{"theme", "i18n", "metrics", "skillHealth", "zoomShortcuts", "promptPalette", "customCss", "customJs"}

// OptionalModuleKeys are valid runtime-only module toggles preserved by install without exposing them as default toggles.
var OptionalModuleKeys = []string{"nativeThemeYield", "cdpAutoRelaunch"}

const (
	LaunchModeAutoRelaunch = "auto-relaunch"
	LaunchModeLauncher     = "launcher"
	LaunchModeOff          = "off"

	DefaultAutoRelaunch    = false
	DefaultSceneResolution = "native"
	DefaultSceneQuality    = "high"
)

func NormalizeSceneResolution(raw string) (string, bool) {
	switch strings.TrimSpace(strings.ToLower(raw)) {
	case "low", "medium", "high", "native":
		return strings.TrimSpace(strings.ToLower(raw)), true
	default:
		return "", false
	}
}

func ResolveSceneResolution(raw string) string {
	if norm, ok := NormalizeSceneResolution(raw); ok {
		return norm
	}
	return DefaultSceneResolution
}

func NormalizeSceneQuality(raw string) (string, bool) {
	switch strings.TrimSpace(strings.ToLower(raw)) {
	case "low", "medium", "high", "ultra":
		return strings.TrimSpace(strings.ToLower(raw)), true
	default:
		return "", false
	}
}

func ResolveSceneQuality(raw string) string {
	if norm, ok := NormalizeSceneQuality(raw); ok {
		return norm
	}
	return DefaultSceneQuality
}

const DefaultPrivacyMode = "off"

// NormalizePrivacyMode 将隐私脱敏配置归一化为 "off" | "light" | "deep"，兼容旧版布尔值 true/false。
func NormalizePrivacyMode(raw any) (string, bool) {
	switch v := raw.(type) {
	case bool:
		if v {
			return "light", true
		}
		return "off", true
	case string:
		switch strings.TrimSpace(strings.ToLower(v)) {
		case "", "off", "0", "false", "none":
			return "off", true
		case "light", "1", "true", "soft", "mild":
			return "light", true
		case "deep", "2", "full", "strict":
			return "deep", true
		default:
			return "", false
		}
	default:
		return "", false
	}
}

func ResolvePrivacyMode(raw any) string {
	if norm, ok := NormalizePrivacyMode(raw); ok {
		return norm
	}
	return DefaultPrivacyMode
}

// ThemeBackdropOverride stores per-theme user overrides under config.json "themeSettings"[themeId].
// Omitted fields inherit the active theme's palette.json art.backdrop defaults for the current light/dark mode.
type ThemeBackdropOverride struct {
	Dynamic     *bool  `json:"dynamic,omitempty"`
	Interactive *bool  `json:"interactive,omitempty"`
	Style       string `json:"style,omitempty"`       // "off" | "soft" | "scenic" | "immersive"
	Chrome      *int   `json:"chrome,omitempty"`      // [20..98]
	ChromeBlur  *int   `json:"chromeBlur,omitempty"`  // [0..24]
	ChatCore    *int   `json:"chatCore,omitempty"`    // [80..100]
	ChatEdge    *int   `json:"chatEdge,omitempty"`    // [20..98]
	ChatFeather *int   `json:"chatFeather,omitempty"` // [0..100] % of side margin
	AmbientBlur *int   `json:"ambientBlur,omitempty"` // [0..40]
	EdgeReveal  *int   `json:"edgeReveal,omitempty"`  // [0..100]
	SidePanel   *int   `json:"sidePanel,omitempty"`   // [65..100]
	CleanChat   *bool  `json:"cleanChat,omitempty"`   // optional clean chat layer toggle
	Variant     string `json:"variant,omitempty"`     // optional active variant key (e.g. "spring", "summer", "autumn", "winter")
}

func (o ThemeBackdropOverride) IsEmpty() bool {
	return o.Dynamic == nil && o.Interactive == nil &&
		strings.TrimSpace(o.Style) == "" &&
		o.Chrome == nil && o.ChromeBlur == nil &&
		o.ChatCore == nil && o.ChatEdge == nil &&
		o.ChatFeather == nil &&
		o.AmbientBlur == nil && o.EdgeReveal == nil &&
		o.SidePanel == nil && o.CleanChat == nil &&
		strings.TrimSpace(o.Variant) == ""
}

func ValidateThemeBackdropOverride(o ThemeBackdropOverride) (ThemeBackdropOverride, error) {
	o.Variant = strings.TrimSpace(o.Variant)
	if o.Variant != "" && !isValidThemeID(o.Variant) {
		return ThemeBackdropOverride{}, fmt.Errorf("invalid theme variant %q", o.Variant)
	}
	o.Style = strings.TrimSpace(strings.ToLower(o.Style))
	if o.Style != "" {
		switch o.Style {
		case "off", "soft", "scenic", "immersive":
		default:
			return ThemeBackdropOverride{}, fmt.Errorf("invalid backdrop style %q", o.Style)
		}
	}
	checkInt := func(name string, p *int, lo, hi int) error {
		if p == nil {
			return nil
		}
		if *p < lo || *p > hi {
			return fmt.Errorf("invalid backdrop %s %d (expected %d..%d)", name, *p, lo, hi)
		}
		return nil
	}
	if err := checkInt("chrome", o.Chrome, 20, 98); err != nil {
		return ThemeBackdropOverride{}, err
	}
	if err := checkInt("chromeBlur", o.ChromeBlur, 0, 24); err != nil {
		return ThemeBackdropOverride{}, err
	}
	if err := checkInt("chatCore", o.ChatCore, 80, 100); err != nil {
		return ThemeBackdropOverride{}, err
	}
	if err := checkInt("chatEdge", o.ChatEdge, 20, 98); err != nil {
		return ThemeBackdropOverride{}, err
	}
	if err := checkInt("chatFeather", o.ChatFeather, 0, 100); err != nil {
		return ThemeBackdropOverride{}, err
	}
	if err := checkInt("ambientBlur", o.AmbientBlur, 0, 40); err != nil {
		return ThemeBackdropOverride{}, err
	}
	if err := checkInt("edgeReveal", o.EdgeReveal, 0, 100); err != nil {
		return ThemeBackdropOverride{}, err
	}
	if err := checkInt("sidePanel", o.SidePanel, 65, 100); err != nil {
		return ThemeBackdropOverride{}, err
	}
	return o, nil
}

func MergeThemeBackdropOverride(base, patch ThemeBackdropOverride) ThemeBackdropOverride {
	out := base
	copyBool := func(dst **bool, src *bool) {
		if src != nil {
			v := *src
			*dst = &v
		}
	}
	copyBool(&out.Dynamic, patch.Dynamic)
	copyBool(&out.Interactive, patch.Interactive)
	if s := strings.TrimSpace(patch.Style); s != "" {
		out.Style = s
	}
	copyInt := func(dst **int, src *int) {
		if src != nil {
			v := *src
			*dst = &v
		}
	}
	copyInt(&out.Chrome, patch.Chrome)
	copyInt(&out.ChromeBlur, patch.ChromeBlur)
	copyInt(&out.ChatCore, patch.ChatCore)
	copyInt(&out.ChatEdge, patch.ChatEdge)
	copyInt(&out.ChatFeather, patch.ChatFeather)
	copyInt(&out.AmbientBlur, patch.AmbientBlur)
	copyInt(&out.EdgeReveal, patch.EdgeReveal)
	copyInt(&out.SidePanel, patch.SidePanel)
	copyBool(&out.CleanChat, patch.CleanChat)
	if v := strings.TrimSpace(patch.Variant); v != "" {
		out.Variant = v
	}
	return out
}

func ParseThemeSettingsMap(raw any) map[string]ThemeBackdropOverride {
	out := map[string]ThemeBackdropOverride{}
	if raw == nil {
		return out
	}
	rawJSON, err := json.Marshal(raw)
	if err != nil {
		return out
	}
	rawEntries := map[string]json.RawMessage{}
	if err := json.Unmarshal(rawJSON, &rawEntries); err != nil {
		return out
	}
	for id, entryJSON := range rawEntries {
		cleanID := strings.TrimSpace(id)
		if !isValidThemeID(cleanID) {
			continue
		}
		var ov ThemeBackdropOverride
		if err := json.Unmarshal(entryJSON, &ov); err != nil {
			continue
		}
		valid, err := ValidateThemeBackdropOverride(ov)
		if err != nil || valid.IsEmpty() {
			continue
		}
		out[cleanID] = valid
	}
	return out
}

func ThemeSettingsEqual(a, b map[string]ThemeBackdropOverride) bool {
	if len(a) != len(b) {
		return false
	}
	if len(a) == 0 {
		return true
	}
	eqInt := func(x, y *int) bool {
		if x == nil || y == nil {
			return x == y
		}
		return *x == *y
	}
	eqBool := func(x, y *bool) bool {
		if x == nil || y == nil {
			return x == y
		}
		return *x == *y
	}
	for k, va := range a {
		vb, ok := b[k]
		if !ok {
			return false
		}
		if !eqBool(va.Dynamic, vb.Dynamic) || !eqBool(va.Interactive, vb.Interactive) ||
			va.Style != vb.Style ||
			!eqInt(va.Chrome, vb.Chrome) || !eqInt(va.ChromeBlur, vb.ChromeBlur) ||
			!eqInt(va.ChatCore, vb.ChatCore) || !eqInt(va.ChatEdge, vb.ChatEdge) ||
			!eqInt(va.AmbientBlur, vb.AmbientBlur) || !eqInt(va.EdgeReveal, vb.EdgeReveal) ||
			!eqInt(va.SidePanel, vb.SidePanel) || !eqBool(va.CleanChat, vb.CleanChat) ||
			va.Variant != vb.Variant {
			return false
		}
	}
	return true
}

const (
	TypographyPresetTheme     = "theme"
	TypographyPresetModern    = "modern"
	TypographyPresetEditorial = "editorial"
	TypographyPresetCompact   = "compact"
	TypographyPresetComfort   = "comfort"

	UIDensityStandard    = "standard"
	UIDensityCompact     = "compact"
	UIDensityComfortable = "comfortable"
)

// TypographyConfig 存储全局字体与字号排版配置（config.json "typography"）。
// 当 Preset 为 "theme" 且所有微调项均为空/0/standard 时，完全跟随当前视觉主题的默认排版。
type TypographyConfig struct {
	Preset       string  `json:"preset,omitempty"`
	FontSans     string  `json:"fontSans,omitempty"`
	FontMono     string  `json:"fontMono,omitempty"`
	ChatFontSize int     `json:"chatFontSize,omitempty"`
	CodeFontSize int     `json:"codeFontSize,omitempty"`
	LineHeight   float64 `json:"lineHeight,omitempty"`
	UIDensity    string  `json:"uiDensity,omitempty"`
}

// TypographyPatch 用于 Studio / MCP 增量更新 typography 配置。
type TypographyPatch struct {
	Reset        *bool    `json:"reset,omitempty"`
	Preset       *string  `json:"preset,omitempty"`
	FontSans     *string  `json:"fontSans,omitempty"`
	FontMono     *string  `json:"fontMono,omitempty"`
	ChatFontSize *int     `json:"chatFontSize,omitempty"`
	CodeFontSize *int     `json:"codeFontSize,omitempty"`
	LineHeight   *float64 `json:"lineHeight,omitempty"`
	UIDensity    *string  `json:"uiDensity,omitempty"`
}

func (t TypographyConfig) IsEmpty() bool {
	return (t.Preset == "" || t.Preset == TypographyPresetTheme) &&
		t.FontSans == "" &&
		t.FontMono == "" &&
		t.ChatFontSize == 0 &&
		t.CodeFontSize == 0 &&
		t.LineHeight == 0 &&
		(t.UIDensity == "" || t.UIDensity == UIDensityStandard)
}

func NormalizeTypographyPreset(raw string) (string, bool) {
	switch strings.TrimSpace(strings.ToLower(raw)) {
	case "", TypographyPresetTheme:
		return TypographyPresetTheme, true
	case TypographyPresetModern:
		return TypographyPresetModern, true
	case TypographyPresetEditorial:
		return TypographyPresetEditorial, true
	case TypographyPresetCompact:
		return TypographyPresetCompact, true
	case TypographyPresetComfort:
		return TypographyPresetComfort, true
	default:
		return "", false
	}
}

func NormalizeUIDensity(raw string) (string, bool) {
	switch strings.TrimSpace(strings.ToLower(raw)) {
	case "", UIDensityStandard:
		return UIDensityStandard, true
	case UIDensityCompact:
		return UIDensityCompact, true
	case UIDensityComfortable:
		return UIDensityComfortable, true
	default:
		return "", false
	}
}

// sanitizeFontFamilyValue 清洗自定义字体名，阻断 CSS 语法注入与外部资源引用。
func sanitizeFontFamilyValue(raw string) (string, error) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return "", nil
	}
	if len(v) > 160 {
		return "", fmt.Errorf("font family exceeds 160 characters")
	}
	lower := strings.ToLower(v)
	if strings.ContainsAny(v, ";{}\r\n\\<>") || strings.Contains(lower, "url(") || strings.Contains(lower, "@import") || strings.Contains(lower, "expression(") {
		return "", fmt.Errorf("invalid characters in font family %q", raw)
	}
	return v, nil
}

func ValidateTypographyConfig(t TypographyConfig) (TypographyConfig, error) {
	out := TypographyConfig{}
	preset, ok := NormalizeTypographyPreset(t.Preset)
	if !ok {
		return TypographyConfig{}, fmt.Errorf("invalid typography preset %q", t.Preset)
	}
	if preset != TypographyPresetTheme {
		out.Preset = preset
	}
	sans, err := sanitizeFontFamilyValue(t.FontSans)
	if err != nil {
		return TypographyConfig{}, err
	}
	out.FontSans = sans
	mono, err := sanitizeFontFamilyValue(t.FontMono)
	if err != nil {
		return TypographyConfig{}, err
	}
	out.FontMono = mono
	if t.ChatFontSize != 0 {
		if t.ChatFontSize < 12 || t.ChatFontSize > 22 {
			return TypographyConfig{}, fmt.Errorf("chatFontSize out of range [12, 22]: %d", t.ChatFontSize)
		}
		out.ChatFontSize = t.ChatFontSize
	}
	if t.CodeFontSize != 0 {
		if t.CodeFontSize < 11 || t.CodeFontSize > 20 {
			return TypographyConfig{}, fmt.Errorf("codeFontSize out of range [11, 20]: %d", t.CodeFontSize)
		}
		out.CodeFontSize = t.CodeFontSize
	}
	if t.LineHeight != 0 {
		rounded := math.Round(t.LineHeight*100) / 100
		if rounded < 1.3 || rounded > 2.0 {
			return TypographyConfig{}, fmt.Errorf("lineHeight out of range [1.3, 2.0]: %v", t.LineHeight)
		}
		out.LineHeight = rounded
	}
	density, ok := NormalizeUIDensity(t.UIDensity)
	if !ok {
		return TypographyConfig{}, fmt.Errorf("invalid uiDensity %q", t.UIDensity)
	}
	if density != UIDensityStandard {
		out.UIDensity = density
	}
	return out, nil
}

func MergeTypographyConfig(base TypographyConfig, patch TypographyPatch) (TypographyConfig, error) {
	if patch.Reset != nil && *patch.Reset {
		return TypographyConfig{}, nil
	}
	merged := base
	if patch.Preset != nil {
		merged.Preset = *patch.Preset
	}
	if patch.FontSans != nil {
		merged.FontSans = *patch.FontSans
	}
	if patch.FontMono != nil {
		merged.FontMono = *patch.FontMono
	}
	if patch.ChatFontSize != nil {
		merged.ChatFontSize = *patch.ChatFontSize
	}
	if patch.CodeFontSize != nil {
		merged.CodeFontSize = *patch.CodeFontSize
	}
	if patch.LineHeight != nil {
		merged.LineHeight = *patch.LineHeight
	}
	if patch.UIDensity != nil {
		merged.UIDensity = *patch.UIDensity
	}
	return ValidateTypographyConfig(merged)
}

func ParseTypographyConfig(raw any) TypographyConfig {
	if raw == nil {
		return TypographyConfig{}
	}
	b, err := json.Marshal(raw)
	if err != nil {
		return TypographyConfig{}
	}
	var cfg TypographyConfig
	if json.Unmarshal(b, &cfg) != nil {
		return TypographyConfig{}
	}
	valid, err := ValidateTypographyConfig(cfg)
	if err != nil {
		return TypographyConfig{}
	}
	return valid
}

func TypographyConfigEqual(a, b TypographyConfig) bool {
	return a.Preset == b.Preset &&
		a.FontSans == b.FontSans &&
		a.FontMono == b.FontMono &&
		a.ChatFontSize == b.ChatFontSize &&
		a.CodeFontSize == b.CodeFontSize &&
		a.LineHeight == b.LineHeight &&
		a.UIDensity == b.UIDensity
}

func NormalizeLaunchMode(raw string) (string, bool) {
	switch strings.TrimSpace(strings.ToLower(raw)) {
	case LaunchModeAutoRelaunch:
		return LaunchModeAutoRelaunch, true
	case LaunchModeLauncher:
		return LaunchModeLauncher, true
	case LaunchModeOff:
		return LaunchModeOff, true
	default:
		return "", false
	}
}

// ResolveAutoRelaunch determines whether sidecar cold-start auto-relaunch is enabled.
// Precedence: explicit top-level autoRelaunch -> legacy launchMode -> legacy modules.cdpAutoRelaunch -> false.
func ResolveAutoRelaunch(rawAuto any, hasAuto bool, rawLaunchMode string, modules map[string]any) bool {
	if hasAuto {
		return Truthy(rawAuto)
	}
	if mode, ok := NormalizeLaunchMode(rawLaunchMode); ok {
		return mode == LaunchModeAutoRelaunch
	}
	if v, ok := modules["cdpAutoRelaunch"]; ok {
		return Truthy(v)
	}
	return DefaultAutoRelaunch
}

type Endpoint struct {
	Channel          string `json:"channel"`
	PortFile         string `json:"portFile"`
	FallbackPort     int    `json:"fallbackPort"`
	ChannelInstalled bool   `json:"channelInstalled"`
}

type CliOpts struct {
	SafeMode bool
	RunOnce  bool
	Disable  bool
	Channel  string
	PortFile string
}

type ActiveConfig struct {
	Enabled              bool
	Channel              string
	Theme                string
	Preset               string
	TelemetryLayout      string
	TelemetryCacheMode   string
	DynamicBackground    bool
	SceneResolution      string
	SceneQuality         string
	ThemeSettings        map[string]ThemeBackdropOverride
	Typography           TypographyConfig
	PrivacyMode          string
	TaskNotifySound      bool
	TaskNotifyDesktop    bool
	SendEffect           bool
	IntroAnimation       bool
	AdaptivePower        bool
	AutoTheme            AutoThemeConfig
	Prompts              []PromptTemplate
	AutoRelaunch         bool
	ContextLimit         any
	ManualContextLimit   float64
	FallbackContextLimit float64
	Modules              map[string]any
	ThemeVars            map[string]any
	Selectors            map[string]any
	AllowedOrigins       []string
	Endpoints            []Endpoint
	HasCustomJS          bool
}

func (c *ActiveConfig) ModuleOn(name string) bool {
	return Truthy(c.Modules[name])
}

func Truthy(v any) bool {
	switch t := v.(type) {
	case nil:
		return false
	case bool:
		return t
	case float64:
		return t != 0 && !math.IsNaN(t)
	case string:
		return t != ""
	default:
		return true
	}
}

func ToNumber(v any) float64 {
	switch t := v.(type) {
	case nil:
		return 0
	case bool:
		if t {
			return 1
		}
		return 0
	case float64:
		return t
	case string:
		s := strings.TrimSpace(t)
		if s == "" {
			return 0
		}
		f, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return math.NaN()
		}
		return f
	default:
		return math.NaN()
	}
}

func strOf(v any) string {
	switch t := v.(type) {
	case nil:
		return ""
	case string:
		return t
	case bool:
		return strconv.FormatBool(t)
	case float64:
		return shared.FormatJSNumber(t)
	default:
		b, _ := json.Marshal(t)
		return string(b)
	}
}

type InstallState struct {
	Version     string            `json:"version"`
	PrevVersion string            `json:"prevVersion,omitempty"`
	Features    map[string]bool   `json:"features,omitempty"`
	ArgvManaged map[string]string `json:"argvManaged"`
}

func ResolveChannelPaths(channel string, userCfg map[string]any, cli CliOpts) Endpoint {
	home, _ := os.UserHomeDir()
	isInsiders := channel == "insiders"
	appDirName := "Antigravity"
	dotName := ".antigravity"
	fallbackPort := 9222
	if isInsiders {
		appDirName = "Antigravity - Insiders"
		dotName = ".antigravity-insiders"
		fallbackPort = 9223
	}
	defaultPortFile := DefaultPortFile(appDirName)
	dotDir := filepath.Join(home, dotName)
	if raw, err := os.ReadFile(filepath.Join(dotDir, "argv.json")); err == nil {
		if p := shared.ExtractJsoncNumberProperty(string(raw), "remote-debugging-port"); p > 0 {
			fallbackPort = p
		}
	}
	portFile := cli.PortFile
	if portFile == "" {
		portFile = strOf(userCfg["portFile"])
	}
	if portFile == "" {
		portFile = defaultPortFile
	}
	installed := shared.FileExists(portFile) || shared.FileExists(filepath.Dir(defaultPortFile)) || shared.FileExists(dotDir)
	if fp := ToNumber(userCfg["fallbackPort"]); fp > 0 {
		fallbackPort = int(fp)
	}
	return Endpoint{
		Channel:          channel,
		PortFile:         portFile,
		FallbackPort:     fallbackPort,
		ChannelInstalled: installed,
	}
}

func DefaultPortFile(appDirName string) string {
	home, _ := os.UserHomeDir()
	switch runtime.GOOS {
	case "darwin":
		return filepath.Join(home, "Library", "Application Support", appDirName, "DevToolsActivePort")
	case "windows":
		appData := os.Getenv("APPDATA")
		if appData == "" {
			appData = filepath.Join(home, "AppData", "Roaming")
		}
		return filepath.Join(appData, appDirName, "DevToolsActivePort")
	default:
		xdg := os.Getenv("XDG_CONFIG_HOME")
		if xdg == "" {
			xdg = filepath.Join(home, ".config")
		}
		return filepath.Join(xdg, appDirName, "DevToolsActivePort")
	}
}

func ResolveActiveChannelEndpoints(mode string, userCfg map[string]any, cli CliOpts) []Endpoint {
	explicit := cli.PortFile != "" || strOf(userCfg["portFile"]) != ""
	if explicit {
		ch := "stable"
		if mode == "insiders" {
			ch = "insiders"
		}
		return []Endpoint{ResolveChannelPaths(ch, userCfg, cli)}
	}
	if mode == "stable" || mode == "insiders" {
		return []Endpoint{ResolveChannelPaths(mode, userCfg, cli)}
	}
	return []Endpoint{ResolveChannelPaths("stable", userCfg, cli), ResolveChannelPaths("insiders", userCfg, cli)}
}

func NormalizeOverrideDict(raw map[string]any) map[string]string {
	out := map[string]string{}
	if raw == nil {
		return out
	}
	src := raw
	if exact, ok := raw["exact"].(map[string]any); ok {
		src = exact
	}
	for k, v := range src {
		if strings.HasPrefix(k, "_") {
			continue
		}
		if s, ok := v.(string); ok {
			out[k] = s
		}
	}
	return out
}
