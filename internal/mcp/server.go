package mcp

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"time"

	agyprism "github.com/GaoGeng12138/AgyPrism"
	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
	"github.com/GaoGeng12138/AgyPrism/internal/installer"
	"github.com/GaoGeng12138/AgyPrism/internal/pane"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
	"github.com/GaoGeng12138/AgyPrism/internal/updater"
)

const (
	StudioResourceURI      = "ui://agyprism/studio.html"
	StudioResourceMIME     = "text/html;profile=mcp-app"
	DefaultProtocolVersion = "2025-11-21"
	maxConcurrentToolCalls = 8
	defaultRefreshDelay    = 250 * time.Millisecond
)

type Server struct {
	API          *pane.API
	StudioPage   *bundle.StudioPage
	Version      string
	OnRefreshMCP func()
	RefreshDelay time.Duration

	refreshMu      sync.Mutex
	refreshTimer   *time.Timer
	lastRefreshVer string
}

func NewServer(api *pane.API, studio *bundle.StudioPage) *Server {
	return &Server{
		API:        api,
		StudioPage: studio,
		Version:    agyprism.Version,
	}
}

func (s *Server) version() string {
	if strings.TrimSpace(s.Version) != "" {
		return s.Version
	}
	return agyprism.Version
}

func (s *Server) studioPage() *bundle.StudioPage {
	if s.StudioPage != nil {
		return s.StudioPage
	}
	if s.API != nil && s.API.Source.FS != nil {
		return bundle.NewStudioPage(s.API.Source)
	}
	return bundle.NewStudioPage(bundle.EmbeddedSource())
}

func (s *Server) scheduleRefreshMCP(ver string) {
	delay := s.RefreshDelay
	if delay <= 0 {
		delay = defaultRefreshDelay
	}
	s.refreshMu.Lock()
	if ver != "" {
		s.lastRefreshVer = ver
	}
	if s.refreshTimer != nil {
		s.refreshTimer.Stop()
	}
	s.refreshTimer = time.AfterFunc(delay, func() {
		if s.OnRefreshMCP != nil {
			s.OnRefreshMCP()
			return
		}
		_ = installer.RefreshMCPServer()
	})
	s.refreshMu.Unlock()
}

func (s *Server) afterUpdateStatus(st updater.Status) func() {
	if st.Phase != "done" {
		return nil
	}
	ver := strings.TrimSpace(st.CurrentVersion)
	if ver == "" || ver == s.version() {
		return nil
	}
	s.refreshMu.Lock()
	already := s.lastRefreshVer == ver
	if !already {
		s.lastRefreshVer = ver
	}
	s.refreshMu.Unlock()
	if already {
		return nil
	}
	return func() { s.scheduleRefreshMCP(ver) }
}

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type textContent struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type callToolResult struct {
	Content           []textContent `json:"content"`
	StructuredContent any           `json:"structuredContent,omitempty"`
	IsError           bool          `json:"isError,omitempty"`
}

type studioSettingsResult struct {
	Cursor string `json:"cursor,omitempty"`
	pane.SettingsView
	ThemeCSS   string `json:"themeCss,omitempty"`
	PreviewCSS string `json:"previewCss,omitempty"`
}

