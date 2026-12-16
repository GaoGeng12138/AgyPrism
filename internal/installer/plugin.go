package installer

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	"github.com/GaoGeng12138/AgyPrism/internal/metrics"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

const (
	PluginName    = "agyprism"
	SidecarID     = "agyprism"
	MCPServerName = "agyprism_studio"
	PluginSchema  = "https://antigravity.google/schemas/v1/plugin.json"
)

func DefaultPluginsDir() string {
	if d := strings.TrimSpace(os.Getenv("AGYPRISM_PLUGINS_DIR")); d != "" {
		return d
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".gemini", "config", "plugins")
}

func PluginDir(pluginsDir string) string { return filepath.Join(pluginsDir, PluginName) }

func PluginBinary(pluginDir string) string { return filepath.Join(pluginDir, "bin", BinaryName()) }

func PluginPrevBinary(pluginDir string) string { return PluginBinary(pluginDir) + ".prev" }

func SidecarFile(pluginDir string) string {
	return filepath.Join(pluginDir, "sidecars", SidecarID, "sidecar.json")
}

func MCPConfigFile(pluginDir string) string {
	return filepath.Join(pluginDir, "mcp_config.json")
}

func MCPConfigManifest(command string, args []string) []byte {
	if args == nil {
		args = []string{}
	}
	srv := shared.NewOrderedMap()
	srv.Set("command", command)
	srv.Set("args", args)
	servers := shared.NewOrderedMap()
	servers.Set("studio", srv)
	m := shared.NewOrderedMap()
	m.Set("mcpServers", servers)
	return shared.MarshalPretty(m, "  ")
}

func WriteMCPConfig(pluginDir, bin, dataDir string) (string, error) {
	path := MCPConfigFile(pluginDir)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return path, err
	}
	args := []string{"mcp"}
	trimmed := strings.TrimSpace(dataDir)
	if trimmed != "" {
		if PathsEqual(trimmed, DefaultTargetDir()) {
			args = append(args, "--root", "${PLUGIN_DATA}")
		} else {
			args = append(args, "--root", trimmed)
		}
	}
	return path, WriteFileAtomic(path, MCPConfigManifest(bin, args), 0o644)
}

