package pane

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	agyprism "github.com/GaoGeng12138/AgyPrism"
	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
	"github.com/GaoGeng12138/AgyPrism/internal/installer"
	"github.com/GaoGeng12138/AgyPrism/internal/metrics"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
	"github.com/GaoGeng12138/AgyPrism/internal/updater"
)

type DoctorStatus struct {
	OK           bool   `json:"ok"`
	Summary      string `json:"summary"`
	CdpReachable bool   `json:"cdpReachable"`
}

const defaultMaxMetricsStreams = 2

type sseStream struct {
	cid   string
	evict chan struct{}
	once  sync.Once
}

func (s *sseStream) close() {
	s.once.Do(func() { close(s.evict) })
}

type API struct {
	PublishedTheme   func(string) (bundle.ThemePack, string, bool)
	RootDir          string
	Source           bundle.Source
	Updater          *updater.Updater
	OnConfigChanged  func()
	Doctor           func() DoctorStatus
	OpenDir          func(dir string) error
	OpenURL          func(targetURL string) error
	Platform         string
	CreateLauncherFn func(channel string) (string, error)
	FindLauncher     func(channel string) string
	RevealLauncherFn func(path string) error
	Metrics          func(cid string) (*metrics.Payload, bool)
	Ledger           func(days int) *metrics.LedgerSnapshot
	WatchCid         func(cid string)
	SetPaneWatched   func(cids []string)
	Subscribe        func() (<-chan string, func())
	MaxStreams       int

	cfgMu    sync.RWMutex
	watchMu  sync.Mutex
	streamMu sync.Mutex
	streams  []*sseStream
}

var ErrInvalidSettings = errors.New("invalid settings patch")

type SettingsPatch struct {
	Enabled            *bool                                    `json:"enabled"`
	Theme              *string                                  `json:"theme"`
	TelemetryLayout    *string                                  `json:"telemetryLayout"`
	TelemetryCacheMode *string                                  `json:"telemetryCacheMode"`
	DynamicBackground  *bool                                    `json:"dynamicBackground"`
	SceneResolution    *string                                  `json:"sceneResolution"`
	SceneQuality       *string                                  `json:"sceneQuality"`
	ThemeSettings      map[string]*bundle.ThemeBackdropOverride `json:"themeSettings"`
	Typography         *bundle.TypographyPatch                  `json:"typography"`
	PrivacyMode        any                                      `json:"privacyMode"`
	TaskNotifySound    *bool                                    `json:"taskNotifySound"`
	TaskNotifyDesktop  *bool                                    `json:"taskNotifyDesktop"`
	SendEffect         *bool                                    `json:"sendEffect"`
	IntroAnimation     *bool                                    `json:"introAnimation"`
	AdaptivePower      *bool                                    `json:"adaptivePower"`
	AutoTheme          *bundle.AutoThemeConfig                  `json:"autoTheme"`
	Prompts            *[]bundle.PromptTemplate                 `json:"prompts"`
	AutoUpdate         *bool                                    `json:"autoUpdate"`
	AutoRelaunch       *bool                                    `json:"autoRelaunch"`
	Modules            map[string]bool                          `json:"modules"`
}

type SettingsView struct {
	Version           string                  `json:"version"`
	PrevVersion       string                  `json:"prevVersion,omitempty"`
	RollbackAvailable bool                    `json:"rollbackAvailable"`
	Platform          string                  `json:"platform"`
	LauncherPath      string                  `json:"launcherPath,omitempty"`
	Config            SettingsValues          `json:"config"`
	Themes            []bundle.ThemeManifest  `json:"themes"`
	ThemeHashes       map[string]string       `json:"themeHashes,omitempty"`
	ThemeErrors       []bundle.ThemeLoadError `json:"themeErrors,omitempty"`
	UserThemesDir     string                  `json:"userThemesDir,omitempty"`
	InstalledFeatures map[string]bool         `json:"installedFeatures"`
	Update            updater.Status          `json:"update"`
}

// StudioSnapshot captures a consistent single-read view of config, discovered theme packs,
// compiled active Studio CSS, and preview tokens so each RPC/HTTP call scans disk once.
type StudioSnapshot struct {
	Cursor     string
	Settings   SettingsView
	Source     bundle.Source
	Packs      []bundle.ThemePack
	ThemeCSS   string
	PreviewCSS string
}

type SettingsValues struct {
	Enabled            bool                                    `json:"enabled"`
	Theme              string                                  `json:"theme"`
	Preset             string                                  `json:"preset,omitempty"`
	TelemetryLayout    string                                  `json:"telemetryLayout"`
	TelemetryCacheMode string                                  `json:"telemetryCacheMode"`
	DynamicBackground  bool                                    `json:"dynamicBackground"`
	SceneResolution    string                                  `json:"sceneResolution"`
	SceneQuality       string                                  `json:"sceneQuality"`
	ThemeSettings      map[string]bundle.ThemeBackdropOverride `json:"themeSettings"`
	Typography         bundle.TypographyConfig                 `json:"typography"`
	PrivacyMode        string                                  `json:"privacyMode"`
	TaskNotifySound    bool                                    `json:"taskNotifySound"`
	TaskNotifyDesktop  bool                                    `json:"taskNotifyDesktop"`
	SendEffect         bool                                    `json:"sendEffect"`
	IntroAnimation     bool                                    `json:"introAnimation"`
	AdaptivePower      bool                                    `json:"adaptivePower"`
	AutoTheme          bundle.AutoThemeConfig                  `json:"autoTheme"`
	Prompts            []bundle.PromptTemplate                 `json:"prompts"`
	AutoUpdate         bool                                    `json:"autoUpdate"`
	AutoRelaunch       bool                                    `json:"autoRelaunch"`
	Modules            map[string]bool                         `json:"modules"`
}

