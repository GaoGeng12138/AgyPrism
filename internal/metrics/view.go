package metrics

import (
	"math"
	"slices"
	"sort"
)

type CallView struct {
	N     int     `json:"n"`
	Turn  int     `json:"turn"`
	Model string  `json:"model"`
	TTFT  float64 `json:"ttft"`
	Gen   float64 `json:"gen"`
	Dur   float64 `json:"dur"`
	Tps   float64 `json:"tps"`
	In    float64 `json:"in"`
	CW    float64 `json:"cw"`
	CR    float64 `json:"cr"`
	Ctx   float64 `json:"ctx"`
	Out   float64 `json:"out"`
	Think float64 `json:"think"`
	Resp  float64 `json:"resp"`
	Hit   float64 `json:"hit"`
	Cp    bool    `json:"cp,omitempty"`
	At    float64 `json:"at,omitempty"`
}

type ContextView struct {
	Used           float64                 `json:"used"`
	Limit          float64                 `json:"limit"`
	LimitSrc       string                  `json:"limitSrc"`
	Pct            float64                 `json:"pct"`
	Level          string                  `json:"level"`
	Remain         float64                 `json:"remain"`
	Cached         float64                 `json:"cached"`
	Fresh          float64                 `json:"fresh"`
	Compacted      bool                    `json:"compacted"`
	SummaryKb      float64                 `json:"summaryKb"`
	Compacting     bool                    `json:"compacting"`
	Compactions    int                     `json:"compactions"`
	Peak           float64                 `json:"peak"`
	Growth         float64                 `json:"growth"`
	GrowthN        int                     `json:"growthN"`
	CallsLeft      int                     `json:"callsLeft"`
	Breakdown      []ContextBreakdownGroup `json:"breakdown,omitempty"`
	BreakdownTotal float64                 `json:"breakdownTotal,omitempty"`
}

type TurnView struct {
	Index     int     `json:"index"`
	Calls     int     `json:"calls"`
	Steps     int64   `json:"steps"`
	StartedMs float64 `json:"startedMs"`
	In        float64 `json:"in"`
	CR        float64 `json:"cr"`
	Out       float64 `json:"out"`
	Think     float64 `json:"think"`
	Resp      float64 `json:"resp"`
	StreamDur float64 `json:"streamDur"`
	Dur       float64 `json:"dur"`
	Hit       float64 `json:"hit"`
}

type SessionView struct {
	Turns     int     `json:"turns"`
	Calls     int     `json:"calls"`
	Errors    int     `json:"errors"`
	In        float64 `json:"in"`
	CW        float64 `json:"cw"`
	CR        float64 `json:"cr"`
	Prompt    float64 `json:"prompt"`
	Out       float64 `json:"out"`
	Think     float64 `json:"think"`
	Resp      float64 `json:"resp"`
	StreamDur float64 `json:"streamDur"`
	Dur       float64 `json:"dur"`
	Hit       float64 `json:"hit"`
	TTFTMed   float64 `json:"ttftMed"`
	TpsMed    float64 `json:"tpsMed"`
}

// HealthView 汇总当前会话的缓存命中异常与近期模型响应健康度
type HealthView struct {
	Level           string  `json:"level"`
	CacheMissAlert  bool    `json:"cacheMissAlert,omitempty"`
	CacheDropStreak int     `json:"cacheDropStreak,omitempty"`
	RecentErrors    int     `json:"recentErrors,omitempty"`
	RecentTTFT      float64 `json:"recentTtft,omitempty"`
	Reason          string  `json:"reason,omitempty"`
}

type View struct {
	CacheMode string      `json:"cacheMode"`
	Last      CallView    `json:"last"`
	Ctx       ContextView `json:"ctx"`
	Turn      TurnView    `json:"turn"`
	Session   SessionView `json:"session"`
	Health    *HealthView `json:"health,omitempty"`
	History   []CallView  `json:"history"`
}

const HistoryLimit = 64

func round1(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return toFixedNum(v, 1)
}

func round2(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return toFixedNum(v, 2)
}

func pctOf(part, whole float64) float64 {
	if whole <= 0 {
		return 0
	}
	return round1(part / whole * 100)
}

