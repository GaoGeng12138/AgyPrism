package pane

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	agyprism "github.com/GaoGeng12138/AgyPrism"
	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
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

// CloneThemeResult 表示将主题包克隆到 user/themes/<id>/ 的结果。
type CloneThemeResult struct {
	ID         string         `json:"id"`
	Name       string         `json:"name"`
	Dir        string         `json:"dir"`
	Snapshot   StudioSnapshot `json:"-"`
	Settings   SettingsView   `json:"settings"`
	Cursor     string         `json:"cursor"`
	ThemeCSS   string         `json:"themeCss"`
	PreviewCSS string         `json:"previewCss"`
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

// CloneTheme 将已有内置或外置主题克隆到 user/themes/<newId>/，方便用户直接二开与热重载。
func (a *API) CloneTheme(sourceID, targetID, targetName string) (CloneThemeResult, error) {
	srcID := strings.TrimSpace(sourceID)
	if !bundle.IsValidThemeID(srcID) {
		return CloneThemeResult{}, settingsValidationError{"无效的源主题 ID"}
	}
	userThemesDir := filepath.Join(a.RootDir, "user", "themes")
	if err := os.MkdirAll(userThemesDir, 0o700); err != nil {
		return CloneThemeResult{}, err
	}

	dstID := strings.TrimSpace(strings.ToLower(targetID))
	if dstID == "" {
		base := srcID + "-custom"
		dstID = base
		for i := 2; i <= 99; i++ {
			if _, err := os.Stat(filepath.Join(userThemesDir, dstID)); os.IsNotExist(err) {
				break
			}
			dstID = fmt.Sprintf("%s-%d", base, i)
		}
	}
	if !bundle.IsValidThemeID(dstID) {
		return CloneThemeResult{}, settingsValidationError{"目标主题 ID 仅允许小写字母、数字和连字符"}
	}
	dstDir := filepath.Join(userThemesDir, dstID)
	if _, err := os.Stat(dstDir); err == nil {
		return CloneThemeResult{}, settingsValidationError{"目标主题目录已存在：" + dstID}
	}

	src := a.themeSource()
	readThemeFile := func(filename string) (string, bool) {
		// 优先读取外置同名主题文件，否则从内置/核心主题目录读取。
		userPath := filepath.Join(userThemesDir, srcID, filename)
		if info, err := os.Stat(userPath); err == nil && !info.IsDir() {
			if b, err := os.ReadFile(userPath); err == nil {
				return string(b), true
			}
		}
		rel := "themes/" + srcID + "/" + filename
		return src.ReadCoreFile(rel)
	}

	manifestRaw, okManifest := readThemeFile("theme.json")
	paletteRaw, okPalette := readThemeFile("palette.json")
	if !okManifest || !okPalette {
		return CloneThemeResult{}, settingsValidationError{"找不到源主题包：" + srcID}
	}

	manifestDoc := shared.NewOrderedMap()
	if err := json.Unmarshal([]byte(shared.StripUtf8Bom(manifestRaw)), manifestDoc); err != nil {
		return CloneThemeResult{}, fmt.Errorf("解析源 theme.json 失败：%w", err)
	}
	origName := srcID
	if v, ok := manifestDoc.Get("name"); ok {
		if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
			origName = strings.TrimSpace(s)
		}
	}
	finalName := strings.TrimSpace(targetName)
	if finalName == "" {
		finalName = origName + " · 定制"
	}
	manifestDoc.Set("id", dstID)
	manifestDoc.Set("name", finalName)

	if err := os.MkdirAll(dstDir, 0o700); err != nil {
		return CloneThemeResult{}, err
	}
	if err := installer.WriteFileAtomic(filepath.Join(dstDir, "theme.json"), shared.MarshalPretty(manifestDoc, "  "), 0o600); err != nil {
		return CloneThemeResult{}, err
	}
	if err := installer.WriteFileAtomic(filepath.Join(dstDir, "palette.json"), []byte(paletteRaw), 0o600); err != nil {
		return CloneThemeResult{}, err
	}
	for _, opt := range []string{"base.css", "icons.css", "hook.js"} {
		if content, ok := readThemeFile(opt); ok && content != "" {
			_ = installer.WriteFileAtomic(filepath.Join(dstDir, opt), []byte(content), 0o600)
		}
	}

	if a.OnConfigChanged != nil {
		a.OnConfigChanged()
	}
	snap := a.ReadStudioSnapshot()
	return CloneThemeResult{
		ID:         dstID,
		Name:       finalName,
		Dir:        dstDir,
		Snapshot:   snap,
		Settings:   snap.Settings,
		Cursor:     snap.Cursor,
		ThemeCSS:   snap.ThemeCSS,
		PreviewCSS: snap.PreviewCSS,
	}, nil
}
