  if (window.__ag_i18n_observer) {
    try {
      window.__ag_i18n_observer.disconnect();
    } catch (e) {}
    window.__ag_i18n_observer = null;
  }

  const DICT = Object.assign(Object.create(null), boot.i18nDict || {});
  window.__ag_i18n_dict = DICT;

  const DICT_LC = Object.create(null);
  for (const k in DICT) {
    if (k.indexOf(' ') === -1) continue;
    const lk = k.toLowerCase();
    if (lk in DICT_LC && DICT_LC[lk] !== DICT[k]) DICT_LC[lk] = null;
    else DICT_LC[lk] = DICT[k];
  }
  const lookupDict = (s) => {
    const v = DICT[s];
    if (typeof v === 'string') return v;
    if (s.indexOf(' ') === -1) return undefined;
    const lv = DICT_LC[s.toLowerCase()];
    return typeof lv === 'string' ? lv : undefined;
  };

  let scanBodyFn = null;
  let i18nSyncedWithBody = false;
  const I18N_OBS_OPTS = {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['title', 'aria-label', 'placeholder']
  };

  if (MODULES.i18n) {
    function splitTopLevelSelectors(selStr) {
      const parts = [];
      let cur = '';
      let bracketDepth = 0;
      let parenDepth = 0;
      let quote = '';
      const s = String(selStr || '');
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (quote) {
          cur += ch;
          if (ch === quote && s[i - 1] !== '\\') quote = '';
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
          cur += ch;
        } else if (ch === '[') {
          bracketDepth++;
          cur += ch;
        } else if (ch === ']') {
          if (bracketDepth > 0) bracketDepth--;
          cur += ch;
        } else if (ch === '(') {
          parenDepth++;
          cur += ch;
        } else if (ch === ')') {
          if (parenDepth > 0) parenDepth--;
          cur += ch;
        } else if (ch === ',' && bracketDepth === 0 && parenDepth === 0) {
          if (cur.trim()) parts.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      if (cur.trim()) parts.push(cur.trim());
      return parts;
    }

    const CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR =
      'code, pre, kbd, samp, style, script, noscript, [data-ag-no-i18n], [data-markdown-root], .prose, .markdown, [data-testid="user-message-content"], .agy-user-bubble, .monaco-editor, .monaco-diff-editor, .xterm, [data-lexical-editor="true"], [contenteditable="true"], [data-testid="code-block"], .view-lines, .shiki, [data-testid="breadcrumb-segment"], [data-path], [data-file-path], [class*="file-path"], [class*="file-title"], [data-ag-scene-bg], [data-ag-probe="1"], #ag-live-metrics-pill, .ag-live-metrics-pill, #ag-live-metrics-tooltip';
    const TEXT_IMMUTABLE_EXCLUDE_SELECTOR = 'textarea, input, ' + CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR;
    const IDENTIFIER_CONTAINER_SELECTOR =
      '[data-testid="branch-pill-trigger"], [data-testid="project-branch-picker"], [data-testid="project-selector-trigger"], [data-testid="project-header"], [data-project-label], [data-testid="sidecar-project-link"]';
    const IDENTIFIER_PLACEHOLDER_ALLOWLIST = new Set([
      'no project',
      'no workspace',
      'select project',
      'select workspace',
      'select a project',
      'select a workspace',
      'select branch',
      'select a branch',
      'no branch',
      'no git repository',
      'no repository',
      'choose project',
      'choose workspace',
      'choose branch',
      'detached head'
    ]);

    const selectorValidatorRoot = (() => {
      try {
        if (typeof document.createDocumentFragment === 'function') {
          const frag = document.createDocumentFragment();
          if (frag && typeof frag.querySelector === 'function') return frag;
        }
      } catch (e) {}
      try {
        if (typeof document.createElement === 'function') {
          const el = document.createElement('div');
          if (el && typeof el.matches === 'function') return el;
        }
      } catch (e) {}
      if (document.body && typeof document.body.matches === 'function') return document.body;
      return null;
    })();

    function isValidCssSelector(sel) {
      if (!sel || typeof sel !== 'string') return false;
      if (!selectorValidatorRoot) return true;
      try {
        if (typeof selectorValidatorRoot.querySelector === 'function') {
          selectorValidatorRoot.querySelector(sel);
        } else if (typeof selectorValidatorRoot.matches === 'function') {
          selectorValidatorRoot.matches(sel);
        }
        return true;
      } catch (e) {
        return false;
      }
    }

    const mergedExcludeParts = splitTopLevelSelectors(DEFAULT_EXCLUDE_I18N);
    const immutableExcludeParts = splitTopLevelSelectors(CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR);
    for (let i = 0; i < immutableExcludeParts.length; i++) {
      if (!mergedExcludeParts.includes(immutableExcludeParts[i])) {
        mergedExcludeParts.push(immutableExcludeParts[i]);
      }
    }
    const userExcludeParts = splitTopLevelSelectors(SELECTORS.excludeI18n);
    for (let i = 0; i < userExcludeParts.length; i++) {
      const tok = userExcludeParts[i];
      if (!mergedExcludeParts.includes(tok) && isValidCssSelector(tok)) {
        mergedExcludeParts.push(tok);
      }
    }
    const EXCLUDE_SELECTOR = mergedExcludeParts.join(', ');
    const FORM_ATTR_EXCLUDE_SELECTOR = mergedExcludeParts
      .filter((tok) => {
        const low = tok.toLowerCase();
        return low !== 'input' && low !== 'textarea';
      })
      .join(', ');

    const immutableTextExclCache = new WeakMap();
    const immutableContainerExclCache = new WeakMap();
    const identifierContainerCache = new WeakMap();
    const untranslatedTextCache = new WeakMap();
    const untranslatedRunCache = new WeakMap();
    const groupedParentsMap = new WeakMap();

    const RE_HAS_CJK = /[\u4e00-\u9fa5]/;
    const RE_PURE_ALPHA = /^\s*[a-zA-Z]+\s*$/;
    const RE_CJK_LEADING_PUNCT = /^[，。！？；：、）】》」』”]/;
    const RE_CJK_TRAILING_PUNCT = /[：，。！？；、（【《「『“]$/;
    const INLINE_SPACE_SIBLING_TAGS = new Set([
      'A',
      'ABBR',
      'B',
      'BDI',
      'BDO',
      'BUTTON',
      'CITE',
      'CODE',
      'DATA',
      'DFN',
      'EM',
      'I',
      'KBD',
      'LABEL',
      'MARK',
      'Q',
      'S',
      'SAMP',
      'SMALL',
      'SPAN',
      'STRONG',
      'SUB',
      'SUP',
      'TIME',
      'U',
      'VAR'
    ]);
    const RE_HAS_ALPHA = /[a-zA-Z]/;
    const RE_REL_TIME = /^(\d+)\s*(s|sec|secs|m|min|mins|h|hr|hrs|d|w|mo|y|yr|yrs)\s+ago$/i;
    const REL_UNIT_MAP = {
      s: '秒',
      sec: '秒',
      secs: '秒',
      m: '分钟',
      min: '分钟',
      mins: '分钟',
      h: '小时',
      hr: '小时',
      hrs: '小时',
      d: '天',
      w: '周',
      mo: '个月',
      y: '年',
      yr: '年',
      yrs: '年'
    };
    const UNIT_MAP_SHORT = { s: '秒', m: '分钟', h: '小时', d: '天', w: '周', mo: '个月', y: '年', yr: '年' };
    const NAMED_PERIOD_MAP = { weekly: '每周', daily: '每日', monthly: '每月' };
    const MONTH_SHORT_MAP = {
      jan: 1,
      feb: 2,
      mar: 3,
      apr: 4,
      may: 5,
      jun: 6,
      jul: 7,
      aug: 8,
      sep: 9,
      oct: 10,
      nov: 11,
      dec: 12
    };
    // Antigravity onBlur checks relatedTarget.getAttribute("aria-label") === "Cancel".
    const SKIP_ARIA_LABEL_VALUES = new Set(['Cancel']);

    const RE_PCT_LEFT = /^(<?\d+(?:\.\d+)?)%\s*left$/i;
    const RE_PCT_USED = /^(<?\d+(?:\.\d+)?)%\s*used$/i;
    const RE_PCT_OF_CTX_USED = /^(<?\d+(?:\.\d+)?)%\s+of\s+context(?:\s+window)?\s+used$/i;
    const RE_TOKENS_OF_TOKENS = /^(<?\d[\d,.]*\s*[KMB]?)\s+of\s+(\d[\d,.]*\s*[KMB]?)\s+tokens?(\s+used)?$/i;
    const RE_CONTEXT_PCT =
      /^Context(?:\s+window)?(?:\s+usage)?(?:\s*[:—–-]\s*|,\s*|\s+\(?)(<?\d+(?:\.\d+)?)%(?:\s+used)?\)?(?:\s*\(([^)]+)\))?$/i;
    const RE_CONTEXT_TOK =
      /^Context(?:\s+window)?(?:\s+usage)?(?:\s*[:—–-]\s*|,\s*)(<?\d[\d,.]*\s*[KMB]?)\s*(?:of|\/)\s*(\d[\d,.]*\s*[KMB]?)\s+tokens?(?:\s+used)?$/i;
    const RE_WINDOW_LIMIT_COMBINED = /^(\d+)\s*([smhd])\s+limit,\s*resets in\s+(.+)$/i;
    const RE_WINDOW_LIMIT = /^(\d+)\s*([smhd])\s+limit$/i;
    const RE_NAMED_LIMIT_RESETS = /^(Weekly|Daily|Monthly)\s+limit,\s*resets in\s+(.+)$/i;
    const RE_MODEL_NAMED_LIMIT = /^(.+?)\s+(Weekly|Daily|Monthly)\s+limit$/i;
    const RE_RESETS_IN = /^Resets in\s+(.+)$/i;
    const RE_SEARCH_GOOGLE = /^Search Google for "(.+)"$/;
    const RE_UPDATED_AT =
      /^Updated\s+(?:((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}|\d{1,2}月\d{1,2}日),\s*)?((?:上午|下午)?\s*\d{1,2}:\d{2}(?:\s*[AP]M)?)$/;

    const RE_FILES_CHANGED = /^(\d+)\s+files?\s+changed$/i;
    const RE_TOOLS = /^(\d+)\s+tools?$/i;
    const RE_DEMOTED = /^(\d+)\s+demoted$/i;
    const RE_EXCLUDED = /^(\d+)\s+excluded$/i;
    const RE_TOOLS_EXCLUDED = /^(\d+)\s+tools?\s+excluded$/i;
    const RE_ACTIVE_CONVS = /^(\d+)\s+active\s+conversations$/i;
    const RE_UPDATES_COUNT = /^(\d+)\s+updates?$/i;
    const RE_PROJECTS_COUNT = /^(\d+)\s+projects?$/i;
    const RE_CALLS_MB = /^(\d+)\s+calls?\s*·\s*([\d.]+\s*MB)$/i;
    const RE_WAITING_ON_YOU = /^(\d+)\s+waiting\s+on\s+you$/i;
    const RE_HIDDEN_HOSTS = /^(\d+)\s+hidden\s+hosts?$/i;
    const RE_COMMENTS_COUNT = /^(\d+)\s+comments?$/i;
    const RE_DRAFTS_COUNT = /^(\d+)\s+drafts?$/i;
    const RE_LINES_ABOVE_HIDDEN = /^(\d+)\s+lines?\s+above\s+hidden$/i;
    const RE_SEE_ALL = /^See all\s*\((\d+)\)$/i;
    const RE_SEND_ALL = /^Send all\s*\((\d+)\)$/i;
    const RE_SHOW_BREAKDOWNS = /^Show\s+(\d+)\s+breakdowns?$/i;
    const RE_SHOW_MORE_SUBAGENTS = /^Show\s+(\d+)\s+more\s+subagents?$/i;
    const RE_SHOW_EARLIER_STEPS = /^Show\s+(\d+)\s+earlier\s+steps?$/i;
    const RE_SHOW_SUBMITTED = /^Show submitted\s*\((\d+)\)$/i;
    const RE_SHOW_MORE_PAREN = /^Show more\s*\((\d+)\)$/i;
    const RE_START_BEST_OF = /^Start Best-of-(\d+)$/i;
    const RE_STOP_N_SELECTED = /^Stop\s+(\d+)\s+selected$/i;
    const RE_GENERATION_STEPS = /^Generation Steps\s*\((\d+)\)$/i;
    const RE_EXPORTING_PCT = /^Exporting\s+(\d+)%$/i;
    const RE_PREVIEW_UNAVAILABLE_REASON = /^Preview unavailable\s*[—–-]\s*(.+)$/;
    const RE_QUESTION_OF = /^Question\s+(\d+)\s+of\s+(\d+)$/i;
    const RE_LOW_CONTRAST = /^Low contrast ratio\s*\(([\d.]+:1)\)\.\s*Text may be hard to read\.$/i;
    const RE_RUNS_ON = /^Runs on\s+(.+)$/;
    const RE_SIGNING_IN_ON = /^You're signing in on\s+(.+?)\.\s*Your sign-in stays on that machine\.$/;
    const RE_ZIPPING_FOLDER = /^Zipping\s+(.+?)(?:…|\.\.\.)$/i;
    const RE_PERM_DELETE = /^Permanently delete\s+(.*)\s+including\s+(\d+)\s+active\s+conversations\.?$/i;
    const RE_WORKED_FOR_UPDATES = /^Worked for\s+([<0-9smhd\s]+?)\s*·\s*(\d+)\s+updates?$/i;
    const RE_WORKED_FOR = /^Worked for\s+([<0-9smhd]+(?:\s+\d+[smhd])*)$/i;
    const RE_THOUGHT_FOR = /^Thought for\s+([<0-9smhd]+(?:\s+\d+[smhd])*)$/i;
    const RE_RUNNING_FOR = /^Running\s+for\s+([<0-9smhd]+(?:\s+\d+[smhd])*)$/i;
    const RE_EPHEMERAL_SUMMARY =
      /^(Explored(?:\s+(?:\d+\s+)?(?:files?|artifacts?)(?:\s+and\s+(?:\d+\s+)?(?:files?|artifacts?))?)?|Ran\s+(?:\d+\s+)?commands?|Edited(?:\s+(?:\d+\s+)?(?:files?|artifacts?)(?:\s+and\s+(?:\d+\s+)?(?:files?|artifacts?))?)?)(?:,\s*(explored(?:\s+(?:\d+\s+)?(?:files?|artifacts?)(?:\s+and\s+(?:\d+\s+)?(?:files?|artifacts?))?)?|ran\s+(?:\d+\s+)?commands?|edited(?:\s+(?:\d+\s+)?(?:files?|artifacts?)(?:\s+and\s+(?:\d+\s+)?(?:files?|artifacts?))?)?))*$/i;
    const EPHEMERAL_CLAUSE_MAP = {
      explored: '已探索',
      'explored file': '已探索文件',
      'explored files': '已探索文件',
      'explored artifact': '已探索交付工件',
      'explored artifacts': '已探索交付工件',
      'explored file and artifact': '已探索文件与交付工件',
      'explored files and artifact': '已探索文件与交付工件',
      'explored file and artifacts': '已探索文件与交付工件',
      'explored files and artifacts': '已探索文件与交付工件',
      'ran command': '已运行命令',
      'ran commands': '已运行命令',
      edited: '已编辑',
      'edited file': '已编辑文件',
      'edited files': '已编辑文件',
      'edited artifact': '已编辑交付工件',
      'edited artifacts': '已编辑交付工件',
      'edited file and artifact': '已编辑文件与交付工件',
      'edited files and artifact': '已编辑文件与交付工件',
      'edited file and artifacts': '已编辑文件与交付工件',
      'edited files and artifacts': '已编辑文件与交付工件'
    };
    const RE_EPHEMERAL_COUNT_CLAUSE = /^(explored|edited|ran)\s+(\d+)\s+(files?|artifacts?|commands?)$/i;
    function translateEphemeralClause(clause) {
      const low = clause.trim().toLowerCase();
      if (EPHEMERAL_CLAUSE_MAP[low]) return EPHEMERAL_CLAUSE_MAP[low];
      const mCount = low.match(RE_EPHEMERAL_COUNT_CLAUSE);
      if (mCount) {
        const vMap = { explored: '已探索', edited: '已编辑', ran: '已运行' };
        const nMap = {
          file: '个文件',
          files: '个文件',
          artifact: '个交付工件',
          artifacts: '个交付工件',
          command: '条命令',
          commands: '条命令'
        };
        return vMap[mCount[1]] + ' ' + mCount[2] + ' ' + nMap[mCount[3]];
      }
      return clause.trim();
    }
    const RE_EPHEMERAL_ACTIVE = /^(Editing|Reading|Listing|Searching)\s+(.+)$/;
    const EPHEMERAL_VERB_MAP = {
      Editing: '正在编辑',
      Reading: '正在读取',
      Listing: '正在列出',
      Searching: '正在搜索'
    };
    const EPHEMERAL_NOUN_MAP = {
      file: '文件',
      files: '文件',
      artifact: '交付工件',
      artifacts: '交付工件',
      'file and artifact': '文件与交付工件',
      'files and artifact': '文件与交付工件',
      'file and artifacts': '文件与交付工件',
      'files and artifacts': '文件与交付工件'
    };
    const RE_RUNNING_CMD = /^Running\s+(?!commands?\b|processes\b|for\b|\(Dev\b)(.+)$/;
    const RE_DELETED_RECORDINGS = /^Deleted\s+(\d+)\s+recordings?\s*\(([\d.]+\s*MB)\)$/i;
    const RE_DELETE_RECORDINGS_CONFIRM =
      /^This deletes\s+(\d+)\s+call recordings?\s*\(([\d.]+\s*MB)\)\s+from your machine\.\s*You can't undo this\.$/i;
    const RE_USED_LIMIT = /^You have used (some|all|most) of your (weekly|5-hour|five-hour|daily) limit,?\s*it will fully refresh in (.*)\.?$/i;
    const RE_NOT_USED_LIMIT = /^You have not used any of your (weekly|5-hour|five-hour|daily) limit\.?$/i;
    const RE_ARIA_BRANCH = /^Branch, current:\s*(.*)$/i;
    const RE_ARIA_SHORTCUT = /^(Remove shortcut|Shortcut)\s+(.+?)\s+for\s+(.+)$/;
    const RE_ARIA_ADD_SHORTCUT = /^Add shortcut for\s+(.+)$/;
    const RE_ARIA_CRUMB = /^(Project|Conversation):\s+(.+)$/;
    const RE_ARIA_CLOSE_NAMED = /^Close\s+(\S+)$/;
    const RE_ARIA_LINES_DIFF = /^(\d+)\s+lines?\s+added,\s*(\d+)\s+lines?\s+removed$/i;
    const RE_TITLE_RULES_TOKENS = /^Rules:\s*([\d,]+)\s+tokens$/;
    const RE_SEND_FEEDBACK_AS = /^Send feedback as\s+(.+)$/;
    const RE_GREETING_NAMED = /^([^,]+),\s+([^,.?]+?)([.,])\s+(.+\?)$/;
    const RE_SHOW_N_MORE = /^Show\s+(\d+)\s+more(?:\.\.\.|…)?$/i;
    const RE_ARIA_PROJECT = /^Select project(?:, current)?:\s*(.*)$/i;
    const RE_ARIA_LOCATION = /^(?:Where the agent runs, current|Select location(?:, current)?):\s*(.*)$/i;
    const RE_ARIA_VERSION = /^Version\s+([\d.]+(?:\s*·\s*\S+)?)$/i;
    const RE_ARIA_MODEL = /^(?:Select model|Model(?:\s+selector)?)(?:,\s*current)?:\s*(.*)$/i;
    const RE_ARIA_PERM_SEL =
      /^(?:(?:Permission mode|Agent permissions preset)\s+selector(?:,\s*current)?|(?:Permission mode|Agent permissions preset),\s*current):\s*(.*)$/i;
    const RE_ARIA_PERM_FIXED = /^(?:Permission mode|Agent permissions preset):\s*([^,(]+?)(?:\s*(?:,\s*(.+?)|\(([^)]+)\)))?$/i;
    const RE_ARIA_TURN = /^(?:Conversation turn\s+(\d+)\s+by\s+(User|Agent|Assistant)|Turn\s+(\d+)\s+of\s+(\d+))$/i;
    const RE_ARIA_LOAD_OLDER = /^(?:Load\s+(\d+)\s+older\s+turns?.*|Load older messages,\s*showing\s+(\d+)\s+of\s+(\d+))$/i;
    const RE_YOUR_PLAN = /^Your Plan:\s*([^\r\n]{1,80})$/i;
    const RE_AVAILABLE_AI_CREDITS = /^Available AI Credits:\s*([^\r\n]{1,40})$/i;
    const RE_EXITED_CODE_ONLY = /^Exited with code\s+(-?\d+)(\.)?$/i;
    const RE_SUMMARY_EXITED_CODE = /^([^\r\n]{1,220}?)\s*·\s*Exited with code\s+(-?\d+)$/;
    const RE_STARTED_SIDE_QUOTE = /^Started\s+(from|during)\s+[“"](.+)[”"]$/;
    const RE_ARIA_PLAYBACK_SPEED = /^Playback speed\s+([\d.]+x)$/i;
    const RE_ARIA_ZOOM_RESET = /^Zoom\s+(\d+)%,\s*reset to fit$/i;
    const RE_ARIA_PLAN_STEPS = /^Plan,\s*(\d+)\s+of\s+(\d+)\s+steps?\s+done$/i;
    const RE_ARIA_GO_TO_TURN = /^Go to turn\s+(\d+)\s+of\s+(\d+)$/i;
    const RE_ARIA_OPEN_SUBAGENT = /^Open Subagent:\s*(.+)$/i;
    const RE_ARIA_VIEW_DIFF_FOR = /^View Diff for\s+(.+)$/i;
    const RE_ARIA_DELETE_COOKIES_FOR = /^Delete cookies for\s+(.+)$/i;
    const RE_ARIA_REVOKE = /^Revoke(?: (all))?:\s*(.+)$/i;
    const RE_ARIA_MORE_ACTIONS_FOR = /^More (actions|options) for\s+(.+)$/i;
    const RE_ARIA_RESET_DEFAULT = /^Reset\s+(.+?)\s+to default$/i;
    const RE_ARIA_RECORDING_SHORTCUT =
      /^Recording shortcut for\s+(.+?)\.\s*Press keys to bind,\s*Enter to save,\s*Escape to cancel\.$/;
    const RE_ARIA_OPEN_URL_SYS = /^Open URL in system browser:\s*(.+)$/i;
    const RE_ARIA_GO_TO_PAGE = /^Go to (page|slide)\s+(\d+)$/i;
    const RE_ARIA_DELETE_SIDE_Q = /^Delete side question:\s*(.+)$/i;
    const RE_ARIA_SWITCH_ENV = /^Switch environment\s*\((.+)\)$/i;
    const RE_ARIA_DETAILS_FOR = /^Details for\s+(.+)$/i;
    const RE_ARIA_SHOW_IN_FOLDER = /^Show\s+(.+?)\s+in folder$/i;
    const RE_ARIA_DOWNLOAD_PROGRESS = /^(.+?)\s+download progress$/i;
    const RE_ARIA_REMOVE_FROM_LIST = /^Remove\s+(.+?)\s+from list$/i;
    const RE_ARIA_GO_TO_BOARD_SEQ = /^Go to #(\d+) on the Board$/i;

    // Antigravity 2.35–2.37 dynamic rules & lookup tables
    const NOUN_PROJ_WS_MAP = { project: '项目', workspace: '工作区' };
    const WEEKDAY_MAP = {
      sunday: '周日',
      monday: '周一',
      tuesday: '周二',
      wednesday: '周三',
      thursday: '周四',
      friday: '周五',
      saturday: '周六',
      sun: '周日',
      mon: '周一',
      tue: '周二',
      wed: '周三',
      thu: '周四',
      fri: '周五',
      sat: '周六',
      weekdays: '工作日',
      weekends: '周末'
    };
    const MONTH_LONG_MAP = {
      january: 1,
      february: 2,
      march: 3,
      april: 4,
      may: 5,
      june: 6,
      july: 7,
      august: 8,
      september: 9,
      october: 10,
      november: 11,
      december: 12
    };
    const NO_ITEMS_KIND_MAP = {
      automations: '自动化任务',
      triggers: '触发器',
      workflows: '工作流',
      rules: '规则',
      skills: '技能',
      plugins: '插件',
      apps: '应用',
      'mcp servers': 'MCP 服务器',
      runs: '运行记录'
    };
    const SWARM_SHORT_MAP = {
      Threads: '线程',
      Now: '当前',
      Progress: '进度',
      Stuck: '阻塞',
      Moving: '推进中',
      Resting: '空闲',
      Retired: '已退出',
      Goal: '目标'
    };
    const ATTR_ACTION_VERB_MAP = {
      Connect: '连接',
      Disconnect: '断开连接',
      Reconnect: '重新连接',
      Install: '安装',
      Toggle: '切换',
      Configure: '配置',
      Replace: '替换',
      Restart: '重启'
    };
    const TOKEN_CAT_MAP = {
      rules: '项目规则',
      skills: '技能',
      mcp: 'MCP',
      'mcp servers': 'MCP 服务器',
      hooks: '钩子',
      customizations: '自定义配置',
      workflows: '工作流',
      plugins: '插件'
    };

    const RE_ATTACHED_COUNT = /^(\d+)\s+Attached$/i;
    const RE_DURATION_LEFT = /^(\d+\s*[dhms](?:\s+\d+\s*[dhms]){0,3})\s+left$/i;
    const RE_TASKS_SUBAGENTS_RUNNING = /^(\d+)\s+(subagents\/tasks|subagents?|tasks?)\s+running$/i;
    const RE_SUBAGENTS_BLOCKED = /^(\d+)\s+subagents?\s+blocked$/i;
    const RE_BLOCKED_COUNT = /^(\d+)\s+blocked$/i;
    const RE_WAITING_COUNT = /^(\d+)\s+waiting$/i;
    const RE_SUBAGENTS_COUNT = /^(\d+)\s+subagents?$/i;
    const RE_BG_TASKS_COUNT = /^(\d+)\s+background\s+tasks?$/i;
    const RE_TASKS_COUNT = /^(\d+)\s+tasks?$/i;
    const RE_FILES_COUNT = /^(\d+)\s+files?$/i;
    const RE_AGENTS_LIVE_PREVIEW_UNAVAIL = /^(\d+)\s+agents?\s+working,\s*live preview unavailable$/i;
    const RE_MODELS_SELECTED = /^(\d+)\s+models?\s+selected$/i;
    const RE_STEPS_PROGRESS = /^(\d+)\/(\d+)\s+steps?(?:\s*·\s*(\d+)\s+failed)?(?:\s*·\s*(\d+)\s+skipped)?$/i;
    const RE_FAILED_COUNT = /^(\d+)\s+failed$/i;
    const RE_SKIPPED_COUNT = /^(\d+)\s+skipped$/i;
    const RE_BROWSER_STEPS_COUNT = /^(\d+)\s+browser\s+steps?$/i;
    const RE_PINNED_CONVS = /^(\d+)\s+pinned\s+conversations?$/i;
    const RE_ARCHIVED_CONVS = /^(\d+)\s+archived\s+conversations?$/i;
    const RE_NEEDING_INPUT = /^(\d+)\s+needing\s+your\s+input$/i;
    const RE_TURNS_COUNT = /^(\d+)\s+turns?$/i;
    const RE_N_OF_M_TASKS_DONE = /^(\d+)\s+of\s+(\d+)\s+tasks?\s+done$/i;
    const RE_N_OF_M = /^(\d+)\s+of\s+(\d+)$/i;
    const RE_HELP_AND_SIDE_Q = /^(\d+)\s+Help\s*·\s*(\d+)\s+Side\s+Questions?$/i;
    const RE_N_HELP = /^(\d+)\s+Help$/i;
    const RE_N_SIDE_Q = /^(\d+)\s+Side\s+Questions?$/i;
    const RE_N_QUESTIONS = /^(\d+)\s+questions?$/i;
    const RE_TOOLS_ENABLED_DISABLED = /^(\d+)\s+tools?\s+(enabled|disabled)$/i;
    const RE_ACCOUNTS_COUNT = /^(\d+)\s+accounts?$/i;
    const RE_MCP_FAILED_START = /^(\d+)\s+MCP\s+servers?\s+failed\s+to\s+start$/i;
    const RE_CUSTOM_FAILED_LOAD = /^(\d+)\s+customizations?\s+failed\s+to\s+load$/i;
    const RE_N_TOOLS_MCP_EXCLUDED =
      /^(\d+)\s+tools?\s+in\s+this\s+MCP\s+server\s*\(([\d,]+)\s+tokens\)\s+exceeded\s+the\s+customization\s+budget\s+and\s+(?:was|were)\s+excluded\s+from\s+context\.?$/i;
    const RE_FILES_WITH_CHANGES = /^(\d+)\s+Files?\s+With\s+Changes$/i;
    const RE_CONFLICTS_COUNT = /^(\d+)\s+Conflicts?$/i;
    const RE_INSERTIONS_COUNT = /^(\d+)\s+insertions?\s*\(\+\)$/i;
    const RE_DELETIONS_COUNT = /^(\d+)\s+deletions?\s*\(-\)$/i;
    const RE_ROWS_OF_TOTAL = /^([\d,]+)\s*\/\s*([\d,]+)\s+rows?$/i;
    const RE_ROWS_COUNT = /^([\d,]+)\s+rows?$/i;
    const RE_REPLIES_COUNT = /^(\d+)\s+repl(?:y|ies)$/i;
    const RE_PEOPLE_COUNT = /^(\d+)\s+people$/i;
    const RE_OTHERS_COUNT = /^(\d+)\s+others?$/i;

    const RE_PAREN_SUBAGENTS = /^\((\d+)\s+subagents?\)$/i;
    const RE_PLUS_ATTACHMENTS = /^\+(\d+)\s+attachments?$/i;
    const RE_PLUS_MORE_LINES = /^\+(\d+)\s+more\s+lines?$/i;
    const RE_ELLIPSIS_LINES_HIDDEN = /^(?:…|\.\.\.)\s*\((\d+)\s+lines?\s+above\s+hidden\)$/i;
    const RE_ELLIPSIS_LINES = /^(?:…|\.\.\.)\s*(\d+)\s+lines?$/i;
    const RE_SWARM_MEMBER_STATUS = /^@([^\s]{1,48})\s+(ran out of quota|looks stuck|hit an error)$/i;
    const RE_RENDER_ERROR_CALLOUT = /^⚠️?\s*Failed to render (LaTeX|Mermaid diagram):\s*(.+)$/;
    const RE_KEY_SEND_IMMEDIATELY = /^([^\r\n]{1,24})\s+Sends immediately$/;
    const RE_KEY_QUEUES_AFTER = /^([^\r\n]{1,24})\s+Queues after the turn$/;
    const RE_KEY_EMPTY_NEXT_QUEUE = /^([^\r\n]{1,24})\s+On empty prompt,\s*sends next in queue$/;

    const RE_AGENT_CHANGE_MODEL = /^Agent:\s*([^\r\n]{1,80})\.\s*Change it in the model menu\.$/;
    const RE_ALL_TOOLS_MCP_EXCLUDED =
      /^All tools in this MCP server\s*\(([\d,]+)\s+tokens\)\s+exceeded the customization budget and were excluded from context\.?$/i;
    const RE_ALLOW_PLUGIN_TO = /^Allow\s+([^\r\n]{1,100})\s+to\s+([^\r\n]{1,140})\?$/;
    const RE_ALLOW_ACTION = /^Allow\s+([^\r\n]{1,140})\?$/;
    const RE_ALLOWED_IN = /^Allowed in\s+([^\r\n]{1,100})$/;
    const RE_ALL_CHANGES_SINCE = /^All changes since\s+([^\r\n]{1,80})$/;
    const RE_ARCHIVE_PROJ_WS = /^Archive\s+(Project|Workspace)$/i;
    const RE_AND_N_OTHERS = /^and\s+(\d+)\s+others?$/i;

    const RE_BACK_TO = /^Back to\s+([^\r\n.!?]{1,100})$/;
    const RE_BRANCH_NO_LONGER_EXISTS = /^Branch\s+([^\r\n]{1,100})\s+no longer exists$/;

    const RE_COMMIT_N_CHANGES_TO = /^Commit\s+(\d+)\s+file\s+changes?\s+to$/i;
    const RE_COULD_NOT_LOAD_APP = /^Could not load the app view:\s*(.+)$/;
    const RE_COULD_NOT_LOAD_NAMED = /^Could not load\s+([^\r\n:]{1,80}):\s*(.+)$/;
    const RE_CLEARING_COOKIES = /^Clearing cookies and site data for\s+([^\r\n]{1,120})\s+may sign you out of this site\.$/;
    const RE_COULD_NOT_CLEAR_SITE = /^Could not clear site data for\s+([^\r\n]{1,120})\.$/;
    const RE_CHECKED_OUT_IN = /^Checked out in\s+([^\r\n]{1,120})$/;
    const RE_CONNECTING_TO = /^Connecting to\s+([^\r\n]{1,100})(?:…|\.\.\.)$/;
    const RE_COULDNT_CONNECT_TO = /^Couldn't connect to\s+([^\r\n]{1,100})$/;
    const RE_CONNECTED_TO = /^Connected to\s+([^\r\n]{1,100})$/;
    const RE_CREATED_AUTOMATION = /^Created automation\s+[“"]([^\r\n”"]{1,120})[”"]\.?$/;
    const RE_CRED_EXPIRE_IN =
      /^Credentials expire in\s+([^\r\n.]{1,60})\.\s*Refresh credentials to keep this automation running\.?$/i;
    const RE_COPY_LINK_TO = /^Cop(y|ied) link to\s+([^\r\n]{1,100})$/;
    const RE_COORDINATOR_TASKS_DONE = /^Coordinator\s*·\s*(\d+)\s+of\s+(\d+)\s+done$/i;
    const RE_CONFLICTS_WITH = /^Conflicts with\s+"([^\r\n"]{1,160})"(?:\s*\(([^\r\n)]{1,60})\))?$/;
    const RE_COPY_PROJ_WS_NAME = /^Copy\s+(Project|Workspace)\s+Name$/i;
    const RE_CONFIGURE_DIALOG = /^Configure\s+([^\r\n]{1,80})$/;

    const RE_DAILY_AT = /^Daily at\s+([^\r\n]{1,80})$/;
    const RE_DELETED_COOKIES = /^Deleted cookies for\s+([^\r\n]{1,120})$/;
    const RE_DETACHED_AT = /^Detached at\s+([0-9a-f]{4,40})$/i;
    const RE_DELETE_PROJ_WS = /^Delete\s+(Project|Workspace)$/i;
    const RE_DELETED_QUOTED = /^Deleted\s+"([^\r\n"]{1,100})"\.?$/;
    const RE_DOMAINS_LIST = /^Domains:\s*([^\r\n]{1,200})$/;
    const RE_DOWNLOADS_PCT = /^Downloads,\s*(\d+)%\s+complete$/i;
    const RE_WORD_WRAP = /^(Disable|Enable) Word Wrap(?:\s+([^\r\n]{1,20}))?$/;

    const RE_EVERY_MIN_HR = /^Every\s+(\d+)\s+(minutes?|hours?)(?:\s+on\s+([^\r\n]{1,80}))?$/i;
    const RE_EVERY_HOUR = /^Every hour(?:\s+at\s+:(\d{2}))?(?:\s+on\s+([^\r\n]{1,80}))?$/i;
    const RE_EVERY_HOUR_RANGE =
      /^Every hour,\s*(\d{1,2}\s*[AP]M)\s+to\s+(\d{1,2}\s*[AP]M)(?:,\s*on\s+([^\r\n]{1,80}))?$/i;
    const RE_EXCEEDED_RULES_BUDGET =
      /^Exceeded the rules token budget\.\s*Full rule content\s*\(([\d,]+)\s+tokens\)\s+was replaced with a lightweight file-path pointer in context\.?$/i;
    const RE_EXCEEDED_CUSTOM_BUDGET =
      /^Exceeded the customization token budget\s*\(([\d,]+)\s+tokens\)\s+and was excluded from context\.?$/i;
    const RE_EDIT_PROJ_WS_NAME = /^Edit\s+(Project|Workspace)\s+name$/i;
    const RE_ENABLED_QUOTED = /^Enabled\s+"([^\r\n"]{1,100})"\.?$/;
    const RE_EVERYONE_IN_CH = /^Everyone in #([^\s]{1,48})$/;

    const RE_FINISH_SIGNING_IN = /^Finish signing in to\s+([^\r\n]{1,80})\s+in your browser\.?$/;
    const RE_FORKED_FROM = /^Forked from\s+([^\r\n]{1,120})$/;
    const RE_SWARM_FROM = /^From\s+([^\r\n]{1,60})$/;

    const RE_GO_TO_BOARD_SHORT = /^Go to #(\d+)(?:\s*\(([^\r\n)]{1,48})\))?$/i;

    const RE_HIDE_NON_ADMIN = /^Hide non-admin\s*\((\d+)\)$/i;
    const RE_HID_FROM_SIDEBAR = /^Hid\s+([^\r\n]{1,120})\s+from sidebar$/;
    const RE_HIDE_FROM_LIST = /^Hide\s+([^\r\n]{1,100})\s+from this list$/;
    const RE_HID_HOST = /^Hid\s+(\S{1,100})$/;
    const RE_HIDDEN_BY_POLICY = /^Hidden by policy\s*\(([^\r\n)]{1,120})\)\.?$/;

    const RE_INSTALLED_OR_INCLUDED = /^(Installed in|Included by)\s+([^\r\n]{1,140})$/;

    const RE_LIVE_PREVIEW_UNAVAIL_DETAIL = /^Live preview unavailable\s*·\s*(.+)$/;
    const RE_LOADING_EARLIER_POSTS = /^Loading earlier posts(?:…|\.\.\.)\s*\((\d+)\s+older\)$/i;

    const RE_MODEL_UNAVAIL_RETRY =
      /^Model unavailable,\s*retrying(?:\s+in\s+(\d+)s)?(?:\s*\(attempt\s+(\d+)\/(\d+)\))?$/i;
    const RE_MAX_ATTACHMENTS = /^Maximum\s+(\d+)\s+attachments?\s+reached$/i;
    const RE_MSG_QUEUED_COUNT = /^Message queued\.\s*(\d+)\s+messages?\s+in queue\.?$/i;
    const RE_MARKED_AS_READ = /^Marked\s+(\d+)\s+conversations?\s+as read$/i;
    const RE_MOVE_TO_PROJ_WS = /^Move to\s+(Project|Workspace)$/i;
    const RE_MOVE_CONV_TO = /^Move this conversation to\s+"([^\r\n"]{1,120})"\?$/;
    const RE_MONTHLY_ON_THE = /^Monthly on the\s+(\d{1,2})(?:st|nd|rd|th)\s+at\s+([^\r\n]{1,80})$/i;

    const RE_NO_AUDIO_FROM = /^No audio from\s+([^\r\n]{1,100})$/;
    const RE_NEW_PROJ_WS = /^New\s+(Project|Workspace)(?:…|\.\.\.)?$/i;
    const RE_NO_MSGS_LAST_STEPS = /^No messages in last\s+(\d+)\s+steps?\s*(?:—\s*load older|·\s*Load more)$/i;
    const RE_NO_SETTINGS_MATCH = /^No settings match\s+[“"]?([^\r\n”"]{1,120})[”"]?\.?$/;
    const RE_NO_SITES_MATCH = /^No sites match\s+[“"]([^\r\n”"]{1,120})[”"]\.?$/;
    const RE_NO_MSGS_MATCHING = /^No messages matching\s+[“"]([^\r\n”"]{1,120})[”"]\s+in loaded messages\.?$/;
    const RE_NO_FOUND_FOR = /^No\s+(plugins|apps|MCP servers)\s+found for\s+[“"]([^\r\n”"]{1,120})[”"]\.?$/i;
    const RE_NOTHING_ON_PORT = /^Nothing is running on port\s+(\d+)$/i;
    const RE_NO_SERVER_PORT_REMOTE =
      /^No server is listening on port\s+(\d+)\s+inside the remote workspace\.\s*Start it, or ask the agent to, then retry\.$/i;
    const RE_NO_HOSTS_IN_PATH = /^No hosts in\s+([^\r\n]{1,120})\s+yet\.\s*Type one above\.$/;
    const RE_NEXT_RUN = /^Next run\s+(today|tomorrow|on\s+[A-Za-z]+(?:\s+\d{1,2})?)\s+around\s+([^\r\n]{1,40})$/i;
    const RE_NO_ITEMS_YET = /^No\s+(automations|triggers|workflows|rules|skills|plugins|runs)\s+yet$/i;
    const RE_NO_ITEMS_MATCH =
      /^No\s+(automations|triggers|workflows|rules|skills|plugins|runs)\s+match\s+[“"]([^\r\n”"]{1,120})[”"]\.?$/i;

    const RE_OPEN_AT_MEMBER = /^Open @([^\s]{1,48})$/;

    const RE_PROJ_WS_STATUS = /^(Project|Workspace)\s+(archived|deleted)$/i;
    const RE_PIN_ENTIRE_PROJ_WS = /^Pin Entire\s+(Project|Workspace)$/i;
    const RE_PLUGIN_COLON = /^Plugin:\s*([^\r\n]{1,100})$/;
    const RE_PROCEED_UNSAFE = /^Proceed to\s+([^\r\n]{1,120})\s+\(unsafe\)$/;
    const RE_PUSH_COMMITS_TO = /^Push\s+(\d+)\s+commits?\s+to\s+([^\r\n]{1,100})$/i;
    const RE_PUBLISH_TO_ORIGIN = /^Publish\s+([^\r\n]{1,100})\s+to origin$/;
    const RE_PROCEED_PLAN_COMMENTS = /^Proceed with implementation plan and\s+(\d+)\s+comments?$/i;
    const RE_POST_SEQ_NOT_FOUND = /^Post #(\d+)\s+was not found$/i;

    const RE_RETRYING_TRANSCRIPTION = /^Retrying transcription\s*\(attempt\s+(\d+)\)(?:…|\.\.\.)?$/i;
    const RE_RESTORE_N_CLEARED = /^Restore\s+(\d+)\s+cleared$/i;
    const RE_RESET_N_CLEARED = /^Reset\s*\((\d+)\s+cleared\)$/i;
    const RE_RESOLVED_TITLE = /^Resolved\s+"([^\r\n"]{1,120})"\.?$/;
    const RE_REMOVE_FROM_PROJ_WS = /^Remove from\s+(Project|Workspace)$/i;
    const RE_REMOVE_CONV_FROM_PROJ_WS = /^Remove this conversation from its\s+(project|workspace)\?$/i;
    const RE_RECONNECT_NAMED = /^Reconnect\s+([^\r\n]{1,80})$/;
    const RE_RESTARTED_QUOTED = /^Restarted\s+"([^\r\n"]{1,100})"\.?$/;
    const RE_REQUESTING_PERM = /^Requesting permission to\s+([^\r\n]{1,140})$/;
    const RE_REVIEW_N_COMMENTS = /^Review\s+(\d+)\s+comments?$/i;
    const RE_REMOVE_HOST_RECENT = /^(Removed?)\s+([^\r\n]{1,100})\s+from Recent$/;
    const RE_RUN_NAME_NOW = /^Run\s+([^\r\n]{1,100})\s+now$/;
    const RE_REACT_WITH = /^React with\s+([^\r\n]{1,32})$/;
    const RE_RETRY_EARLIER_POSTS = /^Retry loading\s+(\d+)\s+earlier posts?$/i;

    const RE_VOICE_CHAT_STARTED_STOPPED = /^(Started|Stopped) voice chat\s*·\s*(.+)$/;
    const RE_SHOW_ALL_PAREN = /^Show all\s*\((\d+)\)$/i;
    const RE_SHOW_ALL_HIDDEN = /^Show all\s*\((\d+)\s+hidden\)$/i;
    const RE_SHOW_IN_SIDEBAR = /^Show in Sidebar\s*\((\d+)\/(\d+)\)$/i;
    const RE_STARTING_SUBAGENTS = /^(Starting|Started)\s+(\d+)\s+subagents?$/i;
    const RE_STILL_THINKING = /^Still thinking,\s*(\d+)\s+seconds?$/i;
    const RE_SHOWING_BROWSER_STEPS = /^Showing latest\s+(\d+)\s+browser steps?$/i;
    const RE_SEND_MESSAGE_SHORTCUT = /^Send Message\s+([^\r\n]{1,20})$/;
    const RE_SORT_FILTER_ACTIVE = /^Sort and filter conversations\s*\((\d+)\s+active\)$/i;
    const RE_SCROLL_BOTTOM_UNREAD = /^Scroll to Bottom\s*\((\d+)\s+unread\)$/i;
    const RE_SEE_N_MORE = /^See\s+(\d+)\s+more(?:\s+([^\r\n]{1,40}))?$/i;
    const RE_SEE_MORE_LESS_SHELF = /^See\s+(more|less)\s+in\s+([^\r\n]{1,80})$/i;
    const RE_SEARCH_MARKETPLACE = /^Search for\s+"([^\r\n"]{1,120})"\s+in the Marketplace$/;
    const RE_SIGN_IN_TO_REMOTELY = /^Sign in to\s+([^\r\n.!?]{1,48})\s+remotely$/;
    const RE_SIGN_IN_TO = /^Sign in to\s+([^\r\n.!?]{1,48})$/;
    const RE_STARTED_QUOTED = /^Started\s+"([^\r\n"]{1,100})"\.?$/;
    const RE_SAVE_RULE_ALLOW = /^Save rule to always allow\s+([^\r\n]{1,120})\?$/;
    const RE_SITE_DATA_CLEARED = /^Site data cleared for\s+([^\r\n]{1,120})\.$/;
    const RE_SSH_CONFIG_PATH = /^SSH Config\s*\(([^\r\n)]{1,140})\)$/;
    const RE_SHOW_HOST_AGAIN = /^Show\s+([^\r\n]{1,100})\s+in the list again$/;
    const RE_SHOWING_HOST_AGAIN = /^Showing\s+([^\r\n]{1,100})\s+again$/;
    const RE_SELECT_WORKTREE_ENV = /^Select (Worktree|Environment)\s*\(([^\r\n)]{1,100})\)$/;
    const RE_SHOW_EARLIER_POSTS = /^Show\s+(\d+)\s+earlier posts?(?:\s*\((\d+)\s+older\))?$/i;
    const RE_HOLIDAY_DETAILS_THROUGH = /^Small holiday details through ([A-Za-z]{3,9})\s+(\d{1,2})\.?$/i;

    const RE_THINKING_FOR = /^Thinking for\s+([<0-9smhd]+(?:\s+\d+[smhd])*)(?:…|\.\.\.)?$/i;
    const RE_THINKING_PAREN = /^Thinking\s*\(([0-9smhd\s]+)\)(?:…|\.\.\.)?$/i;
    const RE_TURNS_RANGE = /^Turns\s+(\d+)\s*[–-]\s*(\d+)$/i;
    const RE_TURN_N = /^Turn\s+(\d+)$/i;
    const RE_REL_DAY_TIME = /^(Today|Yesterday|Tomorrow)\s+(\d{1,2}:\d{2}(?:\s*[AP]M)?)$/i;
    const RE_THIS_WIN_REMOTE = /^This window's agents, files, and terminals are on\s+([^\r\n]{1,100})\.$/;
    const RE_TRIGGERED_AGO = /^Triggered\s+([^\r\n]{1,60})$/;
    const RE_SWARM_TO = /^To\s+([^\r\n]{1,60})$/;

    const RE_USE_VOICE = /^Use\s+([^\r\n]{1,40})$/;
    const RE_USING_BROWSER_DUR = /^Using browser\s*\((\d+[smh])\)$/i;
    const RE_USING_BROWSER_ACT_DUR = /^Using browser\s*·\s*([^\r\n]{1,100}?)\s*\((\d+[smh])\)$/i;
    const RE_USING_BROWSER_ACT = /^Using browser\s*·\s*([^\r\n]{1,100})$/i;
    const RE_USING_MIC = /^Using\s+([^\r\n]{1,100})$/;
    const RE_UPLOADING_FILE = /^Uploading\s+([^\r\n]{1,120})(?:…|\.\.\.)$/;
    const RE_UPLOAD_FAILED_FOR = /^Upload failed for\s+([^\r\n]{1,120})$/;
    const RE_UNPIN_PROJ_WS = /^Unpin\s+(Project|Workspace)$/i;
    const RE_USED_FOR = /^Used for:\s*([^\r\n]{1,120})$/;
    const RE_UNABLE_LOAD_PDF = /^Unable to load PDF:\s*(.+)$/;

    const RE_VIEW_HELP_AND_SIDE_Q = /^View\s+(\d+)\s+help(?:\s+items?)?\s+and\s+(\d+)\s+side\s+questions?$/i;
    const RE_VIEW_HELP_ITEMS = /^View\s+(\d+)\s+help\s+items?$/i;
    const RE_VIEW_SIDE_Q = /^View\s+(\d+)\s+side\s+questions?$/i;

    const RE_OVERAGE_DESC =
      /^When toggled on,\s*([^\r\n,]{1,40})\s+will use your AI credits to fulfill model requests once you're out of model quota\.\s*[^\r\n]{1,40}\s+will always use your model quota first before using AI credits\.$/;
    const RE_WAITING_FOR_APPROVAL = /^Waiting for approval to\s+([^\r\n]{1,160})$/;
    const RE_WAITING_FOR_TIMERS = /^Waiting for\s+(\d+)\s+timers?$/i;
    const RE_WAITING_FOR_TARGET = /^Waiting for\s+([^\r\n]{1,100})$/;
    const RE_WAITING_ON_AT = /^Waiting on @([^\s]{1,48})$/;
    const RE_WAITING_ON_COUNT = /^Waiting on\s+(\d+)\s+(subagents?|background tasks?)$/i;
    const RE_WAITING_ON_TARGET = /^Waiting on\s+([^\r\n]{1,100})$/;
    const RE_WORKING_FOR_AT = /^Working for @([^\s]{1,48})$/;
    const RE_WORKING_DOT_SEC = /^Working\s*·\s*([<0-9smhd]+(?:\s+\d+[smhd])*)$/i;
    const RE_WSL_DISTRO = /^WSL:\s*([^\r\n]{1,80})$/;

    const RE_CREDITS_NEEDED_BANNER =
      /^You need\s+(more|at least\s+[\d,.]+)\s+AI Credits to send messages\.\s*To continue using\s+([^\r\n]{1,80})\s+now,\s*purchase more AI Credits\.(?:\s*Your plan's baseline quota will refresh on\s+([^\r\n.]{1,80})\.)?$/i;

    const RE_GENERIC_LIMIT_RESETS = /^([^\r\n,]{1,80}),\s*resets in\s+([^\r\n]{1,40})$/i;
    const RE_WEEKDAYS_AT =
      /^(Weekdays|Weekends|(?:(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)(?:day|s|days|nesday|sday|urday)?)(?:(?:,\s*|\s+and\s+)(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)(?:day|s|days|nesday|sday|urday)?){0,6})\s+at\s+(\d{1,2}:\d{2}\s*[AP]M(?:(?:,\s*|\s+and\s+)\d{1,2}:\d{2}\s*[AP]M){0,6})$/i;
    const RE_REACTED_WITH = /^([^\r\n]{1,80})\s+reacted with\s+([^\r\n]{1,24})$/;
    const RE_CUA_PAUSED_IN =
      /^([^\r\n]{1,60})\s+is paused in\s+([^\r\n;]{1,80});\s*its view keeps playing here\.\s*Resume to let it continue\.$/;
    const RE_LABEL_TOKENS = /^(Rules|Skills|MCP|MCP Servers|Hooks|Customizations|Workflows|Plugins):\s*([\d,]+)\s+tokens$/i;
    const RE_STEPS_RANGE_SUFFIX = /^([^\r\n]{1,120})\s+\(Steps\s+(\d+[–-]\d+)\)$/;

    const RE_ARIA_VOICE_SPEED = /^Voice speed,\s*([\d.]+x)$/i;
    const RE_ARIA_VOICE_OF = /^([^\r\n,]{1,40}),\s*voice\s+(\d+)\s+of\s+(\d+)$/i;
    const RE_ARIA_ADD_LABEL_FOR = /^Add label for\s+([^\r\n]{1,100})$/;
    const RE_ARIA_RENAME_NAMED = /^Rename\s+([^\r\n]{1,100})$/;
    const RE_ARIA_MUTE_UNMUTE = /^(Mute|Unmute)\s+([^\r\n]{1,80})$/;
    const RE_ARIA_CONNECT_ACTION = /^(Connect|Disconnect|Reconnect|Install|Toggle|Configure|Replace|Restart)\s+([^\r\n]{1,100})$/;
    const RE_ARIA_ADD_BUNDLE = /^Add bundle\s+([^\r\n]{1,100})$/;
    const RE_ARIA_ADD_NAMED = /^Add\s+([^\r\n]{1,100})$/;
    const RE_ARIA_REMOVE_NAMED = /^Remove\s+([^\r\n]{1,100})$/;
    const RE_ARIA_CAT_INSTALLED_INCLUDED = /^([^\r\n:]{1,40}):\s*(Installed in|Included by)\s+([^\r\n]{1,140})$/;

    function formatCompactDurationZh(str) {
      const s = String(str || '').trim();
      if (s === '<1s' || s === '< 1s') return '不到 1 秒';
      if (s === '<1m' || s === '< 1m') return '不到 1 分钟';
      return s
        .replace(/(\d+)\s*d\b/gi, '$1 天')
        .replace(/(\d+)\s*h\b/gi, '$1 小时')
        .replace(/(\d+)\s*m\b/gi, '$1 分钟')
        .replace(/(\d+)\s*s\b/gi, '$1 秒')
        .replace(/\s+/g, ' ')
        .trim();
    }

    function formatDurationWordsZh(str) {
      const s = String(str || '').trim().replace(/\.$/, '');
      if (s === '<1m' || s === '< 1m') return '不到 1 分钟';
      return s
        .replace(/(\d+)\s*days?\b/gi, '$1 天')
        .replace(/(\d+)\s*hours?\b/gi, '$1 小时')
        .replace(/(\d+)\s*minutes?\b/gi, '$1 分钟')
        .replace(/(\d+)\s*seconds?\b/gi, '$1 秒')
        .replace(/(\d+)\s*d\b/gi, '$1 天')
        .replace(/(\d+)\s*h\b/gi, '$1 小时')
        .replace(/(\d+)\s*m\b/gi, '$1 分钟')
        .replace(/(\d+)\s*s\b/gi, '$1 秒')
        .replace(/,\s*/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    function formatTimeListZh(str) {
      return String(str || '')
        .trim()
        .replace(/,\s*|\s+and\s+/gi, '、');
    }

    function translateScheduleDaysZh(daysStr) {
      const s = String(daysStr || '').trim();
      const low = s.toLowerCase();
      if (WEEKDAY_MAP[low]) return WEEKDAY_MAP[low];
      if (low.endsWith('s') && WEEKDAY_MAP[low.slice(0, -1)]) {
        return '每' + WEEKDAY_MAP[low.slice(0, -1)];
      }
      const parts = s.split(/,\s*|\s+and\s+/i);
      const out = [];
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i].trim().toLowerCase();
        if (!p) continue;
        const mapped = WEEKDAY_MAP[p] || (p.endsWith('s') ? WEEKDAY_MAP[p.slice(0, -1)] : null);
        if (!mapped) return s;
        out.push(mapped);
      }
      return out.length > 0 ? out.join('、') : s;
    }

    function translateNextRunDayZh(daySpec) {
      const low = String(daySpec || '').trim().toLowerCase();
      if (low === 'today') return '今天';
      if (low === 'tomorrow') return '明天';
      if (low.startsWith('on ')) {
        const rest = low.slice(3).trim();
        if (WEEKDAY_MAP[rest]) return WEEKDAY_MAP[rest];
        const mMonth = rest.match(/^([a-z]+)\s+(\d{1,2})$/);
        if (mMonth) {
          const mNum = MONTH_LONG_MAP[mMonth[1]] || MONTH_SHORT_MAP[mMonth[1]];
          if (mNum) return mNum + '月' + mMonth[2] + '日';
        }
        return daySpec.slice(3).trim();
      }
      return daySpec;
    }

    function translateQuotaPrefixZh(prefix) {
      const p = String(prefix || '').trim();
      const mWin = p.match(RE_WINDOW_LIMIT);
      if (mWin) {
        const u = UNIT_MAP_SHORT[mWin[2].toLowerCase()] || mWin[2];
        return mWin[1] + ' ' + u + '限额';
      }
      const low = p.toLowerCase();
      if (low === 'weekly limit') return '每周限额';
      if (low === 'daily limit') return '每日限额';
      if (low === 'monthly limit') return '每月限额';
      return lookupDict(p) || p;
    }

    function translateLabelOrText(str, el) {
      const t = String(str || '').trim();
      if (!t) return '';
      const ctx = resolveContextualDictTranslation(t, el, lookupDict(t));
      if (typeof ctx === 'string') return ctx;
      const dyn = computeTextTranslation(t, el);
      return typeof dyn === 'string' ? dyn : t;
    }

    function formatUpdatedAtZh(datePart, timePart) {
      if (!datePart) return '更新于 ' + timePart.trim();
      const mEnDate = datePart.trim().match(/^([A-Za-z]{3})\s+(\d{1,2})$/);
      if (mEnDate) {
        const mNum = MONTH_SHORT_MAP[mEnDate[1].toLowerCase()];
        if (mNum) {
          return '更新于 ' + mNum + '月' + mEnDate[2] + '日 ' + timePart.trim();
        }
      }
      return '更新于 ' + datePart.trim() + ' ' + timePart.trim();
    }

    function safeClosest(el, sel, fallbackSel) {
      try {
        return el.closest(sel);
      } catch (e) {
        if (fallbackSel) {
          try {
            return el.closest(fallbackSel);
          } catch (err) {}
        }
        return null;
      }
    }

    function safeMatches(el, sel, fallbackSel) {
      try {
        return el.matches(sel);
      } catch (e) {
        if (fallbackSel) {
          try {
            return el.matches(fallbackSel);
          } catch (err) {}
        }
        return false;
      }
    }

    function isExcludedElement(el, batchSafeSet) {
      if (!el || el.nodeType !== 1) return true;
      if (immutableTextExclCache.get(el) === true) return true;
      if (el.parentElement && immutableTextExclCache.get(el.parentElement) === true) {
        if (el.isConnected) immutableTextExclCache.set(el, true);
        return true;
      }
      if (batchSafeSet && batchSafeSet.has(el)) return false;
      // EXCLUDE_SELECTOR is a superset of TEXT_IMMUTABLE_EXCLUDE_SELECTOR, so a single closest() walk suffices.
      const hit = safeClosest(el, EXCLUDE_SELECTOR, TEXT_IMMUTABLE_EXCLUDE_SELECTOR);
      if (hit) {
        if (el.isConnected && hit.matches && hit.matches(TEXT_IMMUTABLE_EXCLUDE_SELECTOR)) {
          immutableTextExclCache.set(el, true);
          immutableTextExclCache.set(hit, true);
        }
        return true;
      }
      if (batchSafeSet) batchSafeSet.add(el);
      return false;
    }

    function canTranslateElementAttrs(el, batchSafeSet) {
      if (!el || el.nodeType !== 1) return false;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
        if (immutableContainerExclCache.get(el) === true) return false;
        if (el.closest(CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR)) {
          if (el.isConnected) immutableContainerExclCache.set(el, true);
          return false;
        }
        return FORM_ATTR_EXCLUDE_SELECTOR ? !safeClosest(el, FORM_ATTR_EXCLUDE_SELECTOR, CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR) : true;
      }
      return !isExcludedElement(el, batchSafeSet);
    }

    function isInHeaderOrBreadcrumb(el) {
      return !!(el && el.closest && el.closest('header, [data-testid="breadcrumb-segment"]'));
    }

    function isInIdentifierContainer(el) {
      if (!el || !el.closest) return false;
      const cached = identifierContainerCache.get(el);
      if (cached !== undefined) return cached;
      const parent = el.parentElement;
      if (parent) {
        const pCached = identifierContainerCache.get(parent);
        if (pCached === true) {
          if (el.isConnected !== false) identifierContainerCache.set(el, true);
          return true;
        }
        if (pCached === false && typeof el.matches === 'function') {
          let selfMatch = false;
          try {
            selfMatch = Boolean(el.matches(IDENTIFIER_CONTAINER_SELECTOR));
          } catch (e) {}
          if (el.isConnected !== false) identifierContainerCache.set(el, selfMatch);
          return selfMatch;
        }
      }
      let res = false;
      try {
        res = Boolean(el.closest(IDENTIFIER_CONTAINER_SELECTOR));
      } catch (e) {}
      if (el.isConnected !== false) identifierContainerCache.set(el, res);
      return res;
    }

    function isProtectedIdentifierText(trimmed, contextEl) {
      if (!trimmed || !isInIdentifierContainer(contextEl)) return false;
      return !IDENTIFIER_PLACEHOLDER_ALLOWLIST.has(trimmed.toLowerCase());
    }

    const EFFORT_MENU_ITEM_RE = /^(?:minimal|low|medium|high|extra\s+high|xhigh|max|默认|极低|低|中|高|极高)(?:\s*\([^)]*\))?$/i;

    function isThinkingEffortMenu(contextEl) {
      if (!contextEl || !contextEl.closest) return false;
      if (contextEl.closest('[data-testid="model-selector-trigger"]')) return false;
      const menu = contextEl.closest(
        '[data-testid*="thinking-effort"], [data-testid*="effort-menu"], [data-testid*="effort-option"], [data-testid="model-selector-panel"], [role="menu"], [role="listbox"], [data-menu-popup], [data-select-popup], [data-popover-popup], [data-radix-popper-content-wrapper]'
      );
      if (!menu) return false;
      const tid = (menu.getAttribute && menu.getAttribute('data-testid')) || '';
      if (/thinking-effort|effort/i.test(tid)) return true;
      const aria =
        (menu.getAttribute && (menu.getAttribute('data-ag-orig-aria-label') || menu.getAttribute('aria-label'))) || '';
      if (/thinking\s*effort|推理强度/i.test(aria)) return true;
      const labelledBy = menu.getAttribute && menu.getAttribute('aria-labelledby');
      if (labelledBy && typeof document.getElementById === 'function') {
        const ids = labelledBy.trim().split(/\s+/);
        for (let i = 0; i < ids.length; i++) {
          const lblEl = document.getElementById(ids[i]);
          const lblTxt = lblEl ? lblEl.textContent || '' : '';
          if (/thinking\s*effort|推理强度/i.test(lblTxt)) return true;
        }
      }
      const txt = menu.textContent || '';
      if (/thinking\s*effort|推理强度/i.test(txt)) return true;
      if (!menu.closest('[role="dialog"], [role="alertdialog"]') && typeof menu.querySelectorAll === 'function') {
        const items = menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"]');
        if (items.length >= 2 && items.length <= 6) {
          let matched = 0;
          for (let i = 0; i < items.length; i++) {
            const it = (items[i].textContent || '').replace(/\s+/g, ' ').trim();
            if (!it || !EFFORT_MENU_ITEM_RE.test(it)) return false;
            matched++;
          }
          if (matched >= 2) return true;
        }
      }
      return false;
    }

    function resolveContextualDictTranslation(trimmed, contextEl, baseVal) {
      if (!contextEl || !contextEl.closest) return baseVal;
      switch (trimmed) {
        case 'Low':
          return baseVal === undefined && isThinkingEffortMenu(contextEl) ? '低' : baseVal;
        case 'Medium':
          return baseVal === undefined && isThinkingEffortMenu(contextEl) ? '中' : baseVal;
        case 'High':
          return baseVal === undefined && isThinkingEffortMenu(contextEl) ? '高' : baseVal;
        case 'Extra High':
          return baseVal === undefined && isThinkingEffortMenu(contextEl) ? '极高' : baseVal;
        case 'Plan':
          if (baseVal === '计划') {
            if (contextEl.closest('[role="dialog"]')) return '方案套餐';
            const sec = contextEl.closest('.space-y-2, section') || (contextEl.parentElement && contextEl.parentElement.parentElement);
            const secTxt = sec ? sec.textContent || '' : '';
            if (
              secTxt.includes('Your plan:') ||
              secTxt.includes('当前套餐：') ||
              secTxt.includes('Model Quota') ||
              secTxt.includes('模型配额') ||
              secTxt.includes('Models & Usage')
            ) {
              return '方案套餐';
            }
          }
          return baseVal;
        case 'Default': {
          if (contextEl.closest('[data-testid="permissions-default-tag"]')) {
            return '全局默认';
          }
          if (contextEl.closest('[data-testid="permissions-preset-option-default"], [data-testid="permissions-selector-trigger"]')) {
            return '敏感确认';
          }
          const permOpt = contextEl.closest('[role="option"], [role="menuitem"]');
          const optTxt = permOpt ? permOpt.textContent || '' : '';
          if (optTxt.includes('Ask before sensitive operations') || optTxt.includes('执行敏感操作前进行确认')) {
            return '敏感确认';
          }
          return baseVal;
        }
        case 'View':
          if (
            baseVal === '视图' &&
            contextEl.closest('button') &&
            !contextEl.closest('[aria-haspopup], [role="menuitem"], [role="menu"], header')
          ) {
            return '查看';
          }
          return baseVal;
        case 'New':
          if (baseVal === '新建') {
            if (contextEl.closest('[data-testid="model-selector-panel"], [data-testid="model-selector-item"]')) return '新';
            if (!contextEl.closest('button, [role="button"], [role="menuitem"], a')) return '新';
          }
          return baseVal;
        case 'Type':
          if (baseVal === '类型') {
            const pTxt = contextEl.parentElement ? contextEl.parentElement.textContent || '' : '';
            if (/\band select\b|\/plan\b/i.test(pTxt)) return '键入';
          }
          return baseVal;
        case 'Actions':
          if (baseVal === '操作') {
            const menuContainer = contextEl.closest('[role="menu"], [data-radix-popper-content-wrapper]');
            if (menuContainer && !contextEl.closest('[role="dialog"], [cmdk-list]')) {
              const mTxt = menuContainer.textContent || '';
              if (mTxt.includes('Mentions') || mTxt.includes('提及引用') || mTxt.includes('Add Context') || mTxt.includes('添加上下文')) {
                return '快捷指令 (/)';
              }
            }
          }
          return baseVal;
        case 'Machine':
          if (baseVal === '整机') {
            const rowContainer = contextEl.closest('div') && contextEl.closest('div').parentElement;
            if (rowContainer && rowContainer.querySelector && rowContainer.querySelector('[data-testid="new-sidecar-cloud-environment"]')) {
              return '运行主机';
            }
          }
          return baseVal;
        case 'Blocked':
          if (baseVal === '已阻塞' && !contextEl.closest('[data-testid="conversation-row-sidebar"]')) {
            const aria = contextEl.getAttribute
              ? contextEl.getAttribute('data-ag-orig-aria-label') || contextEl.getAttribute('aria-label') || ''
              : '';
            if (aria.startsWith('Blocked') || contextEl.closest('[class*="destructive"]')) {
              return '已受限';
            }
          }
          return baseVal;
        case 'when working': {
          const pTxt = contextEl.parentElement ? contextEl.parentElement.textContent || '' : '';
          if (pTxt.includes('Global Permissions') || pTxt.includes('全局权限')) return '，适用于';
          return baseVal;
        }
        case 'in this project':
        case 'in this workspace':
          if (baseVal === undefined) {
            const pTxt = contextEl.parentElement ? contextEl.parentElement.textContent || '' : '';
            if (pTxt.includes('Global Permissions') || pTxt.includes('全局权限') || pTxt.includes('when working') || pTxt.includes('适用于')) {
              return trimmed === 'in this project' ? '当前项目' : '当前工作区';
            }
          }
          return baseVal;
        case 'Hold':
          return contextEl.closest('[data-testid="input-card-drag-highlight"]') ? '按住' : baseVal;
        case 'to upload':
          return contextEl.closest('[data-testid="input-card-drag-highlight"]') ? '即可上传' : baseVal;
        case 'to add to Agent':
          return contextEl.closest('[data-testid="input-card-drag-highlight"]') ? '即可添加到智能体' : baseVal;
        case 'Attached':
          return contextEl.closest('[data-testid="aux-pane-floating-composer-attachment-badge"]') ? '个附件' : baseVal;
        case 'Use':
          return contextEl.closest('[data-testid="voice-picker-use"]') ? '使用' : baseVal;
        case 'End':
          return contextEl.closest('[data-testid="voice-call-end"], [data-testid="voice-dock-end"]') ? '结束' : baseVal;
        case 'Move':
          return contextEl.closest('[data-testid="confirm-move-conversation-project"]') ? '移动' : baseVal;
        case 'All':
          return contextEl.closest('[data-testid="filter-environment-all"], [data-testid="feeds-view"] button, [role="tablist"], [data-testid="automation-runs-all"]')
            ? '全部'
            : baseVal;
        case 'Feeds':
          return contextEl.closest('[data-testid="feeds-button"], [data-testid="feeds-view"], nav, [role="navigation"]') ? '动态' : baseVal;
        case 'Steps':
          return contextEl.closest('[data-testid="new-sidecar-steps"], [data-testid="feed-card"], [data-testid="feed-details"]')
            ? '步骤'
            : baseVal;
        case 'Resolve':
          return contextEl.closest('[data-testid="conversation-resolve-button"], [data-testid="conversation-resolve-menu-item"], [role="menuitem"], [data-testid="feed-card"], [data-testid="feed-details"]')
            ? '标为已解决'
            : baseVal;
        case 'Host':
          return contextEl.closest('[data-testid="ssh-connect-dialog"], [data-testid*="credential"], [role="dialog"]') ? '主机' : baseVal;
        case 'Value':
          return contextEl.closest('[data-testid="credential-modal"], [data-testid*="credential"]') ? '值' : baseVal;
        case 'Block':
          return contextEl.closest('button') &&
            contextEl.closest('[role="dialog"], [role="alert"], [role="alertdialog"], [data-testid*="notification"]')
            ? '屏蔽'
            : baseVal;
        case 'You':
          return contextEl.closest('[data-testid="session-reaction-details-toggle"], [data-testid="session-reaction-details"], [data-testid*="session-"]')
            ? '你'
            : baseVal;
        case 'Message':
          return contextEl.closest('[data-testid*="session-"], [data-testid="feeds-view"], [role="dialog"]') ? '消息' : baseVal;
        case 'Play':
          return contextEl.closest('[data-testid*="media-modal"], [data-testid*="voice"]') ? '播放' : baseVal;
        case 'Seek':
          return contextEl.closest('[data-testid="media-modal-video-seek"], [role="slider"]') ? '拖动进度' : baseVal;
        case 'OK':
          return contextEl.closest('[data-testid="webview-prompt-ok"]') ? '确定' : baseVal;
        case 'Reads':
          return contextEl.closest('[data-testid="automation-instructions-reads"], [data-testid="automation-detail-page"]')
            ? '读取'
            : baseVal;
        case 'Runs':
          if (contextEl.closest('[data-testid="automation-runs"]')) return '运行记录';
          if (
            contextEl.closest('[data-testid="automation-instructions"]') ||
            (contextEl.querySelector &&
              contextEl.querySelector(
                '[data-testid="automation-schedule-value"], [data-testid="automation-model-value"], [data-testid="sidecar-project-link"]'
              ))
          ) {
            return '运行：';
          }
          return baseVal;
        case 'documentation': {
          const href = contextEl.getAttribute ? contextEl.getAttribute('href') || '' : '';
          if (href === 'https://antigravity.google/docs/enterprise') return '文档';
          const pTxt = contextEl.parentElement ? contextEl.parentElement.textContent || '' : '';
          if (pTxt.includes('Antigravity Business')) return '文档';
          return baseVal;
        }
        case 'For Antigravity Business consumption options, see':
          return baseVal !== undefined ? baseVal : '有关 Antigravity Business 消费方案，请参阅';
        case 'Tip:':
          return contextEl.closest('[data-testid="post-onboarding-welcome-tip"]') ? '提示：' : baseVal;
        case 'Press':
          return contextEl.closest('[data-testid="post-onboarding-welcome-tip"]') ? '按下' : baseVal;
        case 'to switch to the Gemini app. Your agents keep working in the background.':
          return contextEl.closest('[data-testid="post-onboarding-welcome-tip"]')
            ? '即可切换至 Gemini 应用，您的智能体会在后台继续运行。'
            : baseVal;
        case 'Apps':
          return contextEl.closest('h2, h3, [role="tab"], [data-testid*="plugin"], [data-testid*="marketplace"]') ? '应用' : baseVal;
        case 'Event':
          return contextEl.closest('[data-testid="trigger-option-selector"]') ? '事件' : baseVal;
        case 'Self': {
          const next = contextEl.nextElementSibling;
          if (
            (next && next.getAttribute && next.getAttribute('data-testid') === 'trigger-cel-self-row') ||
            contextEl.closest('[data-testid="trigger-cel-self-row"]')
          ) {
            return '自身';
          }
          return baseVal;
        }
        case 'Last':
          return contextEl.closest('[data-testid="automation-last-run"], [data-testid="automation-group"], [data-testid="cloud-trigger-row"], [data-testid="automation-detail-page"]')
            ? '上次'
            : baseVal;
        case 'Repo': {
          if (contextEl.closest('[data-testid="filter-sort-by"]')) return '仓库';
          const menuBox = contextEl.closest('[role="listbox"], [role="menu"], [data-radix-popper-content-wrapper]');
          if (menuBox) {
            const mTxt = menuBox.textContent || '';
            if (mTxt.includes('Status') || mTxt.includes('状态') || mTxt.includes('Environment') || mTxt.includes('环境')) {
              return '仓库';
            }
          }
          return baseVal;
        }
        case 'FYI':
          return contextEl.closest('[data-testid="session-message-fyi-badge"]') ? '仅供参考' : baseVal;
        case 'here':
          return contextEl.closest('[data-banner-key="auth-status"]') ? '此处登录' : baseVal;
        case 'with':
          return contextEl.querySelector && contextEl.querySelector('[data-testid="automation-model-value"]') ? '，使用' : baseVal;
        case 'in':
          return contextEl.querySelector && contextEl.querySelector('[data-testid="sidecar-project-link"]') ? '，位于' : baseVal;
        case 'on this computer.':
          return (contextEl.querySelector && contextEl.querySelector('[data-testid="automation-model-value"]')) ||
            contextEl.closest('[data-testid="automation-detail-page"]')
            ? '，运行于本机。'
            : baseVal;
        case 'Free':
        case 'FREE': {
          if (baseVal === undefined) {
            let ctxRoot = contextEl.closest(
              '[data-popover-popup], [data-radix-popover-content], [data-base-ui-portal], [data-radix-popper-content-wrapper], [data-floating-ui-portal], [data-side], .bg-popover, .agy-overlay, [role="dialog"]'
            );
            if (!ctxRoot) {
              let cur = contextEl.parentElement;
              for (let d = 0; cur && cur.tagName !== 'BODY' && cur.tagName !== 'HTML' && d < 4; d++) {
                ctxRoot = cur;
                cur = cur.parentElement;
              }
            }
            const pTxt = ctxRoot ? ctxRoot.textContent || '' : '';
            if (
              pTxt.includes('Context Window') ||
              pTxt.includes('Context window') ||
              pTxt.includes('CONTEXT WINDOW') ||
              pTxt.includes('上下文窗口') ||
              pTxt.includes('Instructions and tools') ||
              pTxt.includes('指令与工具')
            ) {
              return '剩余可用';
            }
          }
          return baseVal;
        }
        default:
          if (IS_SWARM_PLUGIN_FRAME && baseVal === undefined && typeof SWARM_SHORT_MAP[trimmed] === 'string') {
            return SWARM_SHORT_MAP[trimmed];
          }
          return baseVal;
      }
    }

    function isInlineSpaceSibling(sib) {
      return !!(sib && sib.nodeType === 1 && INLINE_SPACE_SIBLING_TAGS.has(String(sib.tagName || '').toUpperCase()));
    }

    function applyBoundarySpacing(raw, trimmed, replacement, textNode) {
      if (!RE_HAS_CJK.test(replacement) || !RE_PURE_ALPHA.test(raw)) {
        return raw.replace(trimmed, () => replacement);
      }
      const keepLead =
        /^\s/.test(raw) &&
        textNode &&
        isInlineSpaceSibling(textNode.previousSibling) &&
        !RE_CJK_LEADING_PUNCT.test(replacement);
      const keepTrail =
        /\s$/.test(raw) &&
        textNode &&
        isInlineSpaceSibling(textNode.nextSibling) &&
        !RE_CJK_TRAILING_PUNCT.test(replacement);
      return (keepLead ? ' ' : '') + replacement + (keepTrail ? ' ' : '');
    }

    function computeTextTranslation(raw, contextEl, skipDict, textNode) {
      if (!raw) return null;
      const trimmed = raw.trim();
      if (!trimmed) return null;
      if (isProtectedIdentifierText(trimmed, contextEl)) return null;

      if (!skipDict) {
        let replacement = resolveContextualDictTranslation(trimmed, contextEl, lookupDict(trimmed));
        if (typeof replacement !== 'string' && trimmed.endsWith('.')) {
          const withoutDot = lookupDict(trimmed.slice(0, -1));
          if (typeof withoutDot === 'string') {
            replacement = withoutDot.endsWith('。') ? withoutDot : withoutDot + '。';
          }
        }
        if (typeof replacement === 'string') {
          return applyBoundarySpacing(raw, trimmed, replacement, textNode);
        }
      } else if (trimmed.endsWith('.')) {
        const withoutDot = lookupDict(trimmed.slice(0, -1));
        if (typeof withoutDot === 'string') {
          const replacement = withoutDot.endsWith('。') ? withoutDot : withoutDot + '。';
          return applyBoundarySpacing(raw, trimmed, replacement, textNode);
        }
      }

      if (!RE_HAS_ALPHA.test(trimmed)) return null;

      // Dynamic template regexes are ^...$-anchored; normalize padded raw strings once so all dynamic rules match.
      if (raw !== trimmed) {
        const dyn = computeTextTranslation(trimmed, contextEl, true);
        return typeof dyn === 'string' ? raw.replace(trimmed, () => dyn) : null;
      }

      if (trimmed.endsWith('?')) {
        const mGreet = trimmed.match(RE_GREETING_NAMED);
        const greetBase = mGreet && lookupDict(mGreet[1] + mGreet[3] + ' ' + mGreet[4]);
        if (greetBase) {
          const cut = greetBase.indexOf('，');
          const zh = cut > 0 ? greetBase.slice(0, cut) + '，' + mGreet[2] + '，' + greetBase.slice(cut + 1) : greetBase;
          return raw.replace(trimmed, () => zh);
        }
      }

      const c0 = trimmed.charCodeAt(0);
      if (c0 >= 48 && c0 <= 57) {
        if (RE_PCT_LEFT.test(trimmed)) return raw.replace(RE_PCT_LEFT, '$1% 剩余');
        if (RE_PCT_USED.test(trimmed)) return raw.replace(RE_PCT_USED, '$1% 已用');
        if (RE_PCT_OF_CTX_USED.test(trimmed)) return raw.replace(RE_PCT_OF_CTX_USED, '上下文窗口已用 $1%');
        const mTokOf = trimmed.match(RE_TOKENS_OF_TOKENS);
        if (mTokOf) {
          return raw.replace(trimmed, () => mTokOf[1] + ' / ' + mTokOf[2] + ' tokens' + (mTokOf[3] ? ' 已用' : ''));
        }
        const mDurLeft = trimmed.match(RE_DURATION_LEFT);
        if (mDurLeft) {
          return raw.replace(trimmed, () => '剩余 ' + formatCompactDurationZh(mDurLeft[1]));
        }
        const mWinComb = trimmed.match(RE_WINDOW_LIMIT_COMBINED);
        if (mWinComb) {
          const u = UNIT_MAP_SHORT[mWinComb[2].toLowerCase()] || mWinComb[2];
          return raw.replace(trimmed, () => mWinComb[1] + ' ' + u + '限额，' + formatCompactDurationZh(mWinComb[3]) + '后重置');
        }
        const mWin = trimmed.match(RE_WINDOW_LIMIT);
        if (mWin) {
          const u = UNIT_MAP_SHORT[mWin[2].toLowerCase()] || mWin[2];
          return raw.replace(trimmed, () => mWin[1] + ' ' + u + '限额');
        }
        const mRel = trimmed.match(RE_REL_TIME);
        if (mRel) {
          const unit = REL_UNIT_MAP[mRel[2].toLowerCase()] || mRel[2];
          return raw.replace(trimmed, () => mRel[1] + ' ' + unit + '前');
        }
        if (RE_ATTACHED_COUNT.test(trimmed)) return raw.replace(RE_ATTACHED_COUNT, '$1 个附件');
        const mRunSub = trimmed.match(RE_TASKS_SUBAGENTS_RUNNING);
        if (mRunSub) {
          const kindLow = mRunSub[2].toLowerCase();
          const kindZh = kindLow === 'subagents/tasks' ? '个子代理/任务' : kindLow.startsWith('sub') ? '个子代理' : '个任务';
          return raw.replace(trimmed, () => mRunSub[1] + ' ' + kindZh + '运行中');
        }
        if (RE_SUBAGENTS_BLOCKED.test(trimmed)) return raw.replace(RE_SUBAGENTS_BLOCKED, '$1 个子代理已阻塞');
        if (RE_BLOCKED_COUNT.test(trimmed)) return raw.replace(RE_BLOCKED_COUNT, '$1 项已阻塞');
        if (RE_WAITING_COUNT.test(trimmed)) return raw.replace(RE_WAITING_COUNT, '$1 项等待中');
        if (RE_SUBAGENTS_COUNT.test(trimmed)) return raw.replace(RE_SUBAGENTS_COUNT, '$1 个子代理');
        if (RE_BG_TASKS_COUNT.test(trimmed)) return raw.replace(RE_BG_TASKS_COUNT, '$1 个后台任务');
        if (RE_TASKS_COUNT.test(trimmed)) return raw.replace(RE_TASKS_COUNT, '$1 个任务');
        if (RE_FILES_COUNT.test(trimmed)) return raw.replace(RE_FILES_COUNT, '$1 个文件');
        if (RE_AGENTS_LIVE_PREVIEW_UNAVAIL.test(trimmed)) {
          return raw.replace(RE_AGENTS_LIVE_PREVIEW_UNAVAIL, '$1 个智能体正在运行，暂不可用实时预览');
        }
        if (RE_MODELS_SELECTED.test(trimmed)) return raw.replace(RE_MODELS_SELECTED, '已选择 $1 个模型');
        const mStepsProg = trimmed.match(RE_STEPS_PROGRESS);
        if (mStepsProg) {
          let out = mStepsProg[1] + '/' + mStepsProg[2] + ' 步';
          if (mStepsProg[3]) out += ' · ' + mStepsProg[3] + ' 失败';
          if (mStepsProg[4]) out += ' · ' + mStepsProg[4] + ' 跳过';
          return raw.replace(trimmed, () => out);
        }
        if (RE_FAILED_COUNT.test(trimmed)) return raw.replace(RE_FAILED_COUNT, '$1 失败');
        if (RE_SKIPPED_COUNT.test(trimmed)) return raw.replace(RE_SKIPPED_COUNT, '$1 跳过');
        if (RE_BROWSER_STEPS_COUNT.test(trimmed)) return raw.replace(RE_BROWSER_STEPS_COUNT, '$1 个浏览器步骤');
        if (RE_UPDATES_COUNT.test(trimmed)) return raw.replace(RE_UPDATES_COUNT, '$1 条进展');
        if (RE_FILES_CHANGED.test(trimmed)) return raw.replace(RE_FILES_CHANGED, '$1 个文件变更');
        if (RE_TOOLS.test(trimmed)) return raw.replace(RE_TOOLS, '$1 个工具');
        if (RE_DEMOTED.test(trimmed)) return raw.replace(RE_DEMOTED, '$1 项已降级');
        if (RE_EXCLUDED.test(trimmed)) return raw.replace(RE_EXCLUDED, '$1 项已排除');
        if (RE_TOOLS_EXCLUDED.test(trimmed)) return raw.replace(RE_TOOLS_EXCLUDED, '$1 个工具已排除');
        const mToolsEn = trimmed.match(RE_TOOLS_ENABLED_DISABLED);
        if (mToolsEn) {
          return raw.replace(trimmed, () => (mToolsEn[2].toLowerCase() === 'enabled' ? '已启用 ' : '已禁用 ') + mToolsEn[1] + ' 个工具');
        }
        if (RE_ACCOUNTS_COUNT.test(trimmed)) return raw.replace(RE_ACCOUNTS_COUNT, '$1 个账号');
        if (RE_MCP_FAILED_START.test(trimmed)) return raw.replace(RE_MCP_FAILED_START, '$1 个 MCP 服务器启动失败');
        if (RE_CUSTOM_FAILED_LOAD.test(trimmed)) return raw.replace(RE_CUSTOM_FAILED_LOAD, '$1 项自定义配置加载失败');
        if (RE_N_TOOLS_MCP_EXCLUDED.test(trimmed)) {
          return raw.replace(RE_N_TOOLS_MCP_EXCLUDED, '此 MCP 服务器中的 $1 个工具（$2 tokens）超出自定义配置预算，已从上下文中排除。');
        }
        if (RE_ACTIVE_CONVS.test(trimmed)) return raw.replace(RE_ACTIVE_CONVS, '$1 个进行中的会话');
        if (RE_PINNED_CONVS.test(trimmed)) return raw.replace(RE_PINNED_CONVS, '$1 个置顶对话');
        if (RE_ARCHIVED_CONVS.test(trimmed)) return raw.replace(RE_ARCHIVED_CONVS, '$1 个已归档对话');
        if (RE_NEEDING_INPUT.test(trimmed)) return raw.replace(RE_NEEDING_INPUT, '$1 项等待您的回复');
        if (RE_PROJECTS_COUNT.test(trimmed)) return raw.replace(RE_PROJECTS_COUNT, '$1 个项目');
        if (RE_CALLS_MB.test(trimmed)) return raw.replace(RE_CALLS_MB, '$1 次通话 · $2');
        if (RE_WAITING_ON_YOU.test(trimmed)) return raw.replace(RE_WAITING_ON_YOU, '$1 项等待您处理');
        if (RE_HIDDEN_HOSTS.test(trimmed)) return raw.replace(RE_HIDDEN_HOSTS, '$1 个隐藏主机');
        if (RE_COMMENTS_COUNT.test(trimmed)) return raw.replace(RE_COMMENTS_COUNT, '$1 条评论');
        if (RE_DRAFTS_COUNT.test(trimmed)) return raw.replace(RE_DRAFTS_COUNT, '$1 份草稿');
        if (RE_LINES_ABOVE_HIDDEN.test(trimmed)) return raw.replace(RE_LINES_ABOVE_HIDDEN, '上方已隐藏 $1 行');
        if (RE_TURNS_COUNT.test(trimmed)) return raw.replace(RE_TURNS_COUNT, '$1 轮对话');
        if (RE_N_OF_M_TASKS_DONE.test(trimmed)) return raw.replace(RE_N_OF_M_TASKS_DONE, '已完成 $1 / $2 项任务');
        if (RE_N_OF_M.test(trimmed)) return raw.replace(RE_N_OF_M, '$1 / $2');
        if (RE_HELP_AND_SIDE_Q.test(trimmed)) return raw.replace(RE_HELP_AND_SIDE_Q, '$1 条帮助 · $2 个旁路提问');
        if (RE_N_HELP.test(trimmed)) return raw.replace(RE_N_HELP, '$1 条帮助');
        if (RE_N_SIDE_Q.test(trimmed)) return raw.replace(RE_N_SIDE_Q, '$1 个旁路提问');
        if (RE_N_QUESTIONS.test(trimmed)) return raw.replace(RE_N_QUESTIONS, '$1 个问题');
        if (RE_FILES_WITH_CHANGES.test(trimmed)) return raw.replace(RE_FILES_WITH_CHANGES, '$1 个有变更的文件');
        if (RE_CONFLICTS_COUNT.test(trimmed)) return raw.replace(RE_CONFLICTS_COUNT, '$1 处冲突');
        if (RE_INSERTIONS_COUNT.test(trimmed)) return raw.replace(RE_INSERTIONS_COUNT, '新增 $1 处 (+)');
        if (RE_DELETIONS_COUNT.test(trimmed)) return raw.replace(RE_DELETIONS_COUNT, '删除 $1 处 (-)');
        if (RE_ROWS_OF_TOTAL.test(trimmed)) return raw.replace(RE_ROWS_OF_TOTAL, '$1 / $2 行');
        if (RE_ROWS_COUNT.test(trimmed)) return raw.replace(RE_ROWS_COUNT, '$1 行');
        if (RE_REPLIES_COUNT.test(trimmed)) return raw.replace(RE_REPLIES_COUNT, '$1 条回复');
        if (RE_PEOPLE_COUNT.test(trimmed)) return raw.replace(RE_PEOPLE_COUNT, '$1 人');
        if (RE_OTHERS_COUNT.test(trimmed)) return raw.replace(RE_OTHERS_COUNT, '其他 $1 人');
      } else {
        if (c0 === 40) {
        if (RE_PAREN_SUBAGENTS.test(trimmed)) return raw.replace(RE_PAREN_SUBAGENTS, '($1 个子代理)');
      } else if (c0 === 43) {
        if (RE_PLUS_ATTACHMENTS.test(trimmed)) return raw.replace(RE_PLUS_ATTACHMENTS, '+$1 个附件');
        if (RE_PLUS_MORE_LINES.test(trimmed)) return raw.replace(RE_PLUS_MORE_LINES, '还有 $1 行');
      } else if (c0 === 8230 || c0 === 46) {
        if (RE_ELLIPSIS_LINES_HIDDEN.test(trimmed)) return raw.replace(RE_ELLIPSIS_LINES_HIDDEN, '…（上方已隐藏 $1 行）');
        if (RE_ELLIPSIS_LINES.test(trimmed)) return raw.replace(RE_ELLIPSIS_LINES, '… $1 行');
      } else if (c0 === 60) {
        if (RE_PCT_LEFT.test(trimmed)) return raw.replace(RE_PCT_LEFT, '$1% 剩余');
        if (RE_PCT_USED.test(trimmed)) return raw.replace(RE_PCT_USED, '$1% 已用');
        if (RE_PCT_OF_CTX_USED.test(trimmed)) return raw.replace(RE_PCT_OF_CTX_USED, '上下文窗口已用 $1%');
        const mTokOf = trimmed.match(RE_TOKENS_OF_TOKENS);
        if (mTokOf) {
          return raw.replace(trimmed, () => mTokOf[1] + ' / ' + mTokOf[2] + ' tokens' + (mTokOf[3] ? ' 已用' : ''));
        }
      } else if (c0 === 64) {
        const mSwarm = trimmed.match(RE_SWARM_MEMBER_STATUS);
        if (mSwarm) {
          const stLow = mSwarm[2].toLowerCase();
          const stZh = stLow === 'looks stuck' ? '似乎卡住了' : stLow === 'hit an error' ? '遇到错误' : '额度已用尽';
          return raw.replace(trimmed, () => '@' + mSwarm[1] + ' ' + stZh);
        }
      } else if (c0 === 9888) {
        const mRendErr = trimmed.match(RE_RENDER_ERROR_CALLOUT);
        if (mRendErr) {
          const what = mRendErr[1] === 'LaTeX' ? 'LaTeX' : 'Mermaid 图表';
          return raw.replace(trimmed, () => '⚠️ ' + what + ' 渲染失败：' + mRendErr[2].trim());
        }
      }

      if (trimmed.length < 72) {
        if (trimmed.endsWith('Sends immediately')) {
          const mKey = trimmed.match(RE_KEY_SEND_IMMEDIATELY);
          if (mKey) return raw.replace(trimmed, () => mKey[1] + ' 立即发送');
        } else if (trimmed.endsWith('Queues after the turn')) {
          const mKey = trimmed.match(RE_KEY_QUEUES_AFTER);
          if (mKey) return raw.replace(trimmed, () => mKey[1] + ' 加入本轮后排队发送');
        } else if (trimmed.endsWith('sends next in queue')) {
          const mKey = trimmed.match(RE_KEY_EMPTY_NEXT_QUEUE);
          if (mKey) return raw.replace(trimmed, () => mKey[1] + ' 输入为空时发送队列下一条');
        }
      }

      const firstUpper = trimmed[0].toUpperCase();
      if (firstUpper === 'S') {
        if (RE_SEE_ALL.test(trimmed)) return raw.replace(RE_SEE_ALL, '查看全部 ($1)');
        if (RE_SEND_ALL.test(trimmed)) return raw.replace(RE_SEND_ALL, '全部发送 ($1)');
        if (RE_SHOW_ALL_PAREN.test(trimmed)) return raw.replace(RE_SHOW_ALL_PAREN, '显示全部 ($1)');
        if (RE_SHOW_ALL_HIDDEN.test(trimmed)) return raw.replace(RE_SHOW_ALL_HIDDEN, '显示全部（已隐藏 $1 项）');
        if (RE_SHOW_IN_SIDEBAR.test(trimmed)) return raw.replace(RE_SHOW_IN_SIDEBAR, '在侧边栏显示 ($1/$2)');
        if (RE_SHOW_BREAKDOWNS.test(trimmed)) return raw.replace(RE_SHOW_BREAKDOWNS, '展开明细 ($1 项)');
        if (RE_SHOW_MORE_SUBAGENTS.test(trimmed)) return raw.replace(RE_SHOW_MORE_SUBAGENTS, '显示另外 $1 个子代理');
        if (RE_SHOW_EARLIER_STEPS.test(trimmed)) return raw.replace(RE_SHOW_EARLIER_STEPS, '展开 $1 个更早步骤');
        const mEarlierPosts = trimmed.match(RE_SHOW_EARLIER_POSTS);
        if (mEarlierPosts) {
          return raw.replace(
            trimmed,
            () => '显示更早的 ' + mEarlierPosts[1] + ' 条帖子' + (mEarlierPosts[2] ? '（还有 ' + mEarlierPosts[2] + ' 条）' : '')
          );
        }
        if (RE_SHOW_SUBMITTED.test(trimmed)) return raw.replace(RE_SHOW_SUBMITTED, '显示已提交 ($1)');
        if (RE_SHOW_MORE_PAREN.test(trimmed)) return raw.replace(RE_SHOW_MORE_PAREN, '显示更多 ($1)');
        if (RE_SHOW_N_MORE.test(trimmed)) return raw.replace(RE_SHOW_N_MORE, '再显示 $1 项...');
        if (RE_SHOWING_BROWSER_STEPS.test(trimmed)) return raw.replace(RE_SHOWING_BROWSER_STEPS, '显示最近 $1 个浏览器步骤');
        if (RE_SHOW_HOST_AGAIN.test(trimmed)) return raw.replace(RE_SHOW_HOST_AGAIN, '在列表中重新显示 $1');
        if (RE_SHOWING_HOST_AGAIN.test(trimmed)) return raw.replace(RE_SHOWING_HOST_AGAIN, '已重新显示 $1');
        if (RE_START_BEST_OF.test(trimmed)) return raw.replace(RE_START_BEST_OF, '开始 $1 选 1 (Best-of-$1)');
        if (RE_STOP_N_SELECTED.test(trimmed)) return raw.replace(RE_STOP_N_SELECTED, '停止所选 $1 项');
        const mVoiceChat = trimmed.match(RE_VOICE_CHAT_STARTED_STOPPED);
        if (mVoiceChat) {
          const isStarted = mVoiceChat[1] === 'Started';
          const tail = isStarted ? mVoiceChat[2].trim() : formatCompactDurationZh(mVoiceChat[2]);
          return raw.replace(trimmed, () => (isStarted ? '已开始语音对话 · ' : '已结束语音对话 · ') + tail);
        }
        const mStartSub = trimmed.match(RE_STARTING_SUBAGENTS);
        if (mStartSub) {
          return raw.replace(trimmed, () => (mStartSub[1].toLowerCase() === 'starting' ? '正在启动 ' : '已启动 ') + mStartSub[2] + ' 个子代理');
        }
        if (RE_STARTED_QUOTED.test(trimmed)) return raw.replace(RE_STARTED_QUOTED, '已启动“$1”。');
        if (RE_STILL_THINKING.test(trimmed)) return raw.replace(RE_STILL_THINKING, '仍在思考，已用时 $1 秒');
        if (RE_SEND_MESSAGE_SHORTCUT.test(trimmed)) return raw.replace(RE_SEND_MESSAGE_SHORTCUT, '发送消息 $1');
        if (RE_SORT_FILTER_ACTIVE.test(trimmed)) return raw.replace(RE_SORT_FILTER_ACTIVE, '排序与筛选对话（已启用 $1 项）');
        if (RE_SCROLL_BOTTOM_UNREAD.test(trimmed)) return raw.replace(RE_SCROLL_BOTTOM_UNREAD, '滚动到底部（$1 条未读）');
        const mSeeMore = trimmed.match(RE_SEE_N_MORE);
        if (mSeeMore) {
          const suffix = mSeeMore[2] ? ' ' + (lookupDict(mSeeMore[2].trim()) || mSeeMore[2].trim()) : '';
          return raw.replace(trimmed, () => '查看另外 ' + mSeeMore[1] + ' 项' + suffix);
        }
        const mSeeShelf = trimmed.match(RE_SEE_MORE_LESS_SHELF);
        if (mSeeShelf) {
          const isMore = mSeeShelf[1].toLowerCase() === 'more';
          return raw.replace(trimmed, () => (isMore ? '在 ' + mSeeShelf[2] + ' 中查看更多' : '收起 ' + mSeeShelf[2] + ' 中的更多内容'));
        }
        if (RE_SEARCH_MARKETPLACE.test(trimmed)) return raw.replace(RE_SEARCH_MARKETPLACE, '在插件市场中搜索“$1”');
        if (RE_SIGN_IN_TO_REMOTELY.test(trimmed)) return raw.replace(RE_SIGN_IN_TO_REMOTELY, '远程登录到 $1');
        if (RE_SIGN_IN_TO.test(trimmed)) return raw.replace(RE_SIGN_IN_TO, '登录到 $1');
        if (RE_SAVE_RULE_ALLOW.test(trimmed)) return raw.replace(RE_SAVE_RULE_ALLOW, '保存规则以始终允许 $1？');
        if (RE_SITE_DATA_CLEARED.test(trimmed)) return raw.replace(RE_SITE_DATA_CLEARED, '已清除 $1 的网站数据。');
        if (RE_SSH_CONFIG_PATH.test(trimmed)) return raw.replace(RE_SSH_CONFIG_PATH, 'SSH 配置 ($1)');
        const mSelWt = trimmed.match(RE_SELECT_WORKTREE_ENV);
        if (mSelWt) {
          return raw.replace(trimmed, () => (mSelWt[1] === 'Worktree' ? '选择 Worktree' : '选择环境') + ' (' + mSelWt[2] + ')');
        }
        const mHoliday = trimmed.match(RE_HOLIDAY_DETAILS_THROUGH);
        if (mHoliday) {
          const mKey = mHoliday[1].toLowerCase();
          const mNum = MONTH_SHORT_MAP[mKey] || MONTH_LONG_MAP[mKey];
          if (mNum) {
            return raw.replace(trimmed, () => mNum + ' 月 ' + mHoliday[2] + ' 日前展示节日细节');
          }
        }
        const mFeedbackAs = trimmed.match(RE_SEND_FEEDBACK_AS);
        if (mFeedbackAs) return raw.replace(trimmed, () => '以 ' + mFeedbackAs[1] + ' 的身份发送反馈');
        if (RE_SEARCH_GOOGLE.test(trimmed)) return raw.replace(RE_SEARCH_GOOGLE, (_, q) => '使用 Google 搜索“' + q + '”');
        if (trimmed.startsWith('Searching ') && !isInHeaderOrBreadcrumb(contextEl)) {
          const mSearch = trimmed.match(RE_EPHEMERAL_ACTIVE);
          if (mSearch) {
            const noun = EPHEMERAL_NOUN_MAP[mSearch[2].toLowerCase()];
            const out = noun ? EPHEMERAL_VERB_MAP[mSearch[1]] + noun : EPHEMERAL_VERB_MAP[mSearch[1]] + ' ' + mSearch[2];
            return raw.replace(trimmed, () => out);
          }
        }
      } else if (firstUpper === 'P') {
        if (RE_PERM_DELETE.test(trimmed)) {
          return raw.replace(RE_PERM_DELETE, (_, target, cnt) => '永久删除 ' + target + ' 及 ' + cnt + ' 个进行中的会话。');
        }
        const mPrevUnavail = trimmed.match(RE_PREVIEW_UNAVAILABLE_REASON);
        if (mPrevUnavail) {
          return raw.replace(trimmed, () => '无法预览 — ' + mPrevUnavail[1].trim());
        }
        const mProjSt = trimmed.match(RE_PROJ_WS_STATUS);
        if (mProjSt) {
          const nZh = NOUN_PROJ_WS_MAP[mProjSt[1].toLowerCase()] || mProjSt[1];
          return raw.replace(trimmed, () => nZh + (mProjSt[2].toLowerCase() === 'archived' ? '已归档' : '已删除'));
        }
        const mPinProj = trimmed.match(RE_PIN_ENTIRE_PROJ_WS);
        if (mPinProj) return raw.replace(trimmed, () => '置顶整个' + NOUN_PROJ_WS_MAP[mPinProj[1].toLowerCase()]);
        if (RE_PLUGIN_COLON.test(trimmed)) return raw.replace(RE_PLUGIN_COLON, '插件：$1');
        if (RE_PROCEED_UNSAFE.test(trimmed)) return raw.replace(RE_PROCEED_UNSAFE, '继续前往 $1（不安全）');
        if (RE_PUSH_COMMITS_TO.test(trimmed)) return raw.replace(RE_PUSH_COMMITS_TO, '推送 $1 个提交至 $2');
        if (RE_PUBLISH_TO_ORIGIN.test(trimmed)) return raw.replace(RE_PUBLISH_TO_ORIGIN, '发布 $1 到 origin');
        if (RE_PROCEED_PLAN_COMMENTS.test(trimmed)) return raw.replace(RE_PROCEED_PLAN_COMMENTS, '按实施计划继续并附上 $1 条评论');
        if (RE_POST_SEQ_NOT_FOUND.test(trimmed)) return raw.replace(RE_POST_SEQ_NOT_FOUND, '未找到第 #$1 条帖子');
      } else if (firstUpper === 'G') {
        if (RE_GENERATION_STEPS.test(trimmed)) return raw.replace(RE_GENERATION_STEPS, '生成步骤 ($1)');
        const mGoBoard = trimmed.match(RE_GO_TO_BOARD_SHORT);
        if (mGoBoard) {
          return raw.replace(trimmed, () => '前往第 #' + mGoBoard[1] + ' 条' + (mGoBoard[2] ? '（' + mGoBoard[2] + '）' : ''));
        }
      } else if (firstUpper === 'Q') {
        if (RE_QUESTION_OF.test(trimmed)) return raw.replace(RE_QUESTION_OF, '第 $1 / $2 个问题');
      } else if (firstUpper === 'W' || firstUpper === 'M') {
        const mNamed = trimmed.match(RE_NAMED_LIMIT_RESETS);
        if (mNamed) {
          const pZh = NAMED_PERIOD_MAP[mNamed[1].toLowerCase()] || mNamed[1];
          return raw.replace(trimmed, () => pZh + '限额，' + formatCompactDurationZh(mNamed[2]) + '后重置');
        }
        if (firstUpper === 'W') {
          if (RE_WORKED_FOR_UPDATES.test(trimmed)) {
            return raw.replace(
              RE_WORKED_FOR_UPDATES,
              (_, dur, cnt) => '已工作 ' + formatCompactDurationZh(dur) + ' · ' + cnt + ' 条进展'
            );
          }
          if (RE_WORKED_FOR.test(trimmed)) {
            return raw.replace(RE_WORKED_FOR, (_, dur) => '已工作 ' + formatCompactDurationZh(dur));
          }
          if (RE_WORKING_DOT_SEC.test(trimmed)) {
            return raw.replace(RE_WORKING_DOT_SEC, (_, dur) => '工作中 · ' + formatCompactDurationZh(dur));
          }
          if (RE_WORKING_FOR_AT.test(trimmed)) return raw.replace(RE_WORKING_FOR_AT, '正为 @$1 执行任务');
          if (RE_WSL_DISTRO.test(trimmed)) return raw.replace(RE_WSL_DISTRO, 'WSL：$1');
          const mOverage = trimmed.match(RE_OVERAGE_DESC);
          if (mOverage) {
            const p = mOverage[1].trim();
            return raw.replace(
              trimmed,
              () => '开启后，当模型配额用尽时，' + p + ' 将使用您的 AI 积分继续响应模型请求。' + p + ' 始终会优先消耗您的模型配额，再使用 AI 积分。'
            );
          }
          if (RE_WAITING_FOR_APPROVAL.test(trimmed)) return raw.replace(RE_WAITING_FOR_APPROVAL, '等待批准：$1');
          if (RE_WAITING_FOR_TIMERS.test(trimmed)) return raw.replace(RE_WAITING_FOR_TIMERS, '等待 $1 个计时器');
          if (RE_WAITING_ON_AT.test(trimmed)) return raw.replace(RE_WAITING_ON_AT, '等待 @$1');
          const mWaitCnt = trimmed.match(RE_WAITING_ON_COUNT);
          if (mWaitCnt) {
            const kZh = mWaitCnt[2].toLowerCase().startsWith('sub') ? ' 个子代理' : ' 个后台任务';
            return raw.replace(trimmed, () => '正在等待 ' + mWaitCnt[1] + kZh);
          }
          if (trimmed.startsWith('Waiting ') && !isInHeaderOrBreadcrumb(contextEl)) {
            if (RE_WAITING_FOR_TARGET.test(trimmed)) return raw.replace(RE_WAITING_FOR_TARGET, '正在等待 $1');
            if (RE_WAITING_ON_TARGET.test(trimmed)) return raw.replace(RE_WAITING_ON_TARGET, '正在等待 $1');
          }
        } else {
          const mModelRetry = trimmed.match(RE_MODEL_UNAVAIL_RETRY);
          if (mModelRetry) {
            const sPart = mModelRetry[1] ? mModelRetry[1] + ' 秒后重试' : '正在重试';
            const aPart = mModelRetry[2] ? '（第 ' + mModelRetry[2] + '/' + mModelRetry[3] + ' 次尝试）' : '';
            return raw.replace(trimmed, () => '模型暂不可用，' + sPart + aPart);
          }
          if (RE_MAX_ATTACHMENTS.test(trimmed)) return raw.replace(RE_MAX_ATTACHMENTS, '已达到最多 $1 个附件的上限');
          if (RE_MSG_QUEUED_COUNT.test(trimmed)) return raw.replace(RE_MSG_QUEUED_COUNT, '消息已加入队列，当前队列中共有 $1 条消息。');
          if (RE_MARKED_AS_READ.test(trimmed)) return raw.replace(RE_MARKED_AS_READ, '已将 $1 个对话标为已读');
          const mMoveProj = trimmed.match(RE_MOVE_TO_PROJ_WS);
          if (mMoveProj) return raw.replace(trimmed, () => '移动到' + NOUN_PROJ_WS_MAP[mMoveProj[1].toLowerCase()]);
          if (RE_MOVE_CONV_TO.test(trimmed)) return raw.replace(RE_MOVE_CONV_TO, '将此对话移动到“$1”？');
          const mMonthly = trimmed.match(RE_MONTHLY_ON_THE);
          if (mMonthly) {
            return raw.replace(trimmed, () => '每月 ' + mMonthly[1] + ' 日 ' + formatTimeListZh(mMonthly[2]));
          }
        }
      } else if (firstUpper === 'T') {
        if (RE_THOUGHT_FOR.test(trimmed)) {
          return raw.replace(RE_THOUGHT_FOR, (_, dur) => '已思考 ' + formatCompactDurationZh(dur));
        }
        const mThinkFor = trimmed.match(RE_THINKING_FOR);
        if (mThinkFor) {
          const ell = trimmed.endsWith('…') || trimmed.endsWith('...') ? '…' : '';
          return raw.replace(trimmed, () => '正在思考 ' + formatCompactDurationZh(mThinkFor[1]) + ell);
        }
        const mThinkPar = trimmed.match(RE_THINKING_PAREN);
        if (mThinkPar) return raw.replace(trimmed, () => '思考中（' + formatCompactDurationZh(mThinkPar[1]) + '）…');
        if (RE_TURNS_RANGE.test(trimmed)) return raw.replace(RE_TURNS_RANGE, '第 $1–$2 轮对话');
        if (RE_TURN_N.test(trimmed)) return raw.replace(RE_TURN_N, '第 $1 轮对话');
        const mRelDayT = trimmed.match(RE_REL_DAY_TIME);
        if (mRelDayT) {
          const dZh = mRelDayT[1].toLowerCase() === 'today' ? '今天' : '明天';
          return raw.replace(trimmed, () => dZh + ' ' + mRelDayT[2]);
        }
        if (RE_THIS_WIN_REMOTE.test(trimmed)) {
          return raw.replace(RE_THIS_WIN_REMOTE, '此窗口的智能体、文件与终端均运行在 $1 上。');
        }
        const mTrig = trimmed.match(RE_TRIGGERED_AGO);
        if (mTrig && !mTrig[1].startsWith('Triggered ')) {
          const rest = mTrig[1].trim();
          const restZh = computeTextTranslation(rest, contextEl) || rest;
          return raw.replace(trimmed, () => '触发于 ' + restZh);
        }
        if (IS_SWARM_PLUGIN_FRAME && RE_SWARM_TO.test(trimmed)) {
          return raw.replace(RE_SWARM_TO, '发给 $1');
        }
        if (RE_DELETE_RECORDINGS_CONFIRM.test(trimmed)) {
          return raw.replace(
            RE_DELETE_RECORDINGS_CONFIRM,
            '这将从您的设备中删除 $1 条通话录音（$2），此操作无法撤销。'
          );
        }
      } else if (firstUpper === 'E' || firstUpper === 'R' || firstUpper === 'L') {
        if (firstUpper === 'E') {
          if (RE_EXPORTING_PCT.test(trimmed)) return raw.replace(RE_EXPORTING_PCT, '正在导出 $1%');
          const mEvMH = trimmed.match(RE_EVERY_MIN_HR);
          if (mEvMH) {
            const dPrefix = mEvMH[3] ? translateScheduleDaysZh(mEvMH[3]) + ' ' : '';
            const uZh = mEvMH[2].toLowerCase().startsWith('min') ? ' 分钟' : ' 小时';
            return raw.replace(trimmed, () => dPrefix + '每 ' + mEvMH[1] + uZh);
          }
          const mEvHr = trimmed.match(RE_EVERY_HOUR);
          if (mEvHr) {
            const dPrefix = mEvHr[2] ? translateScheduleDaysZh(mEvHr[2]) + ' ' : '';
            return raw.replace(trimmed, () => dPrefix + '每小时' + (mEvHr[1] ? '第 ' + mEvHr[1] + ' 分' : ''));
          }
          const mEvRange = trimmed.match(RE_EVERY_HOUR_RANGE);
          if (mEvRange) {
            const dPrefix = mEvRange[3] ? translateScheduleDaysZh(mEvRange[3]) + ' ' : '';
            return raw.replace(trimmed, () => dPrefix + '每小时（' + mEvRange[1] + ' 至 ' + mEvRange[2] + '）');
          }
          if (RE_EXCEEDED_RULES_BUDGET.test(trimmed)) {
            return raw.replace(
              RE_EXCEEDED_RULES_BUDGET,
              '已超出规则 Token 预算。完整规则内容（$1 tokens）已在上下文中替换为轻量级文件路径指针。'
            );
          }
          if (RE_EXCEEDED_CUSTOM_BUDGET.test(trimmed)) {
            return raw.replace(RE_EXCEEDED_CUSTOM_BUDGET, '已超出自定义配置 Token 预算（$1 tokens），已从上下文中排除。');
          }
          const mEditProj = trimmed.match(RE_EDIT_PROJ_WS_NAME);
          if (mEditProj) return raw.replace(trimmed, () => '编辑' + NOUN_PROJ_WS_MAP[mEditProj[1].toLowerCase()] + '名称');
          if (RE_ENABLED_QUOTED.test(trimmed)) return raw.replace(RE_ENABLED_QUOTED, '已启用“$1”。');
          const mWrapE = trimmed.match(RE_WORD_WRAP);
          if (mWrapE) return raw.replace(trimmed, () => '开启自动换行' + (mWrapE[2] ? ' ' + mWrapE[2] : ''));
          if (RE_EVERYONE_IN_CH.test(trimmed)) return raw.replace(RE_EVERYONE_IN_CH, '#$1 中的所有人');
        }
        if (firstUpper === 'L') {
          if (RE_LOW_CONTRAST.test(trimmed)) {
            return raw.replace(RE_LOW_CONTRAST, '对比度较低（$1），文字可能难以阅读。');
          }
          const mLivePrev = trimmed.match(RE_LIVE_PREVIEW_UNAVAIL_DETAIL);
          if (mLivePrev) {
            const detail = mLivePrev[1].trim();
            return raw.replace(trimmed, () => '实时预览不可用 · ' + (lookupDict(detail) || detail));
          }
          if (RE_LOADING_EARLIER_POSTS.test(trimmed)) {
            return raw.replace(RE_LOADING_EARLIER_POSTS, '正在加载更早的帖子…（还有 $1 条）');
          }
        }
        if (firstUpper === 'R') {
          const mResets = trimmed.match(RE_RESETS_IN);
          if (mResets) {
            return raw.replace(trimmed, () => formatCompactDurationZh(mResets[1]) + '后重置');
          }
          const mRunsOn = trimmed.match(RE_RUNS_ON);
          if (mRunsOn) {
            return raw.replace(trimmed, () => '运行于 ' + mRunsOn[1].trim());
          }
          if (trimmed.startsWith('Reads ') && contextEl && contextEl.closest && contextEl.closest('[data-testid="automation-instructions-reads"]')) {
            const isRo = trimmed.endsWith(', read-only');
            const body = isRo ? trimmed.slice(6, -11).trim() : trimmed.slice(6).trim();
            return raw.replace(trimmed, () => '读取 ' + body + (isRo ? '，只读' : ''));
          }
          if (RE_RETRYING_TRANSCRIPTION.test(trimmed)) return raw.replace(RE_RETRYING_TRANSCRIPTION, '正在重试转写（第 $1 次尝试）…');
          if (RE_RESTORE_N_CLEARED.test(trimmed)) return raw.replace(RE_RESTORE_N_CLEARED, '恢复已清除的 $1 项');
          if (RE_RESET_N_CLEARED.test(trimmed)) return raw.replace(RE_RESET_N_CLEARED, '重置（已清除 $1 项）');
          if (RE_RESOLVED_TITLE.test(trimmed)) return raw.replace(RE_RESOLVED_TITLE, '已解决“$1”');
          const mRmProj = trimmed.match(RE_REMOVE_FROM_PROJ_WS);
          if (mRmProj) return raw.replace(trimmed, () => '从' + NOUN_PROJ_WS_MAP[mRmProj[1].toLowerCase()] + '移除');
          const mRmConv = trimmed.match(RE_REMOVE_CONV_FROM_PROJ_WS);
          if (mRmConv) return raw.replace(trimmed, () => '将此对话从所属' + NOUN_PROJ_WS_MAP[mRmConv[1].toLowerCase()] + '中移除？');
          if (RE_RESTARTED_QUOTED.test(trimmed)) return raw.replace(RE_RESTARTED_QUOTED, '已重启“$1”。');
          if (RE_REQUESTING_PERM.test(trimmed)) return raw.replace(RE_REQUESTING_PERM, '正在请求权限：$1');
          if (RE_REVIEW_N_COMMENTS.test(trimmed)) return raw.replace(RE_REVIEW_N_COMMENTS, '审阅 $1 条评论');
          const mRmRecent = trimmed.match(RE_REMOVE_HOST_RECENT);
          if (mRmRecent) {
            return raw.replace(trimmed, () => (mRmRecent[1] === 'Removed' ? '已从最近列表中移除 ' : '从最近列表中移除 ') + mRmRecent[2]);
          }
          if (RE_RUN_NAME_NOW.test(trimmed)) return raw.replace(RE_RUN_NAME_NOW, '立即运行 $1');
          if (RE_REACT_WITH.test(trimmed)) return raw.replace(RE_REACT_WITH, '回应 $1');
          if (RE_RETRY_EARLIER_POSTS.test(trimmed)) return raw.replace(RE_RETRY_EARLIER_POSTS, '重试加载更早的 $1 条帖子');
          if (trimmed.startsWith('Reconnect ') && RE_RECONNECT_NAMED.test(trimmed) && !isInHeaderOrBreadcrumb(contextEl)) {
            return raw.replace(RE_RECONNECT_NAMED, '重新连接 $1');
          }
        }
        if (RE_EPHEMERAL_SUMMARY.test(trimmed)) {
          const translatedSummary = trimmed
            .split(/,\s*/)
            .map((part) => translateEphemeralClause(part))
            .join('、');
          return raw.replace(trimmed, () => translatedSummary);
        }
        const mActive = trimmed.match(RE_EPHEMERAL_ACTIVE);
        if (mActive && !isInHeaderOrBreadcrumb(contextEl)) {
          const noun = EPHEMERAL_NOUN_MAP[mActive[2].toLowerCase()];
          const out = noun ? EPHEMERAL_VERB_MAP[mActive[1]] + noun : EPHEMERAL_VERB_MAP[mActive[1]] + ' ' + mActive[2];
          return raw.replace(trimmed, () => out);
        }
        if (firstUpper === 'R') {
          if (RE_RUNNING_FOR.test(trimmed)) {
            return raw.replace(RE_RUNNING_FOR, (_, dur) => '已运行 ' + formatCompactDurationZh(dur));
          }
          if (trimmed.startsWith('Running ') && RE_RUNNING_CMD.test(trimmed) && !isInHeaderOrBreadcrumb(contextEl)) {
            return raw.replace(RE_RUNNING_CMD, (_, cmd) => '正在运行 ' + cmd);
          }
        }
      } else if (firstUpper === 'D') {
        const mNamedD = trimmed.match(RE_NAMED_LIMIT_RESETS);
        if (mNamedD) {
          const pZh = NAMED_PERIOD_MAP[mNamedD[1].toLowerCase()] || mNamedD[1];
          return raw.replace(trimmed, () => pZh + '限额，' + formatCompactDurationZh(mNamedD[2]) + '后重置');
        }
        const mDaily = trimmed.match(RE_DAILY_AT);
        if (mDaily) return raw.replace(trimmed, () => '每日 ' + formatTimeListZh(mDaily[1]));
        if (RE_DELETED_RECORDINGS.test(trimmed)) return raw.replace(RE_DELETED_RECORDINGS, '已删除 $1 条录音 ($2)');
        if (RE_DELETED_COOKIES.test(trimmed)) return raw.replace(RE_DELETED_COOKIES, '已删除 $1 的 Cookie');
        if (RE_DETACHED_AT.test(trimmed)) return raw.replace(RE_DETACHED_AT, '游离 HEAD 于 $1');
        const mDelProj = trimmed.match(RE_DELETE_PROJ_WS);
        if (mDelProj) return raw.replace(trimmed, () => '删除' + NOUN_PROJ_WS_MAP[mDelProj[1].toLowerCase()]);
        if (RE_DELETED_QUOTED.test(trimmed)) return raw.replace(RE_DELETED_QUOTED, '已删除“$1”。');
        if (RE_DOMAINS_LIST.test(trimmed)) return raw.replace(RE_DOMAINS_LIST, '域名：$1');
        if (RE_DOWNLOADS_PCT.test(trimmed)) return raw.replace(RE_DOWNLOADS_PCT, '下载进度，$1% 已完成');
        const mWrapD = trimmed.match(RE_WORD_WRAP);
        if (mWrapD) return raw.replace(trimmed, () => '关闭自动换行' + (mWrapD[2] ? ' ' + mWrapD[2] : ''));
      } else if (firstUpper === 'U') {
        const mUpd = trimmed.match(RE_UPDATED_AT);
        if (mUpd) {
          return raw.replace(trimmed, () => formatUpdatedAtZh(mUpd[1], mUpd[2]));
        }
        if (trimmed.startsWith('Use ') && contextEl && contextEl.closest && contextEl.closest('[data-testid="voice-picker-use"]')) {
          if (RE_USE_VOICE.test(trimmed)) return raw.replace(RE_USE_VOICE, '使用 $1');
        }
        if (RE_USING_BROWSER_DUR.test(trimmed)) return raw.replace(RE_USING_BROWSER_DUR, '正在使用浏览器（$1）');
        const mBrActDur = trimmed.match(RE_USING_BROWSER_ACT_DUR);
        if (mBrActDur) {
          const act = mBrActDur[1].trim();
          return raw.replace(trimmed, () => '正在使用浏览器 · ' + (lookupDict(act) || act) + '（' + mBrActDur[2] + '）');
        }
        const mBrAct = trimmed.match(RE_USING_BROWSER_ACT);
        if (mBrAct) {
          const act = mBrAct[1].trim();
          return raw.replace(trimmed, () => '正在使用浏览器 · ' + (lookupDict(act) || act));
        }
        if (
          trimmed.startsWith('Using ') &&
          RE_USING_MIC.test(trimmed) &&
          contextEl &&
          contextEl.closest &&
          contextEl.closest('[data-testid*="voice"], [role="dialog"], [role="menu"]')
        ) {
          return raw.replace(RE_USING_MIC, '正在使用 $1');
        }
        if (RE_UPLOADING_FILE.test(trimmed)) return raw.replace(RE_UPLOADING_FILE, '正在上传 $1…');
        if (RE_UPLOAD_FAILED_FOR.test(trimmed)) return raw.replace(RE_UPLOAD_FAILED_FOR, '上传 $1 失败');
        const mUnpin = trimmed.match(RE_UNPIN_PROJ_WS);
        if (mUnpin) return raw.replace(trimmed, () => '取消置顶' + NOUN_PROJ_WS_MAP[mUnpin[1].toLowerCase()]);
        if (RE_USED_FOR.test(trimmed)) return raw.replace(RE_USED_FOR, '用途：$1');
        if (RE_UNABLE_LOAD_PDF.test(trimmed)) return raw.replace(RE_UNABLE_LOAD_PDF, '无法加载 PDF：$1');
      } else if (firstUpper === 'Z') {
        if (RE_ZIPPING_FOLDER.test(trimmed)) {
          return raw.replace(RE_ZIPPING_FOLDER, (_, folder) => '正在打包 ' + folder + '…');
        }
      } else if (firstUpper === 'Y') {
        const mPlan = trimmed.match(RE_YOUR_PLAN);
        if (mPlan) {
          return raw.replace(trimmed, () => '当前套餐：' + mPlan[1].trim());
        }
        const mSignInOn = trimmed.match(RE_SIGNING_IN_ON);
        if (mSignInOn) {
          return raw.replace(trimmed, () => '你正在 ' + mSignInOn[1].trim() + ' 上登录，登录状态仅保留在该设备上。');
        }
        const mCredNeed = trimmed.match(RE_CREDITS_NEEDED_BANNER);
        if (mCredNeed) {
          const needRaw = mCredNeed[1].trim();
          const needZh = needRaw.toLowerCase() === 'more' ? '更多' : '至少 ' + needRaw.replace(/^at least\s+/i, '');
          const modRaw = mCredNeed[2].trim();
          const modZh = modRaw.toLowerCase() === 'this model' ? '此模型' : ' ' + modRaw;
          const tail = mCredNeed[3] ? '您的套餐基础配额将于 ' + mCredNeed[3].trim() + ' 刷新。' : '';
          return raw.replace(
            trimmed,
            () => '您需要' + needZh + ' AI 积分才能发送消息。要立即继续使用' + modZh + '，请购买更多 AI 积分。' + tail
          );
        }
        const mUsed = trimmed.match(RE_USED_LIMIT);
        if (mUsed) {
          const degreeMap = { some: '部分', all: '全部', most: '大部分' };
          const typeMap = { weekly: '每周', '5-hour': '5 小时', 'five-hour': '5 小时', daily: '每日' };
          const degree = degreeMap[mUsed[1].toLowerCase()] || mUsed[1];
          const type = typeMap[mUsed[2].toLowerCase()] || mUsed[2];
          const timeStr = formatDurationWordsZh(mUsed[3]);
          return '您已消耗' + degree + type + '额度，将在 ' + timeStr + ' 后完全重置。';
        }
        const mNotUsed = trimmed.match(RE_NOT_USED_LIMIT);
        if (mNotUsed) {
          const typeMap = { weekly: '每周', '5-hour': '5 小时', 'five-hour': '5 小时', daily: '每日' };
          const type = typeMap[mNotUsed[1].toLowerCase()] || mNotUsed[1];
          return '您尚未消耗任何' + type + '额度。';
        }
        const mRelDayY = trimmed.match(RE_REL_DAY_TIME);
        if (mRelDayY) return raw.replace(trimmed, () => '昨天 ' + mRelDayY[2]);
      } else if (firstUpper === 'A') {
        const mCred = trimmed.match(RE_AVAILABLE_AI_CREDITS);
        if (mCred) {
          return raw.replace(trimmed, () => '可用 AI 积分：' + mCred[1].trim());
        }
        if (RE_AGENT_CHANGE_MODEL.test(trimmed)) return raw.replace(RE_AGENT_CHANGE_MODEL, '智能体：$1。可在模型菜单中切换。');
        if (RE_ALL_TOOLS_MCP_EXCLUDED.test(trimmed)) {
          return raw.replace(RE_ALL_TOOLS_MCP_EXCLUDED, '此 MCP 服务器中的全部工具（$1 tokens）超出自定义配置预算，已从上下文中排除。');
        }
        if (RE_ALLOWED_IN.test(trimmed)) return raw.replace(RE_ALLOWED_IN, '已在 $1 中允许');
        if (RE_ALL_CHANGES_SINCE.test(trimmed)) return raw.replace(RE_ALL_CHANGES_SINCE, '自 $1 以来的全部变更');
        const mArchProj = trimmed.match(RE_ARCHIVE_PROJ_WS);
        if (mArchProj) return raw.replace(trimmed, () => '归档' + NOUN_PROJ_WS_MAP[mArchProj[1].toLowerCase()]);
        if (RE_AND_N_OTHERS.test(trimmed)) return raw.replace(RE_AND_N_OTHERS, '以及其他 $1 人');
        if (trimmed.startsWith('Allow ') && trimmed.endsWith('?') && !isInHeaderOrBreadcrumb(contextEl)) {
          const mAllowTo = trimmed.match(RE_ALLOW_PLUGIN_TO);
          if (mAllowTo) return raw.replace(trimmed, () => '允许 ' + mAllowTo[1].trim() + ' 执行：' + mAllowTo[2].trim() + '？');
          const mAllowAct = trimmed.match(RE_ALLOW_ACTION);
          if (mAllowAct) {
            const act = mAllowAct[1].trim();
            return raw.replace(trimmed, () => '允许 ' + (lookupDict(act) || act) + '？');
          }
        }
      } else if (firstUpper === 'B') {
        const mBackTo = trimmed.match(RE_BACK_TO);
        if (mBackTo) {
          const dest = mBackTo[1].trim();
          return raw.replace(trimmed, () => '返回 ' + (lookupDict(dest) || dest));
        }
        if (RE_BRANCH_NO_LONGER_EXISTS.test(trimmed)) return raw.replace(RE_BRANCH_NO_LONGER_EXISTS, '分支 $1 已不存在');
      } else if (firstUpper === 'C') {
        const mCtxPct = trimmed.match(RE_CONTEXT_PCT);
        if (mCtxPct) {
          const extra = mCtxPct[2] ? mCtxPct[2].trim() : '';
          const extraZh = extra ? computeTextTranslation(extra, contextEl) || extra : '';
          return raw.replace(trimmed, () => '上下文窗口：' + mCtxPct[1] + '% 已用' + (extraZh ? '（' + extraZh + '）' : ''));
        }
        const mCtxTok = trimmed.match(RE_CONTEXT_TOK);
        if (mCtxTok) {
          return raw.replace(trimmed, () => '上下文窗口：' + mCtxTok[1] + ' / ' + mCtxTok[2] + ' tokens');
        }
        if (RE_COMMIT_N_CHANGES_TO.test(trimmed)) return raw.replace(RE_COMMIT_N_CHANGES_TO, '将 $1 个文件变更提交至');
        if (RE_COULD_NOT_LOAD_APP.test(trimmed)) return raw.replace(RE_COULD_NOT_LOAD_APP, '无法加载应用视图：$1');
        if (RE_COULD_NOT_LOAD_NAMED.test(trimmed)) return raw.replace(RE_COULD_NOT_LOAD_NAMED, '无法加载 $1：$2');
        if (RE_CLEARING_COOKIES.test(trimmed)) {
          return raw.replace(RE_CLEARING_COOKIES, '清除 $1 的 Cookie 与网站数据可能会使您退出该网站的登录状态。');
        }
        if (RE_COULD_NOT_CLEAR_SITE.test(trimmed)) return raw.replace(RE_COULD_NOT_CLEAR_SITE, '无法清除 $1 的网站数据。');
        if (RE_CHECKED_OUT_IN.test(trimmed)) return raw.replace(RE_CHECKED_OUT_IN, '已检出至 $1');
        if (RE_CONNECTING_TO.test(trimmed)) return raw.replace(RE_CONNECTING_TO, '正在连接 $1…');
        if (RE_COULDNT_CONNECT_TO.test(trimmed)) return raw.replace(RE_COULDNT_CONNECT_TO, '无法连接到 $1');
        if (RE_CONNECTED_TO.test(trimmed)) return raw.replace(RE_CONNECTED_TO, '已连接到 $1');
        if (RE_CREATED_AUTOMATION.test(trimmed)) return raw.replace(RE_CREATED_AUTOMATION, '已创建自动化任务“$1”。');
        const mCredExp = trimmed.match(RE_CRED_EXPIRE_IN);
        if (mCredExp) {
          return raw.replace(
            trimmed,
            () => '凭证将在 ' + formatDurationWordsZh(mCredExp[1]) + ' 后过期，请刷新凭证以保持此自动化任务运行。'
          );
        }
        const mCopyLink = trimmed.match(RE_COPY_LINK_TO);
        if (mCopyLink) return raw.replace(trimmed, () => (mCopyLink[1] === 'y' ? '复制链接：' : '已复制链接：') + mCopyLink[2]);
        if (RE_COORDINATOR_TASKS_DONE.test(trimmed)) return raw.replace(RE_COORDINATOR_TASKS_DONE, '协调器 · 已完成 $1 / $2');
        const mConf = trimmed.match(RE_CONFLICTS_WITH);
        if (mConf) {
          const extra = mConf[2]
            ? mConf[2].toLowerCase() === 'press enter to replace'
              ? '（按 Enter 替换）'
              : '（' + mConf[2] + '）'
            : '';
          return raw.replace(trimmed, () => '与“' + mConf[1] + '”冲突' + extra);
        }
        const mCopyProj = trimmed.match(RE_COPY_PROJ_WS_NAME);
        if (mCopyProj) return raw.replace(trimmed, () => '复制' + NOUN_PROJ_WS_MAP[mCopyProj[1].toLowerCase()] + '名称');
        if (trimmed.startsWith('Configure ') && RE_CONFIGURE_DIALOG.test(trimmed) && contextEl && contextEl.closest && contextEl.closest('[role="dialog"]')) {
          return raw.replace(RE_CONFIGURE_DIALOG, '配置 $1');
        }
      } else if (firstUpper === 'F') {
        if (RE_FINISH_SIGNING_IN.test(trimmed)) return raw.replace(RE_FINISH_SIGNING_IN, '请在浏览器中完成 $1 的登录。');
        if (RE_FORKED_FROM.test(trimmed)) return raw.replace(RE_FORKED_FROM, '分叉自 $1');
        if (IS_SWARM_PLUGIN_FRAME && RE_SWARM_FROM.test(trimmed)) return raw.replace(RE_SWARM_FROM, '来自 $1');
      } else if (firstUpper === 'H') {
        if (RE_HIDE_NON_ADMIN.test(trimmed)) return raw.replace(RE_HIDE_NON_ADMIN, '隐藏非管理员 ($1)');
        if (RE_HID_FROM_SIDEBAR.test(trimmed)) return raw.replace(RE_HID_FROM_SIDEBAR, '已从侧边栏隐藏 $1');
        if (RE_HIDE_FROM_LIST.test(trimmed)) return raw.replace(RE_HIDE_FROM_LIST, '从此列表中隐藏 $1');
        if (RE_HIDDEN_BY_POLICY.test(trimmed)) return raw.replace(RE_HIDDEN_BY_POLICY, '已由策略隐藏（$1）。');
        if (trimmed.startsWith('Hid ') && RE_HID_HOST.test(trimmed) && !isInHeaderOrBreadcrumb(contextEl)) return raw.replace(RE_HID_HOST, '已隐藏 $1');
      } else if (firstUpper === 'I') {
        const mInst = trimmed.match(RE_INSTALLED_OR_INCLUDED);
        if (mInst) {
          return raw.replace(trimmed, () => (mInst[1] === 'Installed in' ? '安装于 ' : '引用自 ') + mInst[2]);
        }
      } else if (firstUpper === 'N') {
        if (RE_NO_AUDIO_FROM.test(trimmed)) return raw.replace(RE_NO_AUDIO_FROM, '未检测到来自 $1 的音频');
        const mNewProj = trimmed.match(RE_NEW_PROJ_WS);
        if (mNewProj) return raw.replace(trimmed, () => '新建' + NOUN_PROJ_WS_MAP[mNewProj[1].toLowerCase()] + '...');
        if (RE_NO_MSGS_LAST_STEPS.test(trimmed)) return raw.replace(RE_NO_MSGS_LAST_STEPS, '最近 $1 步内无消息 · 加载更多');
        const mNoSet = trimmed.match(RE_NO_SETTINGS_MATCH);
        if (mNoSet) return raw.replace(trimmed, () => '没有匹配“' + mNoSet[1].trim() + '”的设置');
        if (RE_NO_SITES_MATCH.test(trimmed)) return raw.replace(RE_NO_SITES_MATCH, '没有匹配“$1”的网站。');
        if (RE_NO_MSGS_MATCHING.test(trimmed)) return raw.replace(RE_NO_MSGS_MATCHING, '已加载的消息中没有匹配“$1”的内容。');
        const mNoFound = trimmed.match(RE_NO_FOUND_FOR);
        if (mNoFound) {
          const kZh = NO_ITEMS_KIND_MAP[mNoFound[1].toLowerCase()] || mNoFound[1];
          return raw.replace(trimmed, () => '未找到与“' + mNoFound[2] + '”匹配的' + kZh);
        }
        if (RE_NOTHING_ON_PORT.test(trimmed)) return raw.replace(RE_NOTHING_ON_PORT, '端口 $1 上没有正在运行的服务');
        if (RE_NO_SERVER_PORT_REMOTE.test(trimmed)) {
          return raw.replace(RE_NO_SERVER_PORT_REMOTE, '远程工作区内的端口 $1 上没有服务在监听。请先启动服务或让智能体启动后再重试。');
        }
        if (RE_NO_HOSTS_IN_PATH.test(trimmed)) return raw.replace(RE_NO_HOSTS_IN_PATH, '$1 中暂无主机，请在上方输入。');
        const mNextRun = trimmed.match(RE_NEXT_RUN);
        if (mNextRun) {
          return raw.replace(trimmed, () => '下次运行：' + translateNextRunDayZh(mNextRun[1]) + '约 ' + mNextRun[2].trim());
        }
        const mNoItems = trimmed.match(RE_NO_ITEMS_YET);
        if (mNoItems) {
          return raw.replace(trimmed, () => '暂无' + (NO_ITEMS_KIND_MAP[mNoItems[1].toLowerCase()] || mNoItems[1]));
        }
        const mNoItemsMatch = trimmed.match(RE_NO_ITEMS_MATCH);
        if (mNoItemsMatch) {
          const kZh = NO_ITEMS_KIND_MAP[mNoItemsMatch[1].toLowerCase()] || mNoItemsMatch[1];
          return raw.replace(trimmed, () => '没有匹配“' + mNoItemsMatch[2] + '”的' + kZh);
        }
      } else if (firstUpper === 'O') {
        if (RE_OPEN_AT_MEMBER.test(trimmed)) return raw.replace(RE_OPEN_AT_MEMBER, '打开 @$1');
      } else if (firstUpper === 'V') {
        if (RE_VIEW_HELP_AND_SIDE_Q.test(trimmed)) return raw.replace(RE_VIEW_HELP_AND_SIDE_Q, '查看 $1 条帮助和 $2 个旁路提问');
        if (RE_VIEW_HELP_ITEMS.test(trimmed)) return raw.replace(RE_VIEW_HELP_ITEMS, '查看 $1 条帮助');
        if (RE_VIEW_SIDE_Q.test(trimmed)) return raw.replace(RE_VIEW_SIDE_Q, '查看 $1 个旁路提问');
      }

      if (firstUpper === 'S' && trimmed.length < 240) {
        const mSideStart = trimmed.match(RE_STARTED_SIDE_QUOTE);
        if (mSideStart) {
          const quote = mSideStart[2].trim();
          const zh = mSideStart[1] === 'during' ? '发起于「' + quote + '」期间' : '发起自「' + quote + '」';
          return raw.replace(trimmed, () => zh);
        }
      }

      if (trimmed.length < 40 && firstUpper === 'E') {
        const mExit = trimmed.match(RE_EXITED_CODE_ONLY);
        if (mExit) {
          return raw.replace(trimmed, () => '退出码 ' + mExit[1] + (mExit[2] ? '。' : ''));
        }
      }
      }
      if (trimmed.length < 240 && trimmed.includes('Exited with code')) {
        const mSumExit = trimmed.match(RE_SUMMARY_EXITED_CODE);
        if (mSumExit) {
          return raw.replace(trimmed, () => mSumExit[1].trim() + ' · 退出码 ' + mSumExit[2]);
        }
      }

      if (trimmed.length < 120 && trimmed.includes(', resets in ')) {
        const mGenLim = trimmed.match(RE_GENERIC_LIMIT_RESETS);
        if (mGenLim) {
          return raw.replace(trimmed, () => translateQuotaPrefixZh(mGenLim[1]) + '，' + formatCompactDurationZh(mGenLim[2]) + '后重置');
        }
      }
      if (trimmed.length < 100 && trimmed.includes(' at ')) {
        const mWeekAt = trimmed.match(RE_WEEKDAYS_AT);
        if (mWeekAt) {
          return raw.replace(trimmed, () => translateScheduleDaysZh(mWeekAt[1]) + ' ' + formatTimeListZh(mWeekAt[2]));
        }
      }
      if (trimmed.length < 120 && trimmed.includes(' reacted with ')) {
        const mReacted = trimmed.match(RE_REACTED_WITH);
        if (mReacted) {
          const who = mReacted[1].trim();
          return raw.replace(trimmed, () => (who === 'You' ? '你' : who) + ' 回应了 ' + mReacted[2].trim());
        }
      }
      if (trimmed.length < 220 && trimmed.includes(' is paused in ')) {
        const mPaused = trimmed.match(RE_CUA_PAUSED_IN);
        if (mPaused) {
          const ag = mPaused[1].trim();
          const agZh = ag.toLowerCase() === 'the agent' ? '智能体' : ag;
          return raw.replace(trimmed, () => agZh + '已在 ' + mPaused[2].trim() + ' 中暂停；画面仍会在此持续播放，恢复即可继续执行。');
        }
      }

      if (trimmed.endsWith(' (Archived)')) {
        return raw.replace(trimmed, () => trimmed.slice(0, -11).trim() + '（已归档）');
      }
      if (trimmed.endsWith(' (disabled by admin)')) {
        return raw.replace(trimmed, () => translateLabelOrText(trimmed.slice(0, -20), contextEl) + '（已由管理员禁用）');
      }
      if (trimmed.endsWith(', setup required')) {
        return raw.replace(trimmed, () => translateLabelOrText(trimmed.slice(0, -16), contextEl) + '，需要配置');
      }
      if (trimmed.endsWith(' · This computer')) {
        return raw.replace(trimmed, () => trimmed.slice(0, -16).trim() + ' · 本机');
      }
      if (trimmed.endsWith(' · Remote')) {
        return raw.replace(trimmed, () => trimmed.slice(0, -9).trim() + ' · 远程');
      }
      if (trimmed.endsWith(' (required)')) {
        return raw.replace(trimmed, () => translateLabelOrText(trimmed.slice(0, -11), contextEl) + '（必填）');
      }
      if (trimmed.endsWith(' (Intent Only)')) {
        const base = trimmed.slice(0, -14).trim();
        const mSteps = base.includes(' (Steps ') ? base.match(RE_STEPS_RANGE_SUFFIX) : null;
        if (mSteps) {
          return raw.replace(trimmed, () => translateLabelOrText(mSteps[1], contextEl) + '（步骤 ' + mSteps[2] + '）（仅意图）');
        }
        return raw.replace(trimmed, () => translateLabelOrText(base, contextEl) + '（仅意图）');
      }
      if (trimmed.length < 160 && trimmed.endsWith(')') && trimmed.includes(' (Steps ')) {
        const mStepsOnly = trimmed.match(RE_STEPS_RANGE_SUFFIX);
        if (mStepsOnly) {
          return raw.replace(trimmed, () => translateLabelOrText(mStepsOnly[1], contextEl) + '（步骤 ' + mStepsOnly[2] + '）');
        }
      }
      if (trimmed.endsWith(' · waiting for the pointer')) {
        return raw.replace(trimmed, () => trimmed.slice(0, -26).trim() + ' · 等待指针');
      }
      if (trimmed.endsWith(', read-only') && trimmed.length < 140) {
        return raw.replace(trimmed, () => trimmed.slice(0, -11).trim() + '，只读');
      }
      if (trimmed.length < 60 && trimmed.endsWith(' tokens')) {
        const mTok = trimmed.match(RE_LABEL_TOKENS);
        if (mTok) {
          const catZh = TOKEN_CAT_MAP[mTok[1].toLowerCase()] || lookupDict(mTok[1]) || mTok[1];
          return raw.replace(trimmed, () => catZh + '：' + mTok[2] + ' tokens');
        }
      }

      const lastCh = trimmed.charCodeAt(trimmed.length - 1);
      if (lastCh === 116 || lastCh === 84) {
        const mModLim = trimmed.match(RE_MODEL_NAMED_LIMIT);
        if (mModLim) {
          const pZh = NAMED_PERIOD_MAP[mModLim[2].toLowerCase()] || mModLim[2];
          return raw.replace(trimmed, () => mModLim[1].trim() + ' ' + pZh + '限额');
        }
      }

      return null;
    }

    function collectTextRun(node) {
      if ('previousSibling' in node && 'nextSibling' in node) {
        const prev = node.previousSibling;
        const next = node.nextSibling;
        if ((!prev || prev.nodeType !== 3) && (!next || next.nodeType !== 3)) return null;
        let first = node;
        let back = 0;
        while (first.previousSibling && first.previousSibling.nodeType === 3) {
          first = first.previousSibling;
          if (++back > 8) return null;
        }
        const run = [];
        let cur = first;
        while (cur && cur.nodeType === 3) {
          run.push(cur);
          if (run.length > 8) return null;
          cur = cur.nextSibling;
        }
        return run.length >= 2 ? run : null;
      }
      const parent = node.parentElement;
      const kids = parent && parent.childNodes;
      if (!kids || kids.length < 2) return null;
      let idx = -1;
      for (let i = 0; i < kids.length; i++) {
        if (kids[i] === node) {
          idx = i;
          break;
        }
      }
      if (idx === -1) return null;
      let start = idx;
      while (start > 0 && kids[start - 1] && kids[start - 1].nodeType === 3) {
        start--;
        if (idx - start > 8) return null;
      }
      let end = idx;
      while (end + 1 < kids.length && kids[end + 1] && kids[end + 1].nodeType === 3) {
        end++;
        if (end - start + 1 > 8) return null;
      }
      if (end - start + 1 < 2) return null;
      const run = [];
      for (let i = start; i <= end; i++) run.push(kids[i]);
      return run;
    }

    function isGroupIntact(groupMeta) {
      if (!groupMeta || !groupMeta.parent || !Array.isArray(groupMeta.nodes) || groupMeta.nodes.length < 2) {
        return false;
      }
      const parent = groupMeta.parent;
      if (parent.isConnected === false) return false;
      const nodes = groupMeta.nodes;
      const hasSiblingPtrs = 'nextSibling' in nodes[0] && 'previousSibling' in nodes[0];
      for (let i = 0; i < nodes.length; i++) {
        const k = nodes[i];
        if (!k || k.parentNode !== parent || k.isConnected === false) return false;
        const r = origTextMap.get(k);
        if (!r || r.groupMeta !== groupMeta || r.lastVal !== k.nodeValue || r.ver !== PATCH_VERSION) {
          return false;
        }
        if (hasSiblingPtrs && i + 1 < nodes.length && k.nextSibling !== nodes[i + 1]) {
          return false;
        }
      }
      if (hasSiblingPtrs) {
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (first.previousSibling && first.previousSibling.nodeType === 3) return false;
        if (last.nextSibling && last.nextSibling.nodeType === 3) return false;
      } else if (parent.childNodes) {
        const kids = parent.childNodes;
        let idx = -1;
        for (let i = 0; i < kids.length; i++) {
          if (kids[i] === nodes[0]) {
            idx = i;
            break;
          }
        }
        if (idx === -1 || idx + nodes.length > kids.length) return false;
        for (let i = 1; i < nodes.length; i++) {
          if (kids[idx + i] !== nodes[i]) return false;
        }
        if (idx > 0 && kids[idx - 1] && kids[idx - 1].nodeType === 3) return false;
        if (idx + nodes.length < kids.length && kids[idx + nodes.length] && kids[idx + nodes.length].nodeType === 3) {
          return false;
        }
      }
      return true;
    }

    function dissolveGroup(groupMeta) {
      if (!groupMeta) return;
      const parent = groupMeta.parent;
      if (parent) {
        const set = groupedParentsMap.get(parent);
        if (set) {
          set.delete(groupMeta);
          if (set.size === 0) groupedParentsMap.delete(parent);
        }
      }
      const nodes = groupMeta.nodes || [];
      for (let i = 0; i < nodes.length; i++) {
        const k = nodes[i];
        const r = origTextMap.get(k);
        if (r && r.groupMeta === groupMeta) {
          if (r.lastVal !== null && r.lastVal === k.nodeValue) {
            k.nodeValue = r.origRaw;
          }
          origTextMap.delete(k);
          untranslatedTextCache.delete(k);
          untranslatedRunCache.delete(k);
        }
      }
    }

    function restoreBrokenGroupsOnParent(parent) {
      if (!parent) return false;
      const set = groupedParentsMap.get(parent);
      if (!set || set.size === 0) return false;
      let dissolvedAny = false;
      const snapshot = Array.from(set);
      for (let i = 0; i < snapshot.length; i++) {
        const gm = snapshot[i];
        if (!isGroupIntact(gm)) {
          dissolveGroup(gm);
          dissolvedAny = true;
        }
      }
      return dissolvedAny;
    }

    function checkParentGroupIntegrity(target) {
      if (!target || target.nodeType !== 1) return false;
      const set = groupedParentsMap.get(target);
      if (!set || set.size === 0) return false;
      let needsParentScan = false;
      const snapshot = Array.from(set);
      for (let i = 0; i < snapshot.length; i++) {
        const gm = snapshot[i];
        if (!isGroupIntact(gm)) {
          let hasSurvivingNode = false;
          for (let j = 0; j < gm.nodes.length; j++) {
            const k = gm.nodes[j];
            if (k && k.parentNode === target && k.isConnected !== false) {
              hasSurvivingNode = true;
              break;
            }
          }
          if (hasSurvivingNode) {
            needsParentScan = true;
          } else {
            set.delete(gm);
            if (set.size === 0) groupedParentsMap.delete(target);
          }
        }
      }
      return needsParentScan;
    }

    function resolveTextGroup(node) {
      const parent = node.parentElement;
      if (!parent) return null;
      const kids = collectTextRun(node);
      if (!kids) return null;
      const firstRec = origTextMap.get(kids[0]);
      const firstMeta = firstRec && firstRec.groupMeta;
      if (firstMeta && firstMeta.nodes.length === kids.length && isGroupIntact(firstMeta)) {
        let sameRun = true;
        for (let i = 0; i < kids.length; i++) {
          if (firstMeta.nodes[i] !== kids[i]) {
            sameRun = false;
            break;
          }
        }
        if (sameRun) return { alreadyCurrent: true };
      }
      for (let i = 0; i < kids.length; i++) {
        const r = origTextMap.get(kids[i]);
        if (r && r.groupMeta && !isGroupIntact(r.groupMeta)) {
          dissolveGroup(r.groupMeta);
        }
      }
      const origs = [];
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i];
        const r = origTextMap.get(k);
        if (r && r.lastVal !== null && r.lastVal === k.nodeValue) {
          origs.push(r.origRaw);
        } else {
          origs.push(k.nodeValue || '');
        }
      }
      const rawJoined = origs.join('');
      const prevRunMiss = untranslatedRunCache.get(kids[0]);
      if (prevRunMiss && prevRunMiss.raw === rawJoined && prevRunMiss.ver === PATCH_VERSION && prevRunMiss.len === kids.length) {
        return null;
      }
      const joined = rawJoined.trim();
      if (!joined || !RE_HAS_ALPHA.test(joined) || isProtectedIdentifierText(joined, parent)) {
        untranslatedRunCache.set(kids[0], { raw: rawJoined, ver: PATCH_VERSION, len: kids.length });
        return null;
      }
      let v = resolveContextualDictTranslation(joined, parent, lookupDict(joined));
      if (typeof v !== 'string') v = computeTextTranslation(joined, parent, true);
      if (typeof v !== 'string') {
        untranslatedRunCache.set(kids[0], { raw: rawJoined, ver: PATCH_VERSION, len: kids.length });
        return null;
      }
      const finalVal =
        v.charCodeAt(0) === 0xff0c || v.charCodeAt(0) === 0x3002
          ? v + (/\s$/.test(rawJoined) ? ' ' : '')
          : rawJoined.replace(joined, () => v);
      return { kids, origs, v: finalVal };
    }

    function translateTextNode(node) {
      let currentVal = node.nodeValue;
      let rec = origTextMap.get(node);
      if (rec && rec.group && rec.groupMeta && !isGroupIntact(rec.groupMeta)) {
        dissolveGroup(rec.groupMeta);
        currentVal = node.nodeValue;
        rec = origTextMap.get(node);
      }

      const isIsolated =
        'previousSibling' in node &&
        'nextSibling' in node &&
        (!node.previousSibling || node.previousSibling.nodeType !== 3) &&
        (!node.nextSibling || node.nextSibling.nodeType !== 3);

      if (!currentVal && isIsolated && !(rec && rec.group)) return;

      if (isIsolated && !(rec && rec.group)) {
        if (rec && rec.lastVal === currentVal && rec.ver === PATCH_VERSION) return;
        const uRec = untranslatedTextCache.get(node);
        if (uRec && uRec.val === currentVal && uRec.ver === PATCH_VERSION) return;
      }

      const grp = isIsolated ? null : resolveTextGroup(node);
      if (grp) {
        if (grp.alreadyCurrent) return;
        const parent = node.parentElement;
        const groupMeta = { nodes: grp.kids.slice(), parent, ver: PATCH_VERSION };
        for (let i = 0; i < grp.kids.length; i++) {
          const k = grp.kids[i];
          const prevRec = origTextMap.get(k);
          if (prevRec && prevRec.groupMeta && prevRec.groupMeta !== groupMeta) {
            const prevParent = prevRec.groupMeta.parent;
            if (prevParent) {
              const prevSet = groupedParentsMap.get(prevParent);
              if (prevSet) {
                prevSet.delete(prevRec.groupMeta);
                if (prevSet.size === 0) groupedParentsMap.delete(prevParent);
              }
            }
          }
          const nextVal = i === 0 ? grp.v : '';
          origTextMap.set(k, {
            origRaw: grp.origs[i],
            lastVal: nextVal,
            ver: PATCH_VERSION,
            group: true,
            groupMeta,
            groupIndex: i
          });
          untranslatedTextCache.delete(k);
          untranslatedRunCache.delete(k);
          if (k.nodeValue !== nextVal) k.nodeValue = nextVal;
        }
        if (parent) {
          let set = groupedParentsMap.get(parent);
          if (!set) {
            set = new Set();
            groupedParentsMap.set(parent, set);
          }
          set.add(groupMeta);
        }
        window.__ag_i18n_applied = true;
        return;
      }
      if (rec && rec.group) {
        if (rec.groupMeta) {
          dissolveGroup(rec.groupMeta);
        } else {
          const run = collectTextRun(node) || [node];
          for (let i = 0; i < run.length; i++) {
            const k = run[i];
            const r = origTextMap.get(k);
            if (r && r.group) {
              origTextMap.delete(k);
              if (r.lastVal === k.nodeValue) k.nodeValue = r.origRaw;
            }
          }
        }
        if (node.nodeValue) translateTextNode(node);
        return;
      }
      if (!currentVal) return;

      if (rec && rec.lastVal === currentVal && rec.ver === PATCH_VERSION) {
        return;
      }
      if (!isIsolated) {
        const uRec = untranslatedTextCache.get(node);
        if (uRec && uRec.val === currentVal && uRec.ver === PATCH_VERSION) return;
      }
      const origRaw = rec && rec.lastVal === currentVal ? rec.origRaw : currentVal;

      const nextVal = computeTextTranslation(origRaw, node.parentElement, false, node);
      if (nextVal !== null) {
        origTextMap.set(node, { origRaw, lastVal: nextVal, ver: PATCH_VERSION });
        untranslatedTextCache.delete(node);
        if (node.nodeValue !== nextVal) {
          node.nodeValue = nextVal;
        }
        window.__ag_i18n_applied = true;
      } else {
        if (rec && rec.lastVal === currentVal) {
          node.nodeValue = origRaw;
          origTextMap.delete(node);
        }
        untranslatedTextCache.set(node, { val: node.nodeValue, ver: PATCH_VERSION });
      }
    }

    function translateSingleAttr(el, attrName, origDataAttr, customResolver) {
      const verProp = '__ag_attr_ver_' + attrName;
      const missProp = '__ag_attr_miss_' + attrName;
      const lastDataAttr = origDataAttr + '-last';
      const cur = el.getAttribute(attrName);
      if (!cur) {
        if (el.hasAttribute(origDataAttr)) el.removeAttribute(origDataAttr);
        if (el.hasAttribute(lastDataAttr)) el.removeAttribute(lastDataAttr);
        delete el[verProp];
        delete el[missProp];
        return;
      }
      const savedOrig = el.getAttribute(origDataAttr);
      if (savedOrig === null) {
        if (el[verProp] === PATCH_VERSION && el[missProp] === cur) return;
      } else {
        const savedLast = el.getAttribute(lastDataAttr);
        if (savedLast === cur && el[verProp] === PATCH_VERSION) return;
      }
      const savedLast = savedOrig !== null ? el.getAttribute(lastDataAttr) : null;
      const origVal = savedOrig !== null && savedLast === cur ? savedOrig : cur;
      const trimmed = origVal.trim();
      const shouldSkipAttr = attrName === 'aria-label' && SKIP_ARIA_LABEL_VALUES.has(trimmed);
      const nextVal = shouldSkipAttr
        ? null
        : customResolver
        ? customResolver(trimmed, el)
        : typeof DICT[trimmed] === 'string'
        ? DICT[trimmed]
        : null;
      if (typeof nextVal === 'string') {
        if (savedOrig !== origVal) el.setAttribute(origDataAttr, origVal);
        if (savedLast !== nextVal) el.setAttribute(lastDataAttr, nextVal);
        el[verProp] = PATCH_VERSION;
        delete el[missProp];
        if (cur !== nextVal) {
          el.setAttribute(attrName, nextVal);
        }
        window.__ag_i18n_applied = true;
      } else {
        if (savedOrig !== null && savedLast === cur) {
          el.setAttribute(attrName, savedOrig);
        }
        if (savedOrig !== null) el.removeAttribute(origDataAttr);
        if (savedLast !== null) el.removeAttribute(lastDataAttr);
        el[verProp] = PATCH_VERSION;
        el[missProp] = savedOrig !== null && savedLast === cur ? savedOrig : cur;
      }
    }

    function resolveAttrTranslation(atrim, el) {
      const isProtectedAttrOwner =
        !!(el && el.matches && el.matches(IDENTIFIER_CONTAINER_SELECTOR)) ||
        (isInIdentifierContainer(el) &&
          !(el && (el.tagName === 'BUTTON' || el.tagName === 'A' || (el.getAttribute && el.getAttribute('role') === 'button'))));
      if (!isProtectedAttrOwner || IDENTIFIER_PLACEHOLDER_ALLOWLIST.has(atrim.toLowerCase())) {
        let ctxVal = resolveContextualDictTranslation(atrim, el, lookupDict(atrim));
        if (typeof ctxVal !== 'string' && atrim.endsWith('.')) {
          const withoutDot = lookupDict(atrim.slice(0, -1));
          if (typeof withoutDot === 'string') {
            ctxVal = withoutDot.endsWith('。') ? withoutDot : withoutDot + '。';
          }
        }
        if (typeof ctxVal === 'string') return ctxVal;
      }
      if (!RE_HAS_ALPHA.test(atrim)) return null;
      if (atrim === 'Play' && el && el.tagName === 'BUTTON') return '播放';
      if (atrim === 'Seek' && el && el.closest && el.closest('[data-testid="media-modal-video-seek"], [role="slider"]')) {
        return '拖动进度';
      }
      if (atrim.endsWith(' — restore split view')) {
        return translateLabelOrText(atrim.slice(0, -21), el) + ' — 恢复分栏视图';
      }
      if (atrim.endsWith('. View site information')) {
        return translateLabelOrText(atrim.slice(0, -23), el) + '。查看网站信息';
      }
      const actionZh = (a) => lookupDict(a.trim()) || a.trim();
      const lookupPerm = (s) => {
        if (s && s.toLowerCase() === 'default') return '敏感确认';
        return DICT[s] || DICT[s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()] || s;
      };

      const c0 = atrim.charCodeAt(0);
      if (c0 >= 48 && c0 <= 57) {
        const mLines = atrim.match(RE_ARIA_LINES_DIFF);
        if (mLines) return '新增 ' + mLines[1] + ' 行，删除 ' + mLines[2] + ' 行';
      } else {
        const fu = atrim[0].toUpperCase();
        if (fu === 'S') {
          const mShortcut = atrim.match(RE_ARIA_SHORTCUT);
          if (mShortcut) return '快捷键 ' + mShortcut[2] + '：' + actionZh(mShortcut[3]);
          const mModel = atrim.match(RE_ARIA_MODEL);
          if (mModel) {
            const mName = mModel[1].trim();
            return mName === 'Select model' ? '模型，当前：选择模型' : '模型，当前：' + mName;
          }
          const mProj = atrim.match(RE_ARIA_PROJECT);
          if (mProj) {
            const pName = mProj[1].trim();
            return '选择项目，当前：' + (pName === 'No project' || pName === 'No Project' ? '未关联项目' : pName);
          }
          const mLoc = atrim.match(RE_ARIA_LOCATION);
          if (mLoc) {
            const locName = mLoc[1].trim();
            const mappedLoc = locName === 'This Computer' ? '本机' : locName === 'Remote' ? '远程' : DICT[locName] || locName;
            return '智能体运行位置，当前：' + mappedLoc;
          }
          const mSwitchEnv = atrim.match(RE_ARIA_SWITCH_ENV);
          if (mSwitchEnv) return '切换环境 (' + mSwitchEnv[1].trim() + ')';
          const mShowInFolder = atrim.match(RE_ARIA_SHOW_IN_FOLDER);
          if (mShowInFolder) return '在文件夹中显示 ' + mShowInFolder[1].trim();
        } else if (fu === 'R') {
          const mShortcut = atrim.match(RE_ARIA_SHORTCUT);
          if (mShortcut) return '移除快捷键 ' + mShortcut[2] + '：' + actionZh(mShortcut[3]);
          const mRules = atrim.match(RE_TITLE_RULES_TOKENS);
          if (mRules) return '项目规则：' + mRules[1] + ' tokens';
          const mRevoke = atrim.match(RE_ARIA_REVOKE);
          if (mRevoke) return (mRevoke[1] ? '全部撤销：' : '撤销：') + mRevoke[2].trim();
          const mResetDef = atrim.match(RE_ARIA_RESET_DEFAULT);
          if (mResetDef) return '将“' + actionZh(mResetDef[1]) + '”重置为默认';
          const mRecShortcut = atrim.match(RE_ARIA_RECORDING_SHORTCUT);
          if (mRecShortcut) return '正在录制“' + actionZh(mRecShortcut[1]) + '”的快捷键。按下按键绑定，Enter 保存，Esc 取消。';
          const mRmList = atrim.match(RE_ARIA_REMOVE_FROM_LIST);
          if (mRmList) return '从列表中移除 ' + mRmList[1].trim();
        } else if (fu === 'A') {
          const mAddShortcut = atrim.match(RE_ARIA_ADD_SHORTCUT);
          if (mAddShortcut) return '为“' + actionZh(mAddShortcut[1]) + '”添加快捷键';
          const mAddLabel = atrim.match(RE_ARIA_ADD_LABEL_FOR);
          if (mAddLabel) return '为 ' + mAddLabel[1].trim() + ' 添加标签';
          const mAddBundle = atrim.match(RE_ARIA_ADD_BUNDLE);
          if (mAddBundle) return '添加组合包 ' + mAddBundle[1].trim();
          const mPermSel = atrim.match(RE_ARIA_PERM_SEL);
          if (mPermSel) return '权限模式，当前：' + lookupPerm(mPermSel[1].trim());
          const mPermFixed = atrim.match(RE_ARIA_PERM_FIXED);
          if (mPermFixed) {
            const pMode = mPermFixed[1].trim();
            const rawNote = (mPermFixed[2] || mPermFixed[3] || '').trim();
            if (!rawNote) return '权限模式：' + lookupPerm(pMode);
            const mappedNote =
              rawNote.toLowerCase() === 'cannot be changed mid-conversation'
                ? '会话中途无法更改'
                : DICT[rawNote] || computeTextTranslation(rawNote, el) || rawNote;
            return '权限模式：' + lookupPerm(pMode) + '（' + mappedNote + '）';
          }
        } else if (fu === 'P') {
          const mCrumb = atrim.match(RE_ARIA_CRUMB);
          if (mCrumb) return '项目：' + mCrumb[2];
          const mPermSel = atrim.match(RE_ARIA_PERM_SEL);
          if (mPermSel) return '权限模式，当前：' + lookupPerm(mPermSel[1].trim());
          const mPermFixed = atrim.match(RE_ARIA_PERM_FIXED);
          if (mPermFixed) {
            const pMode = mPermFixed[1].trim();
            const rawNote = (mPermFixed[2] || mPermFixed[3] || '').trim();
            if (!rawNote) return '权限模式：' + lookupPerm(pMode);
            const mappedNote =
              rawNote.toLowerCase() === 'cannot be changed mid-conversation'
                ? '会话中途无法更改'
                : DICT[rawNote] || computeTextTranslation(rawNote, el) || rawNote;
            return '权限模式：' + lookupPerm(pMode) + '（' + mappedNote + '）';
          }
          const mPlayback = atrim.match(RE_ARIA_PLAYBACK_SPEED);
          if (mPlayback) return '播放速度 ' + mPlayback[1];
          const mPlanSteps = atrim.match(RE_ARIA_PLAN_STEPS);
          if (mPlanSteps) return '计划，已完成 ' + mPlanSteps[1] + ' / ' + mPlanSteps[2] + ' 步';
        } else if (fu === 'C') {
          const mCrumb = atrim.match(RE_ARIA_CRUMB);
          if (mCrumb) return '对话：' + mCrumb[2];
          const mCloseNamed = atrim.match(RE_ARIA_CLOSE_NAMED);
          if (mCloseNamed) return '关闭 ' + mCloseNamed[1];
          const mTurn = atrim.match(RE_ARIA_TURN);
          if (mTurn) {
            const roleZh = mTurn[2].toLowerCase() === 'user' ? '用户' : '智能体';
            return '第 ' + mTurn[1] + ' 轮对话（' + roleZh + '）';
          }
        } else if (fu === 'M') {
          const mModel = atrim.match(RE_ARIA_MODEL);
          if (mModel) {
            const mName = mModel[1].trim();
            return mName === 'Select model' ? '模型，当前：选择模型' : '模型，当前：' + mName;
          }
          const mMoreAct = atrim.match(RE_ARIA_MORE_ACTIONS_FOR);
          if (mMoreAct) return mMoreAct[2].trim() + (mMoreAct[1].toLowerCase() === 'options' ? ' 的更多选项' : ' 的更多操作');
        } else if (fu === 'T') {
          const mTurn = atrim.match(RE_ARIA_TURN);
          if (mTurn && mTurn[3] && mTurn[4]) return '第 ' + mTurn[3] + ' / ' + mTurn[4] + ' 轮对话';
        } else if (fu === 'L') {
          const mOlder = atrim.match(RE_ARIA_LOAD_OLDER);
          if (mOlder) {
            if (mOlder[2] && mOlder[3]) return '加载更早的消息（当前显示 ' + mOlder[2] + ' / ' + mOlder[3] + '）';
            return '加载更早的 ' + mOlder[1] + ' 轮对话';
          }
        } else if (fu === 'B') {
          const mBranch = atrim.match(RE_ARIA_BRANCH);
          if (mBranch) {
            const bName = mBranch[1].trim();
            return '分支，当前：' + (bName === 'Select branch' ? '选择分支' : bName);
          }
        } else if (fu === 'W') {
          const mLoc = atrim.match(RE_ARIA_LOCATION);
          if (mLoc) {
            const locName = mLoc[1].trim();
            const mappedLoc = locName === 'This Computer' ? '本机' : locName === 'Remote' ? '远程' : DICT[locName] || locName;
            return '智能体运行位置，当前：' + mappedLoc;
          }
        } else if (fu === 'V') {
          const mVer = atrim.match(RE_ARIA_VERSION);
          if (mVer) return '版本 ' + mVer[1].trim();
          const mVoiceSpd = atrim.match(RE_ARIA_VOICE_SPEED);
          if (mVoiceSpd) return '语音倍速，' + mVoiceSpd[1];
          const mViewDiff = atrim.match(RE_ARIA_VIEW_DIFF_FOR);
          if (mViewDiff) return '查看 ' + mViewDiff[1].trim() + ' 的差异';
        } else if (fu === 'Z') {
          const mZoomReset = atrim.match(RE_ARIA_ZOOM_RESET);
          if (mZoomReset) return '缩放 ' + mZoomReset[1] + '%，点击重置为适应窗口';
        } else if (fu === 'G') {
          const mGoTurn = atrim.match(RE_ARIA_GO_TO_TURN);
          if (mGoTurn) return '跳转到第 ' + mGoTurn[1] + ' / ' + mGoTurn[2] + ' 轮对话';
          const mGoPage = atrim.match(RE_ARIA_GO_TO_PAGE);
          if (mGoPage) return mGoPage[1].toLowerCase() === 'slide' ? '跳转到第 ' + mGoPage[2] + ' 张幻灯片' : '跳转到第 ' + mGoPage[2] + ' 页';
          const mBoardSeq = atrim.match(RE_ARIA_GO_TO_BOARD_SEQ);
          if (mBoardSeq) return '前往看板第 #' + mBoardSeq[1] + ' 条消息';
        } else if (fu === 'O') {
          const mOpenSub = atrim.match(RE_ARIA_OPEN_SUBAGENT);
          if (mOpenSub) return '打开子代理：' + mOpenSub[1].trim();
          const mOpenUrlSys = atrim.match(RE_ARIA_OPEN_URL_SYS);
          if (mOpenUrlSys) return '在系统浏览器中打开链接：' + mOpenUrlSys[1].trim();
        } else if (fu === 'D') {
          const mDelCookies = atrim.match(RE_ARIA_DELETE_COOKIES_FOR);
          if (mDelCookies) return '删除 ' + mDelCookies[1].trim() + ' 的 Cookie';
          const mDelSideQ = atrim.match(RE_ARIA_DELETE_SIDE_Q);
          if (mDelSideQ) return '删除旁路提问：' + mDelSideQ[1].trim();
          const mDetailsFor = atrim.match(RE_ARIA_DETAILS_FOR);
          if (mDetailsFor) return mDetailsFor[1].trim() + ' 详情';
        }
      }

      if (atrim.indexOf(',') !== -1) {
        const mVoiceOf = atrim.match(RE_ARIA_VOICE_OF);
        if (mVoiceOf) return mVoiceOf[1].trim() + '，第 ' + mVoiceOf[2] + ' / ' + mVoiceOf[3] + ' 个音色';
      }
      if (atrim.length > 17) {
        const lastC = atrim.charCodeAt(atrim.length - 1);
        if (lastC === 115 || lastC === 83) {
          const mDlProg = atrim.match(RE_ARIA_DOWNLOAD_PROGRESS);
          if (mDlProg) return mDlProg[1].trim() + ' 下载进度';
        }
      }
      if (atrim.includes(': Installed in ') || atrim.includes(': Included by ')) {
        const mCatInst = atrim.match(RE_ARIA_CAT_INSTALLED_INCLUDED);
        if (mCatInst) {
          const catZh = lookupDict(mCatInst[1].trim()) || mCatInst[1].trim();
          const verbZh = mCatInst[2] === 'Installed in' ? '安装于 ' : '引用自 ';
          return catZh + '：' + verbZh + mCatInst[3].trim();
        }
      }
      const fromText = computeTextTranslation(atrim, el, true);
      if (typeof fromText === 'string') return fromText;
      if (!isProtectedAttrOwner && el && el.matches && el.matches('button, [role="button"], [role="menuitem"], [role="switch"], a')) {
        const mMute = atrim.match(RE_ARIA_MUTE_UNMUTE);
        if (mMute) {
          const target = mMute[2].trim();
          return (mMute[1] === 'Mute' ? '静音 ' : '取消静音 ') + (lookupDict(target) || target);
        }
        const mConnAct = atrim.match(RE_ARIA_CONNECT_ACTION);
        if (mConnAct) {
          const verbZh = ATTR_ACTION_VERB_MAP[mConnAct[1]];
          if (verbZh) return verbZh + ' ' + mConnAct[2].trim();
        }
        const mRename = atrim.match(RE_ARIA_RENAME_NAMED);
        if (mRename) return '重命名 ' + mRename[1].trim();
        const mRmNamed = atrim.match(RE_ARIA_REMOVE_NAMED);
        if (mRmNamed) return '移除 ' + mRmNamed[1].trim();
        if (el.tagName === 'BUTTON') {
          const mAddNamed = atrim.match(RE_ARIA_ADD_NAMED);
          if (mAddNamed) return '添加 ' + mAddNamed[1].trim();
        }
      }
      return null;
    }

    function translateElementAttrs(el) {
      if (!el || el.nodeType !== 1) return;
      translateSingleAttr(el, 'title', 'data-ag-orig-title', resolveAttrTranslation);
      translateSingleAttr(el, 'placeholder', 'data-ag-orig-placeholder', resolveAttrTranslation);
      translateSingleAttr(el, 'aria-label', 'data-ag-orig-aria-label', resolveAttrTranslation);
    }

    const FAST_REJECT_TAGS = {
      CODE: 1,
      PRE: 1,
      KBD: 1,
      SAMP: 1,
      STYLE: 1,
      SCRIPT: 1,
      NOSCRIPT: 1,
      BR: 1,
      HR: 1
    };

    const walkerFilter = {
      acceptNode(node) {
        if (node.nodeType === 1) {
          if (immutableTextExclCache.get(node) === true) {
            return NodeFilter.FILTER_REJECT;
          }
          const tag = node.tagName;
          if (tag === 'svg' || tag === 'SVG') {
            if (node.hasAttribute && (node.hasAttribute('title') || node.hasAttribute('aria-label'))) {
              translateElementAttrs(node);
            }
            return NodeFilter.FILTER_REJECT;
          }
          if (FAST_REJECT_TAGS[tag]) {
            if (node.isConnected && tag !== 'BR' && tag !== 'HR') {
              immutableTextExclCache.set(node, true);
            }
            return NodeFilter.FILTER_REJECT;
          }
          if (node.matches && safeMatches(node, EXCLUDE_SELECTOR, TEXT_IMMUTABLE_EXCLUDE_SELECTOR)) {
            if (node.isConnected && node.matches(TEXT_IMMUTABLE_EXCLUDE_SELECTOR)) {
              immutableTextExclCache.set(node, true);
            }
            if (
              (tag === 'INPUT' || tag === 'TEXTAREA') &&
              canTranslateElementAttrs(node) &&
              (node.hasAttribute('title') || node.hasAttribute('aria-label') || node.hasAttribute('placeholder'))
            ) {
              translateElementAttrs(node);
            }
            return NodeFilter.FILTER_REJECT;
          }
          if (
            node.hasAttribute &&
            (node.hasAttribute('title') || node.hasAttribute('aria-label') || node.hasAttribute('placeholder'))
          ) {
            translateElementAttrs(node);
          }
          if (groupedParentsMap.has(node)) {
            restoreBrokenGroupsOnParent(node);
          }
          return NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    };

    function scanAndTranslate(root = document.body, skipRootExclCheck = false) {
      if (!root) return;
      if (root.nodeType === 3) {
        if (skipRootExclCheck || (root.parentElement && !isExcludedElement(root.parentElement))) {
          translateTextNode(root);
        }
        return;
      }
      if (root.nodeType !== 1) return;
      if (!skipRootExclCheck && isExcludedElement(root)) {
        if (
          (root.tagName === 'INPUT' || root.tagName === 'TEXTAREA') &&
          canTranslateElementAttrs(root) &&
          (root.hasAttribute('title') || root.hasAttribute('aria-label') || root.hasAttribute('placeholder'))
        ) {
          translateElementAttrs(root);
        }
        return;
      }

      if (
        root.hasAttribute &&
        (root.hasAttribute('title') || root.hasAttribute('aria-label') || root.hasAttribute('placeholder'))
      ) {
        translateElementAttrs(root);
      }

      if (groupedParentsMap.has(root)) {
        restoreBrokenGroupsOnParent(root);
      }

      const walker = document.createTreeWalker(
        root,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
        walkerFilter
      );
      while (walker.nextNode()) {
        translateTextNode(walker.currentNode);
      }
    }

    scanBodyFn = scanAndTranslate;
    if (document.body) {
      scanAndTranslate(document.body);
    }

    const MAX_FLUSH_ROOTS = 200;
    const MAX_DIRTY_QUEUE = 1000;
    const ATTR_MASK_TITLE = 1;
    const ATTR_MASK_PLACEHOLDER = 2;
    const ATTR_MASK_ARIA = 4;
    let dirtyRoots = new Set();
    let dirtyAttrs = new Map();
    let fullRescanPending = false;
    let pending = false;
    let rafId = 0;
    let fallbackTimer = null;

    function markFullRescanPending() {
      fullRescanPending = true;
      dirtyRoots.clear();
      dirtyAttrs.clear();
    }

    function flushTranslations() {
      pending = false;
      if (rafId && typeof cancelAnimationFrame === 'function') {
        try { cancelAnimationFrame(rafId); } catch (e) {}
        rafId = 0;
      }
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      if (document.hidden) {
        if (dirtyRoots.size > 0 || dirtyAttrs.size > 0) markFullRescanPending();
        return;
      }
      // Drain genuine DOM mutations queued earlier in this frame BEFORE mutating the DOM,
      // so the post-flush takeRecords() discards only our own synchronous translation writes.
      if (window.__ag_i18n_observer && typeof window.__ag_i18n_observer.takeRecords === 'function') {
        try {
          const pre = window.__ag_i18n_observer.takeRecords();
          if (pre && pre.length > 0) handleMutations(pre, true);
        } catch (e) {}
      }
      if (fullRescanPending) {
        fullRescanPending = false;
        dirtyRoots.clear();
        dirtyAttrs.clear();
        if (document.body) {
          try { scanAndTranslate(document.body); } catch (e) {}
        }
        if (window.__ag_i18n_observer && typeof window.__ag_i18n_observer.takeRecords === 'function') {
          try { window.__ag_i18n_observer.takeRecords(); } catch (e) {}
        }
        return;
      }
      if (dirtyRoots.size === 0 && dirtyAttrs.size === 0) return;

      const rootSet = dirtyRoots;
      dirtyRoots = new Set();
      const attrMap = dirtyAttrs;
      dirtyAttrs = new Map();

      const coalesced = [];
      const batchSafeSet = new Set();
      rootSet.forEach((r) => {
        if (!r || r.isConnected === false) return;
        if (r.nodeType === 1 && immutableTextExclCache.get(r) === true) return;
        if (r.nodeType === 3 && r.parentElement && immutableTextExclCache.get(r.parentElement) === true) return;
        let covered = false;
        for (let p = r.parentNode; p; p = p.parentNode) {
          if (rootSet.has(p)) {
            covered = true;
            break;
          }
          if (p.nodeType === 1 && immutableTextExclCache.get(p) === true) {
            covered = true;
            break;
          }
        }
        if (covered) return;
        if (r.nodeType === 1 && (r.tagName === 'svg' || r.tagName === 'SVG')) {
          if (!isExcludedElement(r, batchSafeSet)) coalesced.push(r);
          return;
        }
        if (r.nodeType === 1 && isExcludedElement(r, batchSafeSet)) {
          if (
            (r.tagName === 'INPUT' || r.tagName === 'TEXTAREA') &&
            canTranslateElementAttrs(r, batchSafeSet) &&
            r.hasAttribute &&
            (r.hasAttribute('title') || r.hasAttribute('aria-label') || r.hasAttribute('placeholder'))
          ) {
            coalesced.push(r);
          }
          return;
        }
        if (r.nodeType === 3 && r.parentElement && isExcludedElement(r.parentElement, batchSafeSet)) return;
        coalesced.push(r);
      });

      const limit = coalesced.length > MAX_FLUSH_ROOTS ? MAX_FLUSH_ROOTS : coalesced.length;
      for (let i = 0; i < limit; i++) {
        try {
          const item = coalesced[i];
          if (
            item.nodeType === 1 &&
            (item.tagName === 'INPUT' || item.tagName === 'TEXTAREA' || item.tagName === 'svg' || item.tagName === 'SVG')
          ) {
            translateElementAttrs(item);
          } else {
            scanAndTranslate(item, true);
          }
        } catch (e) {}
      }
      if (attrMap.size > 0) {
        attrMap.forEach((mask, el) => {
          if (!el || el.isConnected === false) return;
          if (immutableContainerExclCache.get(el) === true) return;
          if (!canTranslateElementAttrs(el, batchSafeSet)) return;
          try {
            if (mask & ATTR_MASK_TITLE) translateSingleAttr(el, 'title', 'data-ag-orig-title', resolveAttrTranslation);
            if (mask & ATTR_MASK_PLACEHOLDER) {
              translateSingleAttr(el, 'placeholder', 'data-ag-orig-placeholder', resolveAttrTranslation);
            }
            if (mask & ATTR_MASK_ARIA) {
              translateSingleAttr(el, 'aria-label', 'data-ag-orig-aria-label', resolveAttrTranslation);
            }
          } catch (e) {}
        });
      }
      // Drain our own synchronous DOM mutations so later genuine React empty-string writes on wiped group nodes are distinguishable.
      if (window.__ag_i18n_observer && typeof window.__ag_i18n_observer.takeRecords === 'function') {
        try { window.__ag_i18n_observer.takeRecords(); } catch (e) {}
      }
      if (coalesced.length > MAX_FLUSH_ROOTS) {
        for (let i = MAX_FLUSH_ROOTS; i < coalesced.length; i++) {
          dirtyRoots.add(coalesced[i]);
        }
        scheduleFlush();
      }
    }

    function scheduleFlush() {
      if (document.hidden) {
        if (dirtyRoots.size > 0 || dirtyAttrs.size > 0) markFullRescanPending();
        return;
      }
      if (pending) return;
      pending = true;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        flushTranslations();
      });
      fallbackTimer = setTimeout(flushTranslations, 80);
    }

    const onI18nVisibility = () => {
      if (document.hidden) {
        if (dirtyRoots.size > 0 || dirtyAttrs.size > 0) markFullRescanPending();
        if (rafId && typeof cancelAnimationFrame === 'function') {
          try { cancelAnimationFrame(rafId); } catch (e) {}
          rafId = 0;
        }
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        pending = false;
        return;
      }
      if (fullRescanPending || dirtyRoots.size > 0 || dirtyAttrs.size > 0) {
        pending = false;
        scheduleFlush();
      }
    };
    if (typeof document.addEventListener === 'function') {
      try {
        document.addEventListener('visibilitychange', onI18nVisibility, { passive: true });
      } catch (e) {}
    }

    function handleMutations(mutations, skipSchedule) {
      if (document.hidden) {
        markFullRescanPending();
        return;
      }
      if (fullRescanPending) return;
      const batchSafeSet = new Set();
      for (let i = 0; i < mutations.length; i++) {
        if (dirtyRoots.size + dirtyAttrs.size > MAX_DIRTY_QUEUE) {
          markFullRescanPending();
          if (!skipSchedule) scheduleFlush();
          return;
        }
        const m = mutations[i];
        if (m.type === 'characterData') {
          const t = m.target;
          if (!t) continue;
          const rec = origTextMap.get(t);
          const isSecondaryGroupEmptyWrite = !!(rec && rec.group && rec.groupIndex > 0 && t.nodeValue === '');
          if (rec && rec.lastVal === t.nodeValue && rec.ver === PATCH_VERSION && !isSecondaryGroupEmptyWrite) continue;
          if (isSecondaryGroupEmptyWrite) {
            rec.origRaw = '';
            rec.lastVal = null;
          }
          const uRec = untranslatedTextCache.get(t);
          if (!isSecondaryGroupEmptyWrite && uRec && uRec.val === t.nodeValue && uRec.ver === PATCH_VERSION) continue;
          const parent = t.parentElement;
          if (!parent) continue;
          if (immutableTextExclCache.get(parent) === true) continue;
          if (!isExcludedElement(parent, batchSafeSet)) {
            dirtyRoots.add(rec && rec.group ? parent : t);
          }
        } else if (m.type === 'attributes') {
          const el = m.target;
          const attr = m.attributeName;
          const mask =
            attr === 'title'
              ? ATTR_MASK_TITLE
              : attr === 'placeholder'
              ? ATTR_MASK_PLACEHOLDER
              : attr === 'aria-label'
              ? ATTR_MASK_ARIA
              : 0;
          if (el && el.nodeType === 1 && mask) {
            const cur = el.getAttribute(attr);
            const origDataAttr = 'data-ag-orig-' + attr;
            if (cur !== null && el['__ag_attr_ver_' + attr] === PATCH_VERSION) {
              if (el.getAttribute(origDataAttr + '-last') === cur || el['__ag_attr_miss_' + attr] === cur) {
                continue;
              }
            }
            if (immutableContainerExclCache.get(el) === true) continue;
            dirtyAttrs.set(el, (dirtyAttrs.get(el) || 0) | mask);
          }
        } else if (m.type === 'childList') {
          const target = m.target;
          const hasAdded = !!(m.addedNodes && m.addedNodes.length > 0);
          const hasRemoved = !!(m.removedNodes && m.removedNodes.length > 0);
          if (!hasAdded && !hasRemoved) continue;
          if (target && target.nodeType === 1) {
            if (immutableTextExclCache.get(target) === true || isExcludedElement(target, batchSafeSet)) {
              continue;
            }
            if (checkParentGroupIntegrity(target)) {
              dirtyRoots.add(target);
            }
            if (
              hasRemoved &&
              m.previousSibling &&
              m.previousSibling.nodeType === 3 &&
              m.nextSibling &&
              m.nextSibling.nodeType === 3
            ) {
              dirtyRoots.add(target);
            }
          }
          if (hasAdded) {
            for (let j = 0; j < m.addedNodes.length; j++) {
              const n = m.addedNodes[j];
              if (!n) continue;
              if (n.nodeType === 1) {
                if (n.tagName === 'svg' || n.tagName === 'SVG') {
                  if (n.hasAttribute && (n.hasAttribute('title') || n.hasAttribute('aria-label'))) {
                    dirtyRoots.add(n);
                  }
                  continue;
                }
                if (immutableTextExclCache.get(n) === true) continue;
                if (n.matches && n.matches(CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR)) {
                  if (n.isConnected) immutableTextExclCache.set(n, true);
                  continue;
                }
                dirtyRoots.add(n);
              } else if (n.nodeType === 3) {
                dirtyRoots.add(n);
              }
            }
          }
        }
      }
      if (dirtyRoots.size + dirtyAttrs.size > MAX_DIRTY_QUEUE) {
        markFullRescanPending();
        if (!skipSchedule) scheduleFlush();
      } else if (!skipSchedule && (dirtyRoots.size > 0 || dirtyAttrs.size > 0)) {
        scheduleFlush();
      }
    }

    window.__ag_i18n_observer = new MutationObserver((mutations) => {
      handleMutations(mutations);
    });

    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(() => {
        dirtyRoots.clear();
        dirtyAttrs.clear();
        fullRescanPending = false;
        pending = false;
        if (rafId && typeof cancelAnimationFrame === 'function') {
          try { cancelAnimationFrame(rafId); } catch (e) {}
          rafId = 0;
        }
        if (fallbackTimer) {
          try { clearTimeout(fallbackTimer); } catch (e) {}
          fallbackTimer = null;
        }
        if (typeof document.removeEventListener === 'function') {
          try { document.removeEventListener('visibilitychange', onI18nVisibility); } catch (e) {}
        }
        if (window.__ag_i18n_observer) {
          try { window.__ag_i18n_observer.disconnect(); } catch (e) {}
          window.__ag_i18n_observer = null;
        }
      });
    }

    if (document.body) {
      window.__ag_i18n_observer.observe(document.body, I18N_OBS_OPTS);
      i18nSyncedWithBody = true;
    }
  } else if (document.body && window.__ag_i18n_applied) {
    restoreAllTranslations(document.body);
  }
