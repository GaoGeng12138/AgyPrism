package updater

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func makeResponse(status int, body []byte, ct string) *http.Response {
	h := make(http.Header)
	if ct != "" {
		h.Set("Content-Type", ct)
	}
	return &http.Response{
		StatusCode:    status,
		Header:        h,
		Body:          io.NopCloser(bytes.NewReader(body)),
		ContentLength: int64(len(body)),
	}
}

func buildReleaseZip(t *testing.T, entries map[string]string) ([]byte, string) {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range entries {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	raw := buf.Bytes()
	sum := sha256.Sum256(raw)
	return raw, hex.EncodeToString(sum[:])
}

func redirectTrashToTemp(t *testing.T) {
	t.Helper()
	bin := t.TempDir()
	n := 0
	t.Cleanup(shared.SetTrashFuncForTest(func(absPath string) error {
		n++
		return os.Rename(absPath, filepath.Join(bin, filepath.Base(absPath)+"."+strconv.Itoa(n)))
	}))
}

func makeReleaseJSON(t *testing.T, tag, assetName string) []byte {
	t.Helper()
	b, err := json.Marshal(map[string]any{
		"tag_name": tag,
		"html_url": "https://github.com/GaoGeng12138/AgyPrism/releases/tag/" + tag,
		"assets": []map[string]string{
			{"name": assetName, "browser_download_url": "https://github.com/GaoGeng12138/AgyPrism/releases/download/" + tag + "/" + assetName},
			{"name": "SHA256SUMS", "browser_download_url": "https://github.com/GaoGeng12138/AgyPrism/releases/download/" + tag + "/SHA256SUMS"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestApplyRejectsChecksumMismatchAndInvalidTag(t *testing.T) {
	redirectTrashToTemp(t)
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	binPath := filepath.Join(pluginDir, "bin", "agyprism")
	if err := os.MkdirAll(filepath.Dir(binPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(binPath, []byte("original"), 0o755); err != nil {
		t.Fatal(err)
	}

	zipBytes, _ := buildReleaseZip(t, map[string]string{"agyprism/bin/agyprism-darwin-arm64": "tampered"})
	assetName := "AgyPrism-0.5.0-darwin-universal.zip"
	relJSON := makeReleaseJSON(t, "v0.5.0", assetName)
	badSums := strings.Repeat("0", 64) + "  " + assetName + "\n"

	u := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				switch {
				case strings.HasSuffix(r.URL.Path, "/releases/latest"):
					return makeResponse(http.StatusOK, relJSON, "application/json"), nil
				case strings.HasSuffix(r.URL.Path, "/"+assetName):
					return makeResponse(http.StatusOK, zipBytes, "application/zip"), nil
				case strings.HasSuffix(r.URL.Path, "/SHA256SUMS"):
					return makeResponse(http.StatusOK, []byte(badSums), "text/plain"), nil
				default:
					return makeResponse(http.StatusNotFound, nil, ""), nil
				}
			}),
		},
	})
	if err := u.Apply(context.Background()); err == nil {
		t.Fatal("expected checksum mismatch error")
	}
	if got, _ := os.ReadFile(binPath); string(got) != "original" {
		t.Fatalf("binary modified on failed checksum: %q", string(got))
	}

	uBadTag := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      t.TempDir(),
		RootDir:        t.TempDir(),
		GOOS:           "darwin",
		GOARCH:         "arm64",
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				return makeResponse(http.StatusOK, []byte(`{"tag_name":"v../evil","assets":[]}`), "application/json"), nil
			}),
		},
	})
	if res := uBadTag.Check(context.Background()); res.Status != "error" || res.UpdateAvailable {
		t.Fatalf("expected invalid semver tag rejected, got %+v", res)
	}
}

