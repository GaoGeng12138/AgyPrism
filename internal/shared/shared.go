package shared

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
	"unicode"
)

var DefaultAllowedOrigins = []string{
	"http://127.0.0.1",
	"https://127.0.0.1",
	"http://localhost",
	"https://localhost",
	"vscode-file://",
	"plugin://swarm--",
}

func Platform() string {
	if runtime.GOOS == "windows" {
		return "win32"
	}
	return runtime.GOOS
}

func StripUtf8Bom(raw string) string {
	return strings.TrimPrefix(raw, "\uFEFF")
}

// ReadJSONFileStrict reads and unmarshals a JSON file, distinguishing a missing
// file (exists=false, err=nil) from an unreadable or malformed file (exists=true, err!=nil).
func ReadJSONFileStrict(path string, v any) (exists bool, err error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return false, nil
		}
		return true, err
	}
	clean := []byte(StripUtf8Bom(string(raw)))
	if _, isOrdered := v.(*OrderedMap); isOrdered {
		trimmed := bytes.TrimSpace(clean)
		if len(trimmed) == 0 || trimmed[0] != '{' {
			return true, fmt.Errorf("not a JSON object")
		}
	}
	if err := json.Unmarshal(clean, v); err != nil {
		return true, err
	}
	return true, nil
}

func ReadJSONFile(path string, v any) bool {
	exists, err := ReadJSONFileStrict(path, v)
	return exists && err == nil
}

func FileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

func MtimeMs(fi os.FileInfo) float64 {
	return float64(fi.ModTime().UnixNano()) / 1e6
}

func FormatJSNumber(f float64) string {
	if math.IsInf(f, 1) {
		return "Infinity"
	}
	if math.IsInf(f, -1) {
		return "-Infinity"
	}
	if math.IsNaN(f) {
		return "NaN"
	}
	return strconv.FormatFloat(f, 'f', -1, 64)
}

func parseLeadingInt(s string) (int, bool) {
	s = strings.TrimLeftFunc(s, unicode.IsSpace)
	end := 0
	if end < len(s) && (s[end] == '-' || s[end] == '+') {
		end++
	}
	start := end
	for end < len(s) && s[end] >= '0' && s[end] <= '9' {
		end++
	}
	if end == start {
		return 0, false
	}
	n, err := strconv.Atoi(s[:end])
	return n, err == nil
}

