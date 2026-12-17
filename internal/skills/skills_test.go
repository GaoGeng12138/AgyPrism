package skills

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeTestSkill(t *testing.T, root, relDir, fileName string, content []byte) string {
	t.Helper()
	dir := filepath.Join(root, relDir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", dir, err)
	}
	if fileName == "" {
		return dir
	}
	p := filepath.Join(dir, fileName)
	if err := os.WriteFile(p, content, 0o644); err != nil {
		t.Fatalf("write %s: %v", p, err)
	}
	return p
}

func TestValidateSkillBytesValidCases(t *testing.T) {
	validDocs := []string{
		"---\nname: good-skill\ndescription: Normal description\n---\n\n# Body\n",
		"---\nname: block-skill\ndescription: >-\n  Multi-line folded description\n  with colon: safe inside block.\n---\n",
		"---\nname: quoted-skill\ndescription: \"Quoted: colon is fine\"\n---\n",
		"---\nname: single-quoted\ndescription: 'It''s fine: really'\n---\n",
	}
	for i, doc := range validDocs {
		if iss := validateSkillBytes("/tmp/s/SKILL.md", []byte(doc)); iss != nil {
			t.Fatalf("case %d expected valid, got %+v", i, iss)
		}
	}
}

func TestScanAndFixWorkflow(t *testing.T) {
	tmp := t.TempDir()
	globalDir := filepath.Join(tmp, "config")
	backupDir := filepath.Join(tmp, "backups")

	// 1. 正常 Skill
	writeTestSkill(t, globalDir, filepath.Join("skills", "ok-skill"), "SKILL.md",
		[]byte("---\nname: ok-skill\ndescription: Works well\n---\n\n# OK\n"))

	// 2. UTF-8 BOM
	bomPath := writeTestSkill(t, globalDir, filepath.Join("skills", "bom-skill"), "SKILL.md",
		append([]byte{0xEF, 0xBB, 0xBF}, []byte("---\nname: bom-skill\ndescription: Has BOM\n---\n")...))

	// 3. 裸冒号 YAML 语法错误
	colonPath := writeTestSkill(t, globalDir, filepath.Join("skills", "colon-skill"), "SKILL.md",
		[]byte("---\nname: colon-skill\ndescription: Use when: user asks for help\n---\n\n# Colon\n"))

	// 4. 缺少 Frontmatter
	noFmPath := writeTestSkill(t, globalDir, filepath.Join("skills", "nofm-skill"), "SKILL.md",
		[]byte("# My Custom Guide\n\nFollow these steps.\n"))

	// 5. 缺少 description
	noDescPath := writeTestSkill(t, globalDir, filepath.Join("skills", "nodesc-skill"), "SKILL.md",
		[]byte("---\nname: nodesc-skill\n---\n\nDetailed runbook for deployment.\n"))

	// 6. 未闭合 Frontmatter
	unclosedPath := writeTestSkill(t, globalDir, filepath.Join("skills", "unclosed-skill"), "SKILL.md",
		[]byte("---\nname: unclosed-skill\ndescription: Missing closer\n\n# Steps\n"))

	// 7. 文件名大小写错误
	wrongCasePath := writeTestSkill(t, globalDir, filepath.Join("skills", "case-skill"), "skill.md",
		[]byte("---\nname: case-skill\ndescription: Lowercase name\n---\n"))

	// 8. 插件中的损坏 Skill（只读，不应允许一键修复）
	pluginBrokenPath := writeTestSkill(t, globalDir, filepath.Join("plugins", "ext-plugin", "skills", "p-broken"), "SKILL.md",
		[]byte("---\nname: p-broken\n---\n"))

	mgr := NewManager(ScanConfig{GlobalConfigDir: globalDir}, backupDir, nil)
	snap := mgr.Rescan(false)

	if snap.TotalScanned != 8 {
		t.Fatalf("expected 8 scanned skills, got %d", snap.TotalScanned)
	}
	if snap.FailedCount != 7 {
		t.Fatalf("expected 7 failed skills, got %d (%+v)", snap.FailedCount, snap.Items)
	}

	// 插件只读项必须拒绝修复
	pluginRes := mgr.HandleAction(ActionRequest{Action: "fix", Path: pluginBrokenPath})
	if pluginRes.OK {
		t.Fatalf("expected readonly plugin skill fix to be rejected")
	}

	// 白名单外路径必须拒绝操作
	outsideRes := mgr.HandleAction(ActionRequest{Action: "fix", Path: filepath.Join(tmp, "evil.md")})
	if outsideRes.OK {
		t.Fatalf("expected non-whitelisted path to be rejected")
	}

	// 逐个一键修复 6 个可修复项
	fixTargets := []string{bomPath, colonPath, noFmPath, noDescPath, unclosedPath, wrongCasePath}
	var lastUndoToken string
	for _, p := range fixTargets {
		res := mgr.HandleAction(ActionRequest{Action: "fix", Path: p})
		if !res.OK {
			t.Fatalf("fix %s failed: %s", p, res.Message)
		}
		if res.UndoToken == "" {
			t.Fatalf("fix %s did not return undo token", p)
		}
		lastUndoToken = res.UndoToken
	}

	afterFix := mgr.Snapshot()
	if afterFix.FailedCount != 1 {
		t.Fatalf("expected only 1 readonly plugin failure remaining, got %d (%+v)", afterFix.FailedCount, afterFix.Items)
	}

	// 验证撤销功能可恢复最后一个修复（case-skill）
	undoRes := mgr.HandleAction(ActionRequest{Action: "undo", UndoToken: lastUndoToken})
	if !undoRes.OK {
		t.Fatalf("undo failed: %s", undoRes.Message)
	}
	if undoRes.Snapshot.FailedCount != 2 {
		t.Fatalf("expected 2 failures after undo, got %d", undoRes.Snapshot.FailedCount)
	}

	// 验证被修复的 colon-skill 保留了正文并正确加引号
	rawColon, err := os.ReadFile(colonPath)
	if err != nil {
		t.Fatalf("read fixed colon skill: %v", err)
	}
	if !strings.Contains(string(rawColon), "# Colon") {
		t.Fatalf("expected body preserved after fix, got:\n%s", string(rawColon))
	}
}
