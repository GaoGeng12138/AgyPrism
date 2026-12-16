package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unicode/utf16"

	agyprism "github.com/GaoGeng12138/AgyPrism"
	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
	"github.com/GaoGeng12138/AgyPrism/internal/cdp"
	"github.com/GaoGeng12138/AgyPrism/internal/daemon"
	"github.com/GaoGeng12138/AgyPrism/internal/installer"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
	"github.com/GaoGeng12138/AgyPrism/internal/updater"
)

func fileSHA(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return ""
	}
	return fmt.Sprintf("%x", h.Sum(nil))
}

func copyFileAtomic(src, dst string, perm os.FileMode) error {
	data, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return installer.WriteFileAtomic(dst, data, perm)
}

func installBinary(dst, prev string) (any, error) {
	lock, err := updater.AcquireUpdateLock()
	if err != nil {
		return nil, err
	}
	defer lock.Release()

	self := selfPath()
	if resolved, err := filepath.EvalSymlinks(dst); err == nil && resolved == self {
		return nil, nil
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return nil, err
	}
	var backup any
	if dstInfo, err := os.Stat(dst); err == nil {
		if selfInfo, sErr := os.Stat(self); sErr == nil && dstInfo.Size() == selfInfo.Size() {
			if dstSHA := fileSHA(dst); dstSHA != "" && dstSHA == fileSHA(self) {
				return nil, nil
			}
		}
		if err := os.Remove(prev); err != nil && !os.IsNotExist(err) {
			_ = os.Rename(prev, fmt.Sprintf("%s.%d.old", prev, time.Now().Unix()))
		}
		if err := os.Rename(dst, prev); err != nil {
			return nil, err
		}
		backup = prev
	}
	if err := copyFileAtomic(self, dst, 0o755); err != nil {
		if backup != nil {
			_ = os.Rename(prev, dst)
		}
		return nil, err
	}
	return backup, nil
}

func cleanupPluginBin(binDir string) []string {
	return installer.CleanupPluginBin(binDir)
}

func asOrdered(v any) *shared.OrderedMap {
	if om, ok := v.(*shared.OrderedMap); ok {
		return om
	}
	return nil
}

func isTruthyString(v any) bool {
	s, ok := v.(string)
	return ok && s != ""
}

func prepareInstallConfig(cfgPath, cliChannel, presetArg string, sel bundle.FeatureSelection, installed map[string]bool) (*shared.OrderedMap, error) {
	cfg := shared.NewOrderedMap()
	if raw, err := os.ReadFile(cfgPath); err == nil {
		if err := json.Unmarshal([]byte(shared.StripUtf8Bom(string(raw))), cfg); err != nil {
			return nil, fmt.Errorf("%s is not valid JSON: %w", cfgPath, err)
		}
	}
	if v, _ := cfg.Get("enabled"); func() bool { _, ok := v.(bool); return !ok }() {
		cfg.Set("enabled", true)
	}
	if cliChannel != "" {
		cfg.Set("channel", cliChannel)
	} else if v, _ := cfg.Get("channel"); !isTruthyString(v) {
		cfg.Set("channel", "auto")
	}
	if presetArg != "" {
		cfg.Set("preset", bundle.NormalizePreset(presetArg))
	} else {
		curPreset, _ := cfg.Get("preset")
		s, _ := curPreset.(string)
		cfg.Set("preset", bundle.NormalizePreset(s))
	}
	if v, _ := cfg.Get("telemetryLayout"); !isTruthyString(v) {
		cfg.Set("telemetryLayout", "compact")
	}
	if v, _ := cfg.Get("telemetryCacheMode"); !isTruthyString(v) {
		cfg.Set("telemetryCacheMode", "session")
	}
	modsV, _ := cfg.Get("modules")
	mods := asOrdered(modsV)
	if mods == nil {
		mods = shared.NewOrderedMap()
		cfg.Set("modules", mods)
	}
	allowed := map[string]bool{}
	for _, k := range bundle.ModuleKeys {
		allowed[k] = true
	}
	for _, k := range bundle.OptionalModuleKeys {
		allowed[k] = true
	}
	for _, k := range mods.Keys() {
		if !allowed[k] {
			mods.Delete(k)
		}
	}
	if sel.Explicit {
		for _, g := range bundle.FeatureGroups {
			for _, k := range g.ConfigKeys {
				mods.Set(k, sel.ModulesPatch[k])
			}
		}
	}
	isBool := func(k string) bool { v, _ := mods.Get(k); _, ok := v.(bool); return ok }
	if !installed["theme"] {
		mods.Set("theme", false)
	} else if !isBool("theme") {
		mods.Set("theme", true)
	}
	if !installed["i18n"] {
		mods.Set("i18n", false)
	}
	if !installed["metrics"] {
		mods.Set("metrics", false)
	}
	if !installed["fixes"] {
		mods.Set("zoomShortcuts", false)
	}
	return cfg, nil
}

