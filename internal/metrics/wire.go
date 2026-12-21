package metrics

import (
	"encoding/json"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Protobuf JSON encodes int64 counters as strings.
type jnum float64

func (n *jnum) UnmarshalJSON(b []byte) error {
	for len(b) > 0 && b[0] == '"' {
		b = b[1:]
	}
	for len(b) > 0 && b[len(b)-1] == '"' {
		b = b[:len(b)-1]
	}
	if len(b) == 0 || (len(b) == 4 && b[0] == 'n' && b[1] == 'u' && b[2] == 'l' && b[3] == 'l') {
		*n = 0
		return nil
	}
	// Fast path for non-negative decimal integers (99%+ of protobuf token counters).
	if len(b) <= 18 {
		var u uint64
		allDigits := true
		for i := 0; i < len(b); i++ {
			c := b[i]
			if c < '0' || c > '9' {
				allDigits = false
				break
			}
			u = u*10 + uint64(c-'0')
		}
		if allDigits {
			*n = jnum(u)
			return nil
		}
	}
	f, err := strconv.ParseFloat(string(b), 64)
	if err != nil {
		return nil
	}
	*n = jnum(f)
	return nil
}

func durationSec(s string) float64 {
	s = strings.TrimSpace(s)
	if !strings.HasSuffix(s, "s") {
		return 0
	}
	f, err := strconv.ParseFloat(strings.TrimSuffix(s, "s"), 64)
	if err != nil {
		return 0
	}
	return f
}

func timestampMs(s string) float64 {
	if s == "" {
		return 0
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return 0
	}
	return float64(t.UnixMilli())
}

type wireUsage struct {
	InputTokens          jnum `json:"inputTokens"`
	OutputTokens         jnum `json:"outputTokens"`
	ThinkingOutputTokens jnum `json:"thinkingOutputTokens"`
	ResponseOutputTokens jnum `json:"responseOutputTokens"`
	CacheWriteTokens     jnum `json:"cacheWriteTokens"`
	CacheReadTokens      jnum `json:"cacheReadTokens"`
}

type wireRetryInfo struct {
	Error       string `json:"error"`
	RetryReason string `json:"retryReason"`
}

type wireTokenItem struct {
	Name      string `json:"name"`
	NumTokens jnum   `json:"numTokens"`
}

type wireTokenGroup struct {
	Name      string          `json:"name"`
	Type      string          `json:"type"`
	NumTokens jnum            `json:"numTokens"`
	Children  []wireTokenItem `json:"children"`
}

type rawTokenItem struct {
	Name   string
	Tokens float64
}

type rawTokenGroup struct {
	Name     string
	Type     string
	Tokens   float64
	Children []rawTokenItem
}

type rawTokenBreakdown struct {
	Groups []rawTokenGroup
	Total  float64
}

func toRawTokenGroups(wg []wireTokenGroup) []rawTokenGroup {
	if len(wg) == 0 {
		return nil
	}
	out := make([]rawTokenGroup, 0, len(wg))
	for _, g := range wg {
		rg := rawTokenGroup{
			Name:   strings.TrimSpace(g.Name),
			Type:   strings.TrimSpace(g.Type),
			Tokens: float64(g.NumTokens),
		}
		if len(g.Children) > 0 {
			rg.Children = make([]rawTokenItem, 0, len(g.Children))
			for _, ch := range g.Children {
				if tok := float64(ch.NumTokens); tok > 0 {
					rg.Children = append(rg.Children, rawTokenItem{
						Name:   strings.TrimSpace(ch.Name),
						Tokens: tok,
					})
				}
			}
		}
		out = append(out, rg)
	}
	return out
}

type wireGen struct {
	StepIndices []int64 `json:"stepIndices"`
	ChatModel   struct {
		Usage             wireUsage       `json:"usage"`
		TimeToFirstToken  string          `json:"timeToFirstToken"`
		StreamingDuration string          `json:"streamingDuration"`
		ModelDisplayName  string          `json:"modelDisplayName"`
		ResponseModel     string          `json:"responseModel"`
		CreatedAt         string          `json:"createdAt"`
		RetryInfos        []wireRetryInfo `json:"retryInfos"`
		ChatStartMetadata struct {
			CreatedAt             string `json:"createdAt"`
			ContextWindowMetadata struct {
				MaxContextTokens jnum `json:"maxContextTokens"`
				TokenBreakdown   *struct {
					Groups      []wireTokenGroup `json:"groups"`
					TotalTokens jnum             `json:"totalTokens"`
				} `json:"tokenBreakdown"`
			} `json:"contextWindowMetadata"`
		} `json:"chatStartMetadata"`
	} `json:"chatModel"`
}

const retryReasonAPI = "RETRY_REASON_API_RETRYABLE"

func rawTokenBreakdownEqual(a, b *rawTokenBreakdown) bool {
	if a == b {
		return true
	}
	if a == nil || b == nil || a.Total != b.Total || len(a.Groups) != len(b.Groups) {
		return false
	}
	for i := range a.Groups {
		ga, gb := &a.Groups[i], &b.Groups[i]
		if ga.Name != gb.Name || ga.Type != gb.Type || ga.Tokens != gb.Tokens || len(ga.Children) != len(gb.Children) {
			return false
		}
		for j := range ga.Children {
			if ga.Children[j] != gb.Children[j] {
				return false
			}
		}
	}
	return true
}

func (w *wireGen) breakdown() *rawTokenBreakdown {
	tb := w.ChatModel.ChatStartMetadata.ContextWindowMetadata.TokenBreakdown
	if tb == nil || len(tb.Groups) == 0 {
		return nil
	}
	return &rawTokenBreakdown{
		Groups: toRawTokenGroups(tb.Groups),
		Total:  float64(tb.TotalTokens),
	}
}

func (w *wireGen) genItem(idx int64) GenItem {
	cm := &w.ChatModel
	u := cm.Usage
	ttft := durationSec(cm.TimeToFirstToken)
	stream := durationSec(cm.StreamingDuration)
	maxStep := -1.0
	for _, s := range w.StepIndices {
		maxStep = max(maxStep, float64(s))
	}
	model := strings.TrimSpace(cm.ModelDisplayName)
	if model == "" {
		model = strings.TrimSpace(cm.ResponseModel)
	}
	startMs := timestampMs(cm.ChatStartMetadata.CreatedAt)
	if startMs <= 0 {
		startMs = timestampMs(cm.CreatedAt)
	}
	g := GenItem{
		Idx:        idx,
		InTok:      float64(u.InputTokens),
		OutTok:     float64(u.OutputTokens),
		CacheWrite: float64(u.CacheWriteTokens),
		CacheRead:  float64(u.CacheReadTokens),
		MaxCtx:     float64(cm.ChatStartMetadata.ContextWindowMetadata.MaxContextTokens),
		MaxStepIdx: maxStep,
		ModelName:  model,
		ThinkTok:   float64(u.ThinkingOutputTokens),
		RespTok:    float64(u.ResponseOutputTokens),
		TTFT:       ttft,
		Stream:     stream,
		TotDur:     ttft + stream,
		StartMs:    startMs,
	}
	g.Ctx = g.InTok + g.CacheWrite + g.CacheRead
	if n := len(cm.RetryInfos); n > 0 {
		last := cm.RetryInfos[n-1]
		g.ErrMsg = strings.TrimSpace(last.Error)
		g.APIError = last.RetryReason == retryReasonAPI
	}
	return g
}

type GenItem struct {
	Idx        int64
	InTok      float64
	OutTok     float64
	CacheWrite float64
	CacheRead  float64
	Ctx        float64
	MaxCtx     float64
	MaxStepIdx float64
	ModelName  string
	ThinkTok   float64
	RespTok    float64
	TTFT       float64
	Stream     float64
	TotDur     float64
	StartMs    float64
	ErrMsg     string
	APIError   bool
}

func (g *GenItem) apiFailure() bool { return g.APIError && g.ErrMsg != "" && !IsCancelText(g.ErrMsg) }

func (g *GenItem) same(o *GenItem) bool {
	return g.Idx == o.Idx &&
		g.InTok == o.InTok &&
		g.OutTok == o.OutTok &&
		g.CacheWrite == o.CacheWrite &&
		g.CacheRead == o.CacheRead &&
		g.Ctx == o.Ctx &&
		g.MaxCtx == o.MaxCtx &&
		g.MaxStepIdx == o.MaxStepIdx &&
		g.ModelName == o.ModelName &&
		g.ThinkTok == o.ThinkTok &&
		g.RespTok == o.RespTok &&
		g.TTFT == o.TTFT &&
		g.Stream == o.Stream &&
		g.TotDur == o.TotDur &&
		g.StartMs == o.StartMs &&
		g.ErrMsg == o.ErrMsg &&
		g.APIError == o.APIError
}

const (
	stepTypeUserInput       = "CORTEX_STEP_TYPE_USER_INPUT"
	stepTypePlannerResponse = "CORTEX_STEP_TYPE_PLANNER_RESPONSE"
	stepTypeErrorMessage    = "CORTEX_STEP_TYPE_ERROR_MESSAGE"
	stepTypeCheckpoint      = "CORTEX_STEP_TYPE_CHECKPOINT"

	stepStatusDone       = "CORTEX_STEP_STATUS_DONE"
	stepStatusPending    = "CORTEX_STEP_STATUS_PENDING"
	stepStatusRunning    = "CORTEX_STEP_STATUS_RUNNING"
	stepStatusGenerating = "CORTEX_STEP_STATUS_GENERATING"
	stepStatusWaiting    = "CORTEX_STEP_STATUS_WAITING"
	stepStatusQueued     = "CORTEX_STEP_STATUS_QUEUED"
	stepStatusError      = "CORTEX_STEP_STATUS_ERROR"
)

func isActiveStatus(s string) bool {
	switch s {
	case stepStatusPending, stepStatusRunning, stepStatusGenerating, stepStatusWaiting, stepStatusQueued:
		return true
	}
	return false
}

type wireErrorDetails struct {
	UserErrorMessage  string `json:"userErrorMessage"`
	ModelErrorMessage string `json:"modelErrorMessage"`
	ShortError        string `json:"shortError"`
	FullError         string `json:"fullError"`
}

func (e *wireErrorDetails) text() string {
	if e == nil {
		return ""
	}
	for _, s := range []string{e.ShortError, e.UserErrorMessage, e.ModelErrorMessage, e.FullError} {
		if s = strings.TrimSpace(s); s != "" {
			return s
		}
	}
	return ""
}

type wireToolCall struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	ArgumentsJSON string `json:"argumentsJson"`
}

