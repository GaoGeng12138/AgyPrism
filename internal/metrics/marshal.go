package metrics

import (
	"math"
	"strconv"
	"sync"
	"unicode/utf8"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

var payloadBufPool = sync.Pool{
	New: func() any {
		b := make([]byte, 0, 32*1024)
		return &b
	},
}

func appendJSONString(b []byte, s string) []byte {
	checkedUTF8 := false
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c < 0x20 || c == '"' || c == '\\' || (c == 0xE2 && i+2 < len(s) && s[i+1] == 0x80 && (s[i+2] == 0xA8 || s[i+2] == 0xA9)) {
			enc, err := shared.MarshalNoEscape(s)
			if err == nil {
				return append(b, enc...)
			}
			return append(b, `""`...)
		}
		if c >= 0x80 && !checkedUTF8 {
			checkedUTF8 = true
			if !utf8.ValidString(s[i:]) {
				enc, err := shared.MarshalNoEscape(s)
				if err == nil {
					return append(b, enc...)
				}
				return append(b, `""`...)
			}
		}
	}
	b = append(b, '"')
	b = append(b, s...)
	return append(b, '"')
}

func appendJSONFloat(b []byte, f float64) []byte {
	if math.IsNaN(f) || math.IsInf(f, 0) {
		return append(b, '0')
	}
	abs := math.Abs(f)
	fmtByte := byte('f')
	if abs != 0 && (abs < 1e-6 || abs >= 1e21) {
		fmtByte = 'e'
	}
	b = strconv.AppendFloat(b, f, fmtByte, -1, 64)
	if fmtByte == 'e' {
		n := len(b)
		if n >= 4 && b[n-4] == 'e' && b[n-3] == '-' && b[n-2] == '0' {
			b[n-2] = b[n-1]
			b = b[:n-1]
		}
	}
	return b
}

func appendCallViewJSON(b []byte, c *CallView) []byte {
	b = append(b, `{"n":`...)
	b = strconv.AppendInt(b, int64(c.N), 10)
	b = append(b, `,"turn":`...)
	b = strconv.AppendInt(b, int64(c.Turn), 10)
	b = append(b, `,"model":`...)
	b = appendJSONString(b, c.Model)
	b = append(b, `,"ttft":`...)
	b = appendJSONFloat(b, c.TTFT)
	b = append(b, `,"gen":`...)
	b = appendJSONFloat(b, c.Gen)
	b = append(b, `,"dur":`...)
	b = appendJSONFloat(b, c.Dur)
	b = append(b, `,"tps":`...)
	b = appendJSONFloat(b, c.Tps)
	b = append(b, `,"in":`...)
	b = appendJSONFloat(b, c.In)
	b = append(b, `,"cw":`...)
	b = appendJSONFloat(b, c.CW)
	b = append(b, `,"cr":`...)
	b = appendJSONFloat(b, c.CR)
	b = append(b, `,"ctx":`...)
	b = appendJSONFloat(b, c.Ctx)
	b = append(b, `,"out":`...)
	b = appendJSONFloat(b, c.Out)
	b = append(b, `,"think":`...)
	b = appendJSONFloat(b, c.Think)
	b = append(b, `,"resp":`...)
	b = appendJSONFloat(b, c.Resp)
	b = append(b, `,"hit":`...)
	b = appendJSONFloat(b, c.Hit)
	if c.Cp {
		b = append(b, `,"cp":true`...)
	}
	if c.At != 0 {
		b = append(b, `,"at":`...)
		b = appendJSONFloat(b, c.At)
	}
	return append(b, '}')
}

func appendBreakdownGroupJSON(b []byte, g *ContextBreakdownGroup) []byte {
	b = append(b, `{"key":`...)
	b = appendJSONString(b, g.Key)
	b = append(b, `,"label":`...)
	b = appendJSONString(b, g.Label)
	b = append(b, `,"tokens":`...)
	b = appendJSONFloat(b, g.Tokens)
	if g.Expandable {
		b = append(b, `,"expandable":true`...)
	}
	if g.Count != 0 {
		b = append(b, `,"count":`...)
		b = strconv.AppendInt(b, int64(g.Count), 10)
	}
	if len(g.Items) > 0 {
		b = append(b, `,"items":[`...)
		for i := range g.Items {
			if i > 0 {
				b = append(b, ',')
			}
			it := &g.Items[i]
			b = append(b, `{"name":`...)
			b = appendJSONString(b, it.Name)
			b = append(b, `,"tokens":`...)
			b = appendJSONFloat(b, it.Tokens)
			if it.Count != 0 {
				b = append(b, `,"count":`...)
				b = strconv.AppendInt(b, int64(it.Count), 10)
			}
			b = append(b, '}')
		}
		b = append(b, ']')
	}
	return append(b, '}')
}

