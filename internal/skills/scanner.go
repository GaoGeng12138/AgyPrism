package skills

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	maxScannedSkills  = 500
	maxReportedIssues = 30
)

// ScanConfig 定义扫描器检查的根目录集合。
type ScanConfig struct {
	GlobalConfigDir string   // 默认 ~/.gemini/config
	WorkspaceDirs   []string // 可选：当前工作区根目录
}

// DefaultScanConfig 返回当前用户的默认 Antigravity Skill 扫描配置。
func DefaultScanConfig() ScanConfig {
	home, _ := os.UserHomeDir()
	cfg := ScanConfig{}
	if home != "" {
		cfg.GlobalConfigDir = filepath.Join(home, ".gemini", "config")
	}
	return cfg
}

// WatchDirs 返回需要监听的浅层目录列表（仅存在或即将存在的约定路径，绝不递归大型工程目录）。
func WatchDirs(cfg ScanConfig) []string {
	var dirs []string
	seen := map[string]bool{}
	add := func(d string) {
		d = strings.TrimSpace(d)
		if d == "" {
			return
		}
		clean := filepath.Clean(d)
		key := strings.ToLower(clean)
		if seen[key] {
			return
		}
		if fi, err := os.Stat(clean); err == nil && fi.IsDir() {
			seen[key] = true
			dirs = append(dirs, clean)
		}
	}
	if cfg.GlobalConfigDir != "" {
		add(filepath.Join(cfg.GlobalConfigDir, "skills"))
		add(filepath.Join(cfg.GlobalConfigDir, "plugins"))
	}
	for _, ws := range cfg.WorkspaceDirs {
		for _, sub := range []string{".agents", ".agent", "_agents", "_agent"} {
			add(filepath.Join(ws, sub, "skills"))
		}
	}
	return dirs
}

