package metrics

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	ledgerVersion             = 1
	ledgerMaxDays             = 90
	ledgerMaxToolsPerDay      = 50
	ledgerMaxSkillsPerDay     = 60
	ledgerMaxTrackedConvs     = 64
	ledgerMaxTrackedSkillKeys = 256
	ledgerMaxSnapshotTools    = 20
	ledgerMaxSnapshotSkills   = 20
	ledgerFlushDelay          = 30 * time.Second
)

// LedgerModelStats 记录单日内单个模型的累计调用与 Token 消耗指标
type LedgerModelStats struct {
	Calls      int64   `json:"calls"`
	Errors     int64   `json:"errors,omitempty"`
	InTok      float64 `json:"inTok"`
	OutTok     float64 `json:"outTok"`
	ThinkTok   float64 `json:"thinkTok,omitempty"`
	CacheRead  float64 `json:"cacheRead,omitempty"`
	CacheWrite float64 `json:"cacheWrite,omitempty"`
	TTFTSum    float64 `json:"ttftSum,omitempty"`
	TTFTCount  int64   `json:"ttftCount,omitempty"`
	StreamSum  float64 `json:"streamSum,omitempty"`
	StreamOut  float64 `json:"streamOut,omitempty"`
}

// LedgerToolStats 记录单日内单个 MCP 或工具在上下文中的 Token 占用样本
type LedgerToolStats struct {
	Name     string  `json:"name"`
	IsMCP    bool    `json:"isMcp,omitempty"`
	Samples  int64   `json:"samples"`
	TotalTok float64 `json:"totalTok"`
	PeakTok  float64 `json:"peakTok"`
	LastTok  float64 `json:"lastTok"`
}

// LedgerSkillStats 记录单日内单个 Skill 的使用次数与最近触发时间
type LedgerSkillStats struct {
	Name       string `json:"name"`
	Uses       int64  `json:"uses"`
	LastUsedMs int64  `json:"lastUsedMs,omitempty"`
}

// LedgerDay 表示单日（YYYY-MM-DD）的聚合统计
type LedgerDay struct {
	Models map[string]*LedgerModelStats `json:"models,omitempty"`
	Tools  map[string]*LedgerToolStats  `json:"tools,omitempty"`
	Skills map[string]*LedgerSkillStats `json:"skills,omitempty"`
}

// LedgerFile 是持久化到磁盘的日维度聚合账本结构
type LedgerFile struct {
	Version     int                   `json:"version"`
	UpdatedAtMs int64                 `json:"updatedAtMs"`
	Days        map[string]*LedgerDay `json:"days"`
}

// LedgerSummary 是按需查询返回的时间窗口汇总指标
type LedgerSummary struct {
	Calls       int64   `json:"calls"`
	Errors      int64   `json:"errors"`
	InTok       float64 `json:"inTok"`
	OutTok      float64 `json:"outTok"`
	ThinkTok    float64 `json:"thinkTok"`
	CacheRead   float64 `json:"cacheRead"`
	CacheWrite  float64 `json:"cacheWrite"`
	TotalTok    float64 `json:"totalTok"`
	CacheHitPct float64 `json:"cacheHitPct"`
	SavedTok    float64 `json:"savedTok"`
	ActiveDays  int     `json:"activeDays"`
	SkillUses   int64   `json:"skillUses,omitempty"`
}

// LedgerModelRow 是模型维度排行行数据
type LedgerModelRow struct {
	Model       string  `json:"model"`
	Calls       int64   `json:"calls"`
	Errors      int64   `json:"errors"`
	InTok       float64 `json:"inTok"`
	OutTok      float64 `json:"outTok"`
	ThinkTok    float64 `json:"thinkTok"`
	CacheRead   float64 `json:"cacheRead"`
	CacheWrite  float64 `json:"cacheWrite"`
	TotalTok    float64 `json:"totalTok"`
	CacheHitPct float64 `json:"cacheHitPct"`
	AvgTTFT     float64 `json:"avgTtft"`
	AvgTps      float64 `json:"avgTps"`
}

