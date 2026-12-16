package cdp_test

import (
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
	"github.com/GaoGeng12138/AgyPrism/internal/cdp"
)

func TestMaybeAutoRelaunchWithStalePortFile(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	closedPort := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()

	stalePortFile := filepath.Join(t.TempDir(), "DevToolsActivePort")
	if err := os.WriteFile(stalePortFile, []byte(fmt.Sprintf("%d\n/devtools/browser/stale\n", closedPort)), 0o600); err != nil {
		t.Fatalf("write stale port file: %v", err)
	}

	guardPath := filepath.Join(t.TempDir(), "relaunch-guard.json")
	var spawned []cdp.HostProc
	rc := cdp.NewRelaunchController()
	rc.GuardFile = guardPath
	rc.Supported = func() bool { return true }
	rc.Now = func() time.Time { return time.Unix(1_700_000_000, 0) }
	rc.ConversationsDir = func(string) string { return "" }
	rc.Logf = func(string, ...any) {}
	rc.Probe = func(string) []cdp.HostProc {
		return []cdp.HostProc{{Pid: 4242, Channel: "stable", AppPath: "/app/Antigravity", ElapsedSec: 5}}
	}
	rc.Spawn = func(proc cdp.HostProc) error {
		spawned = append(spawned, proc)
		return nil
	}

	cfg := bundle.ActiveConfig{
		Enabled:      true,
		AutoRelaunch: true,
		Channel:      "stable",
		Endpoints:    []bundle.Endpoint{{Channel: "stable", PortFile: stalePortFile}},
	}
	if !rc.MaybeAutoRelaunch(cfg, false, false) {
		t.Fatalf("expected stale DevToolsActivePort not to block auto-relaunch")
	}
	if len(spawned) != 1 || spawned[0].Pid != 4242 {
		t.Fatalf("expected Spawn once for PID 4242, got %+v", spawned)
	}
	if g := cdp.ReadRelaunchGuard(guardPath); g.LastOldPid != 4242 {
		t.Fatalf("expected guard persisted with LastOldPid=4242, got %+v", g)
	}

	// Contrast: a live CDP /json/list server must skip auto-relaunch.
	liveCDP := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/json/list" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `[{"id":"t1","type":"page","url":"vscode-file://vscode-app/index.html"}]`)
	}))
	t.Cleanup(liveCDP.Close)
	_, livePortStr, _ := net.SplitHostPort(liveCDP.Listener.Addr().String())
	livePortFile := filepath.Join(t.TempDir(), "LiveDevToolsActivePort")
	if err := os.WriteFile(livePortFile, []byte(livePortStr+"\n"), 0o600); err != nil {
		t.Fatalf("write live port file: %v", err)
	}

	rcLive := cdp.NewRelaunchController()
	rcLive.GuardFile = filepath.Join(t.TempDir(), "guard-live.json")
	rcLive.Supported = func() bool { return true }
	rcLive.Now = func() time.Time { return time.Unix(1_700_000_000, 0) }
	rcLive.ConversationsDir = func(string) string { return "" }
	rcLive.Logf = func(string, ...any) {}
	rcLive.Probe = func(string) []cdp.HostProc {
		return []cdp.HostProc{{Pid: 4343, Channel: "stable", AppPath: "/app/Antigravity", ElapsedSec: 5}}
	}
	liveSpawns := 0
	rcLive.Spawn = func(cdp.HostProc) error { liveSpawns++; return nil }
	cfg.Endpoints = []bundle.Endpoint{{Channel: "stable", PortFile: livePortFile}}
	if rcLive.MaybeAutoRelaunch(cfg, false, false) || liveSpawns != 0 {
		t.Fatalf("expected live CDP port to skip relaunch, spawns=%d", liveSpawns)
	}
}