type wireFileTarget struct {
	AbsolutePathURI string `json:"absolutePathUri"`
	AbsolutePath    string `json:"absolutePath"`
	Path            string `json:"path"`
}

type wireStep struct {
	Type     string            `json:"type"`
	Status   string            `json:"status"`
	Error    *wireErrorDetails `json:"error"`
	Metadata struct {
		CreatedAt                string          `json:"createdAt"`
		RetryInfos               []wireRetryInfo `json:"retryInfos"`
		SourceTrajectoryStepInfo struct {
			MetadataIndex *jnum `json:"metadataIndex"`
		} `json:"sourceTrajectoryStepInfo"`
		ToolCall   *wireToolCall `json:"toolCall"`
		ToolSource string        `json:"toolSource"`
	} `json:"metadata"`
	PlannerResponse *struct {
		ToolCalls []wireToolCall `json:"toolCalls"`
	} `json:"plannerResponse"`
	ViewFile     *wireFileTarget `json:"viewFile"`
	ReadFile     *wireFileTarget `json:"readFile"`
	ErrorMessage *struct {
		Error *wireErrorDetails `json:"error"`
	} `json:"errorMessage"`
	Checkpoint *struct {
		SessionSummary *string `json:"sessionSummary"`
	} `json:"checkpoint"`
}