func TestApplySkipsZipTraversalAndRollsBackCleanly(t *testing.T) {
	redirectTrashToTemp(t)
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	pluginDir := t.TempDir()
	rootDir := t.TempDir()
	binPath := filepath.Join(pluginDir, "bin", "agyprism")
	if err := os.MkdirAll(filepath.Dir(binPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(binPath, []byte("old-binary-v040"), 0o755); err != nil {
		t.Fatal(err)
	}
	initState := bundle.InstallState{Version: "0.4.0"}
	if err := os.WriteFile(filepath.Join(rootDir, "state.json"), shared.MarshalPretty(initState, "  "), 0o644); err != nil {
		t.Fatal(err)
	}

	zipBytes, zipHash := buildReleaseZip(t, map[string]string{
		"agyprism/bin/agyprism-darwin-arm64":         "new-binary-v050",
		"agyprism/plugin.json":                       `{"name":"agyprism","version":"0.5.0"}`,
		"agyprism/SKILL.md":                          "# AgyPrism",
		"agyprism/skills/agyprism/references/../x.md": "traversal payload",
	})
	assetName := "AgyPrism-0.5.0-darwin-universal.zip"
	relJSON := makeReleaseJSON(t, "v0.5.0", assetName)
	sumsBody := zipHash + "  " + assetName + "\n"

	u := New(Config{
		CurrentVersion: "0.4.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		HTTPClient: &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				switch {
				case strings.HasSuffix(r.URL.Path, "/releases/latest"):
					return makeResponse(http.StatusOK, relJSON, "application/json"), nil
				case strings.HasSuffix(r.URL.Path, "/"+assetName):
					return makeResponse(http.StatusOK, zipBytes, "application/zip"), nil
				case strings.HasSuffix(r.URL.Path, "/SHA256SUMS"):
					return makeResponse(http.StatusOK, []byte(sumsBody), "text/plain"), nil
				default:
					return makeResponse(http.StatusNotFound, nil, ""), nil
				}
			}),
		},
	})

	if err := u.Apply(context.Background()); err != nil {
		t.Fatalf("Apply failed: %v", err)
	}
	if shared.FileExists(filepath.Join(pluginDir, "skills", "agyprism", "x.md")) {
		t.Fatal("zip traversal file must not be written")
	}
	if got, _ := os.ReadFile(binPath); string(got) != "new-binary-v050" {
		t.Fatalf("unexpected binary after apply: %q", string(got))
	}

	if _, err := u.Rollback(); err != nil {
		t.Fatalf("Rollback failed: %v", err)
	}
	if got, _ := os.ReadFile(binPath); string(got) != "old-binary-v040" {
		t.Fatalf("rollback did not restore old binary: %q", string(got))
	}
}

func TestApplyFailureRollsBackCompletelyAndPreservesPrevAcrossRetry(t *testing.T) {
	cases := []struct {
		name        string
		obstacleRel string
		retryAfter  bool
	}{
		{name: "mcp_config_blocked_and_retry", obstacleRel: "mcp_config.json", retryAfter: true},
		{name: "mid_metadata_blocked", obstacleRel: filepath.Join("skills", "agyprism", "SKILL.md"), retryAfter: false},
	}

	zipBytes, zipHash := buildReleaseZip(t, map[string]string{
		"agyprism/bin/agyprism-darwin-arm64":                "binary-v050",
		"agyprism/plugin.json":                              `{"name":"agyprism","version":"0.5.0"}`,
		"agyprism/skills/agyprism/SKILL.md":                 "# Skill v0.5.0",
		"agyprism/skills/agyprism/references/shared-ref.md": "# Shared Ref v0.5.0",
		"agyprism/skills/agyprism/references/new-v050.md":   "# New Ref v0.5.0",
	})
	assetName := "AgyPrism-0.5.0-darwin-universal.zip"
	relJSON := makeReleaseJSON(t, "v0.5.0", assetName)
	sumsBody := zipHash + "  " + assetName + "\n"

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			redirectTrashToTemp(t)
			t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
			pluginDir := t.TempDir()
			rootDir := t.TempDir()

			binPath := filepath.Join(pluginDir, "bin", "agyprism")
			prevPath := binPath + ".prev"
			pluginJSONPath := filepath.Join(pluginDir, "plugin.json")
			skillPath := filepath.Join(pluginDir, "skills", "agyprism", "SKILL.md")
			oldRefPath := filepath.Join(pluginDir, "skills", "agyprism", "references", "old-ref.md")
			sharedRefPath := filepath.Join(pluginDir, "skills", "agyprism", "references", "shared-ref.md")
			newRefPath := filepath.Join(pluginDir, "skills", "agyprism", "references", "new-v050.md")
			sidecarPath := filepath.Join(pluginDir, "sidecars", "agyprism", "sidecar.json")
			statePath := filepath.Join(rootDir, "state.json")

			mustWrite := func(path, content string, perm os.FileMode) {
				t.Helper()
				if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(path, []byte(content), perm); err != nil {
					t.Fatal(err)
				}
			}
			assertContent := func(path, want string) {
				t.Helper()
				got, err := os.ReadFile(path)
				if err != nil {
					t.Fatalf("read %s failed: %v", path, err)
				}
				if string(got) != want {
					t.Fatalf("%s = %q, want %q", path, string(got), want)
				}
			}

			mustWrite(binPath, "binary-v040", 0o755)
			mustWrite(prevPath, "binary-v030", 0o755)
			mustWrite(pluginJSONPath, `{"name":"agyprism","version":"0.4.0"}`, 0o644)
			if tc.obstacleRel != filepath.Join("skills", "agyprism", "SKILL.md") {
				mustWrite(skillPath, "# Skill v0.4.0", 0o644)
			}
			mustWrite(oldRefPath, "# Old Ref v0.4.0", 0o644)
			mustWrite(sharedRefPath, "# Shared Ref v0.4.0", 0o644)
			mustWrite(sidecarPath, `{"env":{"AGYPRISM_INSTALL_ID":"orig-v040"}}`, 0o644)
			initStateBytes := shared.MarshalPretty(bundle.InstallState{Version: "0.4.0", PrevVersion: "0.3.0"}, "  ")
			if err := os.WriteFile(statePath, initStateBytes, 0o644); err != nil {
				t.Fatal(err)
			}
			obstaclePath := filepath.Join(pluginDir, tc.obstacleRel)
			if err := os.MkdirAll(obstaclePath, 0o755); err != nil {
				t.Fatal(err)
			}

			u := New(Config{
				CurrentVersion: "0.4.0",
				PluginDir:      pluginDir,
				RootDir:        rootDir,
				GOOS:           "darwin",
				GOARCH:         "arm64",
				PostSwap:       func(string, string) {},
				HTTPClient: &http.Client{
					Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
						switch {
						case strings.HasSuffix(r.URL.Path, "/releases/latest"):
							return makeResponse(http.StatusOK, relJSON, "application/json"), nil
						case strings.HasSuffix(r.URL.Path, "/"+assetName):
							return makeResponse(http.StatusOK, zipBytes, "application/zip"), nil
						case strings.HasSuffix(r.URL.Path, "/SHA256SUMS"):
							return makeResponse(http.StatusOK, []byte(sumsBody), "text/plain"), nil
						default:
							return makeResponse(http.StatusNotFound, nil, ""), nil
						}
					}),
				},
			})

			if err := u.Apply(context.Background()); err == nil {
				t.Fatalf("expected Apply to fail when %s is blocked", tc.obstacleRel)
			}

			assertContent(binPath, "binary-v040")
			assertContent(prevPath, "binary-v030")
			assertContent(pluginJSONPath, `{"name":"agyprism","version":"0.4.0"}`)
			assertContent(oldRefPath, "# Old Ref v0.4.0")
			assertContent(sharedRefPath, "# Shared Ref v0.4.0")
			assertContent(sidecarPath, `{"env":{"AGYPRISM_INSTALL_ID":"orig-v040"}}`)
			assertContent(statePath, string(initStateBytes))
			if shared.FileExists(newRefPath) {
				t.Fatal("newly added v0.5.0 reference file should be removed on rollback")
			}

			if !tc.retryAfter {
				return
			}
			assertContent(skillPath, "# Skill v0.4.0")
			if err := os.Rename(obstaclePath, obstaclePath+".gone"); err != nil {
				t.Fatal(err)
			}
			if err := u.Apply(context.Background()); err != nil {
				t.Fatalf("retry Apply failed: %v", err)
			}
			assertContent(binPath, "binary-v050")
			assertContent(prevPath, "binary-v040")
			assertContent(pluginJSONPath, `{"name":"agyprism","version":"0.5.0"}`)
			assertContent(newRefPath, "# New Ref v0.5.0")
			if shared.FileExists(oldRefPath) {
				t.Fatal("stale reference should be pruned after successful retry")
			}
		})
	}
}