// LedgerToolRow 是 MCP 与工具上下文开销排行行数据
type LedgerToolRow struct {
	Name    string  `json:"name"`
	IsMCP   bool    `json:"isMcp"`
	Samples int64   `json:"samples"`
	AvgTok  float64 `json:"avgTok"`
	PeakTok float64 `json:"peakTok"`
	LastTok float64 `json:"lastTok"`
}

// LedgerSkillRow 是 Skill 使用次数排行行数据
type LedgerSkillRow struct {
	Name       string `json:"name"`
	Uses       int64  `json:"uses"`
	LastUsedMs int64  `json:"lastUsedMs,omitempty"`
}

// SkillUsageEvent 是从会话步骤提取出的单次 Skill 使用事件（用于账本去重与聚合）
type SkillUsageEvent struct {
	StepIdx     int64
	CallID      string
	Name        string
	StartMs     int64
	FromPlanner bool
}

// LedgerDailyPoint 表示单日趋势点
type LedgerDailyPoint struct {
	Date      string  `json:"date"`
	Calls     int64   `json:"calls"`
	InTok     float64 `json:"inTok"`
	OutTok    float64 `json:"outTok"`
	CacheRead float64 `json:"cacheRead"`
	TotalTok  float64 `json:"totalTok"`
}

// LedgerSnapshot 是提供给 Pane/Studio 按需展示的统计快照
type LedgerSnapshot struct {
	Days        int                `json:"days"`
	UpdatedAtMs int64              `json:"updatedAtMs"`
	Summary     LedgerSummary      `json:"summary"`
	Models      []LedgerModelRow   `json:"models"`
	Tools       []LedgerToolRow    `json:"tools"`
	Skills      []LedgerSkillRow   `json:"skills,omitempty"`
	Daily       []LedgerDailyPoint `json:"daily"`
}

// LedgerBrief 是推送给欢迎页概览卡片的紧凑摘要（今日 + 近 30 天，带签名去重）
type LedgerBrief struct {
	UpdatedAtMs int64              `json:"updatedAtMs"`
	Sig         string             `json:"sig"`
	Today       LedgerSummary      `json:"today"`
	Month       LedgerSummary      `json:"month"`
	TopModels   []LedgerModelRow   `json:"topModels,omitempty"`
	MonthModels []LedgerModelRow   `json:"monthModels,omitempty"`
	TopTools    []LedgerToolRow    `json:"topTools,omitempty"`
	MonthTools  []LedgerToolRow    `json:"monthTools,omitempty"`
	TopSkills   []LedgerSkillRow   `json:"topSkills,omitempty"`
	MonthSkills []LedgerSkillRow   `json:"monthSkills,omitempty"`
	Daily30     []LedgerDailyPoint `json:"daily30,omitempty"`
}

type ledgerGenCursor struct {
	counted    bool
	errorCount bool
	ttftCount  bool
	inTok      float64
	outTok     float64
	thinkTok   float64
	cacheRead  float64
	cacheWrite float64
	streamDur  float64
	streamOut  float64
	model      string
}

type ledgerConvCursor struct {
	lastSeen         time.Time
	gens             map[int64]*ledgerGenCursor
	lastBreakdown    string
	skills           map[string]struct{}
	plannerSkillStep map[string]int64
}

// Ledger 维护轻量的本地日维度用量账本与 MCP/工具上下文排行。
// 仅保留有限天数的聚合计数与有限会话游标，并通过防抖定时器异步落盘。
type Ledger struct {
	path string
	now  func() time.Time

	mu         sync.Mutex
	days       map[string]*LedgerDay
	updatedMs  int64
	seen       map[string]*ledgerConvCursor
	dirty      bool
	closed     bool
	flushTimer *time.Timer
	flushDelay time.Duration
}

