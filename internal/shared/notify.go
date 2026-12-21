package shared

import (
	"context"
	"strings"
	"sync"
	"time"
)

const (
	maxNotifyTitleRunes = 80
	maxNotifyBodyRunes  = 240
	notifyCooldown      = 3 * time.Second
	notifyExecTimeout   = 6 * time.Second
)

var (
	notifyMu     sync.Mutex
	lastNotifyAt time.Time
)

func sanitizeNotifyText(raw string, maxRunes int) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	s = strings.NewReplacer("\r\n", " ", "\n", " ", "\r", " ", "\t", " ").Replace(s)
	r := []rune(s)
	if len(r) > maxRunes {
		return string(r[:maxRunes]) + "…"
	}
	return s
}

// SendDesktopNotification 以零外部依赖方式异步触发当前平台的原生桌面通知，
// 内置冷却节流与超时保护，绝不阻塞调用方。
func SendDesktopNotification(title, body, kind string) bool {
	return sendDesktopNotification(title, body, kind, false)
}

// SendTestDesktopNotification 立即触发一次测试桌面通知（跳过冷却节流）。
func SendTestDesktopNotification(title, body string) bool {
	return sendDesktopNotification(title, body, "test", true)
}

func sendDesktopNotification(title, body, kind string, force bool) bool {
	t := sanitizeNotifyText(title, maxNotifyTitleRunes)
	b := sanitizeNotifyText(body, maxNotifyBodyRunes)
	if t == "" {
		return false
	}
	now := time.Now()
	notifyMu.Lock()
	if !force && !lastNotifyAt.IsZero() && now.Sub(lastNotifyAt) < notifyCooldown {
		notifyMu.Unlock()
		return false
	}
	lastNotifyAt = now
	notifyMu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), notifyExecTimeout)
	defer cancel()
	return sendPlatformNotification(ctx, t, b, kind) == nil
}
