package bundle

import (
	"encoding/json"
	"fmt"
	"strings"
)

const (
	MaxPromptTemplates     = 64
	MaxPromptTitleRunes    = 48
	MaxPromptTriggerRunes  = 24
	MaxPromptContentRunes  = 4000
	MaxWorkspaceThemeRules = 24
)

// PromptTemplate 表示输入栏快捷提示词模板条目。
type PromptTemplate struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Trigger string `json:"trigger,omitempty"`
	Content string `json:"content"`
}

// WorkspaceThemeRule 定义按工作区/窗口标题关键词自动切换主题的规则。
type WorkspaceThemeRule struct {
	Match string `json:"match"`
	Theme string `json:"theme"`
}

// AutoThemeConfig 定义按时段（三段式昼夜节律）与工作区自动切换主题的配置。
type AutoThemeConfig struct {
	ScheduleEnabled    bool                 `json:"scheduleEnabled,omitempty"`
	DayTheme           string               `json:"dayTheme,omitempty"`
	NightTheme         string               `json:"nightTheme,omitempty"`
	LateNightTheme     string               `json:"lateNightTheme,omitempty"`
	DayStartHour       int                  `json:"dayStartHour,omitempty"`
	NightStartHour     int                  `json:"nightStartHour,omitempty"`
	LateNightStartHour int                  `json:"lateNightStartHour,omitempty"`
	WorkspaceRules     []WorkspaceThemeRule `json:"workspaceRules,omitempty"`
}

// DefaultPromptTemplates 提供开箱即用的轻量快捷提示词模板。
func DefaultPromptTemplates() []PromptTemplate {
	return []PromptTemplate{
		{
			ID:      "plan-first",
			Title:   "先给方案不改代码",
			Trigger: "plan",
			Content: "先分析根因并给出简洁的实现方案与影响范围，先不要修改任何代码，等我确认后再动手。",
		},
		{
			ID:      "review-diff",
			Title:   "审查当前改动",
			Trigger: "review",
			Content: "请检查当前工作区改动，重点排查边界条件、内存/资源泄漏、异常处理和潜在回归风险，按严重程度列出问题。",
		},
		{
			ID:      "add-tests",
			Title:   "补充单元测试",
			Trigger: "test",
			Content: "为刚才修改的核心逻辑补充最小但高价值的单元测试，覆盖正常路径和关键边界条件，并运行测试验证通过。",
		},
		{
			ID:      "explain-selection",
			Title:   "精简解释选中代码",
			Trigger: "explain",
			Content: "用简洁的中文解释下面这段代码的职责、数据流和潜在注意点：\n\n{{selection}}",
		},
	}
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}

// ValidatePromptTemplates 校验并规范化快捷提示词列表。
func ValidatePromptTemplates(items []PromptTemplate) ([]PromptTemplate, error) {
	if len(items) > MaxPromptTemplates {
		return nil, fmt.Errorf("快捷提示词最多支持 %d 条", MaxPromptTemplates)
	}
	out := make([]PromptTemplate, 0, len(items))
	seen := make(map[string]bool, len(items))
	for i, it := range items {
		title := strings.TrimSpace(it.Title)
		content := strings.TrimSpace(it.Content)
		if title == "" || content == "" {
			return nil, fmt.Errorf("第 %d 条快捷提示词的标题和内容不能为空", i+1)
		}
		id := strings.TrimSpace(it.ID)
		if id == "" {
			id = fmt.Sprintf("prompt-%d", i+1)
		}
		if seen[id] {
			id = fmt.Sprintf("%s-%d", id, i+1)
		}
		seen[id] = true
		trigger := strings.ToLower(strings.TrimSpace(it.Trigger))
		out = append(out, PromptTemplate{
			ID:      truncateRunes(id, 48),
			Title:   truncateRunes(title, MaxPromptTitleRunes),
			Trigger: truncateRunes(trigger, MaxPromptTriggerRunes),
			Content: truncateRunes(content, MaxPromptContentRunes),
		})
	}
	return out, nil
}

// ParsePromptTemplates 从原始配置值解析快捷提示词；未配置时返回内置默认模板。
func ParsePromptTemplates(raw any) []PromptTemplate {
	if raw == nil {
		return DefaultPromptTemplates()
	}
	b, err := json.Marshal(raw)
	if err != nil {
		return DefaultPromptTemplates()
	}
	var items []PromptTemplate
	if err := json.Unmarshal(b, &items); err != nil {
		return DefaultPromptTemplates()
	}
	if len(items) == 0 {
		return []PromptTemplate{}
	}
	valid, err := ValidatePromptTemplates(items)
	if err != nil {
		out := make([]PromptTemplate, 0, len(items))
		for i, it := range items {
			if len(out) >= MaxPromptTemplates {
				break
			}
			title := strings.TrimSpace(it.Title)
			content := strings.TrimSpace(it.Content)
			if title == "" || content == "" {
				continue
			}
			id := strings.TrimSpace(it.ID)
			if id == "" {
				id = fmt.Sprintf("prompt-%d", i+1)
			}
			out = append(out, PromptTemplate{
				ID:      truncateRunes(id, 48),
				Title:   truncateRunes(title, MaxPromptTitleRunes),
				Trigger: truncateRunes(strings.ToLower(strings.TrimSpace(it.Trigger)), MaxPromptTriggerRunes),
				Content: truncateRunes(content, MaxPromptContentRunes),
			})
		}
		return out
	}
	return valid
}

