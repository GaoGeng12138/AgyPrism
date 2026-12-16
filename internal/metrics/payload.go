package metrics

import (
	"crypto/sha256"
	"encoding/hex"
	"math"
	"slices"
	"sync"
)

func IsCascadeID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i := 0; i < 36; i++ {
		c := s[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F') || c == '-') {
			return false
		}
	}
	return true
}

type ReaderConfig struct {
	ManualContextLimit   float64
	FallbackContextLimit float64
	TelemetryCacheMode   string
}

type Status struct {
	PendingKind      string  `json:"pendingKind"`
	PendingRetrying  bool    `json:"pendingRetrying"`
	RetryReason      string  `json:"retryReason"`
	RetryUntilMs     float64 `json:"retryUntilMs,omitempty"`
	LastErrorMsg     string  `json:"lastErrorMsg"`
	TotalSteps       int64   `json:"totalSteps"`
	TotalGenerations int     `json:"totalGenerations"`
	LastModelLabel   string  `json:"lastModelLabel"`
}

type Stats struct {
	GenIdx             int64   `json:"genIdx"`
	Tps                float64 `json:"tps"`
	StreamTps          float64 `json:"streamTps"`
	E2ETps             float64 `json:"e2eTps"`
	TTFT               float64 `json:"ttft"`
	StreamDur          float64 `json:"streamDur"`
	TotDur             float64 `json:"totDur"`
	Ctx                float64 `json:"ctx"`
	InTok              float64 `json:"inTok"`
	CacheWrite         float64 `json:"cacheWrite"`
	CacheRead          float64 `json:"cacheRead"`
	OutTok             float64 `json:"outTok"`
	ContextLimit       float64 `json:"contextLimit"`
	LimitStr           string  `json:"limitStr"`
	RemainCtx          float64 `json:"remainCtx"`
	CtxPct             float64 `json:"ctxPct"`
	CtxClass           string  `json:"ctxClass"`
	CompactedPending   bool    `json:"compactedPending"`
	CompactSummaryKb   float64 `json:"compactSummaryKb"`
	CompactingNow      bool    `json:"compactingNow"`
	GeneratingPending  bool    `json:"generatingPending"`
	LastModel          string  `json:"lastModel"`
	LastCacheRead      float64 `json:"lastCacheRead"`
	PendingKind        string  `json:"pendingKind"`
	PendingStepIdx     int64   `json:"pendingStepIdx"`
	PendingStartedAtMs float64 `json:"pendingStartedAtMs"`
	PendingPayloadLen  int64   `json:"pendingPayloadLen"`
	PendingRetrying    bool    `json:"pendingRetrying"`
	PendingRetryCount  int     `json:"pendingRetryCount"`
	PendingRetryReason string  `json:"pendingRetryReason"`
	LastErrorMsg       string  `json:"lastErrorMsg"`
	StatusLevel        string  `json:"statusLevel"`
	StepCacheRate      string  `json:"stepCacheRate"`
	SessionCacheRate   string  `json:"sessionCacheRate"`
}

type Payload struct {
	Cid       string        `json:"cid"`
	CascadeID string        `json:"cascadeId"`
	HasData   bool          `json:"hasData"`
	Sig       string        `json:"sig,omitempty"`
	View      *View         `json:"view,omitempty"`
	Turns     []TurnSummary `json:"turns,omitempty"`
	Status    *Status       `json:"status,omitempty"`
	Stats     *Stats        `json:"stats,omitempty"`

	rawOnce  sync.Once
	rawJSON  []byte
	hostOnce sync.Once
	hostJSON []byte
	paneOnce sync.Once
	paneJSON []byte
}

// RawJSON returns the cached full JSON serialization of Payload, marshaling at most once.
func (p *Payload) RawJSON() ([]byte, error) {
	if p == nil {
		return []byte("null"), nil
	}
	p.rawOnce.Do(func() {
		if len(p.rawJSON) == 0 {
			bp := payloadBufPool.Get().(*[]byte)
			buf, _ := appendPayloadJSON((*bp)[:0], p, true)
			out := make([]byte, len(buf))
			copy(out, buf)
			if cap(buf) <= 512*1024 {
				*bp = buf[:0]
				payloadBufPool.Put(bp)
			}
			p.rawJSON = out
		}
	})
	return p.rawJSON, nil
}