// ServeStdio serves newline-delimited JSON-RPC 2.0 MCP requests on r/w until EOF.
// Lifecycle and metadata methods stay serialized; tools/call runs in bounded goroutines
// so slow network tools (e.g. studio_update_check) never block concurrent RPCs.
func ServeStdio(r io.Reader, w io.Writer, srv *Server) error {
	if srv == nil {
		return errors.New("mcp server is nil")
	}
	br := bufio.NewReaderSize(r, 64*1024)
	var writeMu sync.Mutex
	var writeErrMu sync.Mutex
	var writeErr error
	recordWriteErr := func(err error) {
		if err == nil {
			return
		}
		writeErrMu.Lock()
		if writeErr == nil {
			writeErr = err
		}
		writeErrMu.Unlock()
	}
	getWriteErr := func() error {
		writeErrMu.Lock()
		defer writeErrMu.Unlock()
		return writeErr
	}
	writeResp := func(resp rpcResponse) error {
		b, err := shared.MarshalNoEscape(resp)
		if err != nil {
			return err
		}
		writeMu.Lock()
		defer writeMu.Unlock()
		if _, err := w.Write(append(b, '\n')); err != nil {
			return err
		}
		return nil
	}

	sem := make(chan struct{}, maxConcurrentToolCalls)
	var wg sync.WaitGroup

	for {
		line, err := br.ReadBytes('\n')
		if len(line) > 0 {
			trimmed := bytes.TrimSpace(line)
			if len(trimmed) > 0 {
				var req rpcRequest
				if uerr := json.Unmarshal(trimmed, &req); uerr != nil {
					resp := rpcResponse{
						JSONRPC: "2.0",
						ID:      json.RawMessage("null"),
						Error:   &rpcError{Code: -32700, Message: "Parse error: " + uerr.Error()},
					}
					if werr := writeResp(resp); werr != nil {
						recordWriteErr(werr)
						wg.Wait()
						return getWriteErr()
					}
				} else {
					id := append(json.RawMessage(nil), bytes.TrimSpace(req.ID)...)
					isNotification := len(id) == 0
					if req.Method == "tools/call" && !isNotification {
						sem <- struct{}{}
						wg.Add(1)
						go func(params json.RawMessage, reqID json.RawMessage) {
							defer func() {
								<-sem
								wg.Done()
							}()
							res, rpcErr, afterWrite := srv.handleToolsCall(params)
							resp := rpcResponse{JSONRPC: "2.0", ID: reqID, Result: res, Error: rpcErr}
							if werr := writeResp(resp); werr != nil {
								recordWriteErr(werr)
								return
							}
							if afterWrite != nil {
								afterWrite()
							}
						}(append(json.RawMessage(nil), req.Params...), id)
					} else if resp, send := srv.handleControlRequest(req, id, isNotification); send {
						if werr := writeResp(resp); werr != nil {
							recordWriteErr(werr)
							wg.Wait()
							return getWriteErr()
						}
					}
				}
			}
		}
		if werr := getWriteErr(); werr != nil {
			wg.Wait()
			return werr
		}
		if err != nil {
			wg.Wait()
			if errors.Is(err, io.EOF) {
				return getWriteErr()
			}
			return err
		}
	}
}

func (s *Server) handleControlRequest(req rpcRequest, id json.RawMessage, isNotification bool) (rpcResponse, bool) {
	switch req.Method {
	case "notifications/initialized", "notifications/cancelled", "notifications/roots/list_changed":
		return rpcResponse{}, false
	case "initialize":
		if isNotification {
			return rpcResponse{}, false
		}
		return rpcResponse{JSONRPC: "2.0", ID: id, Result: s.handleInitialize(req.Params)}, true
	case "ping":
		if isNotification {
			return rpcResponse{}, false
		}
		return rpcResponse{JSONRPC: "2.0", ID: id, Result: map[string]any{}}, true
	case "resources/list":
		if isNotification {
			return rpcResponse{}, false
		}
		return rpcResponse{JSONRPC: "2.0", ID: id, Result: s.handleResourcesList()}, true
	case "resources/read":
		if isNotification {
			return rpcResponse{}, false
		}
		res, rpcErr := s.handleResourcesRead(req.Params)
		return rpcResponse{JSONRPC: "2.0", ID: id, Result: res, Error: rpcErr}, true
	case "tools/list":
		if isNotification {
			return rpcResponse{}, false
		}
		return rpcResponse{JSONRPC: "2.0", ID: id, Result: s.handleToolsList()}, true
	case "tools/call":
		return rpcResponse{}, false
	default:
		if isNotification {
			return rpcResponse{}, false
		}
		return rpcResponse{
			JSONRPC: "2.0",
			ID:      id,
			Error:   &rpcError{Code: -32601, Message: "Method not found: " + req.Method},
		}, true
	}
}

func (s *Server) handleInitialize(params json.RawMessage) map[string]any {
	var p struct {
		ProtocolVersion string `json:"protocolVersion"`
	}
	_ = json.Unmarshal(params, &p)
	ver := strings.TrimSpace(p.ProtocolVersion)
	if ver == "" {
		ver = DefaultProtocolVersion
	}
	return map[string]any{
		"protocolVersion": ver,
		"capabilities": map[string]any{
			"tools":     map[string]any{},
			"resources": map[string]any{},
		},
		"serverInfo": map[string]any{
			"name":    installer.PluginName,
			"version": s.version(),
		},
	}
}