// SkillHit 表示单个步骤中识别到的一次 Skill 使用记录。
type SkillHit struct {
	CallID      string
	Name        string
	FromPlanner bool
}

type stepInfo struct {
	Type         string
	Status       string
	StartMs      float64
	Bytes        int
	ErrText      string
	RetryErr     string
	CpMetaIdx    float64
	SummaryBytes int
	ToolName     string
	ToolSource   string
	Skills       []SkillHit
}

func (s *stepInfo) settled() bool { return !isActiveStatus(s.Status) }

func (s *stepInfo) sameStruct(o *stepInfo) bool {
	return s.Type == o.Type &&
		s.Status == o.Status &&
		s.StartMs == o.StartMs &&
		s.ErrText == o.ErrText &&
		s.RetryErr == o.RetryErr &&
		s.CpMetaIdx == o.CpMetaIdx &&
		s.SummaryBytes == o.SummaryBytes &&
		s.ToolName == o.ToolName &&
		s.ToolSource == o.ToolSource &&
		slices.Equal(s.Skills, o.Skills)
}

func (s *stepInfo) sameMeta(o *stepInfo) bool {
	return s.Type == o.Type && s.ToolName == o.ToolName && s.ToolSource == o.ToolSource && slices.Equal(s.Skills, o.Skills)
}

