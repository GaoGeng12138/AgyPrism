package installer

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/GaoGeng12138/AgyPrism/internal/cdp"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

type ChannelInfo struct {
	Channel        string `json:"channel"`
	AppExists      bool   `json:"appExists"`
	PortFile       string `json:"portFile"`
	PortFileExists bool   `json:"portFileExists"`
}

type Env struct {
	Channel        string                  `json:"channel"`
	AppExists      bool                    `json:"appExists"`
	AppVersion     *string                 `json:"appVersion"`
	PortFile       string                  `json:"portFile"`
	PortFileExists bool                    `json:"portFileExists"`
	Channels       map[string]*ChannelInfo `json:"channels"`
}

func EffectiveCdpStatus(env Env, live Live) string {
	if live.Reachable {
		return "ready"
	}
	if env.PortFileExists {
		return "stale_port_file"
	}
	return "not_connected"
}

func checkSingleChannel(ch string) *ChannelInfo {
	home, _ := os.UserHomeDir()
	isIns := ch == "insiders"
	appDirName := "Antigravity"
	dotDir := filepath.Join(home, ".antigravity")
	appBundle := "Antigravity.app"
	if isIns {
		appDirName = "Antigravity - Insiders"
		dotDir = filepath.Join(home, ".antigravity-insiders")
		appBundle = "Antigravity - Insiders.app"
	}
	portFile := defaultPortFile(appDirName)
	pfExists := shared.FileExists(portFile)
	appExists := pfExists || shared.FileExists(filepath.Dir(portFile)) || shared.FileExists(dotDir)
	if runtime.GOOS == "darwin" {
		appExists = shared.FileExists(filepath.Join("/Applications", appBundle)) ||
			shared.FileExists(filepath.Join(home, "Applications", appBundle))
	}
	return &ChannelInfo{Channel: ch, AppExists: appExists, PortFile: portFile, PortFileExists: pfExists}
}

func DetectEnvironment(channel string) Env {
	if channel == "" {
		channel = "auto"
	}
	primary := "stable"
	if channel == "insiders" {
		primary = "insiders"
	}
	stable := checkSingleChannel("stable")
	ins := checkSingleChannel("insiders")
	chInfo := stable
	if primary == "insiders" {
		chInfo = ins
	}
	channels := map[string]*ChannelInfo{"stable": stable, "insiders": ins}
	appVersion := ReadAppVersion(channel)

	var pfExists bool
	switch channel {
	case "stable":
		pfExists = stable.PortFileExists
	case "insiders":
		pfExists = ins.PortFileExists
	default:
		pfExists = stable.PortFileExists || ins.PortFileExists
	}
	preferred := chInfo.PortFile
	if !chInfo.PortFileExists && channel == "auto" && ins.PortFileExists {
		preferred = ins.PortFile
	}
	appExists := chInfo.AppExists || appVersion != nil
	if channel == "auto" {
		appExists = appExists || ins.AppExists
	}
	return Env{
		Channel:        channel,
		AppExists:      appExists,
		AppVersion:     appVersion,
		PortFile:       preferred,
		PortFileExists: pfExists,
		Channels:       channels,
	}
}

type ArgvResult struct {
	Path   string `json:"path"`
	Port   int    `json:"port,omitempty"`
	Action string `json:"action"`
	Error  string `json:"error,omitempty"`
}