func (s *Server) handleResourcesList() map[string]any {
	return map[string]any{
		"resources": []map[string]any{
			{
				"uri":         StudioResourceURI,
				"name":        "AgyPrism Studio",
				"description": "AgyPrism theme exhibition catalogue, module settings, diagnostics, and updater UI.",
				"mimeType":    StudioResourceMIME,
				"_meta": map[string]any{
					"ui": map[string]any{"prefersBorder": false},
				},
			},
		},
	}
}

func (s *Server) studioHTMLWithBoot() string {
	if s.API == nil {
		return string(s.studioPage().MCPBytes())
	}
	snap := s.API.ReadStudioSnapshot()
	base := string(s.studioPage().MCPBytesWithSnapshot(snap.Source, snap.Packs, snap.PreviewCSS))
	// Preview tokens are already embedded once inside <style id="ag-studio-preview-tokens">;
	// omit previewCss from boot payload to avoid duplicate parsing/stale override layers.
	boot := map[string]any{
		"settings": studioSettingsResult{SettingsView: snap.Settings, Cursor: snap.Cursor},
		"themeCss": snap.ThemeCSS,
	}
	// Standard json.Marshal escapes <, >, & and line separators so inline script injection stays safe.
	raw, err := json.Marshal(boot)
	if err != nil {
		return base
	}
	const marker = "<script>\n(function () {\n"
	idx := strings.Index(base, marker)
	if idx < 0 {
		return base
	}
	inject := "window.__AG_STUDIO_BOOT__=" + string(raw) + ";\n"
	return base[:idx+len(marker)] + inject + base[idx+len(marker):]
}

func (s *Server) handleResourcesRead(params json.RawMessage) (any, *rpcError) {
	var p struct {
		URI string `json:"uri"`
	}
	if err := json.Unmarshal(params, &p); err != nil {
		return nil, &rpcError{Code: -32602, Message: "Invalid params: " + err.Error()}
	}
	if p.URI != StudioResourceURI {
		return nil, &rpcError{Code: -32002, Message: "Resource not found: " + p.URI}
	}
	html := s.studioHTMLWithBoot()
	return map[string]any{
		"contents": []map[string]any{
			{
				"uri":      StudioResourceURI,
				"mimeType": StudioResourceMIME,
				"text":     html,
				"_meta": map[string]any{
					"ui": map[string]any{"prefersBorder": false},
				},
			},
		},
	}, nil
}

