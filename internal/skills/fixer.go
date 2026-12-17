package skills

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	maxBackupFiles = 20
	maxFixPasses   = 4
)

type undoEntry struct {
	OriginalPath string
	CurrentPath  string
	BackupPath   string
	WasRename    bool
	CreatedAt    time.Time
}

// Manager 管理 Skill 健康度快照、路径白名单、安全一键修复与撤销记录。
type Manager struct {
	cfg       ScanConfig
	backupDir string
	onChange  func(*Snapshot)

	mu        sync.Mutex
	snapshot  *Snapshot
	undoStore map[string]undoEntry
}

// NewManager 创建 Skill 健康度管理器；backupDir 用于保存一键修复前的原文件副本。
func NewManager(cfg ScanConfig, backupDir string, onChange func(*Snapshot)) *Manager {
	return &Manager{
		cfg:       cfg,
		backupDir: strings.TrimSpace(backupDir),
		onChange:  onChange,
		undoStore: make(map[string]undoEntry),
	}
}

// WatchDirs 返回当前配置下需要监听的浅层 Skill 目录列表。
func (m *Manager) WatchDirs() []string {
	m.mu.Lock()
	cfg := m.cfg
	m.mu.Unlock()
	return WatchDirs(cfg)
}

// Snapshot 返回当前缓存的最新快照（未扫描时返回 nil）。
func (m *Manager) Snapshot() *Snapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.snapshot
}

// Rescan 执行一次浅层扫描；仅当快照签名变化或 forceNotify=true 时回调 onChange。
func (m *Manager) Rescan(forceNotify bool) *Snapshot {
	m.mu.Lock()
	cfg := m.cfg
	m.mu.Unlock()

	snap := Scan(cfg)

	m.mu.Lock()
	prevSig := ""
	if m.snapshot != nil {
		prevSig = m.snapshot.Sig
	}
	changed := prevSig != snap.Sig
	m.snapshot = snap
	cb := m.onChange
	m.mu.Unlock()

	if cb != nil && (changed || forceNotify) {
		cb(snap)
	}
	return snap
}

// HandleAction 处理来自主界面 CDP Binding 的 Skill 操作，所有文件路径均经过当前快照白名单校验。
func (m *Manager) HandleAction(req ActionRequest) ActionResult {
	res := ActionResult{
		ReqID:  req.ReqID,
		Action: strings.TrimSpace(req.Action),
		Path:   strings.TrimSpace(req.Path),
	}

	switch res.Action {
	case "rescan":
		snap := m.Rescan(true)
		res.OK = true
		res.Snapshot = snap
		res.Message = "已重新扫描 Skills"
		return res

	case "reveal":
		iss, ok := m.findWhitelistedIssue(res.Path)
		if !ok {
			res.Message = "目标路径不在已检测的 Skill 列表中，已拒绝操作"
			return res
		}
		if err := revealPathInOS(iss.Path); err != nil {
			res.Message = fmt.Sprintf("定位文件失败：%v", err)
			return res
		}
		res.OK = true
		res.Message = "已在文件管理器中定位"
		return res

	case "open":
		iss, ok := m.findWhitelistedIssue(res.Path)
		if !ok {
			res.Message = "目标路径不在已检测的 Skill 列表中，已拒绝操作"
			return res
		}
		if err := openPathInOS(iss.Path); err != nil {
			res.Message = fmt.Sprintf("打开文件失败：%v", err)
			return res
		}
		res.OK = true
		res.Message = "已打开文件"
		return res

	case "fix":
		iss, ok := m.findWhitelistedIssue(res.Path)
		if !ok {
			res.Message = "目标路径不在已检测的 Skill 列表中，已拒绝修复"
			return res
		}
		if iss.ReadOnly {
			res.Message = "插件自带 Skill 为只读，不支持自动修改，请打开查看"
			return res
		}
		if !iss.Fixable {
			res.Message = "该错误无法确定性自动修复，请打开文件手动编辑"
			return res
		}
		token, msg, err := m.fixIssue(iss)
		snap := m.Rescan(true)
		res.Snapshot = snap
		if err != nil {
			res.Message = err.Error()
			return res
		}
		res.OK = true
		res.UndoToken = token
		res.Message = msg
		return res

	case "undo":
		token := strings.TrimSpace(req.UndoToken)
		if token == "" {
			res.Message = "缺少撤销凭证"
			return res
		}
		if err := m.undoFix(token); err != nil {
			res.Message = err.Error()
			res.Snapshot = m.Rescan(false)
			return res
		}
		res.OK = true
		res.Snapshot = m.Rescan(true)
		res.Message = "已撤销修改并恢复原文件"
		return res

	default:
		res.Message = "未知的 Skill 操作类型"
		return res
	}
}

