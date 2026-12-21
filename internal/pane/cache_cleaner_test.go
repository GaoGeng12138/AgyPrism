package pane

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

func TestScanAndCleanBrainCache(t *testing.T) {
	base := t.TempDir()
	restoreDir := SetBrainBaseDirForTest(base)
	defer restoreDir()

	var trashed []string
	restoreTrash := shared.SetTrashFuncForTest(func(absPath string) error {
		trashed = append(trashed, absPath)
		return os.RemoveAll(absPath)
	})
	defer restoreTrash()

	brainDir := filepath.Join(base, "brain")
	recDir := filepath.Join(base, "browser_recordings")

	// 1. 活跃会话（刚刚修改，应受 24h 保护）
	activeID := "11111111-1111-1111-1111-111111111111"
	activeScratch := filepath.Join(brainDir, activeID, "scratch")
	if err := os.MkdirAll(activeScratch, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(activeScratch, "tmp.py"), make([]byte, 2048), 0o644); err != nil {
		t.Fatal(err)
	}

	// 2. 非活跃旧会话（10 天前，含 scratch 与 .user_uploaded）
	oldID := "22222222-2222-2222-2222-222222222222"
	oldSess := filepath.Join(brainDir, oldID)
	oldScratch := filepath.Join(oldSess, "scratch")
	oldUploads := filepath.Join(oldSess, ".user_uploaded")
	if err := os.MkdirAll(oldScratch, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(oldUploads, 0o755); err != nil {
		t.Fatal(err)
	}
	oldFile1 := filepath.Join(oldScratch, "analyze.py")
	oldFile2 := filepath.Join(oldUploads, "shot.png")
	if err := os.WriteFile(oldFile1, make([]byte, 4096), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(oldFile2, make([]byte, 8192), 0o644); err != nil {
		t.Fatal(err)
	}
	oldTime := time.Now().Add(-10 * 24 * time.Hour)
	for _, p := range []string{oldFile1, oldFile2, oldScratch, oldUploads, oldSess} {
		_ = os.Chtimes(p, oldTime, oldTime)
	}

	// 3. 旧浏览器截图目录
	oldRec := filepath.Join(recDir, "rec-old")
	if err := os.MkdirAll(oldRec, 0o755); err != nil {
		t.Fatal(err)
	}
	recFile := filepath.Join(oldRec, "frame.webp")
	if err := os.WriteFile(recFile, make([]byte, 3000), 0o644); err != nil {
		t.Fatal(err)
	}
	_ = os.Chtimes(recFile, oldTime, oldTime)
	_ = os.Chtimes(oldRec, oldTime, oldTime)

	api := &API{}
	rep, err := api.ScanBrainCache(7)
	if err != nil {
		t.Fatalf("ScanBrainCache failed: %v", err)
	}
	if rep.SessionCount != 2 || rep.ActiveProtectedCount != 1 || rep.InactiveCount != 1 {
		t.Fatalf("unexpected counts: %+v", rep)
	}
	if rep.CleanableScratch != 4096 || rep.CleanableUploads != 8192 || rep.CleanableRecordings != 3000 {
		t.Fatalf("unexpected cleanable bytes: %+v", rep)
	}

	// 拒绝直接清理活跃会话
	if _, err := api.CleanBrainCache("session", 7, activeID); err == nil {
		t.Fatal("expected error when cleaning active session")
	}

	// 清理非活跃 scratch：应仅移动 oldScratch，不动 activeScratch
	res, err := api.CleanBrainCache("scratch", 7, "")
	if err != nil {
		t.Fatalf("CleanBrainCache(scratch) failed: %v", err)
	}
	if res.MovedCount != 1 || res.FreedBytes != 4096 {
		t.Fatalf("unexpected scratch clean result: %+v", res)
	}
	if _, err := os.Stat(activeScratch); err != nil {
		t.Fatalf("active scratch should remain intact: %v", err)
	}
	if _, err := os.Stat(oldScratch); !os.IsNotExist(err) {
		t.Fatalf("old scratch should be moved to trash")
	}

	// 清理旧会话与浏览器截图
	resRec, err := api.CleanBrainCache("recordings", 7, "")
	if err != nil || resRec.MovedCount != 1 {
		t.Fatalf("CleanBrainCache(recordings) unexpected: %+v, err=%v", resRec, err)
	}
	resOld, err := api.CleanBrainCache("inactive", 7, "")
	if err != nil || resOld.MovedCount != 1 {
		t.Fatalf("CleanBrainCache(inactive) unexpected: %+v, err=%v", resOld, err)
	}
	if len(trashed) != 3 {
		t.Fatalf("expected 3 trashed items, got %d: %v", len(trashed), trashed)
	}
}