func TestMaybeAutoRelaunchAbortsOnGuardWriteFailure(t *testing.T) {
	blocker := filepath.Join(t.TempDir(), "not-a-dir")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatalf("write blocker: %v", err)
	}

	var logs []string
	spawnCalls := 0
	rc := cdp.NewRelaunchController()
	rc.GuardFile = filepath.Join(blocker, "relaunch-guard.json")
	rc.Supported = func() bool { return true }
	rc.Now = func() time.Time { return time.Unix(1_700_000_000, 0) }
	rc.HasActivePort = func(*bundle.Endpoint) bool { return false }
	rc.ConversationsDir = func(string) string { return "" }
	rc.Logf = func(format string, args ...any) { logs = append(logs, fmt.Sprintf(format, args...)) }
	rc.Probe = func(string) []cdp.HostProc {
		return []cdp.HostProc{{Pid: 5150, Channel: "stable", AppPath: "/app/Antigravity", ElapsedSec: 4}}
	}
	rc.Spawn = func(cdp.HostProc) error { spawnCalls++; return nil }

	cfg := bundle.ActiveConfig{Enabled: true, AutoRelaunch: true, Channel: "stable"}
	if rc.MaybeAutoRelaunch(cfg, false, false) {
		t.Fatalf("expected relaunch abort on guard write failure")
	}
	if spawnCalls != 0 {
		t.Fatalf("expected 0 spawns on guard write failure, got %d", spawnCalls)
	}
	if !strings.Contains(strings.Join(logs, "\n"), "failed to persist relaunch guard") {
		t.Fatalf("expected guard write failure log, got %v", logs)
	}
}

func TestParseWindowsHostProcFiltersOAuthDeepLinkAndSidecarNode(t *testing.T) {
	exe := `C:\Program Files\Antigravity\Antigravity.exe`

	if _, ok := cdp.ParseWindowsHostProc(101, exe, `"`+exe+`" "antigravity://oauth-success?code=abc&state=xyz"`, 3, true, true); ok {
		t.Fatalf("expected OAuth deep-link callback process to be excluded from host procs")
	}
	if _, ok := cdp.ParseWindowsHostProc(102, exe, `"`+exe+`" --import=file:///C:/app/sidecar_sdk/register_loader.js C:/plugin/main.mjs`, 3, true, true); ok {
		t.Fatalf("expected sidecar node helper process to be excluded from host procs")
	}
	host, ok := cdp.ParseWindowsHostProc(103, exe, `"`+exe+`" "C:\Workspaces\Project"`, 5, true, true)
	if !ok || host.Pid != 103 || host.HasCdpFlag {
		t.Fatalf("expected normal workspace launch to be recognized as unflagged host, got ok=%v host=%+v", ok, host)
	}
}

func TestMaybeAutoRelaunchSkipsWhenUnauthenticated(t *testing.T) {
	spawnCalls := 0
	var logs []string
	rc := cdp.NewRelaunchController()
	rc.GuardFile = filepath.Join(t.TempDir(), "relaunch-guard.json")
	rc.Supported = func() bool { return true }
	rc.Now = func() time.Time { return time.Unix(1_700_000_000, 0) }
	rc.HasActivePort = func(*bundle.Endpoint) bool { return false }
	rc.ConversationsDir = func(string) string { return "" }
	rc.CanRelaunch = func(cdp.HostProc) (bool, string) { return false, "unauthenticated-or-oauth-in-progress" }
	rc.Logf = func(format string, args ...any) { logs = append(logs, fmt.Sprintf(format, args...)) }
	rc.Probe = func(string) []cdp.HostProc {
		return []cdp.HostProc{{Pid: 6060, Channel: "stable", AppPath: "/app/Antigravity", ElapsedSec: 6}}
	}
	rc.Spawn = func(cdp.HostProc) error { spawnCalls++; return nil }

	cfg := bundle.ActiveConfig{Enabled: true, AutoRelaunch: true, Channel: "stable"}
	if rc.MaybeAutoRelaunch(cfg, false, false) || spawnCalls != 0 {
		t.Fatalf("expected unauthenticated host not to be auto-relaunched, spawns=%d", spawnCalls)
	}
	if !strings.Contains(strings.Join(logs, "\n"), "unauthenticated-or-oauth-in-progress") {
		t.Fatalf("expected unauthenticated skip log, got %v", logs)
	}
}