type ThemesView struct {
	Active      string                  `json:"active"`
	Themes      []bundle.ThemeManifest  `json:"themes"`
	ThemeErrors []bundle.ThemeLoadError `json:"themeErrors,omitempty"`
}

type configLoadState int

const (
	configMissing configLoadState = iota
	configValid
	configCorrupt
)

type loadedConfig struct {
	raw   map[string]any
	bytes []byte
	state configLoadState
}

func (c loadedConfig) get(k string) (any, bool) {
	v, ok := c.raw[k]
	return v, ok
}

func (c loadedConfig) corrupt() bool {
	return c.state == configCorrupt
}

func (c loadedConfig) customJSEnabled() bool {
	if c.corrupt() {
		return false
	}
	return customJSEnabledFromGetter(c.get)
}

func (c loadedConfig) cursorBytes() []byte {
	if c.corrupt() && len(c.bytes) == 0 {
		return []byte("corrupt")
	}
	return c.bytes
}

func (a *API) readConfigBytes() ([]byte, bool, error) {
	if strings.TrimSpace(a.RootDir) == "" {
		return nil, false, nil
	}
	a.cfgMu.RLock()
	defer a.cfgMu.RUnlock()
	data, err := os.ReadFile(filepath.Join(a.RootDir, "user", "config.json"))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, false, nil
		}
		return nil, true, err
	}
	return data, true, nil
}

func decodeConfig(data []byte) (map[string]any, bool) {
	if len(data) == 0 {
		return map[string]any{}, false
	}
	var raw map[string]any
	if err := json.Unmarshal([]byte(shared.StripUtf8Bom(string(data))), &raw); err != nil || raw == nil {
		return map[string]any{}, false
	}
	return raw, true
}

func (a *API) loadConfig() loadedConfig {
	data, exists, err := a.readConfigBytes()
	if !exists {
		return loadedConfig{raw: map[string]any{}, state: configMissing}
	}
	if err != nil {
		return loadedConfig{raw: map[string]any{}, state: configCorrupt}
	}
	raw, ok := decodeConfig(data)
	if !ok {
		return loadedConfig{raw: map[string]any{}, bytes: data, state: configCorrupt}
	}
	return loadedConfig{raw: raw, bytes: data, state: configValid}
}

func customJSEnabledFromGetter(get func(string) (any, bool)) bool {
	if rawMods, ok := get("modules"); ok {
		switch m := rawMods.(type) {
		case map[string]any:
			if v, exists := m["customJs"]; exists {
				return bundle.Truthy(v)
			}
		case *shared.OrderedMap:
			if v, exists := m.Get("customJs"); exists {
				return bundle.Truthy(v)
			}
		}
	}
	return true
}

func (a *API) userCustomJSEnabled() bool {
	return a.loadConfig().customJSEnabled()
}

func (a *API) themeSourceForCustomJS(customJSEnabled bool) bundle.Source {
	src := a.Source
	if src.FS == nil {
		src = bundle.EmbeddedSource()
	}
	if strings.TrimSpace(src.UserThemesDir) == "" && strings.TrimSpace(a.RootDir) != "" {
		src = src.WithUserThemes(filepath.Join(a.RootDir, "user", "themes"), !customJSEnabled)
	} else if strings.TrimSpace(src.UserThemesDir) != "" && !customJSEnabled {
		src.DisableUserJS = true
	}
	return src
}

// ThemeSource returns the effective bundle.Source including <RootDir>/user/themes overlay.
func (a *API) ThemeSource() bundle.Source {
	return a.themeSourceForCustomJS(a.userCustomJSEnabled())
}

func (a *API) themeSource() bundle.Source {
	return a.ThemeSource()
}

func resolvePackInSlice(requested string, packs []bundle.ThemePack) (string, *bundle.ThemePack) {
	if len(packs) == 0 {
		return "", nil
	}
	manifests := make([]bundle.ThemeManifest, len(packs))
	for i := range packs {
		manifests[i] = packs[i].Manifest
	}
	resolved := bundle.ResolveThemeIDFromManifests(requested, manifests)
	for i := range packs {
		if packs[i].Manifest.ID == resolved {
			return resolved, &packs[i]
		}
	}
	return resolved, nil
}

func packCSSForScope(pack *bundle.ThemePack, scope string) string {
	css, _ := scopedAsset(pack, scope)
	return css
}

func scopedAsset(pack *bundle.ThemePack, scope string) (string, string) {
	if pack == nil {
		return "", ""
	}
	switch strings.ToLower(strings.TrimSpace(scope)) {
	case "pane":
		return pack.PaneCSS(), pack.DockRevision
	case "studio", "tokens":
		return pack.StudioCSS(), pack.StudioRevision
	case "swarm":
		return pack.SwarmCSS(), pack.SwarmRevision
	default:
		return pack.HostCSS(), pack.HostRevision
	}
}

func (a *API) ReadStudioPreviewCSS() string {
	return bundle.CompileStudioPreviewTokens(a.themeSource())
}

func (a *API) ReadStudioSnapshot() StudioSnapshot {
	snap, _ := a.ReadStudioSnapshotSince("")
	return snap
}

