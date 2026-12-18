package pane

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
)

func TestExportImportProfileAndCloneTheme(t *testing.T) {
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
	if !snap.Settings.Config.PrivacyMode {
		t.Fatalf("expected imported privacyMode=true")
	}

	// 验证内置主题克隆到 user/themes/
	cloned, err := api2.CloneTheme("washi", "washi-test", "宣墨测试版")
	if err != nil {
		t.Fatalf("CloneTheme failed: %v", err)
	}
	if cloned.ID != "washi-test" || cloned.Name != "宣墨测试版" {
		t.Fatalf("unexpected cloned metadata: %+v", cloned)
	}
	if _, err := os.Stat(filepath.Join(root2, "user", "themes", "washi-test", "palette.json")); err != nil {
		t.Fatalf("expected cloned palette.json to exist: %v", err)
	}
}
