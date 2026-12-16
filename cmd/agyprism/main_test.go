package main

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

func TestMain(m *testing.M) {
	if os.Getenv("AGYPRISM_TEST_CLI_CHILD") == "1" {
		os.Exit(0)
	}
	if os.Getenv("AGYPRISM_TEST_RUN_MAIN") == "1" {
		if trashDir := os.Getenv("AGYPRISM_TEST_TRASH_DIR"); trashDir != "" {
			n := 0
			shared.SetTrashFuncForTest(func(absPath string) error {
				n++
				return os.Rename(absPath, filepath.Join(trashDir, strconv.Itoa(n)+"-"+filepath.Base(absPath)))
			})
		}
		_ = os.Unsetenv("AGYPRISM_TEST_RUN_MAIN")
		_ = os.Setenv("AGYPRISM_TEST_CLI_CHILD", "1")
		os.Args = []string{"agyprism"}
		if raw := os.Getenv("AGYPRISM_TEST_ARGS"); raw != "" {
			os.Args = append(os.Args, strings.Split(raw, "\x1f")...)
		}
		main()
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func runCLISubprocess(t *testing.T, args ...string) (string, string, error) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	iso := t.TempDir()
	trashDir := filepath.Join(iso, "trash")
	_ = os.MkdirAll(trashDir, 0o755)
	cmd := exec.Command(exe)
	cmd.Env = []string{
		"AGYPRISM_TEST_RUN_MAIN=1", "AGYPRISM_TEST_ARGS=" + strings.Join(args, "\x1f"),
		"AGYPRISM_TEST_TRASH_DIR=" + trashDir, "PATH=",
		"HOME=" + iso, "USERPROFILE=" + iso, "APPDATA=" + iso, "LOCALAPPDATA=" + iso,
		"ProgramFiles=" + iso, "XDG_CONFIG_HOME=" + iso,
		"XDG_RUNTIME_DIR=" + filepath.Join(iso, "rt"), "AG_WIN32_LNK_DIRS=" + filepath.Join(iso, "lnk"),
		"TMPDIR=" + filepath.Join(iso, "tmp"), "TEMP=" + filepath.Join(iso, "tmp"), "TMP=" + filepath.Join(iso, "tmp"),
	}
	var outBuf, errBuf bytes.Buffer
	cmd.Stdout, cmd.Stderr = &outBuf, &errBuf
	runErr := cmd.Run()
	return outBuf.String(), errBuf.String(), runErr
}

func TestCLIRejectsInvalidBoolAndDirectoryFlags(t *testing.T) {
	cases := [][]string{
		{"uninstall", "--purge=maybe"}, {"uninstall", "--purge="},
		{"uninstall", "--target-dir="}, {"uninstall", "--target-dir", "   "},
		{"uninstall", "--target-dir"}, {"uninstall", "--target-dir", "--purge"},
		{"uninstall", "--plugins-dir="}, {"daemon", "--root="}, {"daemon", "--root"},
	}
	for _, args := range cases {
		t.Run(strings.Join(args, "_"), func(t *testing.T) {
			if _, _, err := runCLISubprocess(t, args...); err == nil {
				t.Fatalf("expected non-zero exit for %v", args)
			}
		})
	}
}

func TestCLIUninstallPurgeAndUIStatusContract(t *testing.T) {
	for _, tc := range []struct {
		name, purgeArg string
		wantKept       bool
	}{
		{name: "purge_false_keeps_config", purgeArg: "--purge=false", wantKept: true},
		{name: "purge_true_removes_target", purgeArg: "--purge=true", wantKept: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			targetDir, pluginsDir := filepath.Join(root, "data"), filepath.Join(root, "plugins")
			cfgPath := filepath.Join(targetDir, "user", "config.json")
			if err := os.MkdirAll(filepath.Dir(cfgPath), 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(cfgPath, []byte(`{"theme":"washi"}`), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := os.MkdirAll(filepath.Join(pluginsDir, "agyprism"), 0o755); err != nil {
				t.Fatal(err)
			}
			stdout, stderr, err := runCLISubprocess(t, "uninstall", tc.purgeArg, "--target-dir", targetDir, "--plugins-dir", pluginsDir)
			if err != nil {
				t.Fatalf("uninstall failed: %v (stderr=%s)", err, stderr)
			}
			var report struct {
				OK              bool   `json:"ok"`
				UIRestored      bool   `json:"uiRestored"`
				UIRestoreStatus string `json:"uiRestoreStatus"`
				UserConfigKept  any    `json:"userConfigKept"`
			}
			if err := json.Unmarshal([]byte(stdout), &report); err != nil {
				t.Fatalf("invalid JSON %q: %v", stdout, err)
			}
			if !report.OK || report.UIRestored || report.UIRestoreStatus != "not_running" {
				t.Fatalf("unexpected report %+v", report)
			}
			if shared.FileExists(cfgPath) != tc.wantKept || (report.UserConfigKept != nil) != tc.wantKept {
				t.Fatalf("config exists=%v userConfigKept=%v, wantKept=%v", shared.FileExists(cfgPath), report.UserConfigKept, tc.wantKept)
			}
		})
	}
}
