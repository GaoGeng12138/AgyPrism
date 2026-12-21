package metrics

import (
	"strings"
	"testing"
)

func TestBuildViewCacheDiagAndTTL(t *testing.T) {
	t0 := 1_700_000_000_000.0
	t.Run("model_switched", func(t *testing.T) {
		gens := []GenItem{
			{ModelName: "claude-sonnet", StartMs: t0, TotDur: 4, InTok: 500, CacheRead: 9500, Ctx: 10000},
			{ModelName: "gemini-pro", StartMs: t0 + 30_000, TotDur: 5, InTok: 9800, CacheRead: 200, Ctx: 10000},
		}
		v := BuildView(viewInput{valid: gens, all: gens, contextLimit: 200000})
		if v.Health == nil {
			t.Fatal("expected non-nil health view")
		}
		if v.Health.CacheTTLSec != 300 || v.Health.CacheLastMs <= t0 {
			t.Fatalf("unexpected cache TTL metadata: %+v", v.Health)
		}
		if v.Health.CacheMissCause != "model_switched" {
			t.Fatalf("expected model_switched, got %q", v.Health.CacheMissCause)
		}
	})

	t.Run("ttl_expired", func(t *testing.T) {
		gens := []GenItem{
			{ModelName: "claude-sonnet", StartMs: t0, TotDur: 4, InTok: 500, CacheRead: 9500, Ctx: 10000},
			{ModelName: "claude-sonnet", StartMs: t0 + 360_000, TotDur: 5, InTok: 9600, CacheRead: 400, Ctx: 10000},
		}
		v := BuildView(viewInput{valid: gens, all: gens, contextLimit: 200000})
		if v.Health == nil || v.Health.CacheMissCause != "ttl_expired" {
			t.Fatalf("expected ttl_expired, got %+v", v.Health)
		}
	})
}

func TestBuildSlimTips(t *testing.T) {
	groups := []ContextBreakdownGroup{
		{
			Key:    "mcp",
			Label:  "MCP 工具",
			Tokens: 18000,
			Items: []ContextBreakdownItem{
				{Name: "mcp_github__search_code", Tokens: 11000},
				{Name: "mcp_figma__get_file", Tokens: 7000},
			},
		},
		{Key: "rules", Label: "规则", Tokens: 12000},
		{Key: "messages", Label: "历史消息", Tokens: 130000},
	}
	tips := buildSlimTips(groups, 160000, 160000, 200000, 80, false)
	if len(tips) != 3 {
		t.Fatalf("expected 3 slim tips, got %d: %+v", len(tips), tips)
	}
	if tips[0].Kind != "mcp" || !strings.Contains(tips[0].Detail, "mcp_github__search_code") {
		t.Fatalf("expected top MCP name in first tip, got %+v", tips[0])
	}
	if tips[1].Kind != "rules" || tips[2].Kind != "compact" {
		t.Fatalf("unexpected tip kinds: %+v", tips)
	}
}