func (m *Manager) findWhitelistedIssue(targetPath string) (SkillIssue, bool) {
	if strings.TrimSpace(targetPath) == "" {
		return SkillIssue{}, false
	}
	want := normalizePathKey(targetPath)
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.snapshot == nil {
		return SkillIssue{}, false
	}
	for _, it := range m.snapshot.Items {
		if normalizePathKey(it.Path) == want {
			return it, true
		}
	}
	return SkillIssue{}, false
}

func (m *Manager) fixIssue(iss SkillIssue) (undoToken string, msg string, err error) {
	origPath := iss.Path
	curPath := origPath
	wasRename := false

	// 1. 写入前备份原文件（仅常规文件）
	origBytes, readErr := os.ReadFile(origPath)
	if readErr != nil {
		return "", "", fmt.Errorf("读取原文件失败：%w", readErr)
	}
	backupPath, bkErr := m.saveBackup(origPath, origBytes)
	if bkErr != nil {
		return "", "", fmt.Errorf("创建修复前备份失败：%w", bkErr)
	}

	rollback := func() {
		if wasRename && curPath != origPath {
			_ = os.Remove(curPath)
		}
		_ = writeFileAtomic(origPath, origBytes)
	}

	// 2. 处理文件名大小写错误
	if iss.Code == CodeWrongFilenameCase {
		targetPath := filepath.Join(filepath.Dir(origPath), "SKILL.md")
		if rErr := renameCaseSafe(origPath, targetPath); rErr != nil {
			rollback()
			return "", "", fmt.Errorf("重命名为 SKILL.md 失败：%w", rErr)
		}
		curPath = targetPath
		wasRename = true
	}

	// 3. 多轮确定性内容修复（最多 maxFixPasses 轮，解决复合格式错误）
	curBytes := origBytes
	modifiedContent := false
	for pass := 0; pass < maxFixPasses; pass++ {
		nextIss := validateSkillBytes(curPath, curBytes)
		if nextIss == nil {
			break
		}
		if !nextIss.Fixable {
			rollback()
			return "", "", fmt.Errorf("自动修复后仍存在需手动处理的错误：%s", nextIss.Message)
		}
		patched, changed, pErr := applyDeterministicFix(curPath, curBytes, nextIss)
		if pErr != nil || !changed {
			rollback()
			if pErr != nil {
				return "", "", pErr
			}
			return "", "", fmt.Errorf("无法自动修复：%s", nextIss.Message)
		}
		curBytes = patched
		modifiedContent = true
	}

	// 4. 最终复验，确保修复后一定能通过解析
	if finalIss := validateSkillBytes(curPath, curBytes); finalIss != nil {
		rollback()
		return "", "", fmt.Errorf("修复复验未通过，已自动回滚：%s", finalIss.Message)
	}

	if modifiedContent {
		if wErr := writeFileAtomic(curPath, curBytes); wErr != nil {
			rollback()
			return "", "", fmt.Errorf("写入修复结果失败：%w", wErr)
		}
	}

	token := generateUndoToken()
	m.mu.Lock()
	m.undoStore[token] = undoEntry{
		OriginalPath: origPath,
		CurrentPath:  curPath,
		BackupPath:   backupPath,
		WasRename:    wasRename,
		CreatedAt:    time.Now(),
	}
	// 限制内存中的撤销映射容量，避免长会话无限增长
	if len(m.undoStore) > maxBackupFiles {
		pruneOldestUndo(m.undoStore)
	}
	m.mu.Unlock()

	return token, "已自动修复并验证通过", nil
}