// ReadStudioSnapshotSince checks the cursor before discovery so edits made
// during compilation remain visible to the next poll.
func (a *API) ReadStudioSnapshotSince(known string) (StudioSnapshot, bool) {
	cfg := a.loadConfig()
	src := a.themeSourceForCustomJS(cfg.customJSEnabled())
	cursor := src.ThemeCursor(cfg.cursorBytes())
	if known == cursor {
		return StudioSnapshot{Cursor: cursor}, false
	}
	packs, themeErrs := src.DiscoverThemesWithErrors()
	settings := a.buildSettingsViewWithPacks(cfg.get, cfg.corrupt(), packs, themeErrs)
	_, activePack := resolvePackInSlice(settings.Config.Theme, packs)
	return StudioSnapshot{
		Cursor:     cursor,
		Settings:   settings,
		Source:     src,
		Packs:      packs,
		ThemeCSS:   packCSSForScope(activePack, "studio"),
		PreviewCSS: bundle.CompileStudioPreviewTokensFromPacks(packs),
	}, true
}

func (a *API) handle(w http.ResponseWriter, r *http.Request) bool {
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		return false
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")

	switch r.URL.Path {
	case "/api/themes/css":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		q := r.URL.Query()
		reqTheme := strings.TrimSpace(q.Get("theme"))
		scope := q.Get("scope")
		var css string
		if a.PublishedTheme != nil {
			if pack, preset, ok := a.PublishedTheme(reqTheme); ok {
				if preset != "" {
					w.Header().Set("X-AgyPrism-Preset", preset)
				}
				w.Header().Set("X-AgyPrism-Theme", pack.Manifest.ID)
				var revision string
				css, revision = scopedAsset(&pack, scope)
				w.Header().Set("X-AgyPrism-Revision", revision)
			}
		} else if reqTheme == "" {
			cfg := a.loadConfig()
			src := a.themeSourceForCustomJS(cfg.customJSEnabled())
			packs, themeErrs := src.DiscoverThemesWithErrors()
			s := a.buildSettingsViewWithPacks(cfg.get, cfg.corrupt(), packs, themeErrs)
			themeEnabled := s.Config.Enabled && s.Config.Modules["theme"] && s.InstalledFeatures["theme"]
			if themeEnabled {
				if s.Config.Preset != "" {
					w.Header().Set("X-AgyPrism-Preset", s.Config.Preset)
				}
				w.Header().Set("X-AgyPrism-Theme", s.Config.Theme)
				_, pack := resolvePackInSlice(s.Config.Theme, packs)
				var revision string
				css, revision = scopedAsset(pack, scope)
				w.Header().Set("X-AgyPrism-Revision", revision)
			}
		} else {
			resolved, resolvedCSS, revision := a.ReadThemeAsset(reqTheme, scope)
			w.Header().Set("X-AgyPrism-Revision", revision)
			css = resolvedCSS
			if resolved != "" {
				w.Header().Set("X-AgyPrism-Theme", resolved)
			}
		}
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, css)
		return true
	case "/api/metrics":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		cid := strings.TrimSpace(r.URL.Query().Get("cid"))
		if cid != "" {
			a.syncPaneWatched(cid)
		}
		var payload *metrics.Payload
		var ready bool
		if cid != "" && a.Metrics != nil {
			payload, ready = a.Metrics(cid)
		}
		var raw []byte
		if payload != nil {
			if b, err := payload.RawPaneJSON(); err == nil {
				raw = b
			}
		}
		cidJSON, _ := json.Marshal(cid)
		buf := make([]byte, 0, 48+len(cidJSON)+len(raw))
		buf = append(buf, `{"cid":`...)
		buf = append(buf, cidJSON...)
		buf = append(buf, `,"ready":`...)
		buf = strconv.AppendBool(buf, ready)
		buf = append(buf, `,"payload":`...)
		if len(raw) > 0 {
			buf = append(buf, raw...)
		} else {
			buf = append(buf, "null"...)
		}
		buf = append(buf, "}\n"...)
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(buf)
		return true
	case "/api/metrics/stream":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		a.handleMetricsStream(w, r)
		return true
	case "/api/metrics/ledger":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return true
		}
		days := 7
		if rawDays := strings.TrimSpace(r.URL.Query().Get("days")); rawDays != "" {
			if n, err := strconv.Atoi(rawDays); err == nil {
				days = n
			}
		}
		var snap *metrics.LedgerSnapshot
		if a.Ledger != nil {
			snap = a.Ledger(days)
		}
		if snap == nil {
			snap = &metrics.LedgerSnapshot{Days: days}
		}
		raw, err := json.Marshal(snap)
		if err != nil {
			http.Error(w, "failed to marshal ledger", http.StatusInternalServerError)
			return true
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(raw)
		return true
	default:
		return false
	}
}

func (a *API) DoctorStatus() DoctorStatus {
	if a.Doctor != nil {
		return a.Doctor()
	}
	return DoctorStatus{OK: true, Summary: "运行正常", CdpReachable: true}
}

func (a *API) OpenUserDir() (string, error) {
	return a.OpenUserSubdir("")
}

func (a *API) OpenUserSubdir(sub string) (string, error) {
	dir := filepath.Join(a.RootDir, "user")
	switch strings.TrimSpace(sub) {
	case "themes":
		dir = filepath.Join(dir, "themes")
	}
	_ = os.MkdirAll(dir, 0o700)
	opener := a.OpenDir
	if opener == nil {
		opener = openFolderInOS
	}
	return dir, opener(dir)
}

const RepoBaseURL = "https://github.com/GaoGeng12138/AgyPrism"

