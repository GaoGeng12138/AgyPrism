package bundle

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"sort"
	"strings"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
	"github.com/tdewolff/parse/v2"
	"github.com/tdewolff/parse/v2/js"
)

type ThemeAccent struct {
	Dark  string `json:"dark"`
	Light string `json:"light"`
}

type ThemeSwatches struct {
	Dark  []string `json:"dark"`
	Light []string `json:"light"`
}

type ThemeModeStrings struct {
	Dark  string `json:"dark,omitempty"`
	Light string `json:"light,omitempty"`
}

type ThemeVariantSpec struct {
	Key           string `json:"key"`
	Label         string `json:"label"`
	Mode          string `json:"mode"`
	Subtitle      string `json:"subtitle,omitempty"`
	StageFallback string `json:"stageFallback,omitempty"`
}

// PreviewSlotSpec is an open, CSS-safe declarative ornament slot for the Studio preview skeleton.
// Themes supply arbitrary geometry, CSS background/gradient, or a data:image/svg+xml URI without touching studio.js.
type PreviewSlotSpec struct {
	Top          string `json:"top,omitempty"`
	Right        string `json:"right,omitempty"`
	Bottom       string `json:"bottom,omitempty"`
	Left         string `json:"left,omitempty"`
	Width        string `json:"width,omitempty"`
	Height       string `json:"height,omitempty"`
	BorderRadius string `json:"borderRadius,omitempty"`
	Background   string `json:"background,omitempty"`
	Image        string `json:"image,omitempty"`
	Opacity      string `json:"opacity,omitempty"`
}

type ThemePreviewSpec struct {
	GreetingSlot *PreviewSlotSpec `json:"greetingSlot,omitempty"`
	ComposerSlot *PreviewSlotSpec `json:"composerSlot,omitempty"`
}

func validatePreviewSlot(id, slotName string, s *PreviewSlotSpec) error {
	if s == nil {
		return nil
	}
	fields := []struct {
		name string
		val  string
	}{
		{"top", s.Top},
		{"right", s.Right},
		{"bottom", s.Bottom},
		{"left", s.Left},
		{"width", s.Width},
		{"height", s.Height},
		{"borderRadius", s.BorderRadius},
		{"background", s.Background},
		{"image", s.Image},
		{"opacity", s.Opacity},
	}
	for _, f := range fields {
		if err := validateCSSSyntax(id, "manifest", slotName+"."+f.name, f.val); err != nil {
			return err
		}
	}
	return nil
}

type ManifestSpec struct {
	Schema         string            `json:"$schema,omitempty"`
	ID             string            `json:"id"`
	Name           string            `json:"name"`
	Subtitle       string            `json:"subtitle"`
	SceneSubtitle  *ThemeModeStrings `json:"sceneSubtitle,omitempty"`
	StageFallback  *ThemeModeStrings `json:"stageFallback,omitempty"`
	Description    string            `json:"description"`
	Order          int                `json:"order"`
	Version        string             `json:"version"`
	CleanChatLabel string             `json:"cleanChatLabel,omitempty"`
	SendEffect     string             `json:"sendEffect,omitempty"`
	Variants       []ThemeVariantSpec `json:"variants,omitempty"`
	Preview        *ThemePreviewSpec  `json:"preview,omitempty"`
}

// ThemeBackdropManifest projects a theme's unified wallpaper & floating-surface capabilities and per-mode defaults to Studio & Host.
type ThemeBackdropManifest struct {
	Enabled             bool            `json:"enabled"`
	HasStaticWallpaper  bool            `json:"hasStaticWallpaper,omitempty"`
	SupportsDynamic     bool            `json:"supportsDynamic,omitempty"`
	SupportsInteractive bool            `json:"supportsInteractive,omitempty"`
	SupportsChromeBlur  bool            `json:"supportsChromeBlur,omitempty"`
	SupportsCleanChat   bool            `json:"supportsCleanChat,omitempty"`
	CleanChatLabel      string          `json:"cleanChatLabel,omitempty"`
	Light               PaletteBackdrop `json:"light"`
	Dark                PaletteBackdrop `json:"dark"`
}

