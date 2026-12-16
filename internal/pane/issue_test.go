package pane

import (
	"net/url"
	"strings"
	"testing"
)

func TestOpenIssuePagePrefillsDiagnosticsAndAllowlistsRepo(t *testing.T) {
	var opened string
	api := &API{
		RootDir:  t.TempDir(),
		Platform: "windows",
		OpenURL: func(u string) error {
			opened = u
			return nil
		},
	}

	newURL, err := api.OpenIssuePage("new")
	if err != nil {
		t.Fatalf("OpenIssuePage(new) unexpected error: %v", err)
	}
	if newURL != opened || !strings.HasPrefix(newURL, RepoBaseURL+"/issues/new?") {
		t.Fatalf("unexpected new issue URL: %q (opened=%q)", newURL, opened)
	}
	parsed, err := url.Parse(newURL)
	if err != nil {
		t.Fatalf("parse URL: %v", err)
	}
	body := parsed.Query().Get("body")
	if !strings.Contains(body, "AgyPrism 版本") || !strings.Contains(body, "windows/") {
		t.Fatalf("expected diagnostic metadata in issue body, got %q", body)
	}

	listURL, err := api.OpenIssuePage("list")
	if err != nil || listURL != RepoBaseURL+"/issues" {
		t.Fatalf("expected issues list URL, got %q err=%v", listURL, err)
	}
}
