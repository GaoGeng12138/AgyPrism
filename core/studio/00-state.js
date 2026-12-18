  // AgyPrism Studio — Wide Editorial Exhibition Gallery & Control Panel (Official MCP App)
  // Real WebGL2/Canvas2D scene rendering via a single shared offscreen WebGL2 context.

  const st = {
    tab: 'gallery',
    mode: 'light',
    cardModes: Object.create(null),
    explicitCardModes: Object.create(null),
    activeTheme: '',
    committedTheme: '',
    themes: [],
    themesSig: '',
    themeSigsById: Object.create(null),
    previewCssSig: '',
    galleryLoading: false,
    galleryDirty: false,
    bootReady: false,
    bootGalleryDeferred: false,
    bootWaitTimer: 0,
    initialDoctorTimer: 0,
    initialDoctorScheduled: false,
    settings: null,
    settingsLoaded: false,
    settingsSaveSeq: 0,
    pendingSaveCount: 0,
    optimisticBaseConfig: null,
    settingsSaveQueue: Promise.resolve(),
    doctor: null,
    themeReqSeq: 0,
    themeSaving: false,
    themeCssCache: Object.create(null),
    themeCssReqSeq: 0,
    themeCssPendingId: '',
    settingsInFlight: false,
    doctorInFlight: false,
    applyingUpdate: false,
    checkingUpdate: false,
    rollingBack: false,
    lastSettingsAt: 0,
    lastDoctorAt: 0,
    accentRaf: 0,
    pollInFlight: false,
    pollErrCount: 0,
    userCheckedUpdate: false,
    userCheckedDoctor: false,
    doctorCheckNoticeTimer: 0,
    reloadSettingsTimer: 0,
    pollTimer: 0,
    rollbackConfirm: false,
    rollbackTimer: 0,
    toastTimer: 0,
    resResizeTimer: 0,
    creatingLauncher: false,
    launcherGuideOpen: false,
    launcherJustCreated: false,
    launcherError: '',
    flagCopied: false,
    copyFlagTimer: 0,
    backdropSaveTimers: Object.create(null),
    typoSaveTimer: 0,
    systemFonts: [],
    systemFontsLoaded: false,
    systemFontsLoading: false,
    previewOpen: false,
    previewPinned: false,
    previewDragging: false,
    previewHover: false,
    previewActiveField: '',
    previewAnchorEl: null,
    previewHideTimer: 0,
    previewFadeTimer: 0,
    previewRaf: 0
  };

  const BACKDROP_STYLE_ITEMS = [
    { val: 'off', label: '关闭', badge: '纯色底', note: '对话区使用纯色背景，仅首页与侧边栏透出背景' },
    { val: 'soft', label: '全区模糊', badge: '全区模糊', note: '整个对话区背景均匀模糊，只保留柔和色彩氛围' },
    { val: 'scenic', label: '边缘渐透', badge: '边缘渐透', note: '中间正文透明度较低确保清晰，两侧留白渐变提高透明度' },
    { val: 'immersive', label: '通透沉浸', badge: '通透沉浸', note: '整体更高透明度，让两侧背景更清晰通透' }
  ];

  const CDP_LAUNCH_FLAG = '--remote-debugging-port=0';

  const SCENE_RES_TIERS = [
    { val: 'low', name: '低', scale: 0.5 },
    { val: 'medium', name: '中', scale: 2 / 3 },
    { val: 'high', name: '高', scale: 5 / 6 },
    { val: 'native', name: '原生', scale: 1 }
  ];

  const SCENE_QUALITY_ITEMS = [
    { val: 'low', label: '低', note: '轻量静态烘焙 · 低帧率省电' },
    { val: 'medium', label: '中', note: '均衡实时动态 · 适中纹理预算' },
    { val: 'high', label: '高', note: '高精实时动态 · 纹理清晰流畅（推荐）' },
    { val: 'ultra', label: '极致', note: '全特效高帧率 · 满额纹理与实时星光' }
  ];

  const FALLBACK_SCENE_RES_SCALES = {
    low: 0.5,
    medium: 2 / 3,
    high: 5 / 6,
    native: 1
  };

  const FALLBACK_SCENE_QUALITY_PROFILES = {
    low: { level: 0, texScale: 0.72, texMaxPx: 1600000 },
    medium: { level: 1, texScale: 0.86, texMaxPx: 3200000 },
    high: { level: 2, texScale: 1.0, texMaxPx: 6400000 },
    ultra: { level: 3, texScale: 1.0, texMaxPx: 10000000 }
  };

  function normalizeSceneResolution(raw) {
    const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    return v === 'low' || v === 'medium' || v === 'high' || v === 'native' ? v : 'native';
  }

  function normalizeSceneQuality(raw) {
    const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    return v === 'low' || v === 'medium' || v === 'high' || v === 'ultra' ? v : 'high';
  }

  function formatShortResLabel(w, h) {
    const longEdge = Math.max(w, h);
    const shortEdge = Math.min(w, h);
    if (longEdge >= 5800 && shortEdge >= 3200) return '6K';
    if (longEdge >= 4900 && shortEdge >= 2700) return '5K';
    if (longEdge >= 3700 && shortEdge >= 2050) return '4K';
    if (longEdge >= 2950 && shortEdge >= 1650) return '3K';
    if (longEdge >= 2450 && shortEdge >= 1380) return '2K';
    return Math.round(shortEdge / 10) * 10 + 'p';
  }

  function hasDuplicateStrings(list) {
    const seen = Object.create(null);
    for (let i = 0; i < list.length; i++) {
      if (seen[list[i]]) return true;
      seen[list[i]] = true;
    }
    return false;
  }

  function computeMonitorResModel() {
    const rawDpr = Number(window.devicePixelRatio);
    const dpr = Math.min(3, Math.max(1, rawDpr > 0 ? rawDpr : 1));
    const scrW = window.screen ? Number(window.screen.width) : 0;
    const scrH = window.screen ? Number(window.screen.height) : 0;
    const winW = Number(window.innerWidth);
    const winH = Number(window.innerHeight);
    const rawW = (scrW > 0 ? scrW : 0) || (winW > 0 ? winW : 0) || 1920;
    const rawH = (scrH > 0 ? scrH : 0) || (winH > 0 ? winH : 0) || 1080;
    const physW = Math.max(640, Math.round(rawW * dpr));
    const physH = Math.max(400, Math.round(rawH * dpr));

    const tiers = [];
    for (let i = 0; i < SCENE_RES_TIERS.length; i++) {
      const t = SCENE_RES_TIERS[i];
      const w = Math.max(1, Math.round(physW * t.scale));
      const h = Math.max(1, Math.round(physH * t.scale));
      tiers.push({
        val: t.val,
        name: t.name,
        scale: t.scale,
        w,
        h,
        label: formatShortResLabel(w, h)
      });
    }

    let labels = tiers.map((t) => t.label);
    if (hasDuplicateStrings(labels)) {
      labels = tiers.map((t) => Math.round(Math.min(t.w, t.h) / 10) * 10 + 'p');
    }
    if (hasDuplicateStrings(labels)) {
      labels = tiers.map((t) => Math.min(t.w, t.h) + 'p');
    }
    if (hasDuplicateStrings(labels)) {
      labels = tiers.map((t) => Math.round(t.scale * 100) + '%');
    }
    for (let i = 0; i < tiers.length; i++) {
      tiers[i].label = labels[i];
    }
    return { physW, physH, dpr, tiers };
  }

  const MODULE_ITEMS = [
    { key: 'theme', feature: 'theme', label: '主题外观' },
    { key: 'i18n', feature: 'i18n', label: '中文界面' },
    { key: 'metrics', feature: 'metrics', label: '实时用量' },
    { key: 'skillHealth', feature: 'metrics', label: '环境与上下文体检' },
    { key: 'outline', feature: '', label: '长对话提问大纲' },
    { key: 'promptPalette', feature: '', label: '快捷提示词胶囊' },
    { key: 'zoomShortcuts', feature: 'fixes', label: '快捷键缩放' },
    { key: 'customCss', feature: '', label: '自定义样式' },
    { key: 'customJs', feature: '', label: '自定义脚本', hint: '加载 user/custom.js 自定义脚本。' }
  ];

  const TYPOGRAPHY_PRESET_ITEMS = [
    {
      val: 'theme',
      label: '跟随主题',
      note: '采用当前视觉主题的默认排版气质，未定义时回退至系统现代无衬线',
      chatFontSize: 15,
      codeFontSize: 13,
      lineHeight: 1.65,
      fontSans: "'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', sans-serif",
      fontMono: "'SF Mono', 'Fira Code', Menlo, Consolas, monospace"
    },
    {
      val: 'modern',
      label: '默认现代',
      note: '清晰现代无衬线 · 15px 正文 · 13px 代码 · 1.65 行高',
      chatFontSize: 15,
      codeFontSize: 13,
      lineHeight: 1.65,
      fontSans: "'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', sans-serif",
      fontMono: "'SF Mono', 'Fira Code', Menlo, Consolas, monospace"
    },
    {
      val: 'editorial',
      label: '人文阅读',
      note: '书卷衬线正文 · 16px 正文 · 13px 代码 · 1.75 舒适行距',
      chatFontSize: 16,
      codeFontSize: 13,
      lineHeight: 1.75,
      fontSans: "'Source Han Serif SC', 'Noto Serif SC', 'Songti SC', 'STSong', 'LXGW WenKai', Georgia, serif",
      fontMono: "'JetBrains Mono', 'Cascadia Code', 'SF Mono', Consolas, monospace"
    },
    {
      val: 'compact',
      label: '极客紧凑',
      note: '高信息密度 · 14px 正文 · 12px 代码 · 1.52 行高',
      chatFontSize: 14,
      codeFontSize: 12,
      lineHeight: 1.52,
      fontSans: "'Inter', -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei UI', sans-serif",
      fontMono: "'JetBrains Mono', 'Cascadia Code', 'Fira Code', Consolas, monospace"
    },
    {
      val: 'comfort',
      label: '大字护眼',
      note: '大字宽行距 · 17px 正文 · 15px 代码 · 1.78 行高',
      chatFontSize: 17,
      codeFontSize: 15,
      lineHeight: 1.78,
      fontSans: "'PingFang SC', 'Microsoft YaHei UI', 'Hiragino Sans GB', 'Inter', system-ui, sans-serif",
      fontMono: "'Cascadia Code', 'JetBrains Mono', 'SF Mono', Consolas, monospace"
    }
  ];

  const TYPO_SANS_OPTIONS = [
    { val: '', label: '跟随预设 / 主题' },
    { val: "'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei UI', sans-serif", label: '现代无衬线 (Inter / 苹方 / 微软雅黑)' },
    { val: "'PingFang SC', 'Microsoft YaHei UI', 'Noto Sans SC', sans-serif", label: '中易黑体 (苹方 / 微软雅黑)' },
    { val: "'Source Han Serif SC', 'Noto Serif SC', 'Songti SC', 'STSong', Georgia, serif", label: '人文衬线 (思源宋体 / 宋体)' },
    { val: "'LXGW WenKai', 'Kaiti SC', 'STKaiti', 'KaiTi', serif", label: '楷书手写 (霞鹜文楷 / 楷体)' },
    { val: '__custom__', label: '自定义本机字体…' }
  ];

  const TYPO_MONO_OPTIONS = [
    { val: '', label: '跟随预设 / 主题' },
    { val: "'JetBrains Mono', 'SF Mono', Consolas, monospace", label: 'JetBrains Mono' },
    { val: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace", label: 'Cascadia Code' },
    { val: "'Fira Code', 'SF Mono', Consolas, monospace", label: 'Fira Code' },
    { val: "'Maple Mono', 'Maple Mono NF CN', 'JetBrains Mono', monospace", label: 'Maple Mono' },
    { val: "'SF Mono', Menlo, Monaco, Consolas, monospace", label: '系统等宽 (SF Mono / Consolas)' },
    { val: '__custom__', label: '自定义本机字体…' }
  ];

  const UI_DENSITY_ITEMS = [
    { val: 'compact', label: '紧凑' },
    { val: 'standard', label: '标准' },
    { val: 'comfortable', label: '宽松' }
  ];

  const mcpSdk =
    typeof window !== 'undefined' &&
    window.__AG_MCP_APP_SDK__ &&
    typeof window.__AG_MCP_APP_SDK__.App === 'function'
      ? window.__AG_MCP_APP_SDK__
      : null;
  let mcpApp = null;
  let mcpConnectPromise = null;
  let mcpConnected = false;
  let mcpHydrated = false;
  let mcpFallbackTimer = 0;

  const byId = (id) => document.getElementById(id);

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function createSwitch(label, id, modKey) {
    const sw = createEl('button', 'ag-st-sw');
    if (id) sw.id = id;
    sw.type = 'button';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', 'false');
    sw.setAttribute('aria-label', label);
    if (modKey) sw.setAttribute('data-set-mod', modKey);
    const thumb = createEl('span', 'ag-st-sw-thumb');
    thumb.setAttribute('aria-hidden', 'true');
    sw.appendChild(thumb);
    return sw;
  }

  function parseToolResultText(res) {
    if (!res || !Array.isArray(res.content)) return null;
    for (let i = 0; i < res.content.length; i++) {
      const item = res.content[i];
      if (item && item.type === 'text' && typeof item.text === 'string') {
        const raw = item.text.trim();
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') return parsed;
        } catch (e) {}
        return { _rawText: raw };
      }
    }
    return null;
  }

  function extractToolResultData(res) {
    if (res && res.structuredContent && typeof res.structuredContent === 'object') {
      return res.structuredContent;
    }
    return parseToolResultText(res) || {};
  }

  async function callBackend(toolName, args) {
    if (mcpConnectPromise) {
      await mcpConnectPromise;
    }
    if (!mcpApp || !mcpConnected) {
      throw new Error('本地服务未连接');
    }
    const res = await mcpApp.callServerTool({
      name: toolName,
      arguments: args && typeof args === 'object' ? args : {}
    });
    const data = extractToolResultData(res);
    const dataErr = data && typeof data.error === 'string' ? data.error.trim() : '';
    let rawText = data && typeof data._rawText === 'string' ? data._rawText.trim() : '';
    if (res && res.isError && !dataErr && !rawText) {
      const txt = parseToolResultText(res);
      if (txt && typeof txt.error === 'string' && txt.error.trim()) rawText = txt.error.trim();
      else if (txt && typeof txt._rawText === 'string' && txt._rawText.trim()) rawText = txt._rawText.trim();
    }
    const isUpdaterStatus =
      data &&
      typeof data.phase === 'string' &&
      (toolName === 'studio_update_status' ||
        toolName === 'studio_update_check' ||
        toolName === 'studio_update_apply');
    if ((res && res.isError) || (dataErr && !isUpdaterStatus)) {
      const err = new Error(dataErr || rawText || '请求失败');
      err.data = data;
      throw err;
    }
    return data;
  }

  function showToast(msg, isErr) {
    const el = byId('ag-st-toast');
    if (!el || !msg) return;
    if (st.toastTimer) clearTimeout(st.toastTimer);
    el.textContent = String(msg);
    el.className = 'ag-st-toast is-on' + (isErr ? ' is-err' : '');
    st.toastTimer = setTimeout(() => {
      el.classList.remove('is-on');
      st.toastTimer = 0;
    }, isErr ? 3400 : 2000);
  }

  function fmtVer(v) {
    const s = String(v || '').trim().replace(/^v/i, '');
    return s ? 'v' + s : 'v--';
  }

  function hashString(str) {
    const s = typeof str === 'string' ? str : '';
    if (!s) return '0';
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return s.length.toString(36) + ':' + (h >>> 0).toString(16);
  }

  function cloneConfig(cfg) {
    const src = cfg && typeof cfg === 'object' ? cfg : {};
    const out = Object.assign({}, src);
    out.modules = src.modules && typeof src.modules === 'object' ? Object.assign({}, src.modules) : {};
    const ts = Object.create(null);
    if (src.themeSettings && typeof src.themeSettings === 'object') {
      for (const tid in src.themeSettings) {
        if (Object.prototype.hasOwnProperty.call(src.themeSettings, tid) && src.themeSettings[tid] && typeof src.themeSettings[tid] === 'object') {
          ts[tid] = Object.assign({}, src.themeSettings[tid]);
        }
      }
    }
    out.themeSettings = ts;
    out.typography = src.typography && typeof src.typography === 'object' ? Object.assign({}, src.typography) : {};
    return out;
  }

  function parseColorRgb(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (s[0] === '#') {
      const hex = s.slice(1);
      if (hex.length === 3) {
        const r = parseInt(hex[0] + hex[0], 16);
        const g = parseInt(hex[1] + hex[1], 16);
        const b = parseInt(hex[2] + hex[2], 16);
        return Number.isNaN(r) ? null : [r, g, b];
      }
      if (hex.length >= 6) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        return Number.isNaN(r) ? null : [r, g, b];
      }
      return null;
    }
    const m = s.match(/rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i);
    if (m) {
      const r = Number(m[1]);
      const g = Number(m[2]);
      const b = Number(m[3]);
      return Number.isNaN(r) ? null : [r, g, b];
    }
    return null;
  }

  function isLightColor(color) {
    const rgb = parseColorRgb(color);
    if (!rgb) return st.mode !== 'dark';
    const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    return lum > 0.58;
  }

  const dom = {
    tabBtns: [],
    themeNotice: null,
    themeNoticeText: null,
    themeErrorsBanner: null,
    themeErrorsTitle: null,
    themeErrorsList: null,
    themeErrorsDirBtn: null,
    galleryPanel: null,
    settingsPanel: null,
    secDisplay: null,
    secMods: null,
    secTypo: null,
    typoResetBtn: null,
    typoPresetSeg: null,
    typoPresetBtns: [],
    typoNote: null,
    typoPreviewBody: null,
    typoPreviewCode: null,
    typoSansDd: null,
    typoMonoDd: null,
    typoSliders: [],
    typoDensitySeg: null,
    typoDensityBtns: [],
    scroller: null,
    grid: null,
    segRows: [],
    modSwByKey: Object.create(null),
    modTagByKey: Object.create(null),
    bdDynRow: null,
    bdDynSw: null,
    bdIntRow: null,
    bdIntSw: null,
    themePreviewBtn: null,
    previewCard: null,
    previewStage: null,
    previewCanvas: null,
    previewTitle: null,
    previewStyleBadge: null,
    previewParamPill: null,
    previewPinBtn: null,
    previewCloseBtn: null,
    previewZones: null,
    resRow: null,
    resSeg: null,
    resNote: null,
    qualityRow: null,
    qualitySeg: null,
    qualityNote: null,
    autoSw: null,
    issueListBtn: null,
    issueNewBtn: null,
    masterSw: null,
    autoRelaunchRow: null,
    autoRelaunchSw: null,
    launcherRow: null,
    launcherBadge: null,
    launcherGuideBtn: null,
    launcherRevealBtn: null,
    launcherCreateBtn: null,
    launcherGuide: null,
    guideIcon: null,
    guideTitle: null,
    guideSub: null,
    guideCloseBtn: null,
    guideArtifact: null,
    guidePlatTag: null,
    guidePath: null,
    guideRevealBtn: null,
    guideSteps: null,
    guideStatus: null,
    guideStatusDot: null,
    guideStatusText: null,
    guideCopyBtn: null,
    guideCopyLabel: null,
    rbBtn: null,
    updDot: null,
    verDot: null,
    verEl: null,
    updNote: null,
    updBtn: null,
    progEl: null,
    progBar: null,
    docDot: null,
    docNote: null,
    dirNote: null,
    toastEl: null,
    hintEntries: []
  };

  function relativeLuminance(rgb) {
    let lum = 0;
    const weights = [0.2126, 0.7152, 0.0722];
    for (let i = 0; i < 3; i++) {
      const c = rgb[i] / 255;
      lum += weights[i] * (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    }
    return lum;
  }

  function syncContrastToken(root, cs, bgVar, fgVar, darkHex, darkLum) {
    const raw = cs.getPropertyValue(bgVar).trim();
    const rgb = parseColorRgb(raw);
    if (!rgb) {
      if (root.style && typeof root.style.removeProperty === 'function') {
        root.style.removeProperty(fgVar);
      }
      return;
    }
    const lum = relativeLuminance(rgb);
    const darkContrast = (lum + 0.05) / (darkLum + 0.05);
    const lightContrast = 1.05 / (lum + 0.05);
    const fg = darkContrast > lightContrast ? darkHex : '#FFFFFF';
    const curFg = typeof root.style.getPropertyValue === 'function' ? root.style.getPropertyValue(fgVar) : '';
    if (curFg !== fg && typeof root.style.setProperty === 'function') {
      root.style.setProperty(fgVar, fg);
    }
  }

  function syncAccentContrast() {
    try {
      const root = document.documentElement;
      if (!root || typeof window.getComputedStyle !== 'function') return;
      const cs = window.getComputedStyle(root);
      const explicitFgRaw = cs.getPropertyValue('--ag-studio-accent-fg').trim();
      const bgRaw = cs.getPropertyValue('--st-accent').trim();
      const explicitRgb = parseColorRgb(explicitFgRaw);
      const bgRgb = parseColorRgb(bgRaw);
      if (explicitRgb && bgRgb) {
        const l1 = relativeLuminance(explicitRgb);
        const l2 = relativeLuminance(bgRgb);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        if (ratio >= 4.5) {
          if (root.style && typeof root.style.removeProperty === 'function') {
            root.style.removeProperty('--st-accent-fg');
          }
          return;
        }
      }
      syncContrastToken(root, cs, '--st-accent', '--st-accent-fg', '#110D06', 0.0044);
    } catch (e) {}
  }

  function scheduleAccentContrast() {
    if (typeof requestAnimationFrame !== 'function') {
      syncAccentContrast();
      return;
    }
    if (st.accentRaf) return;
    st.accentRaf = requestAnimationFrame(() => {
      st.accentRaf = 0;
      syncAccentContrast();
    });
  }

  function findThemeEntry(id) {
    if (!id || !Array.isArray(st.themes)) return null;
    for (let i = 0; i < st.themes.length; i++) {
      if (st.themes[i] && st.themes[i].id === id) return st.themes[i];
    }
    return null;
  }

  function getThemeVariants(themeObj) {
    if (themeObj && Array.isArray(themeObj.variants) && themeObj.variants.length > 0) {
      return themeObj.variants;
    }
    return [
      { key: 'light', label: '浅色', mode: 'light' },
      { key: 'dark', label: '深色', mode: 'dark' }
    ];
  }

  function findThemeVariant(themeObj, key) {
    if (!key) return null;
    const list = getThemeVariants(themeObj);
    for (let i = 0; i < list.length; i++) {
      if (list[i] && list[i].key === key) return list[i];
    }
    return null;
  }

  function resolveThemeVariantKey(themeObj, preferredKey, fallbackMode) {
    const list = getThemeVariants(themeObj);
    const hasExplicitVariants = Boolean(themeObj && Array.isArray(themeObj.variants) && themeObj.variants.length > 0);
    if (!hasExplicitVariants) {
      if (preferredKey === 'light' || preferredKey === 'dark') return preferredKey;
      const tid = themeObj && themeObj.id;
      const savedMode =
        tid &&
        st.settings &&
        st.settings.config &&
        st.settings.config.themeSettings &&
        st.settings.config.themeSettings[tid] &&
        typeof st.settings.config.themeSettings[tid].variant === 'string'
          ? st.settings.config.themeSettings[tid].variant.trim()
          : '';
      if (savedMode === 'light' || savedMode === 'dark') return savedMode;
      return fallbackMode === 'dark' ? 'dark' : 'light';
    }
    if (preferredKey && findThemeVariant(themeObj, preferredKey)) {
      return preferredKey;
    }
    const tid = themeObj && themeObj.id;
    const saved =
      tid &&
      st.settings &&
      st.settings.config &&
      st.settings.config.themeSettings &&
      st.settings.config.themeSettings[tid] &&
      typeof st.settings.config.themeSettings[tid].variant === 'string'
        ? st.settings.config.themeSettings[tid].variant.trim()
        : '';
    if (saved && findThemeVariant(themeObj, saved)) {
      return saved;
    }
    const targetMode = fallbackMode === 'dark' ? 'dark' : 'light';
    for (let i = 0; i < list.length; i++) {
      if (list[i] && list[i].mode === targetMode) return list[i].key;
    }
    return (list[0] && list[0].key) || targetMode;
  }

  function isThemeVariantDark(themeIdOrObj, modeOrVariant) {
    if (modeOrVariant === 'dark') return true;
    if (modeOrVariant === 'light') return false;
    const themeObj = typeof themeIdOrObj === 'string' ? findThemeEntry(themeIdOrObj) : themeIdOrObj;
    const v = findThemeVariant(themeObj, modeOrVariant);
    if (v) return v.mode === 'dark';
    return st.mode === 'dark';
  }

  function syncRootVariantAttr(themeId, explicitVariant) {
    if (typeof document === 'undefined' || !document.documentElement) return;
    const root = document.documentElement;
    if (!themeId) {
      root.removeAttribute('data-ag-theme-variant');
      return;
    }
    const themeObj = findThemeEntry(themeId);
    if (!themeObj || !Array.isArray(themeObj.variants) || themeObj.variants.length === 0) {
      root.removeAttribute('data-ag-theme-variant');
      return;
    }
    const key = resolveThemeVariantKey(themeObj, explicitVariant || st.cardModes[themeId], st.mode);
    if (key) root.setAttribute('data-ag-theme-variant', key);
    else root.removeAttribute('data-ag-theme-variant');
  }