func appendViewJSON(b []byte, v *View) []byte {
	b = append(b, `{"cacheMode":`...)
	b = appendJSONString(b, v.CacheMode)
	b = append(b, `,"last":`...)
	b = appendCallViewJSON(b, &v.Last)

	ctx := &v.Ctx
	b = append(b, `,"ctx":{"used":`...)
	b = appendJSONFloat(b, ctx.Used)
	b = append(b, `,"limit":`...)
	b = appendJSONFloat(b, ctx.Limit)
	b = append(b, `,"limitSrc":`...)
	b = appendJSONString(b, ctx.LimitSrc)
	b = append(b, `,"pct":`...)
	b = appendJSONFloat(b, ctx.Pct)
	b = append(b, `,"level":`...)
	b = appendJSONString(b, ctx.Level)
	b = append(b, `,"remain":`...)
	b = appendJSONFloat(b, ctx.Remain)
	b = append(b, `,"cached":`...)
	b = appendJSONFloat(b, ctx.Cached)
	b = append(b, `,"fresh":`...)
	b = appendJSONFloat(b, ctx.Fresh)
	b = append(b, `,"compacted":`...)
	b = strconv.AppendBool(b, ctx.Compacted)
	b = append(b, `,"summaryKb":`...)
	b = appendJSONFloat(b, ctx.SummaryKb)
	b = append(b, `,"compacting":`...)
	b = strconv.AppendBool(b, ctx.Compacting)
	b = append(b, `,"compactions":`...)
	b = strconv.AppendInt(b, int64(ctx.Compactions), 10)
	b = append(b, `,"peak":`...)
	b = appendJSONFloat(b, ctx.Peak)
	b = append(b, `,"growth":`...)
	b = appendJSONFloat(b, ctx.Growth)
	b = append(b, `,"growthN":`...)
	b = strconv.AppendInt(b, int64(ctx.GrowthN), 10)
	b = append(b, `,"callsLeft":`...)
	b = strconv.AppendInt(b, int64(ctx.CallsLeft), 10)
	if len(ctx.Breakdown) > 0 {
		b = append(b, `,"breakdown":[`...)
		for i := range ctx.Breakdown {
			if i > 0 {
				b = append(b, ',')
			}
			b = appendBreakdownGroupJSON(b, &ctx.Breakdown[i])
		}
		b = append(b, ']')
	}
	if ctx.BreakdownTotal != 0 {
		b = append(b, `,"breakdownTotal":`...)
		b = appendJSONFloat(b, ctx.BreakdownTotal)
	}
	b = append(b, '}')

	t := &v.Turn
	b = append(b, `,"turn":{"index":`...)
	b = strconv.AppendInt(b, int64(t.Index), 10)
	b = append(b, `,"calls":`...)
	b = strconv.AppendInt(b, int64(t.Calls), 10)
	b = append(b, `,"steps":`...)
	b = strconv.AppendInt(b, t.Steps, 10)
	b = append(b, `,"startedMs":`...)
	b = appendJSONFloat(b, t.StartedMs)
	b = append(b, `,"in":`...)
	b = appendJSONFloat(b, t.In)
	b = append(b, `,"cr":`...)
	b = appendJSONFloat(b, t.CR)
	b = append(b, `,"out":`...)
	b = appendJSONFloat(b, t.Out)
	b = append(b, `,"think":`...)
	b = appendJSONFloat(b, t.Think)
	b = append(b, `,"resp":`...)
	b = appendJSONFloat(b, t.Resp)
	b = append(b, `,"streamDur":`...)
	b = appendJSONFloat(b, t.StreamDur)
	b = append(b, `,"dur":`...)
	b = appendJSONFloat(b, t.Dur)
	b = append(b, `,"hit":`...)
	b = appendJSONFloat(b, t.Hit)
	b = append(b, '}')

	s := &v.Session
	b = append(b, `,"session":{"turns":`...)
	b = strconv.AppendInt(b, int64(s.Turns), 10)
	b = append(b, `,"calls":`...)
	b = strconv.AppendInt(b, int64(s.Calls), 10)
	b = append(b, `,"errors":`...)
	b = strconv.AppendInt(b, int64(s.Errors), 10)
	b = append(b, `,"in":`...)
	b = appendJSONFloat(b, s.In)
	b = append(b, `,"cw":`...)
	b = appendJSONFloat(b, s.CW)
	b = append(b, `,"cr":`...)
	b = appendJSONFloat(b, s.CR)
	b = append(b, `,"prompt":`...)
	b = appendJSONFloat(b, s.Prompt)
	b = append(b, `,"out":`...)
	b = appendJSONFloat(b, s.Out)
	b = append(b, `,"think":`...)
	b = appendJSONFloat(b, s.Think)
	b = append(b, `,"resp":`...)
	b = appendJSONFloat(b, s.Resp)
	b = append(b, `,"streamDur":`...)
	b = appendJSONFloat(b, s.StreamDur)
	b = append(b, `,"dur":`...)
	b = appendJSONFloat(b, s.Dur)
	b = append(b, `,"hit":`...)
	b = appendJSONFloat(b, s.Hit)
	b = append(b, `,"ttftMed":`...)
	b = appendJSONFloat(b, s.TTFTMed)
	b = append(b, `,"tpsMed":`...)
	b = appendJSONFloat(b, s.TpsMed)
	b = append(b, '}')

	if v.Health != nil {
		b = appendHealthViewJSON(b, v.Health)
	}

	b = append(b, `,"history":`...)
	if v.History == nil {
		b = append(b, "null"...)
	} else {
		b = append(b, '[')
		for i := range v.History {
			if i > 0 {
				b = append(b, ',')
			}
			b = appendCallViewJSON(b, &v.History[i])
		}
		b = append(b, ']')
	}
	return append(b, '}')
}

