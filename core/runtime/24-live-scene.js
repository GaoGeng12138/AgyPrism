  // Host-window unified Layer-0 persistent canvas engine (Worker-first 3-stage GPU compositor).
  // Both live WebGL2 themes and static art.wallpaper themes enter this single pipeline:
  //   - ONE persistent full-window <canvas> in .agy-inset-shell across Home, Chat, and Other views (never torn down on route switch)
  //   - Canonical reference build decoupled from window resize (0ms CPU rebuild during drag)
  //   - Drag-freeze 0.15ms Stage-3 cover re-projection (60fps smooth resize, 0 stretch, 0 DOM style recalc)
  //   - Content-aware adaptive Plan B reading sanctuary measured from the real chat column
  //   - Per-theme independent `dynamic` & `interactive` switches (0% GPU sleep when static)
  function agLiveScene(ctx, spec) {
    const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
    const doc = (safeCtx.root && safeCtx.root.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    const rootEl = safeCtx.root || (doc ? doc.documentElement : null);
    const win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);

    const SCENE_RES_SCALES = AG_SCENE_GL.SCENE_RES_SCALES;
    const SCENE_QUALITY_PROFILES = AG_SCENE_GL.SCENE_QUALITY_PROFILES;
    const DPR_HARD_CAP = 3;
    const MAX_PIXELS_GUARD = 16000000;
    const MAX_EDGE_GUARD = 5120;
    const POINTER_LIVE_MS = 900;
    const MIN_W = 280;
    const MIN_H = 220;
    const LOST_RETRY_MS = 4000;
    const RESIZE_SETTLE_MS = 160;
    const WORKER_HANDSHAKE_MS = 2200;
    const SETTLE_DELAYS = [32, 100, 240, 520];
    const STATIC_IDLE = Boolean(spec.staticIdle);

    const framingSpec = spec.framing && typeof spec.framing === 'object' ? spec.framing : {};
    const FRAMING = {
      minAspect: typeof framingSpec.minAspect === 'number' && framingSpec.minAspect > 0 ? framingSpec.minAspect : 1.18,
      maxAspect: typeof framingSpec.maxAspect === 'number' && framingSpec.maxAspect > 0 ? framingSpec.maxAspect : 2.2,
      focalX: typeof framingSpec.focalX === 'number' ? framingSpec.focalX : 0.5,
      focalY: typeof framingSpec.focalY === 'number' ? framingSpec.focalY : 0.5
    };
    const CANON_W = spec.canonicalSize && spec.canonicalSize.w > 0 ? spec.canonicalSize.w : 1920;
    const CANON_H = spec.canonicalSize && spec.canonicalSize.h > 0 ? spec.canonicalSize.h : 1080;

    const PACK_VS = AG_SCENE_GL.PACK_VS;
    const VS = AG_SCENE_GL.VS;
    const HEAD = AG_SCENE_GL.HEAD;
    const PACK_FS = AG_SCENE_GL.PACK_FS;
    const BLUR_FS = AG_SCENE_GL.BLUR_FS;
    const PRESENT_FS = AG_SCENE_GL.PRESENT_FS;
    const kit = AG_SCENE_GL.createKit(doc);

    function attr(el, name) {
      try {
        return el && el.getAttribute ? el.getAttribute(name) : null;
      } catch (e) {
        return null;
      }
    }

    function clampNum(v, lo, hi) {
      return v < lo ? lo : v > hi ? hi : v;
    }

    function readSceneResolution() {
      const raw = String(attr(rootEl, 'data-ag-scene-res') || '').trim().toLowerCase();
      return Object.prototype.hasOwnProperty.call(SCENE_RES_SCALES, raw) ? raw : 'native';
    }

    function readSceneQuality() {
      const raw = String(attr(rootEl, 'data-ag-scene-quality') || '').trim().toLowerCase();
      return Object.prototype.hasOwnProperty.call(SCENE_QUALITY_PROFILES, raw) ? raw : 'high';
    }

    let sceneResKey = readSceneResolution();
    let sceneQualityKey = readSceneQuality();
    let sceneQualityProfile = SCENE_QUALITY_PROFILES[sceneQualityKey];
    let sceneQualityLevel = sceneQualityProfile.level;

    function syncKitQuality() {
      kit.quality = sceneQualityLevel;
      kit.qualityName = sceneQualityKey;
      kit.resolution = sceneResKey;
      kit.resScale = SCENE_RES_SCALES[sceneResKey] || SCENE_RES_SCALES.native;
      kit.texScale = sceneQualityProfile.texScale;
      kit.texMaxPixels = sceneQualityProfile.texMaxPx;
    }
    syncKitQuality();

    let batteryCharging = true;
    let batteryLevel = 1;
    let batteryObj = null;
    let batteryHandler = null;
    let slowFrameStreak = 0;
    let fpsThrottleUntil = 0;

    function isAdaptivePowerOn() {
      return attr(rootEl, 'data-ag-adaptive-power') !== 'off';
    }

    function getPowerSaverState() {
      if (!isAdaptivePowerOn()) return 'off';
      if (!batteryCharging && batteryLevel <= 0.25) return 'battery-low';
      if (!batteryCharging) return 'battery';
      if (fpsThrottleUntil > 0 && Date.now() < fpsThrottleUntil) return 'fps-throttle';
      return 'off';
    }

    function idleMs(m) {
      const v = typeof spec.idleMs === 'function' ? spec.idleMs(m, sceneQualityLevel) : spec.idleMs;
      const base = typeof v === 'number' && v > 0 ? v : 100;
      let ms = Math.max(16, Math.round(base * sceneQualityProfile.idleMul));
      const ps = getPowerSaverState();
      if (ps === 'battery' || ps === 'fps-throttle') {
        ms = Math.min(600, Math.round(ms * 2));
      }
      return ms;
    }

    function activeMs() {
      return sceneQualityProfile.activeMs;
    }

    function staticScaleFor(m) {
      const raw = typeof spec.staticScale === 'function' ? spec.staticScale(m, sceneQualityLevel) : spec.staticScale;
      const base = typeof raw === 'number' && raw > 0 && raw <= 1 ? raw : 1;
      return Math.max(0.5, Math.min(1, base * sceneQualityProfile.staticScale));
    }

    // Parse "--ag-bg-rgb: 245, 240, 235" or "#RRGGBB" / "rgb(...)" into normalized [0..1] vec3.
    function parseRgbTriplet(raw, fallback) {
      const s = String(raw || '').trim();
      if (!s) return fallback;
      const mNums = s.match(/(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/);
      if (mNums) {
        return [
          clampNum(Number(mNums[1]) / 255, 0, 1),
          clampNum(Number(mNums[2]) / 255, 0, 1),
          clampNum(Number(mNums[3]) / 255, 0, 1)
        ];
      }
      if (s.charAt(0) === '#') {
        const h = s.slice(1);
        if (h.length === 6) {
          return [
            parseInt(h.slice(0, 2), 16) / 255,
            parseInt(h.slice(2, 4), 16) / 255,
            parseInt(h.slice(4, 6), 16) / 255
          ];
        }
      }
      return fallback;
    }

    let paletteRgbCacheKey = '';
    let paletteBgRgb = [0.96, 0.95, 0.94];
    let paletteShellRgb = [0.93, 0.92, 0.91];

    function readPaletteColors(m) {
      const key = (spec.id || '') + ':' + m;
      if (key === paletteRgbCacheKey) return;
      const isDark = m === 'dark';
      const fbBg = isDark ? [0.07, 0.08, 0.11] : [0.97, 0.96, 0.95];
      const fbShell = isDark ? [0.05, 0.06, 0.08] : [0.93, 0.92, 0.91];
      if (!rootEl || !win || typeof win.getComputedStyle !== 'function') {
        paletteBgRgb = fbBg;
        paletteShellRgb = fbShell;
        paletteRgbCacheKey = key;
        return;
      }
      try {
        const cs = win.getComputedStyle(rootEl);
        const bgRaw = cs.getPropertyValue('--ag-bg-rgb') || cs.getPropertyValue('--background') || '';
        const shellRaw = cs.getPropertyValue('--ag-shell-rgb') || cs.getPropertyValue('--shell') || cs.getPropertyValue('--sidebar') || '';
        paletteBgRgb = parseRgbTriplet(bgRaw, fbBg);
        paletteShellRgb = parseRgbTriplet(shellRaw, fbShell);
        paletteRgbCacheKey = key;
      } catch (e) {
        paletteBgRgb = fbBg;
        paletteShellRgb = fbShell;
      }
    }

    function readBackdropPrefs(m) {
      readPaletteColors(m);
      const isDark = m === 'dark';
      const bp = win && win.__ag_backdrop_prefs && typeof win.__ag_backdrop_prefs === 'object' ? win.__ag_backdrop_prefs : null;
      const dyn = bp && typeof bp.dynamic === 'boolean' ? bp.dynamic : (attr(rootEl, 'data-ag-dynamic-bg') !== 'off');
      const inter = bp && typeof bp.interactive === 'boolean' ? bp.interactive : true;
      return {
        dynamic: dyn,
        interactive: inter,
        style: (bp && typeof bp.style === 'string' && bp.style) || attr(rootEl, 'data-ag-backdrop-style') || 'scenic',
        cleanChat: bp && typeof bp.cleanChat === 'boolean' ? bp.cleanChat : (attr(rootEl, 'data-ag-clean-chat') === 'on'),
        chrome: bp && typeof bp.chrome === 'number' ? bp.chrome : 0.8,
        chromeEnd: bp && typeof bp.chromeEnd === 'number' ? bp.chromeEnd : 0.75,
        chromeBlur: bp && typeof bp.chromeBlur === 'number' ? bp.chromeBlur : 12,
        chatCore: bp && typeof bp.chatCore === 'number' ? bp.chatCore : 0.9,
        chatEdge: bp && typeof bp.chatEdge === 'number' ? bp.chatEdge : 0.5,
        chatFeather: bp && typeof bp.chatFeather === 'number' ? bp.chatFeather : 0.8,
        ambientBlur: bp && typeof bp.ambientBlur === 'number' ? bp.ambientBlur : 6,
        edgeReveal: bp && typeof bp.edgeReveal === 'number' ? bp.edgeReveal : 1,
        sidePanel: bp && typeof bp.sidePanel === 'number' ? bp.sidePanel : (isDark ? 0.88 : 0.86),
        bgColor: paletteBgRgb.slice(),
        shellColor: paletteShellRgb.slice(),
        reducedMotion: isReducedMotion(),
        quality: sceneQualityLevel,
        sceneMaxPx: sceneQualityProfile.sceneMaxPx || 8000000,
        idleMs: idleMs(m),
        activeMs: activeMs(),
        staticScale: staticScaleFor(m)
      };
    }

    let hostDark = safeCtx.mode === 'dark';
    let mode = (typeof safeCtx.variant === 'string' && safeCtx.variant.trim()) || (hostDark ? 'dark' : 'light');
    function isDarkMode() {
      if (mode === 'dark') return true;
      if (mode === 'light') return false;
      return hostDark;
    }
    let mounted = false;
    let domObserver = null;
    let bodyAttrObserver = null;
    let rootAttrObserver = null;
    let resizeObserver = null;
    let observedHost = null;
    let observedMain = null;
    let observedSide = null;
    let observedHole0 = null;
    let observedHole1 = null;
    let anchorIo = null;
    let observedAnchors = [];
    let resizeHandler = null;
    let routeHandler = null;
    let backdropPrefsHandler = null;
    let pointerHandler = null;
    let pointerDownHandler = null;
    let pointerUpHandler = null;
    let navClickHandler = null;
    let visibilityHandler = null;
    let focusHandler = null;
    let motionMql = null;
    let motionHandler = null;
    let dclHandler = null;
    let syncRafId = null;
    let settleTimerId = 0;
    let settleAttempt = 0;
    let resizeSettleTimer = 0;
    let isResizing = false;
    let isSashDragging = false;
    let lastWinW = 0;
    let lastWinH = 0;
    let lastPaneGeomSig = '';
    let lastInfoSnap = null;
    let lastLayoutSig = '';
    let lastPointerPost = 0;
    let cachedMainEl = null;
    let cachedMainRadius = 12;
    let cachedSideEl = null;
    let cachedSideRadius = 12;

    let dialogPaused = false;
    let livePrefs = readBackdropPrefs(mode);

    let canvas = null;
    let host = null;
    let worker = null;
    let workerUrl = '';
    let workerInitPosted = false;
    let workerReady = false;
    let workerReadyTimer = 0;
    let workerSeq = 0;
    let workerModeSeq = 0;
    let workerModePending = false;
    let workerPendingMode = '';
    let workerPendingQuality = '';
    let workerPaused = false;
    let pendingAuxQueue = [];
    let latestAuxByKey = Object.create(null);

    // Main-thread WebGL2 fallback state (used only if Worker / OffscreenCanvas is unavailable)
    let gl = null;
    let vao = null;
    let vbo = null;
    let parallelExt = null;
    let staticFloatOk = false;
    const programs = Object.create(null);
    const staticPrograms = Object.create(null);
    let blurProgram = null;
    let presentProgram = null;
    let textures = Object.create(null);
    let bakeCache = Object.create(null);
    let bakePrograms = Object.create(null);
    let staticFbo = null;
    let staticTex = null;
    let staticW = 0;
    let staticH = 0;
    let sceneFbo = null;
    let sceneTex = null;
    let sceneW = 0;
    let sceneH = 0;
    let sceneDpr = 1;
    let sceneReady = false;
    let blurFboA = null;
    let blurTexA = null;
    let blurFboB = null;
    let blurTexB = null;
    let blurW = 0;
    let blurH = 0;
    let blurReady = false;
    let built = null;
    const livePackHolder = { entry: null };

    let glFailed = false;
    let lostAt = 0;
    let lostRetryTimer = 0;
    let lastBlockReason = '';
    let lastError = '';
    let shown = false;
    let drawCount = 0;
    let cw = 0;
    let ch = 0;
    let dpr = 1;
    let needsBuild = false;
    let needsStaticBake = false;
    let needsCanvasResize = false;
    let needsSceneResize = true;
    let sceneDirty = true;
    let blurDirty = true;
    let presentDirty = true;
    let rafId = 0;
    let idleTimerId = 0;
    let running = false;
    let lastDraw = 0;
    let lastTick = 0;
    let t0 = 0;
    let act = 0;
    let chatMix = 0;
    let otherMix = 0;
    let poetryAlpha = 1;
    let viewInitialized = false;
    const ptr = { tx: 0.5, ty: 0.5, x: 0.5, y: 0.5, last: -1e9 };
    const NEUTRAL_PTR = { tx: 0.5, ty: 0.5, x: 0.5, y: 0.5, last: -1e9 };
    const frameCtx = { mode: mode, w: 0, h: 0, dpr: 1, time: 0, mouse: null, act: 0, still: false, quality: sceneQualityLevel, poetryAlpha: 1 };
    let curLayout = {
      winW: 1280,
      winH: 800,
      cw: 1280,
      ch: 800,
      dpr: 1,
      view: 'home',
      mainRect: [0, 0, 1280, 800],
      mainRadius: 12,
      sideRect: [0, 0, 0, 0],
      sideRadius: 12,
      chatCol: [640, 384],
      hole0: [0, 0, 0, 0],
      hole0Rad: [0, 0, 0, 0],
      hole1: [0, 0, 0, 0],
      hole1Rad: [0, 0, 0, 0],
      isResizing: false
    };

    // Canonical build cache (keyed by version + theme + mode + quality; NEVER invalidated on window resize!)
    const SCENE_CACHE_VER =
      'v3:' +
      (typeof PATCH_VERSION === 'string' && PATCH_VERSION ? PATCH_VERSION : '0') +
      ':' +
      ((win && win.__ag_hook_chunk_rev) || 0);
    const buildStore = win ? (win.__agSceneBuildCache = win.__agSceneBuildCache || new Map()) : new Map();

    function releaseTexSource(src) {
      if (!src || typeof src !== 'object') return;
      if (typeof src.close === 'function') {
        try { src.close(); } catch (e) {}
      } else if (Array.isArray(src.pack)) {
        for (let i = 0; i < src.pack.length; i++) releaseTexSource(src.pack[i]);
      } else if (typeof src.width === 'number' && typeof src.height === 'number') {
        try { src.width = 0; src.height = 0; } catch (e) {}
      }
    }
    function releaseBuildEntry(entry) {
      if (!entry || !entry.tex) return;
      for (const k in entry.tex) releaseTexSource(entry.tex[k]);
    }
    if (buildStore.size > 0) {
      const prefix = SCENE_CACHE_VER + ':';
      for (const pair of Array.from(buildStore.entries())) {
        if (typeof pair[0] !== 'string' || !pair[0].startsWith(prefix)) {
          buildStore.delete(pair[0]);
          releaseBuildEntry(pair[1]);
        }
      }
    }
    function getBuildCache(m) {
      const k = SCENE_CACHE_VER + ':' + spec.id + ':' + m + ':' + sceneQualityKey;
      const v = buildStore.get(k);
      if (v) {
        buildStore.delete(k);
        buildStore.set(k, v);
      }
      return v || null;
    }
    function setBuildCache(m, v) {
      const k = SCENE_CACHE_VER + ':' + spec.id + ':' + m + ':' + sceneQualityKey;
      const prev = buildStore.get(k);
      if (prev && prev !== v) releaseBuildEntry(prev);
      buildStore.delete(k);
      buildStore.set(k, v);
      while (buildStore.size > 4) {
        const oldest = buildStore.keys().next().value;
        if (oldest === undefined) break;
        const evicted = buildStore.get(oldest);
        buildStore.delete(oldest);
        releaseBuildEntry(evicted);
      }
    }

    function isTexSourceValid(src) {
      if (!src || typeof src !== 'object') return false;
      if (Array.isArray(src.pack)) {
        for (let i = 0; i < src.pack.length; i++) if (!isTexSourceValid(src.pack[i])) return false;
        return true;
      }
      if (typeof src.width === 'number' && typeof src.height === 'number' && (src.width <= 0 || src.height <= 0)) {
        return false;
      }
      return true;
    }

    function ensureBuiltCache(targetMode) {
      if (spec.skipBuildCache) {
        const out = typeof spec.build === 'function' ? spec.build(CANON_W, CANON_H, 1, targetMode, kit) || {} : {};
        return { w: CANON_W, h: CANON_H, mode: targetMode, quality: sceneQualityKey, tex: out.tex || {}, uni: out.uni || {} };
      }
      let cache = getBuildCache(targetMode);
      if (cache && cache.tex) {
        for (const k in cache.tex) {
          if (!isTexSourceValid(cache.tex[k])) { cache = null; break; }
        }
      }
      if (!cache) {
        const out = typeof spec.build === 'function' ? spec.build(CANON_W, CANON_H, 1, targetMode, kit) || {} : {};
        cache = { w: CANON_W, h: CANON_H, mode: targetMode, quality: sceneQualityKey, tex: out.tex || {}, uni: out.uni || {} };
        setBuildCache(targetMode, cache);
      }
      return cache;
    }

    function clock() {
      return win && win.performance && typeof win.performance.now === 'function' ? win.performance.now() : Date.now();
    }

    function getBody() {
      return safeCtx.body || (doc ? doc.body : null);
    }

    function isPluginContext() {
      return Boolean(safeCtx.isPluginFrame) || attr(rootEl, 'data-ag-page-type') === 'plugin';
    }

    function isReducedMotion() {
      try {
        return Boolean(win && typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (e) {
        return false;
      }
    }

    function isVisible(el) {
      if (!el || el.isConnected === false) return false;
      try {
        if (typeof el.checkVisibility === 'function') {
          return Boolean(el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
        }
        const gcs = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle.bind(win) : typeof getComputedStyle === 'function' ? getComputedStyle : null;
        if (gcs) {
          const bodyEl = getBody();
          let cur = el;
          for (let depth = 0; cur && (depth === 0 || cur.nodeType === 1) && depth < 64; depth++) {
            const cs = gcs(cur);
            if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.01)) return false;
            if (cur === rootEl || cur === bodyEl) break;
            cur = cur.parentElement || cur.parentNode;
          }
        }
        const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
        return !r || (r.width > 0 && r.height > 0);
      } catch (e) {
        return false;
      }
    }

    function query(sel) {
      try {
        return doc && typeof doc.querySelector === 'function' ? doc.querySelector(sel) : null;
      } catch (e) {
        return null;
      }
    }

    function queryAll(sel) {
      try {
        if (doc && typeof doc.querySelectorAll === 'function') {
          const list = doc.querySelectorAll(sel);
          if (list && list.length) return list;
        }
      } catch (e) {}
      const single = query(sel);
      return single ? [single] : [];
    }

    function isInsideSidePanel(el) {
      return Boolean(el && typeof el.closest === 'function' && el.closest('[data-side-panel-body]'));
    }

    function findAnyHomeAnchors() {
      const nodes = queryAll('[data-testid="home-greeting"], [data-testid="home-splash-content"]');
      const out = [];
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (!el || el.isConnected === false || isInsideSidePanel(el)) continue;
        out.push(el);
      }
      return out;
    }

    function findHomeAnchor() {
      const nodes = findAnyHomeAnchors();
      for (let i = 0; i < nodes.length; i++) {
        if (isVisible(nodes[i])) return nodes[i];
      }
      return null;
    }

    function hasVisibleConversation() {
      const nodes = queryAll('[data-testid="conversation-view"][data-cascade-id], [data-testid="user-message-content"]');
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (!el || isInsideSidePanel(el)) continue;
        if (attr(el, 'data-testid') === 'conversation-view' && !String(attr(el, 'data-cascade-id') || '').trim()) {
          continue;
        }
        if (isVisible(el)) return true;
      }
      return false;
    }

    function findVisibleElement(sel) {
      const nodes = queryAll(sel);
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (!isVisible(el)) continue;
        try {
          const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
          if (!r || (r.width > 4 && r.height > 4)) return el;
        } catch (e) {
          return el;
        }
      }
      return nodes.length ? nodes[0] : null;
    }

    function hasOpenDialog() {
      const nodes = queryAll('[role="dialog"], [role="alertdialog"]');
      for (let i = 0; i < nodes.length; i++) {
        if (isVisible(nodes[i])) return true;
      }
      return false;
    }

    function findVisibleHoleLeaves() {
      const bodyEl = getBody();
      const out = [];
      const seen = new Set();
      function addCandidate(el) {
        if (!el || seen.has(el) || el === bodyEl || el === rootEl) return;
        if (el.classList && (el.classList.contains('agy-shell') || el.classList.contains('agy-inset-shell') || el.classList.contains('agy-sheet'))) return;
        if (!isVisible(el)) return;
        try {
          const r = el.getBoundingClientRect();
          if (!r || r.width <= 4 || r.height <= 4) return;
        } catch (e) { return; }
        seen.add(el);
        out.push(el);
      }
      const explicit = queryAll('[data-browser-hole]:not([data-browser-hole="false"])');
      for (let i = 0; i < explicit.length; i++) addCandidate(explicit[i]);
      if (out.length === 0) {
        const flagged = queryAll('[data-has-browser-hole="true"]');
        for (let i = 0; i < flagged.length; i++) {
          const el = flagged[i];
          if (!el || el === bodyEl || el === rootEl) continue;
          if (typeof el.querySelector === 'function' && el.querySelector('[data-has-browser-hole="true"], [data-browser-hole]:not([data-browser-hole="false"])')) {
            continue;
          }
          addCandidate(el);
        }
      }
      return out;
    }

    function readInfo() {
      const plugin = !doc || isPluginContext();
      const holeLeaves = plugin ? [] : findVisibleHoleLeaves();
      const hole = holeLeaves.length > 0;
      const dialog = !plugin && hasOpenDialog();
      const anchor = plugin ? null : findHomeAnchor();
      const hasConv = !plugin && hasVisibleConversation();
      const home = Boolean(anchor && !hasConv);
      const view = home ? 'home' : hasConv ? 'chat' : 'other';
      const shell = plugin ? null : query('.agy-inset-shell');
      const main =
        (anchor && anchor.closest && anchor.closest('[data-main-content-body]')) ||
        findVisibleElement('[data-main-content-body]') ||
        null;
      const side = plugin ? null : findVisibleElement('[data-side-panel-body]') || null;
      const liveHost = shell || main;
      return { mode, plugin, hole, holeLeaves, dialog, enabled: true, home, view, shell, main, side, liveHost };
    }

    function computeCanvasMetrics(w, h) {
      const rawDpr = Math.min(DPR_HARD_CAP, Math.max(1, (win && win.devicePixelRatio) || 1));
      const scale = SCENE_RES_SCALES[sceneResKey] || SCENE_RES_SCALES.native;
      const area = Math.max(1, w * h);
      const maxEdge = Math.max(1, w, h);
      const capByArea = Math.sqrt(MAX_PIXELS_GUARD / area);
      const capByEdge = MAX_EDGE_GUARD / maxEdge;
      const nextDpr = Math.max(0.5, Math.min(rawDpr * scale, capByArea, capByEdge));
      return {
        w: Math.max(1, Math.round(w * nextDpr)),
        h: Math.max(1, Math.round(h * nextDpr)),
        dpr: nextDpr
      };
    }

    function readBorderRadius(el, cachedEl, cachedVal, save) {
      if (!el) return 0;
      if (el === cachedEl) return cachedVal;
      let r = 12;
      try {
        const cs = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle(el) : null;
        if (cs) {
          const parsed = parseFloat(cs.borderTopLeftRadius || '12');
          if (Number.isFinite(parsed)) r = parsed;
        }
      } catch (e) {}
      save(el, r);
      return r;
    }

    // Pure DOM geometry reads (ZERO DOM style writes -> zero style recalc storm!).
    function measureLayout(info, resizingFlag) {
      const hostEl = info.liveHost;
      const hr = hostEl && typeof hostEl.getBoundingClientRect === 'function' ? hostEl.getBoundingClientRect() : null;
      const hostLeft = hr ? hr.left : 0;
      const hostTop = hr ? hr.top : 0;
      const winW = Math.max(1, (hr && hr.width) || (win && win.innerWidth) || 1280);
      const winH = Math.max(1, (hr && hr.height) || (win && win.innerHeight) || 800);
      const metrics = computeCanvasMetrics(winW, winH);

      let mainRect = [0, 0, winW, winH];
      let mainRadius = 0;
      if (info.main && typeof info.main.getBoundingClientRect === 'function') {
        try {
          const mr = info.main.getBoundingClientRect();
          if (mr && mr.width > 4 && mr.height > 4) {
            mainRect = [
              mr.left - hostLeft,
              mr.top - hostTop,
              mr.width,
              mr.height
            ];
            mainRadius = readBorderRadius(info.main, cachedMainEl, cachedMainRadius, function (e, v) { cachedMainEl = e; cachedMainRadius = v; });
          }
        } catch (e) {}
      }

      let sideRect = [0, 0, 0, 0];
      let sideRadius = 12;
      if (info.side && typeof info.side.getBoundingClientRect === 'function') {
        try {
          const sr = info.side.getBoundingClientRect();
          // Ignore side panel when slid off-screen (e.g. left >= winW) or collapsed.
          const sx = sr.left - hostLeft;
          const sy = sr.top - hostTop;
          if (sr && sr.width > 4 && sr.height > 4 && sx < winW - 2 && sx + sr.width > 2) {
            sideRect = [sx, sy, sr.width, sr.height];
            sideRadius = readBorderRadius(info.side, cachedSideEl, cachedSideRadius, function (e, v) { cachedSideEl = e; cachedSideRadius = v; });
          }
        } catch (e) {}
      }

      // Measure actual rendered chat content column inside [data-main-content-body].
      let colCx = mainRect[0] + mainRect[2] * 0.5;
      let colHalfW = Math.min(mainRect[2] * 0.5, 408);
      if (info.view === 'chat' && info.main && typeof info.main.querySelector === 'function') {
        try {
          const colEl =
            info.main.querySelector('.surface-composer') ||
            info.main.querySelector('[data-markdown-root]') ||
            info.main.querySelector('[data-testid="conversation-view"]');
          if (colEl && typeof colEl.getBoundingClientRect === 'function') {
            const cr = colEl.getBoundingClientRect();
            if (cr && cr.width >= 240 && cr.width <= mainRect[2] + 4) {
              colCx = (cr.left - hostLeft) + cr.width * 0.5;
              // Add 24px breathing margin outside text/composer edges so feather never touches characters.
              colHalfW = Math.min(mainRect[2] * 0.5, cr.width * 0.5 + 24);
            }
          }
        } catch (e) {}
      }

      function measureHoleSlot(el) {
        if (!el || typeof el.getBoundingClientRect !== 'function') {
          return { rect: [0, 0, 0, 0], rad: [0, 0, 0, 0] };
        }
        try {
          const hr2 = el.getBoundingClientRect();
          if (!hr2 || hr2.width <= 4 || hr2.height <= 4) {
            return { rect: [0, 0, 0, 0], rad: [0, 0, 0, 0] };
          }
          const x = hr2.left - hostLeft;
          const y = hr2.top - hostTop;
          if (x >= winW - 2 || x + hr2.width <= 2 || y >= winH - 2 || y + hr2.height <= 2) {
            return { rect: [0, 0, 0, 0], rad: [0, 0, 0, 0] };
          }
          let rTL = 0, rTR = 0, rBR = 0, rBL = 0;
          const gcs = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle.bind(win) : null;
          if (gcs) {
            const cs = gcs(el);
            if (cs) {
              rTL = parseFloat(cs.borderTopLeftRadius || '0') || 0;
              rTR = parseFloat(cs.borderTopRightRadius || '0') || 0;
              rBR = parseFloat(cs.borderBottomRightRadius || '0') || 0;
              rBL = parseFloat(cs.borderBottomLeftRadius || '0') || 0;
            }
            const pane = el.closest && el.closest('[data-side-panel-body], [data-main-content-body], [data-pane-id]');
            if (pane && typeof pane.getBoundingClientRect === 'function') {
              const pr = pane.getBoundingClientRect();
              const pcs = gcs(pane);
              if (pr && pcs) {
                const eps = 3;
                const nearL = Math.abs(hr2.left - pr.left) <= eps;
                const nearR = Math.abs(hr2.right - pr.right) <= eps;
                const nearT = Math.abs(hr2.top - pr.top) <= eps;
                const nearB = Math.abs(hr2.bottom - pr.bottom) <= eps;
                if (nearL && nearT) rTL = Math.max(rTL, parseFloat(pcs.borderTopLeftRadius || '0') || 0);
                if (nearR && nearT) rTR = Math.max(rTR, parseFloat(pcs.borderTopRightRadius || '0') || 0);
                if (nearR && nearB) rBR = Math.max(rBR, parseFloat(pcs.borderBottomRightRadius || '0') || 0);
                if (nearL && nearB) rBL = Math.max(rBL, parseFloat(pcs.borderBottomLeftRadius || '0') || 0);
              }
            }
          }
          return { rect: [x, y, hr2.width, hr2.height], rad: [rTL, rTR, rBR, rBL] };
        } catch (e) {
          return { rect: [0, 0, 0, 0], rad: [0, 0, 0, 0] };
        }
      }

      const holeSlots = info.holeLeaves || [];
      const h0 = measureHoleSlot(holeSlots[0]);
      const h1 = measureHoleSlot(holeSlots[1]);

      return {
        winW,
        winH,
        cw: metrics.w,
        ch: metrics.h,
        dpr: metrics.dpr,
        view: info.view,
        mainRect,
        mainRadius,
        sideRect,
        sideRadius,
        chatCol: [colCx, colHalfW],
        hole0: h0.rect,
        hole0Rad: h0.rad,
        hole1: h1.rect,
        hole1Rad: h1.rad,
        isResizing: Boolean(resizingFlag)
      };
    }

    function layoutSignature(l) {
      return [
        Math.round(l.winW), Math.round(l.winH), l.cw, l.ch, l.view, l.isResizing ? 1 : 0,
        Math.round(l.mainRect[0]), Math.round(l.mainRect[1]), Math.round(l.mainRect[2]), Math.round(l.mainRect[3]), Math.round(l.mainRadius),
        Math.round(l.sideRect[0]), Math.round(l.sideRect[1]), Math.round(l.sideRect[2]), Math.round(l.sideRect[3]), Math.round(l.sideRadius),
        Math.round(l.chatCol[0]), Math.round(l.chatCol[1]),
        Math.round(l.hole0[0]), Math.round(l.hole0[1]), Math.round(l.hole0[2]), Math.round(l.hole0[3]),
        Math.round(l.hole0Rad[0]), Math.round(l.hole0Rad[1]), Math.round(l.hole0Rad[2]), Math.round(l.hole0Rad[3]),
        Math.round(l.hole1[0]), Math.round(l.hole1[1]), Math.round(l.hole1[2]), Math.round(l.hole1[3]),
        Math.round(l.hole1Rad[0]), Math.round(l.hole1Rad[1]), Math.round(l.hole1Rad[2]), Math.round(l.hole1Rad[3])
      ].join(',');
    }

    function modeNeedsMainPrepass(m) {
      if (typeof spec.workerPrepass === 'function') return false;
      if (typeof spec.gpuBakes === 'function') return false;
      if (typeof spec.prepass !== 'function') return false;
      if (typeof spec.warmup !== 'function') return true;
      let touched = false;
      const spy = {
        get createFramebuffer() { touched = true; return undefined; },
        get createShader() { touched = true; return undefined; },
        get getExtension() { touched = true; return undefined; }
      };
      try {
        spec.warmup(spy, m, sceneQualityLevel);
      } catch (e) {
        return true;
      }
      return touched;
    }

    function canUseWorker(m) {
      if (win && win.__agSceneWorkerBlocked) return false;
      if (modeNeedsMainPrepass(m)) return false;
      const CanvasCtor = (win && win.HTMLCanvasElement) || (typeof HTMLCanvasElement !== 'undefined' ? HTMLCanvasElement : null);
      return Boolean(
        win &&
        typeof win.Worker === 'function' &&
        typeof win.Blob === 'function' &&
        win.URL &&
        typeof win.URL.createObjectURL === 'function' &&
        typeof win.createImageBitmap === 'function' &&
        CanvasCtor &&
        CanvasCtor.prototype &&
        typeof CanvasCtor.prototype.transferControlToOffscreen === 'function'
      );
    }

    function shadersForMode(m) {
      return {
        frag: typeof spec.fragment === 'function' ? spec.fragment(m, sceneQualityLevel) : '',
        liveFrag: typeof spec.liveFragment === 'function' ? spec.liveFragment(m, sceneQualityLevel) : '',
        staticFrag: typeof spec.staticFragment === 'function' ? spec.staticFragment(m, sceneQualityLevel) : '',
        gpuBakes: typeof spec.gpuBakes === 'function' ? spec.gpuBakes(m, sceneQualityLevel) : null
      };
    }

    function closeSerializedTextures(map) {
      if (!map) return;
      for (const k in map) {
        const d = map[k];
        if (!d) continue;
        try { if (d.bitmap && typeof d.bitmap.close === 'function') d.bitmap.close(); } catch (e) {}
        if (Array.isArray(d.bitmaps)) {
          for (let i = 0; i < d.bitmaps.length; i++) {
            try { if (d.bitmaps[i] && typeof d.bitmaps[i].close === 'function') d.bitmaps[i].close(); } catch (e) {}
          }
        }
      }
    }

    function serializeTextures(texMap, onDone) {
      const keys = texMap ? Object.keys(texMap) : [];
      if (keys.length === 0) {
        onDone(Object.create(null), []);
        return;
      }
      const out = Object.create(null);
      const transfer = [];
      const tasks = [];
      const channelBmpOpts = { imageOrientation: 'flipY', premultiplyAlpha: 'none' };
      const rgbaBmpOpts = {
        imageOrientation: 'flipY',
        premultiplyAlpha: spec.premultiplyAlpha ? 'premultiply' : 'none'
      };
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const src = texMap[k];
        if (!src) continue;
        if (Array.isArray(src.pack) && src.pack.length === 4) {
          tasks.push(
            Promise.all(src.pack.map((c) => win.createImageBitmap(c, channelBmpOpts))).then((bms) => {
              out[k] = { kind: 'pack', bitmaps: bms, w: src.w, h: src.h, repeatX: Boolean(src.repeatX), repeatY: Boolean(src.repeatY) };
              for (let j = 0; j < bms.length; j++) transfer.push(bms[j]);
            })
          );
        } else if (src.data) {
          const cp = new Float32Array(src.data);
          out[k] = { kind: 'r16f', data: cp, w: src.w, h: src.h, repeatX: Boolean(src.repeatX), repeatY: Boolean(src.repeatY) };
          transfer.push(cp.buffer);
        } else if (src.r8) {
          const cp = new Uint8Array(src.r8);
          out[k] = { kind: 'r8', data: cp, w: src.w, h: src.h, repeatX: Boolean(src.repeatX), repeatY: Boolean(src.repeatY) };
          transfer.push(cp.buffer);
        } else {
          tasks.push(
            win.createImageBitmap(src, rgbaBmpOpts).then((bm) => {
              out[k] = { kind: 'bitmap', bitmap: bm, repeatX: Boolean(src.repeatX), repeatY: Boolean(src.repeatY) };
              transfer.push(bm);
            })
          );
        }
      }
      if (tasks.length === 0) {
        onDone(out, transfer);
        return;
      }
      Promise.all(tasks).then(
        () => onDone(out, transfer),
        () => {
          closeSerializedTextures(out);
          onDone(null, null);
        }
      );
    }

    function setStageReady(ready) {
      if (!rootEl) return;
      try {
        if (ready) {
          if (attr(rootEl, 'data-ag-canvas-stage') !== 'ready') rootEl.setAttribute('data-ag-canvas-stage', 'ready');
          if (attr(rootEl, 'data-ag-wallpaper') !== (spec.id || 'scene')) rootEl.setAttribute('data-ag-wallpaper', spec.id || 'scene');
        } else {
          if (attr(rootEl, 'data-ag-canvas-stage') !== null) rootEl.removeAttribute('data-ag-canvas-stage');
          if (attr(rootEl, 'data-ag-wallpaper') === (spec.id || 'scene')) rootEl.removeAttribute('data-ag-wallpaper');
        }
      } catch (e) {}
    }

    function cleanupLegacyStageDom() {
      try {
        if (doc && typeof doc.querySelectorAll === 'function') {
          const old = doc.querySelectorAll('[data-ag-chrome-veil="1"], [data-ag-main-backdrop="1"], [data-ag-side-backdrop="1"]');
          for (let i = 0; i < old.length; i++) {
            if (old[i] && old[i].parentNode) old[i].parentNode.removeChild(old[i]);
          }
        }
        if (rootEl && rootEl.style) {
          rootEl.style.removeProperty('--ag-wallpaper');
          rootEl.style.removeProperty('--ag-wallpaper-chat');
          rootEl.style.removeProperty('--ag-wallpaper-ambient');
          rootEl.style.removeProperty('--ag-main-art-pos');
          rootEl.style.removeProperty('--ag-side-art-pos');
          rootEl.style.removeProperty('--ag-sidebar-art-pos');
        }
      } catch (e) {}
    }

    function clearWorkerReadyTimer() {
      if (workerReadyTimer && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(workerReadyTimer); } catch (e) {}
      }
      workerReadyTimer = 0;
    }

    function clearResizeSettleTimer() {
      if (resizeSettleTimer && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(resizeSettleTimer); } catch (e) {}
      }
      resizeSettleTimer = 0;
    }

    function clearSettleTimer() {
      if (settleTimerId && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(settleTimerId); } catch (e) {}
      }
      settleTimerId = 0;
      settleAttempt = 0;
    }

    // Bounded re-check catches home-greeting opacity fade-ins and keep-alive class/style view toggles
    // without background polling at rest.
    function scheduleSettleRecheck(reset) {
      if (!mounted || !win || typeof win.setTimeout !== 'function') return;
      if (reset) clearSettleTimer();
      if (settleTimerId || settleAttempt >= SETTLE_DELAYS.length) return;
      const delay = SETTLE_DELAYS[settleAttempt++];
      settleTimerId = win.setTimeout(function () {
        settleTimerId = 0;
        if (mounted) requestSync();
      }, delay);
    }

    function watchHiddenAnchors(nodes) {
      const next = [];
      if (nodes && nodes.length) {
        for (let i = 0; i < nodes.length; i++) {
          if (nodes[i] && nodes[i].isConnected !== false) next.push(nodes[i]);
        }
      }
      if (!next.length) {
        if (anchorIo) {
          try { anchorIo.disconnect(); } catch (e) {}
          anchorIo = null;
        }
        const had = observedAnchors.length > 0;
        observedAnchors = [];
        return had;
      }
      let same = next.length === observedAnchors.length;
      if (same) {
        for (let i = 0; i < next.length; i++) {
          if (next[i] !== observedAnchors[i]) {
            same = false;
            break;
          }
        }
      }
      const IoCtor =
        (win && typeof win.IntersectionObserver === 'function' && win.IntersectionObserver) ||
        (typeof IntersectionObserver === 'function' ? IntersectionObserver : null);
      if (same && (!IoCtor || anchorIo !== null)) return false;
      if (anchorIo) {
        try { anchorIo.disconnect(); } catch (e) {}
        anchorIo = null;
      }
      observedAnchors = next;
      if (IoCtor) {
        try {
          anchorIo = new IoCtor(function (entries) {
            if (!mounted) return;
            for (let i = 0; i < entries.length; i++) {
              if (entries[i] && entries[i].isIntersecting) {
                scheduleSettleRecheck(true);
                requestSync();
                return;
              }
            }
          });
          for (let i = 0; i < next.length; i++) anchorIo.observe(next[i]);
        } catch (e) {
          anchorIo = null;
        }
      }
      return true;
    }

    function clearLostRetryTimer() {
      if (lostRetryTimer && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(lostRetryTimer); } catch (e) {}
      }
      lostRetryTimer = 0;
    }

    function disposeWorkerInstance(w, url, graceful) {
      const revokeUrl = function () {
        if (url && win && win.URL && typeof win.URL.revokeObjectURL === 'function') {
          try { win.URL.revokeObjectURL(url); } catch (e) {}
        }
      };
      if (!w) {
        revokeUrl();
        return;
      }
      if (graceful && win && typeof win.setTimeout === 'function') {
        let settled = false;
        let timer = 0;
        const finish = function () {
          if (settled) return;
          settled = true;
          if (timer) { try { win.clearTimeout(timer); } catch (e) {} timer = 0; }
          try { w.onmessage = null; w.onerror = null; w.terminate(); } catch (e) {}
          revokeUrl();
        };
        w.onmessage = function (ev) {
          if (ev && ev.data && ev.data.type === 'disposed') finish();
        };
        w.onerror = finish;
        timer = win.setTimeout(finish, 120);
        try { w.postMessage({ type: 'dispose' }); } catch (e) { finish(); }
        return;
      }
      try { w.onmessage = null; w.onerror = null; } catch (e) {}
      if (graceful) { try { w.postMessage({ type: 'dispose' }); } catch (e) {} }
      try { w.terminate(); } catch (e) {}
      revokeUrl();
    }

    function postWorkerPause() {
      if (!worker || !workerInitPosted || workerPaused) return;
      workerPaused = true;
      try { worker.postMessage({ type: 'pause' }); } catch (e) {}
    }

    function postWorkerResume(forceDraw, resetShown) {
      if (!worker || !workerInitPosted) return;
      if (!workerPaused && !forceDraw && !resetShown) return;
      workerPaused = false;
      try {
        worker.postMessage({
          type: 'resume',
          reducedMotion: isReducedMotion(),
          forceDraw: Boolean(forceDraw),
          resetShown: Boolean(resetShown)
        });
      } catch (e) {}
    }

    function sendAuxItem(item) {
      if (!item || !worker || !workerReady) return;
      if (item.source && win && typeof win.createImageBitmap === 'function') {
        const wRef = worker;
        const gen = workerSeq;
        win.createImageBitmap(item.source, item.bitmapOpts || { imageOrientation: 'none', premultiplyAlpha: 'none' }).then(
          function (bm) {
            if (!mounted || worker !== wRef || gen !== workerSeq) {
              try { bm.close(); } catch (e) {}
              return;
            }
            const payload = Object.assign({}, item.payload || {}, { bitmap: bm });
            try {
              worker.postMessage({ type: 'aux', data: payload }, [bm]);
            } catch (e) {
              try { bm.close(); } catch (err) {}
            }
          },
          function () {}
        );
        return;
      }
      try {
        worker.postMessage({ type: 'aux', data: item.payload || item });
      } catch (e) {}
    }

    function flushAuxQueue() {
      if (!worker || !workerReady) return;
      const queued = pendingAuxQueue.slice();
      pendingAuxQueue.length = 0;
      for (let i = 0; i < queued.length; i++) sendAuxItem(queued[i]);
    }

    // Allows hooks (e.g. Washi Light glyph atlas) to push one-time assets to the Worker thread.
    function postAux(key, item) {
      if (key) latestAuxByKey[key] = item;
      if (worker && workerReady) {
        sendAuxItem(item);
      } else if (!key) {
        pendingAuxQueue.push(item);
      }
    }

    function fallbackFromWorker(targetHost, nextLayout) {
      if (win) win.__agSceneWorkerBlocked = true;
      workerSeq++;
      workerModeSeq++;
      workerModePending = false;
      workerPendingMode = '';
      workerPendingQuality = '';
      clearWorkerReadyTimer();
      const oldW = worker;
      const oldUrl = workerUrl;
      worker = null;
      workerUrl = '';
      workerInitPosted = false;
      workerReady = false;
      workerPaused = false;
      disposeWorkerInstance(oldW, oldUrl, false);
      if (canvas && canvas.parentNode) {
        try { canvas.parentNode.removeChild(canvas); } catch (e) {}
      }
      canvas = null;
      shown = false;
      built = null;
      if (mounted && targetHost && targetHost.isConnected !== false && nextLayout.winW >= MIN_W && nextLayout.winH >= MIN_H) {
        show(targetHost, nextLayout, true);
      }
    }

    function startWorkerCanvas(targetHost, initLayout) {
      const gen = ++workerSeq;
      const cv = doc.createElement('canvas');
      cv.setAttribute('data-ag-scene-bg', '1');
      cv.setAttribute('data-ag-theme-node', spec.id);
      cv.setAttribute('aria-hidden', 'true');
      cv.id = 'ag-' + spec.id + '-live-bg';
      cv.style.opacity = '0';
      cv.style.transition = 'opacity 420ms ease';

      let url = '';
      let w = null;
      try {
        const src = agBuildWorkerSource(spec.workerPrepass);
        url = win.URL.createObjectURL(new win.Blob([src], { type: 'application/javascript' }));
        w = new win.Worker(url);
      } catch (e) {
        if (url && win.URL && typeof win.URL.revokeObjectURL === 'function') {
          try { win.URL.revokeObjectURL(url); } catch (err) {}
        }
        if (win) win.__agSceneWorkerBlocked = true;
        return false;
      }

      let offscreen = null;
      try {
        offscreen = cv.transferControlToOffscreen();
      } catch (e) {
        disposeWorkerInstance(w, url, false);
        if (win) win.__agSceneWorkerBlocked = true;
        return false;
      }

      try {
        targetHost.appendChild(cv);
      } catch (e) {
        disposeWorkerInstance(w, url, false);
        return false;
      }

      canvas = cv;
      worker = w;
      workerUrl = url;
      workerInitPosted = false;
      workerReady = false;
      workerModeSeq++;
      workerModePending = false;
      workerPendingMode = '';
      workerPendingQuality = '';
      workerPaused = Boolean(doc && doc.hidden);
      host = targetHost;
      shown = false;
      curLayout = initLayout;
      cw = initLayout.cw;
      ch = initLayout.ch;
      dpr = initLayout.dpr;
      const initMode = mode;
      const initQuality = sceneQualityKey;
      const initQualityLevel = sceneQualityLevel;
      const initSceneMaxPx = sceneQualityProfile.sceneMaxPx || 8000000;
      const initStaticScale = staticScaleFor(initMode);
      const initIdleMs = idleMs(initMode);
      const initActiveMs = activeMs();
      livePrefs = readBackdropPrefs(initMode);

      w.onmessage = function (ev) {
        if (!mounted || worker !== w || gen !== workerSeq) return;
        const msg = ev && ev.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'ready') {
          clearWorkerReadyTimer();
          workerReady = true;
          for (const k in latestAuxByKey) sendAuxItem(latestAuxByKey[k]);
          flushAuxQueue();
        } else if (msg.type === 'firstFrame') {
          drawCount = Math.max(drawCount + 1, msg.draws || 1);
          if (msg.mode === mode) {
            if (canvas && !shown) {
              shown = true;
              canvas.style.opacity = '1';
              setStageReady(true);
            }
            if (dialogPaused || (doc && doc.hidden)) {
              postWorkerPause();
            }
          }
        } else if (msg.type === 'contextLost') {
          onContextLost();
        } else if (msg.type === 'error') {
          if (!workerReady) {
            fallbackFromWorker(targetHost, curLayout);
          } else if (msg.fatal) {
            glFailed = true;
            lastError = msg.reason || 'worker-webgl-error';
            teardown();
          }
        }
      };

      w.onerror = function () {
        if (!mounted || worker !== w || gen !== workerSeq) return;
        if (!workerReady) {
          fallbackFromWorker(targetHost, curLayout);
        } else {
          teardown();
        }
      };

      clearWorkerReadyTimer();
      const cache = ensureBuiltCache(initMode);
      const initShaders = shadersForMode(initMode);
      built = { mode: initMode, quality: initQuality, uni: cache.uni };
      serializeTextures(cache.tex, function (texDescs, transfer) {
        if (!mounted || worker !== w || gen !== workerSeq) {
          closeSerializedTextures(texDescs);
          return;
        }
        if (!texDescs) {
          fallbackFromWorker(targetHost, curLayout);
          return;
        }
        try {
          const initPaused = Boolean((doc && doc.hidden) || lastBlockReason === 'too-small');
          workerPaused = initPaused;
          const initPrefs = Object.assign(readBackdropPrefs(initMode), {
            quality: initQualityLevel,
            sceneMaxPx: initSceneMaxPx,
            idleMs: initIdleMs,
            activeMs: initActiveMs,
            staticScale: initStaticScale
          });
          if (mode === initMode && sceneQualityKey === initQuality) {
            livePrefs = initPrefs;
          }
          w.postMessage(
            {
              type: 'init',
              canvas: offscreen,
              mode: initMode,
              isDark: initMode === 'dark' ? true : initMode === 'light' ? false : hostDark,
              premultiplyAlpha: Boolean(spec.premultiplyAlpha),
              staticIdle: STATIC_IDLE,
              staticScale: initStaticScale,
              quality: initQualityLevel,
              sceneMaxPx: initSceneMaxPx,
              idleMs: initIdleMs,
              activeMs: initActiveMs,
              pointerLiveMs: POINTER_LIVE_MS,
              timeOffset: spec.timeOffset || 0,
              artTime: typeof spec.artTime === 'number' ? spec.artTime : null,
              framing: FRAMING,
              vs: VS,
              packVs: PACK_VS,
              head: HEAD,
              packFs: PACK_FS,
              blurFs: BLUR_FS,
              presentFs: PRESENT_FS,
              shaders: initShaders,
              uni: cache.uni,
              textures: texDescs,
              layout: curLayout,
              prefs: initPrefs,
              reducedMotion: isReducedMotion(),
              paused: initPaused
            },
            [offscreen].concat(transfer)
          );
          workerInitPosted = true;
          if (!workerReady && win && typeof win.setTimeout === 'function') {
            clearWorkerReadyTimer();
            workerReadyTimer = win.setTimeout(function () {
              workerReadyTimer = 0;
              if (mounted && worker === w && gen === workerSeq && !workerReady) {
                fallbackFromWorker(targetHost, curLayout);
              }
            }, WORKER_HANDSHAKE_MS);
          }
          // If mode or quality changed while init textures were serializing, transition immediately now that init is posted.
          if (mode !== initMode || sceneQualityKey !== initQuality) {
            sendWorkerMode(mode, curLayout);
          }
        } catch (e) {
          closeSerializedTextures(texDescs);
          fallbackFromWorker(targetHost, curLayout);
        }
      });
      return true;
    }

    function sendWorkerMode(nextMode, nextLayout) {
      curLayout = nextLayout;
      cw = nextLayout.cw;
      ch = nextLayout.ch;
      dpr = nextLayout.dpr;
      livePrefs = readBackdropPrefs(nextMode);
      if (!worker || !workerInitPosted) return;
      const targetQuality = sceneQualityKey;
      const cache = ensureBuiltCache(nextMode);
      const nextShaders = shadersForMode(nextMode);
      const wRef = worker;
      const gen = workerSeq;
      const modeGen = ++workerModeSeq;
      workerModePending = true;
      workerPendingMode = nextMode;
      workerPendingQuality = targetQuality;
      serializeTextures(cache.tex, function (texDescs, transfer) {
        const isCurrentReq = worker === wRef && gen === workerSeq && modeGen === workerModeSeq;
        if (!mounted || !isCurrentReq || nextMode !== mode || targetQuality !== sceneQualityKey || !texDescs) {
          if (isCurrentReq) {
            workerModePending = false;
            workerPendingMode = '';
            workerPendingQuality = '';
          }
          closeSerializedTextures(texDescs);
          return;
        }
        workerModePending = false;
        workerPendingMode = '';
        workerPendingQuality = '';
        const freshPrefs = readBackdropPrefs(nextMode);
        livePrefs = freshPrefs;
        const wantFrame = !(doc && doc.hidden) && lastBlockReason !== 'too-small';
        try {
          worker.postMessage(
            {
              type: 'mode',
              mode: nextMode,
              isDark: nextMode === 'dark' ? true : nextMode === 'light' ? false : hostDark,
              layout: curLayout,
              prefs: freshPrefs,
              shaders: nextShaders,
              uni: cache.uni,
              textures: texDescs,
              forceFirstFrame: wantFrame
            },
            transfer
          );
          built = { mode: nextMode, quality: targetQuality, uni: cache.uni };
          if (wantFrame) workerPaused = false;
        } catch (e) {
          closeSerializedTextures(texDescs);
        }
      });
    }

    // ---- Main-Thread 3-Stage Fallback Renderer (only used when OffscreenCanvas Worker is unavailable) ----
    const supportsFbo = AG_SCENE_GL.supportsFbo;
    const linkProgram = AG_SCENE_GL.linkProgram;
    const programReady = AG_SCENE_GL.programReady;

    function linkRawProgram(vsSrc, fsSrc) {
      const p = gl.createProgram();
      const vs = AG_SCENE_GL.compile(gl, gl.VERTEX_SHADER, vsSrc);
      const fs = AG_SCENE_GL.compile(gl, gl.FRAGMENT_SHADER, fsSrc);
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.bindAttribLocation(p, 0, 'p');
      gl.linkProgram(p);
      return { p, loc: Object.create(null), vs, fs };
    }

    function hasStaticPass(m, g) {
      return Boolean(staticFloatOk && typeof spec.staticFragment === 'function' && spec.staticFragment(m, sceneQualityLevel) && supportsFbo(g));
    }

    function uniformLoc(entry, name) {
      return AG_SCENE_GL.uniformLoc(gl, entry, name);
    }

    function deleteEntry(entry) {
      AG_SCENE_GL.deleteEntry(gl, entry);
    }

    function programFor(m) {
      const useStatic = hasStaticPass(m, gl);
      const src = useStatic && typeof spec.liveFragment === 'function'
        ? spec.liveFragment(m, sceneQualityLevel)
        : spec.fragment(m, sceneQualityLevel);
      if (programs[m] && programs[m].src === src) return programs[m];
      if (programs[m]) { deleteEntry(programs[m]); delete programs[m]; }
      const entry = linkProgram(gl, src);
      entry.src = src;
      programs[m] = entry;
      return entry;
    }

    function staticProgramFor(m) {
      const src = spec.staticFragment(m, sceneQualityLevel);
      if (staticPrograms[m] && staticPrograms[m].src === src) return staticPrograms[m];
      if (staticPrograms[m]) { deleteEntry(staticPrograms[m]); delete staticPrograms[m]; }
      const entry = linkProgram(gl, src);
      entry.src = src;
      staticPrograms[m] = entry;
      return entry;
    }

    function freeTextures() {
      if (gl) {
        for (const k in textures) { try { gl.deleteTexture(textures[k]); } catch (e) {} }
      }
      textures = Object.create(null);
    }

    function freeBakeCache() {
      if (gl) {
        for (const k in bakeCache) { if (bakeCache[k] && bakeCache[k].tex) try { gl.deleteTexture(bakeCache[k].tex); } catch (e) {} }
        for (const pk in bakePrograms) deleteEntry(bakePrograms[pk]);
      }
      bakeCache = Object.create(null);
      bakePrograms = Object.create(null);
    }

    function freeStaticFbo() {
      if (gl) {
        if (staticTex) try { gl.deleteTexture(staticTex); } catch (e) {}
        if (staticFbo) try { gl.deleteFramebuffer(staticFbo); } catch (e) {}
      }
      staticTex = null; staticFbo = null; staticW = 0; staticH = 0;
    }

    function freeSceneFbo() {
      if (gl) {
        if (sceneTex) try { gl.deleteTexture(sceneTex); } catch (e) {}
        if (sceneFbo) try { gl.deleteFramebuffer(sceneFbo); } catch (e) {}
      }
      sceneTex = null; sceneFbo = null; sceneW = 0; sceneH = 0; sceneReady = false;
    }

    function freeBlurFbos() {
      if (gl) {
        if (blurTexA) try { gl.deleteTexture(blurTexA); } catch (e) {}
        if (blurFboA) try { gl.deleteFramebuffer(blurFboA); } catch (e) {}
        if (blurTexB) try { gl.deleteTexture(blurTexB); } catch (e) {}
        if (blurFboB) try { gl.deleteFramebuffer(blurFboB); } catch (e) {}
      }
      blurTexA = blurFboA = blurTexB = blurFboB = null; blurW = 0; blurH = 0; blurReady = false;
    }

    function createRgbaTarget(w, h) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (typeof gl.checkFramebufferStatus === 'function' && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        try { gl.deleteFramebuffer(fbo); gl.deleteTexture(tex); } catch (e) {}
        return null;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { fbo, tex };
    }

    function initGl() {
      try {
        gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
      } catch (e) {
        gl = null;
      }
      if (!gl) return false;
      vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      parallelExt = null;
      try { parallelExt = typeof gl.getExtension === 'function' ? gl.getExtension('KHR_parallel_shader_compile') : null; } catch (e) {}
      staticFloatOk = AG_SCENE_GL.supportsStaticFloat(gl);
      return true;
    }

    function computeMainSceneDims() {
      const winAsp = curLayout.winW / Math.max(1, curLayout.winH);
      const sceneAsp = clampNum(winAsp, FRAMING.minAspect, FRAMING.maxAspect);
      let sw, sh;
      if (winAsp >= sceneAsp) {
        sw = Math.max(1, curLayout.cw);
        sh = Math.max(1, Math.round(sw / sceneAsp));
      } else {
        sh = Math.max(1, curLayout.ch);
        sw = Math.max(1, Math.round(sh * sceneAsp));
      }
      const maxPx = sceneQualityProfile.sceneMaxPx || 8000000;
      const area = Math.max(1, sw * sh);
      let scale = 1;
      if (area > maxPx) scale = Math.min(scale, Math.sqrt(maxPx / area));
      if (Math.max(sw, sh) > MAX_EDGE_GUARD) scale = Math.min(scale, MAX_EDGE_GUARD / Math.max(sw, sh));
      sw = Math.max(64, Math.round(sw * scale));
      sh = Math.max(64, Math.round(sh * scale));
      const refCssH = winAsp >= sceneAsp ? curLayout.winW / sceneAsp : curLayout.winH;
      return { w: sw, h: sh, dpr: clampNum(sh / Math.max(1, refCssH), 0.5, 3) };
    }

    function mainEnsureSceneTarget() {
      const want = computeMainSceneDims();
      if (sceneTex && sceneFbo && sceneW === want.w && sceneH === want.h) {
        sceneDpr = want.dpr;
        needsSceneResize = false;
        return true;
      }
      freeSceneFbo();
      const r = createRgbaTarget(want.w, want.h);
      if (!r) return false;
      sceneFbo = r.fbo; sceneTex = r.tex; sceneW = want.w; sceneH = want.h; sceneDpr = want.dpr;
      sceneReady = false; needsSceneResize = false;
      if (hasStaticPass(mode, gl)) needsStaticBake = true;
      return true;
    }

    function mainBuild() {
      needsBuild = false;
      freeTextures();
      const cache = ensureBuiltCache(mode);
      for (const k in cache.tex) textures[k] = AG_SCENE_GL.uploadTo(gl, vao, livePackHolder, cache.tex[k], Boolean(spec.premultiplyAlpha), win);
      built = { mode, quality: sceneQualityKey, uni: cache.uni };
      if (hasStaticPass(mode, gl)) {
        needsStaticBake = true;
      } else {
        needsStaticBake = false;
        if (staticTex || staticFbo) freeStaticFbo();
      }
      sceneReady = false;
      sceneDirty = true;
    }

    function mainEnsureGpuBakes() {
      const list = typeof spec.gpuBakes === 'function' ? spec.gpuBakes(mode, sceneQualityLevel) : null;
      if (!list || !list.length) return null;
      const out = Object.create(null);
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (!b || !b.name || !b.frag) continue;
        const bw = Math.max(1, b.w | 0);
        const bh = Math.max(1, b.h | 0);
        const key = b.name + ':' + bw + 'x' + bh + ':' + b.frag.length;
        if (bakeCache[key] && bakeCache[key].tex) { out[b.name] = bakeCache[key].tex; continue; }
        let pe = bakePrograms[b.name];
        if (!pe || pe.src !== b.frag) {
          if (pe) deleteEntry(pe);
          pe = linkRawProgram(PACK_VS, b.frag);
          pe.src = b.frag;
          bakePrograms[b.name] = pe;
        }
        if (!programReady(gl, pe, parallelExt)) return false;
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, bw, bh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, b.repeatX ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, b.repeatY ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        if (typeof gl.checkFramebufferStatus !== 'function' || gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
          gl.viewport(0, 0, bw, bh);
          gl.useProgram(pe.p);
          gl.bindVertexArray(vao);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        try { gl.deleteFramebuffer(fbo); } catch (e) {}
        bakeCache[key] = { tex };
        out[b.name] = tex;
      }
      return out;
    }

    function mainNeedsBlur() {
      const styleOff = livePrefs.style === 'off';
      return livePrefs.chromeBlur > 0.5 || (!styleOff && livePrefs.ambientBlur > 0.5 && (chatMix > 0.004 || otherMix > 0.004 || curLayout.sideRect[2] > 4));
    }

    function mainDraw(now, forceScene) {
      if (!gl || !built) return false;
      if (!blurProgram && BLUR_FS) blurProgram = linkRawProgram(PACK_VS, BLUR_FS);
      if (!presentProgram && PRESENT_FS) presentProgram = linkRawProgram(PACK_VS, PRESENT_FS);
      if ((blurProgram && !programReady(gl, blurProgram, parallelExt)) || (presentProgram && !programReady(gl, presentProgram, parallelExt))) return false;

      if (!(curLayout.isResizing && sceneReady && sceneTex)) {
        if (forceScene || sceneDirty || !sceneReady || needsSceneResize) {
          if (!mainEnsureSceneTarget()) return false;
          let entry = programFor(mode);
          const bakeEntry = needsStaticBake && hasStaticPass(mode, gl) ? staticProgramFor(mode) : null;
          const hasGpuBakes = typeof spec.gpuBakes === 'function';
          if (!hasGpuBakes && typeof spec.warmup === 'function') { try { spec.warmup(gl, mode, sceneQualityLevel); } catch (e) {} }
          const bakedMap = mainEnsureGpuBakes();
          if (bakedMap === false) return false;
          const mainReady = programReady(gl, entry, parallelExt);
          if (bakeEntry && !programReady(gl, bakeEntry, parallelExt)) return false;
          if (!mainReady) return false;
          if (needsStaticBake) {
            needsStaticBake = false;
            if (hasStaticPass(mode, gl)) {
              const scale = staticScaleFor(mode);
              const sw = Math.max(1, Math.round(sceneW * scale));
              const sh = Math.max(1, Math.round(sceneH * scale));
              let fboOk = true;
              if (!staticTex || !staticFbo || staticW !== sw || staticH !== sh) {
                freeStaticFbo();
                staticTex = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_2D, staticTex);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, sw, sh, 0, gl.RGBA, gl.HALF_FLOAT, null);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                staticFbo = gl.createFramebuffer();
                gl.bindFramebuffer(gl.FRAMEBUFFER, staticFbo);
                gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, staticTex, 0);
                if (typeof gl.checkFramebufferStatus === 'function' && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                  staticFloatOk = false;
                  freeStaticFbo();
                  for (const pm in programs) { deleteEntry(programs[pm]); delete programs[pm]; }
                  fboOk = false;
                } else {
                  staticW = sw; staticH = sh;
                }
              } else {
                gl.bindFramebuffer(gl.FRAMEBUFFER, staticFbo);
              }
              if (fboOk) {
                const se = staticProgramFor(mode);
                gl.viewport(0, 0, sw, sh);
                gl.useProgram(se.p);
                gl.bindVertexArray(vao);
                if (typeof gl.uniform4f === 'function') gl.uniform4f(uniformLoc(se, 'uView'), 0, 0, 1, 1);
                gl.uniform2f(uniformLoc(se, 'uRes'), sw, sh);
                gl.uniform1f(uniformLoc(se, 'uTime'), typeof spec.artTime === 'number' ? spec.artTime : (spec.timeOffset || 0));
                gl.uniform1f(uniformLoc(se, 'uDpr'), sceneDpr * scale);
                gl.uniform2f(uniformLoc(se, 'uMouse'), 0.5, 0.5);
                gl.uniform1f(uniformLoc(se, 'uAct'), 0);
                gl.uniform1f(uniformLoc(se, 'uDark'), isDarkMode() ? 1 : 0);
                gl.uniform1f(uniformLoc(se, 'uQuality'), sceneQualityLevel);
                for (const k in built.uni) gl.uniform1f(uniformLoc(se, k), built.uni[k]);
                let u = 0;
                for (const k in textures) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, textures[k]); gl.uniform1i(uniformLoc(se, k), u); u++; }
                gl.drawArrays(gl.TRIANGLES, 0, 3);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
              } else {
                entry = programFor(mode);
                if (!programReady(gl, entry, parallelExt)) return false;
              }
            }
          }

          const isDyn = Boolean(livePrefs.dynamic && !livePrefs.reducedMotion);
          const time = isDyn ? ((now - t0) / 1000 + (spec.timeOffset || 0)) : (typeof spec.artTime === 'number' ? spec.artTime : 24 + (spec.timeOffset || 0));
          const useInt = Boolean(livePrefs.interactive && !livePrefs.reducedMotion);
          const winAsp = curLayout.winW / Math.max(1, curLayout.winH);
          const mapped = useInt ? AG_SCENE_GL.computeCoverUv(ptr.x, ptr.y, winAsp, sceneW / Math.max(1, sceneH), FRAMING.focalX, FRAMING.focalY) : [0.5, 0.5];
          const effAct = useInt ? act : 0;

          frameCtx.mode = mode; frameCtx.w = sceneW; frameCtx.h = sceneH; frameCtx.dpr = sceneDpr;
          frameCtx.time = time; frameCtx.mouse = useInt ? { x: mapped[0], y: mapped[1] } : NEUTRAL_PTR;
          frameCtx.act = effAct; frameCtx.still = !isDyn; frameCtx.quality = sceneQualityLevel; frameCtx.poetryAlpha = poetryAlpha;
          let extra = null;
          if (!hasGpuBakes && typeof spec.prepass === 'function') {
            extra = spec.prepass(gl, frameCtx);
            if (extra === false) return false;
            if (extra) gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          }
          gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
          gl.viewport(0, 0, sceneW, sceneH);
          gl.useProgram(entry.p);
          gl.bindVertexArray(vao);
          if (typeof gl.uniform4f === 'function') gl.uniform4f(uniformLoc(entry, 'uView'), 0, 0, 1, 1);
          gl.uniform2f(uniformLoc(entry, 'uRes'), sceneW, sceneH);
          gl.uniform1f(uniformLoc(entry, 'uTime'), time);
          gl.uniform1f(uniformLoc(entry, 'uDpr'), sceneDpr);
          gl.uniform2f(uniformLoc(entry, 'uMouse'), mapped[0], mapped[1]);
          gl.uniform1f(uniformLoc(entry, 'uAct'), effAct);
          gl.uniform1f(uniformLoc(entry, 'uDark'), isDarkMode() ? 1 : 0);
          gl.uniform1f(uniformLoc(entry, 'uQuality'), sceneQualityLevel);
          for (const k in built.uni) gl.uniform1f(uniformLoc(entry, k), built.uni[k]);
          let unit = 0;
          for (const k in textures) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, textures[k]); gl.uniform1i(uniformLoc(entry, k), unit); unit++; }
          if (staticTex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, staticTex); gl.uniform1i(uniformLoc(entry, 'uStatic'), unit); unit++; }
          if (bakedMap) { for (const bk in bakedMap) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, bakedMap[bk]); gl.uniform1i(uniformLoc(entry, bk), unit); unit++; } }
          if (extra) { for (const ek in extra) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, extra[ek]); gl.uniform1i(uniformLoc(entry, ek), unit); unit++; } }
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          sceneReady = true; sceneDirty = false; blurReady = false; blurDirty = true; presentDirty = true;
        }
        if ((blurDirty || (mainNeedsBlur() && !blurReady)) && sceneReady) {
          if (mainNeedsBlur()) {
            const bw = Math.max(64, Math.round(sceneW * 0.25));
            const bh = Math.max(64, Math.round(sceneH * 0.25));
            if (!blurTexA || !blurTexB || blurW !== bw || blurH !== bh) {
              freeBlurFbos();
              const a = createRgbaTarget(bw, bh);
              const b = a ? createRgbaTarget(bw, bh) : null;
              if (a && b) {
                blurFboA = a.fbo; blurTexA = a.tex; blurFboB = b.fbo; blurTexB = b.tex; blurW = bw; blurH = bh;
              } else if (a) {
                try { gl.deleteFramebuffer(a.fbo); gl.deleteTexture(a.tex); } catch (e) {}
              }
            }
            if (blurTexA && blurTexB) {
              const effPx = Math.max(livePrefs.style === 'off' ? 0 : livePrefs.ambientBlur, livePrefs.chromeBlur);
              const iters = effPx > 26 ? 3 : effPx > 14 ? 2 : 1;
              const baseStep = clampNum((effPx * 0.28) * (blurW / Math.max(320, curLayout.winW)), 0.55, 3.8);
              gl.useProgram(blurProgram.p);
              gl.bindVertexArray(vao);
              let srcTex = sceneTex;
              for (let it = 0; it < iters; it++) {
                const mul = it === 0 ? 1.0 : it === 1 ? 1.42 : 1.95;
                gl.bindFramebuffer(gl.FRAMEBUFFER, blurFboA);
                gl.viewport(0, 0, blurW, blurH);
                gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, srcTex);
                gl.uniform1i(uniformLoc(blurProgram, 'uSrc'), 0);
                gl.uniform2f(uniformLoc(blurProgram, 'uStep'), (baseStep * mul) / blurW, 0);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
                gl.bindFramebuffer(gl.FRAMEBUFFER, blurFboB);
                gl.viewport(0, 0, blurW, blurH);
                gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, blurTexA);
                gl.uniform1i(uniformLoc(blurProgram, 'uSrc'), 0);
                gl.uniform2f(uniformLoc(blurProgram, 'uStep'), 0, (baseStep * mul) / blurH);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
                srcTex = blurTexB;
              }
              gl.bindFramebuffer(gl.FRAMEBUFFER, null);
              blurReady = true;
            }
          }
          blurDirty = false;
        }
      }

      if (!sceneReady || !sceneTex) return false;
      if (canvas && (needsCanvasResize || canvas.width !== curLayout.cw || canvas.height !== curLayout.ch)) {
        if (canvas.width !== curLayout.cw) canvas.width = curLayout.cw;
        if (canvas.height !== curLayout.ch) canvas.height = curLayout.ch;
        needsCanvasResize = false;
      }
      const useBlur = blurReady && blurTexB && mainNeedsBlur();
      const styleOff = livePrefs.style === 'off' ? 1 : 0;
      const effPx = Math.max(1, Math.max(styleOff ? 0 : livePrefs.ambientBlur, livePrefs.chromeBlur));
      const chromeBlurMix = useBlur && livePrefs.chromeBlur > 0.5 ? clampNum(livePrefs.chromeBlur / effPx, 0, 1) : 0;
      const paneBlurMix = useBlur && !styleOff && livePrefs.ambientBlur > 0.5 ? clampNum(livePrefs.ambientBlur / effPx, 0, 1) : 0;

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, curLayout.cw, curLayout.ch);
      gl.useProgram(presentProgram.p);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.uniform1i(uniformLoc(presentProgram, 'uScene'), 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, useBlur ? blurTexB : sceneTex);
      gl.uniform1i(uniformLoc(presentProgram, 'uBlur'), 1);
      gl.uniform2f(uniformLoc(presentProgram, 'uWinSize'), curLayout.winW, curLayout.winH);
      gl.uniform1f(uniformLoc(presentProgram, 'uDpr'), curLayout.dpr);
      gl.uniform1f(uniformLoc(presentProgram, 'uSceneAspect'), sceneW / Math.max(1, sceneH));
      gl.uniform2f(uniformLoc(presentProgram, 'uFocal'), FRAMING.focalX, FRAMING.focalY);
      gl.uniform4f(uniformLoc(presentProgram, 'uMainRect'), curLayout.mainRect[0], curLayout.mainRect[1], curLayout.mainRect[2], curLayout.mainRect[3]);
      gl.uniform1f(uniformLoc(presentProgram, 'uMainRadius'), curLayout.mainRadius);
      gl.uniform4f(uniformLoc(presentProgram, 'uSideRect'), curLayout.sideRect[0], curLayout.sideRect[1], curLayout.sideRect[2], curLayout.sideRect[3]);
      gl.uniform1f(uniformLoc(presentProgram, 'uSideRadius'), curLayout.sideRadius);
      gl.uniform4f(uniformLoc(presentProgram, 'uChatCol'), curLayout.chatCol[0], curLayout.chatCol[1], livePrefs.chatFeather, livePrefs.edgeReveal);
      gl.uniform4f(uniformLoc(presentProgram, 'uViewMix'), chatMix, otherMix, styleOff, chromeBlurMix);
      gl.uniform4f(uniformLoc(presentProgram, 'uVeilAlpha'), livePrefs.chrome, livePrefs.chromeEnd, livePrefs.chatCore, livePrefs.chatEdge);
      gl.uniform1f(uniformLoc(presentProgram, 'uSideAlpha'), livePrefs.sidePanel);
      gl.uniform1f(uniformLoc(presentProgram, 'uPaneBlurMix'), paneBlurMix);
      gl.uniform3f(uniformLoc(presentProgram, 'uBgColor'), livePrefs.bgColor[0], livePrefs.bgColor[1], livePrefs.bgColor[2]);
      gl.uniform3f(uniformLoc(presentProgram, 'uShellColor'), livePrefs.shellColor[0], livePrefs.shellColor[1], livePrefs.shellColor[2]);
      gl.uniform4f(uniformLoc(presentProgram, 'uHole0'), curLayout.hole0[0], curLayout.hole0[1], curLayout.hole0[2], curLayout.hole0[3]);
      gl.uniform4f(uniformLoc(presentProgram, 'uHole0Rad'), curLayout.hole0Rad[0], curLayout.hole0Rad[1], curLayout.hole0Rad[2], curLayout.hole0Rad[3]);
      gl.uniform4f(uniformLoc(presentProgram, 'uHole1'), curLayout.hole1[0], curLayout.hole1[1], curLayout.hole1[2], curLayout.hole1[3]);
      gl.uniform4f(uniformLoc(presentProgram, 'uHole1Rad'), curLayout.hole1Rad[0], curLayout.hole1Rad[1], curLayout.hole1Rad[2], curLayout.hole1Rad[3]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      presentDirty = false;
      drawCount++;
      if (!shown && canvas) {
        shown = true;
        canvas.style.opacity = '1';
        setStageReady(true);
      }
      return true;
    }

    function stepSmooth(cur, target, rate, dt) {
      const next = cur + (target - cur) * (1 - Math.exp(-rate * dt));
      return Math.abs(target - next) < 0.0025 ? target : next;
    }

    function mainFrame(ts) {
      rafId = 0;
      if (!running || !mounted || !gl) return;
      if (doc && doc.hidden) { stopLoop(); return; }
      const now = typeof ts === 'number' && ts > 0 ? ts : clock();
      const dt = lastTick > 0 ? Math.min(0.1, Math.max(0.008, (now - lastTick) / 1000)) : 0.016;
      lastTick = now;
      if (needsBuild) mainBuild();

      const targetChat = curLayout.view === 'chat' ? 1 : 0;
      const targetOther = curLayout.view === 'other' ? 1 : 0;
      const targetPoetry = (curLayout.view !== 'home' && livePrefs.cleanChat) ? 0 : 1;
      if (!viewInitialized || livePrefs.reducedMotion) {
        chatMix = targetChat; otherMix = targetOther; poetryAlpha = targetPoetry; viewInitialized = true;
      } else {
        const pc = chatMix, po = otherMix, pp = poetryAlpha;
        chatMix = stepSmooth(chatMix, targetChat, 11.5, dt);
        otherMix = stepSmooth(otherMix, targetOther, 11.5, dt);
        poetryAlpha = stepSmooth(poetryAlpha, targetPoetry, 10.0, dt);
        if (chatMix !== pc || otherMix !== po) presentDirty = true;
        if (poetryAlpha !== pp) { sceneDirty = true; presentDirty = true; }
      }
      const transActive = Math.abs(chatMix - targetChat) > 0.002 || Math.abs(otherMix - targetOther) > 0.002 || Math.abs(poetryAlpha - targetPoetry) > 0.002;
      const useInt = Boolean(livePrefs.interactive && !livePrefs.reducedMotion);
      let livePtr = false;
      let ptrSettled = true;
      if (useInt) {
        if (!curLayout.isResizing) {
          livePtr = now - ptr.last < POINTER_LIVE_MS;
          act += ((livePtr ? 1 : 0) - act) * (1 - Math.exp(-(livePtr ? 6.5 : 4.2) * dt));
          if (!livePtr && act < 0.004) act = 0;
          const pAlpha = 1 - Math.exp(-7.5 * dt);
          ptr.x += (ptr.tx - ptr.x) * pAlpha;
          ptr.y += (ptr.ty - ptr.y) * pAlpha;
          ptrSettled = Math.abs(ptr.tx - ptr.x) < 0.0015 && Math.abs(ptr.ty - ptr.y) < 0.0015;
          if (ptrSettled) { ptr.x = ptr.tx; ptr.y = ptr.ty; }
        }
      } else {
        act = 0; ptr.x = ptr.tx = 0.5; ptr.y = ptr.ty = 0.5;
      }
      const ptrActive = !curLayout.isResizing && useInt && (livePtr || act > 0 || !ptrSettled);
      const powerState = getPowerSaverState();
      const isDyn = Boolean(livePrefs.dynamic && !livePrefs.reducedMotion && powerState !== 'battery-low');
      const wantSceneTick = isDyn && !STATIC_IDLE && !curLayout.isResizing;
      const budget = (transActive || ptrActive) ? activeMs() : idleMs(mode);
      const mustDraw = curLayout.isResizing
        ? (!shown || presentDirty || needsCanvasResize || !sceneReady)
        : (!shown || sceneDirty || blurDirty || presentDirty || needsCanvasResize || ((wantSceneTick || ptrActive) && now - lastDraw >= budget - 2));
      let pending = false;
      try {
        if (mustDraw) {
          const drawStart = clock();
          lastDraw = now;
          pending = !mainDraw(now, !curLayout.isResizing && (sceneDirty || ptrActive || wantSceneTick));
          const drawCost = clock() - drawStart;
          if (isAdaptivePowerOn() && drawCost > 48) {
            slowFrameStreak++;
            if (slowFrameStreak >= 8) {
              fpsThrottleUntil = Date.now() + 30000;
              slowFrameStreak = 0;
            }
          } else if (drawCost <= 32) {
            slowFrameStreak = 0;
          }
        }
      } catch (e) {
        glFailed = true;
        lastError = e && e.message ? String(e.message) : String(e);
        teardown();
        return;
      }
      if (pending) { schedule(); return; }
      if (dialogPaused) { running = false; return; }
      if (curLayout.isResizing) {
        if (transActive || presentDirty || needsCanvasResize) schedule();
        else running = false;
        return;
      }
      if (transActive || ptrActive || sceneDirty || blurDirty || presentDirty) {
        if (transActive) schedule();
        else scheduleIdle(Math.max(12, activeMs() - 12));
        return;
      }
      if (!wantSceneTick) { running = false; return; }
      scheduleIdle(idleMs(mode));
    }

    function scheduleIdle(ms) {
      if (!running || rafId || idleTimerId || !win || typeof win.setTimeout !== 'function') return;
      idleTimerId = win.setTimeout(function () {
        idleTimerId = 0;
        if (!running || !mounted || !gl || (doc && doc.hidden) || dialogPaused) return;
        schedule();
      }, ms);
    }

    function schedule() {
      if (!running || rafId || !win || typeof win.requestAnimationFrame !== 'function') return;
      if (idleTimerId && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(idleTimerId); } catch (e) {}
        idleTimerId = 0;
      }
      let ran = false;
      let returned = false;
      const id = win.requestAnimationFrame(function (ts) {
        if (!returned) { ran = true; return; }
        mainFrame(ts);
      });
      returned = true;
      if (!ran) rafId = id;
    }

    function startLoop() {
      if (!gl) return;
      running = true;
      lastTick = 0;
      if (!t0) t0 = clock();
      schedule();
    }

    function stopLoop() {
      running = false;
      lastTick = 0;
      if (idleTimerId && win && typeof win.clearTimeout === 'function') { try { win.clearTimeout(idleTimerId); } catch (e) {} }
      idleTimerId = 0;
      if (rafId && win && typeof win.cancelAnimationFrame === 'function') { try { win.cancelAnimationFrame(rafId); } catch (e) {} }
      rafId = 0;
    }

    function onContextLost(e) {
      try { if (e && typeof e.preventDefault === 'function') e.preventDefault(); } catch (err) {}
      lostAt = Date.now();
      teardown();
      clearLostRetryTimer();
      if (mounted && win && typeof win.setTimeout === 'function') {
        lostRetryTimer = win.setTimeout(function () {
          lostRetryTimer = 0;
          if (mounted) requestSync();
        }, LOST_RETRY_MS + 50);
      }
    }

    function loseContext(g) {
      try {
        const ext = g.getExtension('WEBGL_lose_context');
        if (ext) ext.loseContext();
      } catch (e) {}
    }

    function teardown() {
      clearResizeSettleTimer();
      clearWorkerReadyTimer();
      stopLoop();
      isResizing = false;
      lastLayoutSig = '';
      workerSeq++;
      workerModeSeq++;
      workerModePending = false;
      workerPendingMode = '';
      workerPendingQuality = '';
      setStageReady(false);
      if (gl) {
        if (typeof spec.release === 'function') { try { spec.release(gl); } catch (e) {} }
        freeTextures();
        freeBakeCache();
        freeStaticFbo();
        freeSceneFbo();
        freeBlurFbos();
        for (const m in programs) { deleteEntry(programs[m]); delete programs[m]; }
        for (const m in staticPrograms) { deleteEntry(staticPrograms[m]); delete staticPrograms[m]; }
        if (blurProgram) { deleteEntry(blurProgram); blurProgram = null; }
        if (presentProgram) { deleteEntry(presentProgram); presentProgram = null; }
        if (livePackHolder.entry) { deleteEntry(livePackHolder.entry); livePackHolder.entry = null; }
        try { if (vbo) gl.deleteBuffer(vbo); } catch (e) {}
        try { if (vao) gl.deleteVertexArray(vao); } catch (e) {}
        loseContext(gl);
      }
      if (canvas) {
        if (typeof canvas.removeEventListener === 'function') {
          try { canvas.removeEventListener('webglcontextlost', onContextLost, false); } catch (e) {}
        }
        if (canvas.parentNode) {
          try { canvas.parentNode.removeChild(canvas); } catch (e) {}
        }
      }
      if (worker) disposeWorkerInstance(worker, workerUrl, workerReady);
      canvas = null;
      gl = null;
      worker = null;
      workerUrl = '';
      workerInitPosted = false;
      workerReady = false;
      workerPaused = false;
      vao = null;
      vbo = null;
      host = null;
      built = null;
      staticFloatOk = false;
      needsBuild = false;
      needsStaticBake = false;
      needsCanvasResize = false;
      needsSceneResize = true;
      shown = false;
      cw = 0;
      ch = 0;
    }

    function show(targetHost, nextLayout, immediatePrefs) {
      if (glFailed) return;
      if (lostAt) {
        if (Date.now() - lostAt < LOST_RETRY_MS) return;
        lostAt = 0;
        clearLostRetryTimer();
      }
      const wantWorker = canUseWorker(mode);
      if ((worker && !wantWorker) || (gl && wantWorker)) {
        teardown();
      }

      let freshlyAttached = false;
      if (!canvas || canvas.parentNode !== targetHost) {
        teardown();
        if (isSashDragging) {
          isResizing = true;
        } else if (nextLayout.isResizing) {
          nextLayout = Object.assign({}, nextLayout, { isResizing: false });
        }
        if (wantWorker && startWorkerCanvas(targetHost, nextLayout)) {
          lastLayoutSig = layoutSignature(nextLayout);
          return;
        }
        canvas = doc.createElement('canvas');
        canvas.setAttribute('data-ag-scene-bg', '1');
        canvas.setAttribute('data-ag-theme-node', spec.id);
        canvas.setAttribute('aria-hidden', 'true');
        canvas.id = 'ag-' + spec.id + '-live-bg';
        canvas.style.opacity = '0';
        canvas.style.transition = 'opacity 420ms ease';
        if (!initGl()) {
          glFailed = true;
          lastError = 'webgl2-unavailable';
          canvas = null;
          return;
        }
        if (typeof canvas.addEventListener === 'function') canvas.addEventListener('webglcontextlost', onContextLost, false);
        try {
          targetHost.appendChild(canvas);
        } catch (e) {
          teardown();
          return;
        }
        host = targetHost;
        shown = false;
        freshlyAttached = true;
        needsBuild = true;
        needsCanvasResize = true;
        needsSceneResize = true;
        viewInitialized = false;
      }

      const prevLayout = curLayout;
      curLayout = nextLayout;
      cw = nextLayout.cw;
      ch = nextLayout.ch;
      dpr = nextLayout.dpr;
      const sig = layoutSignature(nextLayout);
      const layoutChanged = sig !== lastLayoutSig || freshlyAttached;
      lastLayoutSig = sig;
      livePrefs = readBackdropPrefs(mode);

      if (worker) {
        if (!workerInitPosted) return;
        const modeOrQualityChanged = Boolean(built && (built.mode !== mode || built.quality !== sceneQualityKey));
        let cancelledPendingMode = false;
        if (modeOrQualityChanged) {
          if (!workerModePending || workerPendingMode !== mode || workerPendingQuality !== sceneQualityKey) {
            sendWorkerMode(mode, nextLayout);
          }
        } else {
          if (workerModePending) {
            workerModeSeq++;
            workerModePending = false;
            workerPendingMode = '';
            workerPendingQuality = '';
            cancelledPendingMode = true;
          }
          if (layoutChanged || cancelledPendingMode) {
            try { worker.postMessage({ type: 'layout', layout: nextLayout }); } catch (e) {}
          }
          if (immediatePrefs || cancelledPendingMode) {
            try { worker.postMessage({ type: 'prefs', prefs: livePrefs }); } catch (e) {}
          }
        }
        if (doc && doc.hidden) {
          postWorkerPause();
        } else if (workerModePending) {
          // Wait for async mode texture transfer.
        } else if (dialogPaused && shown) {
          postWorkerPause();
        } else if (immediatePrefs || cancelledPendingMode || !shown) {
          postWorkerResume(true, !shown);
        } else if (workerPaused) {
          postWorkerResume(false, false);
        }
        return;
      }

      // Main-thread fallback path
      if (!built || built.mode !== mode || built.quality !== sceneQualityKey) {
        needsBuild = true;
        shown = false;
      }
      if (nextLayout.cw !== prevLayout.cw || nextLayout.ch !== prevLayout.ch) needsCanvasResize = true;
      if (!nextLayout.isResizing) {
        const want = computeMainSceneDims();
        if (!sceneReady || want.w !== sceneW || want.h !== sceneH) {
          needsSceneResize = true;
          sceneDirty = true;
        }
      }
      if (immediatePrefs) {
        sceneDirty = true;
        blurDirty = true;
      }
      presentDirty = true;
      if (doc && doc.hidden) { stopLoop(); return; }
      if (dialogPaused && shown) { stopLoop(); return; }
      if (!running || immediatePrefs || layoutChanged || !shown) startLoop();
    }

    function observeTarget(next, cur, assign) {
      if (!resizeObserver) return;
      if (next && next !== cur) {
        try {
          if (cur) resizeObserver.unobserve(cur);
          resizeObserver.observe(next);
          assign(next);
        } catch (e) {}
      } else if (!next && cur) {
        try { resizeObserver.unobserve(cur); } catch (e) {}
        assign(null);
      }
    }

    function requestSync() {
      if (!mounted || syncRafId !== null) return;
      if (win && typeof win.requestAnimationFrame === 'function') {
        let ran = false;
        let returned = false;
        const id = win.requestAnimationFrame(function () {
          if (!returned) { ran = true; return; }
          syncRafId = null;
          sync(false);
        });
        returned = true;
        if (ran) sync(false);
        else syncRafId = id;
      } else {
        sync(false);
      }
    }

    function sync(forcePrefs) {
      if (syncRafId !== null && win && typeof win.cancelAnimationFrame === 'function') {
        try { win.cancelAnimationFrame(syncRafId); } catch (e) {}
        syncRafId = null;
      }
      if (!mounted) return;
      const nextResKey = readSceneResolution();
      const nextQualityKey = readSceneQuality();
      const prefsChanged = Boolean(forcePrefs) || nextResKey !== sceneResKey || nextQualityKey !== sceneQualityKey;
      if (nextResKey !== sceneResKey || nextQualityKey !== sceneQualityKey) {
        sceneResKey = nextResKey;
        sceneQualityKey = nextQualityKey;
        sceneQualityProfile = SCENE_QUALITY_PROFILES[sceneQualityKey];
        sceneQualityLevel = sceneQualityProfile.level;
        syncKitQuality();
      }
      const useFastSashPath = Boolean(
        isSashDragging &&
        !prefsChanged &&
        lastInfoSnap &&
        lastInfoSnap.liveHost &&
        lastInfoSnap.liveHost.isConnected !== false &&
        (!lastInfoSnap.main || lastInfoSnap.main.isConnected !== false)
      );
      let info = null;
      if (useFastSashPath) {
        info = lastInfoSnap;
        if (info.side && info.side.isConnected === false) {
          info.side = query('[data-side-panel-body]') || null;
        }
      } else {
        const prevView = lastInfoSnap ? lastInfoSnap.view : '';
        info = readInfo();
        lastInfoSnap = info;
        dialogPaused = Boolean(info.dialog);
        observeTarget(info.liveHost, observedHost, function (v) { observedHost = v; });
        observeTarget(info.main !== info.liveHost ? info.main : null, observedMain, function (v) { observedMain = v; });
        observeTarget(info.side, observedSide, function (v) { observedSide = v; });
        const holeLeaves = info.holeLeaves || [];
        observeTarget(holeLeaves[0] || null, observedHole0, function (v) { observedHole0 = v; });
        observeTarget(holeLeaves[1] || null, observedHole1, function (v) { observedHole1 = v; });

        if (rootEl) {
          if (info.hole) {
            if (attr(rootEl, 'data-ag-has-hole') !== 'true') rootEl.setAttribute('data-ag-has-hole', 'true');
          } else if (attr(rootEl, 'data-ag-has-hole') !== null) {
            rootEl.removeAttribute('data-ag-has-hole');
          }
          if (!info.plugin && attr(rootEl, 'data-ag-view') !== info.view) {
            try { rootEl.setAttribute('data-ag-view', info.view); } catch (e) {}
          }
        }
        if (typeof spec.onSync === 'function') {
          try { spec.onSync(info, api); } catch (e) {}
        }
        if (info.plugin) {
          watchHiddenAnchors(null);
          clearSettleTimer();
        } else if (info.home) {
          watchHiddenAnchors(null);
          if (prevView && prevView !== 'home') clearSettleTimer();
        } else {
          const hiddenAnchors = findAnyHomeAnchors();
          if (hiddenAnchors.length > 0) {
            const changed = watchHiddenAnchors(hiddenAnchors);
            scheduleSettleRecheck(changed);
          } else {
            watchHiddenAnchors(null);
          }
        }
      }

      // Persistent canvas: NEVER blocked by !info.home or browser-hole panes!
      // Visible browser-hole leaves are punched cleanly to alpha=0 in PRESENT_FS while keeping the canvas alive.
      const blocked = info.plugin || !info.liveHost;
      if (blocked) {
        lastBlockReason = info.plugin ? 'plugin' : 'no-host';
        teardown();
        return;
      }

      // Detect active window or split-pane dimension changes -> freeze Stage 1 & Stage 2 for 0.15ms Stage 3 reprojection!
      const rawW = Math.round((win && win.innerWidth) || 0);
      const rawH = Math.round((win && win.innerHeight) || 0);
      const winChanged = lastWinW > 0 && lastWinH > 0 && (rawW !== lastWinW || rawH !== lastWinH);
      lastWinW = rawW;
      lastWinH = rawH;

      const nextLayout = measureLayout(info, isResizing || isSashDragging || winChanged);
      const paneGeomSig =
        Math.round(nextLayout.mainRect[0]) + ',' + Math.round(nextLayout.mainRect[2]) + '|' +
        Math.round(nextLayout.sideRect[0]) + ',' + Math.round(nextLayout.sideRect[2]);
      const paneChanged = Boolean(lastPaneGeomSig && paneGeomSig !== lastPaneGeomSig);
      lastPaneGeomSig = paneGeomSig;

      if (isSashDragging || winChanged || paneChanged) {
        if (isSashDragging || (win && typeof win.setTimeout === 'function')) {
          isResizing = true;
          nextLayout.isResizing = true;
        }
        clearResizeSettleTimer();
        if (!isSashDragging && win && typeof win.setTimeout === 'function') {
          resizeSettleTimer = win.setTimeout(function () {
            resizeSettleTimer = 0;
            if (!mounted || isSashDragging) return;
            isResizing = false;
            sync(false);
          }, RESIZE_SETTLE_MS);
        }
      }
      if (nextLayout.winW < MIN_W || nextLayout.winH < MIN_H) {
        lastBlockReason = 'too-small';
        curLayout.isResizing = false;
        if (worker && workerInitPosted) {
          try { worker.postMessage({ type: 'layout', layout: Object.assign({}, curLayout, { isResizing: false }) }); } catch (e) {}
          postWorkerPause();
        }
        stopLoop();
        return;
      }
      lastBlockReason = '';
      show(info.liveHost, nextLayout, prefsChanged);
    }

    function isSceneNode(n) {
      return Boolean(
        n && n.nodeType === 1 && typeof n.getAttribute === 'function' &&
        (n.getAttribute('data-ag-scene-bg') || n.getAttribute('data-ag-probe'))
      );
    }

    function isOnlySceneMutation(rec) {
      if (!rec || rec.type !== 'childList') return false;
      const added = rec.addedNodes || [];
      const removed = rec.removedNodes || [];
      if (!added.length && !removed.length) return false;
      for (let i = 0; i < added.length; i++) if (!isSceneNode(added[i])) return false;
      for (let i = 0; i < removed.length; i++) if (!isSceneNode(removed[i])) return false;
      return true;
    }

    let quietCache = typeof WeakMap === 'function' ? new WeakMap() : null;
    const QUIET_SELECTOR =
      '.bg-sidebar, aside, [data-testid="sidebar"], [data-testid="conversation-row-sidebar"], ' +
      '[role="dialog"], [role="alertdialog"], [data-base-ui-portal], [data-radix-popper-content-wrapper], ' +
      '[data-markdown-root], .prose, .markdown, .monaco-editor, .monaco-diff-editor, .xterm, ' +
      '[data-testid="user-message-content"], [data-lexical-editor="true"], [role="listbox"], [role="menu"], ' +
      '#ag-live-metrics-pill, .ag-live-metrics-pill, #ag-live-metrics-tooltip, [data-ag-probe="1"]';

    function isQuietTarget(node) {
      if (!node || node.nodeType !== 1 || !node.closest) return false;
      if (quietCache) {
        const hit = quietCache.get(node);
        if (hit !== undefined) return hit;
      }
      const res = Boolean(node.closest(QUIET_SELECTOR));
      if (quietCache && node.isConnected !== false) quietCache.set(node, res);
      return res;
    }

    function touchesDialogNode(list) {
      if (!list || !list.length) return false;
      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        if (!n || n.nodeType !== 1) continue;
        const r = attr(n, 'role');
        if (r === 'dialog' || r === 'alertdialog') return true;
        if (typeof n.querySelector === 'function' && n.querySelector('[role="dialog"], [role="alertdialog"]')) return true;
      }
      return false;
    }

    function onPointer(e) {
      if ((!gl && !worker) || !shown || dialogPaused || isResizing || isSashDragging || (doc && doc.hidden)) return;
      if (e && e.buttons) return;
      if (!livePrefs.interactive || livePrefs.reducedMotion) return;
      const now = clock();
      if (now - lastPointerPost < 14) return;
      lastPointerPost = now;
      const tx = clampNum(e.clientX / Math.max(1, curLayout.winW), 0, 1);
      const ty = clampNum(1 - e.clientY / Math.max(1, curLayout.winH), 0, 1);
      ptr.tx = tx;
      ptr.ty = ty;
      ptr.last = now;
      if (worker) {
        if (!workerPaused && workerInitPosted) {
          try { worker.postMessage({ type: 'pointer', tx: tx, ty: ty }); } catch (err) {}
        }
        return;
      }
      if (!running) startLoop();
      else if (idleTimerId) schedule();
    }

    function onBackdropPrefsEvent() {
      if (!mounted) return;
      paletteRgbCacheKey = '';
      livePrefs = readBackdropPrefs(mode);
      if (worker) {
        if (!workerInitPosted || workerModePending) return;
        try { worker.postMessage({ type: 'prefs', prefs: livePrefs }); } catch (e) {}
        if (!(doc && doc.hidden) && !dialogPaused) postWorkerResume(true, false);
        return;
      }
      if (gl) {
        sceneDirty = true;
        blurDirty = true;
        presentDirty = true;
        if (!(doc && doc.hidden) && !dialogPaused) startLoop();
      }
    }

    const NAV_CLICK_SELECTOR =
      '[data-testid="new-conversation-button"], [data-testid="sidebar-navigation-items"], ' +
      '[data-testid="conversation-row-sidebar"], .agy-sidebar-row, .agy-aux-tab, [role="tab"]';

    function attach() {
      const bodyEl = getBody();
      if (!bodyEl) return;
      if (typeof MutationObserver !== 'undefined') {
        domObserver = new MutationObserver(function (records) {
          for (let i = 0; i < records.length; i++) {
            const rec = records[i];
            if (isOnlySceneMutation(rec)) continue;
            const target = rec.target;
            if (isQuietTarget(target)) {
              if (
                target && target.nodeType === 1 &&
                (!target.closest || !target.closest('[role="dialog"], [role="alertdialog"]')) &&
                (touchesDialogNode(rec.addedNodes) || touchesDialogNode(rec.removedNodes))
              ) {
                requestSync();
                return;
              }
              continue;
            }
            requestSync();
            return;
          }
        });
        try { domObserver.observe(bodyEl, { childList: true, subtree: true }); } catch (e) {}
        bodyAttrObserver = new MutationObserver(function (records) {
          for (let i = 0; i < records.length; i++) {
            const rec = records[i];
            if (!rec) continue;
            const name = rec.attributeName;
            if (name === 'data-has-browser-hole' || name === 'data-browser-hole' || name === 'data-cascade-id') {
              requestSync();
              return;
            }
            if (!isQuietTarget(rec.target) || dialogPaused) {
              requestSync();
              return;
            }
          }
        });
        try {
          bodyAttrObserver.observe(bodyEl, {
            attributes: true,
            subtree: true,
            attributeFilter: ['data-has-browser-hole', 'data-browser-hole', 'data-cascade-id', 'hidden', 'aria-hidden']
          });
        } catch (e) {}
        if (rootEl) {
          rootAttrObserver = new MutationObserver(requestSync);
          try {
            rootAttrObserver.observe(rootEl, {
              attributes: true,
              attributeFilter: ['data-has-browser-hole', 'data-ag-scene-res', 'data-ag-scene-quality']
            });
          } catch (e) {}
        }
      }
      if (typeof ResizeObserver !== 'undefined') {
        try {
          resizeObserver = new ResizeObserver(requestSync);
          resizeObserver.observe(bodyEl);
        } catch (e) {}
      }
      if (win && typeof win.addEventListener === 'function') {
        resizeHandler = requestSync;
        routeHandler = function () {
          scheduleSettleRecheck(true);
          requestSync();
        };
        backdropPrefsHandler = onBackdropPrefsEvent;
        pointerHandler = onPointer;
        pointerDownHandler = function (e) {
          const tgt = e && e.target;
          if (!tgt || typeof tgt.closest !== 'function') return;
          if (!tgt.closest('[data-split-sash]')) return;
          isSashDragging = true;
          isResizing = true;
          clearResizeSettleTimer();
          curLayout = Object.assign({}, curLayout, { isResizing: true });
          lastLayoutSig = layoutSignature(curLayout);
          if (worker && workerInitPosted) {
            try { worker.postMessage({ type: 'layout', layout: curLayout }); } catch (err) {}
          }
        };
        pointerUpHandler = function () {
          if (!isSashDragging) return;
          isSashDragging = false;
          clearResizeSettleTimer();
          if (win && typeof win.setTimeout === 'function') {
            resizeSettleTimer = win.setTimeout(function () {
              resizeSettleTimer = 0;
              if (!mounted || isSashDragging) return;
              isResizing = false;
              sync(false);
            }, RESIZE_SETTLE_MS);
          } else {
            isResizing = false;
            sync(false);
          }
        };
        navClickHandler = function (e) {
          const raw = e && e.target;
          const tgt = raw && raw.nodeType === 3 ? raw.parentElement : raw;
          if (!tgt || typeof tgt.closest !== 'function') return;
          if (!tgt.closest(NAV_CLICK_SELECTOR)) return;
          scheduleSettleRecheck(true);
          requestSync();
        };
        focusHandler = function () {
          if (!(doc && doc.hidden)) {
            if (!dialogPaused) {
              if (worker) postWorkerResume(false, false);
              else if (gl && !running) startLoop();
            }
            requestSync();
          }
        };
        win.addEventListener('resize', resizeHandler, { passive: true });
        win.addEventListener('popstate', routeHandler, { passive: true });
        win.addEventListener('agyprism:route-change', routeHandler, { passive: true });
        win.addEventListener('agyprism:backdrop-prefs', backdropPrefsHandler, { passive: true });
        win.addEventListener('pointermove', pointerHandler, { passive: true });
        win.addEventListener('pointerdown', pointerDownHandler, { capture: true, passive: true });
        win.addEventListener('pointerup', pointerUpHandler, { capture: true, passive: true });
        win.addEventListener('pointercancel', pointerUpHandler, { capture: true, passive: true });
        win.addEventListener('click', navClickHandler, { capture: true, passive: true });
        win.addEventListener('blur', pointerUpHandler, { passive: true });
        win.addEventListener('focus', focusHandler, { passive: true });
        if (typeof win.matchMedia === 'function') {
          try {
            motionMql = win.matchMedia('(prefers-reduced-motion: reduce)');
            motionHandler = onBackdropPrefsEvent;
            if (motionMql && typeof motionMql.addEventListener === 'function') motionMql.addEventListener('change', motionHandler);
          } catch (e) {}
        }
        // 按需监听电池状态（不支持的环境静默跳过），离电低电量自动定格零 GPU 占用
        if (win.navigator && typeof win.navigator.getBattery === 'function') {
          try {
            win.navigator.getBattery().then(function (bat) {
              if (!mounted || !bat) return;
              batteryObj = bat;
              const syncBattery = function () {
                batteryCharging = bat.charging !== false;
                batteryLevel = typeof bat.level === 'number' && isFinite(bat.level) ? bat.level : 1;
                if (mounted) requestSync();
              };
              batteryHandler = syncBattery;
              syncBattery();
              if (typeof bat.addEventListener === 'function') {
                bat.addEventListener('chargingchange', syncBattery);
                bat.addEventListener('levelchange', syncBattery);
              }
            }).catch(function () {});
          } catch (e) {}
        }
      }
      if (doc && typeof doc.addEventListener === 'function') {
        visibilityHandler = function () {
          if (doc.hidden) {
            stopLoop();
            postWorkerPause();
          } else {
            requestSync();
          }
        };
        doc.addEventListener('visibilitychange', visibilityHandler, { passive: true });
      }
      sync(true);
    }

    function detach() {
      clearResizeSettleTimer();
      clearSettleTimer();
      watchHiddenAnchors(null);
      if (syncRafId !== null && win && typeof win.cancelAnimationFrame === 'function') {
        try { win.cancelAnimationFrame(syncRafId); } catch (e) {}
      }
      syncRafId = null;
      for (const o of [domObserver, bodyAttrObserver, rootAttrObserver, resizeObserver]) {
        if (o) { try { o.disconnect(); } catch (e) {} }
      }
      domObserver = bodyAttrObserver = rootAttrObserver = resizeObserver = null;
      observedHost = observedMain = observedSide = observedHole0 = observedHole1 = null;
      cachedMainEl = cachedSideEl = null;
      lastInfoSnap = null;
      lastPaneGeomSig = '';
      isSashDragging = false;
      isResizing = false;
      if (quietCache) quietCache = new WeakMap();
      if (win && typeof win.removeEventListener === 'function') {
        try {
          if (resizeHandler) win.removeEventListener('resize', resizeHandler);
          if (routeHandler) {
            win.removeEventListener('popstate', routeHandler);
            win.removeEventListener('agyprism:route-change', routeHandler);
          }
          if (backdropPrefsHandler) win.removeEventListener('agyprism:backdrop-prefs', backdropPrefsHandler);
          if (pointerHandler) win.removeEventListener('pointermove', pointerHandler);
          if (pointerDownHandler) win.removeEventListener('pointerdown', pointerDownHandler, { capture: true });
          if (pointerUpHandler) {
            win.removeEventListener('pointerup', pointerUpHandler, { capture: true });
            win.removeEventListener('pointercancel', pointerUpHandler, { capture: true });
            win.removeEventListener('blur', pointerUpHandler);
          }
          if (navClickHandler) win.removeEventListener('click', navClickHandler, { capture: true });
          if (focusHandler) win.removeEventListener('focus', focusHandler);
          if (dclHandler) win.removeEventListener('DOMContentLoaded', dclHandler);
        } catch (e) {}
      }
      resizeHandler = routeHandler = backdropPrefsHandler = pointerHandler = pointerDownHandler = pointerUpHandler = navClickHandler = focusHandler = dclHandler = null;
      if (motionMql && motionHandler && typeof motionMql.removeEventListener === 'function') {
        try { motionMql.removeEventListener('change', motionHandler); } catch (e) {}
      }
      motionMql = motionHandler = null;
      if (batteryObj && batteryHandler && typeof batteryObj.removeEventListener === 'function') {
        try {
          batteryObj.removeEventListener('chargingchange', batteryHandler);
          batteryObj.removeEventListener('levelchange', batteryHandler);
        } catch (e) {}
      }
      batteryObj = batteryHandler = null;
      slowFrameStreak = 0;
      fpsThrottleUntil = 0;
      if (visibilityHandler && doc && typeof doc.removeEventListener === 'function') {
        try { doc.removeEventListener('visibilitychange', visibilityHandler); } catch (e) {}
      }
      visibilityHandler = null;
    }

    function mount() {
      if (mounted) unmount();
      mounted = true;
      glFailed = false;
      lastBlockReason = '';
      lastError = '';
      drawCount = 0;
      lostAt = 0;
      isResizing = false;
      isSashDragging = false;
      lastWinW = 0;
      lastWinH = 0;
      lastPaneGeomSig = '';
      lastInfoSnap = null;
      lastLayoutSig = '';
      paletteRgbCacheKey = '';
      clearLostRetryTimer();
      if (!doc || isPluginContext()) return;
      cleanupLegacyStageDom();
      if (getBody()) {
        attach();
      } else if (win && typeof win.addEventListener === 'function') {
        dclHandler = function () {
          dclHandler = null;
          if (mounted) attach();
        };
        win.addEventListener('DOMContentLoaded', dclHandler, { once: true });
      }
    }

    function update(next, nextVariant) {
      const prevMode = mode;
      if (next === 'dark' || next === 'light') hostDark = next === 'dark';
      if (typeof nextVariant === 'string' && nextVariant.trim()) {
        mode = nextVariant.trim();
      } else if (next === 'dark' || next === 'light') {
        mode = next;
      }
      if (mode !== prevMode) paletteRgbCacheKey = '';
      if (typeof spec.onMode === 'function') {
        try { spec.onMode(mode, api); } catch (e) {}
      }
      if (mounted && !isPluginContext()) sync(true);
    }

    function unmount() {
      mounted = false;
      lastBlockReason = '';
      dialogPaused = false;
      clearLostRetryTimer();
      detach();
      teardown();
      if (rootEl) {
        try {
          if (attr(rootEl, 'data-ag-has-hole') !== null) rootEl.removeAttribute('data-ag-has-hole');
          rootEl.removeAttribute('data-ag-view');
        } catch (e) {}
      }
      t0 = 0;
      act = 0;
      if (typeof spec.onUnmount === 'function') {
        try { spec.onUnmount(api); } catch (e) {}
      }
    }

    function getStatus() {
      let state = 'idle';
      const hasBackend = Boolean(gl || (worker && workerReady));
      if (!mounted) state = 'unmounted';
      else if (glFailed) state = 'error';
      else if (lastBlockReason) state = 'blocked:' + lastBlockReason;
      else if (shown && canvas && hasBackend) state = livePrefs.dynamic ? 'active' : 'static';
      else if (canvas && (gl || worker)) state = 'compiling';
      return {
        id: spec.id || '',
        mode,
        view: curLayout.view,
        home: curLayout.view === 'home',
        hole: Boolean(lastInfoSnap && lastInfoSnap.hole),
        dialogPaused,
        resolution: sceneResKey,
        quality: sceneQualityKey,
        dpr,
        fullW: cw,
        fullH: ch,
        state,
        mounted,
        shown,
        worker: Boolean(worker && workerReady),
        hasCanvas: Boolean(canvas && canvas.parentNode),
        hasGl: hasBackend,
        hasArt: Boolean(shown && hasBackend),
        dynamic: Boolean(livePrefs.dynamic),
        interactive: Boolean(livePrefs.interactive),
        powerSaver: getPowerSaverState(),
        draws: drawCount,
        blockReason: lastBlockReason || null,
        error: lastError || null
      };
    }

    const api = {
      kit,
      requestSync,
      postAux,
      getMode: function () { return mode; },
      isMounted: function () { return mounted; },
      getStatus,
      doc,
      win,
      root: rootEl,
      body: getBody
    };

    return { mount, update, unmount, getStatus };
  }

  // Unified static wallpaper adapter: routes palette.json art.wallpaper (image URL or CSS gradient)
  // straight into the exact same 3-stage GPU compositor canvas so static themes inherit Plan B dual-depth blur,
  // adaptive reading sanctuary, rounded SDF panes, and zero-lag resize automatically.
  function agStaticBackdrop(ctx) {
    const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
    const id = safeCtx.id || 'static';
    const doc = (safeCtx.root && safeCtx.root.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    const rootEl = safeCtx.root || (doc ? doc.documentElement : null);
    const win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);

    let mounted = false;
    let mode = safeCtx.mode === 'dark' ? 'dark' : 'light';
    let innerScene = null;
    let loadGen = 0;
    let currentRaw = '';
    let wallpaperCanvas = null;
    let wallpaperAsp = 16 / 9;

    function mountInner(cv, asp) {
      if (innerScene) {
        try { innerScene.unmount(); } catch (e) {}
        innerScene = null;
      }
      if (wallpaperCanvas && wallpaperCanvas !== cv) {
        try { wallpaperCanvas.width = 0; wallpaperCanvas.height = 0; } catch (e) {}
      }
      wallpaperCanvas = cv;
      wallpaperAsp = asp > 0.2 ? asp : 16 / 9;
      innerScene = agLiveScene(Object.assign({}, safeCtx, { mode: mode }), {
        id: id,
        staticIdle: true,
        skipBuildCache: true,
        framing: { minAspect: wallpaperAsp, maxAspect: wallpaperAsp, focalX: 0.5, focalY: 0.5 },
        fragment: function () { return AG_SCENE_GL.STATIC_IMAGE_FS; },
        build: function () { return { tex: { uWallpaper: wallpaperCanvas }, uni: {} }; }
      });
      innerScene.mount();
    }

    function rasterizeGradientToCanvas(cssGrad) {
      if (!doc || typeof doc.createElement !== 'function') return null;
      // Render CSS gradient via SVG foreignObject / fallback solid canvas for WebGL2 texture upload.
      const cv = doc.createElement('canvas');
      cv.width = 1280;
      cv.height = 720;
      const g = cv.getContext('2d', { willReadFrequently: true });
      if (!g) return null;
      const stops = cssGrad.match(/#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)/g) || ['#20242c', '#12151a'];
      const grad = g.createLinearGradient(0, 0, cv.width, cv.height);
      for (let i = 0; i < stops.length; i++) {
        grad.addColorStop(stops.length > 1 ? i / (stops.length - 1) : 0, stops[i]);
      }
      g.fillStyle = grad;
      g.fillRect(0, 0, cv.width, cv.height);
      return cv;
    }

    function loadForCurrentMode() {
      if (!mounted || !rootEl || !win || typeof win.getComputedStyle !== 'function') return;
      const raw = (win.getComputedStyle(rootEl).getPropertyValue('--ag-static-wallpaper') || '').trim();
      if (!raw) {
        currentRaw = '';
        if (innerScene) { try { innerScene.unmount(); } catch (e) {} innerScene = null; }
        return;
      }
      if (raw === currentRaw && innerScene) {
        innerScene.update(mode);
        return;
      }
      currentRaw = raw;
      const gen = ++loadGen;
      const m = raw.match(/^url\(\s*['"]?([^'")]+)['"]?\s*\)$/i);
      if (m && m[1]) {
        const ImgCtor = win.Image || (typeof Image === 'function' ? Image : null);
        if (!ImgCtor) return;
        const img = new ImgCtor();
        img.crossOrigin = 'anonymous';
        img.onload = function () {
          if (!mounted || gen !== loadGen) return;
          const nw = Math.max(1, img.naturalWidth || img.width || 1280);
          const nh = Math.max(1, img.naturalHeight || img.height || 720);
          const maxEdge = 2560;
          const sc = Math.min(1, maxEdge / Math.max(nw, nh));
          const cv = doc.createElement('canvas');
          cv.width = Math.max(64, Math.round(nw * sc));
          cv.height = Math.max(64, Math.round(nh * sc));
          const g = cv.getContext('2d', { willReadFrequently: true });
          if (!g) return;
          g.drawImage(img, 0, 0, cv.width, cv.height);
          mountInner(cv, nw / nh);
        };
        img.onerror = function () {
          if (gen === loadGen) currentRaw = '';
        };
        img.src = agBlobUrl(m[1], win);
        return;
      }
      const cv = rasterizeGradientToCanvas(raw);
      if (cv) mountInner(cv, 16 / 9);
    }

    return {
      mount: function () {
        if (mounted || safeCtx.isPluginFrame || !doc) return;
        mounted = true;
        loadForCurrentMode();
      },
      update: function (nextMode) {
        if (nextMode === 'dark' || nextMode === 'light') mode = nextMode;
        if (mounted) loadForCurrentMode();
      },
      unmount: function () {
        mounted = false;
        loadGen++;
        currentRaw = '';
        if (innerScene) {
          try { innerScene.unmount(); } catch (e) {}
          innerScene = null;
        }
        if (wallpaperCanvas) {
          try { wallpaperCanvas.width = 0; wallpaperCanvas.height = 0; } catch (e) {}
          wallpaperCanvas = null;
        }
      },
      getStatus: function () {
        return innerScene ? innerScene.getStatus() : { id, mode, state: mounted ? 'static' : 'unmounted', mounted, hasArt: false };
      }
    };
  }

  if (typeof AG_THEME_SDK === 'object' && AG_THEME_SDK) {
    AG_THEME_SDK.createLiveScene = agLiveScene;
    AG_THEME_SDK.createStaticBackdrop = agStaticBackdrop;
    AG_THEME_SDK.blobUrl = agBlobUrl;
    AG_THEME_SDK.sceneGL = AG_SCENE_GL;
  }