// OpenIssuePage 在用户默认系统浏览器中打开 AgyPrism 的 GitHub Issues 或 Releases 页面。
// 当 kind 为 "new" 时自动附带当前版本、系统平台、激活主题与连接诊断信息，方便用户一键提交问题。
func (a *API) OpenIssuePage(kind string) (string, error) {
	mode := strings.ToLower(strings.TrimSpace(kind))
	targetURL := RepoBaseURL + "/issues"
	switch mode {
	case "list":
		targetURL = RepoBaseURL + "/issues"
	case "releases":
		targetURL = RepoBaseURL + "/releases"
	default:
		ver := agyprism.Version
		if a.Updater != nil {
			if st := a.Updater.Status(); strings.TrimSpace(st.CurrentVersion) != "" {
				ver = strings.TrimSpace(st.CurrentVersion)
			}
		}
		cfg := a.loadConfig()
		theme, _ := cfg.raw["theme"].(string)
		if strings.TrimSpace(theme) == "" {
			theme = "default"
		}
		doc := a.DoctorStatus()
		cdpLabel := "已连接"
		if !doc.CdpReachable {
			cdpLabel = "未连接"
		}
		body := fmt.Sprintf(
			"### 问题描述\n请在此描述您遇到的问题或功能建议（可直接粘贴截图）：\n\n\n### 复现步骤\n1. \n2. \n\n### 环境诊断信息\n- **AgyPrism 版本**: v%s\n- **系统平台**: %s/%s\n- **当前主题**: %s\n- **调试端口状态**: %s\n",
			strings.TrimPrefix(ver, "v"),
			a.platform(),
			runtime.GOARCH,
			theme,
			cdpLabel,
		)
		q := url.Values{}
		q.Set("title", "[问题反馈] ")
		q.Set("body", body)
		targetURL = RepoBaseURL + "/issues/new?" + q.Encode()
	}
	opener := a.OpenURL
	if opener == nil {
		opener = openURLInOS
	}
	return targetURL, opener(targetURL)
}

func (a *API) platform() string {
	if strings.TrimSpace(a.Platform) != "" {
		return strings.TrimSpace(a.Platform)
	}
	return runtime.GOOS
}

func (a *API) findLauncher(channel string) string {
	if a.FindLauncher != nil {
		return a.FindLauncher(channel)
	}
	return installer.FindCdpLauncher(channel)
}

func (a *API) createLauncher(channel string) (string, error) {
	if a.CreateLauncherFn != nil {
		return a.CreateLauncherFn(channel)
	}
	installer.EnsureCdpLaunchers(channel, true)
	p := installer.FindCdpLauncher(channel)
	if p == "" {
		return "", errors.New("未检测到 Antigravity 安装位置，无法创建带参数快捷方式")
	}
	return p, nil
}

func (a *API) readConfigChannel() string {
	cfg := a.loadConfig()
	if ch, ok := cfg.raw["channel"].(string); ok && strings.TrimSpace(ch) != "" {
		return strings.TrimSpace(ch)
	}
	return "auto"
}

func (a *API) CreateLauncher() (string, error) {
	return a.createLauncher(a.readConfigChannel())
}

func (a *API) RevealLauncher() (string, error) {
	path := a.findLauncher(a.readConfigChannel())
	if path == "" {
		return "", errors.New("尚未创建带参数快捷方式，请先点击「创建快捷方式」")
	}
	revealer := a.RevealLauncherFn
	if revealer == nil {
		revealer = revealPathInOS
	}
	return path, revealer(path)
}

func (a *API) ReadAutoUpdate() bool {
	cfg := a.loadConfig()
	if cfg.state != configValid {
		return false
	}
	v, ok := cfg.raw["autoUpdate"]
	return ok && bundle.Truthy(v)
}

func (a *API) ReadThemes() ThemesView {
	cfg := a.loadConfig()
	src := a.themeSourceForCustomJS(cfg.customJSEnabled())
	manifests, errs := src.ThemeManifestsWithErrors()
	rawTheme, _ := cfg.raw["theme"].(string)
	return ThemesView{
		Active:      bundle.ResolveThemeIDFromManifests(rawTheme, manifests),
		Themes:      manifests,
		ThemeErrors: errs,
	}
}

func (a *API) ReadThemeCSSResolved(requested, scope string) (string, string) {
	id, css, _ := a.ReadThemeAsset(requested, scope)
	return id, css
}
func (a *API) ReadThemeAsset(requested, scope string) (string, string, string) {
	cfg := a.loadConfig()
	want := strings.TrimSpace(requested)
	if want == "" {
		want, _ = cfg.raw["theme"].(string)
	}
	src := a.themeSourceForCustomJS(cfg.customJSEnabled())
	packs := src.DiscoverThemes()
	resolved, pack := resolvePackInSlice(want, packs)
	if pack == nil {
		return "", "", ""
	}
	css, revision := scopedAsset(pack, scope)
	return resolved, css, revision
}

func (a *API) ReadThemeCSS(requested, scope string) string {
	_, css := a.ReadThemeCSSResolved(requested, scope)
	return css
}

func (a *API) ReadSettings() SettingsView {
	cfg := a.loadConfig()
	src := a.themeSourceForCustomJS(cfg.customJSEnabled())
	packs, themeErrs := src.DiscoverThemesWithErrors()
	return a.buildSettingsViewWithPacks(cfg.get, cfg.corrupt(), packs, themeErrs)
}

