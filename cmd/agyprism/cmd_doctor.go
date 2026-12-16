package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"

	agyprism "github.com/GaoGeng12138/AgyPrism"
	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
	"github.com/GaoGeng12138/AgyPrism/internal/daemon"
	"github.com/GaoGeng12138/AgyPrism/internal/installer"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

func runDaemonOnce(targetDir string, extra []string, inherit bool) bool {
	bin := daemonBinary()
	cmdArgs := append([]string{"daemon", "--once", "--root", targetDir}, extra...)
	cmd := exec.Command(bin, cmdArgs...)
	if inherit {
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
	} else {
		shared.HideWindow(cmd)
	}
	return cmd.Run() == nil
}

func expectedPatchVersions(targetDir, channel string) (withPane, withoutPane string) {
	c1 := bundle.NewController(bundle.Options{
		RootDir:  targetDir,
		Source:   bundle.EmbeddedSource(),
		Cli:      bundle.CliOpts{Channel: channel},
		SidePane: true,
	})
	c1.RebuildIfNeeded()
	c2 := bundle.NewController(bundle.Options{
		RootDir:  targetDir,
		Source:   bundle.EmbeddedSource(),
		Cli:      bundle.CliOpts{Channel: channel},
		SidePane: false,
	})
	c2.RebuildIfNeeded()
	return c1.PatchVersion(), c2.PatchVersion()
}

func findActiveSidecarPid() (int, string) {
	primary := daemon.PidFile("")
	if pid, active := shared.ReadActiveLockPid(primary); active && pid > 0 {
		return pid, primary
	}
	if legacy := installer.LegacyTargetDir(); legacy != "" {
		legacyPid := filepath.Join(legacy, "run", filepath.Base(primary))
		if !installer.PathsEqual(legacyPid, primary) {
			if pid, active := shared.ReadActiveLockPid(legacyPid); active && pid > 0 {
				return pid, legacyPid
			}
		}
	}
	return 0, primary
}

func waitForSidecarTakeover(env installer.Env, prevPid int, prevVersion, wantPaneVer, wantNoPaneVer string, expectStyle bool, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	pidFile := daemon.PidFile("")
	newPidSeen := false
	for time.Now().Before(deadline) {
		pid, active := shared.ReadActiveLockPid(pidFile)
		if active && pid > 0 && pid != prevPid {
			newPidSeen = true
			live := installer.InspectLiveWindow(&env, "", 0)
			if live.Reachable {
				curVer, _ := live.StateValue("version").(string)
				versionReady := curVer != "" && (curVer == wantPaneVer || curVer == wantNoPaneVer || curVer != prevVersion)
				if versionReady && (!expectStyle || live.StateBool("hasStyle")) {
					return true
				}
			}
		}
		time.Sleep(150 * time.Millisecond)
	}
	return newPidSeen
}

func pluginDir() string { return installer.PluginDir(installer.DefaultPluginsDir()) }

func daemonBinary() string {
	if bin := installer.PluginBinary(pluginDir()); shared.FileExists(bin) {
		return bin
	}
	return selfPath()
}

func resolveLauncherMode(enabled, autoRelaunch, hasLauncher bool) string {
	if !enabled {
		return "off"
	}
	if hasLauncher && autoRelaunch {
		return "launcher+auto-relaunch"
	}
	if hasLauncher {
		switch runtime.GOOS {
		case "darwin":
			return "launcher-app"
		case "windows":
			return "launcher-lnk"
		default:
			return "launcher-desktop"
		}
	}
	if autoRelaunch {
		return "auto-relaunch"
	}
	return "manual"
}

func readConfigLaunchPrefs(targetDir string) (enabled, autoRelaunch bool) {
	raw := map[string]any{}
	shared.ReadJSONFile(filepath.Join(targetDir, "user", "config.json"), &raw)
	enabled = true
	if v, ok := raw["enabled"]; ok {
		enabled = bundle.Truthy(v)
	}
	rawAuto, hasAuto := raw["autoRelaunch"]
	lm, _ := raw["launchMode"].(string)
	mods, _ := raw["modules"].(map[string]any)
	return enabled, bundle.ResolveAutoRelaunch(rawAuto, hasAuto, lm, mods)
}

func applyInstallAutoRelaunch(cfg *shared.OrderedMap) bool {
	if v, ok := cfg.Get("autoRelaunch"); ok {
		if b, isBool := v.(bool); isBool {
			return b
		}
	}
	lm := ""
	if v, ok := cfg.Get("launchMode"); ok {
		lm, _ = v.(string)
	}
	var rawMods map[string]any
	if modsV, ok := cfg.Get("modules"); ok {
		if mods := asOrdered(modsV); mods != nil {
			rawMods = map[string]any{}
			for _, k := range mods.Keys() {
				if mv, ok := mods.Get(k); ok {
					rawMods[k] = mv
				}
			}
		}
	}
	resolved := bundle.ResolveAutoRelaunch(nil, false, lm, rawMods)
	cfg.Set("autoRelaunch", resolved)
	cfg.Delete("launchMode")
	return resolved
}

