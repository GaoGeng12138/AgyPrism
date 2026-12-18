package cdp

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

const (
	ColdStartMaxWindowSec  = 30.0
	PostUpdateMaxWindowSec = 45.0
	ActiveWalWindow        = 15 * time.Second
	ActiveWalMinBytes      = 4096
	RelaunchMinGapMs       = 15_000.0
	RelaunchWindowMs       = 120_000.0
	MaxRelaunchesPerWindow = 2
	// A relaunch the helper never confirmed means the window was closed but not reopened; do not repeat it.
	UnconfirmedRelaunchBackoffMs = float64(time.Hour / time.Millisecond)
	GracefulExitTimeout          = 8 * time.Second
	GracefulPollInterval         = 100 * time.Millisecond
	PostExitSettleDelay          = 250 * time.Millisecond
	defaultProbeCooldown         = 10 * time.Second
	relaunchGuardFileName        = "agyprism-relaunch-guard.json"
)

// ErrRelaunchAbortedBeforeExit 表示自动重启在旧宿主退出前已主动中止（原窗口未被关闭），
// 此时不应触发“窗口已关但未重开”的 1 小时未确认退避锁死。
var ErrRelaunchAbortedBeforeExit = errors.New("relaunch aborted before host exit")

type HostProc struct {
	Pid            int
	Channel        string
	AppPath        string
	Args           []string
	WorkDir        string
	ElapsedSec     float64
	Cmd            string
	HasCdpFlag     bool
	HasUpdatedFlag bool
}

type RelaunchGuard struct {
	LastRelaunchAtMs   float64   `json:"lastRelaunchAtMs"`
	LastChannel        string    `json:"lastChannel,omitempty"`
	LastOldPid         int       `json:"lastOldPid,omitempty"`
	Reason             string    `json:"reason,omitempty"`
	HandledPids        []int     `json:"handledPids,omitempty"`
	RecentRelaunchesMs []float64 `json:"recentRelaunchesMs,omitempty"`
	// LastConfirmedAtMs is written by the relaunch helper once the new host is started; a value older than
	// LastRelaunchAtMs means the last relaunch closed Antigravity without reopening it.
	LastConfirmedAtMs float64 `json:"lastConfirmedAtMs,omitempty"`
}

type RelaunchDecision struct {
	Action string
	Reason string
}

var (
	psLineRe    = regexp.MustCompile(`^(\d+)\s+(\S+)\s+(.+)$`)
	darwinAppRe = regexp.MustCompile(`^(/.*?/Antigravity(?:\s-\sInsiders)?\.app)/Contents/MacOS/(Antigravity(?:\s-\sInsiders)?)(?:\s|$)`)
	// Applied only to the executable prefix of a macOS ps line: ps cannot split the executable from its
	// arguments, so darwinAppRe's lazy prefix may swallow another program (e.g. agyprism relaunch-host).
	nonHostExeRe = regexp.MustCompile(`(?i)(?:Helper(?:\s|\.|/)|--type=|--ms-enable-electron-run-as-node|bootstrap-fork|--utility-sub-type=|--node-ipc|--inspect(?:-brk)?=|language_server|agyprism|crashpad)`)
	// Switches, entry scripts, and protocol deep-links (e.g. antigravity://oauth-success) used by internal
	// child/helper/OAuth-callback processes; matching whole arguments avoids filtering out workspaces named AgyPrism.
	nonHostSwitchRe = regexp.MustCompile(`(?i)^--(?:type=|ms-enable-electron-run-as-node|utility-sub-type=|node-ipc|inspect(?:-brk)?=|import(?:=|$)|eval(?:=|$)|run-relaunch-task|run-guard)`)
	nonHostScriptRe = regexp.MustCompile(`(?i)(?:(?:^|[\\/])bootstrap-fork(?:\.js)?$|\.(?:mjs|cjs)$|(?:^|[\\/])(?:register_loader|sidecar_sdk|watch|cdp)\.js$)`)
	nonHostProtoRe  = regexp.MustCompile(`(?i)^antigravity(?:-insiders)?://`)
	cdpFlagRe       = regexp.MustCompile(`--remote-debugging-port(?:=|\s|$)`)
	updatedFlagRe   = regexp.MustCompile(`--updated(?:\s|$)`)
)

