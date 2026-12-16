package installer

import (
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

func TestMigrateLegacyDataDir(t *testing.T) {
	setup := func(t *testing.T) (legacyDir, targetDir string, trashed *[]string) {
		t.Helper()
		fakeHome := t.TempDir()
		t.Setenv("HOME", fakeHome)
		t.Setenv("USERPROFILE", fakeHome)
		t.Setenv("PLUGIN_DATA", "")
		trashRoot := t.TempDir()
		var moved []string
		n := 0
		t.Cleanup(shared.SetTrashFuncForTest(func(absPath string) error {
			n++
			moved = append(moved, absPath)
			return os.Rename(absPath, filepath.Join(trashRoot, strconv.Itoa(n)+"-"+filepath.Base(absPath)))
		}))
		return LegacyTargetDir(), DefaultTargetDir(), &moved
	}
	write := func(t *testing.T, path, content string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	assertFile := func(t *testing.T, path, want string) {
		t.Helper()
		got, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("expected %s: %v", path, err)
		}
		if string(got) != want {
			t.Fatalf("%s = %q, want %q", path, string(got), want)
		}
	}

	t.Run("recursively migrates user themes and removes empty legacy dir", func(t *testing.T) {
		legacyDir, targetDir, _ := setup(t)
		write(t, filepath.Join(legacyDir, "user", "config.json"), `{"theme":"eclipse"}`)
		write(t, filepath.Join(legacyDir, "user", "themes", "sakura", "manifest.json"), `{"id":"sakura"}`)
		write(t, filepath.Join(legacyDir, "user", "themes", "sakura", "assets", "bg.svg"), `<svg/>`)
		write(t, filepath.Join(legacyDir, "state.json"), `{"version":"0.4.0"}`)

		migrated, err := MigrateLegacyDataDir(targetDir)
		if err != nil || !migrated {
			t.Fatalf("MigrateLegacyDataDir = (%v, %v), want (true, nil)", migrated, err)
		}
		assertFile(t, filepath.Join(targetDir, "user", "config.json"), `{"theme":"eclipse"}`)
		assertFile(t, filepath.Join(targetDir, "user", "themes", "sakura", "manifest.json"), `{"id":"sakura"}`)
		assertFile(t, filepath.Join(targetDir, "user", "themes", "sakura", "assets", "bg.svg"), `<svg/>`)
		assertFile(t, filepath.Join(targetDir, "state.json"), `{"version":"0.4.0"}`)
		if shared.FileExists(legacyDir) {
			t.Fatalf("expected empty legacy dir %s to be removed", legacyDir)
		}
	})

	t.Run("preserves conflicting files without trashing and cleans identical copies", func(t *testing.T) {
		legacyDir, targetDir, trashed := setup(t)
		legacyCfg, targetCfg := filepath.Join(legacyDir, "user", "config.json"), filepath.Join(targetDir, "user", "config.json")
		legacyTheme, targetTheme := filepath.Join(legacyDir, "user", "themes", "sakura", "theme.css"), filepath.Join(targetDir, "user", "themes", "sakura", "theme.css")
		legacyIdentical, targetIdentical := filepath.Join(legacyDir, "user", "custom.css"), filepath.Join(targetDir, "user", "custom.css")
		legacyOnly, targetOnly := filepath.Join(legacyDir, "user", "themes", "sakura", "extra.css"), filepath.Join(targetDir, "user", "themes", "sakura", "extra.css")

		write(t, legacyCfg, `{"theme":"eclipse"}`)
		write(t, targetCfg, `{"theme":"washi"}`)
		write(t, legacyTheme, `/* old */`)
		write(t, targetTheme, `/* new */`)
		write(t, legacyIdentical, `body{}`)
		write(t, targetIdentical, `body{}`)
		write(t, legacyOnly, `/* extra */`)

		migrated, err := MigrateLegacyDataDir(targetDir)
		if err != nil || !migrated {
			t.Fatalf("MigrateLegacyDataDir = (%v, %v), want (true, nil)", migrated, err)
		}
		assertFile(t, targetCfg, `{"theme":"washi"}`)
		assertFile(t, legacyCfg, `{"theme":"eclipse"}`)
		assertFile(t, targetTheme, `/* new */`)
		assertFile(t, legacyTheme, `/* old */`)
		assertFile(t, targetOnly, `/* extra */`)
		if shared.FileExists(legacyIdentical) || shared.FileExists(legacyOnly) {
			t.Fatal("identical and newly copied legacy files should have been moved to Trash")
		}
		for _, p := range *trashed {
			if PathsEqual(p, legacyCfg) || PathsEqual(p, legacyTheme) {
				t.Fatalf("conflicting legacy file %s must not be trashed", p)
			}
		}
	})
}