func (w *wireStep) toStepInfo(rawLen int) stepInfo {
	s := stepInfo{
		Type:         w.Type,
		Status:       w.Status,
		StartMs:      timestampMs(w.Metadata.CreatedAt),
		Bytes:        rawLen,
		CpMetaIdx:    -1,
		SummaryBytes: -1,
		ToolSource:   strings.TrimSpace(w.Metadata.ToolSource),
	}
	if w.Metadata.ToolCall != nil {
		s.ToolName = strings.TrimSpace(w.Metadata.ToolCall.Name)
	}
	if mi := w.Metadata.SourceTrajectoryStepInfo.MetadataIndex; mi != nil {
		s.CpMetaIdx = float64(*mi)
	}
	for i := len(w.Metadata.RetryInfos) - 1; i >= 0; i-- {
		if e := strings.TrimSpace(w.Metadata.RetryInfos[i].Error); e != "" {
			s.RetryErr = e
			break
		}
	}
	switch {
	case w.Type == stepTypeErrorMessage && w.ErrorMessage != nil:
		s.ErrText = w.ErrorMessage.Error.text()
	case w.Status == stepStatusError:
		s.ErrText = w.Error.text()
	}
	if w.Checkpoint != nil && w.Checkpoint.SessionSummary != nil {
		s.SummaryBytes = len(*w.Checkpoint.SessionSummary)
	}
	s.Skills = w.extractSkillHits()
	return s
}

func (w *wireStep) extractSkillHits() []SkillHit {
	var hits []SkillHit
	addHit := func(callID, name string, fromPlanner bool) {
		name = strings.TrimSpace(name)
		if name == "" {
			return
		}
		callID = strings.TrimSpace(callID)
		for i := range hits {
			if hits[i].Name == name {
				// 同一 step 内合并同一 skill：优先保留带 CallID 且非 planner 的记录
				if hits[i].CallID == "" && callID != "" {
					hits[i].CallID = callID
				}
				if hits[i].FromPlanner && !fromPlanner {
					hits[i].FromPlanner = false
				}
				return
			}
		}
		hits = append(hits, SkillHit{CallID: callID, Name: name, FromPlanner: fromPlanner})
	}

	if w.Metadata.ToolCall != nil {
		for _, name := range extractSkillsFromToolCall(w.Metadata.ToolCall) {
			addHit(w.Metadata.ToolCall.ID, name, false)
		}
	}
	metaCallID := ""
	if w.Metadata.ToolCall != nil {
		metaCallID = w.Metadata.ToolCall.ID
	}
	if w.ViewFile != nil {
		if name := extractSkillFromFileTarget(w.ViewFile); name != "" {
			addHit(metaCallID, name, false)
		}
	}
	if w.ReadFile != nil {
		if name := extractSkillFromFileTarget(w.ReadFile); name != "" {
			addHit(metaCallID, name, false)
		}
	}
	if w.PlannerResponse != nil && len(w.PlannerResponse.ToolCalls) > 0 {
		for i := range w.PlannerResponse.ToolCalls {
			tc := &w.PlannerResponse.ToolCalls[i]
			for _, name := range extractSkillsFromToolCall(tc) {
				addHit(tc.ID, name, true)
			}
		}
	}
	return hits
}

func extractSkillFromFileTarget(ft *wireFileTarget) string {
	if ft == nil {
		return ""
	}
	for _, raw := range []string{ft.AbsolutePath, ft.Path, ft.AbsolutePathURI} {
		if name := extractSkillNameFromPath(raw); name != "" {
			return name
		}
	}
	return ""
}

func isSearchLikeTool(toolName string) bool {
	low := strings.ToLower(strings.TrimSpace(toolName))
	if low == "" {
		return false
	}
	return strings.Contains(low, "search") ||
		strings.Contains(low, "grep") ||
		strings.Contains(low, "find") ||
		strings.Contains(low, "glob") ||
		strings.Contains(low, "list_dir")
}

func isExplicitSkillTool(toolName string) bool {
	low := strings.ToLower(strings.TrimSpace(toolName))
	switch low {
	case "skill", "read_skill", "load_skill", "use_skill", "invoke_skill":
		return true
	}
	return false
}

// containsSkillMDFold 零分配大小写不敏感扫描是否包含 "skill.md"，避免对普通工具调用做 JSON 解析。
func containsSkillMDFold(s string) bool {
	const needle = "skill.md"
	if len(s) < len(needle) {
		return false
	}
	for i := 0; i+len(needle) <= len(s); i++ {
		c0 := s[i]
		if c0 != 's' && c0 != 'S' {
			continue
		}
		if strings.EqualFold(s[i:i+len(needle)], needle) {
			return true
		}
	}
	return false
}

