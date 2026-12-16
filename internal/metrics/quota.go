package metrics

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"time"
)

// ModelQuota 表示单个模型当前的剩余额度与重置时间信息
type ModelQuota struct {
	Label             string   `json:"label"`
	Model             string   `json:"model,omitempty"`
	RemainingFraction *float64 `json:"remainingFraction,omitempty"`
	ResetTime         string   `json:"resetTime,omitempty"`
}

// QuotaSnapshot 表示一次语言服务配额快照及去重签名
type QuotaSnapshot struct {
	UpdatedAtMs int64        `json:"updatedAtMs"`
	Sig         string       `json:"sig"`
	Models      []ModelQuota `json:"models"`
}

const quotaRefreshInterval = 30 * time.Second

// IsAuthenticated 检查宿主 LanguageServer 当前是否已完成账号登录。
// 当用户处于未登录引导页或正在浏览器中执行 Google OAuth 回调时返回 false，避免自动重拉杀掉本地 OAuth 回调监听端口。
func (c *LSClient) IsAuthenticated(ctx context.Context) bool {
	if c == nil {
		return false
	}
	var resp struct {
		UserStatus struct {
			Name                   string `json:"name"`
			Email                  string `json:"email"`
			CascadeModelConfigData struct {
				ClientModelConfigs []struct {
					Label string `json:"label"`
				} `json:"clientModelConfigs"`
			} `json:"cascadeModelConfigData"`
		} `json:"userStatus"`
	}
	if err := c.call(ctx, "GetUserStatus", struct{}{}, &resp); err != nil {
		return false
	}
	return strings.TrimSpace(resp.UserStatus.Email) != "" ||
		strings.TrimSpace(resp.UserStatus.Name) != "" ||
		len(resp.UserStatus.CascadeModelConfigData.ClientModelConfigs) > 0
}

// GetModelQuotas 调用 LanguageServerService/GetUserStatus 获取各模型的剩余额度信息
func (c *LSClient) GetModelQuotas(ctx context.Context) ([]ModelQuota, error) {
	if c == nil {
		return nil, nil
	}
	var resp struct {
		UserStatus struct {
			CascadeModelConfigData struct {
				ClientModelConfigs []struct {
					Label        string `json:"label"`
					ModelOrAlias struct {
						Model string `json:"model"`
					} `json:"modelOrAlias"`
					QuotaInfo *struct {
						RemainingFraction *float64 `json:"remainingFraction"`
						ResetTime         string   `json:"resetTime"`
					} `json:"quotaInfo"`
				} `json:"clientModelConfigs"`
			} `json:"cascadeModelConfigData"`
		} `json:"userStatus"`
	}
	if err := c.call(ctx, "GetUserStatus", struct{}{}, &resp); err != nil {
		return nil, err
	}
	configs := resp.UserStatus.CascadeModelConfigData.ClientModelConfigs
	out := make([]ModelQuota, 0, len(configs))
	for _, cfg := range configs {
		label := strings.TrimSpace(cfg.Label)
		modelID := strings.TrimSpace(cfg.ModelOrAlias.Model)
		if label == "" && modelID == "" {
			continue
		}
		if cfg.QuotaInfo == nil {
			continue
		}
		frac := cfg.QuotaInfo.RemainingFraction
		// Proto3 会省略值为 0 的 float 字段；若存在 resetTime 但缺失 remainingFraction，视为剩余 0%
		if frac == nil && strings.TrimSpace(cfg.QuotaInfo.ResetTime) != "" {
			zero := 0.0
			frac = &zero
		}
		if frac == nil {
			continue
		}
		v := *frac
		if v < 0 {
			v = 0
		} else if v > 1 {
			v = 1
		}
		out = append(out, ModelQuota{
			Label:             label,
			Model:             modelID,
			RemainingFraction: &v,
			ResetTime:         strings.TrimSpace(cfg.QuotaInfo.ResetTime),
		})
	}
	return out, nil
}

// ModelQuotas 返回带 30 秒缓存的模型额度快照，供 CDP 层按签名增量推送给前端
func (s *Source) ModelQuotas() *QuotaSnapshot {
	if s == nil || s.client == nil {
		return nil
	}
	now := s.now()
	s.quotaMu.Lock()
	defer s.quotaMu.Unlock()
	if s.quotaSnap != nil && now.Sub(s.quotaAt) < quotaRefreshInterval {
		return s.quotaSnap
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	models, err := s.client.GetModelQuotas(ctx)
	s.quotaAt = now
	if err != nil {
		return s.quotaSnap
	}
	h := sha256.New()
	for _, m := range models {
		fracStr := ""
		if m.RemainingFraction != nil {
			fracStr = fmt.Sprintf("%.4f", *m.RemainingFraction)
		}
		_, _ = fmt.Fprintf(h, "%s|%s|%s|%s\n", m.Label, m.Model, fracStr, m.ResetTime)
	}
	sig := hex.EncodeToString(h.Sum(nil))[:16]
	s.quotaSnap = &QuotaSnapshot{
		UpdatedAtMs: now.UnixMilli(),
		Sig:         sig,
		Models:      models,
	}
	return s.quotaSnap
}