// ThemeManifest is the public projection of an accepted theme.
type ThemeManifest struct {
	ManifestSpec
	Revision     string                 `json:"revision,omitempty"`
	HookRevision string                 `json:"hookRevision,omitempty"`
	Accent       ThemeAccent            `json:"accent"`
	Swatches     ThemeSwatches          `json:"swatches"`
	Source       string                 `json:"source,omitempty"`      // "builtin" | "user"
	HasIconPack  bool                   `json:"hasIconPack,omitempty"` // true when icons.css defines --ag-ico-*
	HasScene     bool                   `json:"hasScene,omitempty"`    // true when hook.js provides a live scene
	HasBackdrop  bool                   `json:"hasBackdrop,omitempty"` // true when theme provides a live scene or static wallpaper
	Backdrop     *ThemeBackdropManifest `json:"backdrop,omitempty"`
	Borderless   bool                   `json:"borderless,omitempty"` // true when traits.borderStyle == "borderless"
}

type ThemeLoadError struct {
	ID     string `json:"id"`
	Source string `json:"source"`
	Error  string `json:"error"`
}

type ThemePack struct {
	Manifest                                                  ThemeManifest
	Palette                                                   *ThemePalette
	HostRevision, DockRevision, StudioRevision, SwarmRevision string
	HostTraitsCSS, DockTraitsCSS, StudioTraitsCSS             string
	BaseCSS, TelemetryCSS, IconsCSS, HookJS                   string
	Files                                                     []string
	inputHash                                                 [32]byte
	hostTokens, swarmCSS, craftCSS, paneCSS, studioCSS        string
}

func joinCSS(parts ...string) string {
	out := make([]string, 0, len(parts))
	for _, s := range parts {
		if strings.TrimSpace(s) != "" {
			out = append(out, s)
		}
	}
	return strings.Join(out, "\n\n")
}

func (p ThemePack) HostTokenCSS() string { return p.hostTokens }
func (p ThemePack) CraftCSS() string     { return p.craftCSS }
func (p ThemePack) HostCSS() string      { return joinCSS(p.hostTokens, p.craftCSS) }
func (p ThemePack) PaneCSS() string      { return p.paneCSS }
func (p ThemePack) StudioCSS() string    { return p.studioCSS }
func (p ThemePack) SwarmCSS() string     { return p.swarmCSS }

func IsValidThemeID(id string) bool {
	return isValidThemeID(id)
}

func isValidThemeID(id string) bool {
	if id == "" || len(id) > 64 {
		return false
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		ok := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_'
		if !ok {
			return false
		}
	}
	return true
}

var themePackFiles = [...]string{
	"theme.json",
	"palette.json",
	"base.css",
	"craft.css",
	"telemetry.css",
	"icons.css",
	"hook.js",
}

func populateManifestDerived(m *ThemeManifest, pal *ThemePalette, iconsCSS, hookJS, source string) {
	m.Source = source
	m.Revision = ""
	m.HookRevision = ""
	if hookJS != "" {
		m.HookRevision = fmt.Sprintf("%x", sha256.Sum256([]byte(hookJS)))
	}
	m.Accent = ThemeAccent{Light: pal.Light.Brand.Accent, Dark: pal.Dark.Brand.Accent}
	sw := func(v ModePalette) []string {
		return []string{v.Surfaces.Shell, v.Surfaces.Background, v.Surfaces.Composer, v.Brand.Accent}
	}
	m.Swatches = ThemeSwatches{Light: sw(pal.Light), Dark: sw(pal.Dark)}
	m.HasIconPack = strings.Contains(iconsCSS, "--ag-ico-")
	trimmedHook := strings.TrimSpace(hookJS)
	m.HasScene = trimmedHook != "" && strings.Contains(trimmedHook, "createLiveScene")
	hasStaticWallpaper := pal != nil && (strings.TrimSpace(pal.Light.Wallpaper) != "" || strings.TrimSpace(pal.Dark.Wallpaper) != "")
	m.HasBackdrop = m.HasScene || hasStaticWallpaper
	if m.HasBackdrop && pal != nil {
		supportsBlur := pal.Light.Backdrop.HasChromeBlurOpt || pal.Dark.Backdrop.HasChromeBlurOpt
		supportsClean := pal.Light.Backdrop.HasCleanChatOpt || pal.Dark.Backdrop.HasCleanChatOpt || strings.TrimSpace(m.CleanChatLabel) != ""
		cleanLabel := strings.TrimSpace(m.CleanChatLabel)
		if supportsClean && cleanLabel == "" {
			cleanLabel = "对话区纯净画布"
		}
		lightBd := pal.Light.Backdrop
		darkBd := pal.Dark.Backdrop
		if !m.HasScene {
			lightBd.Dynamic = false
			lightBd.Interactive = false
			darkBd.Dynamic = false
			darkBd.Interactive = false
		}
		m.Backdrop = &ThemeBackdropManifest{
			Enabled:             true,
			HasStaticWallpaper:  hasStaticWallpaper,
			SupportsDynamic:     m.HasScene,
			SupportsInteractive: m.HasScene,
			SupportsChromeBlur:  supportsBlur,
			SupportsCleanChat:   supportsClean,
			CleanChatLabel:      cleanLabel,
			Light:               lightBd,
			Dark:                darkBd,
		}
	} else {
		m.Backdrop = nil
	}
	m.Borderless = pal != nil && strings.TrimSpace(pal.Traits.BorderStyle) == "borderless"
}