func extractSkillsFromToolCall(tc *wireToolCall) []string {
	if tc == nil || tc.ArgumentsJSON == "" || isSearchLikeTool(tc.Name) {
		return nil
	}
	explicit := isExplicitSkillTool(tc.Name)
	if !explicit && !containsSkillMDFold(tc.ArgumentsJSON) {
		return nil
	}
	var parsed any
	if err := json.Unmarshal([]byte(tc.ArgumentsJSON), &parsed); err != nil {
		return nil
	}
	var out []string
	seen := map[string]struct{}{}
	add := func(name string) {
		name = strings.TrimSpace(name)
		if name == "" {
			return
		}
		if _, ok := seen[name]; ok {
			return
		}
		seen[name] = struct{}{}
		out = append(out, name)
	}

	if explicit {
		if m, ok := parsed.(map[string]any); ok {
			for _, k := range []string{"skill", "skillName", "skill_name", "name", "Name"} {
				if v, ok := m[k].(string); ok {
					if clean := sanitizeSkillName(v); clean != "" {
						add(clean)
					}
				}
			}
		}
	}
	collectSkillPathsFromJSON(parsed, 0, add)
	return out
}

func collectSkillPathsFromJSON(v any, depth int, add func(string)) {
	if depth > 4 || v == nil {
		return
	}
	switch x := v.(type) {
	case string:
		if name := extractSkillNameFromPath(x); name != "" {
			add(name)
		}
	case map[string]any:
		for _, val := range x {
			collectSkillPathsFromJSON(val, depth+1, add)
		}
	case []any:
		for _, item := range x {
			collectSkillPathsFromJSON(item, depth+1, add)
		}
	}
}

func sanitizeSkillName(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" || len(s) > 80 {
		return ""
	}
	if s == "." || s == ".." || strings.EqualFold(s, "skills") {
		return ""
	}
	if strings.ContainsAny(s, "*?[]<>|\"'/\n\r\t\\") {
		return ""
	}
	return s
}

// extractSkillNameFromPath 从类似 ".../skills/<skill-name>/SKILL.md" 的文件路径中提取 Skill 名称。
func extractSkillNameFromPath(raw string) string {
	s := strings.TrimSpace(strings.Trim(raw, `"'`))
	if s == "" || !containsSkillMDFold(s) {
		return ""
	}
	if strings.HasPrefix(strings.ToLower(s), "file://") {
		s = s[7:]
		// Windows file:///C:/... -> C:/...
		if len(s) >= 3 && s[0] == '/' && s[2] == ':' {
			s = s[1:]
		}
	}
	if strings.ContainsRune(s, '%') {
		if unescaped, err := url.PathUnescape(s); err == nil {
			s = unescaped
		}
	}
	if idx := strings.IndexAny(s, "?#"); idx >= 0 {
		s = s[:idx]
	}
	s = strings.ReplaceAll(s, "\\", "/")
	s = strings.TrimRight(s, "/")
	slash := strings.LastIndexByte(s, '/')
	if slash <= 0 {
		return ""
	}
	base := s[slash+1:]
	if !strings.EqualFold(base, "SKILL.md") {
		return ""
	}
	parent := s[:slash]
	prevSlash := strings.LastIndexByte(parent, '/')
	dir := parent
	if prevSlash >= 0 {
		dir = parent[prevSlash+1:]
	}
	return sanitizeSkillName(dir)
}

type agentStateUpdate struct {
	Update struct {
		Status               string `json:"status"`
		MainTrajectoryUpdate *struct {
			StepsUpdate *struct {
				TotalLength *jnum `json:"totalLength"`
			} `json:"stepsUpdate"`
			GeneratorMetadatasUpdate *struct {
				TotalLength *jnum `json:"totalLength"`
			} `json:"generatorMetadatasUpdate"`
		} `json:"mainTrajectoryUpdate"`
		ExecutionStatus *struct {
			ModelRetry *struct {
				Attempt jnum   `json:"attempt"`
				RetryAt string `json:"retryAt"`
			} `json:"modelRetry"`
		} `json:"executionStatus"`
		CompactionInfo *struct {
			CompactedAtStepIndices []int64 `json:"compactedAtStepIndices"`
		} `json:"compactionInfo"`
		TurnsUpdate *struct {
			Turns []struct {
				Index          int64  `json:"index"`
				StartStepIndex int64  `json:"startStepIndex"`
				StartTime      string `json:"startTime"`
			} `json:"turns"`
			TotalLength *jnum `json:"totalLength"`
		} `json:"turnsUpdate"`
		ContextWindowUsage *struct {
			GeneratorMetadataIndex *jnum            `json:"generatorMetadataIndex"`
			EstimatedTokensUsed    jnum             `json:"estimatedTokensUsed"`
			TokenGroups            []wireTokenGroup `json:"tokenGroups"`
		} `json:"contextWindowUsage"`
	} `json:"update"`
}