func readState(targetDir string) bundle.InstallState {
	var st bundle.InstallState
	shared.ReadJSONFile(filepath.Join(targetDir, "state.json"), &st)
	return st
}

type doctorHealth struct {
	BinaryInstalled   bool
	SidecarConfigured bool
	PluginEnabled     bool
}

func evaluateDoctorOK(h doctorHealth) bool {
	return h.BinaryInstalled && h.SidecarConfigured && h.PluginEnabled
}

func runDoctor(args cliArgs) {
	channel := args.get("--channel", "auto")
	targetDir := targetDirArg(args)
	env := installer.DetectEnvironment(channel)
	live := installer.InspectLiveWindow(&env, "", 0)
	plugin := pluginDir()
	bin := installer.PluginBinary(plugin)
	sidecarFile := installer.SidecarFile(plugin)
	mcpFile := installer.MCPConfigFile(plugin)
	binaryInstalled := shared.FileExists(bin)
	sidecarConfigured := shared.FileExists(sidecarFile)
	mcpConfigured := shared.FileExists(mcpFile)
	pluginState := installer.ReadPluginState(installer.DefaultPluginsDir())
	var sidecarPid any
	if pid, active := shared.ReadActiveLockPid(daemon.PidFile("")); active && pid > 0 {
		sidecarPid = pid
	}
	state := readState(targetDir)
	var installedVersion any
	if state.Version != "" {
		installedVersion = state.Version
	}
	var features any
	if state.Features != nil {
		features = state.Features
	}
	ok := evaluateDoctorOK(doctorHealth{
		BinaryInstalled:   binaryInstalled,
		SidecarConfigured: sidecarConfigured,
		PluginEnabled:     pluginState.Enabled,
	})
	cfgEnabled, cfgAutoRelaunch := readConfigLaunchPrefs(targetDir)
	launcherPath := installer.FindCdpLauncher(env.Channel)
	userThemesDir := filepath.Join(targetDir, "user", "themes")
	themeManifests, themeErrs := bundle.EmbeddedSource().WithUserThemes(userThemesDir, false).ThemeManifestsWithErrors()
	builtinCount := 0
	userThemeIDs := []string{}
	for _, m := range themeManifests {
		if m.Source == "user" {
			userThemeIDs = append(userThemeIDs, m.ID)
		} else {
			builtinCount++
		}
	}
	if themeErrs == nil {
		themeErrs = []bundle.ThemeLoadError{}
	}
	report := ordered(
		"ok", ok,
		"runtime", ordered(
			"version", agyprism.Version,
			"go", runtime.Version(),
			"executable", selfPath(),
			"platform", shared.Platform(),
			"arch", runtime.GOARCH,
		),
		"antigravity", ordered(
			"channel", env.Channel,
			"appExists", env.AppExists,
			"appVersion", env.AppVersion,
			"cdpStatus", installer.EffectiveCdpStatus(env, live),
			"autoRelaunch", cfgAutoRelaunch,
			"launcherPath", launcherPath,
			"launcherMode", resolveLauncherMode(cfgEnabled, cfgAutoRelaunch, launcherPath != ""),
			"portFile", env.PortFile,
			"portFileExists", env.PortFileExists,
			"channels", env.Channels,
		),
		"install", ordered(
			"targetDir", targetDir,
			"pluginDir", plugin,
			"binary", bin,
			"binaryInstalled", binaryInstalled,
			"sidecarFile", sidecarFile,
			"sidecarConfigured", sidecarConfigured,
			"mcpFile", mcpFile,
			"mcpConfigured", mcpConfigured,
			"sidecarPid", sidecarPid,
			"plugin", pluginState,
			"log", daemon.SidecarLogFile(targetDir),
			"installedVersion", installedVersion,
			"features", features,
			"rollbackAvailable", shared.FileExists(installer.PluginPrevBinary(plugin)),
		),
		"themes", ordered(
			"userThemesDir", userThemesDir,
			"builtinCount", builtinCount,
			"userCount", len(userThemeIDs),
			"userThemes", userThemeIDs,
			"errors", themeErrs,
		),
		"liveWindow", live,
	)
	printJSON(os.Stdout, report)
}

func runVerify(args cliArgs) {
	safeMode := args.mustBoolFlag("--safe-mode")
	channel := args.get("--channel", "auto")
	targetDir := targetDirArg(args)
	var extra []string
	if safeMode {
		extra = append(extra, "--safe-mode")
	}
	if channel != "" && channel != "auto" {
		extra = append(extra, "--channel", channel)
	}
	runDaemonOnce(targetDir, extra, true)
	env := installer.DetectEnvironment(channel)
	live := installer.InspectLiveWindow(&env, "", 0)
	cdpStatus := installer.EffectiveCdpStatus(env, live)
	ok := live.Reachable && (live.StateBool("hasStyle") || (live.Pages != nil && *live.Pages == 0))
	printJSON(os.Stdout, ordered(
		"ok", ok,
		"version", live.StateValue("version"),
		"themeStyle", live.StateBool("hasStyle"),
		"cdpStatus", cdpStatus,
		"safeMode", safeMode,
		"channel", channel,
		"live", live,
	))
	if !ok {
		os.Exit(1)
	}
}
