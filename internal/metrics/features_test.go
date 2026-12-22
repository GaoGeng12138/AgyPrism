package metrics

import (
	"path/filepath"
	"testing"
	"time"
)

func TestLedgerIncrementalAggregationAndPersistence(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "usage-ledger.json")

	baseTime := time.Date(2026, 12, 16, 10, 0, 0, 0, time.Local)
	l := NewLedger(path)
	l.now = func() time.Time { return baseTime }
	l.flushDelay = 10 * time.Millisecond

	bd := []ContextBreakdownGroup{
		{
			Key:    "mcp",
			Label:  "MCP",
			Tokens: 4800,
			Items: []ContextBreakdownItem{
				{Name: "mcp_github_search", Tokens: 3200},
				{Name: "mcp_figma_read", Tokens: 1600},
			},
		},
		{
			Key:    "tools",
			Label:  "工具",
			Tokens: 1200,
			Items: []ContextBreakdownItem{
				{Name: "read_file", Tokens: 1200},
			},
		},
	}

	// 第一次记录流式中间态
	l.Record("conv-1", []GenItem{
		{
			Idx:       0,
			ModelName: "Gemini 4 Neon",
			InTok:     1000,
			CacheRead: 4000,
			OutTok:    200,
			TTFT:      1.2,
			Stream:    2.0,
		},
	}, bd, 6000)

	// 第二次同一 genIdx 增长（不应重复计 calls，只累加增量 Token）
	l.Record("conv-1", []GenItem{
		{
			Idx:       0,
			ModelName: "Gemini 4 Neon",
			InTok:     1000,
			CacheRead: 4000,
			OutTok:    500,
			TTFT:      1.2,
			Stream:    5.0,
		},
	}, bd, 6000)

	snap := l.Snapshot(7)
	if snap.Summary.Calls != 1 {
		t.Fatalf("expected 1 call, got %d", snap.Summary.Calls)
	}
	if snap.Summary.OutTok != 500 || snap.Summary.CacheRead != 4000 {
		t.Fatalf("unexpected token totals: out=%v cacheRead=%v", snap.Summary.OutTok, snap.Summary.CacheRead)
	}
	if len(snap.Models) != 1 || snap.Models[0].Model != "Gemini 4 Neon" {
		t.Fatalf("unexpected models: %+v", snap.Models)
	}
	if len(snap.Tools) < 2 || snap.Tools[0].Name != "mcp_github_search" || !snap.Tools[0].IsMCP || snap.Tools[0].PeakTok != 3200 {
		t.Fatalf("unexpected tool ranking: %+v", snap.Tools)
	}

	// 关闭刷盘并重新加载验证持久化
	l.Close()
	reloaded := NewLedger(path)
	reloaded.now = func() time.Time { return baseTime }
	snap2 := reloaded.Snapshot(7)
	if snap2.Summary.Calls != 1 || snap2.Summary.OutTok != 500 {
		t.Fatalf("expected persisted ledger data, got %+v", snap2.Summary)
	}
	reloaded.Close()
}

func TestQuotaBurnRateAndRefillDetection(t *testing.T) {
	s := NewSource(nil, nil)
	t0 := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	resetAt := t0.Add(4 * time.Hour).Format(time.RFC3339)

	f1 := 0.80
	m1 := []ModelQuota{{Label: "Gemini 4 Neon", Model: "gemini-4-neon", RemainingFraction: &f1, ResetTime: resetAt}}
	s.enrichQuotaBurnRatesLocked(t0, m1)
	if m1[0].BurnRatePerHour != nil {
		t.Fatalf("first sample should not produce burn rate")
	}

	// 30 分钟掉了 30%（即 60%/h），剩余 50% 预计 50 分钟耗尽，早于 3.5h 后重置
	f2 := 0.50
	m2 := []ModelQuota{{Label: "Gemini 4 Neon", Model: "gemini-4-neon", RemainingFraction: &f2, ResetTime: resetAt}}
	s.enrichQuotaBurnRatesLocked(t0.Add(30*time.Minute), m2)
	if m2[0].BurnRatePerHour == nil || *m2[0].BurnRatePerHour < 59 || *m2[0].BurnRatePerHour > 61 {
		t.Fatalf("expected ~60%%/h burn rate, got %+v", m2[0].BurnRatePerHour)
	}
	if !m2[0].WillDepleteEarly {
		t.Fatalf("expected WillDepleteEarly=true")
	}

	// 降到 2% 后回满至 100% 应触发 JustRefilled
	fLow := 0.02
	s.enrichQuotaBurnRatesLocked(t0.Add(50*time.Minute), []ModelQuota{{Label: "Gemini 4 Neon", Model: "gemini-4-neon", RemainingFraction: &fLow, ResetTime: resetAt}})
	fFull := 1.0
	mRefill := []ModelQuota{{Label: "Gemini 4 Neon", Model: "gemini-4-neon", RemainingFraction: &fFull, ResetTime: resetAt}}
	s.enrichQuotaBurnRatesLocked(t0.Add(55*time.Minute), mRefill)
	if !mRefill[0].JustRefilled {
		t.Fatalf("expected JustRefilled=true after 2%% -> 100%% recovery")
	}
}

