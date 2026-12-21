package cdp

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
	"github.com/GaoGeng12138/AgyPrism/internal/metrics"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
	"github.com/GaoGeng12138/AgyPrism/internal/skills"
)

const targetDiscoveryInterval = 12500 * time.Millisecond

const hostProbeExpr = `(() => {
              const loc = window.location;
              const isHost = Boolean(
                (loc && loc.protocol === 'vscode-file:') ||
                (window.electronNative && (
                  typeof window.electronNative.setTitleBarOverlay === 'function' ||
                  typeof window.electronNative.getZoomLevel === 'function'
                ))
              );
              return isHost;
            })()`

const watchedCascadeIdsExpr = `(function(){
                if (typeof window.__ag_get_watched_cascade_ids === 'function') {
                  const list = window.__ag_get_watched_cascade_ids();
                  if (Array.isArray(list)) return list;
                }
                const out = [];
                const add = (id) => {
                  const s = String(id || '').trim();
                  if (/^[0-9a-f-]{36}$/i.test(s) && !out.includes(s)) out.push(s);
                };
                if (window.__ag_watched_cascade_id) add(window.__ag_watched_cascade_id);
                const m = window.location.pathname.match(/\/c\/([0-9a-f-]{36})/i);
                if (m) {
                  add(m[1]);
                } else if (!document.querySelector('[data-testid="home-greeting"], [data-testid="home-splash-content"]')) {
                  const el = document.querySelector('[data-testid=conversation-row-sidebar][data-selected=true]');
                  if (el) add(el.getAttribute('data-cascade-id'));
                }
                document.querySelectorAll('[data-testid="side-question-tab-conversation"][data-cascade-id]').forEach((el) => {
                  if (!el.querySelector('[data-testid="side-question-tab-empty"]')) {
                    add(el.getAttribute('data-cascade-id'));
                  }
                });
                return out;
              })()`

const themeModeExpr = `document.documentElement ? (document.documentElement.getAttribute('data-ag-theme-mode') || '') : ''`

func jsonStr(v any) string {
	b, _ := shared.MarshalNoEscape(v)
	return string(b)
}

func TargetOriginKey(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" {
		return shared.TruncRunes(raw, 64)
	}
	return u.Scheme + "://" + u.Host
}

var cidSplitRe = regexp.MustCompile(`[,\s]+`)

func ParseCascadeIDList(raw any) []string {
	out := []string{}
	push := func(v any) {
		s := ""
		switch t := v.(type) {
		case string:
			s = t
		case nil:
		default:
			s = fmt.Sprint(t)
		}
		s = strings.TrimSpace(s)
		if !metrics.IsCascadeID(s) {
			return
		}
		for _, x := range out {
			if x == s {
				return
			}
		}
		out = append(out, s)
	}
	cap6 := func() []string {
		if len(out) > 6 {
			return out[:6]
		}
		return out
	}
	if arr, ok := raw.([]any); ok {
		for _, it := range arr {
			push(it)
		}
		return cap6()
	}
	str, _ := raw.(string)
	str = strings.TrimSpace(str)
	if str == "" {
		return out
	}
	if strings.HasPrefix(str, "[") {
		var arr []any
		if json.Unmarshal([]byte(str), &arr) == nil {
			for _, it := range arr {
				push(it)
			}
			return cap6()
		}
	}
	for _, part := range cidSplitRe.Split(str, -1) {
		push(part)
	}
	return cap6()
}

type targetMeta struct {
	parentID string
	channel  string
	portFile string
}

type skippedTarget struct {
	origin   string
	channel  string
	portFile string
}

type endpointKey struct {
	channel  string
	portFile string
}

func endpointKeyOf(ep bundle.Endpoint) endpointKey {
	return endpointKey{channel: ep.Channel, portFile: ep.PortFile}
}

func endpointConfigured(channel, portFile string, endpoints []bundle.Endpoint) bool {
	for _, ep := range endpoints {
		if ep.Channel == channel && ep.PortFile == portFile {
			return true
		}
	}
	return false
}

func makeEndpointKeys(endpoints []bundle.Endpoint) []endpointKey {
	keys := make([]endpointKey, len(endpoints))
	for i, ep := range endpoints {
		keys[i] = endpointKeyOf(ep)
	}
	return keys
}

func expectedPatchVersion(patchVersion string, enabled bool) string {
	if !enabled {
		return patchVersion + "-disabled"
	}
	return patchVersion
}

func isAllowedTargetURL(rawURL string, isSwarm bool, allowedOrigins []string) bool {
	if rawURL == "" || strings.HasPrefix(rawURL, "devtools://") {
		return false
	}
	if isSwarm && !strings.HasPrefix(rawURL, "plugin://swarm--") {
		return false
	}
	return shared.IsAllowedOrigin(rawURL, allowedOrigins)
}

type pushedSession struct {
	sig          string
	retryUntilMs float64
}

type Manager struct {
	bundle     *bundle.Controller
	runOnce    bool
	safeMode   bool
	LogTrim       func()
	Relauncher    *RelaunchController
	OnPatchConfig func(rawJSON string) error

	mu              sync.Mutex
	attached        map[string]*target
	fallbackBackoff map[int]time.Time
	skipped         map[string]skippedTarget
	meta            map[string]targetMeta
	themeModes      map[string]string

	syncMu             sync.Mutex
	tick               int
	lastDiscovery      time.Time
	lastEndpoints      []endpointKey
	hasLastEndpoints   bool
	lastCacheMode      string
	lastManualCtxLim   float64
	lastFallbackCtxLim float64
	hasLastMetricsCfg  bool

	metrics *metrics.Source
	skills  *skills.Manager

	subMu     sync.Mutex
	subSeq    int
	listeners map[int]chan string

	updateAvailable atomic.Bool
}

const idleHeartbeatInterval = 45 * time.Second

func NewManager(b *bundle.Controller, ls *metrics.LSClient, runOnce, safeMode bool) *Manager {
	m := &Manager{
		bundle:          b,
		runOnce:         runOnce,
		safeMode:        safeMode,
		attached:        map[string]*target{},
		fallbackBackoff: map[int]time.Time{},
		skipped:         map[string]skippedTarget{},
		meta:            map[string]targetMeta{},
		themeModes:      map[string]string{},
		listeners:       map[int]chan string{},
	}
	if !runOnce && ls != nil {
		m.metrics = metrics.NewSource(ls, m.onConversationChanged)
		m.metrics.Logf = func(format string, args ...any) { fmt.Printf(format+"\n", args...) }
		if b != nil && b.UserDir() != "" {
			ledgerPath := filepath.Join(filepath.Dir(b.UserDir()), "state", "usage-ledger.json")
			m.metrics.SetLedger(metrics.NewLedger(ledgerPath))
		}
	}
	return m
}

func (m *Manager) MetricsPayload(cid string) (*metrics.Payload, bool) {
	if m.metrics == nil || cid == "" {
		return nil, false
	}
	cfg := m.bundle.Config()
	rc := metrics.ReaderConfig{
		ManualContextLimit:   cfg.ManualContextLimit,
		FallbackContextLimit: cfg.FallbackContextLimit,
		TelemetryCacheMode:   cfg.TelemetryCacheMode,
	}
	return m.metrics.Payload(cid, rc)
}