func runInstall(args cliArgs) {
	cliChannel := args.get("--channel", "")
	presetArg := args.get("--preset", "")
	onlyArg := args.get("--only", args.get("--features", ""))
	withoutArg := args.get("--without", args.get("--skip", ""))
	withLauncher := args.mustBoolFlag("--with-launcher")
	patchShortcuts := args.mustBoolFlag("--patch-shortcuts")
	autoRelaunchFlag, hasAutoRelaunchFlag := false, false
	for _, x := range args {
		if x == "--" {
			break
		}
		if x == "--auto-relaunch" || strings.HasPrefix(x, "--auto-relaunch=") {
			hasAutoRelaunchFlag = true
			autoRelaunchFlag = args.mustBoolFlag("--auto-relaunch")
		}
	}
	legacyArgv := args.mustBoolFlag("--legacy-argv")
	syncUser := args.mustBoolFlag("--sync-user")
	targetDir, explicitTargetDir, err := resolveTargetDirArg(args)
	if err != nil {
		fatalf("[ERROR] %v", err)
	}

	sel, err := bundle.ParseFeatureSelection(onlyArg, withoutArg)
	if err != nil {
		fatalf("[ERROR] %v", err)
	}
	plugin := pluginDir()
	_ = installer.DisableConflictingLegacyPlugin(filepath.Dir(plugin))
	bin := installer.PluginBinary(plugin)
	hadPriorPlugin := shared.FileExists(filepath.Join(plugin, "plugin.json"))
	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		fatalf("[ERROR] Cannot create %s: %v", targetDir, err)
	}
	migratedFromLegacy := false
	if !explicitTargetDir {
		migratedFromLegacy, _ = installer.MigrateLegacyDataDir(targetDir)
	}
	backupCreated, err := installBinary(bin, installer.PluginPrevBinary(plugin))
	if err != nil {
		fatalf("[ERROR] Failed to install binary to %s: %v", bin, err)
	}
	binCleaned := installer.CleanupPluginBin(filepath.Dir(bin))

	if err := installer.StagePluginFiles(plugin, installer.PluginFiles{
		Version: agyprism.Version, Skill: agyprism.PluginSkill, SkillRefs: agyprism.PluginSkillRefs, Logo: agyprism.PluginLogo,
	}); err != nil {
		fatalf("[ERROR] Cannot write the plugin into %s: %v", plugin, err)
	}

	userDir := filepath.Join(targetDir, "user")
	_ = os.MkdirAll(userDir, 0o700)
	_ = os.MkdirAll(filepath.Join(userDir, "themes"), 0o700)
	_ = fs.WalkDir(agyprism.UserFS, "user", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		dst := filepath.Join(userDir, filepath.Base(p))
		if syncUser || !shared.FileExists(dst) {
			if data, err := agyprism.UserFS.ReadFile(p); err == nil {
				perm := os.FileMode(0o644)
				if filepath.Base(p) == "config.json" {
					perm = 0o600
				}
				_ = os.WriteFile(dst, data, perm)
			}
		}
		return nil
	})

	installed := map[string]bool{}
	for _, id := range bundle.FeatureIDs() {
		installed[id] = !sel.Explicit || sel.Selected[id]
	}

	cfgPath := filepath.Join(userDir, "config.json")
	cfg, err := prepareInstallConfig(cfgPath, cliChannel, presetArg, sel, installed)
	if err != nil {
		fatalf("[ERROR] %v", err)
	}
	if hasAutoRelaunchFlag {
		cfg.Set("autoRelaunch", autoRelaunchFlag)
	}
	effectiveAutoRelaunch := applyInstallAutoRelaunch(cfg)
	if err := installer.WriteFileAtomic(cfgPath, shared.MarshalPretty(cfg, "  "), 0o600); err != nil {
		fatalf("[ERROR] Cannot write %s: %v", cfgPath, err)
	}

	prevState := readState(targetDir)
	state := bundle.InstallState{Version: agyprism.Version}
	if prevState.Version != "" && prevState.Version != agyprism.Version {
		state.PrevVersion = prevState.Version
	} else if prevState.PrevVersion != "" {
		state.PrevVersion = prevState.PrevVersion
	}
	if sel.Explicit {
		state.Features = installed
	}

	hadPriorInstall := prevState.Version != "" || migratedFromLegacy || prevState.ArgvManaged != nil || hadPriorPlugin
	cfgChannel, _ := cfg.Get("channel")
	chStr, _ := cfgChannel.(string)
	var argvStatus []installer.ArgvResult
	if legacyArgv {
		argvStatus = installer.EnsureArgvRemoteDebugging(chStr)
		state.ArgvManaged = installer.MergeArgvOwnership(prevState.ArgvManaged, argvStatus)
	} else if hadPriorInstall {
		argvStatus = installer.RemoveCdpArgv(prevState.ArgvManaged)
		state.ArgvManaged = installer.RetainedArgvOwnership(prevState.ArgvManaged)
	} else {
		argvStatus = []installer.ArgvResult{}
		state.ArgvManaged = map[string]string{}
	}
	_ = installer.WriteFileAtomic(filepath.Join(targetDir, "state.json"), shared.MarshalPretty(state, "  "), 0o644)

	var launcherInfo map[string]any
	if withLauncher || installer.FindCdpLauncher(chStr) != "" {
		launcherInfo = installer.EnsureCdpLaunchers(chStr, true)
		if patchShortcuts {
			launcherInfo["patchedShortcuts"] = installer.PatchExistingShortcuts(chStr)
		}
	} else if patchShortcuts {
		patched := installer.PatchExistingShortcuts(chStr)
		launcherInfo = map[string]any{
			"platform":         shared.Platform(),
			"mode":             "patched-shortcuts",
			"launchers":        []string{},
			"patchedShortcuts": patched,
		}
	} else if !effectiveAutoRelaunch {
		cleaned := installer.CleanLegacyCdpLaunchers()
		launcherInfo = map[string]any{
			"platform":      shared.Platform(),
			"mode":          "on-demand",
			"launchers":     []string{},
			"cleanedLegacy": cleaned,
		}
	} else {
		launcherInfo = map[string]any{
			"platform":  shared.Platform(),
			"mode":      "auto-relaunch",
			"launchers": []string{},
		}
	}

	// Snapshot previous sidecar PID and injected version BEFORE writing sidecar.json or stopping old daemons
	// so Antigravity restarts the sidecar at most once and takeover finishes immediately on match.
	prevSidecarPid, prevSidecarLock := findActiveSidecarPid()
	preEnv := installer.DetectEnvironment(chStr)
	preLive := installer.InspectLiveWindow(&preEnv, "", 0)
	preVersion, _ := preLive.StateValue("version").(string)
	wantPaneVer, wantNoPaneVer := expectedPatchVersions(targetDir, chStr)
	cfgEnabled, _ := cfg.Get("enabled")
	expectStyle, _ := cfgEnabled.(bool)

	mcpFile, err := installer.WriteMCPConfig(plugin, bin, targetDir)
	if err != nil {
		fatalf("[ERROR] Cannot write %s: %v", mcpFile, err)
	}
	_ = installer.RefreshMCPServer()
	pluginState := installer.ReadPluginState(installer.DefaultPluginsDir())
	var enableErr any
	if !pluginState.Enabled {
		if err := installer.EnablePlugin(); err != nil {
			enableErr = err.Error()
		} else {
			pluginState = installer.ReadPluginState(installer.DefaultPluginsDir())
		}
	}

	// Write sidecar.json right before terminating the previous daemon so Antigravity respawns
	// the new sidecar once without slow MCP/plugin checks pushing it into WaitForPidLock's 5s backoff.
	sidecarFile, err := installer.WriteSidecar(plugin, bin, targetDir)
	if err != nil {
		fatalf("[ERROR] Cannot write %s: %v", sidecarFile, err)
	}
	if prevSidecarPid > 0 && prevSidecarPid != os.Getpid() {
		if curPid, active := shared.ReadActiveLockPid(prevSidecarLock); active && curPid == prevSidecarPid {
			if err := shared.TerminateDaemonPid(prevSidecarPid); err != nil {
				fmt.Fprintf(os.Stderr, "[agyprism] warning: failed to stop previous sidecar PID %d: %v\n", prevSidecarPid, err)
			}
		}
	}
	if !pluginState.Enabled || !preLive.Reachable {
		installer.StopRunningDaemonProcesses()
	}

	// Give Antigravity's plugin host a moment to restart the sidecar with its live web UI before falling back to a one-shot daemon injection.
	sidecarTookOver := false
	if pluginState.Enabled && preLive.Reachable {
		sidecarTookOver = waitForSidecarTakeover(preEnv, prevSidecarPid, preVersion, wantPaneVer, wantNoPaneVer, expectStyle, 4500*time.Millisecond)
	}
	if pluginState.Enabled && !sidecarTookOver {
		runDaemonOnce(targetDir, nil, true)
	}
	// On Windows, a previously running legacy sidecar can hold logs/run handles until it exits above;
	// re-run idempotent cleanup now so empty legacy ~/.gemini/antigravity/agyprism is removed cleanly.
	if !explicitTargetDir {
		if m, _ := installer.MigrateLegacyDataDir(targetDir); m {
			migratedFromLegacy = true
		}
	}

	postEnv := installer.DetectEnvironment(chStr)
	live := installer.InspectLiveWindow(&postEnv, "", 0)
	cdpStatus := installer.EffectiveCdpStatus(postEnv, live)
	var features any
	if state.Features != nil {
		features = state.Features
	}
	launcherPath := installer.FindCdpLauncher(chStr)
	report := ordered(
		"ok", true,
		"version", agyprism.Version,
		"targetDir", targetDir,
		"pluginDir", plugin,
		"binary", bin,
		"sidecarFile", sidecarFile,
		"mcpFile", mcpFile,
		"plugin", ordered("enabled", pluginState.Enabled, "source", pluginState.Source, "enableError", enableErr),
		"features", features,
		"appVersion", postEnv.AppVersion,
		"cdpStatus", cdpStatus,
		"autoRelaunch", effectiveAutoRelaunch,
		"launcherPath", launcherPath,
		"launcherMode", resolveLauncherMode(expectStyle, effectiveAutoRelaunch, launcherPath != ""),
		"launcherInfo", launcherInfo,
		"migratedFromLegacy", migratedFromLegacy,
		"userSynced", syncUser,
		"backupCreated", backupCreated,
		"argvStatus", argvStatus,
		"binCleaned", binCleaned,
		"config", cfg,
		"liveWindow", live,
	)
	var buf bytes.Buffer
	buf.WriteString("\n[Install Complete] ")
	buf.Write(shared.MarshalPretty(report, "  "))
	os.Stdout.Write(buf.Bytes())
	fmt.Fprintln(os.Stderr, "\n"+installSummary(cdpStatus, live, pluginState.Enabled, expectStyle, effectiveAutoRelaunch, launcherPath))
}