// Scan 浅层扫描全局、插件与工作区 Skill，返回规范化的健康度快照。
func Scan(cfg ScanConfig) *Snapshot {
	var issues []SkillIssue
	totalScanned := 0
	seenPaths := map[string]bool{}

	recordIssue := func(iss SkillIssue) {
		iss.ID = issueID(iss.Path, iss.Code)
		issues = append(issues, iss)
	}

	scanSkillsDir := func(skillsDir, scope, source string, readOnly bool) {
		entries, err := os.ReadDir(skillsDir)
		if err != nil {
			return
		}
		for _, ent := range entries {
			if totalScanned >= maxScannedSkills {
				return
			}
			name := ent.Name()
			if strings.HasPrefix(name, ".") {
				continue
			}
			dirPath := filepath.Join(skillsDir, name)
			// 仅处理目录（跳过普通文件或损坏符号链接）
			fi, statErr := os.Stat(dirPath)
			if statErr != nil || !fi.IsDir() {
				continue
			}
			normDir := strings.ToLower(filepath.Clean(dirPath))
			if seenPaths[normDir] {
				continue
			}
			seenPaths[normDir] = true
			totalScanned++

			skillFile, wrongCasePath := findSkillMarkdown(dirPath)
			if wrongCasePath != "" {
				recordIssue(SkillIssue{
					Name:     name,
					Scope:    scope,
					Source:   source,
					Path:     wrongCasePath,
					Dir:      dirPath,
					Code:     CodeWrongFilenameCase,
					Line:     1,
					Message:  fmt.Sprintf("文件名大小写不规范（发现 %s，应为 SKILL.md）", filepath.Base(wrongCasePath)),
					Fixable:  !readOnly,
					ReadOnly: readOnly,
				})
				continue
			}
			if skillFile == "" {
				recordIssue(SkillIssue{
					Name:     name,
					Scope:    scope,
					Source:   source,
					Path:     dirPath,
					Dir:      dirPath,
					Code:     CodeMissingSkillMD,
					Line:     0,
					Message:  "Skill 目录中缺少 SKILL.md 主文件",
					Fixable:  false,
					ReadOnly: readOnly,
				})
				continue
			}

			iss, vErr := validateSkillFile(skillFile)
			if vErr != nil {
				recordIssue(SkillIssue{
					Name:     name,
					Scope:    scope,
					Source:   source,
					Path:     skillFile,
					Dir:      dirPath,
					Code:     CodeInvalidUTF8,
					Message:  fmt.Sprintf("无法读取 SKILL.md：%v", vErr),
					Fixable:  false,
					ReadOnly: readOnly,
				})
				continue
			}
			if iss != nil {
				iss.Scope = scope
				iss.Source = source
				iss.ReadOnly = readOnly
				if readOnly {
					iss.Fixable = false
				}
				recordIssue(*iss)
			}
		}
	}

	scanSkillsJSON := func(jsonPath, scope, source string, readOnly bool) {
		raw, err := os.ReadFile(jsonPath)
		if err != nil {
			return
		}
		var parsed any
		if jErr := json.Unmarshal(raw, &parsed); jErr != nil {
			recordIssue(SkillIssue{
				Name:     filepath.Base(jsonPath),
				Scope:    scope,
				Source:   source,
				Path:     jsonPath,
				Dir:      filepath.Dir(jsonPath),
				Code:     CodeInvalidSkillsJSON,
				Line:     1,
				Message:  fmt.Sprintf("skills.json JSON 语法错误：%v", jErr),
				Fixable:  false,
				ReadOnly: readOnly,
			})
		}
	}

	// 1. 全局 Skills (~/.gemini/config/skills & skills.json)
	if cfg.GlobalConfigDir != "" {
		scanSkillsDir(filepath.Join(cfg.GlobalConfigDir, "skills"), "global", "", false)
		scanSkillsJSON(filepath.Join(cfg.GlobalConfigDir, "skills.json"), "global", "", false)

		// 2. 插件 Skills (~/.gemini/config/plugins/<plugin>/skills)
		pluginsDir := filepath.Join(cfg.GlobalConfigDir, "plugins")
		if pEntries, err := os.ReadDir(pluginsDir); err == nil {
			for _, pe := range pEntries {
				if totalScanned >= maxScannedSkills {
					break
				}
				if !pe.IsDir() || strings.HasPrefix(pe.Name(), ".") {
					continue
				}
				pSkillsDir := filepath.Join(pluginsDir, pe.Name(), "skills")
				scanSkillsDir(pSkillsDir, "plugin", pe.Name(), true)
			}
		}
	}

	// 3. 工作区根目录 Skills (<ws>/.agents/skills 等)
	for _, ws := range cfg.WorkspaceDirs {
		ws = strings.TrimSpace(ws)
		if ws == "" {
			continue
		}
		wsName := filepath.Base(filepath.Clean(ws))
		for _, sub := range []string{".agents", ".agent", "_agents", "_agent"} {
			base := filepath.Join(ws, sub)
			scanSkillsDir(filepath.Join(base, "skills"), "workspace", wsName, false)
			scanSkillsJSON(filepath.Join(base, "skills.json"), "workspace", wsName, false)
		}
	}

	sort.Slice(issues, func(i, j int) bool {
		if issues[i].Scope != issues[j].Scope {
			return issues[i].Scope < issues[j].Scope
		}
		if issues[i].Name != issues[j].Name {
			return issues[i].Name < issues[j].Name
		}
		return issues[i].Path < issues[j].Path
	})

	failedCount := len(issues)
	if len(issues) > maxReportedIssues {
		issues = issues[:maxReportedIssues]
	}

	return &Snapshot{
		Sig:          computeSnapshotSig(failedCount, issues),
		FailedCount:  failedCount,
		TotalScanned: totalScanned,
		Items:        issues,
		UpdatedAt:    time.Now().UnixMilli(),
	}
}

// findSkillMarkdown 在单个 skill 目录内精确查找 SKILL.md，同时检测大小写不规范的情况。
func findSkillMarkdown(dir string) (exactPath string, wrongCasePath string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", ""
	}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		if name == "SKILL.md" {
			return filepath.Join(dir, name), ""
		}
		if strings.EqualFold(name, "SKILL.md") && wrongCasePath == "" {
			wrongCasePath = filepath.Join(dir, name)
		}
	}
	return "", wrongCasePath
}

func issueID(path string, code IssueCode) string {
	h := sha256.Sum256([]byte(strings.ToLower(filepath.Clean(path)) + "|" + string(code)))
	return hex.EncodeToString(h[:6])
}

func computeSnapshotSig(failedCount int, issues []SkillIssue) string {
	if failedCount == 0 {
		return "ok:0"
	}
	h := sha256.New()
	fmt.Fprintf(h, "%d|", failedCount)
	for _, it := range issues {
		fmt.Fprintf(h, "%s|%s|%d|%s|%t\n", it.Path, it.Code, it.Line, it.Message, it.Fixable)
	}
	return hex.EncodeToString(h.Sum(nil)[:8])
}