func TestBuildHealthViewCacheMissAndErrors(t *testing.T) {
	// 连续两次高上下文未命中缓存且切换了模型
	valid := []GenItem{
		{Idx: 0, ModelName: "Model A", Ctx: 8000, CacheRead: 6000, TTFT: 1.5},
		{Idx: 1, ModelName: "Model B", Ctx: 8500, CacheRead: 0, TTFT: 2.0},
		{Idx: 2, ModelName: "Model B", Ctx: 9000, CacheRead: 0, TTFT: 2.2},
	}
	h := buildHealthView(valid, valid, false)
	if h.Level != "warn" || !h.CacheMissAlert || h.CacheDropStreak != 2 {
		t.Fatalf("expected cache miss warn, got %+v", h)
	}

	// 近期 2 次 API 重试应升级为 bad
	allWithErr := append(append([]GenItem{}, valid...),
		GenItem{Idx: 3, APIError: true, ErrMsg: "429"},
		GenItem{Idx: 4, APIError: true, ErrMsg: "503"},
	)
	hBad := buildHealthView(valid, allWithErr, false)
	if hBad.Level != "bad" || hBad.RecentErrors != 2 {
		t.Fatalf("expected bad health on repeated API errors, got %+v", hBad)
	}
}

func TestWireStepSkillExtraction(t *testing.T) {
	// 1. read_file 读取 Windows 路径 SKILL.md
	var s1 wireStep
	s1.Type = "CORTEX_STEP_TYPE_GENERIC"
	s1.Metadata.ToolCall = &wireToolCall{
		ID:            "call-1",
		Name:          "read_file",
		ArgumentsJSON: `{"Path":"C:\\Users\\alice\\.gemini\\config\\skills\\code-optimizer\\SKILL.md"}`,
	}
	info1 := s1.toStepInfo(0)
	if len(info1.Skills) != 1 || info1.Skills[0].Name != "code-optimizer" || info1.Skills[0].CallID != "call-1" || info1.Skills[0].FromPlanner {
		t.Fatalf("unexpected skill hit for read_file: %+v", info1.Skills)
	}

	// 2. viewFile URI 读取插件 skill
	var s2 wireStep
	s2.Type = "CORTEX_STEP_TYPE_VIEW_FILE"
	s2.ViewFile = &wireFileTarget{
		AbsolutePathURI: "file:///C:/Users/alice/.gemini/config/plugins/agyprism/skills/agyprism/SKILL.md",
	}
	info2 := s2.toStepInfo(0)
	if len(info2.Skills) != 1 || info2.Skills[0].Name != "agyprism" {
		t.Fatalf("unexpected skill hit for viewFile: %+v", info2.Skills)
	}

	// 3. 搜索类工具即使参数包含 SKILL.md 也不应误计
	var s3 wireStep
	s3.Type = "CORTEX_STEP_TYPE_GENERIC"
	s3.Metadata.ToolCall = &wireToolCall{
		ID:            "call-3",
		Name:          "mcp_agy-fast_fast_batch_search",
		ArgumentsJSON: `{"queries":[{"type":"regex","pattern":"SKILL\\.md"}]}`,
	}
	info3 := s3.toStepInfo(0)
	if len(info3.Skills) != 0 {
		t.Fatalf("search tool should not be counted as skill usage: %+v", info3.Skills)
	}

	// 4. 普通文件读取不应命中
	var s4 wireStep
	s4.Type = "CORTEX_STEP_TYPE_GENERIC"
	s4.Metadata.ToolCall = &wireToolCall{
		ID:            "call-4",
		Name:          "read_file",
		ArgumentsJSON: `{"Path":"C:\\Project\\AgyPrism\\README.md"}`,
	}
	info4 := s4.toStepInfo(0)
	if info4.Skills != nil {
		t.Fatalf("ordinary file read should produce nil skills, got %+v", info4.Skills)
	}

	// 5. 显式 skill 工具
	var s5 wireStep
	s5.Type = "CORTEX_STEP_TYPE_GENERIC"
	s5.Metadata.ToolCall = &wireToolCall{
		ID:            "call-5",
		Name:          "load_skill",
		ArgumentsJSON: `{"skill":"frontend-design"}`,
	}
	info5 := s5.toStepInfo(0)
	if len(info5.Skills) != 1 || info5.Skills[0].Name != "frontend-design" {
		t.Fatalf("unexpected explicit skill hit: %+v", info5.Skills)
	}
}

