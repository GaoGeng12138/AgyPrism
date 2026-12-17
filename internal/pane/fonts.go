package pane

import (
	"encoding/binary"
	"os"
	"sort"
	"strings"
	"unicode/utf16"
)

// FontListResult 返回本机已安装字体家族名列表。
type FontListResult struct {
	Fonts []string `json:"fonts"`
	Count int      `json:"count"`
}

// ListSystemFonts 按需扫描当前系统已安装的字体家族名（去重、排序）。
func ListSystemFonts() FontListResult {
	raw := scanInstalledSystemFonts()
	dedup := make(map[string]string, len(raw))
	for _, entry := range raw {
		for _, part := range splitFontDisplayParts(entry) {
			name := normalizeFontFamilyName(part)
			if name == "" || strings.HasPrefix(name, "@") {
				continue
			}
			key := strings.ToLower(name)
			if _, exists := dedup[key]; !exists {
				dedup[key] = name
			}
		}
	}
	out := make([]string, 0, len(dedup))
	for _, v := range dedup {
		out = append(out, v)
	}
	sort.Slice(out, func(i, j int) bool {
		return strings.ToLower(out[i]) < strings.ToLower(out[j])
	})
	return FontListResult{Fonts: out, Count: len(out)}
}

// splitFontDisplayParts 处理 Windows 注册表中以 " & " 合并的 TTC 字体集名称。
func splitFontDisplayParts(raw string) []string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil
	}
	// 先移除末尾括号格式标记如 (TrueType) / (OpenType) / (All res)
	if idx := strings.LastIndex(s, "("); idx > 0 && strings.HasSuffix(s, ")") {
		tag := strings.ToLower(strings.TrimSpace(s[idx+1 : len(s)-1]))
		if strings.Contains(tag, "truetype") || strings.Contains(tag, "opentype") || strings.Contains(tag, "all res") || strings.Contains(tag, "type 1") {
			s = strings.TrimSpace(s[:idx])
		}
	}
	if !strings.Contains(s, " & ") {
		return []string{s}
	}
	return strings.Split(s, " & ")
}

var fontStyleSuffixes = []string{
	" ExtraBold Italic", " ExtraLight Italic", " SemiBold Italic", " DemiBold Italic",
	" Bold Italic", " Light Italic", " Medium Italic", " Thin Italic", " Black Italic",
	" Heavy Italic", " Regular Italic", " Oblique", " Italic",
	" ExtraBold", " ExtraLight", " SemiBold", " DemiBold", " UltraLight", " UltraBold",
	" Bold", " Regular", " Medium", " Light", " Thin", " Black", " Heavy", " Book",
	" Condensed", " Extended", " Narrow",
}

func normalizeFontFamilyName(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	// 去除最多两层常见字重/斜体后缀，保留干净家族名（如 "JetBrains Mono Bold Italic" -> "JetBrains Mono"）
	for round := 0; round < 2; round++ {
		trimmed := false
		lower := strings.ToLower(s)
		for _, suf := range fontStyleSuffixes {
			if len(s) > len(suf) && strings.HasSuffix(lower, strings.ToLower(suf)) {
				s = strings.TrimSpace(s[:len(s)-len(suf)])
				trimmed = true
				break
			}
		}
		if !trimmed {
			break
		}
	}
	// 过滤掉明显非字体或含非法 CSS 字符的名称
	if len(s) > 120 || strings.ContainsAny(s, ";{}\r\n\\<>") {
		return ""
	}
	return s
}

// parseSFNTFontFamily 从 SFNT (TTF/OTF/TTC) 的 name 表提取字体家族名（优先 nameID=16，其次 nameID=1）。
func parseSFNTFontFamily(f *os.File, isTTC bool) string {
	var fontOffset int64
	if isTTC {
		// TTC Header: tag(4) + major(2) + minor(2) + numFonts(4) + offsetTable[0](4)
		var hdr [16]byte
		if _, err := f.ReadAt(hdr[:], 0); err != nil {
			return ""
		}
		if binary.BigEndian.Uint32(hdr[8:12]) == 0 {
			return ""
		}
		fontOffset = int64(binary.BigEndian.Uint32(hdr[12:16]))
	}
	var offsetTbl [12]byte
	if _, err := f.ReadAt(offsetTbl[:], fontOffset); err != nil {
		return ""
	}
	numTables := int(binary.BigEndian.Uint16(offsetTbl[4:6]))
	if numTables <= 0 || numTables > 256 {
		return ""
	}
	dir := make([]byte, numTables*16)
	if _, err := f.ReadAt(dir, fontOffset+12); err != nil {
		return ""
	}
	var nameOff, nameLen uint32
	for i := 0; i < numTables; i++ {
		rec := dir[i*16 : (i+1)*16]
		if string(rec[0:4]) == "name" {
			nameOff = binary.BigEndian.Uint32(rec[8:12])
			nameLen = binary.BigEndian.Uint32(rec[12:16])
			break
		}
	}
	if nameOff == 0 || nameLen < 6 || nameLen > 4*1024*1024 {
		return ""
	}
	buf := make([]byte, nameLen)
	if _, err := f.ReadAt(buf, int64(nameOff)); err != nil {
		return ""
	}
	count := int(binary.BigEndian.Uint16(buf[2:4]))
	strOff := int(binary.BigEndian.Uint16(buf[4:6]))
	if 6+count*12 > len(buf) || strOff > len(buf) {
		return ""
	}

	bestScore := -1
	bestName := ""
	for i := 0; i < count; i++ {
		rec := buf[6+i*12 : 6+(i+1)*12]
		platformID := binary.BigEndian.Uint16(rec[0:2])
		encodingID := binary.BigEndian.Uint16(rec[2:4])
		langID := binary.BigEndian.Uint16(rec[4:6])
		nameID := binary.BigEndian.Uint16(rec[6:8])
		length := int(binary.BigEndian.Uint16(rec[8:10]))
		offset := int(binary.BigEndian.Uint16(rec[10:12]))
		if nameID != 1 && nameID != 16 {
			continue
		}
		start := strOff + offset
		if length <= 0 || start < 0 || start+length > len(buf) {
			continue
		}
		rawBytes := buf[start : start+length]
		var decoded string
		if platformID == 3 || platformID == 0 {
			if len(rawBytes)%2 != 0 {
				continue
			}
			u16 := make([]uint16, len(rawBytes)/2)
			for j := range u16 {
				u16[j] = binary.BigEndian.Uint16(rawBytes[j*2 : j*2+2])
			}
			decoded = strings.TrimSpace(string(utf16.Decode(u16)))
		} else if platformID == 1 && encodingID == 0 {
			decoded = strings.TrimSpace(string(rawBytes))
		} else {
			continue
		}
		if decoded == "" {
			continue
		}
		// 优先级：Windows Unicode 英文(0x0409)或简中(0x0804)，nameID=16 优先于 nameID=1
		score := 0
		if nameID == 16 {
			score += 20
		}
		if platformID == 3 {
			score += 10
			if langID == 0x0409 {
				score += 5
			} else if langID == 0x0804 {
				score += 4
			}
		} else if platformID == 0 {
			score += 6
		}
		if score > bestScore {
			bestScore = score
			bestName = decoded
		}
	}
	return normalizeFontFamilyName(bestName)
}