// NewLedger 创建轻量本地账本；若 path 非空则加载已有聚合文件，损坏时自动回退为空账本。
func NewLedger(path string) *Ledger {
	l := &Ledger{
		path:       strings.TrimSpace(path),
		now:        time.Now,
		days:       make(map[string]*LedgerDay, 8),
		seen:       make(map[string]*ledgerConvCursor, 16),
		flushDelay: ledgerFlushDelay,
	}
	l.loadFromDisk()
	return l
}

func (l *Ledger) loadFromDisk() {
	if l.path == "" {
		return
	}
	raw, err := os.ReadFile(l.path)
	if err != nil || len(raw) == 0 {
		return
	}
	var f LedgerFile
	if err := json.Unmarshal(raw, &f); err != nil {
		return
	}
	if f.Days != nil {
		l.days = f.Days
	}
	l.updatedMs = f.UpdatedAtMs
	l.pruneDaysLocked(l.now())
}

func (l *Ledger) dayKey(t time.Time) string {
	return t.Local().Format("2006-01-02")
}

func (l *Ledger) ensureDayLocked(key string) *LedgerDay {
	d := l.days[key]
	if d == nil {
		d = &LedgerDay{
			Models: make(map[string]*LedgerModelStats, 4),
			Tools:  make(map[string]*LedgerToolStats, 8),
			Skills: make(map[string]*LedgerSkillStats, 4),
		}
		l.days[key] = d
	}
	if d.Models == nil {
		d.Models = make(map[string]*LedgerModelStats, 4)
	}
	if d.Tools == nil {
		d.Tools = make(map[string]*LedgerToolStats, 8)
	}
	if d.Skills == nil {
		d.Skills = make(map[string]*LedgerSkillStats, 4)
	}
	return d
}