func compilePack(dirID, source string, disableJS bool, readFile func(string) (string, error)) (*ThemePack, error) {
	rawManifest, err := readFile("theme.json")
	if err != nil {
		return nil, fmt.Errorf("read theme.json: %w", err)
	}
	if strings.TrimSpace(rawManifest) == "" {
		return nil, fmt.Errorf("missing theme.json")
	}
	rawPal, err := readFile("palette.json")
	if err != nil {
		return nil, fmt.Errorf("read palette.json: %w", err)
	}
	if strings.TrimSpace(rawPal) == "" {
		return nil, fmt.Errorf("missing palette.json")
	}
	parsed, err := ParsePalette(rawPal)
	if err != nil {
		return nil, err
	}

	var m ThemeManifest
	rawManifest = shared.StripUtf8Bom(rawManifest)
	dec := json.NewDecoder(strings.NewReader(rawManifest))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&m.ManifestSpec); err != nil {
		return nil, fmt.Errorf("invalid theme.json: %w", err)
	}
	if !json.Valid([]byte(rawManifest)) {
		return nil, fmt.Errorf("invalid theme.json: trailing content")
	}
	m.Schema = ""
	if m.ID != dirID || !isValidThemeID(m.ID) {
		return nil, fmt.Errorf("theme.json id %q must match folder name %q", m.ID, dirID)
	}
	if strings.TrimSpace(m.Name) == "" {
		return nil, fmt.Errorf("theme.json requires a non-empty name")
	}
	if m.Order == 0 {
		m.Order = 100
	}
	if s := strings.TrimSpace(strings.ToLower(m.SendEffect)); s != "" {
		switch s {
		case "prism", "ink", "corona", "impasto", "seasons":
			m.SendEffect = s
		default:
			return nil, fmt.Errorf("theme %q invalid sendEffect %q", m.ID, m.SendEffect)
		}
	}
	if m.StageFallback != nil {
		for _, v := range []string{m.StageFallback.Light, m.StageFallback.Dark} {
			if validateCSSSyntax(m.ID, "manifest", "stageFallback", v) != nil {
				return nil, fmt.Errorf("invalid stageFallback in %q", m.ID)
			}
		}
	}
	if len(m.Variants) > 0 {
		seen := make(map[string]struct{}, len(m.Variants))
		for _, v := range m.Variants {
			k := strings.TrimSpace(v.Key)
			if !isValidThemeID(k) {
				return nil, fmt.Errorf("theme %q invalid variant key %q", m.ID, v.Key)
			}
			if _, dup := seen[k]; dup {
				return nil, fmt.Errorf("theme %q duplicate variant key %q", m.ID, k)
			}
			seen[k] = struct{}{}
			if strings.TrimSpace(v.Label) == "" {
				return nil, fmt.Errorf("theme %q variant %q requires a non-empty label", m.ID, k)
			}
			if v.Mode != "light" && v.Mode != "dark" {
				return nil, fmt.Errorf("theme %q variant %q mode must be \"light\" or \"dark\", got %q", m.ID, k, v.Mode)
			}
			if validateCSSSyntax(m.ID, "manifest", "variants."+k+".stageFallback", v.StageFallback) != nil {
				return nil, fmt.Errorf("invalid variant stageFallback in %q (%s)", m.ID, k)
			}
		}
	}
	if m.Preview != nil {
		if err := validatePreviewSlot(m.ID, "preview.greetingSlot", m.Preview.GreetingSlot); err != nil {
			return nil, err
		}
		if err := validatePreviewSlot(m.ID, "preview.composerSlot", m.Preview.ComposerSlot); err != nil {
			return nil, err
		}
	}

	resolved, err := ResolveTheme(m.ID, parsed)
	if err != nil {
		return nil, err
	}

	rawBase, err := readFile("base.css")
	if err != nil {
		return nil, fmt.Errorf("read base.css: %w", err)
	}
	if err := ValidateThemeCSS(m.ID, "base.css", rawBase); err != nil {
		return nil, err
	}
	rawCraft, err := readFile("craft.css")
	if err != nil {
		return nil, fmt.Errorf("read craft.css: %w", err)
	}
	if err := ValidateThemeCSS(m.ID, "craft.css", rawCraft); err != nil {
		return nil, err
	}
	rawTel, err := readFile("telemetry.css")
	if err != nil {
		return nil, fmt.Errorf("read telemetry.css: %w", err)
	}
	if err := ValidateThemeCSS(m.ID, "telemetry.css", rawTel); err != nil {
		return nil, err
	}
	rawIcons, err := readFile("icons.css")
	if err != nil {
		return nil, fmt.Errorf("read icons.css: %w", err)
	}
	if err := ValidateIconsCSS(m.ID, rawIcons); err != nil {
		return nil, err
	}
	rawHook := ""
	if !disableJS {
		rawHook, err = readFile("hook.js")
		if err != nil {
			return nil, fmt.Errorf("read hook.js: %w", err)
		}
	}

	if rawHook != "" {
		// Validate in the same function context as the runtime before publishing any assets.
		ast, err := js.Parse(parse.NewInputString("function theme(ctx) {"+strictHookBody(rawHook)+"}"), js.Options{})
		if err != nil {
			return nil, fmt.Errorf("hook.js: %w", err)
		}
		if len(ast.List) != 1 {
			return nil, fmt.Errorf("invalid hook.js function body")
		}
	}
	pal := resolved.Palette
	populateManifestDerived(&m, &pal, rawIcons, rawHook, source)
	pack := &ThemePack{
		Manifest:        m,
		Palette:         &pal,
		hostTokens:      resolved.HostTokenCSS(),
		swarmCSS:        resolved.SwarmTokenCSS(),
		HostTraitsCSS:   CompileHostTraitsCSS(m.ID, pal),
		DockTraitsCSS:   CompileDockTraitsCSS(m.ID, pal),
		StudioTraitsCSS: CompileStudioTraitsCSS(m.ID, pal),
		BaseCSS:         joinCSS(rawBase, rawCraft),
		TelemetryCSS:    rawTel,
		IconsCSS:        rawIcons,
		HookJS:          rawHook,
	}
	pack.craftCSS = joinCSS(pack.HostTraitsCSS, pack.BaseCSS, pack.IconsCSS)
	pack.paneCSS = joinCSS(resolved.DockTokenCSS(), pack.DockTraitsCSS, rawTel)
	pack.studioCSS = joinCSS(resolved.StudioTokenCSS(), pack.StudioTraitsCSS)
	pack.setRevision()
	return pack, nil
}

