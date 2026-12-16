package metrics

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"time"
)

// AccountInfo 表示当前已登录账号的精简身份与套餐标识
type AccountInfo struct {
	Email    string `json:"email,omitempty"`
	Name     string `json:"name,omitempty"`
	PlanName string `json:"planName,omitempty"`
}

// ModelQuota 表示单个模型当前的剩余额度、重置时间与消耗速率预警信息
type ModelQuota struct {
	Label             string   `json:"label"`
	Model             string   `json:"model,omitempty"`
	RemainingFraction *float64 `json:"remainingFraction,omitempty"`
	ResetTime         string   `json:"resetTime,omitempty"`
	BurnRatePerHour   *float64 `json:"burnRatePerHour,omitempty"`
	DepleteInSec      *int64   `json:"depleteInSec,omitempty"`
	WillDepleteEarly  bool     `json:"willDepleteEarly,omitempty"`
	JustRefilled      bool     `json:"justRefilled,omitempty"`
}

// QuotaSnapshot 表示一次语言服务配额快照及去重签名
type QuotaSnapshot struct {
	UpdatedAtMs int64        `json:"updatedAtMs"`
	Sig         string       `json:"sig"`
	Account     *AccountInfo `json:"account,omitempty"`
	Models      []ModelQuota `json:"models"`
}

type quotaSample struct {
	at   time.Time
	frac float64
}

const (
	quotaRefreshInterval = 30 * time.Second
	maxQuotaSamples      = 20
	minBurnWindow        = 2 * time.Minute
	minBurnDrop          = 0.005
)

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
	models, _, err := c.getUserStatusQuotas(ctx)
	return models, err
}

func (c *LSClient) getUserStatusQuotas(ctx context.Context) ([]ModelQuota, *AccountInfo, error) {
	if c == nil {
		return nil, nil, nil
	}
	var resp struct {
		UserStatus struct {
			Name     string `json:"name"`
			Email    string `json:"email"`
			UserTier *struct {
				Name string `json:"name"`
				ID   string `json:"id"`
			} `json:"userTier"`
			PlanStatus *struct {
				PlanInfo *struct {
					PlanName  string `json:"planName"`
					TeamsTier string `json:"teamsTier"`
				} `json:"planInfo"`
			} `json:"planStatus"`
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
		return nil, nil, err
	}

	var acct *AccountInfo
	email := strings.TrimSpace(resp.UserStatus.Email)
	name := strings.TrimSpace(resp.UserStatus.Name)
	planName := ""
	if resp.UserStatus.PlanStatus != nil && resp.UserStatus.PlanStatus.PlanInfo != nil {
		planName = strings.TrimSpace(resp.UserStatus.PlanStatus.PlanInfo.PlanName)
		if planName == "" {
			planName = strings.TrimSpace(resp.UserStatus.PlanStatus.PlanInfo.TeamsTier)
		}
	}
	if planName == "" && resp.UserStatus.UserTier != nil {
		planName = strings.TrimSpace(resp.UserStatus.UserTier.Name)
	}
	if email != "" || name != "" || planName != "" {
		acct = &AccountInfo{
			Email:    email,
			Name:     name,
			PlanName: planName,
		}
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
	return out, acct, nil
}

// enrichQuotaBurnRates 基于固定容量采样队列计算各模型消耗速率、预计耗尽时间与回满标记。
func (s *Source) enrichQuotaBurnRatesLocked(now time.Time, models []ModelQuota) {
	if s.quotaHist == nil {
		s.quotaHist = make(map[string][]quotaSample, len(models))
	}
	for i := range models {
		m := &models[i]
		if m.RemainingFraction == nil {
			continue
		}
		key := m.Model
		if key == "" {
			key = m.Label
		}
		cur := *m.RemainingFraction
		hist := s.quotaHist[key]
		if n := len(hist); n > 0 {
			prev := hist[n-1].frac
			// 检测到额度从极低（<=5%）恢复至满额（>=95%）时标记刚回满并重置消耗历史
			if prev <= 0.05 && cur >= 0.95 {
				m.JustRefilled = true
				hist = hist[:0]
			} else if cur > prev+0.15 {
				// 发生显著回升（重置或切号）时清空旧消耗斜率
				hist = hist[:0]
			}
		}
		if len(hist) == 0 || now.Sub(hist[len(hist)-1].at) >= 20*time.Second || cur != hist[len(hist)-1].frac {
			hist = append(hist, quotaSample{at: now, frac: cur})
			if len(hist) > maxQuotaSamples {
				hist = hist[len(hist)-maxQuotaSamples:]
			}
			s.quotaHist[key] = hist
		}
		if len(hist) < 2 || cur <= 0 {
			continue
		}
		first := hist[0]
		dt := now.Sub(first.at)
		drop := first.frac - cur
		if dt < minBurnWindow || drop < minBurnDrop {
			continue
		}
		ratePerHour := round1((drop / dt.Hours()) * 100)
		if ratePerHour <= 0 {
			continue
		}
		m.BurnRatePerHour = &ratePerHour
		depleteSec := int64((cur / (drop / dt.Seconds())))
		if depleteSec > 0 && depleteSec < 7*24*3600 {
			m.DepleteInSec = &depleteSec
			if m.ResetTime != "" {
				if rt, err := time.Parse(time.RFC3339Nano, m.ResetTime); err == nil {
					if resetIn := rt.Sub(now); resetIn > 0 && time.Duration(depleteSec)*time.Second < resetIn {
						m.WillDepleteEarly = true
					}
				}
			}
		}
	}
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
	models, acct, err := s.client.getUserStatusQuotas(ctx)
	s.quotaAt = now
	if err != nil {
		return s.quotaSnap
	}
	s.enrichQuotaBurnRatesLocked(now, models)
	h := sha256.New()
	if acct != nil {
		_, _ = fmt.Fprintf(h, "acct:%s|%s|%s\n", acct.Email, acct.Name, acct.PlanName)
	}
	for _, m := range models {
		fracStr := ""
		if m.RemainingFraction != nil {
			fracStr = fmt.Sprintf("%.4f", *m.RemainingFraction)
		}
		burnStr := ""
		if m.BurnRatePerHour != nil {
			burnStr = fmt.Sprintf("%.1f", *m.BurnRatePerHour)
		}
		_, _ = fmt.Fprintf(h, "%s|%s|%s|%s|%s|%t|%t\n", m.Label, m.Model, fracStr, m.ResetTime, burnStr, m.WillDepleteEarly, m.JustRefilled)
	}
	sig := hex.EncodeToString(h.Sum(nil))[:16]
	s.quotaSnap = &QuotaSnapshot{
		UpdatedAtMs: now.UnixMilli(),
		Sig:         sig,
		Account:     acct,
		Models:      models,
	}
	return s.quotaSnap
}