func callTps(g GenItem) float64 {
	if g.Stream >= minStreamDurSec && g.OutTok > 0 {
		if v := g.OutTok / g.Stream; v <= maxSanityStreamTps {
			return v
		}
	}
	if g.TotDur > 0 {
		return g.OutTok / g.TotDur
	}
	return 0
}

func turnOf(stepIdx float64, userStepIdxs []int64) int {
	if stepIdx < 0 || len(userStepIdxs) == 0 {
		return 0
	}
	i := sort.Search(len(userStepIdxs), func(i int) bool { return float64(userStepIdxs[i]) > stepIdx })
	return i
}

func medianInPlace(s []float64) float64 {
	n := len(s)
	if n == 0 {
		return 0
	}
	slices.Sort(s)
	if n%2 == 1 {
		return s[n/2]
	}
	return (s[n/2-1] + s[n/2]) / 2
}

func medianSortedPlusOne(s []float64, extra float64, hasExtra bool) float64 {
	if !hasExtra {
		n := len(s)
		if n == 0 {
			return 0
		}
		if n%2 == 1 {
			return s[n/2]
		}
		return (s[n/2-1] + s[n/2]) / 2
	}
	n := len(s) + 1
	pos, _ := slices.BinarySearch(s, extra)
	at := func(k int) float64 {
		if k < pos {
			return s[k]
		}
		if k == pos {
			return extra
		}
		return s[k-1]
	}
	if n%2 == 1 {
		return at(n / 2)
	}
	return (at(n/2-1) + at(n/2)) / 2
}

func insertSortedFloat(s []float64, v float64) []float64 {
	pos, _ := slices.BinarySearch(s, v)
	s = append(s, 0)
	copy(s[pos+1:], s[pos:])
	s[pos] = v
	return s
}

type sessionAccum struct {
	in, cw, cr, out, think, resp, streamDur, dur float64
	peak                                         float64
	errors                                       int
	ttftsSorted                                  []float64
	tpssSorted                                   []float64
	extraTTFT                                    float64
	hasExtraTTFT                                 bool
	extraTps                                     float64
	hasExtraTps                                  bool
}

func compactionDrop(prev, cur float64) bool {
	return prev > 0 && cur < prev*0.6
}

type viewInput struct {
	valid           []GenItem
	all             []GenItem
	userStepIdxs    []int64
	checkpointIdxs  []int64
	turnSlice       []GenItem
	turnSteps       int64
	turnStartedMs   float64
	contextLimit    float64
	limitSrc        string
	compactedPend   bool
	compactedUsed   float64
	compactSummaryK float64
	compactingNow   bool
	cacheMode       string
	stepStartMs     map[int64]float64
	breakdown       []ContextBreakdownGroup
	breakdownTotal  float64
	preSess         *sessionAccum
}