// RawHostJSON returns the cached slim JSON serialization for the Host Pill & Tooltip (~1 KB).
func (p *Payload) RawHostJSON() ([]byte, error) {
	if p == nil {
		return []byte("null"), nil
	}
	p.hostOnce.Do(func() {
		var stack [2048]byte
		buf := appendHostPayloadJSON(stack[:0], p)
		out := make([]byte, len(buf))
		copy(out, buf)
		p.hostJSON = out
	})
	return p.hostJSON, nil
}

// RawPaneJSON returns the cached Side-Pane JSON serialization (full view + window-bounded turns, no legacy stats).
func (p *Payload) RawPaneJSON() ([]byte, error) {
	if p == nil {
		return []byte("null"), nil
	}
	p.paneOnce.Do(func() {
		if len(p.paneJSON) == 0 {
			bp := payloadBufPool.Get().(*[]byte)
			buf, _ := appendPanePayloadJSON((*bp)[:0], p, true)
			out := make([]byte, len(buf))
			copy(out, buf)
			if cap(buf) <= 512*1024 {
				*bp = buf[:0]
				payloadBufPool.Put(bp)
			}
			p.paneJSON = out
		}
	})
	return p.paneJSON, nil
}

const (
	retryGraceMs     = 20000.0
	retryPostDelayMs = 15000.0
	retryMaxWindowMs = 180000.0
)

type modelRetry struct {
	Attempt   int
	RetryAtMs float64
	SeenMs    float64
}

func (r *modelRetry) untilMs() float64 {
	win := retryGraceMs
	if r.RetryAtMs > r.SeenMs {
		win = r.RetryAtMs - r.SeenMs + retryPostDelayMs
	}
	return r.SeenMs + min(win, retryMaxWindowMs)
}

type turnInfo struct {
	StartStep int64
	StartMs   float64
}

type convState struct {
	gens                    []GenItem
	genBreakdown            *rawTokenBreakdown
	stepBase                int64
	steps                   []stepInfo
	stepsGen                uint64
	stepTotal               int64
	turns                   []turnInfo
	compactedAt             []int64
	retry                   *modelRetry
	streamBreakdown         *rawTokenBreakdown
	historicalUserSteps     map[int64]float64
	historicalCheckpoints   []int64
	historicalMcpNames      map[string]bool
	cachedBreakdownRaw      *rawTokenBreakdown
	cachedBreakdownStepsGen uint64
	cachedBreakdown         []ContextBreakdownGroup
	cachedBreakdownTotal    float64

	// Incremental prefix accumulators over gens[:prefixSyncedLen] (prefixSyncedLen <= len(gens)-1
	// so normal tail updates at from = len(gens)-1 never invalidate the prefix).
	prefixSyncedLen     int
	prefixValid         []GenItem
	workValid           []GenItem
	workValidSynced     int
	prefixTotalIn       float64
	prefixTotalCW       float64
	prefixTotalCR       float64
	prefixLastMaxCtx    float64
	prefixAnyStep       bool
	prefixMonotonic     bool
	prefixLastValidStep float64
	prefixSess          sessionAccum

	// Incremental completed-turn cache over monotonic turns[0..T-2].
	cachedTurns           []TurnSummary
	cachedTurnValidStart  int
	cachedTurnUserPos     int
	cachedTurnUserSteps   []int64
	cachedTurnManualLim   float64
	cachedTurnFallbackLim float64
}

func (s *convState) invalidateGensFrom(from int) {
	if from < s.prefixSyncedLen {
		s.prefixSyncedLen = 0
		s.prefixValid = s.prefixValid[:0]
		s.workValidSynced = 0
		s.prefixTotalIn, s.prefixTotalCW, s.prefixTotalCR = 0, 0, 0
		s.prefixLastMaxCtx = 0
		s.prefixAnyStep = false
		s.prefixMonotonic = true
		s.prefixLastValidStep = -1
		s.prefixSess = sessionAccum{
			ttftsSorted: s.prefixSess.ttftsSorted[:0],
			tpssSorted:  s.prefixSess.tpssSorted[:0],
		}
		s.cachedTurns = nil
		s.cachedTurnValidStart = 0
	}
}

func (s *convState) invalidateTurnsCache() {
	s.cachedTurns = nil
	s.cachedTurnValidStart = 0
}