func appendHealthViewJSON(b []byte, h *HealthView) []byte {
	b = append(b, `,"health":{"level":`...)
	b = appendJSONString(b, h.Level)
	if h.CacheMissAlert {
		b = append(b, `,"cacheMissAlert":true`...)
	}
	if h.CacheDropStreak > 0 {
		b = append(b, `,"cacheDropStreak":`...)
		b = strconv.AppendInt(b, int64(h.CacheDropStreak), 10)
	}
	if h.RecentErrors > 0 {
		b = append(b, `,"recentErrors":`...)
		b = strconv.AppendInt(b, int64(h.RecentErrors), 10)
	}
	if h.RecentTTFT > 0 {
		b = append(b, `,"recentTtft":`...)
		b = appendJSONFloat(b, h.RecentTTFT)
	}
	if h.Reason != "" {
		b = append(b, `,"reason":`...)
		b = appendJSONString(b, h.Reason)
	}
	return append(b, '}')
}

func appendTurnSummaryJSON(b []byte, t *TurnSummary) []byte {
	b = append(b, `{"turnIndex":`...)
	b = strconv.AppendInt(b, int64(t.TurnIndex), 10)
	b = append(b, `,"startStepIdx":`...)
	b = strconv.AppendInt(b, t.StartStepIdx, 10)
	b = append(b, `,"endStepIdx":`...)
	b = strconv.AppendInt(b, t.EndStepIdx, 10)
	if t.StartedMs != 0 {
		b = append(b, `,"startedMs":`...)
		b = appendJSONFloat(b, t.StartedMs)
	}
	b = append(b, `,"minGenIdx":`...)
	b = strconv.AppendInt(b, t.MinGenIdx, 10)
	b = append(b, `,"maxGenIdx":`...)
	b = strconv.AppendInt(b, t.MaxGenIdx, 10)
	b = append(b, `,"steps":`...)
	b = strconv.AppendInt(b, int64(t.Steps), 10)
	b = append(b, `,"model":`...)
	b = appendJSONString(b, t.Model)
	b = append(b, `,"lastCtx":`...)
	b = appendJSONFloat(b, t.LastCtx)
	b = append(b, `,"ctxStr":`...)
	b = appendJSONString(b, t.CtxStr)
	b = append(b, `,"promptTok":`...)
	b = appendJSONFloat(b, t.PromptTok)
	b = append(b, `,"promptStr":`...)
	b = appendJSONString(b, t.PromptStr)
	b = append(b, `,"outTok":`...)
	b = appendJSONFloat(b, t.OutTok)
	b = append(b, `,"outStr":`...)
	b = appendJSONString(b, t.OutStr)
	b = append(b, `,"inTok":`...)
	b = appendJSONFloat(b, t.InTok)
	b = append(b, `,"cacheWrite":`...)
	b = appendJSONFloat(b, t.CacheWrite)
	b = append(b, `,"cacheRead":`...)
	b = appendJSONFloat(b, t.CacheRead)
	b = append(b, `,"thinkTok":`...)
	b = appendJSONFloat(b, t.ThinkTok)
	b = append(b, `,"respTok":`...)
	b = appendJSONFloat(b, t.RespTok)
	b = append(b, `,"streamDur":`...)
	b = appendJSONFloat(b, t.StreamDur)
	b = append(b, `,"totDur":`...)
	b = appendJSONFloat(b, t.TotDur)
	b = append(b, `,"tps":`...)
	b = appendJSONFloat(b, t.Tps)
	b = append(b, `,"e2eTps":`...)
	b = appendJSONFloat(b, t.E2ETps)
	b = append(b, `,"contextLimit":`...)
	b = appendJSONFloat(b, t.ContextLimit)
	b = append(b, `,"limitStr":`...)
	b = appendJSONString(b, t.LimitStr)
	b = append(b, `,"ctxPct":`...)
	b = appendJSONFloat(b, t.CtxPct)
	b = append(b, `,"cacheRate":`...)
	b = appendJSONString(b, t.CacheRate)
	return append(b, '}')
}