func BuildView(in viewInput) *View {
	valid := in.valid
	n := len(valid)
	histStart := max(0, n-HistoryLimit)
	histLen := n - histStart
	hist := make([]CallView, histLen)
	cpPos := 0
	if histStart > 0 && len(in.checkpointIdxs) > 0 {
		prevStep := valid[histStart-1].MaxStepIdx
		cpPos = sort.Search(len(in.checkpointIdxs), func(j int) bool {
			return float64(in.checkpointIdxs[j]) > prevStep
		})
	}
	uPos := 0
	nUser := len(in.userStepIdxs)
	prevStepCursor := -1.0
	for k := 0; k < histLen; k++ {
		i := histStart + k
		g := valid[i]
		turnNum := 0
		if g.MaxStepIdx >= 0 && nUser > 0 {
			if g.MaxStepIdx >= prevStepCursor {
				for uPos < nUser && float64(in.userStepIdxs[uPos]) <= g.MaxStepIdx {
					uPos++
				}
				turnNum = uPos
				prevStepCursor = g.MaxStepIdx
			} else {
				turnNum = turnOf(g.MaxStepIdx, in.userStepIdxs)
				uPos = turnNum
				prevStepCursor = g.MaxStepIdx
			}
		}
		hist[k] = CallView{
			N:     i + 1,
			Turn:  turnNum,
			Model: g.ModelName,
			TTFT:  round2(g.TTFT),
			Gen:   round2(g.Stream),
			Dur:   round2(g.TotDur),
			Tps:   round1(callTps(g)),
			In:    g.InTok,
			CW:    g.CacheWrite,
			CR:    g.CacheRead,
			Ctx:   g.Ctx,
			Out:   g.OutTok,
			Think: g.ThinkTok,
			Resp:  g.RespTok,
			Hit:   pctOf(g.CacheRead, g.Ctx),
			At:    in.stepStartMs[int64(g.MaxStepIdx)],
		}
		if i == 0 {
			continue
		}
		prevStep := valid[i-1].MaxStepIdx
		for cpPos < len(in.checkpointIdxs) && float64(in.checkpointIdxs[cpPos]) <= prevStep {
			cpPos++
		}
		if cpPos < len(in.checkpointIdxs) && g.MaxStepIdx >= 0 && float64(in.checkpointIdxs[cpPos]) <= g.MaxStepIdx {
			hist[k].Cp = true
		}
		if compactionDrop(valid[i-1].Ctx, g.Ctx) {
			hist[k].Cp = true
		}
	}
	last := hist[histLen-1]
	lastG := valid[n-1]

	limit := in.contextLimit
	used := lastG.Ctx
	if in.compactedPend && in.compactedUsed > 0 && in.compactedUsed < used {
		used = in.compactedUsed
	}
	pct := pctOf(used, limit)
	level := "ok"
	switch {
	case in.compactedPend:
		level = "compacted"
	case pct >= 90:
		level = "crit"
	case pct >= 75:
		level = "warn"
	}
	sess := SessionView{Turns: len(in.userStepIdxs), Calls: n}
	peak := 0.0
	if ps := in.preSess; ps != nil {
		peak = ps.peak
		sess.In = ps.in
		sess.CW = ps.cw
		sess.CR = ps.cr
		sess.Out = ps.out
		sess.Think = ps.think
		sess.Resp = ps.resp
		sess.StreamDur = ps.streamDur
		sess.Dur = ps.dur
		sess.Errors = ps.errors
		sess.Prompt = sess.In + sess.CW + sess.CR
		sess.Hit = pctOf(sess.CR, sess.Prompt)
		sess.StreamDur = round2(sess.StreamDur)
		sess.Dur = round2(sess.Dur)
		sess.TTFTMed = round2(medianSortedPlusOne(ps.ttftsSorted, ps.extraTTFT, ps.hasExtraTTFT))
		sess.TpsMed = round1(medianSortedPlusOne(ps.tpssSorted, ps.extraTps, ps.hasExtraTps))
	} else {
		ttfts := make([]float64, 0, n)
		tpss := make([]float64, 0, n)
		for i := range valid {
			g := &valid[i]
			if g.Ctx > peak {
				peak = g.Ctx
			}
			sess.In += g.InTok
			sess.CW += g.CacheWrite
			sess.CR += g.CacheRead
			sess.Out += g.OutTok
			sess.Think += g.ThinkTok
			sess.Resp += g.RespTok
			sess.StreamDur += g.Stream
			sess.Dur += g.TotDur
			if g.TTFT > 0 {
				ttfts = append(ttfts, g.TTFT)
			}
			if t := callTps(*g); t > 0 {
				tpss = append(tpss, t)
			}
		}
		for i := range in.all {
			if in.all[i].apiFailure() {
				sess.Errors++
			}
		}
		sess.Prompt = sess.In + sess.CW + sess.CR
		sess.Hit = pctOf(sess.CR, sess.Prompt)
		sess.StreamDur = round2(sess.StreamDur)
		sess.Dur = round2(sess.Dur)
		sess.TTFTMed = round2(medianInPlace(ttfts))
		sess.TpsMed = round1(medianInPlace(tpss))
	}

	// Growth only inspects the trailing 10 deltas, which always lie inside hist (HistoryLimit = 64).
	segStart := histStart
	for k := histLen - 1; k > 0; k-- {
		if hist[k].Cp {
			segStart = histStart + k
			break
		}
	}
	from := n - 11
	if from < segStart {
		from = segStart
	}
	if from < 0 {
		from = 0
	}
	growth, growthN, callsLeft := 0.0, 0, -1
	if deltas := n - 1 - from; deltas >= 3 {
		growth = (valid[n-1].Ctx - valid[from].Ctx) / float64(deltas)
		growthN = deltas
		if growth > 0 && !in.compactedPend {
			callsLeft = int(math.Max(0, limit-used) / growth)
		}
	}
	ctx := ContextView{
		Used:           used,
		Limit:          limit,
		LimitSrc:       in.limitSrc,
		Pct:            pct,
		Level:          level,
		Remain:         math.Max(0, limit-used),
		Cached:         lastG.CacheRead,
		Fresh:          lastG.InTok + lastG.CacheWrite,
		Compacted:      in.compactedPend,
		SummaryKb:      in.compactSummaryK,
		Compacting:     in.compactingNow,
		Compactions:    len(in.checkpointIdxs),
		Peak:           peak,
		Growth:         round1(growth),
		GrowthN:        growthN,
		CallsLeft:      callsLeft,
		Breakdown:      in.breakdown,
		BreakdownTotal: in.breakdownTotal,
	}

	turn := TurnView{Index: len(in.userStepIdxs), Calls: len(in.turnSlice), Steps: in.turnSteps, StartedMs: in.turnStartedMs}
	for _, g := range in.turnSlice {
		turn.In += g.InTok + g.CacheWrite
		turn.CR += g.CacheRead
		turn.Out += g.OutTok
		turn.Think += g.ThinkTok
		turn.Resp += g.RespTok
		turn.StreamDur += g.Stream
		turn.Dur += g.TotDur
	}
	turn.Hit = pctOf(turn.CR, turn.In+turn.CR)
	turn.StreamDur = round2(turn.StreamDur)
	turn.Dur = round2(turn.Dur)

	cacheMode := "session"
	if in.cacheMode == "step" {
		cacheMode = "step"
	}
	health := buildHealthView(valid, in.all)
	return &View{
		CacheMode: cacheMode,
		Last:      last,
		Ctx:       ctx,
		Turn:      turn,
		Session:   sess,
		Health:    health,
		History:   hist,
	}
}

