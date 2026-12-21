package daemon

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	agyprism "github.com/GaoGeng12138/AgyPrism"
	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
	"github.com/GaoGeng12138/AgyPrism/internal/cdp"
	"github.com/GaoGeng12138/AgyPrism/internal/installer"
	"github.com/GaoGeng12138/AgyPrism/internal/metrics"
	"github.com/GaoGeng12138/AgyPrism/internal/pane"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
	"github.com/GaoGeng12138/AgyPrism/internal/skills"
	"github.com/GaoGeng12138/AgyPrism/internal/updater"
)

const (
	SyncInterval        = 2500 * time.Millisecond
	IdleSyncInterval    = 12500 * time.Millisecond
	UpdateCheckInterval = 2 * time.Hour
)

func PidFile(channel string) string {
	if channel == "" {
		channel = "default"
	}
	return filepath.Join(shared.RuntimeDir(), "agyprism-daemon-"+channel+".pid")
}

func AcquirePidLock(channel string) (func(), error) {
	return acquirePidLock(PidFile(channel), 31, 100*time.Millisecond)
}

func acquirePidLock(pidFile string, maxAttempts int, retryWait time.Duration) (func(), error) {
	if maxAttempts <= 0 {
		maxAttempts = 1
	}
	terminated := map[int]bool{}
	var lastOwner int
	var lastErr error
	for i := 0; i < maxAttempts; i++ {
		lock, owner, ok, err := shared.TryAcquireInstanceLock(pidFile)
		if err == nil && ok {
			return func() { lock.Release() }, nil
		}
		lastErr = err
		if owner > 0 && owner != os.Getpid() {
			lastOwner = owner
			if !terminated[owner] {
				terminated[owner] = true
				if err := shared.TerminateDaemonPid(owner); err != nil {
					fmt.Fprintf(os.Stderr, "[Daemon] failed to stop lock holder PID %d: %v\n", owner, err)
					if errors.Is(err, shared.ErrProcessIdentityMismatch) {
						return nil, fmt.Errorf("failed to acquire daemon lock %s (held by non-agyprism PID %d): %w", pidFile, owner, err)
					}
				}
			}
		}
		if i+1 < maxAttempts && retryWait > 0 {
			time.Sleep(retryWait)
		}
	}
	if lastErr != nil {
		return nil, fmt.Errorf("failed to acquire daemon lock %s: %w", pidFile, lastErr)
	}
	if lastOwner > 0 {
		return nil, fmt.Errorf("failed to acquire daemon lock %s (still held by PID %d)", pidFile, lastOwner)
	}
	return nil, fmt.Errorf("failed to acquire daemon lock %s", pidFile)
}

func TrimLogFileIfOversized(path string, maxBytes, keepBytes int64) bool {
	if maxBytes <= 0 {
		maxBytes = 256 * 1024
	}
	if keepBytes <= 0 {
		keepBytes = 64 * 1024
	}
	fi, err := os.Stat(path)
	if err != nil || !fi.Mode().IsRegular() || fi.Size() <= maxBytes {
		return false
	}
	readLen := keepBytes
	if fi.Size() < readLen {
		readLen = fi.Size()
	}
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	buf := make([]byte, readLen)
	_, err = f.ReadAt(buf, fi.Size()-readLen)
	f.Close()
	if err != nil {
		return false
	}
	tail := buf
	if nl := bytes.IndexByte(buf, '\n'); nl != -1 && nl+1 < len(buf) {
		tail = buf[nl+1:]
	}
	header := fmt.Sprintf("[Daemon] Log trimmed at %s (kept %dB)\n", time.Now().UTC().Format("2006-01-02T15:04:05.000Z"), len(tail))
	return os.WriteFile(path, append([]byte(header), tail...), 0o600) == nil
}

// Antigravity never rotates captured sidecar stdout, so logs are redirected here for trimming.
func SidecarLogFile(rootDir string) string {
	return filepath.Join(rootDir, "logs", "sidecar.log")
}

func portFileStatSig(path string) string {
	fi, err := os.Stat(path)
	if err != nil {
		return ""
	}
	return strconv.FormatInt(fi.ModTime().UnixNano(), 10) + ":" + strconv.FormatInt(fi.Size(), 10)
}