// Keep catalog identity separate from the content each renderer consumes.
// Length prefixes make adjacent fields unambiguous even for arbitrary CSS.
func contentRevision(parts ...string) string {
	h := sha256.New()
	for _, part := range parts {
		fmt.Fprintf(h, "%d:", len(part))
		h.Write([]byte(part))
	}
	return fmt.Sprintf("%x", h.Sum(nil)[:16])
}

func (p *ThemePack) setRevision() {
	p.Manifest.Revision = ""
	metadata, _ := json.Marshal(p.Manifest)
	p.HostRevision = contentRevision(string(metadata), p.hostTokens, p.craftCSS)
	p.SwarmRevision = contentRevision(p.Manifest.ID, p.Manifest.Source, p.swarmCSS)
	p.DockRevision = contentRevision(p.Manifest.ID, p.Manifest.Source, p.paneCSS)
	preview := CompileStudioPreviewTokensFromPacks([]ThemePack{*p})
	p.StudioRevision = contentRevision(string(metadata), p.studioCSS, preview)
	p.Manifest.Revision = contentRevision(p.HostRevision, p.DockRevision, p.StudioRevision, p.SwarmRevision)
}

func mergeThemePacks(base, overlay []ThemePack) []ThemePack {
	if len(overlay) == 0 {
		return base
	}
	byID := make(map[string]ThemePack, len(base)+len(overlay))
	for _, p := range base {
		byID[p.Manifest.ID] = p
	}
	for _, p := range overlay {
		byID[p.Manifest.ID] = p
	}
	out := make([]ThemePack, 0, len(byID))
	for _, p := range byID {
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Manifest.Order != out[j].Manifest.Order {
			return out[i].Manifest.Order < out[j].Manifest.Order
		}
		return out[i].Manifest.ID < out[j].Manifest.ID
	})
	return out
}