func (s *convState) syncPrefix() {
	target := len(s.gens) - 1
	if target < 0 {
		target = 0
	}
	if s.prefixSyncedLen > target {
		s.invalidateGensFrom(0)
	}
	if s.prefixSyncedLen == 0 {
		s.prefixMonotonic = true
		s.prefixLastValidStep = -1
	}
	for i := s.prefixSyncedLen; i < target; i++ {
		p := s.gens[i]
		s.prefixTotalIn += p.InTok
		s.prefixTotalCW += p.CacheWrite
		s.prefixTotalCR += p.CacheRead
		if p.MaxCtx > 0 {
			s.prefixLastMaxCtx = p.MaxCtx
		}
		if p.apiFailure() {
			s.prefixSess.errors++
		}
		if p.Ctx > 0 || p.OutTok > 0 {
			s.prefixValid = append(s.prefixValid, p)
			if p.MaxStepIdx >= 0 {
				if s.prefixAnyStep && p.MaxStepIdx < s.prefixLastValidStep {
					s.prefixMonotonic = false
				}
				s.prefixAnyStep = true
				s.prefixLastValidStep = p.MaxStepIdx
			} else if s.prefixAnyStep {
				s.prefixMonotonic = false
			}
			if p.Ctx > s.prefixSess.peak {
				s.prefixSess.peak = p.Ctx
			}
			s.prefixSess.in += p.InTok
			s.prefixSess.cw += p.CacheWrite
			s.prefixSess.cr += p.CacheRead
			s.prefixSess.out += p.OutTok
			s.prefixSess.think += p.ThinkTok
			s.prefixSess.resp += p.RespTok
			s.prefixSess.streamDur += p.Stream
			s.prefixSess.dur += p.TotDur
			if p.TTFT > 0 {
				s.prefixSess.ttftsSorted = insertSortedFloat(s.prefixSess.ttftsSorted, p.TTFT)
			}
			if t := callTps(p); t > 0 {
				s.prefixSess.tpssSorted = insertSortedFloat(s.prefixSess.tpssSorted, t)
			}
		}
	}
	s.prefixSyncedLen = target
}

func (s *convState) buildTurnSummariesCached(valid []GenItem, monotonic, hasStep bool, userStepIdxs []int64, userStepMs map[int64]float64, manualLim, fallbackLim float64) []TurnSummary {
	if len(valid) == 0 || !hasStep {
		s.cachedTurns = nil
		return []TurnSummary{}
	}
	if !monotonic {
		s.cachedTurns = nil
		turns := BuildTurnSummaries(valid, userStepIdxs, manualLim, fallbackLim)
		for i := range turns {
			turns[i].StartedMs = userStepMs[turns[i].StartStepIdx]
		}
		return turns
	}

	nUser := len(userStepIdxs)
	useCache := len(s.cachedTurns) >= 1 &&
		s.cachedTurnManualLim == manualLim &&
		s.cachedTurnFallbackLim == fallbackLim &&
		s.cachedTurnValidStart <= len(valid) &&
		len(s.cachedTurnUserSteps) <= nUser &&
		slices.Equal(s.cachedTurnUserSteps, userStepIdxs[:len(s.cachedTurnUserSteps)]) &&
		(s.cachedTurnValidStart >= len(valid) ||
			(s.cachedTurnUserPos < nUser && float64(userStepIdxs[s.cachedTurnUserPos]) <= valid[s.cachedTurnValidStart].MaxStepIdx))

	var out []TurnSummary
	uPos := 0
	i := 0
	if useCache {
		out = make([]TurnSummary, len(s.cachedTurns), len(s.cachedTurns)+4)
		copy(out, s.cachedTurns)
		i = s.cachedTurnValidStart
		uPos = s.cachedTurnUserPos
	} else {
		out = make([]TurnSummary, 0, nUser+1)
		for i < len(valid) && valid[i].MaxStepIdx < 0 {
			i++
		}
	}

	lastStart := i
	lastUPos := uPos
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
		ts := buildSingleTurnSummary(bIdx, valid[start:i], userStepIdxs, manualLim, fallbackLim)
		ts.StartedMs = userStepMs[ts.StartStepIdx]
		out = append(out, ts)
		lastStart = start
		lastUPos = uPos
		if bIdx > 0 {
			lastUPos = bIdx - 1
		}
	}

	// Freeze all turns strictly before the active tail turn (0..len(out)-2) so subsequent tail updates are O(1).
	if len(out) >= 2 {
		frozenCount := len(out) - 1
		s.cachedTurns = append(s.cachedTurns[:0], out[:frozenCount]...)
		s.cachedTurnValidStart = lastStart
		s.cachedTurnUserPos = lastUPos
		uLen := min(lastUPos+1, nUser)
		s.cachedTurnUserSteps = append(s.cachedTurnUserSteps[:0], userStepIdxs[:uLen]...)
		s.cachedTurnManualLim = manualLim
		s.cachedTurnFallbackLim = fallbackLim
	} else {
		s.cachedTurns = nil
	}
	return out
}