// LedgerSnapshot 返回本地聚合用量账本快照，供 Pane 按需查询。
func (m *Manager) LedgerSnapshot(days int) *metrics.LedgerSnapshot {
	if m == nil || m.metrics == nil {
		return &metrics.LedgerSnapshot{Days: days}
	}
	return m.metrics.LedgerSnapshot(days)
}

// SetSkillManager 绑定 Skill 健康度管理器，用于向主界面推送解析异常并响应修复/定位操作。
func (m *Manager) SetSkillManager(sm *skills.Manager) {
	if m == nil {
		return
	}
	m.mu.Lock()
	m.skills = sm
	m.mu.Unlock()
}

// BroadcastSkillHealth 将最新 Skill 健康度快照推送到所有已挂载的主界面目标。
func (m *Manager) BroadcastSkillHealth() {
	if m == nil {
		return
	}
	for _, t := range m.snapshot() {
		if t.isSwarm || !t.confirmed() {
			continue
		}
		go func(tgt *target) {
			tgt.opMu.Lock()
			defer tgt.opMu.Unlock()
			tgt.syncSkillHealth(false)
		}(t)
	}
}

func (m *Manager) WatchPaneCid(cid string) {
	if m.metrics == nil {
		return
	}
	if cid == "" {
		m.metrics.SetWatched("pane-once", nil)
		return
	}
	m.metrics.SetWatched("pane-once", []string{cid})
}

func (m *Manager) SetPaneWatched(cids []string) {
	if m.metrics == nil {
		return
	}
	m.metrics.SetWatched("pane", cids)
}

func (m *Manager) SubscribeMetrics() (<-chan string, func()) {
	ch := make(chan string, 16)
	m.subMu.Lock()
	m.subSeq++
	id := m.subSeq
	m.listeners[id] = ch
	m.subMu.Unlock()
	return ch, func() {
		m.subMu.Lock()
		delete(m.listeners, id)
		m.subMu.Unlock()
	}
}

func (m *Manager) notifyListeners(cid string) {
	m.subMu.Lock()
	for _, ch := range m.listeners {
		select {
		case ch <- cid:
		default:
			// Coalesce overflow into a wildcard refresh so the final turn-complete payload is never lost.
			select {
			case <-ch:
			default:
			}
			select {
			case ch <- "*":
			default:
			}
		}
	}
	m.subMu.Unlock()
}

func (m *Manager) watchConversations(id string, cids []string) {
	if m.metrics != nil {
		m.metrics.SetWatched(id, cids)
	}
}

func (m *Manager) onConversationChanged(cid string) {
	m.notifyListeners(cid)
	for _, t := range m.snapshot() {
		if t.isSwarm || !t.confirmed() || !t.shouldWakeForConversation(cid) {
			continue
		}
		select {
		case t.metricsWake <- struct{}{}:
		default:
		}
	}
}

func (m *Manager) resolveParentThemeMode(targetID, channel string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	cur := targetID
	for depth := 0; depth < 6 && cur != ""; depth++ {
		pid := m.meta[cur].parentID
		if pid != "" {
			if mode, ok := m.themeModes[pid]; ok {
				return mode
			}
		}
		cur = pid
	}
	for id, mode := range m.themeModes {
		meta, ok := m.meta[id]
		if channel == "" || !ok || meta.channel == "" || meta.channel == channel {
			return mode
		}
	}
	return ""
}

func (m *Manager) relayThemeModeToChildIframes(parentID, channel, mode string) {
	if mode != "dark" && mode != "light" {
		return
	}
	m.mu.Lock()
	var list []*target
	for _, t := range m.attached {
		list = append(list, t)
	}
	m.mu.Unlock()
	for _, t := range list {
		t.mu.Lock()
		ok := t.isSwarm && t.hostConfirmed
		epCh := t.endpoint.Channel
		pid := t.parentID
		t.mu.Unlock()
		if !ok {
			continue
		}
		if channel != "" && epCh != "" && epCh != channel {
			continue
		}
		if parentID != "" && pid != "" && pid != parentID {
			if resolved := m.resolveParentThemeMode(t.id, epCh); resolved != "" && resolved != mode {
				continue
			}
		}
		t.opMu.Lock()
		t.send("Runtime.evaluate", map[string]any{
			"expression":    fmt.Sprintf("window.__ag_host_theme_mode = %s; if (typeof window.__ag_set_host_theme_mode === 'function') window.__ag_set_host_theme_mode(%s);", jsonStr(mode), jsonStr(mode)),
			"returnByValue": false,
		})
		t.updateSwarmModeScript(mode)
		t.opMu.Unlock()
	}
}

type target struct {
	m       *Manager
	id      string
	title   string
	isSwarm bool
	conn    *Conn

	opMu           sync.Mutex
	lastDockUpdate string // guarded by opMu, advance only on renderer acknowledgement

	mu            sync.Mutex
	endpoint      bundle.Endpoint
	parentID      string
	hostConfirmed bool
	currentURL    string
	initialDone   bool
	navTimer      *time.Timer

	activeCids        []string
	pendingReqCids    []string
	hasPendingReqCids bool
	metricsWake       chan struct{}
	metricsDone       chan struct{}
	doneOnce          sync.Once
	lastWatchedCids   []string
	lastEmptyProbe    time.Time
	pushed            map[string]pushedSession
	lastQuotaSig      string
	lastLedgerSig     string
	lastSkillSig      string
	evalScriptID      string
	modeScriptID      string
	loadedThemes      map[string]bool
	lastActivity      time.Time
}

func (t *target) hasLoadedTheme(id string) bool {
	if id == "" {
		return false
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.loadedThemes[id]
}

func (t *target) setLoadedThemes(activeID string) {
	t.mu.Lock()
	t.loadedThemes = map[string]bool{}
	if activeID != "" {
		t.loadedThemes[activeID] = true
	}
	t.mu.Unlock()
}

func (t *target) markThemeLoaded(id string) {
	if id == "" {
		return
	}
	t.mu.Lock()
	if t.loadedThemes == nil {
		t.loadedThemes = map[string]bool{}
	}
	t.loadedThemes[id] = true
	t.mu.Unlock()
}

// shouldWakeForConversation 判断某会话变更是否需要唤醒当前窗口：
// 1) 该窗口正在展示此会话（需刷新会话遥测与账本）；
// 2) 该窗口当前无活跃会话（停留在欢迎页，需实时同步全局用量账本）。
func (t *target) shouldWakeForConversation(cid string) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if len(t.activeCids) == 0 {
		return true
	}
	for _, a := range t.activeCids {
		if a == cid {
			return true
		}
	}
	return false
}

func (t *target) setActiveCids(cids []string) {
	t.mu.Lock()
	t.activeCids = cids
	t.mu.Unlock()
}

func isHandledCDPEvent(method string) bool {
	switch method {
	case "Runtime.bindingCalled", "Page.frameNavigated", "Page.loadEventFired", "Page.domContentEventFired":
		return true
	}
	return false
}

func (t *target) ep() bundle.Endpoint {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.endpoint
}

func (t *target) confirmed() bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.hostConfirmed
}

func (t *target) getConn() *Conn {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.conn
}