// runActivate ensures Antigravity is running with --remote-debugging-port=0:
// - If CDP is already live, performs a one-shot injection sync and exits.
// - If Antigravity is running without CDP, triggers a graceful detached relaunch preserving workspace args.
// - If Antigravity is not running, launches it directly with --remote-debugging-port=0.
func runActivate(args cliArgs) {
	targetDir := targetDirArg(args)
	chStr := strings.TrimSpace(args.get("--channel", "auto"))
	if chStr == "" {
		chStr = "auto"
	}
	env := installer.DetectEnvironment(chStr)
	live := installer.InspectLiveWindow(&env, "", 0)
	cdpStatus := installer.EffectiveCdpStatus(env, live)
	if cdpStatus == "ready" && live.Reachable {
		_ = runDaemonOnce(targetDir, nil, true)
		printJSON(os.Stdout, ordered("ok", true, "action", "already_active", "cdpStatus", cdpStatus))
		return
	}

	procs := cdp.ProbeHostProcs(chStr)
	for _, p := range procs {
		if !p.HasCdpFlag && p.Pid > 0 && p.AppPath != "" {
			if !installer.HasCompletedHostLogin(p.Channel) {
				printJSON(os.Stdout, ordered("ok", true, "action", "deferred_until_login", "pid", p.Pid, "appPath", p.AppPath))
				return
			}
			logFile := daemon.SidecarLogFile(targetDir)
			if err := makeSpawnRelaunch(logFile)(p); err != nil {
				fatalf("[ERROR] Failed to relaunch Antigravity with debug port: %v", err)
			}
			printJSON(os.Stdout, ordered("ok", true, "action", "relaunched_with_cdp", "oldPid", p.Pid, "appPath", p.AppPath))
			return
		}
	}

	if len(procs) == 0 {
		exe := installer.FindInstalledAppExe(chStr)
		if exe != "" {
			if err := cdp.LaunchAppWithCdp(exe, nil, ""); err != nil {
				fatalf("[ERROR] Failed to start Antigravity: %v", err)
			}
			printJSON(os.Stdout, ordered("ok", true, "action", "launched_with_cdp", "appPath", exe))
			return
		}
	}
	printJSON(os.Stdout, ordered("ok", true, "action", "noop", "cdpStatus", cdpStatus))
}