func TestLedgerSkillUsageAggregationDedupAndPersistence(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "usage-ledger.json")

	baseTime := time.Date(2026, 12, 21, 10, 0, 0, 0, time.Local)
	l := NewLedger(path)
	l.now = func() time.Time { return baseTime }
	l.flushDelay = 10 * time.Millisecond

	t1 := baseTime.UnixMilli()
	t2 := baseTime.Add(2 * time.Minute).UnixMilli()
	t3 := baseTime.Add(5 * time.Minute).UnixMilli()

	// 同一 CallID 在 planner 和执行步同时出现 -> 只计 1 次；
	// 紧跟在 planner 后的无 CallID 执行步 -> 也只计 1 次；
	// 独立第二次调用同一 skill -> 累加为 2 次。
	events := []SkillUsageEvent{
		{StepIdx: 2, CallID: "call-a", Name: "code-optimizer", StartMs: t1, FromPlanner: true},
		{StepIdx: 3, CallID: "call-a", Name: "code-optimizer", StartMs: t1, FromPlanner: false},
		{StepIdx: 6, CallID: "call-b", Name: "agyprism", StartMs: t2, FromPlanner: true},
		{StepIdx: 7, CallID: "", Name: "agyprism", StartMs: t2, FromPlanner: false},
		{StepIdx: 12, CallID: "call-c", Name: "code-optimizer", StartMs: t3, FromPlanner: false},
	}

	l.RecordAll("conv-skill-1", nil, nil, 0, events)
	// 再次传入相同事件列表（模拟流式刷新）-> 不应重复计数
	l.RecordAll("conv-skill-1", nil, nil, 0, events)

	snap := l.Snapshot(7)
	if snap.Summary.SkillUses != 3 {
		t.Fatalf("expected 3 total skill uses, got %d", snap.Summary.SkillUses)
	}
	if len(snap.Skills) != 2 {
		t.Fatalf("expected 2 distinct skills, got %+v", snap.Skills)
	}
	if snap.Skills[0].Name != "code-optimizer" || snap.Skills[0].Uses != 2 {
		t.Fatalf("expected code-optimizer top with 2 uses, got %+v", snap.Skills[0])
	}
	if snap.Skills[1].Name != "agyprism" || snap.Skills[1].Uses != 1 {
		t.Fatalf("expected agyprism second with 1 use, got %+v", snap.Skills[1])
	}

	brief1 := l.Brief()
	if brief1 == nil || brief1.Today.SkillUses != 3 || len(brief1.TopSkills) != 2 || len(brief1.MonthSkills) != 2 {
		t.Fatalf("unexpected ledger brief skills: %+v", brief1)
	}

	// 再记录一次新调用，验证 Brief.Sig 会发生变化
	l.RecordAll("conv-skill-1", nil, nil, 0, append(events, SkillUsageEvent{
		StepIdx: 18, CallID: "call-d", Name: "agyprism", StartMs: t3 + 1000, FromPlanner: false,
	}))
	brief2 := l.Brief()
	if brief2.Sig == brief1.Sig || brief2.Today.SkillUses != 4 {
		t.Fatalf("expected brief sig to update after new skill usage: old=%s new=%s uses=%d", brief1.Sig, brief2.Sig, brief2.Today.SkillUses)
	}

	// 落盘并重新加载验证持久化
	l.Close()
	reloaded := NewLedger(path)
	reloaded.now = func() time.Time { return baseTime }
	snap2 := reloaded.Snapshot(7)
	if snap2.Summary.SkillUses != 4 || len(snap2.Skills) != 2 {
		t.Fatalf("expected persisted skill stats, got summary=%+v skills=%+v", snap2.Summary, snap2.Skills)
	}
	reloaded.Close()
}