func EnsureArgvRemoteDebugging(channel string) []ArgvResult {
	home, _ := os.UserHomeDir()
	var dirs []string
	switch channel {
	case "insiders":
		dirs = []string{".antigravity-insiders"}
	case "stable":
		dirs = []string{".antigravity"}
	default:
		dirs = []string{".antigravity", ".antigravity-insiders"}
	}
	results := []ArgvResult{}
	for _, d := range dirs {
		port := 9222
		if d == ".antigravity-insiders" {
			port = 9223
		}
		argvDir := filepath.Join(home, d)
		argvPath := filepath.Join(argvDir, "argv.json")
		if !shared.FileExists(argvDir) {
			continue
		}
		if !shared.FileExists(argvPath) {
			if err := WriteFileAtomic(argvPath, []byte("{\n  \"remote-debugging-port\": "+strconv.Itoa(port)+"\n}\n"), 0o644); err != nil {
				results = append(results, ArgvResult{Path: argvPath, Action: "skipped", Error: err.Error()})
			} else {
				results = append(results, ArgvResult{Path: argvPath, Port: port, Action: "created"})
			}
			continue
		}
		rawB, err := os.ReadFile(argvPath)
		if err != nil {
			results = append(results, ArgvResult{Path: argvPath, Action: "skipped", Error: err.Error()})
			continue
		}
		raw := string(rawB)
		info := shared.InspectJsoncRootObject(raw, "remote-debugging-port")
		if info.HasRemoteDebuggingPort {
			results = append(results, ArgvResult{Path: argvPath, Action: argvUserOwned})
			continue
		}
		if info.OpenBraceIdx != -1 && info.CloseBraceIdx > info.OpenBraceIdx {
			afterOpen := raw[info.OpenBraceIdx+1:]
			comma := ""
			if info.HasTopProps {
				comma = ","
			}
			nl := "\n"
			if strings.HasPrefix(afterOpen, "\n") || strings.HasPrefix(afterOpen, "\r") {
				nl = ""
			}
			patched := raw[:info.OpenBraceIdx+1] + "\n\t\"remote-debugging-port\": " + strconv.Itoa(port) + comma + nl + afterOpen
			if err := WriteFileAtomic(argvPath, []byte(patched), 0o644); err != nil {
				results = append(results, ArgvResult{Path: argvPath, Action: "skipped", Error: err.Error()})
			} else {
				results = append(results, ArgvResult{Path: argvPath, Port: port, Action: "patched"})
			}
		} else {
			results = append(results, ArgvResult{Path: argvPath, Action: "skipped", Error: "root JSON object not found"})
		}
	}
	return results
}

const argvUserOwned = "already-present"

// MergeArgvOwnership folds EnsureArgvRemoteDebugging results into the previous argv ownership ledger.
// Ownership is fixed when AgyPrism first writes or observes the port: a later "already-present"
// sighting of a port AgyPrism created/patched must not flip it to user-owned, or uninstall keeps it.
func MergeArgvOwnership(prev map[string]string, results []ArgvResult) map[string]string {
	out := map[string]string{}
	for dir, action := range prev {
		if action == "created" || action == "patched" || action == argvUserOwned {
			out[dir] = action
		}
	}
	for _, r := range results {
		dir := filepath.Base(filepath.Dir(r.Path))
		if dir == "" || dir == "." {
			continue
		}
		switch r.Action {
		case "created", "patched":
			out[dir] = r.Action
		case argvUserOwned:
			if _, known := out[dir]; !known {
				out[dir] = r.Action
			}
		}
	}
	return out
}

// RetainedArgvOwnership returns the non-nil ledger that outlives a non-legacy reinstall:
// keeping the map non-nil marks this install as ledger-tracked so later installs/uninstalls
// never remove user-owned ports that AgyPrism did not write.
func RetainedArgvOwnership(prev map[string]string) map[string]string {
	out := map[string]string{}
	for dir, action := range prev {
		if action == argvUserOwned {
			out[dir] = action
		}
	}
	return out
}

// RemoveCdpArgv removes AgyPrism's default remote-debugging-port (9222/9223) from argv.json
// while preserving user comments, other keys, and custom port values. If the resulting file is
// a comment-free empty JSON object (e.g. an argv.json originally created by AgyPrism), it is deleted.
func RemoveCdpArgv(managed ...map[string]string) []ArgvResult {
	home, _ := os.UserHomeDir()
	var tracked map[string]string
	if len(managed) > 0 {
		tracked = managed[0]
	}
	targets := []struct {
		dir  string
		port int
	}{
		{dir: ".antigravity", port: 9222},
		{dir: ".antigravity-insiders", port: 9223},
	}
	results := []ArgvResult{}
	for _, t := range targets {
		argvPath := filepath.Join(home, t.dir, "argv.json")
		if !shared.FileExists(argvPath) {
			continue
		}
		rawB, err := os.ReadFile(argvPath)
		if err != nil {
			results = append(results, ArgvResult{Path: argvPath, Action: "skipped", Error: err.Error()})
			continue
		}
		next, found, foundVal, matched := removeJsoncIntProperty(string(rawB), "remote-debugging-port", t.port)
		if !found {
			continue
		}
		if tracked != nil && tracked[t.dir] != "created" && tracked[t.dir] != "patched" {
			results = append(results, ArgvResult{Path: argvPath, Port: foundVal, Action: "preserved"})
			continue
		}
		if !matched {
			results = append(results, ArgvResult{Path: argvPath, Port: foundVal, Action: "preserved"})
			continue
		}
		if isEmptyPlainJSONObject(next) {
			if err := shared.MoveToTrash(argvPath); err != nil {
				results = append(results, ArgvResult{Path: argvPath, Port: t.port, Action: "skipped", Error: err.Error()})
				continue
			}
			results = append(results, ArgvResult{Path: argvPath, Port: t.port, Action: "deleted"})
			continue
		}
		if err := WriteFileAtomic(argvPath, []byte(next), 0o644); err != nil {
			results = append(results, ArgvResult{Path: argvPath, Port: t.port, Action: "skipped", Error: err.Error()})
			continue
		}
		results = append(results, ArgvResult{Path: argvPath, Port: t.port, Action: "removed"})
	}
	return results
}

