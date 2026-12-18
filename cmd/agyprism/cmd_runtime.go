package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	agyprism "github.com/GaoGeng12138/AgyPrism"
	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
	"github.com/GaoGeng12138/AgyPrism/internal/cdp"
	"github.com/GaoGeng12138/AgyPrism/internal/daemon"
	"github.com/GaoGeng12138/AgyPrism/internal/installer"
	"github.com/GaoGeng12138/AgyPrism/internal/mcp"
	"github.com/GaoGeng12138/AgyPrism/internal/pane"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
	"github.com/GaoGeng12138/AgyPrism/internal/updater"
)

// relaunchDetachFlag makes relaunch-host re-spawn itself once and exit. Antigravity stops its language server
// with `taskkill /T /F`, which walks live ParentProcessID links (language_server -> sidecar -> helper) and
// would kill the helper while it waits for the window it just closed; the re-spawned worker's parent is gone
// by then, so the tree walk no longer reaches it.
const relaunchDetachFlag = "--detach"

func relaunchHostArgs(proc cdp.HostProc, logFile, guardFile string) []string {
	cmdArgs := []string{"relaunch-host", relaunchDetachFlag, "--pid", strconv.Itoa(proc.Pid), "--app-path", proc.AppPath}
	if len(proc.Args) > 0 {
		if raw, err := json.Marshal(proc.Args); err == nil {
			cmdArgs = append(cmdArgs, "--args-b64", base64.StdEncoding.EncodeToString(raw))
		}
	}
	if strings.TrimSpace(proc.WorkDir) != "" {
		cmdArgs = append(cmdArgs, "--work-dir", proc.WorkDir)
	}
	if logFile != "" {
		cmdArgs = append(cmdArgs, "--log-file", logFile)
	}
	if guardFile != "" {
		cmdArgs = append(cmdArgs, "--guard-file", guardFile)
	}
	return cmdArgs
}

func makeSpawnRelaunch(logFile string) func(cdp.HostProc) error {
	self := selfPath()
	return func(proc cdp.HostProc) error {
		_, err := shared.SpawnDetachedHidden(self, relaunchHostArgs(proc, logFile, cdp.DefaultRelaunchGuardFile())...)
		return err
	}
}

// withoutFlag drops a boolean flag so the detached worker does not detach again.
func withoutFlag(args cliArgs, flag string) []string {
	out := make([]string, 0, len(args))
	for _, a := range args {
		if a != flag {
			out = append(out, a)
		}
	}
	return out
}

