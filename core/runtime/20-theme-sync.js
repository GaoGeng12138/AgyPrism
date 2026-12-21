  const PRESETS = { LIGHT: 'light', DARK: 'dark' };
  const THEME_HOOKS = Object.create(null);
  /*__AG_THEME_HOOKS__*/

  const mergedThemeCssCache = Object.create(null);
  const pendingThemeRequests = Object.create(null);
  const themeHookRevs = (window.__ag_theme_hook_revs = window.__ag_theme_hook_revs || Object.create(null));
  let pendingThemeId = '';
  let pendingForceBroadcast = false;
  window.__ag_theme_rev = (window.__ag_theme_rev || 0) + 1;
  let themeCssRev = window.__ag_theme_rev;
  let themeHooksReady = false;

  let themeSettingsMap =
    boot.themeSettings && typeof boot.themeSettings === 'object' ? Object.assign(Object.create(null), boot.themeSettings) : Object.create(null);
  let globalDynamicBg = boot.dynamicBackground !== false;

  function clampInt(v, lo, hi, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(lo, Math.min(hi, Math.round(n)));
  }

  function findThemeManifest(id) {
    for (let i = 0; i < THEMES.length; i++) {
      if (THEMES[i] && THEMES[i].id === id) return THEMES[i];
    }
    return null;
  }

  function clearBackdropPrefs() {
    window.__ag_backdrop_prefs = null;
    try {
      const root = document.documentElement;
      if (!root) return;
      root.removeAttribute('data-ag-backdrop-style');
      root.removeAttribute('data-ag-clean-chat');
      root.removeAttribute('data-ag-chrome-blur');
      root.removeAttribute('data-ag-canvas-stage');
    } catch (e) {}
  }

  function findThemeManifest(id) {
    if (!id) return null;
    for (let i = 0; i < THEMES.length; i++) {
      if (THEMES[i] && THEMES[i].id === id) return THEMES[i];
    }
    return null;
  }

  function resolveThemeVariant(id, mode) {
    const manifest = findThemeManifest(id);
    if (!manifest || !Array.isArray(manifest.variants) || manifest.variants.length === 0) {
      return '';
    }
    const ov = (themeSettingsMap && themeSettingsMap[id]) || {};
    const saved = typeof ov.variant === 'string' ? ov.variant.trim() : '';
    if (saved) {
      for (let i = 0; i < manifest.variants.length; i++) {
        if (manifest.variants[i] && manifest.variants[i].key === saved) return saved;
      }
    }
    const targetMode = mode === 'dark' ? 'dark' : 'light';
    for (let i = 0; i < manifest.variants.length; i++) {
      if (manifest.variants[i] && manifest.variants[i].mode === targetMode) return manifest.variants[i].key;
    }
    return (manifest.variants[0] && manifest.variants[0].key) || '';
  }

  function resolveEffectiveThemeMode(id, hostMode, variant) {
    if (variant) {
      const vmManifest = findThemeManifest(id);
      if (vmManifest && Array.isArray(vmManifest.variants)) {
        for (let vi = 0; vi < vmManifest.variants.length; vi++) {
          const vItem = vmManifest.variants[vi];
          if (vItem && vItem.key === variant && (vItem.mode === PRESETS.LIGHT || vItem.mode === PRESETS.DARK)) {
            return vItem.mode;
          }
        }
      }
    } else {
      // 标准明暗双模式主题在 Studio 显式选中「浅色」或「深色」时，通过 themeSettings[id].variant 持久化明暗覆盖。
      const ov = (themeSettingsMap && themeSettingsMap[id]) || {};
      const savedMode = typeof ov.variant === 'string' ? ov.variant.trim() : '';
      if (savedMode === PRESETS.LIGHT || savedMode === PRESETS.DARK) {
        return savedMode;
      }
    }
    return hostMode;
  }

  function applyThemeBackdropPrefs(id, mode, emitEvent) {
    const root = document.documentElement;
    if (!root || MODULES.theme === false) return;
    const manifest = findThemeManifest(id);
    const bd = manifest && manifest.backdrop;
    if (!bd || !bd.enabled) {
      clearBackdropPrefs();
      return;
    }
    const isDark = mode === PRESETS.DARK;
    const defs = (isDark ? bd.dark : bd.light) || {};
    const ov = (themeSettingsMap && themeSettingsMap[id]) || {};
    const rawStyle = typeof ov.style === 'string' && ov.style.trim() ? ov.style.trim().toLowerCase() : (defs.style || 'scenic');
    const style = rawStyle === 'off' || rawStyle === 'soft' || rawStyle === 'scenic' || rawStyle === 'immersive' ? rawStyle : 'scenic';

    const supportsDyn = Boolean(bd.supportsDynamic);
    const supportsInt = Boolean(bd.supportsInteractive);
    const dynamic = supportsDyn && (typeof ov.dynamic === 'boolean' ? ov.dynamic : (globalDynamicBg && defs.dynamic !== false));
    const interactive = supportsInt && (typeof ov.interactive === 'boolean' ? ov.interactive : (defs.interactive !== false));

    const defChrome = clampInt(defs.chrome, 20, 98, 80);
    const defChromeEnd = clampInt(defs.chromeEnd, 15, 98, Math.max(15, defChrome - 5));
    const chromeDelta = Math.max(0, defChrome - defChromeEnd);
    const defChromeBlur = clampInt(defs.chromeBlur, 0, 24, 12);
    const defChatCore = clampInt(defs.chatCore, 80, 100, 90);
    const defChatEdge = clampInt(defs.chatEdge, 20, 98, 50);
    const defFeather = clampInt(defs.chatFeather, 0, 100, 80);
    const defBlur = clampInt(defs.ambientBlur, 0, 40, 6);
    const defEdgeReveal = clampInt(defs.edgeReveal, 0, 100, 100);
    const defSide = clampInt(defs.sidePanel, 65, 100, isDark ? 88 : 86);

    const imm = style === 'immersive';
    const soft = style === 'soft';
    const baseChrome = imm ? clampInt(defChrome - 10, 20, 98, defChrome) : defChrome;
    const baseChatCore = imm ? clampInt(defChatCore - 3, 80, 100, defChatCore) : defChatCore;
    const baseChatEdge = soft
      ? clampInt(defChatEdge + 14, 48, 88, defChatEdge)
      : imm
        ? clampInt(defChatEdge - 10, 20, 98, defChatEdge)
        : defChatEdge;
    const baseBlur = soft ? clampInt(defBlur + 14, 28, 40, defBlur) : defBlur;
    const baseEdgeReveal = soft ? 0 : imm ? clampInt(defEdgeReveal + 18, 0, 100, defEdgeReveal) : defEdgeReveal;
    const baseSide = imm ? clampInt(defSide - 5, 65, 100, defSide) : defSide;

    const chrome = ov.chrome != null ? clampInt(ov.chrome, 20, 98, baseChrome) : baseChrome;
    const chromeEnd = clampInt(chrome - chromeDelta, 15, 98, defChromeEnd);
    const chromeBlur = ov.chromeBlur != null ? clampInt(ov.chromeBlur, 0, 24, defChromeBlur) : defChromeBlur;
    const chatCore = ov.chatCore != null ? clampInt(ov.chatCore, 80, 100, baseChatCore) : baseChatCore;
    const chatEdge = ov.chatEdge != null ? clampInt(ov.chatEdge, 20, 98, baseChatEdge) : baseChatEdge;
    const chatFeather = ov.chatFeather != null ? clampInt(ov.chatFeather, 0, 100, defFeather) : defFeather;
    const ambientBlur = ov.ambientBlur != null ? clampInt(ov.ambientBlur, 0, 40, baseBlur) : baseBlur;
    const edgeReveal = soft ? 0 : ov.edgeReveal != null ? clampInt(ov.edgeReveal, 0, 100, baseEdgeReveal) : baseEdgeReveal;
    const sidePanel = ov.sidePanel != null ? clampInt(ov.sidePanel, 65, 100, baseSide) : baseSide;
    const cleanChat = typeof ov.cleanChat === 'boolean' ? ov.cleanChat : Boolean(defs.cleanChat);

    const detail = {
      theme: id,
      mode,
      dynamic,
      interactive,
      style,
      cleanChat,
      chrome: chrome / 100,
      chromeEnd: chromeEnd / 100,
      chromeBlur,
      chatCore: chatCore / 100,
      chatEdge: chatEdge / 100,
      chatFeather: chatFeather / 100,
      ambientBlur,
      edgeReveal: edgeReveal / 100,
      sidePanel: sidePanel / 100
    };
    window.__ag_backdrop_prefs = detail;

    try {
      root.setAttribute('data-ag-backdrop-style', style);
      root.setAttribute('data-ag-clean-chat', cleanChat ? 'on' : 'off');
      root.setAttribute('data-ag-dynamic-bg', dynamic ? 'on' : 'off');
      root.removeAttribute('data-ag-chrome-blur');
    } catch (e) {}

    if (emitEvent && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      try {
        window.dispatchEvent(new CustomEvent('agyprism:backdrop-prefs', { detail }));
      } catch (e) {}
    }
  }

  // Live scene backgrounds read these attributes. They must be set before the first hook mounts, and theme /
  // scene prefs travel as lightweight live patches so switching them never re-injects the bundle.
  function applyDynamicBackgroundPref(on) {
    try { document.documentElement.setAttribute('data-ag-dynamic-bg', on ? 'on' : 'off'); } catch (e) {}
  }
  function normalizeSceneResolution(v) {
    const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
    return s === 'low' || s === 'medium' || s === 'high' || s === 'native' ? s : 'native';
  }
  function normalizeSceneQuality(v) {
    const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
    return s === 'low' || s === 'medium' || s === 'high' || s === 'ultra' ? s : 'high';
  }
  function applySceneResolutionPref(v) {
    try { document.documentElement.setAttribute('data-ag-scene-res', normalizeSceneResolution(v)); } catch (e) {}
  }
  function applySceneQualityPref(v) {
    try { document.documentElement.setAttribute('data-ag-scene-quality', normalizeSceneQuality(v)); } catch (e) {}
  }
  function applyAdaptivePowerPref(on) {
    try { document.documentElement.setAttribute('data-ag-adaptive-power', on !== false ? 'on' : 'off'); } catch (e) {}
  }
  if (MODULES.theme !== false) {
    applyDynamicBackgroundPref(boot.dynamicBackground !== false);
    applySceneResolutionPref(boot.sceneResolution);
    applySceneQualityPref(boot.sceneQuality);
    applyAdaptivePowerPref(boot.adaptivePower !== false);
  }
  window.__ag_apply_scene_prefs = function (prefs) {
    if (!prefs || typeof prefs !== 'object') return;
    let backdropUpdated = false;
    if (typeof prefs.dynamicBackground === 'boolean' && MODULES.theme !== false) {
      globalDynamicBg = prefs.dynamicBackground;
      applyDynamicBackgroundPref(prefs.dynamicBackground);
      backdropUpdated = true;
    }
    if (typeof prefs.sceneResolution === 'string' && MODULES.theme !== false) {
      applySceneResolutionPref(prefs.sceneResolution);
    }
    if (typeof prefs.sceneQuality === 'string' && MODULES.theme !== false) {
      applySceneQualityPref(prefs.sceneQuality);
    }
    if (typeof prefs.adaptivePower === 'boolean' && MODULES.theme !== false) {
      applyAdaptivePowerPref(prefs.adaptivePower);
      backdropUpdated = true;
    }
    if (Object.prototype.hasOwnProperty.call(prefs, 'typography') && MODULES.theme !== false) {
      if (typeof window.__ag_apply_typography === 'function') {
        window.__ag_apply_typography(prefs.typography);
      }
    }
    if (typeof window.__ag_apply_workbench_prefs === 'function') {
      window.__ag_apply_workbench_prefs(prefs);
    }
    if (Object.prototype.hasOwnProperty.call(prefs, 'themeSettings')) {
      themeSettingsMap =
        prefs.themeSettings && typeof prefs.themeSettings === 'object'
          ? Object.assign(Object.create(null), prefs.themeSettings)
          : Object.create(null);
      backdropUpdated = true;
    }
    if (typeof prefs.theme === 'string' && prefs.theme.trim() && MODULES.theme !== false) {
      pendingThemeId = '';
      pendingForceBroadcast = false;
      applyThemePack(resolveThemeId(prefs.theme.trim()), false);
    } else if (backdropUpdated && MODULES.theme !== false && !isNativeThemeYieldActive()) {
      const curHostMode = detectThemeMode();
      const nextVar = resolveThemeVariant(activeThemeId, curHostMode);
      const nextMode = resolveEffectiveThemeMode(activeThemeId, curHostMode, nextVar);
      const prevVar = document.documentElement.getAttribute('data-ag-theme-variant') || '';
      const prevModeAttr = document.documentElement.getAttribute('data-ag-theme-mode') || '';
      if (nextVar !== prevVar || nextMode !== prevModeAttr) {
        applyThemePack(activeThemeId, false);
      }
    }
    if (backdropUpdated && MODULES.theme !== false && !isNativeThemeYieldActive()) {
      const curHostMode = detectThemeMode();
      const curVar = resolveThemeVariant(activeThemeId, curHostMode);
      const effectiveMode = resolveEffectiveThemeMode(activeThemeId, curHostMode, curVar);
      applyThemeBackdropPrefs(activeThemeId, effectiveMode, true);
    }
  };

  if (window.__ag_theme_mode_observer) {
    try { window.__ag_theme_mode_observer.disconnect(); } catch (e) {}
    window.__ag_theme_mode_observer = null;
  }
  if (window.__ag_theme_msg_fn) {
    try { window.removeEventListener('message', window.__ag_theme_msg_fn); } catch (e) {}
    window.__ag_theme_msg_fn = null;
  }

  function hasThemeId(id) {
    if (!id) return false;
    if (Object.prototype.hasOwnProperty.call(THEME_TOKENS_CSS, id)) return true;
    if (Object.prototype.hasOwnProperty.call(THEME_CRAFT_CSS, id)) return true;
    for (let i = 0; i < THEMES.length; i++) {
      if (THEMES[i] && THEMES[i].id === id) return true;
    }
    return false;
  }

  function resolveThemeId(requested) {
    const id = typeof requested === 'string' ? requested.trim() : '';
    if (id && hasThemeId(id)) return id;
    if (hasThemeId('classic')) return 'classic';
    if (THEMES.length > 0 && THEMES[0] && THEMES[0].id) return THEMES[0].id;
    const tokenKeys = Object.keys(THEME_TOKENS_CSS);
    if (tokenKeys.length > 0) return tokenKeys[0];
    const craftKeys = Object.keys(THEME_CRAFT_CSS);
    return craftKeys.length > 0 ? craftKeys[0] : id || 'classic';
  }

  function hasNonEmptyAttr(el, name) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    const v = el.getAttribute(name);
    return typeof v === 'string' && v.trim().length > 0;
  }

  function detectOfficialPluginTheme() {
    try {
      const root = document.documentElement;
      const body = document.body;
      if (
        hasNonEmptyAttr(root, 'data-plugin-theme') ||
        hasNonEmptyAttr(root, 'data-custom-theme') ||
        hasNonEmptyAttr(body, 'data-plugin-theme') ||
        hasNonEmptyAttr(body, 'data-custom-theme')
      ) {
        return true;
      }
      if (typeof document.querySelector === 'function') {
        if (document.querySelector('style[data-plugin-theme], style[data-ag-official-theme]')) {
          return true;
        }
      }
    } catch (e) {}
    return false;
  }

  function isNativeThemeYieldActive() {
    return MODULES.nativeThemeYield !== false && detectOfficialPluginTheme();
  }

  function detectExplicitThemeMode() {
    return detectExplicitHostThemeMode();
  }

  function detectThemeMode() {
    return detectExplicitHostThemeMode() || PRESETS.LIGHT;
  }

  let activeThemeId = resolveThemeId(
    DEFAULT_THEME || (window.__ag_active_theme_state && window.__ag_active_theme_state.id) || 'classic'
  );

  function hasLoadedThemeCss(id) {
    return (
      typeof THEME_TOKENS_CSS[id] === 'string' ||
      typeof THEME_CRAFT_CSS[id] === 'string'
    );
  }

  function getThemeTokensCss(themeId) {
    const id = resolveThemeId(themeId || activeThemeId);
    return typeof THEME_TOKENS_CSS[id] === 'string' ? THEME_TOKENS_CSS[id] : '';
  }

  function getThemeCraftCss(themeId) {
    const id = resolveThemeId(themeId || activeThemeId);
    return typeof THEME_CRAFT_CSS[id] === 'string' ? THEME_CRAFT_CSS[id] : '';
  }

  function hasThemeIconPack(themeId) {
    const craft = getThemeCraftCss(themeId);
    return craft.indexOf('--ag-ico-') !== -1;
  }

  function getThemeCss(themeId) {
    const id = resolveThemeId(themeId || activeThemeId);
    if (typeof mergedThemeCssCache[id] === 'string') return mergedThemeCssCache[id];
    const tokens = typeof THEME_TOKENS_CSS[id] === 'string' ? THEME_TOKENS_CSS[id] : '';
    const craft = typeof THEME_CRAFT_CSS[id] === 'string' ? THEME_CRAFT_CSS[id] : '';
    const merged = tokens && craft ? tokens + '\n' + craft : tokens || craft;
    mergedThemeCssCache[id] = merged;
    return merged;
  }

  let dockRevisions = boot.dockRevisions || Object.create(null);

  window.__ag_update_dock = function (revisions) {
    if (IS_SWARM_PLUGIN_FRAME || !revisions) return;
    const previous = dockRevisions[activeThemeId];
    dockRevisions = revisions;
    if (previous !== revisions[activeThemeId]) {
      broadcastThemeToFrames(null, activeThemeId, detectThemeMode());
    }
    return true;
  };

  function getThemePayload(overrideId, overrideMode) {
    const mode = overrideMode === 'dark' || overrideMode === 'light' ? overrideMode : detectThemeMode();
    if (MODULES.theme === false) {
      return {
        type: 'agyprism:theme',
        theme: '',
        mode,
        nativeYield: false,
        css: ''
      };
    }
    const id = resolveThemeId(overrideId || activeThemeId);
    const nativeYield = isNativeThemeYieldActive();
    // Dock loads its own scoped CSS from the published snapshot.
    return {
      type: 'agyprism:theme',
      theme: id,
      revision: dockRevisions[id] || '',
      mode,
      nativeYield
    };
  }

  function findThemeFrames() {
    const wins = [];
    const addWin = (el) => {
      if (el && el.contentWindow && wins.indexOf(el.contentWindow) === -1) {
        wins.push(el.contentWindow);
      }
    };
    try {
      const list = document.querySelectorAll('iframe[src^="plugin://agyprism--agyprism-"]');
      for (let i = 0; i < list.length; i++) addWin(list[i]);
    } catch (e) {}
    return wins;
  }

  function broadcastThemeToFrames(targetWin, overrideId, overrideMode) {
    if (IS_SWARM_PLUGIN_FRAME) return;
    if (targetWin && typeof targetWin.postMessage === 'function') {
      try {
        targetWin.postMessage(getThemePayload(overrideId, overrideMode), '*');
      } catch (e) {}
      return;
    }
    const frames = findThemeFrames();
    if (frames.length === 0) return;
    const payload = getThemePayload(overrideId, overrideMode);
    for (let i = 0; i < frames.length; i++) {
      try {
        frames[i].postMessage(payload, '*');
      } catch (e) {}
    }
  }

  // Reading computed colors forces a full style pass; doing it inside the switch made the page restyle twice in
  // one frame. Read them in the next frame, after the browser has applied the new theme on its own.
  let titleBarRaf = 0;
  let titleBarSynced = false;
  function syncTitleBarOverlay(isDark) {
    if (IS_SWARM_PLUGIN_FRAME) return;
    if (typeof window.requestAnimationFrame !== 'function') {
      applyTitleBarOverlay(isDark);
      return;
    }
    if (titleBarRaf) {
      try { window.cancelAnimationFrame(titleBarRaf); } catch (e) {}
    }
    titleBarRaf = window.requestAnimationFrame(() => {
      titleBarRaf = 0;
      applyTitleBarOverlay(isDark);
    });
  }

  // Keep the theme's light/dark RGB luminance with alpha 0 so scene-art titlebars show seamlessly
  // behind native Windows caption buttons without flipping Chromium's light/dark hover heuristic.
  function toTransparentTitleBarColor(raw, isDark) {
    const s = String(raw || '').trim();
    if (s.charAt(0) === '#') {
      const hex = s.slice(1);
      if (hex.length === 3 || hex.length === 4) {
        const r = parseInt(hex[0] + hex[0], 16);
        const g = parseInt(hex[1] + hex[1], 16);
        const b = parseInt(hex[2] + hex[2], 16);
        if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
          return 'rgba(' + r + ', ' + g + ', ' + b + ', 0)';
        }
      } else if (hex.length === 6 || hex.length === 8) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
          return 'rgba(' + r + ', ' + g + ', ' + b + ', 0)';
        }
      }
    }
    const m = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i);
    if (m) {
      const r = Math.round(Number(m[1]));
      const g = Math.round(Number(m[2]));
      const b = Math.round(Number(m[3]));
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return 'rgba(' + r + ', ' + g + ', ' + b + ', 0)';
      }
    }
    return isDark ? 'rgba(0, 0, 0, 0)' : 'rgba(255, 255, 255, 0)';
  }

  function applyTitleBarOverlay(isDark) {
    if (IS_SWARM_PLUGIN_FRAME) return;
    try {
      const cs = getComputedStyle(document.body || document.documentElement);
      const sidebarBg = cs.getPropertyValue('--sidebar').trim() || (isDark ? '#141416' : '#F3F4F6');
      const fgColor = cs.getPropertyValue('--foreground').trim() || (isDark ? '#F2F3F5' : '#111214');
      const res = window.electronNative?.setTitleBarOverlay?.({
        color: toTransparentTitleBarColor(sidebarBg, isDark),
        symbolColor: fgColor
      });
      if (res && typeof res.catch === 'function') res.catch(() => {});
      if (document.body) titleBarSynced = true;
    } catch (e) {}
  }

  // Suppresses CSS transitions while a switch restyles the page; cleared two frames later, once the new colors
  // have been painted.
  let switchRafs = [0, 0];
  function clearThemeSwitching() {
    for (let i = 0; i < switchRafs.length; i++) {
      if (switchRafs[i] && typeof window.cancelAnimationFrame === 'function') {
        try { window.cancelAnimationFrame(switchRafs[i]); } catch (e) {}
      }
      switchRafs[i] = 0;
    }
    try { document.documentElement.removeAttribute('data-ag-theme-switching'); } catch (e) {}
  }
  function markThemeSwitching() {
    if (typeof window.requestAnimationFrame !== 'function') return;
    clearThemeSwitching();
    try { document.documentElement.setAttribute('data-ag-theme-switching', ''); } catch (e) {
      return;
    }
    switchRafs[0] = window.requestAnimationFrame(() => {
      switchRafs[0] = 0;
      switchRafs[1] = window.requestAnimationFrame(() => {
        switchRafs[1] = 0;
        clearThemeSwitching();
      });
    });
  }

  const SAFE_HOOK_VAR_RE = /^--[a-zA-Z0-9_-]+$/;
  function setHookVar(name, val) {
    if (typeof name !== 'string' || !SAFE_HOOK_VAR_RE.test(name)) return;
    const style = document && document.documentElement && document.documentElement.style;
    if (!style || typeof style.setProperty !== 'function') return;
    const store = window.__ag_hook_managed_vars || (window.__ag_hook_managed_vars = Object.create(null));
    if (val === null || val === undefined || val === '') {
      try { style.removeProperty(name); } catch (e) {}
      delete store[name];
      return;
    }
    try {
      style.setProperty(name, String(val));
      store[name] = true;
    } catch (e) {}
  }
  function removeHookVar(name) {
    setHookVar(name, null);
  }
  function registerHookDisposer(key, fn, ownerThemeId) {
    if (typeof key !== 'string' || !key || typeof fn !== 'function') return;
    const store = window.__ag_hook_disposers || (window.__ag_hook_disposers = Object.create(null));
    store[key] = fn;
    if (ownerThemeId) {
      const owners = window.__ag_hook_disposer_owners || (window.__ag_hook_disposer_owners = Object.create(null));
      owners[key] = ownerThemeId;
    }
  }

  function syncThemeHook(id, mode, variant) {
    if (!themeHooksReady || !document.body) return;
    const prev = window.__ag_active_theme_state;
    const manifest = findThemeManifest(id);
    const sdk = typeof AG_THEME_SDK === 'object' && AG_THEME_SDK ? AG_THEME_SDK : null;
    const rawFactory = THEME_HOOKS[id];
    const usesStaticBackdrop =
      typeof rawFactory !== 'function' &&
      Boolean(manifest && manifest.backdrop && manifest.backdrop.hasStaticWallpaper) &&
      Boolean(sdk && typeof sdk.createStaticBackdrop === 'function');
    const factory = typeof rawFactory === 'function' ? rawFactory : usesStaticBackdrop ? sdk.createStaticBackdrop : null;
    const hasFactory = typeof factory === 'function';
    const sameVersion = Boolean(prev && prev.patchVersion === PATCH_VERSION);
    const curHookChunkRev = themeHookRevs[id] || 0;
    const sameChunk = Boolean(prev && (prev.chunkRev || 0) === curHookChunkRev);
    const normVariant = variant || '';
    if (prev && prev.id === id && sameVersion && sameChunk && prev.status !== 'failed' && (prev.hook || !hasFactory)) {
      if (prev.mode !== mode || (prev.variant || '') !== normVariant) {
        prev.mode = mode;
        prev.variant = normVariant;
        if (prev.hook && typeof prev.hook.update === 'function') {
          try {
            prev.hook.update(mode, normVariant);
          } catch (e) {
            prev.status = 'failed';
            prev.error = e && e.message ? String(e.message) : String(e);
            try { console.error('[agyprism] theme hook update failed (' + id + '):', e); } catch (err) {}
          }
        }
      }
      return;
    }
    const prevId = prev && typeof prev.id === 'string' ? prev.id : '';
    if (prev && prev.hook && typeof prev.hook.unmount === 'function') {
      try {
        prev.hook.unmount();
      } catch (e) {
        try { console.error('[agyprism] theme hook unmount failed:', e); } catch (err) {}
      }
    }
    clearHookManagedVars();
    window.__ag_active_theme_state = null;
    if (prevId) {
      runHookDisposers(prevId);
    }
    const nextState = {
      id,
      mode,
      variant: normVariant,
      status: hasFactory ? 'mounted' : 'none',
      error: null,
      hook: null,
      chunkRev: curHookChunkRev,
      patchVersion: PATCH_VERSION
    };
    if (hasFactory) {
      let inst = null;
      try {
        inst = factory({
          id,
          mode,
          variant: normVariant,
          root: document.documentElement,
          body: document.body,
          isPluginFrame: IS_SWARM_PLUGIN_FRAME,
          createLiveScene: sdk && typeof sdk.createLiveScene === 'function' ? sdk.createLiveScene : null,
          blobUrl: sdk && typeof sdk.blobUrl === 'function' ? sdk.blobUrl : null,
          setVar: setHookVar,
          removeVar: removeHookVar,
          registerDisposer: (key, fn) => registerHookDisposer(key, fn, id)
        });
        if (inst && typeof inst === 'object') {
          nextState.hook = inst;
          // Register state before mount() so re-entrant syncs see the active hook and failures can roll it back.
          window.__ag_active_theme_state = nextState;
          if (typeof inst.mount === 'function') inst.mount();
          return;
        }
        nextState.status = 'failed';
        nextState.error = 'theme hook factory did not return a lifecycle object';
        try { console.error('[agyprism] theme hook invalid return (' + id + ')'); } catch (err) {}
      } catch (e) {
        if (inst && typeof inst.unmount === 'function' && window.__ag_active_theme_state === nextState) {
          try {
            inst.unmount();
          } catch (ue) {
            try { console.error('[agyprism] theme hook rollback unmount failed (' + id + '):', ue); } catch (err) {}
          }
        }
        runHookDisposers(id);
        nextState.status = 'failed';
        nextState.error = e && e.message ? String(e.message) : String(e);
        nextState.hook = null;
        try { console.error('[agyprism] theme hook failed (' + id + '):', e); } catch (err) {}
      }
    }
    if (!window.__ag_active_theme_state || window.__ag_active_theme_state === nextState) {
      window.__ag_active_theme_state = nextState;
    }
  }

  function clearSceneArtResidue() {
    try {
      const root = document.documentElement;
      if (root) {
        root.removeAttribute('data-ag-wallpaper');
        root.removeAttribute('data-ag-canvas-stage');
        root.removeAttribute('data-ag-view');
        if (root.style) {
          root.style.removeProperty('--ag-wallpaper');
          root.style.removeProperty('--ag-wallpaper-chat');
          root.style.removeProperty('--ag-wallpaper-ambient');
          root.style.removeProperty('--ag-main-art-pos');
          root.style.removeProperty('--ag-side-art-pos');
          root.style.removeProperty('--ag-sidebar-art-pos');
        }
      }
      clearBackdropPrefs();
      if (typeof document.querySelectorAll === 'function') {
        document.querySelectorAll('[data-ag-chrome-veil="1"], [data-ag-main-backdrop="1"], [data-ag-side-backdrop="1"]').forEach((el) => el.remove());
      }
    } catch (e) {}
  }

  let themeOffSynced = false;
  let lastThemeOffMode = '';

  function applyThemePack(themeId, forceBroadcast) {
    if (MODULES.theme === false) {
      pendingThemeId = '';
      pendingForceBroadcast = false;
      clearThemeSwitching();
      unmountActiveThemeHook();
      runHookDisposers();
      invalidateThemeMediaCaches();
      clearStyleSlot('ag-theme-tokens');
      clearStyleSlot('ag-theme-pack');
      window.__ag_native_theme_active = false;
      try {
        document.documentElement.removeAttribute('data-ag-theme');
        document.documentElement.removeAttribute('data-ag-theme-variant');
        document.documentElement.removeAttribute('data-ag-preset');
        document.documentElement.removeAttribute('data-ag-theme-mode');
        document.documentElement.removeAttribute('data-ag-native-theme');
        document.documentElement.removeAttribute('data-ag-icon-pack');
        document.documentElement.removeAttribute('data-ag-dynamic-bg');
        document.documentElement.removeAttribute('data-ag-scene-res');
        document.documentElement.removeAttribute('data-ag-scene-quality');
        document.documentElement.removeAttribute('data-ag-adaptive-power');
        document.documentElement.removeAttribute('data-ag-has-hole');
      } catch (e) {}
      clearSceneArtResidue();
      const mode = detectThemeMode();
      const modeChanged = themeOffSynced && lastThemeOffMode !== mode;
      if (modeChanged && !IS_SWARM_PLUGIN_FRAME && typeof window.__agSyncHostThemeMode === 'function') {
        try {
          window.__agSyncHostThemeMode(mode);
        } catch (e) {}
      }
      if (!IS_SWARM_PLUGIN_FRAME && (!themeOffSynced || modeChanged || forceBroadcast)) {
        broadcastThemeToFrames(null, '', mode);
      }
      if (document.body) {
        themeOffSynced = true;
        lastThemeOffMode = mode;
      }
      return '';
    }
    try {
      const id = resolveThemeId(themeId || activeThemeId);
      const explicitMode = detectExplicitThemeMode();
      const hostMode = explicitMode || PRESETS.LIGHT;
      const nativeYield = isNativeThemeYieldActive();

      const prevTheme = document.documentElement.getAttribute('data-ag-theme');
      const prevPreset = document.documentElement.getAttribute('data-ag-preset');
      const prevMode = document.documentElement.getAttribute('data-ag-theme-mode');
      const prevVariant = document.documentElement.getAttribute('data-ag-theme-variant') || '';
      const prevNativeYield = document.documentElement.getAttribute('data-ag-native-theme') === 'active';
      const variant = nativeYield ? '' : resolveThemeVariant(id, hostMode);
      const mode = nativeYield ? hostMode : resolveEffectiveThemeMode(id, hostMode, variant);
      const shouldWriteModeAttrs = Boolean(document.body || explicitMode !== null || mode !== hostMode);
      const hasCss = hasLoadedThemeCss(id);
      const canLazyLoad = !hasCss && !nativeYield && typeof window.__agRequestTheme === 'function';

      if (canLazyLoad) {
        pendingThemeId = id;
        if (forceBroadcast) pendingForceBroadcast = true;
        const now = Date.now();
        if (!pendingThemeRequests[id] || now - pendingThemeRequests[id] > 1500) {
          pendingThemeRequests[id] = now;
          try {
            window.__agRequestTheme(id);
          } catch (e) {}
        }
        // Hold the active theme (data-ag-theme, style slots, icon pack, and live hook) until the requested
        // lazy chunk arrives so switching never flashes native Antigravity colors during the CDP round-trip.
        if (prevTheme && prevTheme !== id && hasLoadedThemeCss(prevTheme)) {
          return id;
        }
      } else if (nativeYield || (id === pendingThemeId && hasCss)) {
        pendingThemeId = '';
        pendingForceBroadcast = false;
      }

      activeThemeId = id;
      const iconPackReady = !nativeYield && hasCss && hasThemeIconPack(id);
      const targetThemeAttr = nativeYield ? null : id;

      // Only a live switch (not initial pre-DOM boot) needs CSS transitions held back.
      if (
        themeHooksReady &&
        ((prevTheme && prevTheme !== targetThemeAttr) ||
          (shouldWriteModeAttrs && prevMode && prevMode !== mode) ||
          prevNativeYield !== nativeYield)
      ) {
        markThemeSwitching();
      }
      // Clear icon-pack readiness before switching data-ag-theme so lazy chunks never flash solid mask squares.
      if (!iconPackReady && document.documentElement.getAttribute('data-ag-icon-pack') !== null) {
        document.documentElement.removeAttribute('data-ag-icon-pack');
      }
      if (nativeYield) {
        if (prevTheme !== null) {
          document.documentElement.removeAttribute('data-ag-theme');
        }
        if (prevVariant) {
          document.documentElement.removeAttribute('data-ag-theme-variant');
        }
      } else {
        if (prevTheme !== id) {
          document.documentElement.setAttribute('data-ag-theme', id);
        }
        if (variant) {
          if (prevVariant !== variant) {
            document.documentElement.setAttribute('data-ag-theme-variant', variant);
          }
        } else if (prevVariant) {
          document.documentElement.removeAttribute('data-ag-theme-variant');
        }
      }
      if (shouldWriteModeAttrs) {
        if (prevPreset !== mode) {
          document.documentElement.setAttribute('data-ag-preset', mode);
        }
        if (prevMode !== mode) {
          document.documentElement.setAttribute('data-ag-theme-mode', mode);
        }
      }

      window.__ag_native_theme_active = nativeYield;
      if (nativeYield) {
        if (!prevNativeYield) {
          document.documentElement.setAttribute('data-ag-native-theme', 'active');
        }
      } else if (prevNativeYield || document.documentElement.getAttribute('data-ag-native-theme') !== null) {
        document.documentElement.removeAttribute('data-ag-native-theme');
      }

      const cssVerTag = String(themeCssRev);
      const tokensKey = id + '|' + cssVerTag + '|' + (nativeYield ? '1' : '0');
      const craftKey = id + '|' + cssVerTag + '|' + (nativeYield ? '1' : '0');
      let cssUpdated = false;
      if (hasCss || nativeYield) {
        const nextTokensCss = nativeYield ? '' : getThemeTokensCss(id);
        if (setStyleSlot('ag-theme-tokens', nextTokensCss, tokensKey)) {
          cssUpdated = true;
        }
        const nextCraftCss = nativeYield ? '' : getThemeCraftCss(id);
        if (setStyleSlot('ag-theme-pack', nextCraftCss, craftKey)) {
          cssUpdated = true;
        }
      }
      if (iconPackReady) {
        if (document.documentElement.getAttribute('data-ag-icon-pack') !== 'on') {
          document.documentElement.setAttribute('data-ag-icon-pack', 'on');
        }
      } else if (document.documentElement.getAttribute('data-ag-icon-pack') !== null) {
        document.documentElement.removeAttribute('data-ag-icon-pack');
      }
      ensureStylesAtEndOfHead();

      if (nativeYield) {
        unmountActiveThemeHook();
        clearSceneArtResidue();
      } else {
        applyThemeBackdropPrefs(id, mode, false);
        syncThemeHook(id, mode, variant);
      }

      if (IS_SWARM_PLUGIN_FRAME && document.documentElement) {
        document.documentElement.style.colorScheme = mode;
        lastDocColorScheme = mode;
      }
      if (window.__AGYPRISM_CTX__) {
        window.__AGYPRISM_CTX__.theme = id;
      }

      const themeChanged = prevTheme !== targetThemeAttr;
      const modeChanged = shouldWriteModeAttrs && (prevMode !== mode || prevPreset !== mode);
      const variantChanged = prevVariant !== variant;
      const nativeYieldChanged = prevNativeYield !== nativeYield;
      if (modeChanged && !IS_SWARM_PLUGIN_FRAME && typeof window.__agSyncHostThemeMode === 'function') {
        try {
          window.__agSyncHostThemeMode(mode);
        } catch (e) {}
      }
      const needsTitleBarSync = !titleBarSynced && Boolean(document.body);
      if (themeChanged || modeChanged || variantChanged || nativeYieldChanged || cssUpdated) {
        syncTitleBarOverlay(mode === 'dark');
        if (!IS_SWARM_PLUGIN_FRAME) {
          broadcastThemeToFrames(null, id, mode);
          try {
            const manifest = THEMES.find((t) => t && t.id === id) || null;
            const ev =
              typeof CustomEvent === 'function'
                ? new CustomEvent('agyprism:theme-changed', { detail: { theme: id, mode, variant, manifest, nativeYield } })
                : null;
            if (ev && typeof window.dispatchEvent === 'function') window.dispatchEvent(ev);
          } catch (e) {}
        }
      } else {
        if (needsTitleBarSync) {
          syncTitleBarOverlay(mode === 'dark');
        }
        if (forceBroadcast && !IS_SWARM_PLUGIN_FRAME) {
          broadcastThemeToFrames(null, id, mode);
        }
      }
      return id;
    } catch (e) {
      try { console.error('[agyprism] applyThemePack failed:', e); } catch (err) {}
      return '';
    }
  }

  function syncThemePreset() {
    return applyThemePack(activeThemeId, false);
  }

  let headObserved = false;
  function initThemeHooks() {
    themeHooksReady = true;
    if (MODULES.theme === false) return;
    if (!themeSyncedWithBody) {
      syncThemePreset();
      if (window.__ag_theme_mode_observer && document.body) {
        try {
          window.__ag_theme_mode_observer.observe(document.body, {
            attributes: true,
            attributeFilter: ['class', 'data-theme', 'data-agy-theme', 'style']
          });
        } catch (e) {}
      }
      if (window.__ag_theme_mode_observer && document.head && !headObserved) {
        try {
          window.__ag_theme_mode_observer.observe(document.head, { childList: true });
          headObserved = true;
        } catch (e) {}
      }
      themeSyncedWithBody = true;
    } else if (isNativeThemeYieldActive()) {
      unmountActiveThemeHook();
      clearSceneArtResidue();
    } else {
      const curHostMode = detectThemeMode();
      const curVariant = resolveThemeVariant(activeThemeId, curHostMode);
      const curMode = resolveEffectiveThemeMode(activeThemeId, curHostMode, curVariant);
      syncThemeHook(activeThemeId, curMode, curVariant);
    }
  }

  window.__ag_sync_preset_fn = syncThemePreset;
  window.__ag_set_host_theme_mode = function (mode) {
    if (mode !== 'dark' && mode !== 'light') return;
    window.__ag_host_theme_mode = mode;
    syncThemePreset();
  };
  window.__ag_apply_theme = function (themeId) {
    if (MODULES.theme === false) return '';
    pendingThemeId = '';
    pendingForceBroadcast = false;
    return applyThemePack(themeId, true);
  };
  window.__ag_load_theme_chunk = function (id, chunk) {
    const themeId = typeof id === 'string' ? id.trim() : '';
    if (!themeId || !chunk || typeof chunk !== 'object') return false;
    const target = THEMES.find((t) => t.id === themeId);
    if (!target || target.revision !== chunk.revision) return false;
    if (target.source === 'user' && MODULES.customJs === false && typeof chunk.hookFn === 'function') return false;
    const hadLoadedBefore = hasLoadedThemeCss(themeId) || typeof THEME_HOOKS[themeId] === 'function';
    if (typeof chunk.tokensCss === 'string') {
      THEME_TOKENS_CSS[themeId] = chunk.tokensCss;
    }
    if (typeof chunk.craftCss === 'string') {
      THEME_CRAFT_CSS[themeId] = chunk.craftCss;
    }
    let hookUpdated = false;
    if (typeof chunk.hookFn === 'function') {
      THEME_HOOKS[themeId] = chunk.hookFn;
      hookUpdated = true;
    } else if (chunk.hookFn === null) {
      delete THEME_HOOKS[themeId];
      hookUpdated = true;
    }
    delete mergedThemeCssCache[themeId];
    delete pendingThemeRequests[themeId];
    window.__ag_theme_rev = (window.__ag_theme_rev || 0) + 1;
    themeCssRev = window.__ag_theme_rev;
    const staticWallpaperChunk = Boolean(typeof chunk.tokensCss === 'string' && target.backdrop && target.backdrop.hasStaticWallpaper);
    if (hookUpdated || hadLoadedBefore || staticWallpaperChunk) {
      window.__ag_hook_chunk_rev = (window.__ag_hook_chunk_rev || 0) + 1;
      themeHookRevs[themeId] = window.__ag_hook_chunk_rev;
      if (hadLoadedBefore) {
        invalidateThemeMediaCaches(themeId);
        const curActive = window.__ag_active_theme_state;
        if (!curActive || curActive.id !== themeId) {
          runHookDisposers(themeId);
        }
      }
    }
    if (MODULES.theme !== false) {
      if (themeId === pendingThemeId) {
        const shouldBroadcast = pendingForceBroadcast;
        pendingThemeId = '';
        pendingForceBroadcast = false;
        applyThemePack(themeId, shouldBroadcast);
      } else if (themeId === activeThemeId) {
        applyThemePack(themeId, false);
      }
    }
    return true;
  };
  window.__ag_get_themes = function () {
    return THEMES.slice();
  };
  window.__ag_theme_css = function (themeId) {
    return getThemeCss(themeId);
  };
  window.__ag_get_theme_payload = function (themeId) {
    return getThemePayload(themeId);
  };

  let lastDocColorScheme =
    (document.documentElement && document.documentElement.style && document.documentElement.style.colorScheme) || '';
  let lastBodyColorScheme =
    (document.body && document.body.style && document.body.style.colorScheme) || '';

  const themeEnabled = MODULES.theme !== false;
  if (themeEnabled && DEFAULT_PRESET && window.__ag_last_boot_preset !== DEFAULT_PRESET) {
    window.__ag_last_boot_preset = DEFAULT_PRESET;
    try {
      Storage.prototype.setItem.call(localStorage, 'theme-color-flavor', DEFAULT_PRESET);
    } catch (e) {}
  }

  const watchMode = themeEnabled || !IS_SWARM_PLUGIN_FRAME;
  let _onThemeStorage = null;
  let _onThemeChangeEvent = null;
  let _onColorSchemeChange = null;
  let colorSchemeMql = null;
  let _onThemeOffDcl = null;

  if (watchMode) {
    if (typeof MutationObserver !== 'undefined') {
      try {
        const modeObs = new MutationObserver((records) => {
          if (Array.isArray(records) && records.length > 0) {
            let relevant = false;
            for (let i = 0; i < records.length; i++) {
              const r = records[i];
              if (!r) {
                relevant = true;
                break;
              }
              if (r.type !== 'childList') {
                // Ignore custom-property or non-colorScheme inline style writes (e.g. --ag-wallpaper, Radix pointerEvents).
                if (r.type === 'attributes' && r.attributeName === 'style') {
                  if (r.target === document.documentElement) {
                    const curCs = (document.documentElement.style && document.documentElement.style.colorScheme) || '';
                    if (curCs === lastDocColorScheme) continue;
                    lastDocColorScheme = curCs;
                  } else if (r.target === document.body) {
                    const curBodyCs = (document.body && document.body.style && document.body.style.colorScheme) || '';
                    if (curBodyCs === lastBodyColorScheme) continue;
                    lastBodyColorScheme = curBodyCs;
                  }
                }
                relevant = true;
                break;
              }
              if (!themeEnabled) continue;
              const hasOfficialStyle = (list) => {
                if (!list) return false;
                for (let j = 0; j < list.length; j++) {
                  const n = list[j];
                  if (
                    n &&
                    n.tagName === 'STYLE' &&
                    typeof n.hasAttribute === 'function' &&
                    (n.hasAttribute('data-plugin-theme') || n.hasAttribute('data-ag-official-theme'))
                  ) {
                    return true;
                  }
                }
                return false;
              };
              if (hasOfficialStyle(r.addedNodes) || hasOfficialStyle(r.removedNodes)) {
                relevant = true;
                break;
              }
            }
            if (!relevant) return;
          }
          if (typeof window.__ag_sync_preset_fn === 'function') {
            window.__ag_sync_preset_fn();
          }
        });
        if (themeEnabled && typeof modeObs.observe === 'function') {
          const rawObserve = modeObs.observe.bind(modeObs);
          modeObs.observe = function (target, opts) {
            if (target === document.body && opts && Array.isArray(opts.attributeFilter)) {
              const merged = Array.from(
                new Set(
                  opts.attributeFilter.concat([
                    'class',
                    'data-theme',
                    'data-agy-theme',
                    'style',
                    'data-plugin-theme',
                    'data-custom-theme'
                  ])
                )
              );
              return rawObserve(target, Object.assign({}, opts, { attributeFilter: merged }));
            }
            return rawObserve(target, opts);
          };
        }
        if (document.body) {
          modeObs.observe(document.body, {
            attributes: true,
            attributeFilter: themeEnabled
              ? ['class', 'data-theme', 'data-agy-theme', 'style', 'data-plugin-theme', 'data-custom-theme']
              : ['class', 'data-theme', 'data-agy-theme', 'style']
          });
        }
        if (document.documentElement) {
          modeObs.observe(document.documentElement, {
            attributes: true,
            attributeFilter: themeEnabled
              ? ['class', 'style', 'data-theme', 'data-plugin-theme', 'data-custom-theme']
              : ['class', 'style', 'data-theme']
          });
        }
        if (themeEnabled && document.head) {
          modeObs.observe(document.head, { childList: true });
          headObserved = true;
        }
        window.__ag_theme_mode_observer = modeObs;
      } catch (e) {}
    }

    const THEME_STORAGE_KEYS = {
      'theme-preset-light': true,
      'theme-preset-dark': true,
      'theme-mode': true,
      'theme-color-flavor': true
    };
    _onThemeStorage = (e) => {
      if (e && e.key && !THEME_STORAGE_KEYS[e.key]) return;
      if (typeof window.__ag_sync_preset_fn === 'function') {
        window.__ag_sync_preset_fn();
      }
    };
    _onThemeChangeEvent = () => {
      if (typeof window.__ag_sync_preset_fn === 'function') {
        window.__ag_sync_preset_fn();
      }
    };
    _onColorSchemeChange = () => {
      if (typeof window.__ag_sync_preset_fn === 'function') {
        window.__ag_sync_preset_fn();
      }
    };
    try {
      window.addEventListener('storage', _onThemeStorage, { passive: true });
      window.addEventListener('themechange', _onThemeChangeEvent, { passive: true });
    } catch (e) {}
    try {
      if (typeof window.matchMedia === 'function') {
        colorSchemeMql = window.matchMedia('(prefers-color-scheme: dark)');
        if (colorSchemeMql && typeof colorSchemeMql.addEventListener === 'function') {
          colorSchemeMql.addEventListener('change', _onColorSchemeChange);
        } else if (colorSchemeMql && typeof colorSchemeMql.addListener === 'function') {
          colorSchemeMql.addListener(_onColorSchemeChange);
        } else {
          colorSchemeMql = null;
        }
      }
    } catch (e) {
      colorSchemeMql = null;
    }

    if (!themeEnabled && !document.body && typeof window.addEventListener === 'function') {
      _onThemeOffDcl = () => {
        _onThemeOffDcl = null;
        if (window.__ag_theme_mode_observer && document.body) {
          try {
            window.__ag_theme_mode_observer.observe(document.body, {
              attributes: true,
              attributeFilter: ['class', 'data-theme', 'data-agy-theme', 'style']
            });
          } catch (e) {}
        }
        if (typeof window.__ag_sync_preset_fn === 'function') {
          window.__ag_sync_preset_fn();
        }
      };
      try {
        window.addEventListener('DOMContentLoaded', _onThemeOffDcl, { once: true });
      } catch (e) {}
    }
  }

  if (themeEnabled && !IS_SWARM_PLUGIN_FRAME) {
    // Host <-> Telemetry AUX_PANE iframe postMessage bridge.
    const _onThemeMessage = (e) => {
      const d = e && e.data;
      if (!d || typeof d !== 'object' || typeof d.type !== 'string' || d.type.indexOf('agyprism:') !== 0) return;
      if (!e.source || e.source === window) return;
      const frames = findThemeFrames();
      if (frames.indexOf(e.source) === -1) return;
      if (d.type === 'agyprism:ready') {
        broadcastThemeToFrames(e.source);
      }
    };
    window.__ag_theme_msg_fn = _onThemeMessage;
    window.addEventListener('message', _onThemeMessage);
  }

  if (Array.isArray(window.__ag_cleanup_fns)) {
    window.__ag_cleanup_fns.push(() => {
      clearThemeSwitching();
      if (titleBarRaf && typeof window.cancelAnimationFrame === 'function') {
        try { window.cancelAnimationFrame(titleBarRaf); } catch (e) {}
        titleBarRaf = 0;
      }
      if (_onThemeStorage) {
        try { window.removeEventListener('storage', _onThemeStorage); } catch (e) {}
      }
      if (_onThemeChangeEvent) {
        try { window.removeEventListener('themechange', _onThemeChangeEvent); } catch (e) {}
      }
      if (colorSchemeMql && _onColorSchemeChange) {
        try {
          if (typeof colorSchemeMql.removeEventListener === 'function') {
            colorSchemeMql.removeEventListener('change', _onColorSchemeChange);
          } else if (typeof colorSchemeMql.removeListener === 'function') {
            colorSchemeMql.removeListener(_onColorSchemeChange);
          }
        } catch (e) {}
        colorSchemeMql = null;
      }
      if (_onThemeOffDcl) {
        try { window.removeEventListener('DOMContentLoaded', _onThemeOffDcl); } catch (e) {}
        _onThemeOffDcl = null;
      }
      if (window.__ag_theme_msg_fn) {
        try { window.removeEventListener('message', window.__ag_theme_msg_fn); } catch (e) {}
        window.__ag_theme_msg_fn = null;
      }
      if (window.__ag_theme_mode_observer) {
        try { window.__ag_theme_mode_observer.disconnect(); } catch (e) {}
        window.__ag_theme_mode_observer = null;
      }
      window.__ag_sync_preset_fn = null;
      window.__ag_set_host_theme_mode = null;
      window.__ag_apply_scene_prefs = null;
      window.__ag_apply_theme = null;
      window.__ag_load_theme_chunk = null;
      window.__ag_get_themes = null;
      window.__ag_theme_css = null;
      window.__ag_get_theme_payload = null;
      window.__ag_update_dock = null;
    });
  }

  syncThemePreset();
  let themeSyncedWithBody = Boolean(document.body);
