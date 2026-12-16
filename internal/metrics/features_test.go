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
	h := buildHealthView(valid, valid)
	if h.Level != "warn" || !h.CacheMissAlert || h.CacheDropStreak != 2 {
		t.Fatalf("expected cache miss warn, got %+v", h)
	}

	// 近期 2 次 API 重试应升级为 bad
	allWithErr := append(append([]GenItem{}, valid...),
		GenItem{Idx: 3, APIError: true, ErrMsg: "429"},
		GenItem{Idx: 4, APIError: true, ErrMsg: "503"},
	)
	hBad := buildHealthView(valid, allWithErr)
	if hBad.Level != "bad" || hBad.RecentErrors != 2 {
		t.Fatalf("expected bad health on repeated API errors, got %+v", hBad)
	}
}