func (s *Server) handleToolsList() map[string]any {
	appOnlyMeta := map[string]any{
		"ui": map[string]any{"visibility": []string{"app"}},
	}
	emptySchema := map[string]any{"type": "object", "properties": map[string]any{}}

	tools := []map[string]any{
		{
			"name":        "open_studio",
			"title":       "AgyPrism",
			"description": "Open AgyPrism Studio to browse and switch themes, configure modules, inspect diagnostics, and manage updates.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"tab": map[string]any{
						"type":        "string",
						"enum":        []string{"gallery", "settings"},
						"description": "Optional initial tab to open.",
					},
				},
			},
			"_meta": map[string]any{
				"ui":             map[string]any{"resourceUri": StudioResourceURI},
				"ui/resourceUri": StudioResourceURI,
				"com.google.antigravity/ui": map[string]any{
					"entrypoints": []map[string]string{
						{"type": "global", "title": "AgyPrism"},
					},
				},
			},
		},
		{
			"name":        "studio_get_settings",
			"description": "Read current AgyPrism Studio settings, installed features, themes, updater status, and active theme CSS.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_save_settings",
			"description": "Persist a settings patch to user/config.json and return updated Studio settings and active theme CSS.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"enabled":            map[string]any{"type": "boolean"},
					"theme":              map[string]any{"type": "string"},
					"telemetryLayout":    map[string]any{"type": "string", "enum": []string{"compact", "detailed"}},
					"telemetryCacheMode": map[string]any{"type": "string", "enum": []string{"session", "step"}},
					"dynamicBackground": map[string]any{"type": "boolean"},
					"privacyMode": map[string]any{
						"anyOf": []map[string]any{
							{"type": "string", "enum": []string{"off", "light", "deep"}},
							{"type": "boolean"},
						},
					},
					"taskNotifySound": map[string]any{"type": "boolean"},
					"sendEffect":      map[string]any{"type": "boolean"},
					"introAnimation":  map[string]any{"type": "boolean"},
					"autoTheme":          map[string]any{"type": "object"},
					"prompts":            map[string]any{"type": "array"},
					"sceneResolution":    map[string]any{"type": "string", "enum": []string{"low", "medium", "high", "native"}},
					"sceneQuality":       map[string]any{"type": "string", "enum": []string{"low", "medium", "high", "ultra"}},
					"themeSettings": map[string]any{
						"type": "object",
						"additionalProperties": map[string]any{
							"anyOf": []map[string]any{
								{"type": "null"},
								{
									"type": "object",
									"properties": map[string]any{
										"dynamic":     map[string]any{"type": "boolean"},
										"interactive": map[string]any{"type": "boolean"},
										"style":       map[string]any{"type": "string", "enum": []string{"off", "soft", "scenic", "immersive"}},
										"chrome":      map[string]any{"type": "integer", "minimum": 20, "maximum": 98},
										"chromeBlur":  map[string]any{"type": "integer", "minimum": 0, "maximum": 24},
										"chatCore":    map[string]any{"type": "integer", "minimum": 80, "maximum": 100},
										"chatEdge":    map[string]any{"type": "integer", "minimum": 20, "maximum": 98},
										"chatFeather": map[string]any{"type": "integer", "minimum": 0, "maximum": 100},
										"ambientBlur": map[string]any{"type": "integer", "minimum": 0, "maximum": 40},
										"edgeReveal":  map[string]any{"type": "integer", "minimum": 0, "maximum": 100},
										"sidePanel":   map[string]any{"type": "integer", "minimum": 65, "maximum": 100},
										"cleanChat":   map[string]any{"type": "boolean"},
									},
								},
							},
						},
					},
					"typography": map[string]any{
						"type": "object",
						"properties": map[string]any{
							"reset":        map[string]any{"type": "boolean"},
							"preset":       map[string]any{"type": "string", "enum": []string{"theme", "modern", "editorial", "compact", "comfort"}},
							"fontSans":     map[string]any{"type": "string", "maxLength": 160},
							"fontMono":     map[string]any{"type": "string", "maxLength": 160},
							"chatFontSize": map[string]any{"type": "integer", "minimum": 0, "maximum": 22},
							"codeFontSize": map[string]any{"type": "integer", "minimum": 0, "maximum": 20},
							"lineHeight":   map[string]any{"type": "number", "minimum": 0, "maximum": 2.0},
							"uiDensity":    map[string]any{"type": "string", "enum": []string{"compact", "standard", "comfortable"}},
						},
					},
					"autoUpdate":   map[string]any{"type": "boolean"},
					"autoRelaunch": map[string]any{"type": "boolean"},
					"modules":      map[string]any{"type": "object", "additionalProperties": map[string]any{"type": "boolean"}},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_sync_themes",
			"description": "Check the theme catalog and return changed scene factories to Studio.",
			"inputSchema": map[string]any{"type": "object", "properties": map[string]any{
				"cursor": map[string]any{"type": "string"},
				"known":  map[string]any{"type": "object", "additionalProperties": map[string]any{"type": "string"}},
			}, "additionalProperties": false},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_get_theme_css",
			"description": "Return compiled Studio token CSS for the requested or active theme.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"theme": map[string]any{"type": "string"},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_doctor",
			"description": "Inspect live Antigravity CDP reachability.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_update_check",
			"description": "Check GitHub releases for an AgyPrism update.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_update_apply",
			"description": "Start downloading and installing an available AgyPrism update.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_update_status",
			"description": "Read current AgyPrism update progress and status.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_rollback",
			"description": "Restore the previous AgyPrism binary backup and refresh plugin metadata.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_open_dir",
			"description": "Open the AgyPrism user configuration directory (or user/themes) in the OS file explorer.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"subdir": map[string]any{
						"type":        "string",
						"enum":        []string{"", "themes"},
						"description": "Optional subdirectory under user/ (e.g. 'themes').",
					},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_create_launcher",
			"description": "Create or refresh the dedicated AgyPrism launcher shortcut with --remote-debugging-port=0 without modifying original shortcuts.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_reveal_launcher",
			"description": "Reveal the generated AgyPrism dedicated launcher shortcut in the OS file manager.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_list_fonts",
			"description": "Scan and return installed system font families on demand.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_export_profile",
			"description": "Export current user configuration snapshot (config.json, custom.css, i18n.override.json) as portable JSON.",
			"inputSchema": emptySchema,
			"_meta":       appOnlyMeta,
		},
		{
			"name":        "studio_import_profile",
			"description": "Validate and import a previously exported AgyPrism profile snapshot JSON.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"snapshot": map[string]any{"type": "object"},
				},
				"required": []string{"snapshot"},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_open_issue",
			"description": "Open AgyPrism GitHub Issues (new pre-filled issue, issue list, or releases) in the default OS browser.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"kind": map[string]any{
						"type":        "string",
						"enum":        []string{"new", "list", "releases"},
						"description": "Target page kind: 'new' (pre-filled diagnostic issue form), 'list' (issues list), or 'releases'.",
					},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_scan_brain_cache",
			"description": "On-demand scan of Antigravity local brain/ and browser_recordings/ disk usage with active session protection.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"inactiveDays": map[string]any{"type": "integer"},
				},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_clean_brain_cache",
			"description": "Move selected non-active Antigravity session cache artifacts (scratch, uploads, recordings, inactive, session) to OS Trash.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"scope":         map[string]any{"type": "string", "enum": []string{"scratch", "uploads", "recordings", "inactive", "session"}},
					"olderThanDays": map[string]any{"type": "integer"},
					"sessionId":     map[string]any{"type": "string"},
				},
				"required": []string{"scope"},
			},
			"_meta": appOnlyMeta,
		},
		{
			"name":        "studio_open_brain_cache_dir",
			"description": "Open Antigravity brain/ cache directory or a specific session directory in the OS file manager.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"sessionId": map[string]any{"type": "string"},
				},
			},
			"_meta": appOnlyMeta,
		},
	}
	return map[string]any{"tools": tools}
}