func appendStatusJSON(b []byte, s *Status) []byte {
	b = append(b, `{"pendingKind":`...)
	b = appendJSONString(b, s.PendingKind)
	b = append(b, `,"pendingRetrying":`...)
	b = strconv.AppendBool(b, s.PendingRetrying)
	b = append(b, `,"retryReason":`...)
	b = appendJSONString(b, s.RetryReason)
	if s.RetryUntilMs != 0 {
		b = append(b, `,"retryUntilMs":`...)
		b = appendJSONFloat(b, s.RetryUntilMs)
	}
	b = append(b, `,"lastErrorMsg":`...)
	b = appendJSONString(b, s.LastErrorMsg)
	b = append(b, `,"totalSteps":`...)
	b = strconv.AppendInt(b, s.TotalSteps, 10)
	b = append(b, `,"totalGenerations":`...)
	b = strconv.AppendInt(b, int64(s.TotalGenerations), 10)
	b = append(b, `,"lastModelLabel":`...)
	b = appendJSONString(b, s.LastModelLabel)
	return append(b, '}')
}

func appendStatsJSON(b []byte, s *Stats) []byte {
	b = append(b, `{"genIdx":`...)
	b = strconv.AppendInt(b, s.GenIdx, 10)
	b = append(b, `,"tps":`...)
	b = appendJSONFloat(b, s.Tps)
	b = append(b, `,"streamTps":`...)
	b = appendJSONFloat(b, s.StreamTps)
	b = append(b, `,"e2eTps":`...)
	b = appendJSONFloat(b, s.E2ETps)
	b = append(b, `,"ttft":`...)
	b = appendJSONFloat(b, s.TTFT)
	b = append(b, `,"streamDur":`...)
	b = appendJSONFloat(b, s.StreamDur)
	b = append(b, `,"totDur":`...)
	b = appendJSONFloat(b, s.TotDur)
	b = append(b, `,"ctx":`...)
	b = appendJSONFloat(b, s.Ctx)
	b = append(b, `,"inTok":`...)
	b = appendJSONFloat(b, s.InTok)
	b = append(b, `,"cacheWrite":`...)
	b = appendJSONFloat(b, s.CacheWrite)
	b = append(b, `,"cacheRead":`...)
	b = appendJSONFloat(b, s.CacheRead)
	b = append(b, `,"outTok":`...)
	b = appendJSONFloat(b, s.OutTok)
	b = append(b, `,"contextLimit":`...)
	b = appendJSONFloat(b, s.ContextLimit)
	b = append(b, `,"limitStr":`...)
	b = appendJSONString(b, s.LimitStr)
	b = append(b, `,"remainCtx":`...)
	b = appendJSONFloat(b, s.RemainCtx)
	b = append(b, `,"ctxPct":`...)
	b = appendJSONFloat(b, s.CtxPct)
	b = append(b, `,"ctxClass":`...)
	b = appendJSONString(b, s.CtxClass)
	b = append(b, `,"compactedPending":`...)
	b = strconv.AppendBool(b, s.CompactedPending)
	b = append(b, `,"compactSummaryKb":`...)
	b = appendJSONFloat(b, s.CompactSummaryKb)
	b = append(b, `,"compactingNow":`...)
	b = strconv.AppendBool(b, s.CompactingNow)
	b = append(b, `,"generatingPending":`...)
	b = strconv.AppendBool(b, s.GeneratingPending)
	b = append(b, `,"lastModel":`...)
	b = appendJSONString(b, s.LastModel)
	b = append(b, `,"lastCacheRead":`...)
	b = appendJSONFloat(b, s.LastCacheRead)
	b = append(b, `,"pendingKind":`...)
	b = appendJSONString(b, s.PendingKind)
	b = append(b, `,"pendingStepIdx":`...)
	b = strconv.AppendInt(b, s.PendingStepIdx, 10)
	b = append(b, `,"pendingStartedAtMs":`...)
	b = appendJSONFloat(b, s.PendingStartedAtMs)
	b = append(b, `,"pendingPayloadLen":`...)
	b = strconv.AppendInt(b, s.PendingPayloadLen, 10)
	b = append(b, `,"pendingRetrying":`...)
	b = strconv.AppendBool(b, s.PendingRetrying)
	b = append(b, `,"pendingRetryCount":`...)
	b = strconv.AppendInt(b, int64(s.PendingRetryCount), 10)
	b = append(b, `,"pendingRetryReason":`...)
	b = appendJSONString(b, s.PendingRetryReason)
	b = append(b, `,"lastErrorMsg":`...)
	b = appendJSONString(b, s.LastErrorMsg)
	b = append(b, `,"statusLevel":`...)
	b = appendJSONString(b, s.StatusLevel)
	b = append(b, `,"stepCacheRate":`...)
	b = appendJSONString(b, s.StepCacheRate)
	b = append(b, `,"sessionCacheRate":`...)
	b = appendJSONString(b, s.SessionCacheRate)
	return append(b, '}')
}