func TestCheckCacheSharedAcrossProcesses(t *testing.T) {
	rootDir := t.TempDir()
	pluginDir := filepath.Join(t.TempDir(), "plugin")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/releases/latest" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"tag_name":"v0.7.0","body":"新版本特性"}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	sidecarUpd := New(Config{
		CurrentVersion: "0.6.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		APIBaseURL:     srv.URL,
	})
	res := sidecarUpd.Check(context.Background())
	if !res.UpdateAvailable || res.LatestVersion != "0.7.0" {
		t.Fatalf("expected update 0.7.0 available, got %+v", res)
	}

	// 模拟独立启动的 MCP 进程读取同一 RootDir 下的检查缓存
	mcpUpd := New(Config{
		CurrentVersion: "0.6.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		APIBaseURL:     srv.URL,
	})
	if !mcpUpd.UpdateAvailable() {
		t.Fatalf("expected mcpUpd to pick up cached update, got %+v", mcpUpd.Status())
	}

	// 模拟 MCP 进程更新成功后清除缓存，sidecar 侧应立即同步取消更新红点
	mcpUpd.clearCheckCache()
	if sidecarUpd.UpdateAvailable() {
		t.Fatalf("expected sidecarUpd to clear update badge after cache removal, got %+v", sidecarUpd.Status())
	}

	// 升级到 0.7.0 后应忽略旧版本的缓存
	upgradedUpd := New(Config{
		CurrentVersion: "0.7.0",
		PluginDir:      pluginDir,
		RootDir:        rootDir,
		APIBaseURL:     srv.URL,
	})
	if upgradedUpd.UpdateAvailable() {
		t.Fatalf("expected upgradedUpd to ignore stale cache, got %+v", upgradedUpd.Status())
	}
}