func themeFilesFor(prefix string) []string {
	out := make([]string, len(themePackFiles))
	for i, name := range themePackFiles {
		out[i] = prefix + name
	}
	return out
}

func (s Source) listThemeFiles() []string {
	if s.FS == nil {
		return nil
	}
	entries, err := fs.ReadDir(s.FS, "themes")
	if err != nil {
		return nil
	}
	var out []string
	for _, e := range entries {
		if !e.IsDir() || !isValidThemeID(e.Name()) {
			continue
		}
		out = append(out, themeFilesFor("themes/"+e.Name()+"/")...)
	}
	sort.Strings(out)
	return out
}

func (s Source) DiscoverThemesWithErrors() ([]ThemePack, []ThemeLoadError) {
	return s.discoverThemes(true)
}

// CanSelectTheme validates an uncommitted preference without publishing
// candidates or changing the session's rollback state.
func (s Source) CanSelectTheme(id string) bool {
	if !isValidThemeID(id) {
		return false
	}
	packs, _ := s.discoverThemes(false)
	for _, p := range packs {
		if p.Manifest.ID == id {
			return true
		}
	}
	return false
}

func (s Source) discoverThemes(publish bool) ([]ThemePack, []ThemeLoadError) {
	if s.FS == nil {
		return nil, nil
	}
	var base []ThemePack
	var issues []ThemeLoadError
	if s.isEmbedded() {
		manifests := loadEmbeddedManifests(s)
		issues = embeddedErrors
		base = make([]ThemePack, 0, len(manifests))
		for _, m := range manifests {
			if p, ok := loadEmbeddedThemePack(s, m.ID); ok {
				base = append(base, p)
			}
		}
	} else {
		base, issues = s.discoverThemesUncached()
	}
	if !s.hasUserThemesDir() {
		return base, issues
	}
	userPacks, errs := s.readUserThemes(publish)
	return mergeThemePacks(base, userPacks), append(issues, errs...)
}

func (s Source) DiscoverThemes() []ThemePack {
	packs, _ := s.DiscoverThemesWithErrors()
	return packs
}

func loadEmbeddedManifests(s Source) []ThemeManifest {
	embeddedManifestsOnce.Do(func() {
		packs, errs := s.discoverThemesUncached()
		embeddedErrors = errs
		embeddedPackCache = make(map[string]*ThemePack, len(packs))
		for i := range packs {
			p := &packs[i]
			embeddedPackCache[p.Manifest.ID] = p
			embeddedManifests = append(embeddedManifests, p.Manifest)
		}
	})
	return embeddedManifests
}
func loadEmbeddedThemePack(s Source, id string) (ThemePack, bool) {
	loadEmbeddedManifests(s)
	if p := embeddedPackCache[id]; p != nil {
		return *p, true
	}
	return ThemePack{}, false
}

