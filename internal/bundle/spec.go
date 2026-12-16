package bundle

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

// PaletteSpec is the only disk contract. A theme's release version belongs to its manifest.
type PaletteSpec struct {
	Schema     string            `json:"$schema,omitempty"`
	Version    int               `json:"version"`
	Typography PaletteTypography `json:"typography"`
	Radius     PaletteRadius     `json:"radius"`
	Traits     ThemeTraits       `json:"traits,omitempty"`
	DockStyle  PaletteDockStyle  `json:"dockStyle,omitempty"`
	Light      ModeSpec            `json:"light"`
	Dark       ModeSpec            `json:"dark"`
	Variants   map[string]ModeSpec `json:"variants,omitempty"`
}

type ModeSpec struct {
	Base       Foundation        `json:"base"`
	State      StateTokens       `json:"state,omitempty"`
	Components ComponentSpec     `json:"components,omitempty"`
	Art        ArtSpec           `json:"art,omitempty"`
	Traits     ModeTraits        `json:"traits,omitempty"`
	Extensions map[string]string `json:"extensions,omitempty"`
}

type Foundation struct {
	Surfaces BaseSurfaces `json:"surfaces"`
	Ink      PaletteInk   `json:"ink"`
	Brand    PaletteBrand `json:"brand"`
}

type BaseSurfaces struct {
	Shell            string `json:"shell"`
	Background       string `json:"background"`
	Card             string `json:"card"`
	Popover          string `json:"popover"`
	Secondary        string `json:"secondary"`
	Muted            string `json:"muted"`
	SidebarSecondary string `json:"sidebarSecondary"`
	SidebarMuted     string `json:"sidebarMuted"`
}

type SurfaceOverrides struct {
	SidebarHover       string `json:"sidebarHover,omitempty"`
	SidebarSelected    string `json:"sidebarSelected,omitempty"`
	SidebarRaised      string `json:"sidebarRaised,omitempty"`
	SidebarRaisedHover string `json:"sidebarRaisedHover,omitempty"`
	MenuBg             string `json:"menuBg,omitempty"`
	MenuHover          string `json:"menuHover,omitempty"`
	MenuSelected       string `json:"menuSelected,omitempty"`
	TooltipBg          string `json:"tooltipBg,omitempty"`
	DialogBg           string `json:"dialogBg,omitempty"`
	DialogSidebar      string `json:"dialogSidebar,omitempty"`
	DialogCard         string `json:"dialogCard,omitempty"`
	ControlBg          string `json:"controlBg,omitempty"`
	ControlHoverBg     string `json:"controlHoverBg,omitempty"`
	SegTrack           string `json:"segTrack,omitempty"`
	SegActiveBg        string `json:"segActiveBg,omitempty"`
	ChoiceBg           string `json:"choiceBg,omitempty"`
	ChoiceHoverBg      string `json:"choiceHoverBg,omitempty"`
	ChoiceSelectedBg   string `json:"choiceSelectedBg,omitempty"`
	Composer           string `json:"composer,omitempty"`
	ComposerTop        string `json:"composerTop,omitempty"`
	ComposerCtrlHover  string `json:"composerCtrlHover,omitempty"`
	CodeBlock          string `json:"codeBlock,omitempty"`
	CodeBlockHeader    string `json:"codeBlockHeader,omitempty"`
	UserBubble         string `json:"userBubble,omitempty"`
	InlineCodeBg       string `json:"inlineCodeBg,omitempty"`
	BlockquoteBg       string `json:"blockquoteBg,omitempty"`
	TableHeadBg        string `json:"tableHeadBg,omitempty"`
	Scrim              string `json:"scrim,omitempty"`
}

type StateTokens struct {
	DisabledBg string `json:"disabledBg,omitempty"`
	DisabledFg string `json:"disabledFg,omitempty"`
	Hover      string `json:"hover,omitempty"`
	Selected   string `json:"selected,omitempty"`
	Focus      string `json:"focus,omitempty"`
}

type ComponentSpec struct {
	Surfaces  SurfaceOverrides `json:"surfaces,omitempty"`
	Borders   PaletteBorders   `json:"borders"`
	Shadows   PaletteShadows   `json:"shadows"`
	Controls  PaletteControls  `json:"controls,omitempty"`
	Markdown  PaletteMarkdown  `json:"markdown,omitempty"`
	Telemetry PaletteTelemetry `json:"telemetry"`
	Dock      PaletteDock      `json:"dock,omitempty"`
	Studio    PaletteStudio    `json:"studio,omitempty"`
}

type ArtSpec struct {
	Wallpaper string              `json:"wallpaper,omitempty"`
	Backdrop  PaletteBackdropSpec `json:"backdrop,omitempty"`
	Crest     PaletteCrest        `json:"crest,omitempty"`
}

var errUnsupportedPalette = errors.New("unsupported palette.json version")

// ParsePalette rejects old formats before reading any executable resources.
func ParsePalette(raw string) (ThemePalette, error) {
	raw = shared.StripUtf8Bom(raw)
	var header struct{ Version *int }
	if err := json.Unmarshal([]byte(raw), &header); err != nil {
		return ThemePalette{}, fmt.Errorf("invalid palette.json: %w", err)
	}
	if header.Version == nil {
		return ThemePalette{}, errors.New("missing palette.json version, expected 2")
	}
	if *header.Version != PaletteVersion {
		return ThemePalette{}, fmt.Errorf("%w %d (expected %d), migrate using references/theme-authoring.md", errUnsupportedPalette, *header.Version, PaletteVersion)
	}
	var spec PaletteSpec
	dec := json.NewDecoder(strings.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&spec); err != nil {
		return ThemePalette{}, fmt.Errorf("invalid palette.json: %w", err)
	}
	var variants map[string]ModePalette
	if len(spec.Variants) > 0 {
		variants = make(map[string]ModePalette, len(spec.Variants))
		for k, v := range spec.Variants {
			variants[k] = v.palette()
		}
	}
	return ThemePalette{Version: spec.Version, Typography: spec.Typography, Radius: spec.Radius, Traits: spec.Traits, DockStyle: spec.DockStyle, Light: spec.Light.palette(), Dark: spec.Dark.palette(), Variants: variants}, nil
}

func (m ModeSpec) palette() ModePalette {
	c, a := m.Components, m.Art
	specCopy := a.Backdrop
	return ModePalette{
		State: m.State, Traits: m.Traits, Extensions: m.Extensions, Ink: m.Base.Ink, Brand: m.Base.Brand,
		Controls: c.Controls, Markdown: c.Markdown, Telemetry: c.Telemetry, Dock: c.Dock, Studio: c.Studio, Borders: c.Borders, Shadows: c.Shadows,
		Wallpaper: a.Wallpaper,
		Backdrop: PaletteBackdrop{
			Style:           a.Backdrop.Style,
			HasCleanChatOpt: a.Backdrop.CleanChat != nil,
			rawSpec:         &specCopy,
		},
		Crest:    a.Crest,
		Surfaces: PaletteSurfaces{BaseSurfaces: m.Base.Surfaces, SurfaceOverrides: c.Surfaces},
	}
}
