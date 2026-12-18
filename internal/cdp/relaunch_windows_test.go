//go:build windows

package cdp

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestTemporarilyDisableRunInBackgroundAt(t *testing.T) {
	cases := []struct {
		name             string
		initialRaw       string
		wantDisabledJSON string
		wantRestoredJSON string
	}{
		{
			name:             "string true",
			initialRaw:       "{\n  \"runInBackground\": \"true\",\n  \"other\": \"keep\"\n}\n",
			wantDisabledJSON: `"false"`,
			wantRestoredJSON: `"true"`,
		},
		{
			name:             "boolean true",
			initialRaw:       "{\n  \"runInBackground\": true,\n  \"other\": \"keep\"\n}\n",
			wantDisabledJSON: `false`,
			wantRestoredJSON: `true`,
		},
		{
			name:             "string false unchanged",
			initialRaw:       "{\n  \"runInBackground\": \"false\"\n}\n",
			wantDisabledJSON: `"false"`,
			wantRestoredJSON: `"false"`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p := filepath.Join(t.TempDir(), "app_storage.json")
			if err := os.WriteFile(p, []byte(tc.initialRaw), 0o600); err != nil {
				t.Fatalf("write app_storage.json: %v", err)
			}

			restore := temporarilyDisableRunInBackgroundAt(p)
			readVal := func() string {
				raw, err := os.ReadFile(p)
				if err != nil {
					t.Fatalf("read app_storage.json: %v", err)
				}
				var doc map[string]json.RawMessage
				if err := json.Unmarshal(raw, &doc); err != nil {
					t.Fatalf("unmarshal app_storage.json: %v", err)
				}
				return string(doc["runInBackground"])
			}

			if got := readVal(); got != tc.wantDisabledJSON {
				t.Fatalf("during disable: got %s, want %s", got, tc.wantDisabledJSON)
			}
			restore()
			if got := readVal(); got != tc.wantRestoredJSON {
				t.Fatalf("after restore: got %s, want %s", got, tc.wantRestoredJSON)
			}
		})
	}
}