func (a *API) buildSettingsViewWithPacks(get func(string) (any, bool), corrupt bool, packs []bundle.ThemePack, themeErrs []bundle.ThemeLoadError) SettingsView {
	manifests := make([]bundle.ThemeManifest, 0, len(packs))
	themeHashes := make(map[string]string, len(packs))
	for i := range packs {
		m := packs[i].Manifest
		m.Revision = packs[i].StudioRevision
		themeHashes[m.ID] = m.Revision
		manifests = append(manifests, m)
	}
	var rawTheme string
	if v, ok := get("theme"); ok {
		rawTheme, _ = v.(string)
	}
	themeID := bundle.ResolveThemeIDFromManifests(rawTheme, manifests)

	var preset string
	if v, ok := get("preset"); ok {
		if s, ok := v.(string); ok {
			s = strings.TrimSpace(strings.ToLower(s))
			if s == "dark" || s == "light" {
				preset = s
			}
		}
	}

	layout := "compact"
	if v, ok := get("telemetryLayout"); ok {
		if s, ok := v.(string); ok && (s == "compact" || s == "detailed") {
			layout = s
		}
	}
	cacheMode := "session"
	if v, ok := get("telemetryCacheMode"); ok {
		if s, ok := v.(string); ok && (s == "session" || s == "step") {
			cacheMode = s
		}
	}
	dynamicBackground := true
	if v, ok := get("dynamicBackground"); ok {
		if b, ok := v.(bool); ok {
			dynamicBackground = b
		}
	}
	rawSceneRes := ""
	if v, ok := get("sceneResolution"); ok {
		rawSceneRes, _ = v.(string)
	}
	sceneResolution := bundle.ResolveSceneResolution(rawSceneRes)
	rawSceneQuality := ""
	if v, ok := get("sceneQuality"); ok {
		rawSceneQuality, _ = v.(string)
	}
	sceneQuality := bundle.ResolveSceneQuality(rawSceneQuality)
	var rawThemeSettings any
	if v, ok := get("themeSettings"); ok {
		rawThemeSettings = v
	}
	themeSettings := bundle.ParseThemeSettingsMap(rawThemeSettings)
	var rawTypography any
	if v, ok := get("typography"); ok {
		rawTypography = v
	}
	typography := bundle.ParseTypographyConfig(rawTypography)
	privacyMode := bundle.DefaultPrivacyMode
	if v, ok := get("privacyMode"); ok {
		privacyMode = bundle.ResolvePrivacyMode(v)
	}
	taskNotifySound := true
	if v, ok := get("taskNotifySound"); ok {
		taskNotifySound = bundle.Truthy(v)
	}
	taskNotifyDesktop := true
	if v, ok := get("taskNotifyDesktop"); ok {
		taskNotifyDesktop = bundle.Truthy(v)
	}
	sendEffect := true
	if v, ok := get("sendEffect"); ok {
		sendEffect = bundle.Truthy(v)
	}
	introAnimation := true
	if v, ok := get("introAnimation"); ok {
		introAnimation = bundle.Truthy(v)
	}
	adaptivePower := true
	if v, ok := get("adaptivePower"); ok {
		adaptivePower = bundle.Truthy(v)
	}
	var rawAutoTheme any
	if v, ok := get("autoTheme"); ok {
		rawAutoTheme = v
	}
	autoTheme := bundle.ParseAutoThemeConfig(rawAutoTheme)
	var rawPrompts any
	if v, ok := get("prompts"); ok {
		rawPrompts = v
	}
	prompts := bundle.ParsePromptTemplates(rawPrompts)
	enabled := !corrupt
	if !corrupt {
		if v, ok := get("enabled"); ok {
			enabled = bundle.Truthy(v)
		}
	}
	autoUpdate := false
	if v, ok := get("autoUpdate"); ok {
		autoUpdate = bundle.Truthy(v)
	}
	channel := "auto"
	if v, ok := get("channel"); ok {
		if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
			channel = strings.TrimSpace(s)
		}
	}

	mods := make(map[string]bool, len(bundle.ModuleKeys))
	for _, k := range bundle.ModuleKeys {
		mods[k] = true
	}
	if corrupt {
		mods["customJs"] = false
	}
	rawModsMap := map[string]any{}
	if rawMods, ok := get("modules"); ok {
		switch m := rawMods.(type) {
		case map[string]any:
			rawModsMap = m
			for _, k := range bundle.ModuleKeys {
				if v, exists := m[k]; exists {
					mods[k] = bundle.Truthy(v)
				}
			}
		case *shared.OrderedMap:
			for _, k := range m.Keys() {
				if v, exists := m.Get(k); exists {
					rawModsMap[k] = v
				}
			}
			for _, k := range bundle.ModuleKeys {
				if v, exists := m.Get(k); exists {
					mods[k] = bundle.Truthy(v)
				}
			}
		}
	}

	plat := a.platform()
	rawAuto, hasAuto := get("autoRelaunch")
	rawLM := ""
	if v, ok := get("launchMode"); ok {
		rawLM, _ = v.(string)
	}
	autoRelaunch := bundle.ResolveAutoRelaunch(rawAuto, hasAuto, rawLM, rawModsMap)
	launcherPath := a.findLauncher(channel)

	features := map[string]bool{"theme": true, "i18n": true, "metrics": true, "fixes": true}
	var st bundle.InstallState
	if shared.ReadJSONFile(filepath.Join(a.RootDir, "state.json"), &st) && len(st.Features) > 0 {
		for _, k := range []string{"theme", "i18n", "metrics", "fixes"} {
			if v, ok := st.Features[k]; ok {
				features[k] = v
			}
		}
	}

	ver := agyprism.Version
	var prevVer string
	var rollbackAvail bool
	updStatus := updater.Status{Phase: "idle", CurrentVersion: ver}
	if a.Updater != nil {
		updStatus = a.Updater.Status()
		if updStatus.CurrentVersion != "" {
			ver = updStatus.CurrentVersion
		}
		prevVer = a.Updater.PrevVersion()
		rollbackAvail = a.Updater.RollbackAvailable()
	}

	userThemesDir := ""
	if strings.TrimSpace(a.RootDir) != "" {
		userThemesDir = filepath.Join(a.RootDir, "user", "themes")
	}
	return SettingsView{
		Version:           ver,
		PrevVersion:       prevVer,
		RollbackAvailable: rollbackAvail,
		Platform:          plat,
		LauncherPath:      launcherPath,
		Config: SettingsValues{
			Enabled:            enabled,
			Theme:              themeID,
			Preset:             preset,
			TelemetryLayout:    layout,
			TelemetryCacheMode: cacheMode,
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
			AutoUpdate:         autoUpdate,
			AutoRelaunch:       autoRelaunch,
			Modules:            mods,
		},
		Themes:            manifests,
		ThemeHashes:       themeHashes,
		ThemeErrors:       themeErrs,
		UserThemesDir:     userThemesDir,
		InstalledFeatures: features,
		Update:            updStatus,
	}
}

