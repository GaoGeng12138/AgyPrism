package bundle

import (
	"context"
	"encoding/json"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// Exercise native body overrides in a real CSS engine. The stylesheet below
// models a late-loading plugin with its own native and Tailwind colors.
func TestSwarmBrowserCascade(t *testing.T) {
	chrome := os.Getenv("AGYPRISM_TEST_CHROME")
	if chrome == "" {
		t.Skip("set AGYPRISM_TEST_CHROME to a Chrome executable for cascade checks")
	}
	type fixture struct{ ID, CSS, Light, Dark string }
	var cases []fixture
	for _, p := range EmbeddedSource().DiscoverThemes() {
		cases = append(cases, fixture{p.Manifest.ID, p.SwarmCSS(), p.Palette.Light.Surfaces.Background, p.Palette.Dark.Surfaces.Background})
	}
	if len(cases) == 0 {
		t.Fatal("no themes")
	}
	raw, err := json.Marshal(cases)
	if err != nil {
		t.Fatal(err)
	}
	page := `<!doctype html><style id="tokens"></style>
<style>
  body, body.dark, body[data-theme], body[data-agy-theme] {
    --background: #123456 !important;
    --color-background: #654321 !important;
    --card: red;
    --foreground: lime;
  }
  #probe { background:var(--color-background); color:var(--foreground) }
</style>
<body><div id="probe"></div><pre id="result"></pre><script>
const root=document.documentElement, body=document.body;
const failures=[];
for(const t of ` + string(raw) + `) {
  document.querySelector("#tokens").textContent=t.CSS;
  root.dataset.agTheme=t.ID;
  for(const [mode, cls, theme, agy, expected] of [
    ["light", "dark", "dark", "dark", t.Light],
    ["dark", "light", "light", "light", t.Dark],
    ["", "dark", "", "", t.Dark],
    ["", "", "dark", "", t.Dark],
    ["", "", "", "dark", t.Dark],
    ["", "", "", "", t.Light]
  ]) {
    if(mode) root.dataset.agThemeMode=mode; else delete root.dataset.agThemeMode;
    body.className=cls;
    if(theme) body.dataset.theme=theme; else delete body.dataset.theme;
    if(agy) body.dataset.agyTheme=agy; else delete body.dataset.agyTheme;
    const style=getComputedStyle(body);
    const token=k=>style.getPropertyValue(k).trim();
    const probe=getComputedStyle(document.querySelector("#probe"));
    root.style.backgroundColor=expected;
    if(token("--background")!==expected || token("--color-background")!==expected ||
       token("--card")==="red" || token("--foreground")==="lime" ||
       probe.backgroundColor!==getComputedStyle(root).backgroundColor)
       failures.push([t.ID,mode,cls,theme,agy,expected,token("--background"),token("--color-background")]);
  }
}
document.querySelector("#result").textContent=failures.length?JSON.stringify(failures):"PASS";
</script>`
	dir := t.TempDir()
	path := filepath.Join(dir, "cascade.html")
	if err := os.WriteFile(path, []byte(page), 0600); err != nil {
		t.Fatal(err)
	}
	path = filepath.ToSlash(path)
	if runtime.GOOS == "windows" {
		path = "/" + path
	}
	u := url.URL{Scheme: "file", Path: path}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, chrome, "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-extensions", "--disable-gpu", "--user-data-dir="+filepath.Join(dir, "profile"), "--dump-dom", u.String())
	cmd.Env = append(os.Environ(), "HOME="+dir, "USERPROFILE="+dir, "APPDATA="+dir, "LOCALAPPDATA="+dir)
	out, err := cmd.Output()
	if err != nil {
		if exit, ok := err.(*exec.ExitError); ok {
			t.Logf("Chrome stderr: %s", exit.Stderr)
		}
		t.Fatal(err)
	}
	_, rest, ok := strings.Cut(string(out), `<pre id="result">`)
	result, _, _ := strings.Cut(rest, "</pre>")
	if !ok || result != "PASS" {
		t.Fatalf("Swarm CSS cascade failed: %s", result)
	}
}
