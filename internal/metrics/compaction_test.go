package metrics

import "testing"

func TestEstimatePostCompactCtxAndBuildView(t *testing.T) {
	breakdown := []ContextBreakdownGroup{
		{Key: "msg", Label: "消息", Tokens: 162000},
		{Key: "sys", Label: "系统提示词", Tokens: 18000},
		{Key: "tools", Label: "系统工具", Tokens: 22000},
		{Key: "mcp", Label: "MCP 工具", Tokens: 8000},
		{Key: "cfg", Label: "技能与规则", Tokens: 4000},
	}
	lastCtx := 214000.0
	limit := 256000.0
	est := estimatePostCompactCtx(lastCtx, 16384, breakdown, nil)
	if est >= 80000 || est <= 50000 {
		t.Fatalf("expected post-compaction estimate around fixed(52k)+summary(~6.9k), got %.0f", est)
	}

	v := BuildView(viewInput{
		valid: []GenItem{
			{Idx: 0, MaxStepIdx: 42, ModelName: "Gemini 4 Carbon", Ctx: lastCtx, InTok: 14000, CacheRead: 200000, OutTok: 600, TTFT: 1.2, Stream: 4.0, TotDur: 5.2},
		},
		contextLimit:   limit,
		limitSrc:       "model",
		compactedPend:  true,
		compactedUsed:  est,
		checkpointIdxs: []int64{43},
		breakdown:      breakdown,
		breakdownTotal: lastCtx,
	})
	if !v.Ctx.Compacted || v.Ctx.Level != "compacted" {
		t.Fatalf("expected compacted view state, got compacted=%v level=%q", v.Ctx.Compacted, v.Ctx.Level)
	}
	if v.Ctx.Used != est || v.Ctx.Pct >= 35 {
		t.Fatalf("expected view.ctx to drop immediately from 84%% to ~23%%, got used=%.0f pct=%.1f", v.Ctx.Used, v.Ctx.Pct)
	}
}
