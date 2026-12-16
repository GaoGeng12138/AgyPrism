package metrics

import (
	"math"
	"regexp"
	"strconv"
	"strings"
)

func FmtTok(n float64) string {
	if n <= 0 || math.IsNaN(n) {
		return "0"
	}
	if n >= 1000000 {
		return toFixedSuffix(n/1000000, 2, 'M')
	}
	if n >= 10000 {
		r := jsRound(n / 1000)
		if r < 1e15 {
			var stack [32]byte
			b := strconv.AppendInt(stack[:0], int64(r), 10)
			b = append(b, 'k')
			return string(b)
		}
		return jsNum(r) + "k"
	}
	if n >= 1000 {
		return toFixedSuffix(n/1000, 1, 'k')
	}
	return jsNum(n)
}

func FormatContextLimitLabel(tokens float64) string {
	if tokens <= 0 || math.IsNaN(tokens) {
		return "0k"
	}
	switch tokens {
	case 128000:
		return "128k"
	case 200000:
		return "200k"
	case 256000:
		return "256k"
	case 1000000, 1048576:
		return "1M"
	}
	if tokens >= 1000000 {
		var stack [64]byte
		b := appendToFixed(stack[:0], tokens/1000000, 2)
		if len(b) > 0 && strings.IndexByte(string(b), '.') >= 0 {
			for len(b) > 0 && b[len(b)-1] == '0' {
				b = b[:len(b)-1]
			}
			if len(b) > 0 && b[len(b)-1] == '.' {
				b = b[:len(b)-1]
			}
		}
		b = append(b, 'M')
		return string(b)
	}
	r := jsRound(tokens / 1000)
	if r < 1e15 {
		var stack [32]byte
		b := strconv.AppendInt(stack[:0], int64(r), 10)
		b = append(b, 'k')
		return string(b)
	}
	return jsNum(r) + "k"
}

var (
	orchestratorRe       = regexp.MustCompile(`(?i)^Orchestrator\b`)
	orchestratorSuffixRe = regexp.MustCompile(`(?i)\s*\(Orchestrator\)\s*$`)
)

func FormatTurnModelName(gens []GenItem) string {
	first, last := "", ""
	for _, g := range gens {
		m := g.ModelName
		if m == "" {
			continue
		}
		if first == "" {
			first = m
			last = m
			continue
		}
		if m != first && m != last {
			last = m
		}
	}
	if first == "" {
		return ""
	}
	if last == first {
		return first
	}
	// Preserve first-appearance distinct ordering: when a later model repeats an earlier one,
	// fall back to tracking seen models so `last` is the last newly introduced model.
	var models []string
	seen := make(map[string]struct{}, 4)
	for _, g := range gens {
		if g.ModelName != "" {
			if _, ok := seen[g.ModelName]; !ok {
				seen[g.ModelName] = struct{}{}
				models = append(models, g.ModelName)
			}
		}
	}
	first = models[0]
	last = models[len(models)-1]
	if orchestratorRe.MatchString(first) {
		last = strings.TrimSpace(orchestratorSuffixRe.ReplaceAllString(last, ""))
	}
	if last != "" && last != first {
		return first + " → " + last
	}
	return first
}

type TurnSummary struct {
	TurnIndex    int     `json:"turnIndex"`
	StartStepIdx int64   `json:"startStepIdx"`
	EndStepIdx   int64   `json:"endStepIdx"`
	StartedMs    float64 `json:"startedMs,omitempty"`
	MinGenIdx    int64   `json:"minGenIdx"`
	MaxGenIdx    int64   `json:"maxGenIdx"`
	Steps        int     `json:"steps"`
	Model        string  `json:"model"`
	LastCtx      float64 `json:"lastCtx"`
	CtxStr       string  `json:"ctxStr"`
	PromptTok    float64 `json:"promptTok"`
	PromptStr    string  `json:"promptStr"`
	OutTok       float64 `json:"outTok"`
	OutStr       string  `json:"outStr"`
	InTok        float64 `json:"inTok"`
	CacheWrite   float64 `json:"cacheWrite"`
	CacheRead    float64 `json:"cacheRead"`
	ThinkTok     float64 `json:"thinkTok"`
	RespTok      float64 `json:"respTok"`
	StreamDur    float64 `json:"streamDur"`
	TotDur       float64 `json:"totDur"`
	Tps          float64 `json:"tps"`
	E2ETps       float64 `json:"e2eTps"`
	ContextLimit float64 `json:"contextLimit"`
	LimitStr     string  `json:"limitStr"`
	CtxPct       float64 `json:"ctxPct"`
	CacheRate    string  `json:"cacheRate"`
}

const (
	minStreamDurSec    = 0.12
	maxSanityStreamTps = 3000
)