func (s *convState) step(idx int64) *stepInfo {
	if i := idx - s.stepBase; i >= 0 && i < int64(len(s.steps)) {
		return &s.steps[i]
	}
	return nil
}

type activeStep struct {
	idx int64
	*stepInfo
}

func buildPayload(cid, sig string, st *convState, cfg ReaderConfig, nowMs float64) *Payload {
	empty := &Payload{Cid: cid, CascadeID: cid, Sig: sig}
	manualLim := cfg.ManualContextLimit
	fallbackLim := cfg.FallbackContextLimit
	if fallbackLim <= 0 {
		fallbackLim = 256000
	}
	cacheMode := "session"
	if cfg.TelemetryCacheMode == "step" {
		cacheMode = "step"
	}

	items := st.gens
	st.syncPrefix()
	totalIn := st.prefixTotalIn
	totalCacheWrite := st.prefixTotalCW
	totalCache := st.prefixTotalCR
	native := st.prefixLastMaxCtx
	anyStep := st.prefixAnyStep
	monotonic := st.prefixMonotonic
	sessAcc := st.prefixSess
	sessAcc.hasExtraTTFT = false
	sessAcc.hasExtraTps = false

	valid := st.prefixValid
	if len(items) > st.prefixSyncedLen {
		tail := items[len(items)-1]
		totalIn += tail.InTok
		totalCacheWrite += tail.CacheWrite
		totalCache += tail.CacheRead
		if tail.MaxCtx > 0 {
			native = tail.MaxCtx
		}
		if tail.apiFailure() {
			sessAcc.errors++
		}
		if tail.Ctx > 0 || tail.OutTok > 0 {
			// Reuse st.workValid backing array incrementally so copying is O(1) on tail updates.
			pLen := len(st.prefixValid)
			if cap(st.workValid) < pLen+1 {
				st.workValid = make([]GenItem, pLen+1, max(pLen+16, pLen*2))
				copy(st.workValid, st.prefixValid)
				st.workValidSynced = pLen
			} else {
				st.workValid = st.workValid[:pLen+1]
				if st.workValidSynced < pLen {
					copy(st.workValid[st.workValidSynced:pLen], st.prefixValid[st.workValidSynced:pLen])
					st.workValidSynced = pLen
				}
			}
			st.workValid[pLen] = tail
			valid = st.workValid
			if tail.MaxStepIdx >= 0 {
				if anyStep && tail.MaxStepIdx < st.prefixLastValidStep {
					monotonic = false
				}
				anyStep = true
			} else if anyStep {
				monotonic = false
			}
			if tail.Ctx > sessAcc.peak {
				sessAcc.peak = tail.Ctx
			}
			sessAcc.in += tail.InTok
			sessAcc.cw += tail.CacheWrite
			sessAcc.cr += tail.CacheRead
			sessAcc.out += tail.OutTok
			sessAcc.think += tail.ThinkTok
			sessAcc.resp += tail.RespTok
			sessAcc.streamDur += tail.Stream
			sessAcc.dur += tail.TotDur
			if tail.TTFT > 0 {
				sessAcc.extraTTFT = tail.TTFT
				sessAcc.hasExtraTTFT = true
			}
			if t := callTps(tail); t > 0 {
				sessAcc.extraTps = t
				sessAcc.hasExtraTps = true
			}
		}
	}
	if len(valid) == 0 {
		finalizePayloadSig(empty, cfg)
		return empty
	}

	userStepMs := make(map[int64]float64, len(st.turns)+len(st.historicalUserSteps)+4)
	for idx, ms := range st.historicalUserSteps {
		userStepMs[idx] = ms
	}
	for _, t := range st.turns {
		if t.StartStep >= 0 {
			userStepMs[t.StartStep] = t.StartMs
		}
	}
	checkpointIdxs := make([]int64, 0, len(st.compactedAt)+len(st.historicalCheckpoints)+2)
	checkpointIdxs = append(checkpointIdxs, st.historicalCheckpoints...)
	for _, c := range st.compactedAt {
		checkpointIdxs = append(checkpointIdxs, c-1)
	}
	type stepRef struct {
		idx int64
		*stepInfo
	}
	var lastCheckpoint, lastModelStep, latestNonUser *stepRef
	for i := range st.steps {
		s := stepRef{st.stepBase + int64(i), &st.steps[i]}
		switch s.Type {
		case stepTypeUserInput:
			if _, ok := userStepMs[s.idx]; !ok {
				userStepMs[s.idx] = s.StartMs
			}
		case stepTypeCheckpoint:
			if s.Status == stepStatusDone {
				lastCheckpoint = &s
				checkpointIdxs = append(checkpointIdxs, s.idx)
			}
		}
		switch s.Type {
		case stepTypePlannerResponse, stepTypeErrorMessage, stepTypeCheckpoint:
			lastModelStep = &s
		}
		if s.Type != stepTypeUserInput {
			latestNonUser = &s
		}
	}
	userStepIdxs := make([]int64, 0, len(userStepMs))
	for idx := range userStepMs {
		userStepIdxs = append(userStepIdxs, idx)
	}
	slices.Sort(userStepIdxs)
	slices.Sort(checkpointIdxs)
	checkpointIdxs = slices.Compact(checkpointIdxs)
	lastUserStepIdx := int64(-1)
	if n := len(userStepIdxs); n > 0 {
		lastUserStepIdx = userStepIdxs[n-1]
	}
	turnStartedMs := userStepMs[lastUserStepIdx]
	totalSteps := max(st.stepTotal, st.stepBase+int64(len(st.steps)))

	var activeRows []activeStep
	var rawTurnSteps, turnAllSteps int64
	for i := len(st.steps) - 1; i >= 0; i-- {
		s := &st.steps[i]
		idx := st.stepBase + int64(i)
		if !s.settled() && len(activeRows) < 10 {
			activeRows = append(activeRows, activeStep{idx, s})
		}
		if idx > lastUserStepIdx && s.Type != stepTypeUserInput {
			turnAllSteps++
			if s.Type == stepTypePlannerResponse {
				rawTurnSteps++
			}
		}
	}

	var turnSlice []GenItem
	if lastUserStepIdx >= 0 && anyStep {
		for i := len(valid) - 1; i >= 0; i-- {
			si := valid[i].MaxStepIdx
			if si > float64(lastUserStepIdx) {
				turnSlice = append(turnSlice, valid[i])
			} else if si >= 0 {
				break
			}
		}
		slices.Reverse(turnSlice)
	} else if rawTurnSteps > 0 {
		start := max(len(valid)-int(rawTurnSteps), 0)
		turnSlice = valid[start:]
	}

	last := valid[len(valid)-1]
	contextLimit := fallbackLim
	limitSrc := "default"
	if manualLim > 0 {
		contextLimit = manualLim
		limitSrc = "manual"
	} else if native > 0 {
		contextLimit = native
		limitSrc = "model"
	}
	streamTps := 0.0
	if last.Stream >= minStreamDurSec {
		streamTps = last.OutTok / last.Stream
	}
	e2eTps := 0.0
	if last.TotDur > 0 {
		e2eTps = last.OutTok / last.TotDur
	}
	displayTps := e2eTps
	if streamTps > 0 && streamTps <= maxSanityStreamTps {
		displayTps = streamTps
	}
	compactedPending := false
	if lastCheckpoint != nil {
		if last.MaxStepIdx >= 0 {
			compactedPending = float64(lastCheckpoint.idx) > last.MaxStepIdx
		} else {
			compactedPending = lastCheckpoint.CpMetaIdx > float64(last.Idx)
		}
	}
	if !compactedPending && len(checkpointIdxs) > 0 && last.MaxStepIdx >= 0 {
		compactedPending = float64(checkpointIdxs[len(checkpointIdxs)-1]) > last.MaxStepIdx
	}
	summaryBytes := 0
	if lastCheckpoint != nil {
		summaryBytes = lastCheckpoint.SummaryBytes
	}
	compactSummaryKb := 0.0
	if compactedPending && summaryBytes > 0 {
		compactSummaryKb = toFixedNum(float64(summaryBytes)/1024, 1)
	}
	breakdown, breakdownTotal := buildContextBreakdown(st)
	effectiveCtx := last.Ctx
	if compactedPending {
		effectiveCtx = estimatePostCompactCtx(last.Ctx, summaryBytes, breakdown, st.streamBreakdown)
	}
	ctxPct := jsRound(effectiveCtx / contextLimit * 100)
	ctxClass := "ag-ctx-ok"
	if compactedPending {
		ctxClass = "ag-ctx-ok"
	} else if ctxPct >= 90 {
		ctxClass = "ag-ctx-crit"
	} else if ctxPct >= 75 {
		ctxClass = "ag-ctx-warn"
	}
	lastCacheRate := "0.0"
	if last.Ctx > 0 {
		lastCacheRate = toFixed(last.CacheRead/last.Ctx*100, 1)
	}
	totalPrompt := totalIn + totalCacheWrite + totalCache
	sessionCacheRate := "0.0"
	if totalPrompt > 0 {
		sessionCacheRate = toFixed(totalCache/totalPrompt*100, 1)
	}
	remainCtx := math.Max(0, contextLimit-effectiveCtx)
	var activeCompact *activeStep
	for i := range activeRows {
		if activeRows[i].Type == stepTypeCheckpoint && activeRows[i].Status != stepStatusWaiting {
			activeCompact = &activeRows[i]
			break
		}
	}
	compactingNow := activeCompact != nil
	var nonUserActive []activeStep
	for _, a := range activeRows {
		if a.Type == stepTypeUserInput || a.Type == stepTypeErrorMessage {
			continue
		}
		if lastUserStepIdx >= 0 && a.idx <= lastUserStepIdx {
			continue
		}
		afterLastGen := last.MaxStepIdx < 0 ||
			(a.Type == stepTypePlannerResponse && float64(a.idx) > last.MaxStepIdx) ||
			(a.Type != stepTypePlannerResponse && float64(a.idx) >= last.MaxStepIdx)
		if afterLastGen {
			nonUserActive = append(nonUserActive, a)
		}
	}
	latestActive := activeCompact
	if latestActive == nil && len(nonUserActive) > 0 {
		latestActive = &nonUserActive[0]
	}
	waitingForUser := latestActive != nil && !compactingNow && latestActive.Status == stepStatusWaiting
	generatingPending := compactingNow || (latestActive != nil && !waitingForUser)
	pendingKind := "idle"
	pendingStepIdx := int64(-1)
	pendingStartedAtMs := 0.0
	var pendingPayloadLen int64
	pendingRetryErr := ""
	if latestActive != nil {
		if waitingForUser {
			pendingKind = "user"
		} else {
			switch latestActive.Type {
			case stepTypeCheckpoint:
				pendingKind = "compact"
			case stepTypePlannerResponse:
				pendingKind = "llm"
			default:
				pendingKind = "tool"
			}
		}
		pendingStepIdx = latestActive.idx
		pendingStartedAtMs = latestActive.StartMs
		pendingPayloadLen = int64(latestActive.Bytes)
		pendingRetryErr = latestActive.RetryErr
	}

	var latestAnyGen *GenItem
	if len(items) > 0 {
		latestAnyGen = &items[len(items)-1]
	}
	tailRetryErrCount := 0
	tailRetryErrMsg := ""
	for i := len(items) - 1; i >= 0; i-- {
		it := &items[i]
		if it.apiFailure() &&
			(it.MaxStepIdx < 0 || it.MaxStepIdx >= float64(lastUserStepIdx)) &&
			(pendingStepIdx < 0 || it.MaxStepIdx < 0 || it.MaxStepIdx >= float64(pendingStepIdx)) {
			tailRetryErrCount++
			if tailRetryErrMsg == "" {
				tailRetryErrMsg = it.ErrMsg
			}
		} else {
			break
		}
	}

	step17InTail := latestNonUser != nil && latestNonUser.Type == stepTypeErrorMessage &&
		(lastUserStepIdx < 0 || latestNonUser.idx >= lastUserStepIdx) &&
		(last.MaxStepIdx < 0 || float64(latestNonUser.idx) > last.MaxStepIdx)
	step17Raw := ""
	if step17InTail {
		step17Raw = oneLine(latestNonUser.ErrText, 200)
	}
	step17TailActive := step17InTail && !IsCancelText(step17Raw)
	step17Msg := ""
	if step17TailActive {
		step17Msg = step17Raw
	}
	canRetryStep := generatingPending && pendingKind != "tool"
	var liveRetry *modelRetry
	if canRetryStep && st.retry != nil && st.retry.Attempt > 0 && nowMs < st.retry.untilMs() {
		liveRetry = st.retry
	}
	pendingRetrying := canRetryStep && (tailRetryErrCount > 0 || liveRetry != nil)
	retryUntilMs := 0.0
	if pendingRetrying && tailRetryErrCount == 0 && liveRetry != nil {
		retryUntilMs = liveRetry.untilMs()
	}
	pendingRetryCount := tailRetryErrCount
	if liveRetry != nil && liveRetry.Attempt > pendingRetryCount {
		pendingRetryCount = liveRetry.Attempt
	}
	pendingRetryReason := ""
	if pendingRetrying {
		switch {
		case pendingRetryErr != "":
			pendingRetryReason = oneLine(pendingRetryErr, 200)
		case tailRetryErrMsg != "":
			pendingRetryReason = tailRetryErrMsg
		default:
			pendingRetryReason = step17Msg
		}
	}

	stepErrMsg := ""
	if lastModelStep != nil && lastModelStep.idx >= lastUserStepIdx {
		if lastModelStep.Status == stepStatusError {
			raw := "步骤执行失败 (ERROR)"
			if t := oneLine(lastModelStep.ErrText, 180); t != "" {
				raw = t
			}
			if !IsCancelText(raw) {
				stepErrMsg = raw
			}
		} else if step17TailActive {
			stepErrMsg = step17Msg
			if stepErrMsg == "" {
				stepErrMsg = "API 调用失败 (ERROR_MESSAGE)"
			}
		}
	}
	latestGenErrored := !generatingPending && latestAnyGen != nil && latestAnyGen.apiFailure() &&
		(lastUserStepIdx < 0 || latestAnyGen.MaxStepIdx < 0 || latestAnyGen.MaxStepIdx >= float64(lastUserStepIdx))
	lastErrorMsg := ""
	if !generatingPending && !waitingForUser {
		lastErrorMsg = stepErrMsg
		if lastErrorMsg == "" && latestGenErrored {
			lastErrorMsg = latestAnyGen.ErrMsg
		}
	}
	if IsCancelText(lastErrorMsg) {
		lastErrorMsg = ""
	}

	statusLevel := "idle"
	switch {
	case lastErrorMsg != "":
		statusLevel = "error"
	case pendingRetrying:
		statusLevel = "retrying"
	case generatingPending:
		statusLevel = "running"
	}
	turns := st.buildTurnSummariesCached(valid, monotonic, anyStep, userStepIdxs, userStepMs, manualLim, fallbackLim)
	view := BuildView(viewInput{
		stepStartMs:     historyStepStartMs(st, valid),
		valid:           valid,
		all:             items,
		userStepIdxs:    userStepIdxs,
		checkpointIdxs:  checkpointIdxs,
		turnSlice:       turnSlice,
		turnSteps:       turnAllSteps,
		turnStartedMs:   turnStartedMs,
		contextLimit:    contextLimit,
		limitSrc:        limitSrc,
		compactedPend:   compactedPending,
		compactedUsed:   effectiveCtx,
		compactSummaryK: compactSummaryKb,
		compactingNow:   compactingNow,
		cacheMode:       cacheMode,
		breakdown:       breakdown,
		breakdownTotal:  breakdownTotal,
		preSess:         &sessAcc,
	})

	out := &Payload{
		Cid:       cid,
		CascadeID: cid,
		HasData:   true,
		Sig:       sig,
		View:      view,
		Turns:     nonNilTurns(turns),
		Status: &Status{
			PendingKind:      pendingKind,
			PendingRetrying:  pendingRetrying,
			RetryReason:      pendingRetryReason,
			RetryUntilMs:     retryUntilMs,
			LastErrorMsg:     lastErrorMsg,
			TotalSteps:       totalSteps,
			TotalGenerations: len(valid),
			LastModelLabel:   last.ModelName,
		},
		Stats: &Stats{
			GenIdx:             last.Idx + 1,
			Tps:                jsRound(displayTps),
			StreamTps:          toFixedNum(streamTps, 1),
			E2ETps:             toFixedNum(e2eTps, 1),
			TTFT:               toFixedNum(last.TTFT, 2),
			StreamDur:          toFixedNum(last.Stream, 2),
			TotDur:             toFixedNum(last.TotDur, 2),
			Ctx:                effectiveCtx,
			InTok:              last.InTok,
			CacheWrite:         last.CacheWrite,
			CacheRead:          last.CacheRead,
			OutTok:             last.OutTok,
			ContextLimit:       contextLimit,
			LimitStr:           FormatContextLimitLabel(contextLimit),
			RemainCtx:          remainCtx,
			CtxPct:             ctxPct,
			CtxClass:           ctxClass,
			CompactedPending:   compactedPending,
			CompactSummaryKb:   compactSummaryKb,
			CompactingNow:      compactingNow,
			GeneratingPending:  generatingPending,
			LastModel:          last.ModelName,
			LastCacheRead:      last.CacheRead,
			PendingKind:        pendingKind,
			PendingStepIdx:     pendingStepIdx,
			PendingStartedAtMs: pendingStartedAtMs,
			PendingPayloadLen:  pendingPayloadLen,
			PendingRetrying:    pendingRetrying,
			PendingRetryCount:  pendingRetryCount,
			PendingRetryReason: pendingRetryReason,
			LastErrorMsg:       lastErrorMsg,
			StatusLevel:        statusLevel,
			StepCacheRate:      lastCacheRate + "%",
			SessionCacheRate:   sessionCacheRate + "%",
		},
	}
	finalizePayloadSig(out, cfg)
	return out
}

