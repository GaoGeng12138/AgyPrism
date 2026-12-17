package skills

import (
	"bytes"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

const maxHeaderBytes = 8192

var utf8BOM = []byte{0xEF, 0xBB, 0xBF}

// parsedFrontmatter 保存从 SKILL.md 头部解析出的关键信息。
type parsedFrontmatter struct {
	Name          string
	Description   string
	Fields        map[string]string
	EndLine       int // 结束分隔符 --- 所在的 1-based 行号
	BodyStartByte int
}

// validateSkillFile 仅读取文件前 8KB，校验编码、Frontmatter 格式与必填字段。
func validateSkillFile(filePath string) (*SkillIssue, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	buf := make([]byte, maxHeaderBytes+1)
	n, readErr := io.ReadFull(f, buf)
	if readErr != nil && readErr != io.EOF && readErr != io.ErrUnexpectedEOF {
		return nil, readErr
	}
	data := buf[:n]
	truncated := n > maxHeaderBytes
	if truncated {
		data = data[:maxHeaderBytes]
		// 避免截断在多字节 UTF-8 字符中间，向前退到合法边界
		for len(data) > 0 && !utf8.Valid(data[max(0, len(data)-4):]) {
			data = data[:len(data)-1]
		}
	}

	return validateSkillBytes(filePath, data), nil
}

// validateSkillBytes 对 SKILL.md 头部字节内容做确定性解析与校验。
func validateSkillBytes(filePath string, data []byte) *SkillIssue {
	dir := filepath.Dir(filePath)
	fallbackName := filepath.Base(dir)

	if len(bytes.TrimSpace(data)) == 0 {
		return &SkillIssue{
			Name:    fallbackName,
			Path:    filePath,
			Dir:     dir,
			Code:    CodeEmptyFile,
			Line:    1,
			Message: "SKILL.md 文件为空，缺少 Frontmatter 和说明内容",
			Fixable: true,
		}
	}

	if !utf8.Valid(data) {
		return &SkillIssue{
			Name:    fallbackName,
			Path:    filePath,
			Dir:     dir,
			Code:    CodeInvalidUTF8,
			Line:    1,
			Message: "文件不是有效的 UTF-8 编码，Antigravity 无法解析",
			Fixable: false,
		}
	}

	if bytes.HasPrefix(data, utf8BOM) {
		return &SkillIssue{
			Name:    fallbackName,
			Path:    filePath,
			Dir:     dir,
			Code:    CodeUTF8BOM,
			Line:    1,
			Message: "文件开头包含 UTF-8 BOM 隐藏字符，导致 Frontmatter 分隔符识别失败",
			Fixable: true,
		}
	}

	text := strings.ReplaceAll(string(data), "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	lines := strings.Split(text, "\n")

	if len(lines) == 0 || strings.TrimSpace(lines[0]) != "---" {
		return &SkillIssue{
			Name:    fallbackName,
			Path:    filePath,
			Dir:     dir,
			Code:    CodeMissingFrontmatter,
			Line:    1,
			Message: "文件开头缺少 YAML Frontmatter（必须以 --- 开头）",
			Fixable: true,
		}
	}

	closeIdx := -1
	for i := 1; i < len(lines); i++ {
		trimmed := strings.TrimSpace(lines[i])
		if trimmed == "---" || trimmed == "..." {
			closeIdx = i
			break
		}
	}
	if closeIdx == -1 {
		return &SkillIssue{
			Name:    fallbackName,
			Path:    filePath,
			Dir:     dir,
			Code:    CodeUnclosedFrontmatter,
			Line:    1,
			Message: "YAML Frontmatter 未闭合（缺少结束分隔符 ---）",
			Fixable: true,
		}
	}

	fmLines := lines[1:closeIdx]
	fm, yamlIssue := parseFrontmatterLines(fmLines)
	if yamlIssue != nil {
		yamlIssue.Name = fallbackName
		yamlIssue.Path = filePath
		yamlIssue.Dir = dir
		return yamlIssue
	}

	nameVal := strings.TrimSpace(fm.Name)
	descVal := strings.TrimSpace(fm.Description)

	if nameVal == "" {
		return &SkillIssue{
			Name:    fallbackName,
			Path:    filePath,
			Dir:     dir,
			Code:    CodeMissingName,
			Line:    2,
			Message: "Frontmatter 缺少必填字段 name",
			Fixable: true,
		}
	}
	if descVal == "" {
		return &SkillIssue{
			Name:    nameVal,
			Path:    filePath,
			Dir:     dir,
			Code:    CodeMissingDescription,
			Line:    2,
			Message: "Frontmatter 缺少必填字段 description",
			Fixable: true,
		}
	}

	return nil
}

// parseFrontmatterLines 解析 Frontmatter 行并精准定位常见 YAML 语法错误。
func parseFrontmatterLines(lines []string) (*parsedFrontmatter, *SkillIssue) {
	fm := &parsedFrontmatter{
		Fields: make(map[string]string, 4),
	}

	var curKey string
	var inBlockScalar bool
	var blockIndent int
	var blockBuf []string

	flushBlock := func() {
		if curKey != "" && len(blockBuf) > 0 {
			fm.Fields[curKey] = strings.TrimSpace(strings.Join(blockBuf, " "))
		}
		blockBuf = nil
		inBlockScalar = false
		blockIndent = 0
	}

	for idx, rawLine := range lines {
		lineNum := idx + 2 // 第 1 行是起始 ---

		if strings.HasPrefix(rawLine, "\t") {
			return nil, &SkillIssue{
				Code:    CodeInvalidYAML,
				Line:    lineNum,
				Message: fmt.Sprintf("第 %d 行包含 Tab 缩进，YAML 仅允许空格缩进", lineNum),
				Fixable: true,
			}
		}

		trimmed := strings.TrimSpace(rawLine)
		indent := countLeadingSpaces(rawLine)

		// 处理块标量（| / > / >- / |-）的续行
		if inBlockScalar {
			if trimmed == "" {
				continue
			}
			if indent > 0 {
				if blockIndent == 0 {
					blockIndent = indent
				}
				blockBuf = append(blockBuf, trimmed)
				continue
			}
			flushBlock()
		}

		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}

		// 处理未带 |/> 的缩进续行或嵌套项
		if indent > 0 {
			if curKey == "" {
				return nil, &SkillIssue{
					Code:    CodeInvalidYAML,
					Line:    lineNum,
					Message: fmt.Sprintf("第 %d 行存在意外的缩进", lineNum),
					Fixable: false,
				}
			}
			// 支持普通折行字符串续行或子列表/子属性
			if !strings.HasPrefix(trimmed, "-") && !strings.Contains(trimmed, ":") {
				if prev := fm.Fields[curKey]; prev != "" {
					fm.Fields[curKey] = prev + " " + trimmed
				} else {
					fm.Fields[curKey] = trimmed
				}
			}
			continue
		}

		// 顶层键值对：key: value
		colonIdx := strings.IndexByte(rawLine, ':')
		if colonIdx <= 0 {
			return nil, &SkillIssue{
				Code:    CodeInvalidYAML,
				Line:    lineNum,
				Message: fmt.Sprintf("第 %d 行缺少冒号分隔符，不是合法的 YAML 键值对", lineNum),
				Fixable: false,
			}
		}

		key := strings.TrimSpace(rawLine[:colonIdx])
		if key == "" || strings.ContainsAny(key, " \t\"'") {
			return nil, &SkillIssue{
				Code:    CodeInvalidYAML,
				Line:    lineNum,
				Message: fmt.Sprintf("第 %d 行字段名 %q 格式非法", lineNum, key),
				Fixable: false,
			}
		}

		rest := rawLine[colonIdx+1:]
		if rest != "" && rest[0] != ' ' && rest[0] != '\t' {
			return nil, &SkillIssue{
				Code:    CodeInvalidYAML,
				Line:    lineNum,
				Message: fmt.Sprintf("第 %d 行冒号后缺少空格（字段 %s）", lineNum, key),
				Fixable: true,
			}
		}
		if strings.HasPrefix(rest, "\t") {
			return nil, &SkillIssue{
				Code:    CodeInvalidYAML,
				Line:    lineNum,
				Message: fmt.Sprintf("第 %d 行冒号后包含 Tab 字符（字段 %s）", lineNum, key),
				Fixable: true,
			}
		}

		val := strings.TrimSpace(rest)
		curKey = key

		if val == "" {
			fm.Fields[key] = ""
			continue
		}

		if isYAMLBlockIndicator(val) {
			inBlockScalar = true
			blockIndent = 0
			blockBuf = nil
			continue
		}

		parsedVal, errMsg, fixable := parseYAMLScalarValue(val, lineNum, key)
		if errMsg != "" {
			return nil, &SkillIssue{
				Code:    CodeInvalidYAML,
				Line:    lineNum,
				Message: errMsg,
				Fixable: fixable,
			}
		}
		fm.Fields[key] = parsedVal
	}

	flushBlock()
	fm.Name = fm.Fields["name"]
	fm.Description = fm.Fields["description"]
	return fm, nil
}

func isYAMLBlockIndicator(val string) bool {
	switch val {
	case "|", "|-", "|+", ">", ">-", ">+":
		return true
	default:
		return false
	}
}

func parseYAMLScalarValue(val string, lineNum int, key string) (parsed string, errMsg string, fixable bool) {
	if len(val) == 0 {
		return "", "", false
	}
	first := val[0]

	// 双引号字符串
	if first == '"' {
		endIdx := findClosingDoubleQuote(val)
		if endIdx == -1 {
			return "", fmt.Sprintf("第 %d 行字段 %s 的双引号未闭合", lineNum, key), true
		}
		trailing := strings.TrimSpace(val[endIdx+1:])
		if trailing != "" && !strings.HasPrefix(trailing, "#") {
			return "", fmt.Sprintf("第 %d 行字段 %s 引号后存在多余内容", lineNum, key), true
		}
		return unescapeDoubleQuoted(val[1:endIdx]), "", false
	}

	// 单引号字符串
	if first == '\'' {
		endIdx := findClosingSingleQuote(val)
		if endIdx == -1 {
			return "", fmt.Sprintf("第 %d 行字段 %s 的单引号未闭合", lineNum, key), true
		}
		trailing := strings.TrimSpace(val[endIdx+1:])
		if trailing != "" && !strings.HasPrefix(trailing, "#") {
			return "", fmt.Sprintf("第 %d 行字段 %s 引号后存在多余内容", lineNum, key), true
		}
		return strings.ReplaceAll(val[1:endIdx], "''", "'"), "", false
	}

	// 未加引号的流式集合：必须闭合，否则 YAML 解析失败
	if first == '[' || first == '{' {
		wantClose := byte(']')
		if first == '{' {
			wantClose = '}'
		}
		if val[len(val)-1] != wantClose {
			return "", fmt.Sprintf("第 %d 行字段 %s 以 %c 开头但未闭合，若为普通文本需加引号", lineNum, key, first), true
		}
		return val, "", false
	}

	// YAML 保留起始符号不能裸写
	if first == '@' || first == '`' || first == '*' || first == '&' || first == '!' || first == '%' {
		return "", fmt.Sprintf("第 %d 行字段 %s 以 YAML 特殊字符 %c 开头，需加引号", lineNum, key, first), true
	}

	// 去掉行尾注释（仅当 # 前有空格时）
	cleaned := stripInlineComment(val)

	// 裸字符串包含 ": " 或以 ":" 结尾会导致 YAML 解析为非法映射
	if strings.Contains(cleaned, ": ") || strings.HasSuffix(cleaned, ":") {
		return "", fmt.Sprintf("第 %d 行字段 %s 包含未加引号的冒号，会导致 YAML 解析失败", lineNum, key), true
	}

	return cleaned, "", false
}

func findClosingDoubleQuote(s string) int {
	escaped := false
	for i := 1; i < len(s); i++ {
		if escaped {
			escaped = false
			continue
		}
		if s[i] == '\\' {
			escaped = true
			continue
		}
		if s[i] == '"' {
			return i
		}
	}
	return -1
}

func findClosingSingleQuote(s string) int {
	for i := 1; i < len(s); i++ {
		if s[i] == '\'' {
			if i+1 < len(s) && s[i+1] == '\'' {
				i++
				continue
			}
			return i
		}
	}
	return -1
}

func unescapeDoubleQuoted(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			i++
			switch s[i] {
			case 'n':
				b.WriteByte('\n')
			case 't':
				b.WriteByte('\t')
			case 'r':
				b.WriteByte('\r')
			case '"':
				b.WriteByte('"')
			case '\\':
				b.WriteByte('\\')
			default:
				b.WriteByte('\\')
				b.WriteByte(s[i])
			}
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

func stripInlineComment(s string) string {
	for i := 1; i < len(s); i++ {
		if s[i] == '#' && (s[i-1] == ' ' || s[i-1] == '\t') {
			return strings.TrimSpace(s[:i])
		}
	}
	return strings.TrimSpace(s)
}

func countLeadingSpaces(s string) int {
	n := 0
	for n < len(s) && s[n] == ' ' {
		n++
	}
	return n
}
