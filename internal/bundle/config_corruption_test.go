package bundle

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestControllerCorruptConfigFailsClosed(t *testing.T) {
	const customJSMarker = "window.__ag_corrupt_custom_js_marker = true;"
	const hookMarker = "--ag-celadon-live"

	setup := func(t *testing.T) (string, string) {
		t.Helper()
		root := t.TempDir()
		userDir := filepath.Join(root, "user")
		writeThemeFolder(t, filepath.Join(userDir, "themes"), "celadon", sampleValidThemeFiles("celadon", "青瓷"))
		if err := os.WriteFile(filepath.Join(userDir, "custom.js"), []byte(customJSMarker), 0o600); err != nil {
			t.Fatal(err)
		}
		return root, filepath.Join(userDir, "config.json")
	}

	assertClosed := func(t *testing.T, c *Controller) {
		t.Helper()
		cfg := c.Config()
		if cfg.Enabled || cfg.ModuleOn("customJs") || cfg.HasCustomJS {
			t.Fatalf("corrupt config failed open: enabled=%v customJs=%v hasCustomJS=%v",
				cfg.Enabled, cfg.ModuleOn("customJs"), cfg.HasCustomJS)
		}
		if c.NewDocShim() != "" {
			t.Fatalf("expected empty NewDocShim on corrupt config")
		}
		if _, _, ok := c.PublishedTheme(""); ok {
			t.Fatalf("expected PublishedTheme=false on corrupt config")
		}
		_, fullScript, _ := c.State()
		for label, script := range map[string]string{"active": c.ActiveHostScript(), "full": fullScript} {
			if strings.Contains(script, customJSMarker) || strings.Contains(script, hookMarker) {
				t.Errorf("%s script leaked user JS on corrupt config", label)
			}
		}
	}

	t.Run("missing_preserves_defaults", func(t *testing.T) {
		root, _ := setup(t)
		c := NewController(Options{RootDir: root, Source: EmbeddedSource()})
		c.RebuildDiff()
		cfg := c.Config()
		if !cfg.Enabled || !cfg.ModuleOn("customJs") || !cfg.HasCustomJS {
			t.Fatalf("missing config broke defaults: enabled=%v customJs=%v hasCustomJS=%v",
				cfg.Enabled, cfg.ModuleOn("customJs"), cfg.HasCustomJS)
		}
	})

	for _, tc := range []struct{ name, raw string }{
		{"cold_trailing_comma", `{"enabled":false,"modules":{"customJs":false},}`},
		{"cold_null_root", `null`},
		{"cold_empty_file", ``},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root, cfgPath := setup(t)
			if err := os.WriteFile(cfgPath, []byte(tc.raw), 0o600); err != nil {
				t.Fatal(err)
			}
			c := NewController(Options{RootDir: root, Source: EmbeddedSource()})
			c.RebuildDiff()
			assertClosed(t, c)
		})
	}

	t.Run("reload_and_recover", func(t *testing.T) {
		root, cfgPath := setup(t)
		writeCfg := func(raw string) {
			t.Helper()
			if err := os.WriteFile(cfgPath, []byte(raw), 0o600); err != nil {
				t.Fatal(err)
			}
		}

		// Disabled -> corrupt stays closed; enabled -> corrupt fails closed -> fixed recovers.
		writeCfg(`{"enabled":false,"modules":{"customJs":false}}`)
		c := NewController(Options{RootDir: root, Source: EmbeddedSource()})
		c.RebuildDiff()
		writeCfg(`{"enabled":false,"modules":{"customJs":false},}`)
		c.RebuildDiff()
		assertClosed(t, c)

		validOn := `{"enabled":true,"theme":"celadon","modules":{"customJs":true}}`
		writeCfg(validOn)
		c.RebuildDiff()
		if !c.Config().Enabled || !strings.Contains(c.ActiveHostScript(), hookMarker) {
			t.Fatalf("expected valid enabled config to load celadon hook")
		}

		writeCfg(`{"enabled":true,"theme":"celadon","modules":{"customJs":true},BROKEN`)
		c.RebuildDiff()
		assertClosed(t, c)

		writeCfg(validOn)
		c.RebuildDiff()
		cfg := c.Config()
		if !cfg.Enabled || !cfg.ModuleOn("customJs") || !cfg.HasCustomJS {
			t.Fatalf("expected clean recovery after fixing config.json, got %+v", cfg)
		}
	})
}