func (t *target) send(method string, params any) *Message {
	c := t.getConn()
	if c == nil {
		return nil
	}
	return c.Send(method, params)
}

func (t *target) buildSwarmScript() string {
	script := t.m.bundle.SwarmScript()
	ep := t.ep()
	if mode := t.m.resolveParentThemeMode(t.id, ep.Channel); mode != "" {
		return "window.__ag_host_theme_mode = " + jsonStr(mode) + ";\n" + script
	}
	return script
}

func (t *target) buildNewDocScript() string {
	if t.isSwarm {
		return t.buildSwarmScript()
	}
	return t.m.bundle.NewDocShim()
}

func (t *target) pushThemeChunk(themeID string) bool {
	if themeID == "" || !t.confirmed() {
		return false
	}
	var chunk string
	var ok bool
	if t.isSwarm {
		chunk, ok = t.m.bundle.ThemeTokenChunkJS(themeID)
	} else {
		chunk, ok = t.m.bundle.ThemeChunkJS(themeID)
	}
	if !ok {
		return false
	}
	res := t.send("Runtime.evaluate", map[string]any{"expression": chunk, "returnByValue": true})
	if res == nil || res.Error != nil {
		return false
	}
	if _, hasEx := res.ExceptionText(); hasEx {
		return false
	}
	if loaded, _ := res.EvalValue().(bool); loaded {
		t.markThemeLoaded(themeID)
		return true
	}
	return false
}

func (t *target) verifyHostCheck() (isHost bool, responded bool) {
	if t.isSwarm {
		return true, true
	}
	res := t.send("Runtime.evaluate", map[string]any{"expression": hostProbeExpr, "returnByValue": true})
	if res == nil {
		return false, false
	}
	v, _ := res.EvalValue().(bool)
	return v, true
}

func (t *target) verifyHost() bool {
	ok, _ := t.verifyHostCheck()
	return ok
}

func (t *target) removeNewDocScriptsLocked() {
	if t.evalScriptID != "" {
		t.send("Page.removeScriptToEvaluateOnNewDocument", map[string]any{"identifier": t.evalScriptID})
		t.evalScriptID = ""
	}
	if t.modeScriptID != "" {
		t.send("Page.removeScriptToEvaluateOnNewDocument", map[string]any{"identifier": t.modeScriptID})
		t.modeScriptID = ""
	}
}

func (t *target) revokeAndStopNav() {
	t.mu.Lock()
	t.hostConfirmed = false
	if t.navTimer != nil {
		t.navTimer.Stop()
		t.navTimer = nil
	}
	t.mu.Unlock()
}

func (t *target) stopMetricsLoop() {
	t.doneOnce.Do(func() {
		if t.metricsDone != nil {
			close(t.metricsDone)
		}
	})
}

func (t *target) detachFromManager(recordSkipped bool, skippedURL string) bool {
	detached := false
	ep := t.ep()
	t.m.mu.Lock()
	if recordSkipped {
		t.m.skipped[t.id] = skippedTarget{
			origin:   TargetOriginKey(skippedURL),
			channel:  ep.Channel,
			portFile: ep.PortFile,
		}
	}
	if cur, ok := t.m.attached[t.id]; ok && cur == t {
		delete(t.m.attached, t.id)
		delete(t.m.themeModes, t.id)
		detached = true
	}
	t.m.mu.Unlock()
	return detached
}

func (t *target) cleanupAndClose() {
	t.revokeAndStopNav()
	t.opMu.Lock()
	t.removeNewDocScriptsLocked()
	t.opMu.Unlock()
	t.stopMetricsLoop()
	t.close()
}

func (t *target) cleanupAndCloseLocked(recordSkipped bool, skippedURL string) {
	t.revokeAndStopNav()
	t.removeNewDocScriptsLocked()
	if t.detachFromManager(recordSkipped, skippedURL) {
		t.m.watchConversations(t.id, nil)
	}
	t.stopMetricsLoop()
	t.close()
}

func (t *target) updateNewDocScript() {
	if !t.confirmed() {
		return
	}
	cfg := t.m.bundle.Config()
	if !cfg.Enabled {
		t.removeNewDocScriptsLocked()
		return
	}
	if t.evalScriptID != "" {
		t.send("Page.removeScriptToEvaluateOnNewDocument", map[string]any{"identifier": t.evalScriptID})
		t.evalScriptID = ""
	}
	src := t.buildNewDocScript()
	if src == "" {
		return
	}
	res := t.send("Page.addScriptToEvaluateOnNewDocument", map[string]any{"source": src})
	if res != nil && len(res.Result) > 0 {
		var r struct {
			Identifier string `json:"identifier"`
		}
		if json.Unmarshal(res.Result, &r) == nil && r.Identifier != "" {
			t.evalScriptID = r.Identifier
		}
	}
}

func (t *target) updateSwarmModeScript(mode string) {
	if !t.isSwarm || !t.confirmed() || (mode != "dark" && mode != "light") || !t.m.bundle.Config().Enabled {
		return
	}
	if t.modeScriptID != "" {
		t.send("Page.removeScriptToEvaluateOnNewDocument", map[string]any{"identifier": t.modeScriptID})
		t.modeScriptID = ""
	}
	src := fmt.Sprintf("window.__ag_host_theme_mode = %s; if (typeof window.__ag_set_host_theme_mode === 'function') window.__ag_set_host_theme_mode(%s);", jsonStr(mode), jsonStr(mode))
	res := t.send("Page.addScriptToEvaluateOnNewDocument", map[string]any{"source": src})
	if res != nil && len(res.Result) > 0 {
		var r struct {
			Identifier string `json:"identifier"`
		}
		if json.Unmarshal(res.Result, &r) == nil && r.Identifier != "" {
			t.modeScriptID = r.Identifier
		}
	}
}

func (t *target) inject() bool {
	if !t.confirmed() {
		return false
	}
	var cfg bundle.ActiveConfig
	var script, patchVersion, dockUpdate string
	if t.isSwarm {
		cfg, patchVersion = t.m.bundle.ConfigAndVersion(true)
		script = t.buildSwarmScript()
	} else {
		host := t.m.bundle.HostInjection(t.m.runOnce)
		cfg, patchVersion, script, dockUpdate = host.Config, host.Version, host.Script, host.DockUpdateJS
	}
	res := t.send("Runtime.evaluate", map[string]any{"expression": script, "returnByValue": true})
	if res == nil {
		return false
	}
	if res.Error != nil {
		fmt.Fprintf(os.Stderr, "[Daemon] Injection error on %s: %s\n", t.id, res.Error.Message)
		return false
	}
	if text, ok := res.ExceptionText(); ok {
		fmt.Fprintf(os.Stderr, "[Daemon] Injection failed on %s: %s\n", t.id, text)
		return false
	}
	t.lastDockUpdate = dockUpdate
	if cfg.Enabled && cfg.ModuleOn("theme") {
		t.setLoadedThemes(cfg.Theme)
	} else {
		t.setLoadedThemes("")
	}
	kind := "target"
	if t.isSwarm {
		kind = "swarm iframe"
	}
	fmt.Printf("[Daemon] Injected (%s) into %s %s [%s]\n", patchVersion, kind, t.id, t.ep().Channel)
	if !t.isSwarm {
		t.syncUpdateBadge(t.m.updateAvailable.Load())
	}
	t.lastActivity = time.Now()
	return true
}