// watchDirSpec describes a watched directory and whether subdirectories are included.
type watchDirSpec struct {
	path      string
	recursive bool
}

// startPortFileWatcher watches the parent directories of DevToolsActivePort files and fires
// onChange only when a DevToolsActivePort file itself is created, removed, or modified.
func startPortFileWatcher(endpoints []bundle.Endpoint, onChange func()) (func(), bool) {
	portFiles := make([]string, 0, len(endpoints))
	dirs := make([]watchDirSpec, 0, len(endpoints))
	extraFiles := make([]string, 0, len(endpoints))
	seenFile := map[string]bool{}
	seenDir := map[string]bool{}
	seenBase := map[string]bool{}
	for _, ep := range endpoints {
		pf := strings.TrimSpace(ep.PortFile)
		if pf == "" || seenFile[pf] {
			continue
		}
		seenFile[pf] = true
		portFiles = append(portFiles, pf)
		dir := filepath.Dir(pf)
		if dir != "" && !seenDir[dir] {
			seenDir[dir] = true
			dirs = append(dirs, watchDirSpec{path: dir})
		}
		if base := filepath.Base(pf); base != "" && base != "." && !seenBase[base] {
			seenBase[base] = true
			extraFiles = append(extraFiles, base)
		}
	}
	if len(dirs) == 0 {
		return nil, false
	}

	var mu sync.Mutex
	sigs := make(map[string]string, len(portFiles))
	for _, pf := range portFiles {
		sigs[pf] = portFileStatSig(pf)
	}

	stop, ok := startConfigWatcher(dirs, func() {
		changed := false
		mu.Lock()
		for _, pf := range portFiles {
			cur := portFileStatSig(pf)
			if cur != sigs[pf] {
				sigs[pf] = cur
				changed = true
			}
		}
		mu.Unlock()
		if changed {
			onChange()
		}
	}, extraFiles...)
	if !ok {
		return nil, false
	}
	return stop, true
}

// RunAutoUpdateLoop periodically checks for new releases; auto-apply only runs when autoUpdate is enabled in config.json.
func RunAutoUpdateLoop(ctx context.Context, rootDir string, upd *updater.Updater, initialDelay, interval time.Duration, onUpdate ...func(bool)) {
	if upd == nil {
		return
	}
	var notify func(bool)
	if len(onUpdate) > 0 {
		notify = onUpdate[0]
	}
	runCheck := func() {
		reqCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		res := upd.CheckAndAutoApply(reqCtx, readAutoUpdate(rootDir))
		if notify != nil {
			notify(res.UpdateAvailable && res.LatestVersion != "")
		}
	}
	if initialDelay > 0 {
		timer := time.NewTimer(initialDelay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
	runCheck()
	if interval <= 0 {
		return
	}
	checkTicker := time.NewTicker(interval)
	defer checkTicker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-checkTicker.C:
			runCheck()
		}
	}
}

func readAutoUpdate(rootDir string) bool {
	raw := map[string]any{}
	if !shared.ReadJSONFile(filepath.Join(rootDir, "user", "config.json"), &raw) {
		return false
	}
	v, ok := raw["autoUpdate"]
	return ok && bundle.Truthy(v)
}

func redirectSidecarOutput(path string) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return
	}
	os.Stdout = f
	os.Stderr = f
}

// shouldTeardownOnExit distinguishes plugin disable/uninstall from hot-upgrade takeover or whole-app shutdown.
func shouldTeardownOnExit(isSidecar bool, pluginDir string) bool {
	if !isSidecar || strings.TrimSpace(pluginDir) == "" {
		return false
	}
	sidecarPath := installer.SidecarFile(pluginDir)
	raw, err := os.ReadFile(sidecarPath)
	if err != nil {
		return os.IsNotExist(err)
	}
	var sc struct {
		Env map[string]string `json:"env"`
	}
	if json.Unmarshal(raw, &sc) == nil {
		curID := strings.TrimSpace(os.Getenv("AGYPRISM_INSTALL_ID"))
		diskID := strings.TrimSpace(sc.Env["AGYPRISM_INSTALL_ID"])
		if curID != "" && diskID != "" && curID != diskID {
			// Hot-upgrade or rollback rewrote sidecar.json; let the new sidecar take over without flashing.
			return false
		}
	}
	st := installer.ReadPluginStateFast(filepath.Dir(pluginDir), 400*time.Millisecond)
	return !st.Enabled
}