func structuredToolResult(data any, isError bool, textOverride string) callToolResult {
	txt := textOverride
	if txt == "" {
		if b, err := shared.MarshalNoEscape(data); err == nil {
			txt = string(b)
		} else {
			txt = "{}"
		}
	}
	return callToolResult{
		Content:           []textContent{{Type: "text", Text: txt}},
		StructuredContent: data,
		IsError:           isError,
	}
}

func (s *Server) handleToolsCall(params json.RawMessage) (any, *rpcError, func()) {
	var p struct {
		Name      string          `json:"name"`
		Arguments json.RawMessage `json:"arguments"`
	}
	if err := json.Unmarshal(params, &p); err != nil {
		return nil, &rpcError{Code: -32602, Message: "Invalid params: " + err.Error()}, nil
	}
	api := s.API
	if api == nil {
		return structuredToolResult(map[string]any{"error": "AgyPrism API 未初始化"}, true, ""), nil, nil
	}

	switch p.Name {
	case "open_studio":
		var args struct {
			Tab string `json:"tab"`
		}
		if len(p.Arguments) > 0 {
			_ = json.Unmarshal(p.Arguments, &args)
		}
		tab := "gallery"
		if strings.TrimSpace(args.Tab) == "settings" {
			tab = "settings"
		}
		snap := api.ReadStudioSnapshot()
		payload := map[string]any{
			"tab":        tab,
			"settings":   studioSettingsResult{SettingsView: snap.Settings, Cursor: snap.Cursor},
			"themeCss":   snap.ThemeCSS,
			"previewCss": snap.PreviewCSS,
		}
		// Skip CDP network probe on gallery open; Settings tab fetches doctor lazily when opened.
		if tab == "settings" {
			payload["doctor"] = api.DoctorStatus()
		}
		summary := fmt.Sprintf("AgyPrism Studio opened (theme=%s, tab=%s).", snap.Settings.Config.Theme, tab)
		return structuredToolResult(payload, false, summary), nil, nil

	case "studio_get_settings":
		snap := api.ReadStudioSnapshot()
		res := studioSettingsResult{
			Cursor:       snap.Cursor,
			SettingsView: snap.Settings,
			ThemeCSS:     snap.ThemeCSS,
			PreviewCSS:   snap.PreviewCSS,
		}
		return structuredToolResult(res, false, ""), nil, nil

	case "studio_save_settings":
		var patch pane.SettingsPatch
		if len(p.Arguments) > 0 {
			if err := json.Unmarshal(p.Arguments, &patch); err != nil {
				return structuredToolResult(map[string]any{"error": "无效的请求格式"}, true, ""), nil, nil
			}
		}
		snap, err := api.SaveSettingsSnapshot(patch)
		if err != nil {
			return structuredToolResult(map[string]any{"error": err.Error()}, true, ""), nil, nil
		}
		res := studioSettingsResult{
			Cursor:       snap.Cursor,
			SettingsView: snap.Settings,
			ThemeCSS:     snap.ThemeCSS,
			PreviewCSS:   snap.PreviewCSS,
		}
		return structuredToolResult(res, false, ""), nil, nil

	case "studio_sync_themes":
		var args struct {
			Cursor string            `json:"cursor"`
			Known  map[string]string `json:"known"`
		}
		if len(p.Arguments) > 0 && json.Unmarshal(p.Arguments, &args) != nil {
			return structuredToolResult(map[string]string{"error": "无效的请求格式"}, true, ""), nil, nil
		}
		snap, changed := api.ReadStudioSnapshotSince(args.Cursor)
		if !changed {
			return structuredToolResult(map[string]string{"cursor": snap.Cursor}, false, "unchanged"), nil, nil
		}
		hooks := map[string]string{}
		for _, pack := range snap.Packs {
			m := pack.Manifest
			if !m.HasScene || m.HookRevision == "" || args.Known[m.ID] == m.Source+":"+m.HookRevision {
				continue
			}
			if m.Source == "user" && !snap.Settings.Config.Modules["customJs"] {
				continue
			}
			hooks[m.ID] = pack.HookJS
		}
		// No script source in tool text or in the generic settings endpoint.
		return structuredToolResult(map[string]any{
			"cursor": snap.Cursor, "hooks": hooks, "settings": snap.Settings, "themeCss": snap.ThemeCSS, "previewCss": snap.PreviewCSS,
		}, false, "Studio theme update"), nil, nil
	case "studio_get_theme_css":
		var args struct {
			Theme string `json:"theme"`
		}
		if len(p.Arguments) > 0 {
			_ = json.Unmarshal(p.Arguments, &args)
		}
		resolved, css, revision := api.ReadThemeAsset(args.Theme, "studio")
		return structuredToolResult(map[string]any{"theme": resolved, "css": css, "revision": revision}, false, ""), nil, nil

	case "studio_doctor":
		return structuredToolResult(api.DoctorStatus(), false, ""), nil, nil

	case "studio_update_check":
		if api.Updater == nil {
			return structuredToolResult(map[string]any{"error": "更新服务未启用"}, true, ""), nil, nil
		}
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		api.Updater.CheckAndAutoApply(ctx, api.ReadAutoUpdate())
		st := api.Updater.Status()
		return structuredToolResult(st, false, ""), nil, s.afterUpdateStatus(st)

	case "studio_update_apply":
		if api.Updater == nil {
			return structuredToolResult(map[string]any{"error": "更新服务未启用"}, true, ""), nil, nil
		}
		st := api.Updater.StartApply()
		return structuredToolResult(st, false, ""), nil, s.afterUpdateStatus(st)

	case "studio_update_status":
		if api.Updater == nil {
			return structuredToolResult(updater.Status{Phase: "idle", CurrentVersion: s.version()}, false, ""), nil, nil
		}
		st := api.Updater.Status()
		return structuredToolResult(st, false, ""), nil, s.afterUpdateStatus(st)

	case "studio_rollback":
		if api.Updater == nil {
			return structuredToolResult(map[string]any{"ok": false, "error": "更新服务未启用"}, true, ""), nil, nil
		}
		res, err := api.Updater.Rollback()
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "error": err.Error()}, true, ""), nil, nil
		}
		ver := strings.TrimSpace(res.Version)
		return structuredToolResult(map[string]any{
			"ok":             true,
			"version":        res.Version,
			"prevVersion":    res.PrevVersion,
			"restoredTo":     res.RestoredTo,
			"metadataSynced": res.MetadataSynced,
		}, false, ""), nil, func() { s.scheduleRefreshMCP(ver) }

	case "studio_open_dir":
		var args struct {
			Subdir string `json:"subdir"`
		}
		if len(p.Arguments) > 0 {
			_ = json.Unmarshal(p.Arguments, &args)
		}
		dir, err := api.OpenUserSubdir(args.Subdir)
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "path": dir, "error": err.Error()}, true, ""), nil, nil
		}
		return structuredToolResult(map[string]any{"ok": true, "path": dir}, false, ""), nil, nil

	case "studio_create_launcher":
		p, err := api.CreateLauncher()
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "path": p, "error": err.Error()}, true, ""), nil, nil
		}
		return structuredToolResult(map[string]any{"ok": true, "path": p}, false, ""), nil, nil

	case "studio_reveal_launcher":
		p, err := api.RevealLauncher()
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "path": p, "error": err.Error()}, true, ""), nil, nil
		}
		return structuredToolResult(map[string]any{"ok": true, "path": p}, false, ""), nil, nil

	case "studio_list_fonts":
		return structuredToolResult(pane.ListSystemFonts(), false, ""), nil, nil

	case "studio_export_profile":
		prof, err := api.ExportProfile()
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "error": err.Error()}, true, ""), nil, nil
		}
		return structuredToolResult(map[string]any{"ok": true, "snapshot": prof}, false, ""), nil, nil

	case "studio_import_profile":
		var args struct {
			Snapshot pane.ProfileSnapshot `json:"snapshot"`
		}
		if len(p.Arguments) == 0 || json.Unmarshal(p.Arguments, &args) != nil {
			return structuredToolResult(map[string]any{"ok": false, "error": "无效的快照格式"}, true, ""), nil, nil
		}
		snap, err := api.ImportProfile(args.Snapshot)
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "error": err.Error()}, true, ""), nil, nil
		}
		res := studioSettingsResult{
			Cursor:       snap.Cursor,
			SettingsView: snap.Settings,
			ThemeCSS:     snap.ThemeCSS,
			PreviewCSS:   snap.PreviewCSS,
		}
		return structuredToolResult(res, false, ""), nil, nil

	case "studio_open_issue":
		var args struct {
			Kind string `json:"kind"`
		}
		if len(p.Arguments) > 0 {
			_ = json.Unmarshal(p.Arguments, &args)
		}
		targetURL, err := api.OpenIssuePage(args.Kind)
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "url": targetURL, "error": err.Error()}, true, ""), nil, nil
		}
		return structuredToolResult(map[string]any{"ok": true, "url": targetURL}, false, ""), nil, nil

	case "studio_scan_brain_cache":
		var args struct {
			InactiveDays int `json:"inactiveDays"`
		}
		if len(p.Arguments) > 0 {
			_ = json.Unmarshal(p.Arguments, &args)
		}
		rep, err := api.ScanBrainCache(args.InactiveDays)
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "error": err.Error()}, true, ""), nil, nil
		}
		return structuredToolResult(map[string]any{"ok": true, "report": rep}, false, ""), nil, nil

	case "studio_clean_brain_cache":
		var args struct {
			Scope         string `json:"scope"`
			OlderThanDays int    `json:"olderThanDays"`
			SessionID     string `json:"sessionId"`
		}
		if len(p.Arguments) == 0 || json.Unmarshal(p.Arguments, &args) != nil {
			return structuredToolResult(map[string]any{"ok": false, "error": "无效的清理参数"}, true, ""), nil, nil
		}
		res, err := api.CleanBrainCache(args.Scope, args.OlderThanDays, args.SessionID)
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "error": err.Error()}, true, ""), nil, nil
		}
		return structuredToolResult(map[string]any{"ok": true, "result": res}, false, ""), nil, nil

	case "studio_open_brain_cache_dir":
		var args struct {
			SessionID string `json:"sessionId"`
		}
		if len(p.Arguments) > 0 {
			_ = json.Unmarshal(p.Arguments, &args)
		}
		dir, err := api.OpenBrainCacheDir(args.SessionID)
		if err != nil {
			return structuredToolResult(map[string]any{"ok": false, "path": dir, "error": err.Error()}, true, ""), nil, nil
		}
		return structuredToolResult(map[string]any{"ok": true, "path": dir}, false, ""), nil, nil

	default:
		return nil, &rpcError{Code: -32602, Message: "Unknown tool: " + p.Name}, nil
	}
}
