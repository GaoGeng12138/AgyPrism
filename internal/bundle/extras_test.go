package bundle

import "testing"

func TestValidatePromptTemplatesAndAutoTheme(t *testing.T) {
	defs := DefaultPromptTemplates()
	if len(defs) == 0 {
		t.Fatalf("expected non-empty default prompt templates")
	}
	valid, err := ValidatePromptTemplates([]PromptTemplate{
		{Title: " 审查代码 ", Trigger: " Review ", Content: " 请帮我 review "},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if valid[0].Trigger != "review" || valid[0].Title != "审查代码" {
		t.Fatalf("unexpected normalized prompt: %+v", valid[0])
	}
	if _, err := ValidatePromptTemplates([]PromptTemplate{{Title: "", Content: "abc"}}); err == nil {
		t.Fatalf("expected error on empty prompt title")
	}

	at, err := ValidateAutoThemeConfig(AutoThemeConfig{
		ScheduleEnabled: true,
		DayTheme:        "washi",
		NightTheme:      "eclipse",
		DayStartHour:    8,
		NightStartHour:  20,
		WorkspaceRules:  []WorkspaceThemeRule{{Match: "AgyPrism", Theme: "monolith"}},
	})
	if err != nil {
		t.Fatalf("unexpected autoTheme error: %v", err)
	}
	if !at.ScheduleEnabled || len(at.WorkspaceRules) != 1 || at.WorkspaceRules[0].Theme != "monolith" {
		t.Fatalf("unexpected validated autoTheme: %+v", at)
	}
	if _, err := ValidateAutoThemeConfig(AutoThemeConfig{DayStartHour: 25}); err == nil {
		t.Fatalf("expected error on invalid hour")
	}
}
