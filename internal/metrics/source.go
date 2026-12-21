package metrics

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"sync"
	"sync/atomic"
	"time"
)

type Source struct {
	client   *LSClient
	onChange func(cid string)
	now      func() time.Time
	Logf     func(format string, args ...any)

	mu     sync.Mutex
	owners map[string][]string
	convs  map[string]*conv
	closed bool
	subSeq atomic.Uint64

	quotaMu   sync.Mutex
	quotaSnap *QuotaSnapshot
	quotaAt   time.Time
	quotaHist map[string][]quotaSample

	ledger *Ledger
}

type payloadCacheKey struct {
	version uint64
	cfg     ReaderConfig
}

type conv struct {
	cid    string
	cancel context.CancelFunc

	mu            sync.RWMutex
	state         *convState
	version       uint64
	failed        bool
	failedPayload *Payload

	cached      *Payload
	cachedKey   payloadCacheKey
	cachedUntil float64
}

const maxFollowed = 8

func NewSource(client *LSClient, onChange func(cid string)) *Source {
	return &Source{client: client, onChange: onChange, now: time.Now, owners: map[string][]string{}, convs: map[string]*conv{}}
}

// SetLedger 绑定本地日维度用量账本；重复调用会替换旧引用。
func (s *Source) SetLedger(l *Ledger) {
	if s == nil {
		return
	}
	s.mu.Lock()
	s.ledger = l
	s.mu.Unlock()
}

// LedgerSnapshot 返回指定天数窗口内的聚合用量账本快照。
func (s *Source) LedgerSnapshot(days int) *LedgerSnapshot {
	if s == nil {
		return &LedgerSnapshot{Days: normalizeLedgerDays(days)}
	}
	s.mu.Lock()
	l := s.ledger
	s.mu.Unlock()
	if l == nil {
		return &LedgerSnapshot{Days: normalizeLedgerDays(days)}
	}
	return l.Snapshot(days)
}

// LedgerBrief 返回欢迎页概览卡片用的极简今日账本摘要。
func (s *Source) LedgerBrief() *LedgerBrief {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	l := s.ledger
	s.mu.Unlock()
	if l == nil {
		return nil
	}
	return l.Brief()
}

func (s *Source) SetWatched(owner string, cids []string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	if len(cids) == 0 {
		delete(s.owners, owner)
	} else {
		s.owners[owner] = slices.Clone(cids)
	}
	owners := make([]string, 0, len(s.owners))
	for o := range s.owners {
		owners = append(owners, o)
	}
	slices.Sort(owners)
	want := map[string]bool{}
	for _, o := range owners {
		for _, cid := range s.owners[o] {
			if len(want) < maxFollowed {
				want[cid] = true
			}
		}
	}
	for cid, c := range s.convs {
		if !want[cid] {
			c.cancel()
			delete(s.convs, cid)
		}
	}
	for cid := range want {
		if _, ok := s.convs[cid]; !ok {
			ctx, cancel := context.WithCancel(context.Background())
			c := &conv{cid: cid, cancel: cancel}
			s.convs[cid] = c
			go s.follow(ctx, c)
		}
	}
}

func (s *Source) Close() {
	s.mu.Lock()
	s.closed = true
	for cid, c := range s.convs {
		c.cancel()
		delete(s.convs, cid)
	}
	l := s.ledger
	s.mu.Unlock()
	if l != nil {
		l.Close()
	}
}