func isEmptyPlainJSONObject(s string) bool {
	trimmed := strings.TrimSpace(shared.StripUtf8Bom(s))
	if len(trimmed) < 2 || trimmed[0] != '{' || trimmed[len(trimmed)-1] != '}' {
		return false
	}
	return strings.TrimSpace(trimmed[1:len(trimmed)-1]) == ""
}

func onlySpacesTabs(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] != ' ' && s[i] != '\t' {
			return false
		}
	}
	return true
}

func removeJsoncIntProperty(raw, targetProp string, expectedVal int) (next string, found bool, foundVal int, matched bool) {
	n := len(raw)
	depth := 0
	inRoot := false
	lastTopComma := -1
	for i := 0; i < n; {
		ch := raw[i]
		var peek byte
		if i+1 < n {
			peek = raw[i+1]
		}
		if ch == '/' && (peek == '/' || peek == '*') {
			i = shared.SkipJsoncTrivia(raw, i)
			continue
		}
		if ch == '"' {
			keyStart := i
			i++
			var sb strings.Builder
			for i < n {
				if raw[i] == '\\' {
					end := i + 2
					if end > n {
						end = n
					}
					sb.WriteString(raw[i:end])
					i += 2
					continue
				}
				if raw[i] == '"' {
					i++
					break
				}
				sb.WriteByte(raw[i])
				i++
			}
			keyEnd := i
			if inRoot && depth == 1 && sb.String() == targetProp {
				k := shared.SkipJsoncTrivia(raw, keyEnd)
				if k < n && raw[k] == ':' {
					valStart := shared.SkipJsoncTrivia(raw, k+1)
					valEnd := valStart
					for valEnd < n && raw[valEnd] >= '0' && raw[valEnd] <= '9' {
						valEnd++
					}
					afterVal := shared.SkipJsoncTrivia(raw, valEnd)
					if valEnd > valStart && afterVal < n && (raw[afterVal] == ',' || raw[afterVal] == '}') {
						v, err := strconv.Atoi(raw[valStart:valEnd])
						if err == nil {
							foundVal = v
						}
						if err != nil || v != expectedVal {
							return raw, true, foundVal, false
						}
					} else {
						return raw, true, 0, false
					}

					lineStart := keyStart
					for lineStart > 0 && (raw[lineStart-1] == ' ' || raw[lineStart-1] == '\t') {
						lineStart--
					}
					aloneBefore := lineStart == 0 || raw[lineStart-1] == '\n'

					if raw[afterVal] == ',' {
						tailEnd := afterVal + 1
						for tailEnd < n && (raw[tailEnd] == ' ' || raw[tailEnd] == '\t') {
							tailEnd++
						}
						if aloneBefore && tailEnd < n && raw[tailEnd] == '\n' {
							return raw[:lineStart] + raw[tailEnd+1:], true, expectedVal, true
						}
						if aloneBefore && tailEnd+1 < n && raw[tailEnd] == '\r' && raw[tailEnd+1] == '\n' {
							return raw[:lineStart] + raw[tailEnd+2:], true, expectedVal, true
						}
						return raw[:keyStart] + raw[tailEnd:], true, expectedVal, true
					}

					tailEnd := valEnd
					for tailEnd < n && (raw[tailEnd] == ' ' || raw[tailEnd] == '\t') {
						tailEnd++
					}
					rmStart, rmEnd := keyStart, valEnd
					if aloneBefore && tailEnd < n && raw[tailEnd] == '\n' {
						rmStart, rmEnd = lineStart, tailEnd+1
					} else if aloneBefore && tailEnd+1 < n && raw[tailEnd] == '\r' && raw[tailEnd+1] == '\n' {
						rmStart, rmEnd = lineStart, tailEnd+2
					}
					if lastTopComma < 0 {
						return raw[:rmStart] + raw[rmEnd:], true, expectedVal, true
					}
					if !aloneBefore && onlySpacesTabs(raw[lastTopComma+1:keyStart]) {
						return raw[:lastTopComma] + raw[valEnd:], true, expectedVal, true
					}
					return raw[:lastTopComma] + raw[lastTopComma+1:rmStart] + raw[rmEnd:], true, expectedVal, true
				}
			}
			continue
		}
		switch ch {
		case '{':
			if depth == 0 && !inRoot {
				inRoot = true
			}
			depth++
		case '}':
			depth--
			if depth == 0 && inRoot {
				return raw, false, 0, false
			}
		case '[':
			depth++
		case ']':
			depth--
		case ',':
			if inRoot && depth == 1 {
				lastTopComma = i
			}
		}
		i++
	}
	return raw, false, 0, false
}