func DefaultRelaunchGuardFile() string {
	return filepath.Join(shared.RuntimeDir(), relaunchGuardFileName)
}

// ProbeHostProcs discovers running Antigravity host processes and whether they carry --remote-debugging-port.
func ProbeHostProcs(channel string) []HostProc {
	return probeHostProcs(channel)
}

func ParseDarwinEtimeSeconds(raw string) float64 {
	s := strings.TrimSpace(raw)
	if s == "" {
		return math.NaN()
	}
	days := 0
	if idx := strings.IndexByte(s, '-'); idx != -1 {
		d, err := strconv.Atoi(s[:idx])
		if err != nil || d < 0 {
			return math.NaN()
		}
		days = d
		s = s[idx+1:]
	}
	parts := strings.Split(s, ":")
	if len(parts) != 2 && len(parts) != 3 {
		return math.NaN()
	}
	nums := make([]int, len(parts))
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return math.NaN()
		}
		nums[i] = n
	}
	if len(nums) == 2 {
		return float64(days*86400 + nums[0]*60 + nums[1])
	}
	return float64(days*86400 + nums[0]*3600 + nums[1]*60 + nums[2])
}

func ParseDarwinHostProcs(stdout string, allowStable, allowInsiders bool) []HostProc {
	var found []HostProc
	for _, line := range strings.Split(stdout, "\n") {
		m := psLineRe.FindStringSubmatch(strings.TrimSpace(line))
		if m == nil {
			continue
		}
		pid, err := strconv.Atoi(m[1])
		if err != nil || pid <= 0 {
			continue
		}
		cmd := m[3]
		am := darwinAppRe.FindStringSubmatch(cmd)
		if am == nil || nonHostExeRe.MatchString(am[0]) || hasInternalChildArgs(strings.Fields(cmd[len(am[0]):])) {
			continue
		}
		ch := "stable"
		if strings.Contains(strings.ToLower(am[2]), "insiders") {
			ch = "insiders"
		}
		if (ch == "stable" && !allowStable) || (ch == "insiders" && !allowInsiders) {
			continue
		}
		found = append(found, HostProc{
			Pid:            pid,
			Channel:        ch,
			AppPath:        am[1],
			ElapsedSec:     ParseDarwinEtimeSeconds(m[2]),
			Cmd:            cmd,
			HasCdpFlag:     cdpFlagRe.MatchString(cmd),
			HasUpdatedFlag: updatedFlagRe.MatchString(cmd),
		})
	}
	return found
}

func hasInternalChildArgs(args []string) bool {
	for _, a := range args {
		trimmed := strings.TrimSpace(a)
		if trimmed == "" {
			continue
		}
		if trimmed == "-e" || nonHostProtoRe.MatchString(trimmed) {
			return true
		}
		if strings.HasPrefix(trimmed, "-") {
			if nonHostSwitchRe.MatchString(trimmed) {
				return true
			}
			continue
		}
		if nonHostScriptRe.MatchString(trimmed) {
			return true
		}
	}
	return false
}

// RelaunchArgs returns launch arguments with --remote-debugging-port=0 prepended
// while preserving original user arguments and stripping any existing debug-port flags.
func RelaunchArgs(origArgs []string) []string {
	out := make([]string, 0, len(origArgs)+1)
	out = append(out, "--remote-debugging-port=0")
	for i := 0; i < len(origArgs); i++ {
		a := origArgs[i]
		if a == "" || strings.HasPrefix(a, "-psn_") {
			continue
		}
		if a == "--remote-debugging-port" {
			i++
			continue
		}
		if strings.HasPrefix(a, "--remote-debugging-port=") {
			continue
		}
		out = append(out, a)
	}
	return out
}

