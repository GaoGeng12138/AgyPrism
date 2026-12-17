package skills

// IssueCode 标识 Skill 解析失败的具体错误类型。
type IssueCode string

const (
	CodeMissingSkillMD     IssueCode = "MISSING_SKILL_MD"
	CodeWrongFilenameCase  IssueCode = "WRONG_FILENAME_CASE"
	CodeEmptyFile          IssueCode = "EMPTY_FILE"
	CodeInvalidUTF8        IssueCode = "INVALID_UTF8"
	CodeUTF8BOM            IssueCode = "UTF8_BOM"
	CodeMissingFrontmatter IssueCode = "MISSING_FRONTMATTER"
	CodeUnclosedFrontmatter IssueCode = "UNCLOSED_FRONTMATTER"
	CodeInvalidYAML        IssueCode = "INVALID_YAML"
	CodeMissingName        IssueCode = "MISSING_NAME"
	CodeMissingDescription IssueCode = "MISSING_DESCRIPTION"
	CodeInvalidSkillsJSON  IssueCode = "INVALID_SKILLS_JSON"
	CodeBrokenSkillsRef    IssueCode = "BROKEN_SKILLS_JSON_REF"
)

// SkillIssue 表示单个 Skill 的解析异常记录。
type SkillIssue struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Scope    string    `json:"scope"`            // global | plugin | workspace
	Source   string    `json:"source,omitempty"` // 插件名或工作区目录名
	Path     string    `json:"path"`             // 指向 SKILL.md、skills.json 或 skill 目录的绝对路径
	Dir      string    `json:"dir,omitempty"`
	Code     IssueCode `json:"code"`
	Line     int       `json:"line,omitempty"`
	Message  string    `json:"message"`
	Fixable  bool      `json:"fixable"`
	ReadOnly bool      `json:"readOnly,omitempty"`
}

// Snapshot 是某一时刻所有已扫描 Skill 的健康度快照。
type Snapshot struct {
	Sig          string       `json:"sig"`
	FailedCount  int          `json:"failedCount"`
	TotalScanned int          `json:"totalScanned"`
	Items        []SkillIssue `json:"items,omitempty"`
	UpdatedAt    int64        `json:"updatedAt"`
}

// ActionRequest 表示前端通过 CDP Binding 发起的 Skill 操作请求。
type ActionRequest struct {
	ReqID     string `json:"reqId,omitempty"`
	Action    string `json:"action"` // reveal | open | fix | undo | rescan
	Path      string `json:"path,omitempty"`
	UndoToken string `json:"undoToken,omitempty"`
}

// ActionResult 表示后端执行 Skill 操作后的回执。
type ActionResult struct {
	ReqID     string    `json:"reqId,omitempty"`
	OK        bool      `json:"ok"`
	Action    string    `json:"action"`
	Path      string    `json:"path,omitempty"`
	Message   string    `json:"message,omitempty"`
	UndoToken string    `json:"undoToken,omitempty"`
	Snapshot  *Snapshot `json:"snapshot,omitempty"`
}