func (s Source) discoverThemesUncached() ([]ThemePack, []ThemeLoadError) {
	entries, err := fs.ReadDir(s.FS, "themes")
	if err != nil {
		return nil, nil
	}
	var packs []ThemePack
	var issues []ThemeLoadError
	for _, e := range entries {
		if !e.IsDir() || !isValidThemeID(e.Name()) {
			continue
		}
		prefix := "themes/" + e.Name() + "/"
		pack, err := compilePack(e.Name(), "builtin", false, func(name string) (string, error) {
			raw, err := fs.ReadFile(s.FS, prefix+name)
			if errors.Is(err, fs.ErrNotExist) {
				return "", nil
			}
			return string(raw), err
		})
		if err != nil {
			issues = append(issues, ThemeLoadError{ID: e.Name(), Source: "builtin", Error: err.Error()})
			continue
		}
		pack.Files = themeFilesFor(prefix)
		packs = append(packs, *pack)
	}
	sort.Slice(packs, func(i, j int) bool {
		a, b := packs[i].Manifest, packs[j].Manifest
		if a.Order == b.Order {
			return a.ID < b.ID
		}
		return a.Order < b.Order
	})
	return packs, issues
}

func (s Source) ThemeManifestsWithErrors() ([]ThemeManifest, []ThemeLoadError) {
	packs, errs := s.DiscoverThemesWithErrors()
	out := make([]ThemeManifest, len(packs))
	for i := range packs {
		out[i] = packs[i].Manifest
	}
	return out, errs
}

func (s Source) ThemeManifests() []ThemeManifest {
	manifests, _ := s.ThemeManifestsWithErrors()
	return manifests
}

func ResolveThemeIDFromManifests(requested string, manifests []ThemeManifest) string {
	want := strings.TrimSpace(requested)
	has := func(id string) bool {
		for _, m := range manifests {
			if m.ID == id {
				return true
			}
		}
		return false
	}
	if want != "" && has(want) {
		return want
	}
	if want == "" && has(DefaultTheme) {
		return DefaultTheme
	}
	if has(FallbackTheme) {
		return FallbackTheme
	}
	if len(manifests) > 0 {
		return manifests[0].ID
	}
	return ""
}

func (s Source) FindExactThemePack(id string) (ThemePack, bool) {
	want := strings.TrimSpace(id)
	if s.FS == nil || !isValidThemeID(want) {
		return ThemePack{}, false
	}
	if s.isEmbeddedThemesOnly() {
		return loadEmbeddedThemePack(s, want)
	}
	for _, p := range s.DiscoverThemes() {
		if p.Manifest.ID == want {
			return p, true
		}
	}
	return ThemePack{}, false
}

func (s Source) FindThemePack(requested string) (ThemePack, bool) {
	if s.FS == nil {
		return ThemePack{}, false
	}
	if s.isEmbeddedThemesOnly() {
		manifests := loadEmbeddedManifests(s)
		if len(manifests) == 0 {
			return ThemePack{}, false
		}
		id := ResolveThemeIDFromManifests(requested, manifests)
		return loadEmbeddedThemePack(s, id)
	}
	packs := s.DiscoverThemes()
	if len(packs) == 0 {
		return ThemePack{}, false
	}
	id := ResolveThemeID(requested, packs)
	for _, p := range packs {
		if p.Manifest.ID == id {
			return p, true
		}
	}
	return ThemePack{}, false
}

func ResolveThemeID(requested string, packs []ThemePack) string {
	want := strings.TrimSpace(requested)
	has := func(id string) bool {
		for _, p := range packs {
			if p.Manifest.ID == id {
				return true
			}
		}
		return false
	}
	if want != "" && has(want) {
		return want
	}
	if want == "" && has(DefaultTheme) {
		return DefaultTheme
	}
	if has(FallbackTheme) {
		return FallbackTheme
	}
	if len(packs) > 0 {
		return packs[0].Manifest.ID
	}
	return ""
}

// Keep validation, initial bundles and lazy chunks in the same strict context.
func strictHookBody(body string) string {
	return "\n\"use strict\";\n" + body + "\n"
}

func themeHookFactory(body string) string {
	return "function(ctx) {" + strictHookBody(body) + "}"
}

func compileThemeHooks(packs []ThemePack) string {
	var b strings.Builder
	for _, p := range packs {
		body := strings.TrimSpace(p.HookJS)
		if body == "" {
			continue
		}
		idJSON, err := json.Marshal(p.Manifest.ID)
		if err != nil {
			continue
		}
		b.WriteString("  THEME_HOOKS[")
		b.Write(idJSON)
		b.WriteString("] = ")
		b.WriteString(themeHookFactory(p.HookJS))
		b.WriteString(";\n")
	}
	return b.String()
}
