package bundle

import (
	"strings"
	"testing"
)

func TestThemeCSSChecksActualDeclarations(t *testing.T) {
	for _, name := range []string{"--ag-send-btn-fg", "--sk-send-bg", "--st-ink", "--background", "--foreground", "--card", "--color-primary", "--sidebar", "--input", "--onyx-well", "--vscode-sideBar-background", `--back\67 round`} {
		if err := ValidateThemeCSS("mint", "craft.css", ".x { "+name+"/**/: red; }"); err == nil {
			t.Errorf("reserved declaration accepted: %s", name)
		}
	}
	for _, bad := range []string{
		`@im\70 ort "local.css";`,
		`@property --background { syntax:"<color>"; inherits:true; initial-value:black }`,
		`div:h\61 s(span) {color:red}`,
		`.x{background:url(/**/https://example.org/x)}`,
		`.x{background:url(\68 ttps://example.org/x)}`,
		`.x{background:url("\01 https://example.org/x")}`,
		`.x{background:url("file:///etc/passwd")}`,
		`.x{background:\75 rl("https://example.org/x")}`,
		`.x{background:image-set("//example.org/x" 2x)}`,
		`.x{content:"</style>"}`, `.x{color:red}/*`, `.x{color:red`,
	} {
		if err := ValidateThemeCSS("mint", "base.css", bad); err == nil {
			t.Errorf("invalid stylesheet accepted: %s", bad)
		}
	}
	for _, good := range []string{
		`/* --ag-accent: from palette.json; avoid :has() and @import */`,
		`[style*="--ag-accent:"] {content:"url(https://example.org/)"; color:var(--foreground)}`,
		`@supports (--background: red) { .tag { --theme-local: #abc; } }`,
		`.x { background: url("data:image/svg+xml,%3Csvg/%3E"); }`,
	} {
		if err := ValidateThemeCSS("mint", "base.css", good); err != nil {
			t.Errorf("%s: %v", good, err)
		}
	}
	if err := ValidateIconsCSS("mint", "/*"+strings.Join(RequiredIconSlots, ": none;")+"*/"); err == nil {
		t.Error("comment satisfied icon contract")
	}
}

func TestInvalidPaletteValueCannotConsumeFollowingRules(t *testing.T) {
	for _, v := range []string{"red /*", "red /*/", "red </STYLE>", "rgb(1,2,3", `image-set("https://example.org/a")`, `"unterminated`, `red\`, `red\ `} {
		p := minimalDropInPalette()
		p.Light.Extensions = map[string]string{"--theme-slot": v}
		if _, err := ResolveTheme("mint", p); err == nil {
			t.Errorf("invalid extension accepted: %q", v)
		}
	}
}