func (t *target) syncUpdateBadge(avail bool) {
	if t.isSwarm || !t.confirmed() {
		return
	}
	val := "false"
	if avail {
		val = "true"
	}
	expr := "((v)=>{window.__ag_update_available=v;window.__ag_set_update_available&&window.__ag_set_update_available(v);})(" + val + ")"
	_ = t.send("Runtime.evaluate", map[string]any{"expression": expr, "returnByValue": true})
}

// SetUpdateAvailable 同步插件侧边栏更新红点状态到所有已确认的宿主页面。
func (m *Manager) SetUpdateAvailable(avail bool) {
	if m == nil || m.updateAvailable.Swap(avail) == avail {
		return
	}
	for _, t := range m.snapshot() {
		if t.isSwarm || !t.confirmed() {
			continue
		}
		go func(t *target) {
			t.opMu.Lock()
			t.syncUpdateBadge(avail)
			t.opMu.Unlock()
		}(t)
	}
}

// Update the revision lookup even for inactive themes. The renderer only
// notifies visible Dock frames when their selected theme actually changed.
func (t *target) updateDock(script string) {
	if script == "" || t.isSwarm || !t.confirmed() || t.lastDockUpdate == script {
		return
	}
	res := t.send("Runtime.evaluate", map[string]any{"expression": script, "returnByValue": true})
	if res != nil && res.Error == nil && res.EvalValue() == true {
		t.lastDockUpdate = script
	}
}

func (t *target) applyPrefs(cfg bundle.ActiveConfig) {
	if !t.confirmed() {
		return
	}
	if cfg.Enabled && cfg.ModuleOn("theme") && cfg.Theme != "" && !t.hasLoadedTheme(cfg.Theme) {
		t.pushThemeChunk(cfg.Theme)
	}
	prefs := map[string]any{"theme": cfg.Theme, "typography": cfg.Typography}
	if !t.isSwarm {
		prefs["telemetryLayout"] = cfg.TelemetryLayout
		prefs["telemetryCacheMode"] = cfg.TelemetryCacheMode
		prefs["dynamicBackground"] = cfg.DynamicBackground
		prefs["sceneResolution"] = cfg.SceneResolution
		prefs["sceneQuality"] = cfg.SceneQuality
		prefs["themeSettings"] = cfg.ThemeSettings
		prefs["privacyMode"] = cfg.PrivacyMode
		prefs["taskNotifySound"] = cfg.TaskNotifySound
		prefs["taskNotifyDesktop"] = cfg.TaskNotifyDesktop
		prefs["sendEffect"] = cfg.SendEffect
		prefs["introAnimation"] = cfg.IntroAnimation
		prefs["adaptivePower"] = cfg.AdaptivePower
		prefs["autoTheme"] = cfg.AutoTheme
		prefs["prompts"] = cfg.Prompts
	}
	b, _ := shared.MarshalNoEscape(prefs)
	expr := "((p)=>{window.__ag_apply_scene_prefs&&window.__ag_apply_scene_prefs(p);})(" + string(b) + ")"
	if !t.isSwarm {
		expr = "((p)=>{window.__ag_last_daemon_hb=Date.now();window.__ag_apply_prefs&&window.__ag_apply_prefs(p);window.__ag_apply_scene_prefs&&window.__ag_apply_scene_prefs(p);})(" + string(b) + ")"
	}
	t.send("Runtime.evaluate", map[string]any{
		"expression":    expr,
		"returnByValue": false,
	})
	t.lastActivity = time.Now()
}

func (t *target) pingHeartbeatIfQuiet(now time.Time) {
	if t.isSwarm || !t.confirmed() || now.Sub(t.lastActivity) < idleHeartbeatInterval {
		return
	}
	t.send("Runtime.evaluate", map[string]any{
		"expression":    "window.__ag_last_daemon_hb=Date.now()",
		"returnByValue": false,
	})
	t.lastActivity = now
}

func (t *target) pruneSessions() {
	for cid := range t.pushed {
		found := false
		for _, a := range t.activeCids {
			if a == cid {
				found = true
				break
			}
		}
		if !found {
			delete(t.pushed, cid)
		}
	}
}

func (t *target) pushPayload(p *metrics.Payload, full bool) {
	var b []byte
	var err error
	if full {
		b, err = p.RawJSON()
	} else {
		b, err = p.RawHostJSON()
	}
	if err != nil {
		b, _ = shared.MarshalNoEscape(p)
	}
	t.send("Runtime.evaluate", map[string]any{
		"expression":    "(window.__ag_last_daemon_hb = Date.now(), window.__ag_render_metrics && window.__ag_render_metrics(" + string(b) + "))",
		"returnByValue": false,
	})
	t.lastActivity = time.Now()
}

func (t *target) syncMetrics(force bool) {
	t.syncMetricsOpts(force, force)
}

func (t *target) syncModelQuotas(forcePush bool) {
	if t.m == nil || t.m.metrics == nil {
		return
	}
	snap := t.m.metrics.ModelQuotas()
	if snap == nil || len(snap.Models) == 0 {
		return
	}
	if !forcePush && snap.Sig == t.lastQuotaSig {
		return
	}
	b, err := shared.MarshalNoEscape(snap)
	if err != nil {
		return
	}
	t.send("Runtime.evaluate", map[string]any{
		"expression":    "(window.__ag_last_daemon_hb = Date.now(), window.__ag_set_model_quotas && window.__ag_set_model_quotas(" + string(b) + "))",
		"returnByValue": false,
	})
	t.lastQuotaSig = snap.Sig
	t.lastActivity = time.Now()
}

func (t *target) syncLedgerBrief(forcePush bool) {
	if t.m == nil || t.m.metrics == nil {
		return
	}
	brief := t.m.metrics.LedgerBrief()
	if brief == nil {
		return
	}
	if !forcePush && brief.Sig == t.lastLedgerSig {
		return
	}
	b, err := shared.MarshalNoEscape(brief)
	if err != nil {
		return
	}
	t.send("Runtime.evaluate", map[string]any{
		"expression":    "(window.__ag_set_ledger_brief && window.__ag_set_ledger_brief(" + string(b) + "))",
		"returnByValue": false,
	})
	t.lastLedgerSig = brief.Sig
	t.lastActivity = time.Now()
}

func (t *target) syncSkillHealth(forcePush bool) {
	if t.isSwarm || !t.confirmed() || t.m == nil {
		return
	}
	t.m.mu.Lock()
	sm := t.m.skills
	t.m.mu.Unlock()
	if sm == nil {
		return
	}
	cfg := t.m.bundle.Config()
	if !cfg.Enabled || !cfg.ModuleOn("skillHealth") {
		if !forcePush && t.lastSkillSig == "off" {
			return
		}
		t.send("Runtime.evaluate", map[string]any{
			"expression":    `(window.__ag_set_skill_health && window.__ag_set_skill_health({"sig":"off","failedCount":0,"items":[]}))`,
			"returnByValue": false,
		})
		t.lastSkillSig = "off"
		t.lastActivity = time.Now()
		return
	}
	snap := sm.Snapshot()
	if snap == nil {
		return
	}
	if !forcePush && snap.Sig == t.lastSkillSig {
		return
	}
	b, err := shared.MarshalNoEscape(snap)
	if err != nil {
		return
	}
	t.send("Runtime.evaluate", map[string]any{
		"expression":    "(window.__ag_set_skill_health && window.__ag_set_skill_health(" + string(b) + "))",
		"returnByValue": false,
	})
	t.lastSkillSig = snap.Sig
	t.lastActivity = time.Now()
}