type Live struct {
	Reachable bool               `json:"reachable"`
	Reason    string             `json:"reason,omitempty"`
	Port      int                `json:"port,omitempty"`
	Pages     *int               `json:"pages,omitempty"`
	TargetID  string             `json:"targetId,omitempty"`
	Title     *string            `json:"title,omitempty"`
	State     *shared.OrderedMap `json:"state,omitempty"`
}

func (l Live) StateBool(k string) bool {
	if l.State == nil {
		return false
	}
	v, _ := l.State.Get(k)
	b, _ := v.(bool)
	return b
}

func (l Live) StateValue(k string) any {
	if l.State == nil {
		return nil
	}
	v, _ := l.State.Get(k)
	return v
}

const liveStateExpr = `(() => {
                const st = window.__ag_active_theme_state || null;
                let sceneStatus = null;
                try {
                  if (st && st.hook && typeof st.hook.getStatus === 'function') sceneStatus = st.hook.getStatus();
                } catch (e) {
                  sceneStatus = { state: 'error', error: String(e && e.message ? e.message : e) };
                }
                return {
                  __isHost: !!(
                    (window.location && window.location.protocol === 'vscode-file:') ||
                    (window.electronNative && (
                      typeof window.electronNative.setTitleBarOverlay === 'function' ||
                      typeof window.electronNative.getZoomLevel === 'function'
                    ))
                  ),
                  version: window.__ag_patch_version || null,
                  bodyReady: window.__ag_body_ready === true,
                  hasStyle: window.__ag_style_ready === true || !!document.getElementById('agyprism-style'),
                  hasUserStyle: !!document.getElementById('ag-user-custom-style'),
                  theme: document.documentElement ? document.documentElement.getAttribute('data-ag-theme') : null,
                  preset: document.documentElement ? document.documentElement.getAttribute('data-ag-preset') : null,
                  themeMode: document.documentElement ? document.documentElement.getAttribute('data-ag-theme-mode') : null,
                  dynamicBackground: document.documentElement ? document.documentElement.getAttribute('data-ag-dynamic-bg') : null,
                  hookStatus: st ? (st.status || (st.hook ? 'mounted' : 'none')) : null,
                  hookError: st ? (st.error || null) : null,
                  sceneStatus,
                  pageType: document.documentElement ? document.documentElement.getAttribute('data-ag-page-type') : null,
                  dictCount: window.__ag_i18n_dict ? Object.keys(window.__ag_i18n_dict).length : 0,
                  protoSafe: window.__ag_i18n_dict ? Object.getPrototypeOf(window.__ag_i18n_dict) === null : false,
                  modules: window.__AGYPRISM_CTX__ ? window.__AGYPRISM_CTX__.modules : null,
                  pillMounted: !!document.getElementById('ag-live-metrics-pill'),
                  pillText: document.getElementById('ag-live-metrics-pill')?.textContent || null
                };
              })()`