func RemoveMCPConfig(pluginDir string) error {
	err := os.Remove(MCPConfigFile(pluginDir))
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

// RefreshMCPServer asks the running Antigravity LanguageServer to restart the AgyPrism Studio MCP server.
func RefreshMCPServer() error {
	ls := metrics.NewLSClientFromEnv()
	if ls == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	return ls.RefreshMCPServer(ctx, MCPServerName)
}

type PluginFiles struct {
	Version   string
	TargetOS  string
	Skill     []byte
	SkillRefs fs.FS
	Logo      []byte
}

func PluginManifest(version string) []byte {
	m := shared.NewOrderedMap()
	m.Set("$schema", PluginSchema)
	m.Set("name", PluginName)
	m.Set("displayName", "AgyPrism")
	m.Set("version", version)
	m.Set("description", "四套浅 / 深色主题包（宣墨 / 星空 / 印象厚涂 / 原生纯净，含 WebGL2 动态场景）、AgyPrism Studio、中文界面与实时用量统计。随 Antigravity 启动和退出，不常驻后台。")
	m.Set("author", map[string]any{"name": "GaoGeng12138", "url": "https://github.com/GaoGeng12138"})
	m.Set("homepage", "https://github.com/GaoGeng12138/AgyPrism")
	m.Set("repository", "https://github.com/GaoGeng12138/AgyPrism")
	m.Set("logo", "assets/logo.svg")
	return shared.MarshalPretty(m, "  ")
}

const pluginReadme = `# AgyPrism

Four light/dark theme packs with live WebGL2 scenes (宣墨 / 星空 / 印象厚涂 / 原生纯净), left-sidebar AgyPrism Studio, Chinese UI, and live usage telemetry for Google Antigravity.

- Themes: ` + "`washi`" + ` (default), ` + "`eclipse`" + `, ` + "`monolith`" + `, ` + "`classic`" + ` — switchable live in **AgyPrism Studio**
- Skill guide: ` + "`skills/agyprism/SKILL.md`" + ` (or ` + "`SKILL.md`" + ` in release zip)
- Install / reconfigure: ` + "`bin/agyprism install`" + ` (or ` + "`bin/agyprism-<os>-<arch> install`" + ` from release zip)
- Verify: ` + "`bin/agyprism doctor`" + ` / ` + "`bin/agyprism verify`" + `
- Update / roll back: ` + "`bin/agyprism update [--check]`" + ` / ` + "`bin/agyprism rollback`" + `
- Config: ` + "`~/.gemini/antigravity/plugin_data/agyprism/user/config.json`" + `
- Log: ` + "`~/.gemini/antigravity/plugin_data/agyprism/logs/sidecar.log`" + `
- Uninstall: ` + "`bin/agyprism uninstall [--purge]`" + `

https://github.com/GaoGeng12138/AgyPrism
`

func StagePluginFiles(dir string, files PluginFiles) error {
	write := func(rel string, data []byte) error {
		p := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			return err
		}
		return WriteFileAtomic(p, data, 0o644)
	}
	if err := write("plugin.json", PluginManifest(files.Version)); err != nil {
		return err
	}
	if err := write("README.md", []byte(pluginReadme)); err != nil {
		return err
	}
	if len(files.Logo) > 0 {
		if err := write("assets/logo.svg", files.Logo); err != nil {
			return err
		}
	}
	if len(files.Skill) > 0 {
		if err := write("skills/"+PluginName+"/SKILL.md", files.Skill); err != nil {
			return err
		}
	}
	if files.SkillRefs != nil {
		if err := syncSkillRefs(dir, files.SkillRefs); err != nil {
			return err
		}
	}
	return nil
}

func syncSkillRefs(pluginDir string, refsFS fs.FS) error {
	refs, err := readSkillRefs(refsFS)
	if err != nil {
		return err
	}
	refsDir := filepath.Join(pluginDir, "skills", PluginName, "references")
	if len(refs) > 0 {
		if err := os.MkdirAll(refsDir, 0o755); err != nil {
			return err
		}
		names := make([]string, 0, len(refs))
		for name := range refs {
			names = append(names, name)
		}
		sort.Strings(names)
		for _, name := range names {
			if err := WriteFileAtomic(filepath.Join(refsDir, name), refs[name], 0o644); err != nil {
				return err
			}
		}
	}
	entries, err := os.ReadDir(refsDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") {
			continue
		}
		if _, keep := refs[e.Name()]; !keep {
			if err := os.Remove(filepath.Join(refsDir, e.Name())); err != nil && !os.IsNotExist(err) {
				return err
			}
		}
	}
	return nil
}