func IsLoopbackHost(host string) bool {
	h := strings.TrimSpace(strings.ToLower(host))
	h = strings.Trim(h, "[]")
	if h == "" {
		return false
	}
	if h == "localhost" {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

// RuntimeDir returns a per-user directory for instance lock files rather than shared /tmp.
func RuntimeDir() string {
	if xdg := strings.TrimSpace(os.Getenv("XDG_RUNTIME_DIR")); xdg != "" {
		return filepath.Join(xdg, "agyprism")
	}
	if pd := strings.TrimSpace(os.Getenv("PLUGIN_DATA")); pd != "" && !strings.Contains(pd, "${") {
		return filepath.Join(filepath.Clean(pd), "run")
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		return filepath.Join(home, ".gemini", "antigravity", "plugin_data", "agyprism", "run")
	}
	if uid := os.Getuid(); uid >= 0 {
		return filepath.Join(os.TempDir(), fmt.Sprintf("agyprism-%d", uid))
	}
	return filepath.Join(os.TempDir(), "agyprism")
}

type parsedOriginRule struct {
	schemeOnly   string
	pluginPrefix string
	scheme       string
	host         string
	port         string
	pathPrefix   string
}

func compileOriginRules(allowed []string) []parsedOriginRule {
	out := make([]parsedOriginRule, 0, len(allowed))
	for _, raw := range allowed {
		rule := strings.TrimSpace(raw)
		if rule == "" {
			continue
		}
		if strings.HasSuffix(rule, "://") {
			out = append(out, parsedOriginRule{schemeOnly: strings.ToLower(strings.TrimSuffix(rule, "://"))})
			continue
		}
		if len(rule) > 11 && strings.EqualFold(rule[:9], "plugin://") && strings.HasSuffix(rule, "--") {
			out = append(out, parsedOriginRule{pluginPrefix: strings.ToLower(rule[9:])})
			continue
		}
		ru, err := url.Parse(rule)
		if err != nil || ru.Scheme == "" || ru.Host == "" || ru.User != nil {
			continue
		}
		pathPrefix := ""
		if ru.Path != "" && ru.Path != "/" {
			pathPrefix = ru.Path
		}
		out = append(out, parsedOriginRule{
			scheme:     strings.ToLower(ru.Scheme),
			host:       strings.ToLower(ru.Hostname()),
			port:       ru.Port(),
			pathPrefix: pathPrefix,
		})
	}
	return out
}

var defaultOriginRules = compileOriginRules(DefaultAllowedOrigins)

func matchOriginRules(u *url.URL, rules []parsedOriginRule) bool {
	scheme := strings.ToLower(u.Scheme)
	host := strings.ToLower(u.Hostname())
	rawHost := strings.ToLower(u.Host)
	port := u.Port()
	for _, r := range rules {
		if r.schemeOnly != "" {
			if scheme == r.schemeOnly {
				return true
			}
			continue
		}
		if r.pluginPrefix != "" {
			if scheme == "plugin" && strings.HasPrefix(rawHost, r.pluginPrefix) {
				return true
			}
			continue
		}
		if scheme != r.scheme || host != r.host {
			continue
		}
		if r.port != "" && port != r.port {
			continue
		}
		if r.pathPrefix != "" && !strings.HasPrefix(u.Path, r.pathPrefix) {
			continue
		}
		return true
	}
	return false
}

func IsAllowedOrigin(urlStr string, allowed []string) bool {
	if urlStr == "" {
		return false
	}
	u, err := url.Parse(urlStr)
	if err != nil || u.Scheme == "" || u.User != nil {
		return false
	}
	if allowed == nil || (len(allowed) == len(DefaultAllowedOrigins) && &allowed[0] == &DefaultAllowedOrigins[0]) {
		return matchOriginRules(u, defaultOriginRules)
	}
	return matchOriginRules(u, compileOriginRules(allowed))
}

func ReadPortFromFile(portFile string) int {
	if portFile == "" {
		return 0
	}
	raw, err := os.ReadFile(portFile)
	if err != nil {
		return 0
	}
	line := strings.TrimSpace(string(raw))
	if i := strings.IndexAny(line, "\r\n"); i != -1 {
		line = line[:i]
	}
	n, ok := parseLeadingInt(line)
	if !ok || n <= 0 {
		return 0
	}
	return n
}

type CdpTarget struct {
	ID                   string `json:"id"`
	Type                 string `json:"type"`
	Title                string `json:"title"`
	URL                  string `json:"url"`
	ParentID             string `json:"parentId,omitempty"`
	WebSocketDebuggerURL string `json:"webSocketDebuggerUrl"`
}

func FetchTargetsFromPort(port int, timeout time.Duration) []CdpTarget {
	if port <= 0 {
		return nil
	}
	if timeout <= 0 {
		timeout = 450 * time.Millisecond
	}
	body, err := localHTTPGet(port, "/json/list", timeout)
	if err != nil {
		return nil
	}
	var out []CdpTarget
	if err := json.Unmarshal(body, &out); err != nil {
		return nil
	}
	return out
}

func localHTTPGet(port int, path string, timeout time.Duration) ([]byte, error) {
	dialTimeout := timeout
	if dialTimeout > 150*time.Millisecond {
		dialTimeout = 150 * time.Millisecond
	}
	nc, err := net.DialTimeout("tcp", "127.0.0.1:"+strconv.Itoa(port), dialTimeout)
	if err != nil {
		return nil, err
	}
	defer nc.Close()
	_ = nc.SetDeadline(time.Now().Add(timeout))
	host := "127.0.0.1:" + strconv.Itoa(port)
	if _, err := io.WriteString(nc, "GET "+path+" HTTP/1.1\r\nHost: "+host+"\r\nConnection: close\r\n\r\n"); err != nil {
		return nil, err
	}
	br := bufio.NewReader(nc)
	status, err := br.ReadString('\n')
	if err != nil {
		return nil, err
	}
	if f := strings.Fields(status); len(f) < 2 || f[1] != "200" {
		return nil, fmt.Errorf("GET %s: %s", path, strings.TrimSpace(status))
	}
	length := int64(-1)
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			return nil, err
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			break
		}
		if k, v, ok := strings.Cut(line, ":"); ok && strings.EqualFold(strings.TrimSpace(k), "Content-Length") {
			if n, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64); err == nil {
				length = n
			}
		}
	}
	const maxLocalHTTPBytes = 16 << 20
	if length < 0 {
		return io.ReadAll(io.LimitReader(br, maxLocalHTTPBytes))
	}
	if length > maxLocalHTTPBytes {
		return nil, fmt.Errorf("GET %s: response too large (%d bytes)", path, length)
	}
	body := make([]byte, length)
	_, err = io.ReadFull(br, body)
	return body, err
}

