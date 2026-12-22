package pane

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

const (
	brainActiveProtectWindow = 24 * time.Hour
	defaultInactiveCleanDays = 7
	maxTopBrainSessions      = 10
)

var brainSessionIDRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{4,127}$`)

// BrainSessionItem 描述单个会话目录的磁盘占用摘要。
type BrainSessionItem struct {
	ID           string `json:"id"`
	TotalBytes   int64  `json:"totalBytes"`
	ScratchBytes int64  `json:"scratchBytes"`
	UploadsBytes int64  `json:"uploadsBytes"`
	ModifiedAt   string `json:"modifiedAt"`
	AgeHours     int    `json:"ageHours"`
	Active       bool   `json:"active"`
	HasScratch   bool   `json:"hasScratch"`
	HasUploads   bool   `json:"hasUploads"`
}

// BrainCacheReport 是按需扫描 Antigravity 本地会话缓存返回的结构化体检报告。
type BrainCacheReport struct {
	BaseDir              string             `json:"baseDir"`
	BrainDir             string             `json:"brainDir"`
	RecordingsDir        string             `json:"recordingsDir"`
	TotalBytes           int64              `json:"totalBytes"`
	ScratchBytes         int64              `json:"scratchBytes"`
	UploadsBytes         int64              `json:"uploadsBytes"`
	RecordingsBytes      int64              `json:"recordingsBytes"`
	InactiveBytes        int64              `json:"inactiveBytes"`
	CleanableScratch     int64              `json:"cleanableScratchBytes"`
	CleanableUploads     int64              `json:"cleanableUploadsBytes"`
	CleanableRecordings  int64              `json:"cleanableRecordingsBytes"`
	SessionCount         int                `json:"sessionCount"`
	InactiveCount        int                `json:"inactiveCount"`
	ActiveProtectedCount int                `json:"activeProtectedCount"`
	InactiveDays         int                `json:"inactiveDays"`
	ScannedAt            string             `json:"scannedAt"`
	TopSessions          []BrainSessionItem `json:"topSessions"`
}

// BrainCacheCleanResult 描述一次回收站清理的结果与刷新后的体检报告。
type BrainCacheCleanResult struct {
	Scope      string           `json:"scope"`
	MovedCount int              `json:"movedCount"`
	FreedBytes int64            `json:"freedBytes"`
	Skipped    int              `json:"skipped"`
	Errors     []string         `json:"errors,omitempty"`
	Report     BrainCacheReport `json:"report"`
}

var brainBaseDirOverride string

// SetBrainBaseDirForTest 在测试中覆写 ~/.gemini/antigravity 扫描根目录。
func SetBrainBaseDirForTest(dir string) func() {
	prev := brainBaseDirOverride
	brainBaseDirOverride = dir
	return func() { brainBaseDirOverride = prev }
}

func resolveAntigravityDataDir() (string, error) {
	if strings.TrimSpace(brainBaseDirOverride) != "" {
		return filepath.Clean(brainBaseDirOverride), nil
	}
	home, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(home) == "" {
		return "", fmt.Errorf("无法定位用户主目录")
	}
	candidates := []string{
		filepath.Join(home, ".gemini", "antigravity"),
		filepath.Join(home, ".gemini", "antigravity-ide"),
	}
	for _, dir := range candidates {
		if st, err := os.Stat(filepath.Join(dir, "brain")); err == nil && st.IsDir() {
			return dir, nil
		}
	}
	return candidates[0], nil
}

// dirSizeAndLatestMtime 递归统计目录内普通文件总字节数与最新修改时间，绝不跟随符号链接。
func dirSizeAndLatestMtime(root string) (int64, time.Time) {
	info, err := os.Lstat(root)
	if err != nil || info.Mode()&os.ModeSymlink != 0 {
		return 0, time.Time{}
	}
	latest := info.ModTime()
	if !info.IsDir() {
		return info.Size(), latest
	}
	var total int64
	var fileLatest time.Time
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		fi, err := d.Info()
		if err != nil {
			return nil
		}
		if !d.IsDir() {
			total += fi.Size()
			if fi.ModTime().After(fileLatest) {
				fileLatest = fi.ModTime()
			}
		} else if fi.ModTime().After(latest) {
			latest = fi.ModTime()
		}
		return nil
	})
	// 优先以实际内容文件的最新修改时间为准，避免删除 scratch 等子目录刷新父目录 mtime 导致旧会话被误判为活跃
	if !fileLatest.IsZero() {
		return total, fileLatest
	}
	return total, latest
}

func isWithinDir(baseDir, target string) bool {
	rel, err := filepath.Rel(baseDir, target)
	if err != nil {
		return false
	}
	clean := filepath.Clean(rel)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return false
	}
	return true
}

// ScanBrainCache 按需扫描 Antigravity 本地 brain/ 与 browser_recordings/ 占用情况（无常驻后台开销）。
func (a *API) ScanBrainCache(inactiveDays int) (BrainCacheReport, error) {
	if inactiveDays <= 0 {
		inactiveDays = defaultInactiveCleanDays
	}
	if inactiveDays > 365 {
		inactiveDays = 365
	}
	baseDir, err := resolveAntigravityDataDir()
	if err != nil {
		return BrainCacheReport{}, err
	}
	brainDir := filepath.Join(baseDir, "brain")
	recDir := filepath.Join(baseDir, "browser_recordings")
	now := time.Now()
	inactiveCutoff := now.Add(-time.Duration(inactiveDays) * 24 * time.Hour)
	activeCutoff := now.Add(-brainActiveProtectWindow)

	rep := BrainCacheReport{
		BaseDir:       baseDir,
		BrainDir:      brainDir,
		RecordingsDir: recDir,
		InactiveDays:  inactiveDays,
		ScannedAt:     now.Format(time.RFC3339),
		TopSessions:   []BrainSessionItem{},
	}

	var sessions []BrainSessionItem
	if entries, err := os.ReadDir(brainDir); err == nil {
		for _, ent := range entries {
			if !ent.IsDir() || ent.Type()&os.ModeSymlink != 0 {
				continue
			}
			name := ent.Name()
			if !brainSessionIDRe.MatchString(name) {
				continue
			}
			sessPath := filepath.Join(brainDir, name)
			total, latest := dirSizeAndLatestMtime(sessPath)
			scratchPath := filepath.Join(sessPath, "scratch")
			uploadsPath := filepath.Join(sessPath, ".user_uploaded")
			scratchSz, _ := dirSizeAndLatestMtime(scratchPath)
			uploadsSz, _ := dirSizeAndLatestMtime(uploadsPath)

			_, scratchErr := os.Lstat(scratchPath)
			_, uploadsErr := os.Lstat(uploadsPath)
			hasScratch := scratchErr == nil
			hasUploads := uploadsErr == nil

			active := !latest.IsZero() && latest.After(activeCutoff)
			ageHours := 0
			if !latest.IsZero() && now.After(latest) {
				ageHours = int(now.Sub(latest).Hours())
			}

			rep.SessionCount++
			rep.TotalBytes += total
			rep.ScratchBytes += scratchSz
			rep.UploadsBytes += uploadsSz
			if active {
				rep.ActiveProtectedCount++
			} else {
				rep.CleanableScratch += scratchSz
				rep.CleanableUploads += uploadsSz
				if !latest.IsZero() && latest.Before(inactiveCutoff) {
					rep.InactiveCount++
					rep.InactiveBytes += total
				}
			}

			sessions = append(sessions, BrainSessionItem{
				ID:           name,
				TotalBytes:   total,
				ScratchBytes: scratchSz,
				UploadsBytes: uploadsSz,
				ModifiedAt:   latest.Format("2006-01-02 15:04"),
				AgeHours:     ageHours,
				Active:       active,
				HasScratch:   hasScratch,
				HasUploads:   hasUploads,
			})
		}
	}

	if entries, err := os.ReadDir(recDir); err == nil {
		for _, ent := range entries {
			if ent.Type()&os.ModeSymlink != 0 {
				continue
			}
			p := filepath.Join(recDir, ent.Name())
			sz, latest := dirSizeAndLatestMtime(p)
			rep.RecordingsBytes += sz
			rep.TotalBytes += sz
			if latest.IsZero() || !latest.After(activeCutoff) {
				rep.CleanableRecordings += sz
			}
		}
	}

	sort.Slice(sessions, func(i, j int) bool {
		if sessions[i].TotalBytes != sessions[j].TotalBytes {
			return sessions[i].TotalBytes > sessions[j].TotalBytes
		}
		return sessions[i].ID < sessions[j].ID
	})
	if len(sessions) > maxTopBrainSessions {
		sessions = sessions[:maxTopBrainSessions]
	}
	rep.TopSessions = sessions
	return rep, nil
}

// CleanBrainCache 将指定范围的冗余会话缓存安全移入系统回收站（自动保护 24h 内活跃会话）。
func (a *API) CleanBrainCache(scope string, olderThanDays int, sessionID string) (BrainCacheCleanResult, error) {
	scope = strings.ToLower(strings.TrimSpace(scope))
	switch scope {
	case "scratch", "uploads", "recordings", "inactive", "session":
	default:
		return BrainCacheCleanResult{}, fmt.Errorf("不支持的清理范围: %s", scope)
	}
	if olderThanDays <= 0 {
		olderThanDays = defaultInactiveCleanDays
	}
	if olderThanDays > 365 {
		olderThanDays = 365
	}

	baseDir, err := resolveAntigravityDataDir()
	if err != nil {
		return BrainCacheCleanResult{}, err
	}
	brainDir := filepath.Join(baseDir, "brain")
	recDir := filepath.Join(baseDir, "browser_recordings")
	now := time.Now()
	activeCutoff := now.Add(-brainActiveProtectWindow)
	inactiveCutoff := now.Add(-time.Duration(olderThanDays) * 24 * time.Hour)

	res := BrainCacheCleanResult{Scope: scope}
	trashTarget := func(target, rootGuard string, bytes int64) {
		if !isWithinDir(rootGuard, target) {
			res.Skipped++
			return
		}
		fi, err := os.Lstat(target)
		if err != nil {
			return
		}
		if fi.Mode()&os.ModeSymlink != 0 {
			res.Skipped++
			return
		}
		if err := shared.MoveToTrash(target); err != nil {
			res.Errors = append(res.Errors, fmt.Sprintf("%s: %v", filepath.Base(target), err))
			return
		}
		res.MovedCount++
		res.FreedBytes += bytes
	}

	if scope == "recordings" {
		if entries, err := os.ReadDir(recDir); err == nil {
			for _, ent := range entries {
				if ent.Type()&os.ModeSymlink != 0 {
					res.Skipped++
					continue
				}
				p := filepath.Join(recDir, ent.Name())
				sz, latest := dirSizeAndLatestMtime(p)
				if !latest.IsZero() && latest.After(activeCutoff) {
					res.Skipped++
					continue
				}
				trashTarget(p, recDir, sz)
			}
		}
	} else if scope == "session" {
		sid := strings.TrimSpace(sessionID)
		if !brainSessionIDRe.MatchString(sid) {
			return BrainCacheCleanResult{}, fmt.Errorf("无效的会话 ID")
		}
		sessPath := filepath.Join(brainDir, sid)
		if !isWithinDir(brainDir, sessPath) {
			return BrainCacheCleanResult{}, fmt.Errorf("非法路径")
		}
		sz, latest := dirSizeAndLatestMtime(sessPath)
		if !latest.IsZero() && latest.After(activeCutoff) {
			return BrainCacheCleanResult{}, fmt.Errorf("该会话在 24 小时内活跃，已受保护拒绝清理")
		}
		trashTarget(sessPath, brainDir, sz)
	} else {
		if entries, err := os.ReadDir(brainDir); err == nil {
			for _, ent := range entries {
				if !ent.IsDir() || ent.Type()&os.ModeSymlink != 0 {
					continue
				}
				name := ent.Name()
				if !brainSessionIDRe.MatchString(name) {
					continue
				}
				sessPath := filepath.Join(brainDir, name)
				total, latest := dirSizeAndLatestMtime(sessPath)
				if !latest.IsZero() && latest.After(activeCutoff) {
					res.Skipped++
					continue
				}
				switch scope {
				case "scratch":
					p := filepath.Join(sessPath, "scratch")
					if sz, _ := dirSizeAndLatestMtime(p); sz > 0 {
						trashTarget(p, brainDir, sz)
					} else if _, err := os.Lstat(p); err == nil {
						trashTarget(p, brainDir, 0)
					}
				case "uploads":
					p := filepath.Join(sessPath, ".user_uploaded")
					if sz, _ := dirSizeAndLatestMtime(p); sz > 0 {
						trashTarget(p, brainDir, sz)
					} else if _, err := os.Lstat(p); err == nil {
						trashTarget(p, brainDir, 0)
					}
				case "inactive":
					if !latest.IsZero() && latest.Before(inactiveCutoff) {
						trashTarget(sessPath, brainDir, total)
					}
				}
			}
		}
	}

	rep, repErr := a.ScanBrainCache(olderThanDays)
	if repErr == nil {
		res.Report = rep
	}
	return res, nil
}

// OpenBrainCacheDir 在系统文件管理器中打开 Antigravity brain/ 目录或指定会话子目录。
func (a *API) OpenBrainCacheDir(sessionID string) (string, error) {
	baseDir, err := resolveAntigravityDataDir()
	if err != nil {
		return "", err
	}
	brainDir := filepath.Join(baseDir, "brain")
	target := brainDir
	if sid := strings.TrimSpace(sessionID); sid != "" {
		if !brainSessionIDRe.MatchString(sid) {
			return "", fmt.Errorf("无效的会话 ID")
		}
		cand := filepath.Join(brainDir, sid)
		if !isWithinDir(brainDir, cand) {
			return "", fmt.Errorf("非法会话路径")
		}
		target = cand
	}
	if _, err := os.Stat(target); err != nil {
		target = baseDir
	}
	if a.OpenDir == nil {
		return target, fmt.Errorf("当前环境不支持打开本地目录")
	}
	return target, a.OpenDir(target)
}