type settingsValidationError struct{ msg string }

func (e settingsValidationError) Error() string { return e.msg }
func (e settingsValidationError) Unwrap() error { return ErrInvalidSettings }

func (a *API) SaveSettings(patch SettingsPatch) (SettingsView, error) {
	snap, err := a.saveSettingsInternal(patch, false)
	if err != nil {
		return SettingsView{}, err
	}
	return snap.Settings, nil
}

func (a *API) SaveSettingsSnapshot(patch SettingsPatch) (StudioSnapshot, error) {
	return a.saveSettingsInternal(patch, true)
}

func (a *API) saveSettingsInternal(patch SettingsPatch, includePreview bool) (StudioSnapshot, error) {
	if patch.TelemetryLayout != nil && *patch.TelemetryLayout != "compact" && *patch.TelemetryLayout != "detailed" {
		return StudioSnapshot{}, settingsValidationError{"无效的 telemetryLayout 值"}
	}
	if patch.TelemetryCacheMode != nil && *patch.TelemetryCacheMode != "session" && *patch.TelemetryCacheMode != "step" {
		return StudioSnapshot{}, settingsValidationError{"无效的 telemetryCacheMode 值"}
	}
	if patch.SceneResolution != nil {
		norm, ok := bundle.NormalizeSceneResolution(*patch.SceneResolution)
		if !ok {
			return StudioSnapshot{}, settingsValidationError{"无效的 sceneResolution 值"}
		}
		*patch.SceneResolution = norm
	}
	if patch.SceneQuality != nil {
		norm, ok := bundle.NormalizeSceneQuality(*patch.SceneQuality)
		if !ok {
			return StudioSnapshot{}, settingsValidationError{"无效的 sceneQuality 值"}
		}
		*patch.SceneQuality = norm
	}
	if len(patch.ThemeSettings) > 0 {
		for tid, ov := range patch.ThemeSettings {
			cleanID := strings.TrimSpace(tid)
			if !bundle.IsValidThemeID(cleanID) {
				return StudioSnapshot{}, settingsValidationError{"无效的 themeSettings 主题 ID"}
			}
			if ov == nil {
				continue
			}
			valid, err := bundle.ValidateThemeBackdropOverride(*ov)
			if err != nil {
				return StudioSnapshot{}, settingsValidationError{"无效的主题背景参数：" + err.Error()}
			}
			v := valid
			patch.ThemeSettings[tid] = &v
		}
	}

	if patch.Typography != nil {
		if _, err := bundle.MergeTypographyConfig(bundle.TypographyConfig{}, *patch.Typography); err != nil {
			return StudioSnapshot{}, settingsValidationError{"无效的排版参数：" + err.Error()}
		}
	}
	if patch.AutoTheme != nil {
		validAT, err := bundle.ValidateAutoThemeConfig(*patch.AutoTheme)
		if err != nil {
			return StudioSnapshot{}, settingsValidationError{"无效的自动切主题参数：" + err.Error()}
		}
		patch.AutoTheme = &validAT
	}
	if patch.Prompts != nil {
		validP, err := bundle.ValidatePromptTemplates(*patch.Prompts)
		if err != nil {
			return StudioSnapshot{}, settingsValidationError{"无效的快捷提示词：" + err.Error()}
		}
		patch.Prompts = &validP
	}
	var normalizedPrivacyMode string
	hasPrivacyMode := false
	if patch.PrivacyMode != nil {
		norm, ok := bundle.NormalizePrivacyMode(patch.PrivacyMode)
		if !ok {
			return StudioSnapshot{}, settingsValidationError{"无效的隐私脱敏模式（仅支持 off / light / deep）"}
		}
		normalizedPrivacyMode = norm
		hasPrivacyMode = true
	}

	if patch.Theme != nil {
		want := strings.TrimSpace(*patch.Theme)
		allowed := a.userCustomJSEnabled()
		if v, ok := patch.Modules["customJs"]; ok {
			allowed = v
		}
		if !a.themeSourceForCustomJS(allowed).CanSelectTheme(want) {
			return StudioSnapshot{}, settingsValidationError{"无效的 theme 值"}
		}
		*patch.Theme = want
	}

	cfgPath := filepath.Join(a.RootDir, "user", "config.json")
	if err := os.MkdirAll(filepath.Dir(cfgPath), 0o700); err != nil {
		return StudioSnapshot{}, err
	}

	a.cfgMu.Lock()
	doc := shared.NewOrderedMap()
	if _, err := shared.ReadJSONFileStrict(cfgPath, doc); err != nil {
		a.cfgMu.Unlock()
		return StudioSnapshot{}, fmt.Errorf("无法读取或解析 user/config.json，已取消保存以防止配置丢失：%w", err)
	}
	if patch.Theme != nil {
		doc.Set("theme", *patch.Theme)
	}
	if patch.TelemetryLayout != nil {
		doc.Set("telemetryLayout", *patch.TelemetryLayout)
	}
	if patch.TelemetryCacheMode != nil {
		doc.Set("telemetryCacheMode", *patch.TelemetryCacheMode)
	}
	if patch.DynamicBackground != nil {
		doc.Set("dynamicBackground", *patch.DynamicBackground)
	}
	if patch.SceneResolution != nil {
		doc.Set("sceneResolution", *patch.SceneResolution)
	}
	if patch.SceneQuality != nil {
		doc.Set("sceneQuality", *patch.SceneQuality)
	}
	if len(patch.ThemeSettings) > 0 {
		existingRaw, _ := doc.Get("themeSettings")
		currentMap := bundle.ParseThemeSettingsMap(existingRaw)
		for tid, ov := range patch.ThemeSettings {
			cleanID := strings.TrimSpace(tid)
			if ov == nil {
				delete(currentMap, cleanID)
				continue
			}
			merged := bundle.MergeThemeBackdropOverride(currentMap[cleanID], *ov)
			if merged.IsEmpty() {
				delete(currentMap, cleanID)
			} else {
				currentMap[cleanID] = merged
			}
		}
		if len(currentMap) == 0 {
			doc.Delete("themeSettings")
		} else {
			doc.Set("themeSettings", currentMap)
		}
	}
	if patch.Typography != nil {
		existingTypoRaw, _ := doc.Get("typography")
		currentTypo := bundle.ParseTypographyConfig(existingTypoRaw)
		mergedTypo, err := bundle.MergeTypographyConfig(currentTypo, *patch.Typography)
		if err != nil {
			a.cfgMu.Unlock()
			return StudioSnapshot{}, settingsValidationError{"无效的排版参数：" + err.Error()}
		}
		if mergedTypo.IsEmpty() {
			doc.Delete("typography")
		} else {
			doc.Set("typography", mergedTypo)
		}
	}
	if patch.AutoUpdate != nil {
		doc.Set("autoUpdate", *patch.AutoUpdate)
	}
	if hasPrivacyMode {
		doc.Set("privacyMode", normalizedPrivacyMode)
	}
	if patch.TaskNotifySound != nil {
		doc.Set("taskNotifySound", *patch.TaskNotifySound)
	}
	if patch.TaskNotifyDesktop != nil {
		doc.Set("taskNotifyDesktop", *patch.TaskNotifyDesktop)
	}
	if patch.SendEffect != nil {
		doc.Set("sendEffect", *patch.SendEffect)
	}
	if patch.IntroAnimation != nil {
		doc.Set("introAnimation", *patch.IntroAnimation)
	}
	if patch.AdaptivePower != nil {
		doc.Set("adaptivePower", *patch.AdaptivePower)
	}
	if patch.AutoTheme != nil {
		if patch.AutoTheme.IsEmpty() {
			doc.Delete("autoTheme")
		} else {
			doc.Set("autoTheme", *patch.AutoTheme)
		}
	}
	if patch.Prompts != nil {
		doc.Set("prompts", *patch.Prompts)
	}
	if patch.Enabled != nil {
		doc.Set("enabled", *patch.Enabled)
	}
	if patch.AutoRelaunch != nil {
		doc.Set("autoRelaunch", *patch.AutoRelaunch)
		doc.Delete("launchMode")
		if existing, ok := doc.Get("modules"); ok {
			mods := shared.NewOrderedMap()
			if rawMods, err := json.Marshal(existing); err == nil && json.Unmarshal(rawMods, mods) == nil {
				if _, hasLegacy := mods.Get("cdpAutoRelaunch"); hasLegacy {
					mods.Delete("cdpAutoRelaunch")
					doc.Set("modules", mods)
				}
			}
		}
	}
	if len(patch.Modules) > 0 {
		mods := shared.NewOrderedMap()
		if existing, ok := doc.Get("modules"); ok {
			if rawMods, err := json.Marshal(existing); err == nil {
				_ = json.Unmarshal(rawMods, mods)
			}
		}
		for _, k := range bundle.ModuleKeys {
			if v, ok := patch.Modules[k]; ok {
				mods.Set(k, v)
			}
		}
		doc.Set("modules", mods)
	}

	config := shared.MarshalPretty(doc, "  ")
	err := installer.WriteFileAtomic(cfgPath, config, 0o600)
	finalCustomJS := customJSEnabledFromGetter(doc.Get)
	src := a.themeSourceForCustomJS(finalCustomJS)
	// Bind the cursor to the saved configuration before releasing the writer
	// lock. An edit during discovery must remain visible on the next poll.
	cursor := ""
	if err == nil && includePreview {
		cursor = src.ThemeCursor(config)
	}
	a.cfgMu.Unlock()
	if err != nil {
		return StudioSnapshot{}, err
	}
	if a.OnConfigChanged != nil {
		a.OnConfigChanged()
	}
	if patch.AutoUpdate != nil && *patch.AutoUpdate && a.Updater != nil {
		a.Updater.MaybeAutoApplyCached()
	}

	packs, themeErrs := src.DiscoverThemesWithErrors()
	settings := a.buildSettingsViewWithPacks(doc.Get, false, packs, themeErrs)
	snap := StudioSnapshot{
		Cursor:   cursor,
		Settings: settings,
		Source:   src,
		Packs:    packs,
	}
	if includePreview {
		_, activePack := resolvePackInSlice(settings.Config.Theme, packs)
		snap.ThemeCSS = packCSSForScope(activePack, "studio")
		snap.PreviewCSS = bundle.CompileStudioPreviewTokensFromPacks(packs)
	}
	return snap, nil
}