func appendRelaunchLog(logFile, msg string) {
	if logFile == "" {
		return
	}
	_ = os.MkdirAll(filepath.Dir(logFile), 0o700)
	f, err := os.OpenFile(logFile, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = fmt.Fprintln(f, msg)
}

func runRelaunchHost(args cliArgs) {
	logFile := strings.TrimSpace(args.get("--log-file", ""))
	if args.has(relaunchDetachFlag) {
		workerArgs := append([]string{"relaunch-host"}, withoutFlag(args, relaunchDetachFlag)...)
		if _, err := shared.SpawnDetachedHidden(selfPath(), workerArgs...); err != nil {
			msg := fmt.Sprintf("[RelaunchHost] Failed to detach relaunch worker: %v", err)
			appendRelaunchLog(logFile, msg)
			if logFile == "" {
				fmt.Fprintln(os.Stderr, msg)
			}
			os.Exit(1)
		}
		return
	}
	pid, _ := strconv.Atoi(strings.TrimSpace(args.get("--pid", "")))
	appPath := strings.TrimSpace(args.get("--app-path", ""))
	workDir := strings.TrimSpace(args.get("--work-dir", ""))
	guardFile := strings.TrimSpace(args.get("--guard-file", ""))
	var origArgs []string
	if b64 := strings.TrimSpace(args.get("--args-b64", "")); b64 != "" {
		if raw, err := base64.StdEncoding.DecodeString(b64); err == nil {
			_ = json.Unmarshal(raw, &origArgs)
		}
	}
	if err := cdp.ExecuteRelaunchHostWithArgs(pid, appPath, origArgs, workDir); err != nil {
		msg := fmt.Sprintf("[RelaunchHost] %v", err)
		if errors.Is(err, cdp.ErrRelaunchAbortedBeforeExit) {
			// 旧进程未退出（未发生“关窗未重开”），解除 1 小时未确认退避；
			// oldPid 仍在 handledPids 且 recentRelaunchesMs 仍受冷却保护，不会重复重试同一卡住进程。
			if cErr := cdp.ConfirmRelaunchGuard(guardFile, pid, float64(time.Now().UnixMilli())); cErr != nil {
				msg += fmt.Sprintf(" (warning: failed to clear unconfirmed guard: %v)", cErr)
			}
		}
		appendRelaunchLog(logFile, msg)
		if logFile == "" {
			fmt.Fprintln(os.Stderr, msg)
		}
		os.Exit(1)
	}
	msg := fmt.Sprintf("[RelaunchHost] Relaunched %s (old PID %d) with --remote-debugging-port=0", appPath, pid)
	if err := cdp.ConfirmRelaunchGuard(guardFile, pid, float64(time.Now().UnixMilli())); err != nil {
		msg += fmt.Sprintf(" (warning: failed to confirm relaunch guard: %v)", err)
	}
	appendRelaunchLog(logFile, msg)
	if logFile == "" {
		fmt.Println(msg)
	}
}

func runDaemon(args cliArgs) {
	cli := daemonCli(args)
	opts := daemon.Options{
		RootDir: resolveRoot(args.get("--root", "")),
		Source:  resolveSource(args.get("--core-dir", "")),
		Cli:     cli,
	}
	if !cli.RunOnce {
		opts.SpawnRelaunch = makeSpawnRelaunch("")
	}
	daemon.Run(opts)
}

func runSidecar(args cliArgs) {
	rootDir := resolveRoot(args.get("--root", ""))
	daemon.Run(daemon.Options{
		RootDir:       rootDir,
		Source:        resolveSource(args.get("--core-dir", "")),
		Cli:           daemonCli(args),
		Sidecar:       true,
		SpawnRelaunch: makeSpawnRelaunch(daemon.SidecarLogFile(rootDir)),
	})
}

func runMCP(args cliArgs) {
	rootDir := resolveRoot(args.get("--root", ""))
	src := resolveSource(args.get("--core-dir", ""))
	plugin := pluginDir()
	studioPage := bundle.NewStudioPage(src)
	upd := updater.New(updater.Config{
		CurrentVersion: agyprism.Version,
		PluginDir:      plugin,
		RootDir:        rootDir,
		PostSwap: func(newBin, dataDir string) {
			cmd := exec.Command(newBin, "daemon", "--once", "--root", dataDir)
			shared.HideWindow(cmd)
			if err := cmd.Start(); err == nil {
				go func() { _ = cmd.Wait() }()
			}
			// Fallback MCP refresh if the user closes Studio before polling studio_update_status;
			// delayed past Studio's 300ms poll interval so open Studio tabs receive phase="done" first.
			time.AfterFunc(1500*time.Millisecond, func() {
				_ = installer.RefreshMCPServer()
			})
		},
	})
	api := &pane.API{
		RootDir: rootDir,
		Source:  src,
		Updater: upd,
		Doctor: func() pane.DoctorStatus {
			return fastMCPDoctorStatus(rootDir)
		},
	}
	if err := mcp.ServeStdio(os.Stdin, os.Stdout, mcp.NewServer(api, studioPage)); err != nil {
		fatalf("[ERROR] mcp server: %v", err)
	}
}

func hasAllowedCDPTarget(targets []shared.CdpTarget, allowed []string) bool {
	for _, t := range targets {
		if t.Type == "page" && t.WebSocketDebuggerURL != "" && !strings.HasPrefix(t.URL, "devtools://") &&
			shared.IsAllowedOrigin(t.URL, allowed) {
			return true
		}
	}
	return false
}

// Probe DevToolsActivePort directly without opening a WebSocket so open_studio stays ~2ms.
func fastMCPDoctorStatus(rootDir string) pane.DoctorStatus {
	rawCfg := map[string]any{}
	shared.ReadJSONFile(filepath.Join(rootDir, "user", "config.json"), &rawCfg)
	ch, _ := rawCfg["channel"].(string)
	ch = strings.TrimSpace(ch)
	if ch == "" {
		ch = "auto"
	}
	var allowed []string
	if arr, ok := rawCfg["allowedOrigins"].([]any); ok {
		for _, x := range arr {
			if s, ok := x.(string); ok && strings.TrimSpace(s) != "" {
				allowed = append(allowed, s)
			}
		}
	}
	endpoints := bundle.ResolveActiveChannelEndpoints(ch, rawCfg, bundle.CliOpts{})
	seen := map[int]bool{}
	var activePorts, fallbackPorts []int
	for _, ep := range endpoints {
		if p := shared.ReadPortFromFile(ep.PortFile); p > 0 && !seen[p] {
			seen[p] = true
			activePorts = append(activePorts, p)
		}
		if ep.ChannelInstalled && ep.FallbackPort > 0 && !seen[ep.FallbackPort] {
			seen[ep.FallbackPort] = true
			fallbackPorts = append(fallbackPorts, ep.FallbackPort)
		}
	}
	probeAny := func(ports []int, timeout time.Duration) bool {
		if len(ports) == 0 {
			return false
		}
		if len(ports) == 1 {
			return hasAllowedCDPTarget(shared.FetchTargetsFromPort(ports[0], timeout), allowed)
		}
		resCh := make(chan bool, len(ports))
		for _, p := range ports {
			go func(port int) {
				resCh <- hasAllowedCDPTarget(shared.FetchTargetsFromPort(port, timeout), allowed)
			}(p)
		}
		for range ports {
			if <-resCh {
				return true
			}
		}
		return false
	}
	if probeAny(activePorts, 350*time.Millisecond) || probeAny(fallbackPorts, 250*time.Millisecond) {
		return pane.DoctorStatus{OK: true, Summary: "运行正常 · CDP 已连接", CdpReachable: true}
	}
	return pane.DoctorStatus{OK: false, Summary: "未连接到 Antigravity 调试端口，请手动重启一次 Antigravity", CdpReachable: false}
}

func runStagePlugin(args cliArgs) {
	outDir := args.get("--out", "")
	targetOS := strings.TrimSpace(args.get("--os", ""))
	if outDir == "" {
		for i := 0; i < len(args); i++ {
			a := args[i]
			if a == "--out" || a == "--os" {
				i++
				continue
			}
			if strings.HasPrefix(a, "-") {
				continue
			}
			outDir = a
			break
		}
	}
	if outDir == "" {
		fatalf("usage: agyprism stage-plugin [--os darwin|linux|windows] [--out] <dir>")
	}
	if err := installer.StagePluginFiles(outDir, installer.PluginFiles{
		Version: agyprism.Version, TargetOS: targetOS, Skill: agyprism.PluginSkill, SkillRefs: agyprism.PluginSkillRefs, Logo: agyprism.PluginLogo,
	}); err != nil {
		fatalf("[ERROR] %v", err)
	}
}

func runBundle(args cliArgs) {
	ctrl := bundle.NewController(bundle.Options{
		RootDir: resolveRoot(args.get("--root", "")),
		Source:  resolveSource(args.get("--core-dir", "")),
		Cli:     daemonCli(args),
	})
	ctrl.RebuildIfNeeded()
	cfg, script, patchVersion := ctrl.State()
	if args.has("--json") {
		printJSON(os.Stdout, ordered("patchVersion", patchVersion, "enabled", cfg.Enabled, "preset", cfg.Preset,
			"channel", cfg.Channel, "modules", cfg.Modules, "endpoints", cfg.Endpoints, "script", script))
		return
	}
	fmt.Print(script)
}