func installSummary(cdpStatus string, live installer.Live, pluginEnabled, enabled, autoRelaunch bool, launcherPath string) string {
	switch {
	case !pluginEnabled:
		return "[agyprism] 文件已装好，但 AgyPrism 插件在 Antigravity 里处于停用状态：请在 Antigravity 的插件设置里启用它（或运行 agy plugin enable agyprism）。"
	case !enabled:
		return "[agyprism] 安装完成，插件总开关当前处于关闭状态，界面不会被修改。"
	case live.Reachable && live.StateBool("hasStyle"):
		return "[agyprism] 安装完成，已在 Antigravity 中生效。"
	case cdpStatus == "ready":
		return "[agyprism] 安装完成，Antigravity 窗口加载完后即生效。"
	case launcherPath != "":
		return "[agyprism] 安装完成。请退出 Antigravity 后改用带参数快捷方式打开（免重启）：" + launcherPath
	case autoRelaunch:
		return "[agyprism] 安装完成。请退出并重新打开一次 Antigravity，自动重启将为其启用调试端口并生效。"
	default:
		return "[agyprism] 安装完成。AgyPrism 需以 --remote-debugging-port=0 启动 Antigravity 才能生效，可在侧边栏打开 AgyPrism Studio → 设置创建带参数快捷方式或开启自动重启。"
	}
}