func evaluatePageState(wsURL string) *shared.OrderedMap {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	conn, err := cdp.Dial(ctx, wsURL)
	if err != nil {
		return nil
	}
	defer conn.Close()
	res := conn.Send("Runtime.evaluate", map[string]any{"expression": liveStateExpr, "returnByValue": true})
	if res == nil || len(res.Result) == 0 {
		return nil
	}
	var r struct {
		Result struct {
			Value json.RawMessage `json:"value"`
		} `json:"result"`
	}
	if json.Unmarshal(res.Result, &r) != nil || len(r.Result.Value) == 0 || r.Result.Value[0] != '{' {
		return nil
	}
	om := shared.NewOrderedMap()
	if json.Unmarshal(r.Result.Value, om) != nil {
		return nil
	}
	return om
}

func readArgvRemoteDebuggingPort(dotDir string, defaultPort int) int {
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		if raw, err := os.ReadFile(filepath.Join(home, dotDir, "argv.json")); err == nil {
			if p := shared.ExtractJsoncNumberProperty(string(raw), "remote-debugging-port"); p > 0 {
				return p
			}
		}
	}
	return defaultPort
}

func InspectLiveWindow(env *Env, portFile string, fallbackPort int) Live {
	var files []string
	var ports []int
	switch {
	case env != nil:
		if env.PortFile != "" {
			files = append(files, env.PortFile)
		}
		if s := env.Channels["stable"]; s != nil {
			files = append(files, s.PortFile)
		}
		if i := env.Channels["insiders"]; i != nil {
			files = append(files, i.PortFile)
		}
		if s := env.Channels["stable"]; s == nil || s.AppExists {
			ports = append(ports, readArgvRemoteDebuggingPort(".antigravity", 9222))
		}
		if i := env.Channels["insiders"]; i != nil && i.AppExists {
			ports = append(ports, readArgvRemoteDebuggingPort(".antigravity-insiders", 9223))
		}
	case portFile != "":
		files = append(files, portFile)
		if fallbackPort > 0 {
			ports = append(ports, fallbackPort)
		}
	case fallbackPort > 0:
		ports = append(ports, fallbackPort)
	}
	port := 0
	var targets []shared.CdpTarget
	tried := map[int]bool{}
	for _, pf := range files {
		p := shared.ReadPortFromFile(pf)
		if p > 0 && !tried[p] {
			tried[p] = true
			if res := shared.FetchTargetsFromPort(p, 0); len(res) > 0 {
				port, targets = p, res
				break
			}
		}
	}
	if len(targets) == 0 {
		for _, fb := range ports {
			if fb > 0 && !tried[fb] {
				tried[fb] = true
				if res := shared.FetchTargetsFromPort(fb, 0); len(res) > 0 {
					port, targets = fb, res
					break
				}
			}
		}
	}
	if port == 0 || len(targets) == 0 {
		return Live{Reachable: false, Reason: "No active CDP port responded (Antigravity 2.33.0+ requires --remote-debugging-port=0 opt-in launch)"}
	}
	zero := 0
	var pages []shared.CdpTarget
	for _, t := range targets {
		if t.Type == "page" && t.WebSocketDebuggerURL != "" && !strings.HasPrefix(t.URL, "devtools://") &&
			shared.IsAllowedOrigin(t.URL, nil) && !strings.Contains(t.Title, "Launchpad") {
			pages = append(pages, t)
		}
	}
	if len(pages) == 0 {
		return Live{Reachable: true, Port: port, Pages: &zero, Reason: "No active workbench page target"}
	}
	type cand struct {
		page  shared.CdpTarget
		state *shared.OrderedMap
	}
	var selected, firstHost, firstNull *cand
	for _, p := range pages {
		st := evaluatePageState(p.WebSocketDebuggerURL)
		if st == nil {
			if firstNull == nil {
				firstNull = &cand{p, nil}
			}
			continue
		}
		isHostV, _ := st.Get("__isHost")
		st.Delete("__isHost")
		if b, _ := isHostV.(bool); b {
			if hs, _ := st.Get("hasStyle"); hs == true {
				selected = &cand{p, st}
				break
			}
			if firstHost == nil {
				firstHost = &cand{p, st}
			}
		}
	}
	if selected == nil {
		selected = firstHost
	}
	if selected == nil {
		selected = firstNull
	}
	if selected == nil {
		return Live{Reachable: true, Port: port, Pages: &zero, Reason: "No active workbench page target"}
	}
	title := selected.page.Title
	return Live{Reachable: true, Port: port, TargetID: selected.page.ID, Title: &title, State: selected.state}
}