// SanitizeRelaunchEnv strips sidecar-private Antigravity/AgyPrism/Electron variables so a directly
// spawned Antigravity host (Windows/Linux) does not inherit stale sidecar tokens, dead LS ports,
// or PLUGIN_DATA into the new session and its integrated terminals.
func SanitizeRelaunchEnv(env []string) []string {
	out := make([]string, 0, len(env))
	for _, entry := range env {
		idx := strings.IndexByte(entry, '=')
		if idx <= 0 {
			out = append(out, entry)
			continue
		}
		key := strings.ToUpper(entry[:idx])
		if key == "ANTIGRAVITY_LS_ADDRESS" ||
			key == "ANTIGRAVITY_CSRF_TOKEN" ||
			key == "PLUGIN_DATA" ||
			key == "ELECTRON_RUN_AS_NODE" ||
			strings.HasPrefix(key, "ANTIGRAVITY_SIDECAR_") ||
			strings.HasPrefix(key, "AGYPRISM_") {
			continue
		}
		out = append(out, entry)
	}
	return out
}

// SplitWindowsCommandLine splits a Windows command line following Win32 CommandLineToArgvW quoting rules.
func SplitWindowsCommandLine(cmd string) []string {
	var args []string
	n := len(cmd)
	i := 0
	for i < n {
		for i < n && (cmd[i] == ' ' || cmd[i] == '\t') {
			i++
		}
		if i >= n {
			break
		}
		var sb strings.Builder
		inQuotes := false
		for i < n {
			ch := cmd[i]
			if !inQuotes && (ch == ' ' || ch == '\t') {
				break
			}
			if ch == '\\' {
				bs := 0
				for i < n && cmd[i] == '\\' {
					bs++
					i++
				}
				if i < n && cmd[i] == '"' {
					sb.WriteString(strings.Repeat(`\`, bs/2))
					if bs%2 == 1 {
						sb.WriteByte('"')
						i++
					} else {
						inQuotes = !inQuotes
						i++
					}
				} else {
					sb.WriteString(strings.Repeat(`\`, bs))
				}
				continue
			}
			if ch == '"' {
				if inQuotes && i+1 < n && cmd[i+1] == '"' {
					sb.WriteByte('"')
					i += 2
				} else {
					inQuotes = !inQuotes
					i++
				}
				continue
			}
			sb.WriteByte(ch)
			i++
		}
		args = append(args, sb.String())
	}
	return args
}

func isAntigravityHostExeName(base string) (channel string, ok bool) {
	lower := strings.ToLower(strings.TrimSpace(base))
	switch lower {
	case "antigravity", "antigravity.exe":
		return "stable", true
	case "antigravity-insiders", "antigravity - insiders", "antigravity - insiders.exe", "antigravity-insiders.exe":
		return "insiders", true
	default:
		return "", false
	}
}

func ParseWindowsHostProc(pid int, exePath, cmdLine string, elapsedSec float64, allowStable, allowInsiders bool) (HostProc, bool) {
	if pid <= 0 || strings.TrimSpace(exePath) == "" {
		return HostProc{}, false
	}
	normExe := strings.ReplaceAll(strings.TrimSpace(exePath), `\`, "/")
	base := normExe[strings.LastIndex(normExe, "/")+1:]
	ch, ok := isAntigravityHostExeName(base)
	if !ok {
		return HostProc{}, false
	}
	if (ch == "stable" && !allowStable) || (ch == "insiders" && !allowInsiders) {
		return HostProc{}, false
	}
	argv := SplitWindowsCommandLine(cmdLine)
	var userArgs []string
	if len(argv) > 1 {
		userArgs = argv[1:]
	}
	if hasInternalChildArgs(userArgs) {
		return HostProc{}, false
	}
	return HostProc{
		Pid:            pid,
		Channel:        ch,
		AppPath:        strings.TrimSpace(exePath),
		Args:           userArgs,
		ElapsedSec:     elapsedSec,
		Cmd:            cmdLine,
		HasCdpFlag:     cdpFlagRe.MatchString(cmdLine),
		HasUpdatedFlag: updatedFlagRe.MatchString(cmdLine),
	}, true
}

// resolveLinuxHostExe validates a Linux /proc/<pid>/exe path (and optional APPIMAGE override)
// and returns the Antigravity channel and relaunchable executable path.
func resolveLinuxHostExe(exePath, appImagePath string) (channel, launchExe string, ok bool) {
	exe := strings.TrimSuffix(strings.TrimSpace(exePath), " (deleted)")
	if exe == "" || strings.HasPrefix(exe, "/snap/") {
		return "", "", false
	}
	ch, matched := isAntigravityHostExeName(filepath.Base(exe))
	if !matched {
		return "", "", false
	}
	if strings.HasPrefix(exe, "/tmp/.mount_") {
		appImg := strings.TrimSpace(appImagePath)
		if appImg == "" || strings.HasPrefix(appImg, "/tmp/.mount_") || strings.HasPrefix(appImg, "/snap/") {
			return "", "", false
		}
		return ch, appImg, true
	}
	return ch, exe, true
}

func ParseLinuxProcEntry(pid int, exePath, workDir string, cmdlineRaw []byte, elapsedSec float64, allowStable, allowInsiders bool) (HostProc, bool) {
	return ParseLinuxProcEntryWithAppImage(pid, exePath, "", workDir, cmdlineRaw, elapsedSec, allowStable, allowInsiders)
}

func ParseLinuxProcEntryWithAppImage(pid int, exePath, appImagePath, workDir string, cmdlineRaw []byte, elapsedSec float64, allowStable, allowInsiders bool) (HostProc, bool) {
	if pid <= 0 || strings.TrimSpace(exePath) == "" || len(cmdlineRaw) == 0 {
		return HostProc{}, false
	}
	ch, launchExe, ok := resolveLinuxHostExe(exePath, appImagePath)
	if !ok {
		return HostProc{}, false
	}
	if (ch == "stable" && !allowStable) || (ch == "insiders" && !allowInsiders) {
		return HostProc{}, false
	}
	parts := strings.Split(string(cmdlineRaw), "\x00")
	argv := make([]string, 0, len(parts))
	for _, p := range parts {
		if p != "" {
			argv = append(argv, p)
		}
	}
	if len(argv) == 0 {
		return HostProc{}, false
	}
	joined := strings.Join(argv, " ")
	var userArgs []string
	if len(argv) > 1 {
		userArgs = argv[1:]
	}
	if hasInternalChildArgs(userArgs) {
		return HostProc{}, false
	}
	return HostProc{
		Pid:            pid,
		Channel:        ch,
		AppPath:        launchExe,
		Args:           userArgs,
		WorkDir:        strings.TrimSpace(workDir),
		ElapsedSec:     elapsedSec,
		Cmd:            joined,
		HasCdpFlag:     cdpFlagRe.MatchString(joined),
		HasUpdatedFlag: updatedFlagRe.MatchString(joined),
	}, true
}

func HasActiveConversationWalWrite(conversationsDir string, window time.Duration, now time.Time) bool {
	if conversationsDir == "" {
		return false
	}
	entries, err := os.ReadDir(conversationsDir)
	if err != nil {
		return false
	}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".db-wal") {
			continue
		}
		fi, err := e.Info()
		if err == nil && fi.Size() > ActiveWalMinBytes && now.Sub(fi.ModTime()) < window {
			return true
		}
	}
	return false
}

func recentRelaunches(guard RelaunchGuard, nowMs float64) int {
	count := 0
	for _, t := range guard.RecentRelaunchesMs {
		if t > 0 && nowMs-t >= 0 && nowMs-t < RelaunchWindowMs {
			count++
		}
	}
	return count
}

func EvaluateColdStartDecision(proc *HostProc, hasActivePort, hasActiveWal bool, guard RelaunchGuard, nowMs float64, isIgnored bool) RelaunchDecision {
	if proc == nil || proc.HasCdpFlag || isIgnored || hasActivePort {
		return RelaunchDecision{Action: "skip", Reason: "already-ready-or-ignored"}
	}
	maxWindow := ColdStartMaxWindowSec
	if proc.HasUpdatedFlag {
		maxWindow = PostUpdateMaxWindowSec
	}
	if math.IsNaN(proc.ElapsedSec) || math.IsInf(proc.ElapsedSec, 0) || proc.ElapsedSec < 0 || proc.ElapsedSec > maxWindow {
		return RelaunchDecision{Action: "exempt", Reason: "uptime-exceeded"}
	}
	for _, p := range guard.HandledPids {
		if p != 0 && p == proc.Pid {
			return RelaunchDecision{Action: "exempt", Reason: "pid-already-handled"}
		}
	}
	if guard.LastRelaunchAtMs > 0 && guard.LastConfirmedAtMs < guard.LastRelaunchAtMs &&
		nowMs-guard.LastRelaunchAtMs >= 0 && nowMs-guard.LastRelaunchAtMs < UnconfirmedRelaunchBackoffMs {
		return RelaunchDecision{Action: "exempt", Reason: "previous-relaunch-unconfirmed"}
	}
	if guard.LastRelaunchAtMs > 0 && nowMs-guard.LastRelaunchAtMs >= 0 && nowMs-guard.LastRelaunchAtMs < RelaunchMinGapMs {
		return RelaunchDecision{Action: "exempt", Reason: "min-gap-cooldown"}
	}
	if recentRelaunches(guard, nowMs) >= MaxRelaunchesPerWindow {
		return RelaunchDecision{Action: "exempt", Reason: "window-cooldown"}
	}
	if hasActiveWal {
		return RelaunchDecision{Action: "exempt", Reason: "active-wal"}
	}
	if proc.HasUpdatedFlag {
		return RelaunchDecision{Action: "relaunch", Reason: "cold-start-post-update"}
	}
	return RelaunchDecision{Action: "relaunch", Reason: "cold-start-unflagged"}
}

func ReadRelaunchGuard(path string) RelaunchGuard {
	var g RelaunchGuard
	if path == "" {
		return g
	}
	_ = shared.ReadJSONFile(path, &g)
	return g
}

func RecordRelaunchGuard(path string, prev RelaunchGuard, proc HostProc, reason string, nowMs float64) error {
	if path == "" {
		return nil
	}
	handled := prev.HandledPids
	if len(handled) > 15 {
		handled = handled[len(handled)-15:]
	}
	next := RelaunchGuard{
		LastRelaunchAtMs: nowMs,
		LastChannel:      proc.Channel,
		LastOldPid:       proc.Pid,
		Reason:           reason,
	}
	seen := map[int]bool{}
	for _, p := range append(append([]int{}, handled...), proc.Pid) {
		if p > 0 && !seen[p] {
			seen[p] = true
			next.HandledPids = append(next.HandledPids, p)
		}
	}
	for _, t := range prev.RecentRelaunchesMs {
		if t > 0 && nowMs-t >= 0 && nowMs-t < RelaunchWindowMs {
			next.RecentRelaunchesMs = append(next.RecentRelaunchesMs, t)
		}
	}
	next.RecentRelaunchesMs = append(next.RecentRelaunchesMs, nowMs)
	return writeRelaunchGuard(path, next)
}

// ConfirmRelaunchGuard marks the relaunch of oldPid as completed so later cold starts are not held back.
func ConfirmRelaunchGuard(path string, oldPid int, nowMs float64) error {
	if path == "" {
		return nil
	}
	g := ReadRelaunchGuard(path)
	if g.LastOldPid != oldPid || g.LastRelaunchAtMs <= 0 {
		return nil
	}
	g.LastConfirmedAtMs = nowMs
	return writeRelaunchGuard(path, g)
}

func writeRelaunchGuard(path string, g RelaunchGuard) error {
	data, err := json.MarshalIndent(g, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp := fmt.Sprintf("%s.tmp.%d", path, os.Getpid())
	if err := os.WriteFile(tmp, append(data, '\n'), 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func defaultConversationsDir(channel string) string {
	home, _ := os.UserHomeDir()
	if home == "" {
		return ""
	}
	sub := "antigravity"
	if channel == "insiders" {
		sub = "antigravity-insiders"
	}
	return filepath.Join(home, ".gemini", sub, "conversations")
}

type RelaunchController struct {
	mu               sync.Mutex
	relaunching      bool
	ignored          map[int]bool
	lastProbeAt      time.Time
	GuardFile        string
	ProbeCooldown    time.Duration
	Supported        func() bool
	Now              func() time.Time
	Probe            func(channelMode string) []HostProc
	HasActivePort    func(ep *bundle.Endpoint) bool
	ConversationsDir func(channel string) string
	CanRelaunch      func(proc HostProc) (bool, string)
	Spawn            func(proc HostProc) error
	Logf             func(format string, args ...any)
}

func hasActiveCDPPort(ep *bundle.Endpoint) bool {
	if ep == nil {
		return false
	}
	port := shared.ReadPortFromFile(ep.PortFile)
	if port <= 0 {
		return false
	}
	return len(shared.FetchTargetsFromPort(port, 250*time.Millisecond)) > 0
}

func NewRelaunchController() *RelaunchController {
	return &RelaunchController{
		ignored:       map[int]bool{},
		GuardFile:     DefaultRelaunchGuardFile(),
		ProbeCooldown: defaultProbeCooldown,
		Supported: func() bool {
			return runtime.GOOS == "darwin" || runtime.GOOS == "linux" || runtime.GOOS == "windows"
		},
		Now:              time.Now,
		Probe:            probeHostProcs,
		HasActivePort:    hasActiveCDPPort,
		ConversationsDir: defaultConversationsDir,
		Logf:             func(format string, args ...any) { fmt.Printf(format+"\n", args...) },
	}
}

func findEndpointForChannel(eps []bundle.Endpoint, ch string) *bundle.Endpoint {
	for i := range eps {
		if eps[i].Channel == ch {
			return &eps[i]
		}
	}
	if len(eps) > 0 {
		return &eps[0]
	}
	return nil
}

func (r *RelaunchController) MaybeAutoRelaunch(cfg bundle.ActiveConfig, safeMode, runOnce bool) bool {
	if r == nil || safeMode || runOnce || !cfg.Enabled || !cfg.AutoRelaunch || r.Spawn == nil {
		return false
	}
	if r.Supported != nil && !r.Supported() {
		return false
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	if r.relaunching {
		return false
	}
	now := r.Now()
	if len(r.ignored) > 0 && r.ProbeCooldown > 0 && !r.lastProbeAt.IsZero() && now.Sub(r.lastProbeAt) < r.ProbeCooldown {
		return false
	}
	r.lastProbeAt = now
	procs := r.Probe(cfg.Channel)
	live := make(map[int]bool, len(procs))
	for _, p := range procs {
		live[p.Pid] = true
	}
	for pid := range r.ignored {
		if !live[pid] {
			delete(r.ignored, pid)
		}
	}
	if len(procs) == 0 {
		return false
	}

	nowMs := float64(now.UnixMilli())
	guard := ReadRelaunchGuard(r.GuardFile)
	for i := range procs {
		proc := procs[i]
		if proc.HasCdpFlag || r.ignored[proc.Pid] {
			continue
		}
		ep := findEndpointForChannel(cfg.Endpoints, proc.Channel)
		hasPort := r.HasActivePort != nil && r.HasActivePort(ep)
		convDir := ""
		if r.ConversationsDir != nil {
			convDir = r.ConversationsDir(proc.Channel)
		}
		hasWal := HasActiveConversationWalWrite(convDir, ActiveWalWindow, now)
		d := EvaluateColdStartDecision(&proc, hasPort, hasWal, guard, nowMs, r.ignored[proc.Pid])
		switch d.Action {
		case "skip":
			continue
		case "exempt":
			r.ignored[proc.Pid] = true
			if r.Logf != nil {
				r.Logf("[Daemon] Skipped cold-start auto-relaunch for Antigravity (%s, PID %d, uptime %.0fs): %s",
					proc.Channel, proc.Pid, proc.ElapsedSec, d.Reason)
			}
		case "relaunch":
			if r.CanRelaunch != nil {
				if ok, why := r.CanRelaunch(proc); !ok {
					r.ignored[proc.Pid] = true
					if why == "" {
						why = "precheck-blocked"
					}
					if r.Logf != nil {
						r.Logf("[Daemon] Skipped cold-start auto-relaunch for Antigravity (%s, PID %d, uptime %.0fs): %s",
							proc.Channel, proc.Pid, proc.ElapsedSec, why)
					}
					continue
				}
			}
			r.relaunching = true
			defer func() { r.relaunching = false }()
			r.ignored[proc.Pid] = true
			if err := RecordRelaunchGuard(r.GuardFile, guard, proc, d.Reason, nowMs); err != nil {
				if r.Logf != nil {
					r.Logf("[Daemon] Aborting cold-start auto-relaunch for PID %d (%s): failed to persist relaunch guard: %v", proc.Pid, d.Reason, err)
				}
				return false
			}
			if err := r.Spawn(proc); err != nil {
				if r.Logf != nil {
					r.Logf("[Daemon] Failed to spawn cold-start relaunch helper for PID %d (%s): %v", proc.Pid, d.Reason, err)
				}
				return false
			}
			if r.Logf != nil {
				r.Logf("[Daemon] Cold-start auto-relaunching Antigravity (%s, PID %d, uptime %.0fs, %s) with --remote-debugging-port=0",
					proc.Channel, proc.Pid, proc.ElapsedSec, d.Reason)
			}
			return true
		}
	}
	return false
}

type relaunchHostOps struct {
	verifyPid    func(pid int, appPath string) bool
	terminate    func(pid int) error
	isAlive      func(pid int) bool
	openApp      func(appPath string) error
	sleep        func(time.Duration)
	exitTimeout  time.Duration
	pollInterval time.Duration
	settleDelay  time.Duration
}

func executeRelaunchHostWith(pid int, appPath string, ops relaunchHostOps) error {
	appPath = strings.TrimSpace(appPath)
	if pid <= 0 || appPath == "" {
		return errors.New("invalid relaunch target: pid and appPath are required")
	}
	if !ops.verifyPid(pid, appPath) {
		return fmt.Errorf("%w: PID %d is no longer an unflagged Antigravity host for %s", ErrRelaunchAbortedBeforeExit, pid, appPath)
	}
	if err := ops.terminate(pid); err != nil && ops.isAlive(pid) {
		return fmt.Errorf("%w: failed to signal Antigravity PID %d: %v", ErrRelaunchAbortedBeforeExit, pid, err)
	}
	poll := ops.pollInterval
	if poll <= 0 {
		poll = GracefulPollInterval
	}
	maxPolls := int(ops.exitTimeout / poll)
	if maxPolls < 1 {
		maxPolls = 1
	}
	for i := 0; i < maxPolls && ops.isAlive(pid); i++ {
		ops.sleep(poll)
	}
	if ops.isAlive(pid) {
		return fmt.Errorf("%w: Antigravity PID %d did not exit cleanly within %s (refusing SIGKILL)", ErrRelaunchAbortedBeforeExit, pid, ops.exitTimeout)
	}
	if ops.settleDelay > 0 {
		ops.sleep(ops.settleDelay)
	}
	return ops.openApp(appPath)
}