// appendPayloadJSON serializes p matching shared.MarshalNoEscape(p) byte-for-byte
// and returns the resulting slice along with the byte offset immediately after "hasData":<bool>.
func appendPayloadJSON(b []byte, p *Payload, includeSig bool) ([]byte, int) {
	b = append(b, `{"cid":`...)
	b = appendJSONString(b, p.Cid)
	b = append(b, `,"cascadeId":`...)
	b = appendJSONString(b, p.CascadeID)
	b = append(b, `,"hasData":`...)
	b = strconv.AppendBool(b, p.HasData)
	sigPos := len(b)
	if includeSig && p.Sig != "" {
		b = append(b, `,"sig":`...)
		b = appendJSONString(b, p.Sig)
	}
	if p.View != nil {
		b = append(b, `,"view":`...)
		b = appendViewJSON(b, p.View)
	}
	if len(p.Turns) > 0 {
		b = append(b, `,"turns":[`...)
		for i := range p.Turns {
			if i > 0 {
				b = append(b, ',')
			}
			b = appendTurnSummaryJSON(b, &p.Turns[i])
		}
		b = append(b, ']')
	}
	if p.Status != nil {
		b = append(b, `,"status":`...)
		b = appendStatusJSON(b, p.Status)
	}
	if p.Stats != nil {
		b = append(b, `,"stats":`...)
		b = appendStatsJSON(b, p.Stats)
	}
	b = append(b, '}')
	return b, sigPos
}

