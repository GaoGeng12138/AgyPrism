package bundle

import (
	"strings"
	"testing"
)

func TestValidateTypographyConfig(t *testing.T) {
	cfg, err := ValidateTypographyConfig(TypographyConfig{
		Preset:       "editorial",
		FontSans:     "LXGW WenKai",
		FontMono:     "Maple Mono",
		ChatFontSize: 16,
		CodeFontSize: 14,
		LineHeight:   1.756,
		UIDensity:    "comfortable",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.Preset != "editorial" || cfg.FontSans != "LXGW WenKai" || cfg.FontMono != "Maple Mono" {
		t.Fatalf("unexpected validated config: %+v", cfg)
	}
	if cfg.LineHeight != 1.76 {
		t.Fatalf("expected rounded lineHeight 1.76, got %v", cfg.LineHeight)
	}

	// 阻断 CSS 注入与越界参数
	badCases := []TypographyConfig{
		{Preset: "invalid-preset"},
		{FontSans: "Inter; body { display: none }"},
		{FontMono: "url(https://evil.example/font.woff2)"},
		{ChatFontSize: 8},
		{CodeFontSize: 30},
		{LineHeight: 2.5},
		{UIDensity: "huge"},
	}
	for i, tc := range badCases {
		if _, err := ValidateTypographyConfig(tc); err == nil {
			t.Fatalf("case %d expected validation error for %+v", i, tc)
		}
	}
}

func TestMergeTypographyConfigAndReset(t *testing.T) {
	preset := "compact"
	chatSize := 16
	base, err := MergeTypographyConfig(TypographyConfig{}, TypographyPatch{
		Preset:       &preset,
		ChatFontSize: &chatSize,
	})
	if err != nil {
		t.Fatalf("merge failed: %v", err)
	}
	if base.Preset != "compact" || base.ChatFontSize != 16 || base.IsEmpty() {
		t.Fatalf("unexpected merged config: %+v", base)
	}

	// 仅更新 codeFontSize 应保留 preset 和 chatFontSize
	codeSize := 13
	updated, err := MergeTypographyConfig(base, TypographyPatch{CodeFontSize: &codeSize})
	if err != nil {
		t.Fatalf("second merge failed: %v", err)
	}
	if updated.Preset != "compact" || updated.ChatFontSize != 16 || updated.CodeFontSize != 13 {
		t.Fatalf("unexpected incremental merge: %+v", updated)
	}

	// reset 应清空回到 IsEmpty()
	reset := true
	cleared, err := MergeTypographyConfig(updated, TypographyPatch{Reset: &reset})
	if err != nil {
		t.Fatalf("reset merge failed: %v", err)
	}
	if !cleared.IsEmpty() {
		t.Fatalf("expected empty config after reset, got %+v", cleared)
	}
}

func TestHostSharedBlockEmitsThemeTypographyVars(t *testing.T) {
	p := ThemePalette{
		Typography: PaletteTypography{
			BodyFont:     "'Source Han Serif SC', serif",
			MonoFont:     "'JetBrains Mono', monospace",
			ChatFontSize: 16,
			CodeFontSize: 13,
			LineHeight:   1.75,
		},
	}
	css := hostSharedBlock("washi", p)
	for _, want := range []string{
		"--ag-theme-font-sans: 'Source Han Serif SC', serif;",
		"--ag-theme-font-mono: 'JetBrains Mono', monospace;",
		"--ag-theme-chat-font-size: 16px;",
		"--ag-theme-code-font-size: 13px;",
		"--ag-theme-line-height: 1.75;",
		"font-size: var(--ag-chat-font-size);",
		"font-size: var(--ag-code-font-size);",
	} {
		if !strings.Contains(css, want) {
			t.Fatalf("expected hostSharedBlock output to contain %q\ngot:\n%s", want, css)
		}
	}
}
