package pane

import (
	"bytes"
	"crypto/subtle"
	"errors"
	"html"
	"net"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
)

// Self-contained telemetry side-pane page; host runtime syncs UI context via postMessage while metrics and theme CSS use same-origin /api/*.
const (
	csp        = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'"
	authCookie = "agy_pane_token"
)

func NewHandlerWithAPI(page *bundle.PanePage, token string, api *API) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !authorized(r, token) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		if api != nil && api.handle(w, r) {
			return
		}
		if r.URL.Path != "/" || page == nil {
			http.NotFound(w, r)
			return
		}
		body := page.Bytes()
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		// Persist auth token in a strict same-origin cookie so iframe fetch() calls stay authenticated when Antigravity proxies only the initial load.
		http.SetCookie(w, &http.Cookie{
			Name:     authCookie,
			Value:    token,
			Path:     "/",
			HttpOnly: true,
			SameSite: http.SameSiteStrictMode,
		})
		h := w.Header()
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Content-Security-Policy", csp)
		if r.Method == http.MethodGet {
			_, _ = w.Write(injectUITokenMeta(body, token))
		}
	})
}

// Embed the validated UI token in no-store HTML so cross-site plugin:// iframes can send x-sidecar-token when SameSite cookies are withheld.
func injectUITokenMeta(body []byte, token string) []byte {
	if token == "" {
		return body
	}
	marker := []byte(`<meta charset="utf-8">`)
	if !bytes.Contains(body, marker) {
		return body
	}
	meta := []byte(`<meta charset="utf-8">` + "\n" + `<meta name="ag-ui-token" content="` + html.EscapeString(token) + `">`)
	return bytes.Replace(body, marker, meta, 1)
}

func authorized(r *http.Request, token string) bool {
	if token == "" {
		return false
	}
	got := r.Header.Get("x-sidecar-token")
	if got == "" {
		got = r.URL.Query().Get("token")
	}
	if got != "" {
		return subtle.ConstantTimeCompare([]byte(got), []byte(token)) == 1
	}
	c, err := r.Cookie(authCookie)
	if err != nil || c.Value == "" {
		return false
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get("X-AgyPrism-UI") != "1" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(c.Value), []byte(token)) == 1
}

var ErrNoWebPort = errors.New("no sidecar web port")

// Antigravity injects ANTIGRAVITY_SIDECAR_WEB_PORT and ANTIGRAVITY_SIDECAR_UI_TOKEN into sidecars.
func ListenFromEnvWithAPI(page *bundle.PanePage, api *API) (addr string, stop func(), err error) {
	port := strings.TrimSpace(os.Getenv("ANTIGRAVITY_SIDECAR_WEB_PORT"))
	token := os.Getenv("ANTIGRAVITY_SIDECAR_UI_TOKEN")
	if port == "" || port == "0" || token == "" {
		return "", nil, ErrNoWebPort
	}
	ln, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", port))
	if err != nil {
		return "", nil, err
	}
	srv := &http.Server{Handler: NewHandlerWithAPI(page, token, api), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 60 * time.Second}
	go func() { _ = srv.Serve(ln) }()
	return ln.Addr().String(), func() { _ = srv.Close() }, nil
}
