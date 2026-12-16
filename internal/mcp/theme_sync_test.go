package mcp

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
	"github.com/GaoGeng12138/AgyPrism/internal/pane"
)

func TestStudioThemeSync(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "user", "themes", "ink")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	put := func(path, body string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	src := bundle.EmbeddedSource()
	palette, err := os.ReadFile("../../core/themes/classic/palette.json")
	if err != nil {
		t.Fatal(err)
	}
	put(filepath.Join(dir, "theme.json"), `{"id":"ink","name":"Ink"}`)
	put(filepath.Join(dir, "palette.json"), string(palette))
	config := filepath.Join(root, "user", "config.json")
	put(config, `{"theme":"ink","modules":{"customJs":true}}`)
	hook := filepath.Join(dir, "hook.js")
	put(hook, "return ctx.createLiveScene(ctx, {id:'one'});")
	srv := NewServer(&pane.API{RootDir: root, Source: src}, bundle.NewStudioPage(src))
	type update struct {
		Cursor   string
		Hooks    map[string]string
		Settings *pane.SettingsView
	}
	known := map[string]string{}
	refresh := func(cursor string) update {
		t.Helper()
		params, _ := json.Marshal(map[string]any{"name": "studio_sync_themes", "arguments": map[string]any{"cursor": cursor, "known": known}})
		out, failure, _ := srv.handleToolsCall(params)
		if failure != nil {
			t.Fatal(failure)
		}
		res := out.(callToolResult)
		if res.IsError || strings.Contains(res.Content[0].Text, "createLiveScene") {
			t.Fatal("sync error or code leaked into tool text")
		}
		data, err := json.Marshal(res.StructuredContent)
		if err != nil {
			t.Fatal(err)
		}
		var u update
		if err := json.Unmarshal(data, &u); err != nil {
			t.Fatal(err)
		}
		if u.Cursor == "" {
			t.Fatal("missing cursor")
		}
		if u.Settings != nil {
			for _, m := range u.Settings.Themes {
				known[m.ID] = m.Source + ":" + m.HookRevision
			}
		}
		return u
	}
	first := refresh("")
	if !strings.Contains(first.Hooks["ink"], "one") {
		t.Fatal("initial scene missing")
	}
	if idle := refresh(first.Cursor); idle.Settings != nil || len(idle.Hooks) != 0 {
		t.Fatal("unchanged poll returned resources")
	}
	// Initial hydration and later focus reads can reuse the same cursor.
	for _, name := range []string{"open_studio", "studio_get_settings"} {
		params, _ := json.Marshal(map[string]any{"name": name, "arguments": map[string]any{}})
		out, failure, _ := srv.handleToolsCall(params)
		if failure != nil {
			t.Fatal(failure)
		}
		raw, err := json.Marshal(out.(callToolResult).StructuredContent)
		if err != nil {
			t.Fatal(err)
		}
		var payload struct {
			Cursor   string
			Settings struct{ Cursor string }
		}
		if err := json.Unmarshal(raw, &payload); err != nil {
			t.Fatal(err)
		}
		cursor := payload.Cursor
		if name == "open_studio" {
			cursor = payload.Settings.Cursor
		}
		if cursor != first.Cursor || refresh(cursor).Settings != nil {
			t.Fatalf("%s failed to provide a reusable cursor", name)
		}
	}
	saved, saveErr, _ := srv.handleToolsCall(json.RawMessage(`{"name":"studio_save_settings","arguments":{"autoUpdate":false}}`))
	if saveErr != nil {
		t.Fatal(saveErr)
	}
	result, ok := saved.(callToolResult).StructuredContent.(studioSettingsResult)
	if !ok || result.Cursor == "" || refresh(result.Cursor).Settings != nil {
		t.Fatal("save caused duplicate full snapshot")
	}
	first.Cursor = result.Cursor
	put(hook, "return (")
	bad := refresh(first.Cursor)
	if bad.Settings == nil || len(bad.Settings.ThemeErrors) != 1 || len(bad.Hooks) != 0 || bad.Settings.ThemeHashes["ink"] != first.Settings.ThemeHashes["ink"] {
		t.Fatal("failed save replaced good version")
	}
	put(hook, "return ctx.createLiveScene(ctx, {id:'second'});")
	fixed := refresh(bad.Cursor)
	if len(fixed.Hooks) != 1 || !strings.Contains(fixed.Hooks["ink"], "second") || len(fixed.Settings.ThemeErrors) != 0 {
		t.Fatal("repair did not send only the new script")
	}
	put(config, `{"theme":"ink","modules":{"customJs":false}}`)
	off := refresh(fixed.Cursor)
	if off.Settings == nil || off.Settings.Config.Modules["customJs"] || len(off.Hooks) != 0 || known["ink"] != "user:" {
		t.Fatal("script survived permission change")
	}
}