func (t *target) syncMetricsOpts(probeCids, forcePush bool) {
	if t.isSwarm || !t.confirmed() {
		return
	}
	t.syncSkillHealth(forcePush)
	cfg := t.m.bundle.Config()
	if !cfg.ModuleOn("metrics") || !cfg.Enabled || t.m.metrics == nil {
		if len(t.lastWatchedCids) > 0 {
			t.lastWatchedCids = nil
			t.m.watchConversations(t.id, nil)
		}
		return
	}
	t.syncModelQuotas(forcePush)
	t.syncLedgerBrief(forcePush)
	now := time.Now()
	if probeCids || (len(t.activeCids) == 0 && (t.lastEmptyProbe.IsZero() || now.Sub(t.lastEmptyProbe) >= 15*time.Second)) {
		res := t.send("Runtime.evaluate", map[string]any{"expression": watchedCascadeIdsExpr, "returnByValue": true})
		t.setActiveCids(ParseCascadeIDList(res.EvalValue()))
		if len(t.activeCids) == 0 {
			t.lastEmptyProbe = now
		} else {
			t.lastEmptyProbe = time.Time{}
		}
		t.pruneSessions()
	}
	if !slices.Equal(t.activeCids, t.lastWatchedCids) {
		t.lastWatchedCids = slices.Clone(t.activeCids)
		t.m.watchConversations(t.id, t.activeCids)
	}
	if len(t.activeCids) == 0 {
		return
	}
	rc := metrics.ReaderConfig{
		ManualContextLimit:   cfg.ManualContextLimit,
		FallbackContextLimit: cfg.FallbackContextLimit,
		TelemetryCacheMode:   cfg.TelemetryCacheMode,
	}
	fullHostPayload := cfg.HasCustomJS
	nowMs := float64(now.UnixMilli())
	for _, cid := range t.activeCids {
		p, ok := t.m.metrics.Payload(cid, rc)
		if !ok {
			continue
		}
		prev, seen := t.pushed[cid]
		retryExpired := prev.retryUntilMs > 0 && nowMs >= prev.retryUntilMs
		if seen && !forcePush && !retryExpired && p.Sig == prev.sig {
			continue
		}
		retryUntil := 0.0
		if p.Status != nil {
			retryUntil = p.Status.RetryUntilMs
		}
		t.pushPayload(p, fullHostPayload)
		t.pushed[cid] = pushedSession{sig: p.Sig, retryUntilMs: retryUntil}
	}
}

func (t *target) checkAndInject() bool {
	if !t.confirmed() {
		return false
	}
	cfg, patchVersion := t.m.bundle.ConfigAndVersion(t.isSwarm)
	expectedVersion := expectedPatchVersion(patchVersion, cfg.Enabled)
	expr := `((() => { const _now = Date.now(), _stale = !window.__ag_last_daemon_hb || _now - window.__ag_last_daemon_hb > 30000; window.__ag_last_daemon_hb = _now; if (_stale && !document.hidden && window.__ag_refresh_wait_ui) window.__ag_refresh_wait_ui(); return window.__ag_patch_version === ` +
		jsonStr(expectedVersion) + " && (" + jsonStr(!cfg.Enabled) +
		` || (window.__ag_body_ready === true && (window.__ag_style_ready === true || !!document.getElementById("agyprism-style")))); })())`
	res := t.send("Runtime.evaluate", map[string]any{"expression": expr, "returnByValue": true})
	if res == nil || res.Error != nil {
		return false
	}
	t.lastActivity = time.Now()
	if v, _ := res.EvalValue().(bool); !v {
		if !t.inject() {
			return false
		}
		t.syncMetrics(true)
		return true
	}
	return false
}

func (t *target) handshake() bool {
	t.opMu.Lock()
	defer t.opMu.Unlock()
	if isHost, responded := t.verifyHostCheck(); !isHost {
		t.mu.Lock()
		curURL := t.currentURL
		t.mu.Unlock()
		t.cleanupAndCloseLocked(responded, curURL)
		return false
	}
	t.mu.Lock()
	t.hostConfirmed = true
	ch := t.endpoint.Channel
	t.mu.Unlock()
	kind := "target"
	if t.isSwarm {
		kind = "swarm iframe"
	}
	title := t.title
	if title == "" {
		title = "Untitled"
	}
	fmt.Printf("[Daemon] Attached %s: %s (%s) [%s]\n", kind, t.id, title, ch)
	if t.m.runOnce {
		ok := t.inject()
		t.mu.Lock()
		t.initialDone = true
		t.mu.Unlock()
		return ok
	}
	t.send("Page.enable", nil)
	if !t.isSwarm {
		t.send("Runtime.enable", nil)
		t.send("Runtime.addBinding", map[string]any{"name": "__agRequestMetrics"})
		t.send("Runtime.addBinding", map[string]any{"name": "__agSyncHostThemeMode"})
		t.send("Runtime.addBinding", map[string]any{"name": "__agRequestTheme"})
		t.send("Runtime.addBinding", map[string]any{"name": "__agRequestBoot"})
		t.send("Runtime.addBinding", map[string]any{"name": "__agLeasePing"})
		t.send("Runtime.addBinding", map[string]any{"name": "__agSkillAction"})
		t.send("Runtime.addBinding", map[string]any{"name": "__agNotifyDesktop"})
		t.send("Runtime.addBinding", map[string]any{"name": "__agPatchConfig"})
	}
	ok := t.inject()
	t.updateNewDocScript()
	if !t.confirmed() {
		return false
	}
	if !t.isSwarm {
		res := t.send("Runtime.evaluate", map[string]any{"expression": themeModeExpr, "returnByValue": true})
		mode, _ := res.EvalValue().(string)
		mode = strings.TrimSpace(mode)
		if mode == "dark" || mode == "light" {
			t.m.mu.Lock()
			if cur, exists := t.m.attached[t.id]; exists && cur == t {
				t.m.themeModes[t.id] = mode
			}
			t.m.mu.Unlock()
		}
	}
	t.syncMetricsOpts(true, false)
	t.mu.Lock()
	t.initialDone = true
	t.mu.Unlock()
	return ok
}

