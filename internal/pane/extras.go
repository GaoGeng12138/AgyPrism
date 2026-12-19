package pane

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	agyprism "github.com/GaoGeng12138/AgyPrism"
	"github.com/GaoGeng12138/AgyPrism/internal/installer"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

const maxProfileFileBytes = 256 * 1024

// ProfileSnapshot 表示可导入/导出的个人配置快照（不含高风险 custom.js）。
type ProfileSnapshot struct {
	SchemaVersion int             `json:"schemaVersion"`
	AppVersion    string          `json:"appVersion"`
	ExportedAt    string          `json:"exportedAt"`
	Config        json.RawMessage `json:"config"`
	CustomCSS     string          `json:"customCss,omitempty"`
	I18nOverride  json.RawMessage `json:"i18nOverride,omitempty"`
}

func readLimitedText(path string, maxBytes int) string {
	info, err := os.Stat(path)
	if err != nil || info.IsDir() || info.Size() > int64(maxBytes) {
		return ""
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return string(b)
}

// ExportProfile 导出当前 user/config.json、custom.css 与 i18n.override.json 快照。
func (a *API) ExportProfile() (ProfileSnapshot, error) {
	userDir := filepath.Join(a.RootDir, "user")
	a.cfgMu.RLock()
	cfgBytes, _ := os.ReadFile(filepath.Join(userDir, "config.json"))
	customCSS := readLimitedText(filepath.Join(userDir, "custom.css"), maxProfileFileBytes)
	i18nBytes, _ := os.ReadFile(filepath.Join(userDir, "i18n.override.json"))
	a.cfgMu.RUnlock()

	if len(cfgBytes) == 0 || !json.Valid(cfgBytes) {
		cfgBytes = []byte("{}")
	}
	if len(cfgBytes) > maxProfileFileBytes {
		return ProfileSnapshot{}, fmt.Errorf("config.json 体积超过导出上限")
	}
	var i18nRaw json.RawMessage
	if len(i18nBytes) > 0 && len(i18nBytes) <= maxProfileFileBytes && json.Valid(i18nBytes) {
		i18nRaw = json.RawMessage(i18nBytes)
	}
	return ProfileSnapshot{
		SchemaVersion: 1,
		AppVersion:    agyprism.Version,
		ExportedAt:    time.Now().UTC().Format(time.RFC3339),
		Config:        json.RawMessage(cfgBytes),
		CustomCSS:     customCSS,
		I18nOverride:  i18nRaw,
	}, nil
}

// ImportProfile 校验并原子导入配置快照，返回刷新后的 StudioSnapshot。
func (a *API) ImportProfile(snap ProfileSnapshot) (StudioSnapshot, error) {
	if snap.SchemaVersion != 1 {
		return StudioSnapshot{}, settingsValidationError{"不支持的配置快照版本"}
	}
	if len(snap.Config) == 0 || len(snap.Config) > maxProfileFileBytes {
		return StudioSnapshot{}, settingsValidationError{"快照中的 config 数据无效或超出大小限制"}
	}
	if len(snap.CustomCSS) > maxProfileFileBytes {
		return StudioSnapshot{}, settingsValidationError{"快照中的 customCss 超出大小限制"}
	}
	if len(snap.I18nOverride) > maxProfileFileBytes {
		return StudioSnapshot{}, settingsValidationError{"快照中的 i18nOverride 超出大小限制"}
	}

	var cfgObj map[string]any
	if err := json.Unmarshal(snap.Config, &cfgObj); err != nil || cfgObj == nil {
		return StudioSnapshot{}, settingsValidationError{"快照中的 config 必须是合法 JSON 对象"}
	}
	if len(snap.I18nOverride) > 0 {
		var i18nObj map[string]any
		if err := json.Unmarshal(snap.I18nOverride, &i18nObj); err != nil || i18nObj == nil {
			return StudioSnapshot{}, settingsValidationError{"快照中的 i18nOverride 必须是合法 JSON 对象"}
		}
	}

	userDir := filepath.Join(a.RootDir, "user")
	if err := os.MkdirAll(userDir, 0o700); err != nil {
		return StudioSnapshot{}, err
	}

	doc := shared.NewOrderedMap()
	if err := json.Unmarshal(snap.Config, doc); err != nil {
		return StudioSnapshot{}, settingsValidationError{"无法解析快照 config"}
	}
	prettyCfg := shared.MarshalPretty(doc, "  ")

	a.cfgMu.Lock()
	if err := installer.WriteFileAtomic(filepath.Join(userDir, "config.json"), prettyCfg, 0o600); err != nil {
		a.cfgMu.Unlock()
		return StudioSnapshot{}, err
	}
	if snap.CustomCSS != "" {
		if err := installer.WriteFileAtomic(filepath.Join(userDir, "custom.css"), []byte(snap.CustomCSS), 0o600); err != nil {
			a.cfgMu.Unlock()
			return StudioSnapshot{}, err
		}
	}
	if len(snap.I18nOverride) > 0 {
		i18nDoc := shared.NewOrderedMap()
		if err := json.Unmarshal(snap.I18nOverride, i18nDoc); err == nil {
			_ = installer.WriteFileAtomic(filepath.Join(userDir, "i18n.override.json"), shared.MarshalPretty(i18nDoc, "  "), 0o600)
		}
	}
	a.cfgMu.Unlock()

	if a.OnConfigChanged != nil {
		a.OnConfigChanged()
	}
	return a.ReadStudioSnapshot(), nil
}
