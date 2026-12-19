package pane

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
)

func TestExportImportProfile(t *testing.T) {
	root := t.TempDir()
	userDir := filepath.Join(root, "user")
	if err := os.MkdirAll(userDir, 0o700); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(userDir, "config.json"), []byte(`{"theme":"washi","privacyMode":true}`), 0o600); err != nil {
		t.Fatalf("write config: %v", err)
	}
	if err := os.WriteFile(filepath.Join(userDir, "custom.css"), []byte(`body { opacity: 1; }`), 0o600); err != nil {
		t.Fatalf("write custom.css: %v", err)
	}

	api := &API{
		RootDir: root,
		Source:  bundle.EmbeddedSource(),
	}

	prof, err := api.ExportProfile()
	if err != nil {
		t.Fatalf("ExportProfile failed: %v", err)
	}
	if prof.SchemaVersion != 1 || prof.CustomCSS == "" {
		t.Fatalf("unexpected exported profile: %+v", prof)
	}

	// 导入到全新目录验证可完整恢复
	root2 := t.TempDir()
	api2 := &API{
		RootDir: root2,
		Source:  bundle.EmbeddedSource(),
	}
	snap, err := api2.ImportProfile(prof)
	if err != nil {
		t.Fatalf("ImportProfile failed: %v", err)
	}
	if snap.Settings.Config.PrivacyMode != "light" {
		t.Fatalf("expected imported legacy privacyMode=true to normalize to light, got %q", snap.Settings.Config.PrivacyMode)
	}

	// 验证分级隐私脱敏模式（deep / off）以及非法值校验
	viewDeep, err := api2.SaveSettings(SettingsPatch{PrivacyMode: "deep"})
	if err != nil {
		t.Fatalf("SaveSettings(deep) failed: %v", err)
	}
	if viewDeep.Config.PrivacyMode != "deep" {
		t.Fatalf("expected privacyMode=deep, got %q", viewDeep.Config.PrivacyMode)
	}
	if _, err := api2.SaveSettings(SettingsPatch{PrivacyMode: "invalid-level"}); err == nil {
		t.Fatalf("expected invalid privacyMode to fail validation")
	}
	viewOff, err := api2.SaveSettings(SettingsPatch{PrivacyMode: "off"})
	if err != nil {
		t.Fatalf("SaveSettings(off) failed: %v", err)
	}
	if viewOff.Config.PrivacyMode != "off" {
		t.Fatalf("expected privacyMode=off, got %q", viewOff.Config.PrivacyMode)
	}
}