func (t *target) handleEvent(msg *Message) {
	if msg.Method == "Runtime.bindingCalled" {
		if !t.confirmed() {
			return
		}
		var p struct {
			Name    string `json:"name"`
			Payload string `json:"payload"`
		}
		if json.Unmarshal(msg.Params, &p) != nil {
			return
		}
		switch p.Name {
		case "__agRequestMetrics":
			cids := ParseCascadeIDList(p.Payload)
			t.mu.Lock()
			t.pendingReqCids = cids
			t.hasPendingReqCids = true
			t.mu.Unlock()
			select {
			case t.metricsWake <- struct{}{}:
			default:
			}
		case "__agSyncHostThemeMode":
			mode := strings.TrimSpace(p.Payload)
			if mode == "dark" || mode == "light" {
				t.m.mu.Lock()
				prev := t.m.themeModes[t.id]
				t.m.themeModes[t.id] = mode
				t.m.mu.Unlock()
				if prev != mode {
					go t.m.relayThemeModeToChildIframes(t.id, t.ep().Channel, mode)
				}
			}
		case "__agRequestTheme":
			themeID := strings.TrimSpace(p.Payload)
			if themeID != "" {
				go func(reqTheme string) {
					t.opMu.Lock()
					defer t.opMu.Unlock()
					if t.pushThemeChunk(reqTheme) {
						t.lastActivity = time.Now()
					}
				}(themeID)
			}
		case "__agRequestBoot":
			go func() {
				t.opMu.Lock()
				defer t.opMu.Unlock()
				if !t.confirmed() {
					return
				}
				t.mu.Lock()
				curURL := t.currentURL
				t.mu.Unlock()
				cfg := t.m.bundle.Config()
				if curURL != "" && !isAllowedTargetURL(curURL, t.isSwarm, cfg.AllowedOrigins) {
					t.cleanupAndCloseLocked(false, "")
					return
				}
				if !t.isSwarm && !t.verifyHost() {
					return
				}
				if t.inject() {
					t.syncMetrics(true)
				}
			}()
		case "__agLeasePing":
			go func() {
				t.opMu.Lock()
				defer t.opMu.Unlock()
				if !t.confirmed() {
					return
				}
				t.send("Runtime.evaluate", map[string]any{
					"expression":    "window.__ag_lease_ack=Date.now();window.__ag_last_daemon_hb=window.__ag_lease_ack",
					"returnByValue": false,
				})
				t.lastActivity = time.Now()
			}()
		case "__agSkillAction":
			rawPayload := p.Payload
			go func() {
				t.m.mu.Lock()
				sm := t.m.skills
				t.m.mu.Unlock()
				if sm == nil {
					return
				}
				var req skills.ActionRequest
				if err := json.Unmarshal([]byte(rawPayload), &req); err != nil {
					return
				}
				res := sm.HandleAction(req)
				b, err := shared.MarshalNoEscape(res)
				if err != nil {
					return
				}
				t.opMu.Lock()
				if t.confirmed() {
					t.send("Runtime.evaluate", map[string]any{
						"expression":    "(window.__ag_on_skill_action_result && window.__ag_on_skill_action_result(" + string(b) + "))",
						"returnByValue": false,
					})
					if res.Snapshot != nil {
						t.lastSkillSig = res.Snapshot.Sig
					}
					t.lastActivity = time.Now()
				}
				t.opMu.Unlock()
			}()
		case "__agNotifyDesktop":
			rawPayload := p.Payload
			go func() {
				var req struct {
					Kind  string `json:"kind"`
					Title string `json:"title"`
					Body  string `json:"body"`
					Force bool   `json:"force"`
				}
				if err := json.Unmarshal([]byte(rawPayload), &req); err != nil {
					return
				}
				if req.Force {
					shared.SendTestDesktopNotification(req.Title, req.Body)
				} else {
					shared.SendDesktopNotification(req.Title, req.Body, req.Kind)
				}
			}()
		case "__agPatchConfig":
			rawPayload := p.Payload
			go func() {
				fn := t.m.OnPatchConfig
				if fn == nil {
					return
				}
				_ = fn(rawPayload)
			}()
		}
		return
	}
	switch msg.Method {
	case "Page.frameNavigated", "Page.loadEventFired", "Page.domContentEventFired":
		var p struct {
			Frame *struct {
				ParentID string `json:"parentId"`
				URL      string `json:"url"`
			} `json:"frame"`
		}
		if msg.Method == "Page.frameNavigated" {
			if len(msg.Params) == 0 {
				fmt.Fprintf(os.Stderr, "[Daemon] Ignoring malformed Page.frameNavigated on %s: empty params\n", t.id)
				return
			}
			if err := json.Unmarshal(msg.Params, &p); err != nil {
				fmt.Fprintf(os.Stderr, "[Daemon] Ignoring malformed Page.frameNavigated on %s: %v\n", t.id, err)
				return
			}
			if p.Frame == nil {
				fmt.Fprintf(os.Stderr, "[Daemon] Ignoring malformed Page.frameNavigated on %s: missing frame\n", t.id)
				return
			}
			if p.Frame.ParentID != "" {
				return
			}
			if p.Frame.URL != "" {
				navURL := p.Frame.URL
				t.mu.Lock()
				t.currentURL = navURL
				t.mu.Unlock()
				cfg := t.m.bundle.Config()
				if !isAllowedTargetURL(navURL, t.isSwarm, cfg.AllowedOrigins) {
					t.revokeAndStopNav()
					detached := t.detachFromManager(false, "")
					go func(wasDetached bool) {
						if wasDetached {
							t.m.watchConversations(t.id, nil)
						}
						t.cleanupAndClose()
					}(detached)
					return
				}
			}
		} else if len(msg.Params) > 0 {
			if err := json.Unmarshal(msg.Params, &p); err != nil {
				fmt.Fprintf(os.Stderr, "[Daemon] Ignoring malformed %s on %s: %v\n", msg.Method, t.id, err)
				return
			}
			if p.Frame != nil && p.Frame.ParentID != "" {
				return
			}
		}
		t.mu.Lock()
		done := t.initialDone
		confirmed := t.hostConfirmed
		t.mu.Unlock()
		if !done || !confirmed {
			return
		}
		if t.isSwarm && msg.Method == "Page.frameNavigated" {
			cfg := t.m.bundle.Config()
			if cfg.Enabled && cfg.ModuleOn("theme") {
				t.setLoadedThemes(cfg.Theme)
			} else {
				t.setLoadedThemes("")
			}
		}
		t.mu.Lock()
		if !t.hostConfirmed {
			t.mu.Unlock()
			return
		}
		if t.navTimer != nil {
			t.navTimer.Stop()
		}
		t.navTimer = time.AfterFunc(120*time.Millisecond, func() {
			t.mu.Lock()
			t.navTimer = nil
			confirmed := t.hostConfirmed
			t.mu.Unlock()
			if !confirmed {
				return
			}
			t.opMu.Lock()
			defer t.opMu.Unlock()
			if !t.confirmed() {
				return
			}
			t.mu.Lock()
			curURL := t.currentURL
			t.mu.Unlock()
			cfg := t.m.bundle.Config()
			if curURL != "" && !isAllowedTargetURL(curURL, t.isSwarm, cfg.AllowedOrigins) {
				t.cleanupAndCloseLocked(false, "")
				return
			}
			if !t.isSwarm {
				if isHost, responded := t.verifyHostCheck(); !isHost {
					t.cleanupAndCloseLocked(responded, curURL)
					return
				}
			}
			t.checkAndInject()
		})
		t.mu.Unlock()
	}
}