func (a *API) activeStreamCidsLocked() []string {
	if len(a.streams) == 0 {
		return nil
	}
	out := make([]string, 0, len(a.streams))
	for _, s := range a.streams {
		if s.cid == "" {
			continue
		}
		dup := false
		for _, existing := range out {
			if existing == s.cid {
				dup = true
				break
			}
		}
		if !dup {
			out = append(out, s.cid)
		}
	}
	return out
}

func (a *API) syncPaneWatched(extraCid string) {
	a.watchMu.Lock()
	defer a.watchMu.Unlock()
	if a.SetPaneWatched != nil {
		a.streamMu.Lock()
		cids := a.activeStreamCidsLocked()
		a.streamMu.Unlock()
		if extraCid != "" {
			dup := false
			for _, existing := range cids {
				if existing == extraCid {
					dup = true
					break
				}
			}
			if !dup {
				cids = append(cids, extraCid)
			}
		}
		a.SetPaneWatched(cids)
		return
	}
	if extraCid != "" && a.WatchCid != nil {
		a.WatchCid(extraCid)
	}
}

func (a *API) registerStream(cid string) (*sseStream, func()) {
	limit := a.MaxStreams
	if limit <= 0 {
		limit = defaultMaxMetricsStreams
	}
	cur := &sseStream{cid: cid, evict: make(chan struct{})}
	a.streamMu.Lock()
	a.streams = append(a.streams, cur)
	var evicted []*sseStream
	for len(a.streams) > limit {
		evicted = append(evicted, a.streams[0])
		a.streams = a.streams[1:]
	}
	a.streamMu.Unlock()
	for _, old := range evicted {
		old.close()
	}
	if a.SetPaneWatched != nil {
		a.syncPaneWatched("")
	} else if cid != "" && a.WatchCid != nil {
		a.watchMu.Lock()
		a.WatchCid(cid)
		a.watchMu.Unlock()
	}
	release := func() {
		a.streamMu.Lock()
		removed := false
		for i, s := range a.streams {
			if s == cur {
				a.streams = append(a.streams[:i], a.streams[i+1:]...)
				removed = true
				break
			}
		}
		a.streamMu.Unlock()
		if removed && a.SetPaneWatched != nil {
			a.syncPaneWatched("")
		}
	}
	return cur, release
}