func runUpdate(args cliArgs) {
	targetDir := targetDirArg(args)
	u := updater.New(updater.Config{
		CurrentVersion: agyprism.Version,
		PluginDir:      pluginDir(),
		RootDir:        targetDir,
	})
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	if args.mustBoolFlag("--check") {
		res := u.Check(ctx)
		printJSON(os.Stdout, res)
		if res.Status == "error" {
			os.Exit(1)
		}
		return
	}
	if err := u.Apply(ctx); err != nil {
		printJSON(os.Stderr, u.Status())
		fatalf("[ERROR] %v", err)
	}
	st := u.Status()
	if st.Phase == "done" {
		_ = installer.RefreshMCPServer()
	}
	printJSON(os.Stdout, st)
}

func runRollback(args cliArgs) {
	targetDir := targetDirArg(args)
	plugin := pluginDir()
	prev := installer.PluginPrevBinary(plugin)
	if !shared.FileExists(prev) {
		fatalf("[ERROR] No backup found at %s", prev)
	}
	u := updater.New(updater.Config{
		CurrentVersion: agyprism.Version,
		PluginDir:      plugin,
		RootDir:        targetDir,
		PostSwap:       func(string, string) {},
	})
	res, err := u.Rollback()
	if err != nil {
		fatalf("[ERROR] %v", err)
	}
	_ = installer.RefreshMCPServer()
	runDaemonOnce(targetDir, nil, true)
	env := installer.DetectEnvironment("auto")
	live := installer.InspectLiveWindow(&env, "", 0)
	printJSON(os.Stdout, ordered(
		"ok", true,
		"version", res.Version,
		"prevVersion", res.PrevVersion,
		"restoredFrom", prev,
		"restoredTo", res.RestoredTo,
		"metadataSynced", res.MetadataSynced,
		"live", live,
	))
}