func (t *target) onClose() {
	t.mu.Lock()
	if t.navTimer != nil {
		t.navTimer.Stop()
		t.navTimer = nil
	}
	t.conn = nil
	t.mu.Unlock()
	t.stopMetricsLoop()
	detached := false
	t.m.mu.Lock()
	if cur, ok := t.m.attached[t.id]; ok && cur == t {
		delete(t.m.attached, t.id)
		delete(t.m.themeModes, t.id)
		detached = true
	}
	t.m.mu.Unlock()
	if detached {
		t.m.watchConversations(t.id, nil)
	}
}

func (m *Manager) attach(ct shared.CdpTarget, ep bundle.Endpoint) bool {
	if ct.WebSocketDebuggerURL == "" {
		return false
	}
	t := &target{
		m:            m,
		id:           ct.ID,
		title:        ct.Title,
		isSwarm:      ct.Type == "iframe" && strings.HasPrefix(ct.URL, "plugin://swarm--"),
		endpoint:     ep,
		parentID:     ct.ParentID,
		currentURL:   ct.URL,
		pushed:       map[string]pushedSession{},
		loadedThemes: map[string]bool{},
		metricsWake:  make(chan struct{}, 1),
		metricsDone:  make(chan struct{}),
	}
	t.hostConfirmed = t.isSwarm
	m.mu.Lock()
	m.attached[t.id] = t
	m.mu.Unlock()

	result := make(chan bool, 1)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		conn, err := DialWithFilter(ctx, ct.WebSocketDebuggerURL, isHandledCDPEvent)
		cancel()
		if err != nil {
			t.onClose()
			result <- false
			return
		}
		t.mu.Lock()
		t.conn = conn
		t.mu.Unlock()
		m.mu.Lock()
		cur, still := m.attached[t.id]
		m.mu.Unlock()
		if !still || cur != t {
			conn.Close()
			t.doneOnce.Do(func() { close(t.metricsDone) })
			result <- false
			return
		}
		if !t.isSwarm && !m.runOnce {
			go func() {
				for {
					select {
					case <-t.metricsDone:
						return
					case <-t.metricsWake:
						t.opMu.Lock()
						t.mu.Lock()
						hasReq := t.hasPendingReqCids
						reqCids := t.pendingReqCids
						t.hasPendingReqCids = false
						t.pendingReqCids = nil
						if hasReq {
							t.activeCids = reqCids
						}
						t.mu.Unlock()
						if hasReq {
							t.pruneSessions()
							if len(reqCids) > 0 {
								t.lastEmptyProbe = time.Time{}
								t.syncMetricsOpts(false, true)
							} else {
								// 前端明确报告切回欢迎页（无活跃会话），记录探针时间戳避免短时重复探针，
								// 同时释放旧会话监听并立即推送最新全局账本与模型额度。
								t.lastEmptyProbe = time.Now()
								if len(t.lastWatchedCids) > 0 {
									t.lastWatchedCids = nil
									t.m.watchConversations(t.id, nil)
								}
								if t.m != nil && t.m.metrics != nil && t.m.bundle != nil {
									cfg := t.m.bundle.Config()
									if cfg.Enabled && cfg.ModuleOn("metrics") {
										t.syncModelQuotas(false)
										t.syncLedgerBrief(true)
									}
								}
							}
						} else {
							t.syncMetricsOpts(false, false)
						}
						t.opMu.Unlock()
					}
				}
			}()
		}
		go func() {
			for msg := range conn.Events() {
				t.handleEvent(msg)
			}
			t.onClose()
		}()
		result <- t.handshake()
	}()
	// Allow Dial (3s) plus sequential cold-boot handshake RPCs without aborting prematurely.
	timer := time.NewTimer(10 * time.Second)
	defer timer.Stop()
	select {
	case ok := <-result:
		return ok
	case <-timer.C:
		return false
	}
}

func (t *target) close() {
	if c := t.getConn(); c != nil {
		c.Close()
	}
}

func (m *Manager) snapshot() []*target {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]*target, 0, len(m.attached))
	for _, t := range m.attached {
		out = append(out, t)
	}
	return out
}

func (m *Manager) AttachedCount() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.attached)
}

func (m *Manager) hasUnconfiguredAttached(endpoints []bundle.Endpoint) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, t := range m.attached {
		ep := t.ep()
		if !endpointConfigured(ep.Channel, ep.PortFile, endpoints) {
			return true
		}
	}
	return false
}