// estimatePostCompactCtx 在 /compact 完成且尚未发起下一轮模型调用期间，
// 基于系统固定上下文（sys/tools/mcp/cfg）与压缩摘要字节数预估压缩后的真实占用，避免界面滞留旧百分比。
func estimatePostCompactCtx(lastCtx float64, summaryBytes int, breakdown []ContextBreakdownGroup, streamBd *rawTokenBreakdown) float64 {
	if lastCtx <= 0 {
		return 0
	}
	if streamBd != nil && streamBd.Total > 0 && streamBd.Total < lastCtx*0.85 {
		return math.Round(streamBd.Total)
	}
	summaryTok := math.Min(10000, math.Max(3000, math.Round(lastCtx*0.08)))
	if summaryBytes > 0 {
		summaryTok = math.Max(2000, math.Round(float64(summaryBytes)/3.2)+1800)
	}
	var fixedTok float64
	for _, g := range breakdown {
		if g.Key != "msg" && g.Tokens > 0 {
			fixedTok += g.Tokens
		}
	}
	est := 0.0
	if fixedTok > 0 {
		est = fixedTok + summaryTok
	} else {
		est = math.Min(lastCtx*0.35, math.Max(16000, summaryTok+20000))
	}
	if est <= 0 || est >= lastCtx {
		return lastCtx
	}
	return math.Round(est)
}