// Returns ok=false while loading so the page keeps its previous display.
func (s *Source) Payload(cid string, cfg ReaderConfig) (p *Payload, ok bool) {
	s.mu.Lock()
	c := s.convs[cid]
	s.mu.Unlock()
	if c == nil {
		return nil, false
	}
	nowMs := float64(s.now().UnixMilli())
	c.mu.RLock()
	if c.state == nil {
		if c.failed && c.failedPayload != nil {
			fp := c.failedPayload
			c.mu.RUnlock()
			return fp, true
		}
		failed := c.failed
		c.mu.RUnlock()
		if !failed {
			return nil, false
		}
	} else {
		key := payloadCacheKey{version: c.version, cfg: cfg}
		if c.cached != nil && c.cachedKey == key && (c.cachedUntil <= 0 || nowMs < c.cachedUntil) {
			cp := c.cached
			c.mu.RUnlock()
			return cp, true
		}
		c.mu.RUnlock()
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if c.state == nil {
		if !c.failed {
			return nil, false
		}
		if c.failedPayload == nil {
			fp := &Payload{Cid: cid, CascadeID: cid}
			finalizePayloadSig(fp, cfg)
			c.failedPayload = fp
		}
		return c.failedPayload, true
	}
	key := payloadCacheKey{version: c.version, cfg: cfg}
	if c.cached != nil && c.cachedKey == key && (c.cachedUntil <= 0 || nowMs < c.cachedUntil) {
		return c.cached, true
	}
	p = buildPayload(cid, "", c.state, cfg, nowMs)
	c.cached, c.cachedKey, c.cachedUntil = p, key, 0
	if p.Status != nil {
		c.cachedUntil = p.Status.RetryUntilMs
	}
	return p, true
}

func (s *Source) logf(format string, args ...any) {
	if s.Logf != nil {
		s.Logf(format, args...)
	}
}

func collectSkillEvents(st *convState) []SkillUsageEvent {
	if st == nil || len(st.steps) == 0 {
		return nil
	}
	var out []SkillUsageEvent
	for i := range st.steps {
		s := &st.steps[i]
		if len(s.Skills) == 0 {
			continue
		}
		stepIdx := st.stepBase + int64(i)
		startMs := int64(s.StartMs)
		for _, hit := range s.Skills {
			out = append(out, SkillUsageEvent{
				StepIdx:     stepIdx,
				CallID:      hit.CallID,
				Name:        hit.Name,
				StartMs:     startMs,
				FromPlanner: hit.FromPlanner,
			})
		}
	}
	return out
}

func (s *Source) publish(c *conv, st *convState) {
	var (
		gensSnap    []GenItem
		bdGroups    []ContextBreakdownGroup
		bdTotal     float64
		skillEvents []SkillUsageEvent
		hasRecord   bool
	)
	s.mu.Lock()
	l := s.ledger
	s.mu.Unlock()

	c.mu.Lock()
	c.version++
	if st != nil {
		c.state = st
		c.failedPayload = nil
		if l != nil {
			gensSnap = st.gens
			bdGroups, bdTotal = buildContextBreakdown(st)
			skillEvents = collectSkillEvents(st)
			hasRecord = true
		}
	} else if c.state == nil {
		c.failed = true
	}
	c.mu.Unlock()
	if hasRecord && l != nil {
		l.RecordAll(c.cid, gensSnap, bdGroups, bdTotal, skillEvents)
	}
	if s.onChange != nil {
		s.onChange(c.cid)
	}
}

func (s *Source) edit(c *conv, fn func()) {
	c.mu.Lock()
	fn()
	c.mu.Unlock()
}

const (
	followRetryMin       = time.Second
	followRetryMax       = 30 * time.Second
	refreshDebounce      = 250 * time.Millisecond
	midStepPollBackoff   = 1500 * time.Millisecond
)

func (s *Source) follow(ctx context.Context, c *conv) {
	wait := followRetryMin
	for {
		loaded, err := s.followOnce(ctx, c)
		if ctx.Err() != nil {
			return
		}
		if loaded {
			wait = followRetryMin
		}
		s.logf("[agyprism] metrics: conversation %s: %v (retrying in %s)", shortID(c.cid), err, wait)
		if !loaded {
			s.publish(c, nil)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = min(wait*2, followRetryMax)
	}
}

func shortID(cid string) string {
	if len(cid) > 8 {
		return cid[:8]
	}
	return cid
}

type live struct {
	run                 string
	runAtPull           string
	gensChanged         bool
	dirty               bool
	streamSteps         int64
	streamGens          int64
	lastCwGenIdx        int64
	rewound             bool
	midStepBackoffUntil time.Time
}

func (s *Source) followOnce(ctx context.Context, c *conv) (loaded bool, err error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	updates := make(chan agentStateUpdate, 64)
	streamErr := make(chan error, 1)
	zero := map[string]int{"startIndex": 0, "endIndexExclusive": 0}
	req := map[string]any{
		"conversationId":                      c.cid,
		"subscriberId":                        fmt.Sprintf("agyprism-%d-%d", os.Getpid(), s.subSeq.Add(1)),
		"trajectoryVerbosity":                 verbosityTrimmed,
		"initialStepsPageBounds":              zero,
		"initialGeneratorMetadatasPageBounds": zero,
		"initialExecutorMetadatasPageBounds":  zero,
	}
	go func() {
		streamErr <- s.client.stream(ctx, "StreamAgentStateUpdates", req, func(raw json.RawMessage) error {
			var u agentStateUpdate
			if err := json.Unmarshal(raw, &u); err != nil {
				return err
			}
			select {
			case updates <- u:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
	}()

	lv := live{lastCwGenIdx: -1}
	st := &convState{}
	select {
	case u := <-updates:
		s.apply(st, &lv, &u)
	case err := <-streamErr:
		return false, err
	case <-ctx.Done():
		return false, ctx.Err()
	}
	if err := s.load(ctx, c, st, &lv); err != nil {
		return false, err
	}
	s.publish(c, st)

	var timer *time.Timer
	var timerCh <-chan time.Time
	scheduleTimer := func(d time.Duration) {
		if timer == nil {
			timer = time.NewTimer(d)
			timerCh = timer.C
		} else if d <= refreshDebounce {
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			timer.Reset(d)
			timerCh = timer.C
		}
	}
	defer func() {
		if timer != nil {
			timer.Stop()
		}
	}()
	for {
		select {
		case u := <-updates:
			var structural bool
			s.edit(c, func() {
				structural = s.apply(st, &lv, &u)
			})
			if structural {
				lv.midStepBackoffUntil = time.Time{}
				scheduleTimer(refreshDebounce)
			} else if timerCh == nil {
				delay := refreshDebounce
				if !lv.midStepBackoffUntil.IsZero() {
					if rem := lv.midStepBackoffUntil.Sub(s.now()); rem > delay {
						delay = rem
					}
				}
				scheduleTimer(delay)
			}
		case <-timerCh:
			timerCh = nil
			timer = nil
			changed := lv.dirty
			lv.dirty = false
			if lv.rewound {
				lv.rewound = false
				lv.midStepBackoffUntil = time.Time{}
				next := &convState{stepTotal: st.stepTotal, turns: slices.Clone(st.turns), compactedAt: slices.Clone(st.compactedAt), retry: st.retry}
				if err := s.load(ctx, c, next, &lv); err != nil {
					return true, err
				}
				st = next
				changed = true
			} else {
				refreshed, err := s.refresh(ctx, c, st, &lv)
				if err != nil {
					return true, err
				}
				changed = changed || refreshed
			}
			if changed {
				lv.midStepBackoffUntil = time.Time{}
				s.publish(c, st)
			}
		case err := <-streamErr:
			return true, err
		case <-ctx.Done():
			return true, ctx.Err()
		}
	}
}

func (s *Source) apply(st *convState, lv *live, u *agentStateUpdate) (structural bool) {
	up := &u.Update
	if up.Status != "" && up.Status != lv.run {
		lv.run = up.Status
		lv.dirty = true
		structural = true
	}
	if m := up.MainTrajectoryUpdate; m != nil {
		if m.StepsUpdate != nil && m.StepsUpdate.TotalLength != nil {
			n := int64(*m.StepsUpdate.TotalLength)
			if n != lv.streamSteps || n != st.stepTotal {
				lv.dirty = true
				structural = true
			}
			lv.rewound = lv.rewound || n < lv.streamSteps
			lv.streamSteps, st.stepTotal = n, n
		}
		if m.GeneratorMetadatasUpdate != nil && m.GeneratorMetadatasUpdate.TotalLength != nil {
			n := int64(*m.GeneratorMetadatasUpdate.TotalLength)
			if n != lv.streamGens {
				lv.rewound = lv.rewound || n < lv.streamGens
				lv.streamGens = n
				lv.gensChanged = true
				lv.dirty = true
				structural = true
			}
		}
	}
	if cw := up.ContextWindowUsage; cw != nil {
		if cw.GeneratorMetadataIndex != nil {
			idx := int64(*cw.GeneratorMetadataIndex)
			if idx != lv.lastCwGenIdx {
				lv.lastCwGenIdx = idx
				lv.gensChanged = true
				lv.dirty = true
				structural = true
			}
		}
		if len(cw.TokenGroups) > 0 {
			nextBd := &rawTokenBreakdown{
				Groups: toRawTokenGroups(cw.TokenGroups),
				Total:  float64(cw.EstimatedTokensUsed),
			}
			if !rawTokenBreakdownEqual(st.streamBreakdown, nextBd) {
				st.streamBreakdown = nextBd
				lv.dirty = true
				structural = true
			}
		}
	}
	if es := up.ExecutionStatus; es != nil {
		if r := es.ModelRetry; r != nil {
			att := int(r.Attempt)
			atMs := timestampMs(r.RetryAt)
			if st.retry == nil || st.retry.Attempt != att || st.retry.RetryAtMs != atMs {
				st.retry = &modelRetry{Attempt: att, RetryAtMs: atMs, SeenMs: float64(s.now().UnixMilli())}
				lv.dirty = true
				structural = true
			}
		} else if st.retry != nil {
			st.retry = nil
			lv.dirty = true
			structural = true
		}
	}
	if lv.run == runStatusIdle && st.retry != nil {
		st.retry = nil
		lv.dirty = true
		structural = true
	}
	if ci := up.CompactionInfo; ci != nil {
		if !slices.Equal(st.compactedAt, ci.CompactedAtStepIndices) {
			st.compactedAt = slices.Clone(ci.CompactedAtStepIndices)
			lv.dirty = true
			structural = true
		}
	}
	if tu := up.TurnsUpdate; tu != nil {
		for _, t := range tu.Turns {
			if t.Index < 0 || t.Index > 1<<20 {
				continue
			}
			for int64(len(st.turns)) <= t.Index {
				st.turns = append(st.turns, turnInfo{StartStep: -1})
			}
			ti := turnInfo{StartStep: t.StartStepIndex, StartMs: timestampMs(t.StartTime)}
			if st.turns[t.Index] != ti {
				if int(t.Index) < len(st.turns)-1 {
					st.invalidateTurnsCache()
				}
				st.turns[t.Index] = ti
				lv.dirty = true
				structural = true
			}
		}
		if tu.TotalLength != nil {
			n := int64(*tu.TotalLength)
			if n >= 0 && n < int64(len(st.turns)) {
				st.turns = st.turns[:n]
				st.invalidateTurnsCache()
				lv.dirty = true
				structural = true
			}
		}
	}
	return structural
}

const (
	runStatusIdle    = "CASCADE_RUN_STATUS_IDLE"
	verbosityTrimmed = "CLIENT_TRAJECTORY_VERBOSITY_PROD_UI"
	maxStepWindow    = 600
)

func (s *Source) load(ctx context.Context, c *conv, st *convState, lv *live) error {
	gens, genBd, err := s.pullGens(ctx, c.cid, 0)
	if err != nil {
		return err
	}
	st.gens = gens
	st.genBreakdown = genBd
	st.invalidateGensFrom(0)
	lv.runAtPull = lv.run
	lv.gensChanged = false
	base := st.stepTotal
	if n := len(st.turns); n > 0 && st.turns[n-1].StartStep >= 0 {
		base = min(base, st.turns[n-1].StartStep)
	}
	var valid []GenItem
	for _, g := range gens {
		if g.Ctx > 0 || g.OutTok > 0 {
			valid = append(valid, g)
		}
	}
	for _, g := range valid[max(len(valid)-HistoryLimit, 0):] {
		if g.MaxStepIdx >= 0 {
			base = min(base, int64(g.MaxStepIdx))
		}
	}
	st.stepBase = max(base, st.stepTotal-maxStepWindow, 0)
	steps, err := s.pullSteps(ctx, c.cid, st.stepBase, verbosityTrimmed)
	if err != nil {
		return err
	}
	st.steps = steps
	st.stepsGen++
	st.stepTotal = max(st.stepTotal, st.stepBase+int64(len(steps)))
	_, err = s.readPendingSummary(ctx, c, st)
	return err
}

func slideStepWindow(st *convState) {
	if len(st.steps) <= maxStepWindow*2 {
		return
	}
	drop := len(st.steps) - maxStepWindow
	for i := 0; i < drop; i++ {
		s := &st.steps[i]
		idx := st.stepBase + int64(i)
		switch s.Type {
		case stepTypeUserInput:
			if st.historicalUserSteps == nil {
				st.historicalUserSteps = make(map[int64]float64, 16)
			}
			if _, ok := st.historicalUserSteps[idx]; !ok {
				st.historicalUserSteps[idx] = s.StartMs
			}
		case stepTypeCheckpoint:
			if s.Status == stepStatusDone {
				st.historicalCheckpoints = append(st.historicalCheckpoints, idx)
			}
		}
		if s.ToolName != "" && isMCPSource(s.ToolSource) {
			if st.historicalMcpNames == nil {
				st.historicalMcpNames = make(map[string]bool, 8)
			}
			st.historicalMcpNames[s.ToolName] = true
		}
	}
	st.steps = slices.Clone(st.steps[drop:])
	st.stepBase += int64(drop)
}

func (s *Source) refresh(ctx context.Context, c *conv, st *convState, lv *live) (bool, error) {
	n := len(st.gens)
	hadStructuralGenTrigger := n == 0 || lv.gensChanged || lv.run != lv.runAtPull || lv.streamGens > int64(n)
	wantGens := hadStructuralGenTrigger || (n > 0 && incomplete(&st.gens[n-1]))
	from := n
	if n > 0 && (lv.gensChanged || lv.run != lv.runAtPull || incomplete(&st.gens[n-1])) {
		from = n - 1
	}
	var gens []GenItem
	var genBd *rawTokenBreakdown
	var err error
	if wantGens {
		gens, genBd, err = s.pullGens(ctx, c.cid, from)
		if err != nil {
			return false, err
		}
		lv.runAtPull = lv.run
		lv.gensChanged = false
	}

	end := st.stepBase + int64(len(st.steps))
	stepFrom := min(end, st.stepTotal)
	scanStart := max(0, len(st.steps)-64)
	for i := scanStart; i < len(st.steps); i++ {
		if idx := st.stepBase + int64(i); idx < stepFrom && !st.steps[i].settled() {
			stepFrom = idx
			break
		}
	}
	var steps []stepInfo
	hadNewSteps := end < st.stepTotal
	pullSteps := stepFrom < st.stepTotal || stepFrom < end
	if stepFrom < st.stepBase {
		stepFrom = st.stepBase
	}
	if pullSteps {
		if steps, err = s.pullSteps(ctx, c.cid, stepFrom, verbosityTrimmed); err != nil {
			return false, err
		}
	}

	gensActuallyChanged := false
	if wantGens {
		oldTail := st.gens[from:]
		if len(gens) != len(oldTail) {
			gensActuallyChanged = true
		} else {
			for i := range gens {
				if !gens[i].same(&oldTail[i]) {
					gensActuallyChanged = true
					break
				}
			}
		}
		if genBd != nil && !rawTokenBreakdownEqual(st.genBreakdown, genBd) {
			gensActuallyChanged = true
		}
	}

	stepsActuallyChanged := false
	stepsMetaChanged := false
	if pullSteps {
		keep := int(stepFrom - st.stepBase)
		oldTail := st.steps[keep:]
		if len(steps) != len(oldTail) {
			stepsActuallyChanged = true
			stepsMetaChanged = true
		} else {
			for i := range steps {
				if !steps[i].sameStruct(&oldTail[i]) {
					stepsActuallyChanged = true
				}
				if !steps[i].sameMeta(&oldTail[i]) {
					stepsMetaChanged = true
				}
			}
		}
	}

	if gensActuallyChanged || stepsActuallyChanged {
		s.edit(c, func() {
			if gensActuallyChanged {
				st.invalidateGensFrom(from)
				st.gens = append(st.gens[:from], gens...)
				if genBd != nil {
					st.genBreakdown = genBd
				}
			}
			if stepsActuallyChanged {
				keep := stepFrom - st.stepBase
				st.steps = append(st.steps[:keep], steps...)
				if stepsMetaChanged {
					st.stepsGen++
				}
				st.stepTotal = max(st.stepTotal, st.stepBase+int64(len(st.steps)))
				slideStepWindow(st)
			}
		})
	} else if pullSteps || wantGens {
		// Pure mid-step heartbeat with zero structural delta: back off polling to 1.5s while streaming.
		if !hadStructuralGenTrigger && !hadNewSteps {
			lv.midStepBackoffUntil = s.now().Add(midStepPollBackoff)
		}
	}

	changed := gensActuallyChanged || stepsActuallyChanged
	sumChanged, err := s.readPendingSummary(ctx, c, st)
	if err != nil {
		return changed, err
	}
	return changed || sumChanged, nil
}

func incomplete(g *GenItem) bool { return g.Ctx == 0 && g.OutTok == 0 && g.ErrMsg == "" }

func (s *Source) readPendingSummary(ctx context.Context, c *conv, st *convState) (bool, error) {
	lastStep := -1.0
	for i := len(st.gens) - 1; i >= 0; i-- {
		if g := &st.gens[i]; g.Ctx > 0 || g.OutTok > 0 {
			lastStep = g.MaxStepIdx
			break
		}
	}
	for i := len(st.steps) - 1; i >= 0; i-- {
		cp := &st.steps[i]
		idx := st.stepBase + int64(i)
		if float64(idx) <= lastStep {
			return false, nil
		}
		if cp.Type != stepTypeCheckpoint || cp.Status != stepStatusDone || cp.SummaryBytes >= 0 {
			continue
		}
		full, err := s.pullSteps(ctx, c.cid, idx, "")
		if err != nil {
			return false, err
		}
		size := 0
		if len(full) > 0 && full[0].SummaryBytes > 0 {
			size = full[0].SummaryBytes
		}
		s.edit(c, func() { cp.SummaryBytes = size })
		return true, nil
	}
	return false, nil
}

func (s *Source) pullGens(ctx context.Context, cid string, offset int) ([]GenItem, *rawTokenBreakdown, error) {
	var resp struct {
		GeneratorMetadata []wireGen `json:"generatorMetadata"`
	}
	req := map[string]any{"cascadeId": cid, "generatorMetadataOffset": offset}
	if err := s.client.call(ctx, "GetCascadeTrajectoryGeneratorMetadata", req, &resp); err != nil {
		return nil, nil, err
	}
	out := make([]GenItem, len(resp.GeneratorMetadata))
	for i := range resp.GeneratorMetadata {
		out[i] = resp.GeneratorMetadata[i].genItem(int64(offset+i))
	}
	var latestBd *rawTokenBreakdown
	for i := len(resp.GeneratorMetadata) - 1; i >= 0; i-- {
		if bd := resp.GeneratorMetadata[i].breakdown(); bd != nil {
			latestBd = bd
			break
		}
	}
	return out, latestBd, nil
}

func (s *Source) pullSteps(ctx context.Context, cid string, offset int64, verbosity string) ([]stepInfo, error) {
	var resp struct {
		Steps []wireStep `json:"steps"`
	}
	req := map[string]any{"cascadeId": cid, "stepOffset": offset}
	if verbosity != "" {
		req["trajectoryVerbosity"] = verbosity
	}
	if err := s.client.call(ctx, "GetCascadeTrajectorySteps", req, &resp); err != nil {
		return nil, err
	}
	out := make([]stepInfo, len(resp.Steps))
	for i := range resp.Steps {
		out[i] = resp.Steps[i].toStepInfo(0)
	}
	return out, nil
}