func (m *Manager) Sync() {
	if !m.syncMu.TryLock() {
		return
	}
	defer m.syncMu.Unlock()
	m.tick = (m.tick + 1) % 6000
	if m.tick%24 == 1 && m.LogTrim != nil {
		m.LogTrim()
	}
	changes := m.bundle.RebuildDiff()
	structuralChanged := changes.Host || changes.Swarm
	dockUpdate := m.bundle.DockUpdateJS()
	cfg := m.bundle.Config()
	if !cfg.Enabled || !cfg.ModuleOn("theme") {
		dockUpdate = ""
	}
	curEndpoints := makeEndpointKeys(cfg.Endpoints)
	endpointsChanged := m.hasLastEndpoints && !slices.Equal(m.lastEndpoints, curEndpoints)
	m.lastEndpoints = curEndpoints
	m.hasLastEndpoints = true
	metricsCfgChanged := m.hasLastMetricsCfg && (m.lastCacheMode != cfg.TelemetryCacheMode ||
		m.lastManualCtxLim != cfg.ManualContextLimit ||
		m.lastFallbackCtxLim != cfg.FallbackContextLimit)
	m.lastCacheMode = cfg.TelemetryCacheMode
	m.lastManualCtxLim = cfg.ManualContextLimit
	m.lastFallbackCtxLim = cfg.FallbackContextLimit
	m.hasLastMetricsCfg = true
	if !cfg.Enabled {
		m.mu.Lock()
		m.themeModes = map[string]string{}
		m.mu.Unlock()
	}
	if structuralChanged || metricsCfgChanged {
		m.notifyListeners("*")
	}
	now := time.Now()
	discover := m.runOnce || structuralChanged || endpointsChanged || m.hasUnconfiguredAttached(cfg.Endpoints) || m.AttachedCount() == 0 || now.Sub(m.lastDiscovery) >= targetDiscoveryInterval

	if !discover {
		snaps := m.snapshot()
		var wg sync.WaitGroup
		for _, t := range snaps {
			if !t.confirmed() {
				continue
			}
			wg.Add(1)
			go func(t *target) {
				defer wg.Done()
				t.opMu.Lock()
				t.updateDock(dockUpdate)
				if changes.Preferences {
					t.applyPrefs(cfg)
					t.updateNewDocScript()
				}
				t.syncMetricsOpts(false, metricsCfgChanged)
				t.pingHeartbeatIfQuiet(now)
				t.opMu.Unlock()
			}(t)
		}
		wg.Wait()
		return
	}

	m.lastDiscovery = now
	activeIDs := map[string]bool{}
	seenRaw := map[string]bool{}
	respondedEndpoints := map[endpointKey]bool{}
	type item struct {
		page shared.CdpTarget
		ep   bundle.Endpoint
	}
	var pendingPages, pendingIframes []item
	probed := map[int]bool{}

	for _, ep := range cfg.Endpoints {
		port := shared.ReadPortFromFile(ep.PortFile)
		var targets []shared.CdpTarget
		if port > 0 && !probed[port] {
			probed[port] = true
			targets = shared.FetchTargetsFromPort(port, 0)
		}
		if len(targets) == 0 && ep.ChannelInstalled && ep.FallbackPort > 0 && !probed[ep.FallbackPort] &&
			(m.runOnce || !now.Before(m.fallbackBackoff[ep.FallbackPort])) {
			probed[ep.FallbackPort] = true
			targets = shared.FetchTargetsFromPort(ep.FallbackPort, 0)
			if len(targets) == 0 {
				m.fallbackBackoff[ep.FallbackPort] = now.Add(60 * time.Second)
			} else {
				delete(m.fallbackBackoff, ep.FallbackPort)
			}
		}
		if len(targets) == 0 {
			continue
		}
		respondedEndpoints[endpointKeyOf(ep)] = true
		m.mu.Lock()
		for _, tg := range targets {
			if tg.ID == "" {
				continue
			}
			seenRaw[tg.ID] = true
			m.meta[tg.ID] = targetMeta{parentID: tg.ParentID, channel: ep.Channel, portFile: ep.PortFile}
			if sk, ok := m.skipped[tg.ID]; ok && (sk.channel != ep.Channel || sk.portFile != ep.PortFile || !shared.IsAllowedOrigin(tg.URL, cfg.AllowedOrigins) || TargetOriginKey(tg.URL) != sk.origin) {
				delete(m.skipped, tg.ID)
			}
		}
		for _, tg := range targets {
			isPage := tg.Type == "page" || (tg.Type == "iframe" && strings.HasPrefix(tg.URL, "plugin://swarm--"))
			if !isPage || tg.WebSocketDebuggerURL == "" || strings.HasPrefix(tg.URL, "devtools://") ||
				!shared.IsAllowedOrigin(tg.URL, cfg.AllowedOrigins) || strings.Contains(tg.Title, "Launchpad") {
				continue
			}
			if sk, ok := m.skipped[tg.ID]; ok && sk.origin == TargetOriginKey(tg.URL) && sk.channel == ep.Channel && sk.portFile == ep.PortFile {
				continue
			}
			activeIDs[tg.ID] = true
			if tg.Type == "iframe" {
				pendingIframes = append(pendingIframes, item{tg, ep})
			} else {
				pendingPages = append(pendingPages, item{tg, ep})
			}
		}
		m.mu.Unlock()
	}

	syncBatch := func(items []item) {
		var wg sync.WaitGroup
		for _, it := range items {
			m.mu.Lock()
			t, exists := m.attached[it.page.ID]
			m.mu.Unlock()
			if !exists {
				wg.Add(1)
				go func(it item) {
					defer wg.Done()
					m.attach(it.page, it.ep)
				}(it)
				continue
			}
			t.mu.Lock()
			t.endpoint = it.ep
			if it.page.ParentID != "" {
				t.parentID = it.page.ParentID
			}
			if it.page.URL != "" {
				t.currentURL = it.page.URL
			}
			confirmed := t.hostConfirmed
			t.mu.Unlock()
			if confirmed {
				wg.Add(1)
				go func(t *target) {
					defer wg.Done()
					t.opMu.Lock()
					if changes.Preferences || (t.isSwarm && changes.Swarm) || (!t.isSwarm && changes.Host) {
						t.updateNewDocScript()
					}
					// Verify patch version every discovery tick so the live sidecar self-heals if another process or reload overwrote the page.
					injected := t.checkAndInject()
					if !injected {
						t.updateDock(dockUpdate)
						if changes.Preferences {
							t.applyPrefs(cfg)
						}
						t.syncMetricsOpts(false, metricsCfgChanged)
					}
					t.pingHeartbeatIfQuiet(now)
					t.opMu.Unlock()
				}(t)
			}
		}
		wg.Wait()
	}
	syncBatch(pendingPages)
	syncBatch(pendingIframes)

	var toDetach []*target
	var detachedIDs []string
	m.mu.Lock()
	for id, t := range m.attached {
		ep := t.ep()
		key := endpointKeyOf(ep)
		if !endpointConfigured(ep.Channel, ep.PortFile, cfg.Endpoints) || (!activeIDs[id] && respondedEndpoints[key]) {
			delete(m.attached, id)
			delete(m.themeModes, id)
			detachedIDs = append(detachedIDs, id)
			toDetach = append(toDetach, t)
		}
	}
	for id, sk := range m.skipped {
		key := endpointKey{channel: sk.channel, portFile: sk.portFile}
		if !endpointConfigured(sk.channel, sk.portFile, cfg.Endpoints) || (!seenRaw[id] && respondedEndpoints[key]) {
			delete(m.skipped, id)
		}
	}
	for id, meta := range m.meta {
		key := endpointKey{channel: meta.channel, portFile: meta.portFile}
		if !endpointConfigured(meta.channel, meta.portFile, cfg.Endpoints) || (!seenRaw[id] && respondedEndpoints[key]) {
			delete(m.meta, id)
		}
	}
	if len(seenRaw) == 0 && len(m.attached) == 0 {
		m.meta = map[string]targetMeta{}
	}
	m.mu.Unlock()
	for _, id := range detachedIDs {
		m.watchConversations(id, nil)
	}
	if len(toDetach) > 0 {
		var wg sync.WaitGroup
		for _, t := range toDetach {
			wg.Add(1)
			go func(t *target) {
				defer wg.Done()
				t.cleanupAndClose()
			}(t)
		}
		wg.Wait()
	}
	if m.Relauncher != nil && m.AttachedCount() == 0 && len(respondedEndpoints) == 0 {
		m.Relauncher.MaybeAutoRelaunch(cfg, m.safeMode, m.runOnce)
	}
}

// TeardownAll removes new-document shims and restores injected UI across attached targets within timeout.
func (m *Manager) TeardownAll(timeout time.Duration) {
	if timeout <= 0 {
		timeout = 1500 * time.Millisecond
	}
	snaps := m.snapshot()
	teardownJS := m.bundle.TeardownScript()
	var expr string
	if teardownJS != "" {
		expr = "if(typeof window.__ag_teardown_all==='function'){window.__ag_teardown_all();}else{" + teardownJS + "}"
	} else {
		expr = "if(typeof window.__ag_teardown_all==='function'){window.__ag_teardown_all();}"
	}
	done := make(chan struct{})
	go func() {
		var wg sync.WaitGroup
		for _, t := range snaps {
			if !t.confirmed() {
				continue
			}
			wg.Add(1)
			go func(t *target) {
				defer wg.Done()
				t.opMu.Lock()
				defer t.opMu.Unlock()
				t.removeNewDocScriptsLocked()
				t.send("Runtime.evaluate", map[string]any{
					"expression":    expr,
					"returnByValue": false,
				})
			}(t)
		}
		wg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(timeout):
	}
	m.CloseAll()
}

func (m *Manager) CloseAll() {
	m.mu.Lock()
	list := m.attached
	m.attached = map[string]*target{}
	m.themeModes = map[string]string{}
	m.mu.Unlock()
	if m.metrics != nil {
		m.metrics.Close()
	}
	for _, t := range list {
		t.close()
	}
}
