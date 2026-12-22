package pane

import (
	"os"
	"runtime"
	"testing"
)

func TestNormalizeAndSplitFontNames(t *testing.T) {
	parts := splitFontDisplayParts("Microsoft YaHei & Microsoft YaHei UI (TrueType)")
	if len(parts) != 2 || parts[0] != "Microsoft YaHei" || parts[1] != "Microsoft YaHei UI" {
		t.Fatalf("unexpected split parts: %#v", parts)
	}
	if got := normalizeFontFamilyName("JetBrains Mono Bold Italic"); got != "JetBrains Mono" {
		t.Fatalf("expected 'JetBrains Mono', got %q", got)
	}
	if got := normalizeFontFamilyName("Fira Code SemiBold"); got != "Fira Code" {
		t.Fatalf("expected 'Fira Code', got %q", got)
	}
	if got := normalizeFontFamilyName("Bad;Font{Name}"); got != "" {
		t.Fatalf("expected empty for unsafe font name, got %q", got)
	}
}

func TestListSystemFontsReturnsNonEmpty(t *testing.T) {
	res := ListSystemFonts()
	if res.Count != len(res.Fonts) {
		t.Fatalf("count mismatch: %d vs %d", res.Count, len(res.Fonts))
	}
	if res.Count == 0 {
		if runtime.GOOS == "linux" && os.Getenv("CI") != "" {
			t.Skip("no system fonts installed on headless Linux CI runner")
		}
		t.Fatalf("expected at least one installed system font")
	}
}