// appendHostPayloadJSON serializes the slim subset of Payload consumed by Host Pill & Tooltip
// (~0.8-1.2 KB regardless of conversation length, omitting 64-call history, breakdown, turns, and legacy stats).
func appendHostPayloadJSON(b []byte, p *Payload) []byte {
	b = append(b, `{"cid":`...)
	b = appendJSONString(b, p.Cid)
	b = append(b, `,"cascadeId":`...)
	b = appendJSONString(b, p.CascadeID)
	b = append(b, `,"hasData":`...)
	b = strconv.AppendBool(b, p.HasData)
	if p.Sig != "" {
		b = append(b, `,"sig":`...)
		b = appendJSONString(b, p.Sig)
	}
	if p.View != nil {
		v := p.View
		b = append(b, `,"view":{"cacheMode":`...)
		b = appendJSONString(b, v.CacheMode)
		b = append(b, `,"last":`...)
		b = appendCallViewJSON(b, &v.Last)

		ctx := &v.Ctx
		b = append(b, `,"ctx":{"used":`...)
		b = appendJSONFloat(b, ctx.Used)
		b = append(b, `,"limit":`...)
		b = appendJSONFloat(b, ctx.Limit)
		b = append(b, `,"limitSrc":`...)
		b = appendJSONString(b, ctx.LimitSrc)
		b = append(b, `,"pct":`...)
		b = appendJSONFloat(b, ctx.Pct)
		b = append(b, `,"level":`...)
		b = appendJSONString(b, ctx.Level)
		b = append(b, `,"remain":`...)
		b = appendJSONFloat(b, ctx.Remain)
		b = append(b, `,"cached":`...)
		b = appendJSONFloat(b, ctx.Cached)
		b = append(b, `,"fresh":`...)
		b = appendJSONFloat(b, ctx.Fresh)
		b = append(b, `,"compacted":`...)
		b = strconv.AppendBool(b, ctx.Compacted)
		b = append(b, `,"summaryKb":`...)
		b = appendJSONFloat(b, ctx.SummaryKb)
		b = append(b, `,"compacting":`...)
		b = strconv.AppendBool(b, ctx.Compacting)
		b = append(b, `,"compactions":`...)
		b = strconv.AppendInt(b, int64(ctx.Compactions), 10)
		b = append(b, `,"peak":`...)
		b = appendJSONFloat(b, ctx.Peak)
		b = append(b, `,"growth":`...)
		b = appendJSONFloat(b, ctx.Growth)
		b = append(b, `,"growthN":`...)
		b = strconv.AppendInt(b, int64(ctx.GrowthN), 10)
		b = append(b, `,"callsLeft":`...)
		b = strconv.AppendInt(b, int64(ctx.CallsLeft), 10)
		b = append(b, '}')

		s := &v.Session
		b = append(b, `,"session":{"turns":`...)
		b = strconv.AppendInt(b, int64(s.Turns), 10)
		b = append(b, `,"calls":`...)
		b = strconv.AppendInt(b, int64(s.Calls), 10)
		b = append(b, `,"errors":`...)
		b = strconv.AppendInt(b, int64(s.Errors), 10)
		b = append(b, `,"hit":`...)
		b = appendJSONFloat(b, s.Hit)
		b = append(b, `,"ttftMed":`...)
		b = appendJSONFloat(b, s.TTFTMed)
	b = append(b, `,"tpsMed":`...)
	b = appendJSONFloat(b, s.TpsMed)
	b = append(b, '}')
	if v.Health != nil {
		b = appendHealthViewJSON(b, v.Health)
	}
	b = append(b, '}')
	}
	if p.Status != nil {
		b = append(b, `,"status":`...)
		b = appendStatusJSON(b, p.Status)
	}
	return append(b, '}')
}

// appendPanePayloadJSON serializes the Side-Pane SSE/API payload: full view (with history & breakdown),
// status, and turns bounded to the active history window (omitting legacy host stats and off-window turns).
// When includeSig is false, sigPos returns the byte offset where ,"sig":"..." can be spliced.
func appendPanePayloadJSON(b []byte, p *Payload, includeSig bool) ([]byte, int) {
	b = append(b, `{"cid":`...)
	b = appendJSONString(b, p.Cid)
	b = append(b, `,"cascadeId":`...)
	b = appendJSONString(b, p.CascadeID)
	b = append(b, `,"hasData":`...)
	b = strconv.AppendBool(b, p.HasData)
	sigPos := len(b)
	if includeSig && p.Sig != "" {
		b = append(b, `,"sig":`...)
		b = appendJSONString(b, p.Sig)
	}
	minTurn := 0
	if p.View != nil {
		b = append(b, `,"view":`...)
		b = appendViewJSON(b, p.View)
		if len(p.View.History) > 0 {
			minTurn = p.View.History[0].Turn
		}
	}
	if len(p.Turns) > 0 {
		start := 0
		if minTurn > 0 {
			for start < len(p.Turns) && p.Turns[start].TurnIndex < minTurn {
				start++
			}
		}
		if start < len(p.Turns) {
			b = append(b, `,"turns":[`...)
			for i := start; i < len(p.Turns); i++ {
				if i > start {
					b = append(b, ',')
				}
				b = appendTurnSummaryJSON(b, &p.Turns[i])
			}
			b = append(b, ']')
		}
	}
	if p.Status != nil {
		b = append(b, `,"status":`...)
		b = appendStatusJSON(b, p.Status)
	}
	return append(b, '}'), sigPos
}