type Options struct {
	RootDir string
	Source  bundle.Source
	Cli     bundle.CliOpts
	// Sidecar mode waits on an existing OS lock rather than exiting to avoid Antigravity restart loops.
	Sidecar       bool
	SpawnRelaunch func(proc cdp.HostProc) error
}

func WaitForPidLock(channel string, stop <-chan os.Signal, parentDead <-chan struct{}) func() {
	release, ok := waitForPidLock(PidFile(channel), stop, parentDead, []time.Duration{
		100 * time.Millisecond,
		200 * time.Millisecond,
		500 * time.Millisecond,
		1 * time.Second,
		5 * time.Second,
	})
	if !ok {
		os.Exit(0)
	}
	return release
}

func waitForPidLock(pidFile string, stop <-chan os.Signal, parentDead <-chan struct{}, backoffs []time.Duration) (func(), bool) {
	if len(backoffs) == 0 {
		backoffs = []time.Duration{100 * time.Millisecond}
	}
	announcedOwner := -1
	announcedErr := ""
	terminatedOrphans := map[int]bool{}
	step := 0
	for {
		lock, owner, ok, err := shared.TryAcquireInstanceLock(pidFile)
		if err == nil && ok {
			return func() { lock.Release() }, true
		}
		quickRetry := false
		if err != nil {
			msg := err.Error()
			if msg != announcedErr {
				fmt.Fprintf(os.Stderr, "[Daemon] Transient error acquiring lock %s: %v; retrying.\n", pidFile, err)
				announcedErr = msg
			}
		} else if owner > 0 && owner != os.Getpid() && !terminatedOrphans[owner] && shared.IsOrphanProcess(owner) {
			// 旧版 sidecar 在宿主重启后可能残留为孤儿进程并持续霸占锁和旧 LS 端口；
			// 确认其父进程已死亡后主动接管，避免新 sidecar 永久阻塞且前端遥测中断。
			terminatedOrphans[owner] = true
			fmt.Fprintf(os.Stderr, "[Daemon] Lock holder PID %d is an orphaned AgyPrism process; taking over.\n", owner)
			if tErr := shared.TerminateDaemonPid(owner); tErr != nil {
				fmt.Fprintf(os.Stderr, "[Daemon] Failed to terminate orphaned lock holder PID %d: %v\n", owner, tErr)
			} else {
				quickRetry = true
				step = 0
			}
		} else if owner != announcedOwner {
			fmt.Printf("[Daemon] Another AgyPrism daemon (PID %d) is running; waiting for it to exit.\n", owner)
			announcedOwner = owner
		}
		wait := backoffs[step]
		if quickRetry {
			wait = 100 * time.Millisecond
		} else if step < len(backoffs)-1 {
			step++
		}
		timer := time.NewTimer(wait)
		select {
		case <-stop:
			timer.Stop()
			return nil, false
		case <-parentDead:
			timer.Stop()
			return nil, false
		case <-timer.C:
		}
	}
}