func waitForSidecarExit(timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if pid, _ := findActiveSidecarPid(); pid == 0 {
			return true
		}
		time.Sleep(250 * time.Millisecond)
	}
	return false
}

func scheduleWindowsDeferredTrash(paths []string) bool {
	if runtime.GOOS != "windows" || len(paths) == 0 {
		return false
	}
	quoted := make([]string, 0, len(paths))
	for _, p := range paths {
		abs, err := shared.ValidateTrashTarget(p)
		if err != nil {
			continue
		}
		quoted = append(quoted, "'"+strings.ReplaceAll(abs, "'", "''")+"'")
	}
	if len(quoted) == 0 {
		return false
	}
	script := strings.Join([]string{
		"Add-Type -AssemblyName Microsoft.VisualBasic",
		fmt.Sprintf("Wait-Process -Id %d -Timeout 5 -ErrorAction SilentlyContinue", os.Getpid()),
		"$paths = @(" + strings.Join(quoted, ",") + ")",
		"for ($i = 0; $i -lt 20; $i++) {",
		"  $left = @()",
		"  foreach ($p in $paths) {",
		"    if (Test-Path -LiteralPath $p) {",
		"      try {",
		"        if (Test-Path -LiteralPath $p -PathType Container) {",
		"          [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin')",
		"        } else {",
		"          [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')",
		"        }",
		"      } catch {}",
		"      if (Test-Path -LiteralPath $p) { $left += $p }",
		"    }",
		"  }",
		"  if ($left.Count -eq 0) { break }",
		"  Start-Sleep -Milliseconds 500",
		"  $paths = $left",
		"}",
	}, "\n")
	u16 := utf16.Encode([]rune(script))
	raw := make([]byte, len(u16)*2)
	for i, c := range u16 {
		raw[2*i] = byte(c)
		raw[2*i+1] = byte(c >> 8)
	}
	encoded := base64.StdEncoding.EncodeToString(raw)
	_, err := shared.SpawnDetachedHidden("powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded)
	return err == nil
}

func removePluginDir(dir string) string {
	if !shared.FileExists(dir) {
		return "absent"
	}
	if agy := installer.FindAgy(); agy != "" {
		shared.RunCmd(20*time.Second, agy, "plugin", "uninstall", installer.PluginName)
	}
	if err := shared.MoveToTrash(dir); err == nil || !shared.FileExists(dir) {
		return "removed"
	}
	return "locked"
}

func purgeRuntimeFiles() bool {
	dirs := []string{shared.RuntimeDir()}
	if legacy := installer.LegacyTargetDir(); legacy != "" {
		dirs = append(dirs, filepath.Join(legacy, "run"))
	}
	removed := false
	seen := map[string]bool{}
	for _, rtDir := range dirs {
		if rtDir == "" || seen[rtDir] {
			continue
		}
		seen[rtDir] = true
		if entries, err := os.ReadDir(rtDir); err == nil {
			for _, e := range entries {
				name := e.Name()
				if strings.HasPrefix(name, "agyprism-") && os.Remove(filepath.Join(rtDir, name)) == nil {
					removed = true
				}
			}
		}
		// Remove RuntimeDir only when empty so unrelated files are never deleted.
		if os.Remove(rtDir) == nil {
			removed = true
		}
	}
	return removed
}

func cleanEphemeralDataDir(dir string) []string {
	if strings.TrimSpace(dir) == "" || !shared.FileExists(dir) {
		return nil
	}
	var locked []string
	for _, sub := range []string{"logs", "run", "state.json"} {
		p := filepath.Join(dir, sub)
		if !shared.FileExists(p) {
			continue
		}
		if err := shared.MoveToTrash(p); err != nil && shared.FileExists(p) {
			locked = append(locked, p)
		}
	}
	// Remove dir only if empty (e.g. when user/ does not exist).
	_ = os.Remove(dir)
	return locked
}

func evaluateUninstallUIRestore(live installer.Live) (uiRestored bool, status string) {
	if !live.Reachable {
		return false, "not_running"
	}
	if live.State == nil {
		if live.Pages != nil && *live.Pages == 0 {
			return false, "not_running"
		}
		return false, "pending_restart"
	}
	if live.StateBool("hasStyle") {
		return false, "pending_restart"
	}
	return true, "restored"
}

func uninstallSummary(uiRestored bool, uiRestoreStatus string) string {
	switch {
	case uiRestored && uiRestoreStatus == "restored":
		return "[agyprism] 已卸载：Antigravity 界面已恢复原样，AgyPrism 不会再运行。"
	case uiRestoreStatus == "pending_restart":
		return "[agyprism] 已卸载，但当前打开的 Antigravity 窗口仍保留部分样式；请重新加载或重启 Antigravity 以恢复原样，AgyPrism 不会再运行。"
	default:
		return "[agyprism] 已卸载：AgyPrism 不会再运行（未检测到已连接的 Antigravity 窗口；若窗口当前仍开着且带有样式，重启 Antigravity 后即恢复原样）。"
	}
}

func runUninstall(args cliArgs) {
	targetDir := targetDirArg(args)
	plugin := pluginDir()
	purge := args.mustBoolFlag("--purge")
	prevState := readState(targetDir)
	legacyDir := installer.LegacyTargetDir()
	hadInstall := prevState.Version != "" || prevState.ArgvManaged != nil || shared.FileExists(plugin) || (legacyDir != "" && shared.FileExists(legacyDir))

	_ = installer.RemoveSidecar(plugin)
	_ = installer.RemoveMCPConfig(plugin)
	_ = installer.RefreshMCPServer()
	sidecarStopped := waitForSidecarExit(8 * time.Second)
	installer.StopRunningDaemonProcesses()
	removedLaunchers := installer.RemoveCdpLaunchers()
	argvStatus := []installer.ArgvResult{}
	if hadInstall {
		argvStatus = installer.RemoveCdpArgv(prevState.ArgvManaged)
	}

	// Restore live UI in memory (--disable) without mutating or requiring a valid user/config.json,
	// then verify actual live window state rather than trusting daemon --once exit code alone.
	_ = runDaemonOnce(targetDir, []string{"--disable"}, false)
	env := installer.DetectEnvironment("auto")
	live := installer.InspectLiveWindow(&env, "", 0)
	uiRestored, uiRestoreStatus := evaluateUninstallUIRestore(live)

	pluginRemoved := removePluginDir(plugin)
	deferredPaths := []string{}
	if pluginRemoved == "locked" {
		deferredPaths = append(deferredPaths, plugin)
	}

	runtimeCleaned := purgeRuntimeFiles()
	if hostSidecar := installer.SidecarHostDataDir(); hostSidecar != "" && shared.FileExists(hostSidecar) {
		if shared.MoveToTrash(hostSidecar) != nil && shared.FileExists(hostSidecar) {
			deferredPaths = append(deferredPaths, hostSidecar)
		}
	}

	dataKept := any(nil)
	purgeFailed := false
	var purgeFailedPaths []string
	if purge {
		if shared.FileExists(targetDir) {
			if err := shared.MoveToTrash(targetDir); err != nil && shared.FileExists(targetDir) {
				deferredPaths = append(deferredPaths, targetDir)
				purgeFailed = true
				purgeFailedPaths = append(purgeFailedPaths, targetDir)
			}
		}
		if legacyDir != "" && !installer.PathsEqual(legacyDir, targetDir) && shared.FileExists(legacyDir) {
			if err := shared.MoveToTrash(legacyDir); err != nil && shared.FileExists(legacyDir) {
				deferredPaths = append(deferredPaths, legacyDir)
				purgeFailed = true
				purgeFailedPaths = append(purgeFailedPaths, legacyDir)
			}
		}
	} else {
		deferredPaths = append(deferredPaths, cleanEphemeralDataDir(targetDir)...)
		if legacyDir != "" && !installer.PathsEqual(legacyDir, targetDir) {
			deferredPaths = append(deferredPaths, cleanEphemeralDataDir(legacyDir)...)
		}
		userDir := filepath.Join(targetDir, "user")
		if shared.FileExists(userDir) {
			dataKept = userDir
		}
	}

	if len(deferredPaths) > 0 {
		if scheduleWindowsDeferredTrash(deferredPaths) {
			if pluginRemoved == "locked" {
				pluginRemoved = "scheduled"
			}
			if purgeFailed {
				purgeFailed = false
			}
		} else if pluginRemoved == "locked" {
			pluginRemoved = "failed"
		}
	}
	ok := pluginRemoved != "failed" && !purgeFailed
	printJSON(os.Stdout, ordered(
		"ok", ok,
		"pluginDir", plugin,
		"pluginRemoved", pluginRemoved,
		"sidecarStopped", sidecarStopped,
		"uiRestored", uiRestored,
		"uiRestoreStatus", uiRestoreStatus,
		"launchersRemoved", removedLaunchers,
		"argvStatus", argvStatus,
		"runtimeCleaned", runtimeCleaned,
		"userConfigKept", dataKept,
	))
	if !ok {
		if pluginRemoved == "failed" {
			fmt.Fprintf(os.Stderr, "[agyprism] 插件文件夹没能删除，请关闭 Antigravity 后手动删除：%s\n", plugin)
		}
		if purgeFailed {
			fmt.Fprintf(os.Stderr, "[agyprism] 数据目录没能完全删除，请关闭占用程序后手动删除：%s\n", strings.Join(purgeFailedPaths, ", "))
		}
		os.Exit(1)
	}
	fmt.Fprintln(os.Stderr, uninstallSummary(uiRestored, uiRestoreStatus))
}