func (l *Ledger) pruneDaysLocked(now time.Time) {
	if len(l.days) <= ledgerMaxDays {
		return
	}
	cutoff := now.Local().AddDate(0, 0, -(ledgerMaxDays - 1)).Format("2006-01-02")
	for k := range l.days {
		if k < cutoff {
			delete(l.days, k)
		}
	}
	if len(l.days) <= ledgerMaxDays {
		return
	}
	keys := make([]string, 0, len(l.days))
	for k := range l.days {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for i := 0; i < len(keys)-ledgerMaxDays; i++ {
		delete(l.days, keys[i])
	}
}

func (l *Ledger) evictConvCursorsLocked() {
	if len(l.seen) <= ledgerMaxTrackedConvs {
		return
	}
	var oldestKey string
	var oldestTime time.Time
	for cid, cur := range l.seen {
		if oldestKey == "" || cur.lastSeen.Before(oldestTime) {
			oldestKey = cid
			oldestTime = cur.lastSeen
		}
	}
	if oldestKey != "" {
		delete(l.seen, oldestKey)
	}
}

func (l *Ledger) scheduleFlushLocked() {
	l.dirty = true
	if l.closed || l.path == "" {
		return
	}
	if l.flushTimer != nil {
		return
	}
	delay := l.flushDelay
	if delay <= 0 {
		delay = ledgerFlushDelay
	}
	l.flushTimer = time.AfterFunc(delay, func() {
		l.Flush()
	})
}

// Record 将单个会话的新增生成指标与上下文拆解增量记入当日账本。
func (l *Ledger) Record(cid string, gens []GenItem, breakdown []ContextBreakdownGroup, breakdownTotal float64) {
	l.RecordAll(cid, gens, breakdown, breakdownTotal, nil)
}

// RecordAll 将单个会话的新增生成指标、上下文拆解与 Skill 使用事件记入账本。
func (l *Ledger) RecordAll(cid string, gens []GenItem, breakdown []ContextBreakdownGroup, breakdownTotal float64, skills []SkillUsageEvent) {
	if l == nil || strings.TrimSpace(cid) == "" {
		return
	}
	now := l.now()
	dayKey := l.dayKey(now)

	l.mu.Lock()
	defer l.mu.Unlock()
	if l.closed {
		return
	}

	cur := l.seen[cid]
	if cur == nil {
		cur = &ledgerConvCursor{
			gens: make(map[int64]*ledgerGenCursor, 8),
		}
		l.seen[cid] = cur
		l.evictConvCursorsLocked()
	}
	cur.lastSeen = now

	changed := false
	var day *LedgerDay

	for i := range gens {
		g := &gens[i]
		if g.Ctx <= 0 && g.OutTok <= 0 && g.ErrMsg == "" && !g.APIError {
			continue
		}
		gc := cur.gens[g.Idx]
		if gc == nil {
			gc = &ledgerGenCursor{}
			cur.gens[g.Idx] = gc
		}
		model := strings.TrimSpace(g.ModelName)
		if model == "" {
			model = gc.model
		}
		if model == "" {
			model = "unknown"
		}
		gc.model = model

		dIn := posDelta(g.InTok, gc.inTok)
		dOut := posDelta(g.OutTok, gc.outTok)
		dThink := posDelta(g.ThinkTok, gc.thinkTok)
		dCR := posDelta(g.CacheRead, gc.cacheRead)
		dCW := posDelta(g.CacheWrite, gc.cacheWrite)

		needCall := !gc.counted && (g.Ctx > 0 || g.OutTok > 0)
		needErr := !gc.errorCount && (g.APIError || g.ErrMsg != "")
		needTTFT := !gc.ttftCount && g.TTFT > 0 && g.TTFT < 600
		var dStream, dStreamOut float64
		if g.Stream >= minStreamDurSec && g.OutTok > 0 && g.OutTok/g.Stream <= maxSanityStreamTps {
			dStream = posDelta(g.Stream, gc.streamDur)
			dStreamOut = posDelta(g.OutTok, gc.streamOut)
		}

		if !needCall && !needErr && !needTTFT && dIn == 0 && dOut == 0 && dThink == 0 && dCR == 0 && dCW == 0 && dStream == 0 {
			continue
		}
		if day == nil {
			day = l.ensureDayLocked(dayKey)
		}
		ms := day.Models[model]
		if ms == nil {
			ms = &LedgerModelStats{}
			day.Models[model] = ms
		}
		if needCall {
			ms.Calls++
			gc.counted = true
		}
		if needErr {
			ms.Errors++
			gc.errorCount = true
		}
		if needTTFT {
			ms.TTFTSum += g.TTFT
			ms.TTFTCount++
			gc.ttftCount = true
		}
		if dIn > 0 {
			ms.InTok += dIn
			gc.inTok = g.InTok
		}
		if dOut > 0 {
			ms.OutTok += dOut
			gc.outTok = g.OutTok
		}
		if dThink > 0 {
			ms.ThinkTok += dThink
			gc.thinkTok = g.ThinkTok
		}
		if dCR > 0 {
			ms.CacheRead += dCR
			gc.cacheRead = g.CacheRead
		}
		if dCW > 0 {
			ms.CacheWrite += dCW
			gc.cacheWrite = g.CacheWrite
		}
		if dStream > 0 && dStreamOut > 0 {
			ms.StreamSum += dStream
			ms.StreamOut += dStreamOut
			gc.streamDur = g.Stream
			gc.streamOut = g.OutTok
		}
		changed = true
	}

	// 记录 MCP 与工具上下文占用样本（仅在拆解总量或条目数变化时更新，避免同一轮重复采样）
	if len(breakdown) > 0 && breakdownTotal > 0 {
		sig := breakdownSampleSig(breakdown, breakdownTotal)
		if sig != "" && sig != cur.lastBreakdown {
			cur.lastBreakdown = sig
			if day == nil {
				day = l.ensureDayLocked(dayKey)
			}
			if recordBreakdownTools(day, breakdown) {
				changed = true
			}
		}
	}

	// 记录 Skill 使用次数（按 CallID / StepIdx 去重，避免流式刷新或 planner+执行步重复计数）
	if len(skills) > 0 {
		cutoff := now.Local().AddDate(0, 0, -(ledgerMaxDays - 1)).Format("2006-01-02")
		for _, ev := range skills {
			name := strings.TrimSpace(ev.Name)
			if name == "" {
				continue
			}
			if cur.skills == nil {
				cur.skills = make(map[string]struct{}, 8)
			}
			var key string
			if ev.CallID != "" {
				key = "id:" + ev.CallID + "|" + name
			} else {
				key = "step:" + strconv.FormatInt(ev.StepIdx, 10) + "|" + name
			}
			if _, exists := cur.skills[key]; exists {
				continue
			}
			if len(cur.skills) >= ledgerMaxTrackedSkillKeys {
				break
			}
			cur.skills[key] = struct{}{}

			// 若执行步未携带 CallID，且紧邻的 planner 步已记录过同一 skill，视为同一次触发不再重复计数
			if ev.FromPlanner {
				if cur.plannerSkillStep == nil {
					cur.plannerSkillStep = make(map[string]int64, 4)
				}
				cur.plannerSkillStep[name] = ev.StepIdx
			} else if ev.CallID == "" && cur.plannerSkillStep != nil {
				if pIdx, ok := cur.plannerSkillStep[name]; ok && ev.StepIdx > pIdx && ev.StepIdx-pIdx <= 8 {
					continue
				}
			}

			evDayKey := dayKey
			usedMs := now.UnixMilli()
			if ev.StartMs > 0 {
				usedMs = ev.StartMs
				evDayKey = l.dayKey(time.UnixMilli(ev.StartMs))
				if evDayKey < cutoff {
					continue
				}
			}
			targetDay := day
			if evDayKey != dayKey || targetDay == nil {
				targetDay = l.ensureDayLocked(evDayKey)
				if evDayKey == dayKey {
					day = targetDay
				}
			}
			upsertDaySkill(targetDay, name, usedMs)
			changed = true
		}
	}

	if changed {
		l.updatedMs = now.UnixMilli()
		l.pruneDaysLocked(now)
		l.scheduleFlushLocked()
	}
}

func posDelta(next, prev float64) float64 {
	if math.IsNaN(next) || math.IsInf(next, 0) || next <= prev {
		return 0
	}
	return next - prev
}

func breakdownSampleSig(groups []ContextBreakdownGroup, total float64) string {
	var b strings.Builder
	b.WriteString(toFixed(total, 0))
	for i := range groups {
		g := &groups[i]
		if g.Key != "mcp" && g.Key != "tools" && g.Key != "chat" {
			continue
		}
		b.WriteByte('|')
		b.WriteString(g.Key)
		b.WriteByte(':')
		b.WriteString(toFixed(g.Tokens, 0))
		b.WriteByte('/')
		b.WriteString(toFixed(float64(len(g.Items)), 0))
	}
	return b.String()
}

func recordBreakdownTools(day *LedgerDay, groups []ContextBreakdownGroup) bool {
	recorded := false
	for i := range groups {
		g := &groups[i]
		switch g.Key {
		case "mcp", "tools":
			isGroupMCP := g.Key == "mcp"
			for _, item := range g.Items {
				name := strings.TrimSpace(item.Name)
				if name == "" || item.Tokens <= 0 {
					continue
				}
				isMCP := isGroupMCP || isMCPName(name)
				upsertDayTool(day, name, isMCP, item.Tokens)
				recorded = true
			}
		case "chat":
			for _, item := range g.Items {
				name := strings.TrimSpace(item.Name)
				if item.Tokens <= 0 || !strings.HasPrefix(name, "MCP · ") {
					continue
				}
				clean := strings.TrimSpace(strings.TrimPrefix(name, "MCP · "))
				if clean == "" {
					continue
				}
				upsertDayTool(day, clean, true, item.Tokens)
				recorded = true
			}
		}
	}
	return recorded
}

func upsertDayTool(day *LedgerDay, name string, isMCP bool, tokens float64) {
	key := name
	if _, exists := day.Tools[key]; !exists && len(day.Tools) >= ledgerMaxToolsPerDay {
		key = "other"
		isMCP = false
	}
	st := day.Tools[key]
	if st == nil {
		st = &LedgerToolStats{
			Name:  key,
			IsMCP: isMCP,
		}
		day.Tools[key] = st
	}
	if isMCP {
		st.IsMCP = true
	}
	st.Samples++
	st.TotalTok += tokens
	if tokens > st.PeakTok {
		st.PeakTok = tokens
	}
	st.LastTok = tokens
}

func upsertDaySkill(day *LedgerDay, name string, usedMs int64) {
	key := name
	if _, exists := day.Skills[key]; !exists && len(day.Skills) >= ledgerMaxSkillsPerDay {
		key = "other"
	}
	st := day.Skills[key]
	if st == nil {
		st = &LedgerSkillStats{Name: key}
		day.Skills[key] = st
	}
	st.Uses++
	if usedMs > st.LastUsedMs {
		st.LastUsedMs = usedMs
	}
}

// Snapshot 按需聚合最近 days 天的用量统计与 MCP/工具上下文排行。
func (l *Ledger) Snapshot(days int) *LedgerSnapshot {
	if l == nil {
		return &LedgerSnapshot{Days: normalizeLedgerDays(days)}
	}
	days = normalizeLedgerDays(days)
	now := l.now()
	cutoff := now.Local().AddDate(0, 0, -(days - 1)).Format("2006-01-02")

	l.mu.Lock()
	defer l.mu.Unlock()

	modelAgg := make(map[string]*LedgerModelStats, 8)
	toolAgg := make(map[string]*LedgerToolStats, 16)
	skillAgg := make(map[string]*LedgerSkillStats, 16)
	daily := make([]LedgerDailyPoint, 0, min(days, len(l.days)))
	var summary LedgerSummary

	dayKeys := make([]string, 0, len(l.days))
	for k := range l.days {
		if k >= cutoff {
			dayKeys = append(dayKeys, k)
		}
	}
	sort.Strings(dayKeys)

	for _, dk := range dayKeys {
		d := l.days[dk]
		if d == nil {
			continue
		}
		var dp LedgerDailyPoint
		dp.Date = dk
		dayActive := false

		for model, ms := range d.Models {
			if ms == nil {
				continue
			}
			if ms.Calls > 0 || ms.InTok > 0 || ms.OutTok > 0 || ms.CacheRead > 0 {
				dayActive = true
			}
			dp.Calls += ms.Calls
			dp.InTok += ms.InTok
			dp.OutTok += ms.OutTok
			dp.CacheRead += ms.CacheRead

			agg := modelAgg[model]
			if agg == nil {
				agg = &LedgerModelStats{}
				modelAgg[model] = agg
			}
			agg.Calls += ms.Calls
			agg.Errors += ms.Errors
			agg.InTok += ms.InTok
			agg.OutTok += ms.OutTok
			agg.ThinkTok += ms.ThinkTok
			agg.CacheRead += ms.CacheRead
			agg.CacheWrite += ms.CacheWrite
			agg.TTFTSum += ms.TTFTSum
			agg.TTFTCount += ms.TTFTCount
			agg.StreamSum += ms.StreamSum
			agg.StreamOut += ms.StreamOut

			summary.Calls += ms.Calls
			summary.Errors += ms.Errors
			summary.InTok += ms.InTok
			summary.OutTok += ms.OutTok
			summary.ThinkTok += ms.ThinkTok
			summary.CacheRead += ms.CacheRead
			summary.CacheWrite += ms.CacheWrite
		}

		for name, ts := range d.Tools {
			if ts == nil || ts.Samples <= 0 {
				continue
			}
			agg := toolAgg[name]
			if agg == nil {
				agg = &LedgerToolStats{Name: ts.Name, IsMCP: ts.IsMCP}
				toolAgg[name] = agg
			}
			if ts.IsMCP {
				agg.IsMCP = true
			}
			agg.Samples += ts.Samples
			agg.TotalTok += ts.TotalTok
			if ts.PeakTok > agg.PeakTok {
				agg.PeakTok = ts.PeakTok
			}
			agg.LastTok = ts.LastTok
		}

		for name, ss := range d.Skills {
			if ss == nil || ss.Uses <= 0 {
				continue
			}
			dayActive = true
			agg := skillAgg[name]
			if agg == nil {
				agg = &LedgerSkillStats{Name: ss.Name}
				skillAgg[name] = agg
			}
			agg.Uses += ss.Uses
			if ss.LastUsedMs > agg.LastUsedMs {
				agg.LastUsedMs = ss.LastUsedMs
			}
			summary.SkillUses += ss.Uses
		}

		if dayActive {
			summary.ActiveDays++
			dp.TotalTok = dp.InTok + dp.OutTok + dp.CacheRead
			daily = append(daily, dp)
		}
	}

	promptTotal := summary.InTok + summary.CacheRead + summary.CacheWrite
	summary.TotalTok = promptTotal + summary.OutTok
	summary.CacheHitPct = pctOf(summary.CacheRead, promptTotal)
	summary.SavedTok = summary.CacheRead

	models := make([]LedgerModelRow, 0, len(modelAgg))
	for model, ms := range modelAgg {
		mPrompt := ms.InTok + ms.CacheRead + ms.CacheWrite
		avgTTFT := 0.0
		if ms.TTFTCount > 0 {
			avgTTFT = round2(ms.TTFTSum / float64(ms.TTFTCount))
		}
		avgTps := 0.0
		if ms.StreamSum >= minStreamDurSec && ms.StreamOut > 0 {
			avgTps = round1(ms.StreamOut / ms.StreamSum)
		}
		models = append(models, LedgerModelRow{
			Model:       model,
			Calls:       ms.Calls,
			Errors:      ms.Errors,
			InTok:       ms.InTok,
			OutTok:      ms.OutTok,
			ThinkTok:    ms.ThinkTok,
			CacheRead:   ms.CacheRead,
			CacheWrite:  ms.CacheWrite,
			TotalTok:    mPrompt + ms.OutTok,
			CacheHitPct: pctOf(ms.CacheRead, mPrompt),
			AvgTTFT:     avgTTFT,
			AvgTps:      avgTps,
		})
	}
	sort.Slice(models, func(i, j int) bool {
		if models[i].TotalTok != models[j].TotalTok {
			return models[i].TotalTok > models[j].TotalTok
		}
		return models[i].Model < models[j].Model
	})

	tools := make([]LedgerToolRow, 0, len(toolAgg))
	for _, ts := range toolAgg {
		avgTok := 0.0
		if ts.Samples > 0 {
			avgTok = round1(ts.TotalTok / float64(ts.Samples))
		}
		tools = append(tools, LedgerToolRow{
			Name:    ts.Name,
			IsMCP:   ts.IsMCP,
			Samples: ts.Samples,
			AvgTok:  avgTok,
			PeakTok: ts.PeakTok,
			LastTok: ts.LastTok,
		})
	}
	sort.Slice(tools, func(i, j int) bool {
		if tools[i].PeakTok != tools[j].PeakTok {
			return tools[i].PeakTok > tools[j].PeakTok
		}
		if tools[i].AvgTok != tools[j].AvgTok {
			return tools[i].AvgTok > tools[j].AvgTok
		}
		return tools[i].Name < tools[j].Name
	})
	if len(tools) > ledgerMaxSnapshotTools {
		tools = tools[:ledgerMaxSnapshotTools]
	}

	skills := make([]LedgerSkillRow, 0, len(skillAgg))
	for _, ss := range skillAgg {
		skills = append(skills, LedgerSkillRow{
			Name:       ss.Name,
			Uses:       ss.Uses,
			LastUsedMs: ss.LastUsedMs,
		})
	}
	sort.Slice(skills, func(i, j int) bool {
		if skills[i].Uses != skills[j].Uses {
			return skills[i].Uses > skills[j].Uses
		}
		if skills[i].LastUsedMs != skills[j].LastUsedMs {
			return skills[i].LastUsedMs > skills[j].LastUsedMs
		}
		return skills[i].Name < skills[j].Name
	})
	if len(skills) > ledgerMaxSnapshotSkills {
		skills = skills[:ledgerMaxSnapshotSkills]
	}

	return &LedgerSnapshot{
		Days:        days,
		UpdatedAtMs: l.updatedMs,
		Summary:     summary,
		Models:      models,
		Tools:       tools,
		Skills:      skills,
		Daily:       daily,
	}
}

// Brief 返回欢迎页概览卡片所需的今日与近 30 天统计、模型排名和每日热力点。
func (l *Ledger) Brief() *LedgerBrief {
	if l == nil {
		return nil
	}
	todaySnap := l.Snapshot(1)
	monthSnap := l.Snapshot(30)
	if todaySnap == nil || monthSnap == nil {
		return nil
	}
	topModels := todaySnap.Models
	if len(topModels) > 5 {
		topModels = topModels[:5]
	}
	monthModels := monthSnap.Models
	if len(monthModels) > 5 {
		monthModels = monthModels[:5]
	}
	topTools := todaySnap.Tools
	if len(topTools) > 4 {
		topTools = topTools[:4]
	}
	monthTools := monthSnap.Tools
	if len(monthTools) > 4 {
		monthTools = monthTools[:4]
	}
	topSkills := todaySnap.Skills
	if len(topSkills) > 5 {
		topSkills = topSkills[:5]
	}
	monthSkills := monthSnap.Skills
	if len(monthSkills) > 5 {
		monthSkills = monthSkills[:5]
	}
	sig := toFixed(float64(monthSnap.UpdatedAtMs), 0) + "|" +
		toFixed(float64(todaySnap.Summary.Calls), 0) + "|" +
		toFixed(monthSnap.Summary.TotalTok, 0) + "|" +
		toFixed(float64(len(monthSnap.Daily)), 0) + "|" +
		toFixed(float64(len(monthModels)), 0) + "|" +
		toFixed(float64(todaySnap.Summary.SkillUses), 0) + "|" +
		toFixed(float64(monthSnap.Summary.SkillUses), 0)
	if len(monthTools) > 0 {
		sig += "|" + monthTools[0].Name + ":" + toFixed(monthTools[0].PeakTok, 0)
	}
	if len(monthSkills) > 0 {
		sig += "|" + monthSkills[0].Name + ":" + toFixed(float64(monthSkills[0].Uses), 0)
	}
	return &LedgerBrief{
		UpdatedAtMs: monthSnap.UpdatedAtMs,
		Sig:         sig,
		Today:       todaySnap.Summary,
		Month:       monthSnap.Summary,
		TopModels:   topModels,
		MonthModels: monthModels,
		TopTools:    topTools,
		MonthTools:  monthTools,
		TopSkills:   topSkills,
		MonthSkills: monthSkills,
		Daily30:     monthSnap.Daily,
	}
}

func normalizeLedgerDays(days int) int {
	switch {
	case days <= 1:
		return 1
	case days <= 7:
		return 7
	case days <= 30:
		return 30
	default:
		return ledgerMaxDays
	}
}

// Flush 将未落盘的聚合变更以原子替换方式写入磁盘。
func (l *Ledger) Flush() {
	if l == nil {
		return
	}
	l.mu.Lock()
	if l.flushTimer != nil {
		l.flushTimer.Stop()
		l.flushTimer = nil
	}
	if !l.dirty || l.path == "" {
		l.mu.Unlock()
		return
	}
	payload := LedgerFile{
		Version:     ledgerVersion,
		UpdatedAtMs: l.updatedMs,
		Days:        l.days,
	}
	raw, err := json.Marshal(payload)
	if err == nil {
		l.dirty = false
	}
	path := l.path
	l.mu.Unlock()

	if err != nil {
		return
	}
	_ = writeLedgerAtomic(path, raw)
}

func writeLedgerAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

// Close 停止防抖定时器并确保最后一次变更安全落盘。
func (l *Ledger) Close() {
	if l == nil {
		return
	}
	l.Flush()
	l.mu.Lock()
	l.closed = true
	if l.flushTimer != nil {
		l.flushTimer.Stop()
		l.flushTimer = nil
	}
	l.mu.Unlock()
}