func nonNilTurns(t []TurnSummary) []TurnSummary {
	if t == nil {
		return []TurnSummary{}
	}
	return t
}

func historyStepStartMs(st *convState, valid []GenItem) map[int64]float64 {
	out := map[int64]float64{}
	for _, g := range valid[max(len(valid)-HistoryLimit, 0):] {
		if s := st.step(int64(g.MaxStepIdx)); g.MaxStepIdx >= 0 && s != nil && s.StartMs > 0 {
			out[int64(g.MaxStepIdx)] = s.StartMs
		}
	}
	return out
}

func hashPayloadBytes(base []byte, cfg ReaderConfig) string {
	h := sha256.New()
	h.Write(base)
	var suffix [128]byte
	s := suffix[:0]
	s = append(s, "|lim:"...)
	s = append(s, jsNum(cfg.ManualContextLimit)...)
	s = append(s, ':')
	s = append(s, jsNum(cfg.FallbackContextLimit)...)
	s = append(s, "|cm:"...)
	s = append(s, cfg.TelemetryCacheMode...)
	h.Write(s)
	var sum [sha256.Size]byte
	h.Sum(sum[:0])
	var hexOut [18]byte
	hexOut[0] = 'h'
	hexOut[1] = ':'
	hex.Encode(hexOut[2:], sum[:8])
	return string(hexOut[:])
}

// finalizePayloadSig computes Sig from the bounded Side-Pane wire payload (covering all rendered
// Host + Side-Pane fields without serializing unbounded off-window historical turns) and caches paneJSON.
func finalizePayloadSig(p *Payload, cfg ReaderConfig) {
	if p == nil {
		return
	}
	bp := payloadBufPool.Get().(*[]byte)
	base, sigPos := appendPanePayloadJSON((*bp)[:0], p, false)
	sig := hashPayloadBytes(base, cfg)
	p.Sig = sig
	out := make([]byte, 0, len(base)+len(sig)+10)
	out = append(out, base[:sigPos]...)
	out = append(out, `,"sig":"`...)
	out = append(out, sig...)
	out = append(out, '"')
	out = append(out, base[sigPos:]...)
	p.paneJSON = out
	if cap(base) <= 512*1024 {
		*bp = base[:0]
		payloadBufPool.Put(bp)
	}
}