func buildSingleTurnSummary(bIdx int, gens []GenItem, userStepIdxs []int64, manualLim, fallbackLim float64) TurnSummary {
	k := bIdx - 1
	startStep := int64(-1)
	if k >= 0 {
		startStep = userStepIdxs[k]
	}
	endStep := int64(-1)
	if k+1 < len(userStepIdxs) {
		endStep = userStepIdxs[k+1] - 1
	}
	var inSum, cwSum, crSum, outSum, thinkSum, respSum, streamSum, totSum, nativeMax float64
	for i := range gens {
		g := &gens[i]
		inSum += g.InTok
		cwSum += g.CacheWrite
		crSum += g.CacheRead
		outSum += g.OutTok
		thinkSum += g.ThinkTok
		respSum += g.RespTok
		streamSum += g.Stream
		totSum += g.TotDur
		if g.MaxCtx > 0 {
			nativeMax = g.MaxCtx
		}
	}
	firstG, lastG := &gens[0], &gens[len(gens)-1]
	lastCtx := lastG.Ctx
	contextLimit := fallbackLim
	if manualLim > 0 {
		contextLimit = manualLim
	} else if nativeMax > 0 {
		contextLimit = nativeMax
	}
	streamTps := 0.0
	if streamSum >= minStreamDurSec {
		streamTps = outSum / streamSum
	}
	e2e := 0.0
	if totSum > 0 {
		e2e = outSum / totSum
	}
	tps := jsRound(e2e)
	if streamTps > 0 && streamTps <= maxSanityStreamTps {
		tps = jsRound(streamTps)
	}
	prompt := inSum + cwSum + crSum
	model := FormatTurnModelName(gens)
	cacheRate := "0.0%"
	if prompt > 0 {
		cacheRate = toFixedSuffix(crSum/prompt*100, 1, '%')
	}
	turnIndex := 0
	if k >= 0 {
		turnIndex = k + 1
	}
	ctxPct := 0.0
	if contextLimit > 0 {
		ctxPct = jsRound(lastCtx / contextLimit * 100)
	}
	return TurnSummary{
		TurnIndex:    turnIndex,
		StartStepIdx: startStep,
		EndStepIdx:   endStep,
		MinGenIdx:    firstG.Idx,
		MaxGenIdx:    lastG.Idx,
		Steps:        len(gens),
		Model:        model,
		LastCtx:      lastCtx,
		CtxStr:       FmtTok(lastCtx),
		PromptTok:    prompt,
		PromptStr:    FmtTok(prompt),
		OutTok:       outSum,
		OutStr:       FmtTok(outSum),
		InTok:        inSum,
		CacheWrite:   cwSum,
		CacheRead:    crSum,
		ThinkTok:     thinkSum,
		RespTok:      respSum,
		StreamDur:    toFixedNum(streamSum, 1),
		TotDur:       toFixedNum(totSum, 1),
		Tps:          tps,
		E2ETps:       toFixedNum(e2e, 1),
		ContextLimit: contextLimit,
		LimitStr:     FormatContextLimitLabel(contextLimit),
		CtxPct:       ctxPct,
		CacheRate:    cacheRate,
	}
}

func BuildTurnSummaries(valid []GenItem, userStepIdxs []int64, manualLim, fallbackLim float64) []TurnSummary {
	hasStep := false
	monotonic := true
	prevSi := -1.0
	for i := range valid {
		si := valid[i].MaxStepIdx
		if si < 0 {
			if hasStep {
				monotonic = false
			}
			continue
		}
		if hasStep && si < prevSi {
			monotonic = false
		}
		hasStep = true
		prevSi = si
	}
	if len(valid) == 0 || !hasStep {
		return []TurnSummary{}
	}
	turns := make([]TurnSummary, 0, len(userStepIdxs)+1)
	if monotonic {
		nUser := len(userStepIdxs)
		uPos := 0
		i := 0
		for i < len(valid) && valid[i].MaxStepIdx < 0 {
			i++
		}
		for i < len(valid) {
			si := valid[i].MaxStepIdx
			for uPos < nUser && float64(userStepIdxs[uPos]) <= si {
				uPos++
			}
			bIdx := uPos
			start := i
			var limit float64
			hasLimit := uPos < nUser
			if hasLimit {
				limit = float64(userStepIdxs[uPos])
			}
			i++
			for i < len(valid) {
				nextSi := valid[i].MaxStepIdx
				if hasLimit && nextSi >= limit {
					break
				}
				i++
			}
			turns = append(turns, buildSingleTurnSummary(bIdx, valid[start:i], userStepIdxs, manualLim, fallbackLim))
		}
		return turns
	}

	buckets := make([][]GenItem, len(userStepIdxs)+1)
	for _, item := range valid {
		si := item.MaxStepIdx
		if si < 0 {
			continue
		}
		lo, hi, found := 0, len(userStepIdxs)-1, -1
		for lo <= hi {
			mid := (lo + hi) / 2
			if float64(userStepIdxs[mid]) <= si {
				found = mid
				lo = mid + 1
			} else {
				hi = mid - 1
			}
		}
		buckets[found+1] = append(buckets[found+1], item)
	}
	for bIdx, gens := range buckets {
		if len(gens) == 0 {
			continue
		}
		turns = append(turns, buildSingleTurnSummary(bIdx, gens, userStepIdxs, manualLim, fallbackLim))
	}
	return turns
}