func buildHealthView(valid []GenItem, all []GenItem) *HealthView {
	h := &HealthView{Level: "ok"}
	n := len(valid)
	if n == 0 {
		return h
	}

	// 1. 检测尾部连续未命中缓存（仅对上下文 >= 2000 Token 的调用统计，避免冷启动首轮误报）
	streak := 0
	modelSwitched := false
	lastModel := valid[n-1].ModelName
	for i := n - 1; i >= 0 && streak < 6; i-- {
		g := &valid[i]
		if g.Ctx < 2000 {
			break
		}
		if g.CacheRead > 0 {
			break
		}
		streak++
		if g.ModelName != "" && lastModel != "" && g.ModelName != lastModel {
			modelSwitched = true
		}
	}
	if !modelSwitched && streak > 0 && n-streak-1 >= 0 {
		prev := valid[n-streak-1].ModelName
		if prev != "" && lastModel != "" && prev != lastModel {
			modelSwitched = true
		}
	}
	h.CacheDropStreak = streak
	if streak >= 2 {
		h.CacheMissAlert = true
	}

	// 2. 检测最近 6 次原始生成中的 API 重试/报错次数
	errStart := max(0, len(all)-6)
	for i := errStart; i < len(all); i++ {
		if all[i].apiFailure() {
			h.RecentErrors++
		}
	}

	// 3. 检测最近 3 次有效生成的平均首字延迟
	ttftStart := max(0, n-3)
	ttftSum := 0.0
	ttftCnt := 0
	for i := ttftStart; i < n; i++ {
		if valid[i].TTFT > 0 {
			ttftSum += valid[i].TTFT
			ttftCnt++
		}
	}
	if ttftCnt > 0 {
		h.RecentTTFT = round2(ttftSum / float64(ttftCnt))
	}

	switch {
	case h.RecentErrors >= 2:
		h.Level = "bad"
		h.Reason = "近期 API 重试偏多，建议切换备用模型"
	case h.RecentTTFT >= 12:
		h.Level = "bad"
		h.Reason = "近期首字延迟偏高，当前模型可能拥堵"
	case h.RecentErrors == 1:
		h.Level = "warn"
		h.Reason = "近期出现 API 重试波动"
	case h.CacheMissAlert:
		h.Level = "warn"
		if modelSwitched {
			h.Reason = "切换模型触发前缀缓存重建"
		} else {
			h.Reason = "连续未命中缓存，首字耗时与消耗偏高"
		}
	case h.RecentTTFT >= 6:
		h.Level = "warn"
		h.Reason = "近期首字响应偏慢"
	}
	return h
}