func PromptTemplatesEqual(a, b []PromptTemplate) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func (c AutoThemeConfig) IsEmpty() bool {
	return !c.ScheduleEnabled &&
		strings.TrimSpace(c.DayTheme) == "" &&
		strings.TrimSpace(c.NightTheme) == "" &&
		strings.TrimSpace(c.LateNightTheme) == "" &&
		len(c.WorkspaceRules) == 0
}

// ValidateAutoThemeConfig 校验并规范化自动切换主题配置（支持日间 / 夜间 / 深夜护眼三段式）。
func ValidateAutoThemeConfig(in AutoThemeConfig) (AutoThemeConfig, error) {
	out := AutoThemeConfig{
		ScheduleEnabled:    in.ScheduleEnabled,
		DayTheme:           strings.TrimSpace(in.DayTheme),
		NightTheme:         strings.TrimSpace(in.NightTheme),
		LateNightTheme:     strings.TrimSpace(in.LateNightTheme),
		DayStartHour:       in.DayStartHour,
		NightStartHour:     in.NightStartHour,
		LateNightStartHour: in.LateNightStartHour,
	}
	if out.DayStartHour == 0 && out.NightStartHour == 0 {
		out.DayStartHour = 7
		out.NightStartHour = 19
	}
	if out.LateNightStartHour == 0 && out.LateNightTheme != "" {
		out.LateNightStartHour = 23
	}
	if out.DayStartHour < 0 || out.DayStartHour > 23 {
		return AutoThemeConfig{}, fmt.Errorf("白天起始小时必须在 0-23 之间")
	}
	if out.NightStartHour < 0 || out.NightStartHour > 23 {
		return AutoThemeConfig{}, fmt.Errorf("夜晚起始小时必须在 0-23 之间")
	}
	if out.LateNightStartHour < 0 || out.LateNightStartHour > 23 {
		return AutoThemeConfig{}, fmt.Errorf("深夜起始小时必须在 0-23 之间")
	}
	if out.DayTheme != "" && !IsValidThemeID(out.DayTheme) {
		return AutoThemeConfig{}, fmt.Errorf("无效的白天主题 ID: %s", out.DayTheme)
	}
	if out.NightTheme != "" && !IsValidThemeID(out.NightTheme) {
		return AutoThemeConfig{}, fmt.Errorf("无效的夜晚主题 ID: %s", out.NightTheme)
	}
	if out.LateNightTheme != "" && !IsValidThemeID(out.LateNightTheme) {
		return AutoThemeConfig{}, fmt.Errorf("无效的深夜主题 ID: %s", out.LateNightTheme)
	}
	if len(in.WorkspaceRules) > MaxWorkspaceThemeRules {
		return AutoThemeConfig{}, fmt.Errorf("工作区主题规则最多支持 %d 条", MaxWorkspaceThemeRules)
	}
	for _, r := range in.WorkspaceRules {
		match := strings.TrimSpace(r.Match)
		theme := strings.TrimSpace(r.Theme)
		if match == "" || theme == "" {
			continue
		}
		if !IsValidThemeID(theme) {
			return AutoThemeConfig{}, fmt.Errorf("无效的规则主题 ID: %s", theme)
		}
		out.WorkspaceRules = append(out.WorkspaceRules, WorkspaceThemeRule{
			Match: truncateRunes(match, 64),
			Theme: theme,
		})
	}
	return out, nil
}

// ParseAutoThemeConfig 从原始配置值解析自动切主题配置，异常值安全回退。
func ParseAutoThemeConfig(raw any) AutoThemeConfig {
	if raw == nil {
		return AutoThemeConfig{DayStartHour: 7, NightStartHour: 19}
	}
	b, err := json.Marshal(raw)
	if err != nil {
		return AutoThemeConfig{DayStartHour: 7, NightStartHour: 19}
	}
	var in AutoThemeConfig
	if err := json.Unmarshal(b, &in); err != nil {
		return AutoThemeConfig{DayStartHour: 7, NightStartHour: 19}
	}
	valid, err := ValidateAutoThemeConfig(in)
	if err != nil {
		return AutoThemeConfig{DayStartHour: 7, NightStartHour: 19}
	}
	return valid
}

func AutoThemeConfigEqual(a, b AutoThemeConfig) bool {
	if a.ScheduleEnabled != b.ScheduleEnabled ||
		a.DayTheme != b.DayTheme ||
		a.NightTheme != b.NightTheme ||
		a.LateNightTheme != b.LateNightTheme ||
		a.DayStartHour != b.DayStartHour ||
		a.NightStartHour != b.NightStartHour ||
		a.LateNightStartHour != b.LateNightStartHour ||
		len(a.WorkspaceRules) != len(b.WorkspaceRules) {
		return false
	}
	for i := range a.WorkspaceRules {
		if a.WorkspaceRules[i] != b.WorkspaceRules[i] {
			return false
		}
	}
	return true
}