func readSkillRefs(refsFS fs.FS) (map[string][]byte, error) {
	out := map[string][]byte{}
	root := "."
	if info, err := fs.Stat(refsFS, "references"); err == nil && info.IsDir() {
		root = "references"
	}
	entries, err := fs.ReadDir(refsFS, root)
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") {
			continue
		}
		name := e.Name()
		if strings.ContainsAny(name, `/\`) || strings.Contains(name, "..") || filepath.Base(name) != name {
			continue
		}
		srcPath := name
		if root != "." {
			srcPath = root + "/" + name
		}
		data, err := fs.ReadFile(refsFS, srcPath)
		if err != nil {
			return nil, err
		}
		out[name] = data
	}
	return out, nil
}

// Atomic rename prevents Antigravity's plugin watcher from reading a partial manifest.
func WriteFileAtomic(path string, data []byte, perm os.FileMode) error {
	f, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmp)
		}
	}()
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmp, perm); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}

// Changing AGYPRISM_INSTALL_ID forces Antigravity to restart the sidecar on the new binary.
func SidecarManifest(bin, dataDir, installID string) []byte {
	m := shared.NewOrderedMap()
	m.Set("command", bin)
	m.Set("args", []string{"sidecar", "--root", dataDir})
	m.Set("env", map[string]string{"AGYPRISM_INSTALL_ID": installID})
	m.Set("restart_policy", "always")
	m.Set("display_name", "AgyPrism")
	m.Set("description", "Applies the AgyPrism theme, Chinese UI and usage telemetry to Antigravity windows.")
	m.Set("has_web_ui", true)
	m.Set("ui_config", map[string]any{
		"display_name": "AgyPrism",
		"views": []map[string]string{{
			"path":       PaneViewPath,
			"entrypoint": "SIDECAR_UI_ENTRYPOINT_AUX_PANE",
			"title":      PaneViewTitle,
		}},
	})
	return shared.MarshalPretty(m, "  ")
}

const (
	PaneViewPath  = "/"
	PaneViewTitle = "用量统计"
)

func NewInstallID() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%x", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

func WriteSidecar(pluginDir, bin, dataDir string) (string, error) {
	path := SidecarFile(pluginDir)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return path, err
	}
	return path, WriteFileAtomic(path, SidecarManifest(bin, dataDir, NewInstallID()), 0o644)
}

func RemoveSidecar(pluginDir string) error {
	return shared.MoveToTrash(filepath.Join(pluginDir, "sidecars"))
}

func FindAgy() string {
	if p, err := exec.LookPath("agy"); err == nil {
		return p
	}
	home, _ := os.UserHomeDir()
	name := "agy"
	if runtime.GOOS == "windows" {
		name = "agy.exe"
	}
	for _, p := range []string{
		filepath.Join(home, ".local", "bin", name),
		filepath.Join(home, ".gemini", "antigravity", "bin", name),
	} {
		if shared.FileExists(p) {
			return p
		}
	}
	return ""
}

type PluginState struct {
	Enabled bool   `json:"enabled"`
	Source  string `json:"source"`
}

func readPluginStateFromConfig(pluginsDir string) PluginState {
	var cfg struct {
		Plugins map[string]struct {
			Enabled *bool `json:"enabled"`
		} `json:"plugins"`
	}
	cfgPath := filepath.Join(filepath.Dir(pluginsDir), "config.json")
	if shared.ReadJSONFile(cfgPath, &cfg) {
		if p, ok := cfg.Plugins[PluginName]; ok && p.Enabled != nil {
			return PluginState{Enabled: *p.Enabled, Source: "config"}
		}
	}
	return PluginState{Enabled: true, Source: "default"}
}

func ReadPluginState(pluginsDir string) PluginState {
	if strings.TrimSpace(os.Getenv("AGYPRISM_PLUGINS_DIR")) == "" {
		if ls := metrics.NewLSClientFromEnv(); ls != nil {
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			enabled, ok := ls.GetPluginEnabled(ctx, PluginName)
			cancel()
			if ok {
				return PluginState{Enabled: enabled, Source: "ls-rpc"}
			}
		}
		if agy := FindAgy(); agy != "" {
			res := shared.RunCmd(15*time.Second, agy, "plugin", "list", "--json")
			var list []struct {
				Name    string `json:"name"`
				Enabled bool   `json:"enabled"`
			}
			if res.Status == 0 && json.Unmarshal([]byte(res.Stdout), &list) == nil {
				for _, p := range list {
					if p.Name == PluginName {
						return PluginState{Enabled: p.Enabled, Source: "agy"}
					}
				}
			}
		}
	}
	return readPluginStateFromConfig(pluginsDir)
}

// ReadPluginStateFast checks plugin enabled state within a tight exit budget: tries LS RPC with
// lsTimeout and falls back directly to config.json without spawning the agy CLI subprocess.
func ReadPluginStateFast(pluginsDir string, lsTimeout time.Duration) PluginState {
	if lsTimeout <= 0 {
		lsTimeout = 400 * time.Millisecond
	}
	if strings.TrimSpace(os.Getenv("AGYPRISM_PLUGINS_DIR")) == "" {
		if ls := metrics.NewLSClientFromEnv(); ls != nil {
			ctx, cancel := context.WithTimeout(context.Background(), lsTimeout)
			enabled, ok := ls.GetPluginEnabled(ctx, PluginName)
			cancel()
			if ok {
				return PluginState{Enabled: enabled, Source: "ls-rpc"}
			}
		}
	}
	return readPluginStateFromConfig(pluginsDir)
}

func EnablePlugin() error {
	agy := FindAgy()
	if agy == "" {
		return fmt.Errorf("agy CLI not found")
	}
	if res := shared.RunCmd(20*time.Second, agy, "plugin", "enable", PluginName); res.Status != 0 {
		return fmt.Errorf("agy plugin enable exited with %d: %s", res.Status, strings.TrimSpace(res.Stdout))
	}
	return nil
}

// DisableConflictingLegacyPlugin 在安装 AgyPrism 时自动停用旧版同源 agytheme 插件及其 sidecar，
// 防止两个插件在后台同时争抢同一窗口 DOM 与样式标签造成闪烁及卡顿。
func DisableConflictingLegacyPlugin(pluginsDir string) bool {
	if strings.TrimSpace(pluginsDir) == "" {
		return false
	}
	legacyDir := filepath.Join(pluginsDir, "agytheme")
	if !shared.FileExists(legacyDir) {
		return false
	}
	_ = shared.MoveToTrash(filepath.Join(legacyDir, "sidecars"))
	if strings.TrimSpace(os.Getenv("AGYPRISM_PLUGINS_DIR")) == "" {
		if agy := FindAgy(); agy != "" {
			_ = shared.RunCmd(10*time.Second, agy, "plugin", "disable", "agytheme")
		}
	}
	return true
}

// HasCompletedHostLogin 判断指定通道的 Antigravity 是否已完成过首次账号登录。
// 若用户正处于首次登录引导或浏览器 OAuth 回调途中，返回 false，避免安装激活阶段杀掉正在等待登录回调的窗口。
func HasCompletedHostLogin(channel string) bool {
	home, _ := os.UserHomeDir()
	if home == "" {
		return false
	}
	isInsiders := strings.EqualFold(strings.TrimSpace(channel), "insiders")
	convSub := "antigravity"
	appFolder := "Antigravity"
	if isInsiders {
		convSub = "antigravity-insiders"
		appFolder = "Antigravity - Insiders"
	}
	var storageCandidates []string
	if runtime.GOOS == "windows" {
		if appData := strings.TrimSpace(os.Getenv("APPDATA")); appData != "" {
			storageCandidates = append(storageCandidates, filepath.Join(appData, appFolder, "app_storage.json"))
		}
	} else if runtime.GOOS == "darwin" {
		storageCandidates = append(storageCandidates, filepath.Join(home, "Library", "Application Support", appFolder, "app_storage.json"))
	} else {
		storageCandidates = append(storageCandidates, filepath.Join(home, ".config", appFolder, "app_storage.json"))
	}
	for _, sp := range storageCandidates {
		var raw map[string]any
		if shared.ReadJSONFile(sp, &raw) {
			if u, ok := raw["agy.onboarding.lastLoginUsername"].(string); ok && strings.TrimSpace(u) != "" {
				return true
			}
		}
	}
	convDir := filepath.Join(home, ".gemini", convSub, "conversations")
	if entries, err := os.ReadDir(convDir); err == nil {
		for _, e := range entries {
			if !e.IsDir() && strings.HasSuffix(strings.ToLower(e.Name()), ".pb") {
				return true
			}
		}
	}
	return false
}