func Run(opts Options) {
	paneNote := ""

	syncNow := make(chan struct{}, 1)
	var mgrPtr atomic.Pointer[cdp.Manager]
	var paneAPI *pane.API
	var upd *updater.Updater
	pluginDir := ""
	if opts.Sidecar && !opts.Cli.RunOnce {
		pluginDir = installer.PluginDir(installer.DefaultPluginsDir())
		installer.CleanupPluginBin(filepath.Join(pluginDir, "bin"))
		if installer.PathsEqual(installer.DefaultTargetDir(), opts.RootDir) {
			_, _ = installer.MigrateLegacyDataDir(opts.RootDir)
		}
		upd = updater.New(updater.Config{
			CurrentVersion: agyprism.Version,
			PluginDir:      pluginDir,
			RootDir:        opts.RootDir,
			PostSwap: func(newBin, rootDir string) {
				_, _ = installer.WriteMCPConfig(pluginDir, newBin, rootDir)
				_ = installer.RefreshMCPServer()
				cmd := exec.Command(newBin, "daemon", "--once", "--root", rootDir)
				shared.HideWindow(cmd)
				if err := cmd.Start(); err == nil {
					go func() { _ = cmd.Wait() }()
				}
			},
		})
		paneAPI = &pane.API{
			RootDir: opts.RootDir,
			Source:  opts.Source,
			Metrics: func(cid string) (*metrics.Payload, bool) {
				m := mgrPtr.Load()
				if m == nil {
					return nil, false
				}
				return m.MetricsPayload(cid)
			},
			Ledger: func(days int) *metrics.LedgerSnapshot {
				m := mgrPtr.Load()
				if m == nil {
					return nil
				}
				return m.LedgerSnapshot(days)
			},
			WatchCid: func(cid string) {
				if m := mgrPtr.Load(); m != nil {
					m.WatchPaneCid(cid)
				}
			},
			SetPaneWatched: func(cids []string) {
				if m := mgrPtr.Load(); m != nil {
					m.SetPaneWatched(cids)
				}
			},
			Subscribe: func() (<-chan string, func()) {
				m := mgrPtr.Load()
				if m == nil {
					return nil, func() {}
				}
				return m.SubscribeMetrics()
			},
		}
	}
	// Install the snapshot provider before opening the HTTP listener. A cold
	// request may arrive before the daemon acquires its PID lock.
	ctrl := bundle.NewController(bundle.Options{RootDir: opts.RootDir, Source: opts.Source, Cli: opts.Cli, SidePane: paneAPI != nil})
	if paneAPI != nil {
		paneAPI.PublishedTheme = ctrl.PublishedTheme
		if addr, stop, err := pane.ListenFromEnvWithAPI(bundle.NewPanePage(opts.Source), paneAPI); err == nil {
			defer stop()
			paneNote = "Side-pane panel on " + addr
		} else {
			paneNote = "Side-pane panel unavailable: " + err.Error()
			ctrl = bundle.NewController(bundle.Options{RootDir: opts.RootDir, Source: opts.Source, Cli: opts.Cli})
		}
	}
	ls := metrics.NewLSClientFromEnv()
	mgr := cdp.NewManager(ctrl, ls, opts.Cli.RunOnce, opts.Cli.SafeMode)
	if !opts.Cli.RunOnce {
		patchAPI := paneAPI
		if patchAPI == nil {
			patchAPI = &pane.API{
				RootDir: opts.RootDir,
				Source:  opts.Source,
				OnConfigChanged: func() {
					if m := mgrPtr.Load(); m != nil {
						m.Sync()
					}
				},
			}
		}
		mgr.OnPatchConfig = func(rawJSON string) error {
			var patch pane.SettingsPatch
			if err := json.Unmarshal([]byte(rawJSON), &patch); err != nil {
				return err
			}
			_, err := patchAPI.SaveSettings(patch)
			return err
		}
	}
	var skillMgr *skills.Manager
	if !opts.Cli.RunOnce {
		backupDir := filepath.Join(opts.RootDir, "backups", "skills")
		skillMgr = skills.NewManager(skills.DefaultScanConfig(), backupDir, func(_ *skills.Snapshot) {
			mgr.BroadcastSkillHealth()
		})
		mgr.SetSkillManager(skillMgr)
	}
	if !opts.Cli.RunOnce && opts.SpawnRelaunch != nil {
		rc := cdp.NewRelaunchController()
		rc.Spawn = opts.SpawnRelaunch
		rc.CanRelaunch = func(_ cdp.HostProc) (bool, string) {
			if ls == nil {
				return false, "ls-unavailable"
			}
			authCtx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
			defer cancel()
			if !ls.IsAuthenticated(authCtx) {
				return false, "unauthenticated-or-oauth-in-progress"
			}
			return true, ""
		}
		mgr.Relauncher = rc
	}
	mgrPtr.Store(mgr)
	if opts.Sidecar && !opts.Cli.RunOnce {
		logPath := SidecarLogFile(opts.RootDir)
		redirectSidecarOutput(logPath)
		mgr.LogTrim = func() { TrimLogFileIfOversized(logPath, 0, 0) }
	}

	var release func()
	if !opts.Cli.RunOnce {
		sigs := make(chan os.Signal, 1)
		signal.Notify(sigs, os.Interrupt, syscall.SIGTERM)
		var parentDead chan struct{}
		parentPid := 0
		if opts.Sidecar && ls != nil {
			// Sidecar 依赖父进程 language_server 注入的 LS 地址与 CSRF 令牌；
			// 父进程退出时必须同步退出，防止沦为孤儿进程霸占锁并导致新窗口遥测失联。
			parentPid = os.Getppid()
			parentDead = make(chan struct{}, 1)
			stopParentWatch := shared.WatchParentExit(parentPid, parentDead)
			defer stopParentWatch()
		}
		if opts.Sidecar {
			release = WaitForPidLock(opts.Cli.Channel, sigs, parentDead)
		} else {
			var lockErr error
			release, lockErr = AcquirePidLock(opts.Cli.Channel)
			if lockErr != nil {
				fmt.Fprintf(os.Stderr, "[Daemon] %v\n", lockErr)
				mgr.CloseAll()
				os.Exit(1)
			}
		}
		go func() {
			select {
			case <-sigs:
				if shouldTeardownOnExit(opts.Sidecar, pluginDir) {
					mgr.TeardownAll(1500 * time.Millisecond)
				} else {
					mgr.CloseAll()
				}
			case <-parentDead:
				fmt.Fprintf(os.Stderr, "[Daemon] Parent process (PID %d) exited; shutting down sidecar.\n", parentPid)
				mgr.CloseAll()
			}
			release()
			os.Exit(0)
		}()
	}
	if mgr.LogTrim != nil {
		mgr.LogTrim()
	}
	ctrl.RebuildIfNeeded()
	cfg := ctrl.Config()
	patchVersion := ctrl.PatchVersion()
	mode := "daemon"
	if opts.Sidecar {
		mode = "sidecar"
	}
	fmt.Printf("[agyprism] Started (%s) | mode=%s | theme=%s | preset=%s | channel=%s | metrics=%t | safeMode=%t\n",
		patchVersion, mode, cfg.Theme, cfg.Preset, cfg.Channel, ls != nil, opts.Cli.SafeMode)
	if paneNote != "" {
		fmt.Printf("[agyprism] %s\n", paneNote)
	}

	// Ensure user/ exists and start watching user/root directories BEFORE the initial CDP Sync so
	// fresh installs watch user/ immediately and startup edits are queued into syncNow rather than missed.
	stopWatch := func() {}
	watching := false
	if !opts.Cli.RunOnce {
		if userDir := ctrl.UserDir(); userDir != "" {
			_ = os.MkdirAll(userDir, 0o700)
		}
		// Keep rootDir non-recursive so logs/sidecar.log writes never cause wake loops.
		watchDirs := []watchDirSpec{
			{path: ctrl.UserDir(), recursive: true},
			{path: opts.RootDir, recursive: false},
		}
		if coreDir := strings.TrimSpace(opts.Source.Dir); coreDir != "" {
			watchDirs = append(watchDirs, watchDirSpec{path: coreDir, recursive: true})
		}
		stopWatch, watching = startConfigWatcher(watchDirs, func() {
			select {
			case syncNow <- struct{}{}:
			default:
			}
		})
		defer stopWatch()
	}

	mgr.Sync()
	if opts.Cli.RunOnce {
		mgr.CloseAll()
		return
	}
	if opts.Sidecar && installer.PathsEqual(installer.DefaultTargetDir(), opts.RootDir) {
		if legacy := installer.LegacyTargetDir(); legacy != "" && shared.FileExists(legacy) {
			_, _ = installer.MigrateLegacyDataDir(opts.RootDir)
			if shared.FileExists(legacy) {
				rootDir := opts.RootDir
				time.AfterFunc(3*time.Second, func() {
					_, _ = installer.MigrateLegacyDataDir(rootDir)
				})
			}
		}
	}
	if upd != nil {
		mgr.SetUpdateAvailable(upd.UpdateAvailable())
		go RunAutoUpdateLoop(context.Background(), opts.RootDir, upd, 5*time.Second, UpdateCheckInterval, mgr.SetUpdateAvailable)
	}
	if skillMgr != nil {
		// 延迟 1.5s 执行首次 Skill 扫描，避开宿主启动与首帧注入高峰；之后仅由文件事件驱动重扫。
		var skillDebounceMu sync.Mutex
		var skillDebounce *time.Timer
		scheduleSkillRescan := func() {
			curCfg := ctrl.Config()
			if !curCfg.ModuleOn("skillHealth") {
				return
			}
			skillDebounceMu.Lock()
			if skillDebounce != nil {
				skillDebounce.Stop()
			}
			skillDebounce = time.AfterFunc(500*time.Millisecond, func() {
				skillMgr.Rescan(false)
			})
			skillDebounceMu.Unlock()
		}
		var stopSkillWatch func()
		time.AfterFunc(1500*time.Millisecond, func() {
			curCfg := ctrl.Config()
			if !curCfg.ModuleOn("skillHealth") {
				return
			}
			skillMgr.Rescan(true)
			dirs := skillMgr.WatchDirs()
			if len(dirs) > 0 {
				specs := make([]watchDirSpec, 0, len(dirs))
				for _, d := range dirs {
					specs = append(specs, watchDirSpec{path: d, recursive: true})
				}
				if stop, ok := startConfigWatcher(specs, scheduleSkillRescan); ok {
					skillDebounceMu.Lock()
					stopSkillWatch = stop
					skillDebounceMu.Unlock()
				}
			}
		})
		defer func() {
			skillDebounceMu.Lock()
			if skillDebounce != nil {
				skillDebounce.Stop()
			}
			stopFn := stopSkillWatch
			stopSkillWatch = nil
			skillDebounceMu.Unlock()
			if stopFn != nil {
				stopFn()
			}
		}()
	}

	// Watch DevToolsActivePort parent directories only while detached so Antigravity launches attach immediately without noise during normal use.
	var stopPortWatch func()
	portWatchKey := ""
	endpointsWatchKey := func(eps []bundle.Endpoint) string {
		if len(eps) == 0 {
			return ""
		}
		var b strings.Builder
		for i, ep := range eps {
			if i > 0 {
				b.WriteByte('|')
			}
			b.WriteString(strings.TrimSpace(ep.PortFile))
		}
		return b.String()
	}
	syncPortWatch := func() {
		if mgr.AttachedCount() > 0 {
			if stopPortWatch != nil {
				stopPortWatch()
				stopPortWatch = nil
				portWatchKey = ""
			}
			return
		}
		eps := ctrl.Config().Endpoints
		key := endpointsWatchKey(eps)
		if stopPortWatch != nil && key == portWatchKey {
			return
		}
		if stopPortWatch != nil {
			stopPortWatch()
			stopPortWatch = nil
			portWatchKey = ""
		}
		if key != "" {
			if stop, ok := startPortFileWatcher(eps, func() {
				select {
				case syncNow <- struct{}{}:
				default:
				}
			}); ok {
				stopPortWatch = stop
				portWatchKey = key
			}
		}
	}
	syncPortWatch()
	defer func() {
		if stopPortWatch != nil {
			stopPortWatch()
		}
	}()

	curInterval := SyncInterval
	if watching && mgr.AttachedCount() > 0 {
		curInterval = IdleSyncInterval
	}
	ticker := time.NewTicker(curInterval)
	defer ticker.Stop()
	adjustInterval := func() {
		syncPortWatch()
		if !watching {
			return
		}
		want := SyncInterval
		if mgr.AttachedCount() > 0 {
			want = IdleSyncInterval
		}
		if want != curInterval {
			curInterval = want
			ticker.Reset(want)
		}
	}
	for {
		select {
		case <-ticker.C:
			mgr.Sync()
			if upd != nil {
				mgr.SetUpdateAvailable(upd.UpdateAvailable())
			}
			adjustInterval()
		case <-syncNow:
			mgr.Sync()
			if upd != nil {
				mgr.SetUpdateAvailable(upd.UpdateAvailable())
			}
			adjustInterval()
		}
	}
}
