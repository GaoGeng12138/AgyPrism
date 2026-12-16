package bundle

import (
	"fmt"
	"strings"
)

var (
	// RequiredIconSlots enumerates the 21 dual-tone mask slots consumed by 25-icons.css.
	RequiredIconSlots = []string{
		"--ag-ico-sidebar-toggle",
		"--ag-ico-nav-back",
		"--ag-ico-nav-forward",
		"--ag-ico-search",
		"--ag-ico-new-chat",
		"--ag-ico-automation",
		"--ag-ico-skills",
		"--ag-ico-studio",
		"--ag-ico-folder",
		"--ag-ico-filter",
		"--ag-ico-pin",
		"--ag-ico-settings",
		"--ag-ico-panel-right",
		"--ag-ico-more",
		"--ag-ico-local",
		"--ag-ico-branch",
		"--ag-ico-attach",
		"--ag-ico-shield",
		"--ag-ico-mic",
		"--ag-ico-send",
		"--ag-ico-stop",
	}
)

// ValidateThemeCSS enforces the same token rules on built-in and external CSS.
func ValidateThemeCSS(themeID, fileName, text string) error {
	var slots map[string]bool
	if fileName == "icons.css" {
		slots = map[string]bool{}
	}
	if err := scanThemeCSS(text, false, slots); err != nil {
		return fmt.Errorf("theme %q %s: %w", themeID, fileName, err)
	}
	return nil
}

// ValidateIconsCSS checks that a non-empty icons.css defines all 21 required --ag-ico-* slots.
func ValidateIconsCSS(themeID, css string) error {
	if strings.TrimSpace(css) == "" {
		return nil
	}
	slots := map[string]bool{}
	if err := scanThemeCSS(css, false, slots); err != nil {
		return fmt.Errorf("theme %q icons.css: %w", themeID, err)
	}
	var missing []string
	for _, slot := range RequiredIconSlots {
		if !slots[slot] {
			missing = append(missing, slot)
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("theme %q icons.css missing %d required icon slot(s): %s", themeID, len(missing), strings.Join(missing, ", "))
	}
	return nil
}