func (m *Manager) undoFix(token string) error {
	m.mu.Lock()
	entry, ok := m.undoStore[token]
	if ok {
		delete(m.undoStore, token)
	}
	m.mu.Unlock()
	if !ok {
		return errors.New("撤销凭证已过期或不存在")
	}

	origBytes, err := os.ReadFile(entry.BackupPath)
	if err != nil {
		return fmt.Errorf("读取备份文件失败：%w", err)
	}

	if entry.WasRename && !strings.EqualFold(entry.CurrentPath, entry.OriginalPath) {
		_ = os.Remove(entry.CurrentPath)
	} else if entry.WasRename && entry.CurrentPath != entry.OriginalPath {
		if rErr := renameCaseSafe(entry.CurrentPath, entry.OriginalPath); rErr != nil {
			return fmt.Errorf("恢复原文件名失败：%w", rErr)
		}
	}
	if wErr := writeFileAtomic(entry.OriginalPath, origBytes); wErr != nil {
		return fmt.Errorf("恢复原文件内容失败：%w", wErr)
	}
	return nil
}

func (m *Manager) saveBackup(srcPath string, data []byte) (string, error) {
	dir := m.backupDir
	if dir == "" {
		dir = filepath.Join(os.TempDir(), "agyprism-skill-backups")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	base := sanitizeSkillName(filepath.Base(filepath.Dir(srcPath)))
	name := fmt.Sprintf("%d-%s-%s.bak", time.Now().UnixMilli(), base, generateUndoToken()[:6])
	dst := filepath.Join(dir, name)
	if err := os.WriteFile(dst, data, 0o600); err != nil {
		return "", err
	}
	pruneBackupDir(dir, maxBackupFiles)
	return dst, nil
}

// applyDeterministicFix 对已知可安全修复的错误执行确定性改写。
func applyDeterministicFix(filePath string, data []byte, iss *SkillIssue) ([]byte, bool, error) {
	dirName := sanitizeSkillName(filepath.Base(filepath.Dir(filePath)))
	if dirName == "" {
		dirName = "custom-skill"
	}

	switch iss.Code {
	case CodeUTF8BOM:
		if bytes.HasPrefix(data, utf8BOM) {
			return data[len(utf8BOM):], true, nil
		}
		return data, false, nil

	case CodeEmptyFile:
		tpl := fmt.Sprintf("---\nname: %s\ndescription: %s\n---\n\n# %s\n",
			dirName,
			quoteYAMLString(fmt.Sprintf("Use this skill for %s workflows.", dirName)),
			dirName,
		)
		return []byte(tpl), true, nil

	case CodeMissingFrontmatter:
		text := normalizeLF(string(data))
		desc := extractFallbackDescription(text, dirName)
		header := fmt.Sprintf("---\nname: %s\ndescription: %s\n---\n\n", dirName, quoteYAMLString(desc))
		return []byte(header + strings.TrimLeft(text, "\n")), true, nil

	case CodeUnclosedFrontmatter:
		text := normalizeLF(string(data))
		lines := strings.Split(text, "\n")
		insertAt := findUnclosedFrontmatterEnd(lines)
		if insertAt <= 1 {
			return nil, false, errors.New("无法确定 Frontmatter 结束位置，请手动补充 ---")
		}
		out := make([]string, 0, len(lines)+1)
		out = append(out, lines[:insertAt]...)
		out = append(out, "---")
		out = append(out, lines[insertAt:]...)
		return []byte(strings.Join(out, "\n")), true, nil

	case CodeMissingName:
		return insertFrontmatterField(data, "name", dirName)

	case CodeMissingDescription:
		text := normalizeLF(string(data))
		body := extractMarkdownBody(text)
		desc := extractFallbackDescription(body, dirName)
		return insertFrontmatterField(data, "description", quoteYAMLString(desc))

	case CodeInvalidYAML:
		return fixYAMLLine(data, iss.Line)

	default:
		return data, false, fmt.Errorf("错误类型 %s 不支持自动修复", iss.Code)
	}
}

func insertFrontmatterField(data []byte, key, formattedVal string) ([]byte, bool, error) {
	text := normalizeLF(string(data))
	lines := strings.Split(text, "\n")
	closeIdx := -1
	for i := 1; i < len(lines); i++ {
		t := strings.TrimSpace(lines[i])
		if t == "---" || t == "..." {
			closeIdx = i
			break
		}
	}
	if closeIdx == -1 {
		return data, false, errors.New("未找到 Frontmatter 结束分隔符")
	}

	// 如果已存在空值同名字段（例如 `name:`），直接原地补值
	prefix := key + ":"
	for i := 1; i < closeIdx; i++ {
		if strings.HasPrefix(lines[i], prefix) && strings.TrimSpace(lines[i][len(prefix):]) == "" {
			lines[i] = prefix + " " + formattedVal
			return []byte(strings.Join(lines, "\n")), true, nil
		}
	}

	out := make([]string, 0, len(lines)+1)
	out = append(out, lines[:closeIdx]...)
	out = append(out, prefix+" "+formattedVal)
	out = append(out, lines[closeIdx:]...)
	return []byte(strings.Join(out, "\n")), true, nil
}

func fixYAMLLine(data []byte, lineNum int) ([]byte, bool, error) {
	text := normalizeLF(string(data))
	lines := strings.Split(text, "\n")
	idx := lineNum - 1
	if idx < 1 || idx >= len(lines) {
		return data, false, errors.New("报错行号超出范围")
	}

	orig := lines[idx]
	fixed := orig

	// 1. 替换行首 Tab 为两个空格
	if strings.HasPrefix(fixed, "\t") {
		leadingTabs := 0
		for leadingTabs < len(fixed) && fixed[leadingTabs] == '\t' {
			leadingTabs++
		}
		fixed = strings.Repeat("  ", leadingTabs) + fixed[leadingTabs:]
		lines[idx] = fixed
		return []byte(strings.Join(lines, "\n")), fixed != orig, nil
	}

	// 2. 修复顶层 key: value 行的冒号空格或值引号问题
	colonIdx := strings.IndexByte(fixed, ':')
	if colonIdx <= 0 {
		return data, false, errors.New("该行缺少键值对冒号，无法自动修复")
	}
	key := strings.TrimSpace(fixed[:colonIdx])
	val := strings.TrimSpace(fixed[colonIdx+1:])
	if val == "" {
		return data, false, errors.New("字段值为空，无法推断修复内容")
	}

	// 去掉破损的首尾单/双引号后再用标准双引号安全包裹
	unwrapped := val
	if strings.HasPrefix(unwrapped, "\"") {
		unwrapped = strings.TrimPrefix(unwrapped, "\"")
		unwrapped = strings.TrimSuffix(unwrapped, "\"")
	} else if strings.HasPrefix(unwrapped, "'") {
		unwrapped = strings.TrimPrefix(unwrapped, "'")
		unwrapped = strings.TrimSuffix(unwrapped, "'")
	}
	fixed = key + ": " + quoteYAMLString(strings.TrimSpace(unwrapped))
	if fixed == orig {
		return data, false, errors.New("未能生成有效的 YAML 修复结果")
	}
	lines[idx] = fixed
	return []byte(strings.Join(lines, "\n")), true, nil
}

func findUnclosedFrontmatterEnd(lines []string) int {
	lastField := -1
	for i := 1; i < len(lines); i++ {
		trimmed := strings.TrimSpace(lines[i])
		if trimmed == "" {
			if lastField > 0 {
				return i
			}
			continue
		}
		if strings.HasPrefix(trimmed, "#") && !strings.HasPrefix(lines[i], " ") {
			if lastField > 0 {
				return i
			}
		}
		if strings.Contains(lines[i], ":") || strings.HasPrefix(lines[i], " ") || strings.HasPrefix(lines[i], "\t") {
			lastField = i
			continue
		}
		if lastField > 0 {
			return i
		}
	}
	if lastField > 0 {
		return lastField + 1
	}
	return -1
}

var nonSlugRe = regexp.MustCompile(`[^a-z0-9-]+`)

func sanitizeSkillName(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	s = strings.ReplaceAll(s, "_", "-")
	s = strings.ReplaceAll(s, " ", "-")
	s = nonSlugRe.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-")
	if len(s) > 48 {
		s = strings.TrimRight(s[:48], "-")
	}
	return s
}

func extractMarkdownBody(text string) string {
	lines := strings.Split(text, "\n")
	if len(lines) > 0 && strings.TrimSpace(lines[0]) == "---" {
		for i := 1; i < len(lines); i++ {
			t := strings.TrimSpace(lines[i])
			if t == "---" || t == "..." {
				return strings.Join(lines[i+1:], "\n")
			}
		}
	}
	return text
}

func extractFallbackDescription(body, dirName string) string {
	for _, line := range strings.Split(body, "\n") {
		t := strings.TrimSpace(line)
		if t == "" || strings.HasPrefix(t, "```") || strings.HasPrefix(t, "---") {
			continue
		}
		t = strings.TrimLeft(t, "#>-* ")
		t = strings.TrimSpace(t)
		if len([]rune(t)) >= 4 {
			runes := []rune(t)
			if len(runes) > 120 {
				t = string(runes[:120])
			}
			return t
		}
	}
	return fmt.Sprintf("Use this skill for %s workflows.", dirName)
}

func quoteYAMLString(s string) string {
	s = strings.ReplaceAll(s, "\\", "\\\\")
	s = strings.ReplaceAll(s, "\"", "\\\"")
	s = strings.ReplaceAll(s, "\n", " ")
	s = strings.ReplaceAll(s, "\r", "")
	return "\"" + s + "\""
}

func normalizeLF(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	return strings.ReplaceAll(s, "\r", "\n")
}

func renameCaseSafe(src, dst string) error {
	if src == dst {
		return nil
	}
	tmp := dst + ".agfix.tmp"
	if err := os.Rename(src, tmp); err != nil {
		return err
	}
	if err := os.Rename(tmp, dst); err != nil {
		_ = os.Rename(tmp, src)
		return err
	}
	return nil
}

func writeFileAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".agskill-*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		// Windows 上 Rename 到已存在文件可能失败，回退直接覆盖
		if wErr := os.WriteFile(path, data, 0o644); wErr != nil {
			_ = os.Remove(tmpPath)
			return wErr
		}
		_ = os.Remove(tmpPath)
	}
	return nil
}

func generateUndoToken() string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

func normalizePathKey(p string) string {
	return strings.ToLower(filepath.Clean(strings.TrimSpace(p)))
}

func pruneOldestUndo(store map[string]undoEntry) {
	var oldestKey string
	var oldestTime time.Time
	for k, v := range store {
		if oldestKey == "" || v.CreatedAt.Before(oldestTime) {
			oldestKey = k
			oldestTime = v.CreatedAt
		}
	}
	if oldestKey != "" {
		delete(store, oldestKey)
	}
}

func pruneBackupDir(dir string, keep int) {
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) <= keep {
		return
	}
	type fileInfo struct {
		name string
		mod  time.Time
	}
	files := make([]fileInfo, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		if fi, err := e.Info(); err == nil {
			files = append(files, fileInfo{name: e.Name(), mod: fi.ModTime()})
		}
	}
	if len(files) <= keep {
		return
	}
	sort.Slice(files, func(i, j int) bool {
		return files[i].mod.Before(files[j].mod)
	})
	for i := 0; i < len(files)-keep; i++ {
		_ = os.Remove(filepath.Join(dir, files[i].name))
	}
}