type JsoncRootInfo struct {
	OpenBraceIdx           int
	CloseBraceIdx          int
	HasTopProps            bool
	HasRemoteDebuggingPort bool
	TargetIntValue         int
}

// SkipJsoncTrivia advances k past whitespace, // line comments, and /* block comments.
// Unterminated block comments advance cleanly to len(raw) without overshooting.
func SkipJsoncTrivia(raw string, k int) int {
	n := len(raw)
	for k < n {
		switch {
		case isJSWhitespaceByte(raw[k]):
			k++
		case raw[k] == '/' && k+1 < n && raw[k+1] == '/':
			k += 2
			for k < n && raw[k] != '\n' {
				k++
			}
		case raw[k] == '/' && k+1 < n && raw[k+1] == '*':
			k += 2
			for k+1 < n && !(raw[k] == '*' && raw[k+1] == '/') {
				k++
			}
			if k+1 < n {
				k += 2
			} else {
				return n
			}
		default:
			return k
		}
	}
	return k
}

func isJSWhitespaceByte(b byte) bool {
	return b == ' ' || b == '\t' || b == '\n' || b == '\r' || b == '\f' || b == '\v'
}

func InspectJsoncRootObject(raw, targetProp string) JsoncRootInfo {
	info := JsoncRootInfo{OpenBraceIdx: -1, CloseBraceIdx: -1}
	n := len(raw)
	depth := 0
	i := 0
	for i < n {
		ch := raw[i]
		var next byte
		if i+1 < n {
			next = raw[i+1]
		}
		if ch == '/' && (next == '/' || next == '*') {
			i = SkipJsoncTrivia(raw, i)
			continue
		}
		if ch == '"' {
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
			if depth == 1 && info.OpenBraceIdx != -1 && info.CloseBraceIdx == -1 {
				info.HasTopProps = true
				if sb.String() == targetProp {
					k := SkipJsoncTrivia(raw, i)
					if k < n && raw[k] == ':' {
						info.HasRemoteDebuggingPort = true
						vStart := SkipJsoncTrivia(raw, k+1)
						end := vStart
						for end < n && raw[end] >= '0' && raw[end] <= '9' {
							end++
						}
						if end > vStart {
							if v, err := strconv.Atoi(raw[vStart:end]); err == nil && v > 0 {
								info.TargetIntValue = v
							}
						}
					}
				}
			}
			continue
		}
		switch {
		case ch == '{':
			if depth == 0 && info.OpenBraceIdx == -1 {
				info.OpenBraceIdx = i
			}
			depth++
		case ch == '}':
			depth--
			if depth == 0 && info.OpenBraceIdx != -1 && info.CloseBraceIdx == -1 {
				info.CloseBraceIdx = i
			}
		case depth == 1 && info.OpenBraceIdx != -1 && info.CloseBraceIdx == -1 && !isJSWhitespaceByte(ch):
			info.HasTopProps = true
		}
		i++
	}
	return info
}

func ExtractJsoncNumberProperty(raw, prop string) int {
	if raw == "" {
		return 0
	}
	return InspectJsoncRootObject(raw, prop).TargetIntValue
}

func SleepMs(ms int) {
	if ms > 0 {
		time.Sleep(time.Duration(ms) * time.Millisecond)
	}
}

func TruncRunes(s string, n int) string {
	if n <= 0 {
		return ""
	}
	count := 0
	for i := range s {
		if count == n {
			return s[:i]
		}
		count++
	}
	return s
}