func (a *API) handleMetricsStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	cid := strings.TrimSpace(r.URL.Query().Get("cid"))
	if cid == "" {
		http.Error(w, "missing cid", http.StatusBadRequest)
		return
	}
	// Cap concurrent SSE streams so hidden iframes cannot exhaust Chromium's 6-connection HTTP/1.1 pool.
	cur, releaseStream := a.registerStream(cid)
	defer releaseStream()

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Connection", "keep-alive")
	w.WriteHeader(http.StatusOK)

	var ch <-chan string
	var unsub func()
	if a.Subscribe != nil {
		ch, unsub = a.Subscribe()
		defer unsub()
	}

	lastSig := ""
	push := func(force bool) bool {
		if cid == "" || a.Metrics == nil {
			return true
		}
		p, ready := a.Metrics(cid)
		if !ready || p == nil {
			return true
		}
		if !force && p.Sig != "" && p.Sig == lastSig {
			return true
		}
		lastSig = p.Sig
		raw, err := p.RawPaneJSON()
		if err != nil {
			return true
		}
		if _, err := io.WriteString(w, "event: metrics\ndata: "); err != nil {
			return false
		}
		if _, err := w.Write(raw); err != nil {
			return false
		}
		if _, err := io.WriteString(w, "\n\n"); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}

	if !push(true) {
		return
	}
	if _, err := io.WriteString(w, "event: ping\ndata: 1\n\n"); err != nil {
		return
	}
	flusher.Flush()

	pingTicker := time.NewTicker(30 * time.Second)
	defer pingTicker.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-cur.evict:
			_, _ = io.WriteString(w, "event: replaced\ndata: 1\n\n")
			flusher.Flush()
			return
		case changedCid := <-ch:
			if changedCid == cid || changedCid == "*" {
				if !push(false) {
					return
				}
			}
		case <-pingTicker.C:
			if _, err := io.WriteString(w, "event: ping\ndata: 1\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func openFolderInOS(dir string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", dir)
	case "windows":
		cmd = exec.Command("explorer", dir)
	default:
		cmd = exec.Command("xdg-open", dir)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

func openURLInOS(targetURL string) error {
	if !strings.HasPrefix(targetURL, RepoBaseURL+"/") && targetURL != RepoBaseURL {
		return errors.New("仅允许打开 AgyPrism 官方仓库链接")
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", targetURL)
	case "windows":
		// 使用 rundll32 url.dll,FileProtocolHandler 直接调用 ShellExecute，避免 cmd /c start 截断含 & 的查询参数
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", targetURL)
		shared.HideWindow(cmd)
	default:
		cmd = exec.Command("xdg-open", targetURL)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
