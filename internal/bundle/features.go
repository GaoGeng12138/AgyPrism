package bundle

import (
	"fmt"
	"regexp"
	"strings"
)

type FeatureGroup struct {
	ID                string
	ConfigKeys        []string
	CoreFiles         []string
	OptionalCoreFiles []string
	CorePrefixes      []string
	Aliases           []string
}

var FeatureGroups = []FeatureGroup{
	{
		ID:                "theme",
		ConfigKeys:        []string{"theme"},
		CoreFiles:         []string{"styles/00-base.css", "runtime/20-theme-sync.js", "runtime/22-icon-tagger.js"},
		OptionalCoreFiles: []string{"styles/10-theme-skeleton.css", "styles/20-scene-art.css", "styles/25-icons.css", "runtime/23-live-scene-gl.js", "runtime/23-live-scene-worker.js", "runtime/24-live-scene.js"},
		CorePrefixes:      []string{"themes/"},
		Aliases:           []string{"theme", "style", "styles", "css", "dark", "light"},
	},
	{
		ID: "i18n", ConfigKeys: []string{"i18n"},
		CoreFiles: []string{"i18n.json", "runtime/60-i18n-engine.js"},
		Aliases:   []string{"i18n", "zh", "cn", "chinese", "locale", "l10n", "translate"},
	},
	{
		ID: "metrics", ConfigKeys: []string{"metrics", "skillHealth"},
		CoreFiles: []string{"styles/30-telemetry.css", "runtime/30-antigravity-probe.js", "runtime/40-status-machine.js", "runtime/45-telemetry-render.js", "runtime/50-telemetry-ui.js", "runtime/55-model-quota.js", "runtime/56-skill-health.js"},
		Aliases:   []string{"metrics", "status", "telemetry", "stats", "panel", "metricscapsule"},
	},
	{
		ID: "fixes", ConfigKeys: []string{"zoomShortcuts"},
		CoreFiles: []string{"runtime/10-guards.js"},
		Aliases:   []string{"fixes", "fix", "guards", "zoom", "zoomshortcuts"},
	},
}

func FeatureIDs() []string {
	out := make([]string, len(FeatureGroups))
	for i, g := range FeatureGroups {
		out[i] = g.ID
	}
	return out
}

func FeatureOfCoreFile(rel string) (string, bool) {
	for _, g := range FeatureGroups {
		for _, f := range g.CoreFiles {
			if f == rel {
				return g.ID, true
			}
		}
		for _, f := range g.OptionalCoreFiles {
			if f == rel {
				return g.ID, true
			}
		}
		for _, p := range g.CorePrefixes {
			if strings.HasPrefix(rel, p) {
				return g.ID, true
			}
		}
	}
	return "", false
}

var featureSplitRe = regexp.MustCompile(`[\s,]+`)

func parseFeatureTokenList(raw string) ([]string, error) {
	var tokens []string
	for _, t := range featureSplitRe.Split(raw, -1) {
		if t = strings.ToLower(strings.TrimSpace(t)); t != "" {
			tokens = append(tokens, t)
		}
	}
	if len(tokens) == 0 {
		return nil, fmt.Errorf("Empty feature list. Expected one or more of: theme, i18n, metrics, fixes, all")
	}
	var ids []string
	for _, tok := range tokens {
		if tok == "all" || tok == "full" {
			return FeatureIDs(), nil
		}
		resolved := ""
		for _, g := range FeatureGroups {
			if tok == g.ID {
				resolved = g.ID
			}
			for _, a := range g.Aliases {
				if tok == a {
					resolved = g.ID
				}
			}
		}
		if resolved == "" {
			return nil, fmt.Errorf("Unknown feature %q. Valid options: theme, i18n, metrics, fixes, all", tok)
		}
		dup := false
		for _, id := range ids {
			dup = dup || id == resolved
		}
		if !dup {
			ids = append(ids, resolved)
		}
	}
	return ids, nil
}

type FeatureSelection struct {
	Explicit     bool
	Selected     map[string]bool
	ModulesPatch map[string]bool
}

func ParseFeatureSelection(only, without string) (FeatureSelection, error) {
	hasOnly := strings.TrimSpace(only) != ""
	hasWithout := strings.TrimSpace(without) != ""
	sel := map[string]bool{}
	for _, id := range FeatureIDs() {
		sel[id] = true
	}
	if hasOnly {
		ids, err := parseFeatureTokenList(only)
		if err != nil {
			return FeatureSelection{}, err
		}
		for k := range sel {
			sel[k] = false
		}
		for _, id := range ids {
			sel[id] = true
		}
	}
	if hasWithout {
		ids, err := parseFeatureTokenList(without)
		if err != nil {
			return FeatureSelection{}, err
		}
		for _, id := range ids {
			sel[id] = false
		}
	}
	patch := map[string]bool{}
	for _, g := range FeatureGroups {
		for _, k := range g.ConfigKeys {
			patch[k] = sel[g.ID]
		}
	}
	return FeatureSelection{Explicit: hasOnly || hasWithout, Selected: sel, ModulesPatch: patch}, nil
}
