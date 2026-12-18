((boot) => {
  const IS_SWARM_PLUGIN_FRAME = Boolean(
    window.top !== window &&
      window.location &&
      window.location.protocol === 'plugin:' &&
      /^swarm--/i.test(window.location.hostname || '')
  );
  if (window.top !== window && !IS_SWARM_PLUGIN_FRAME) return;
  if (!boot || typeof boot !== 'object') return;

  let PATCH_VERSION = boot.version || '0.1.0';
  const ENABLED = boot.enabled !== false;
  const CSS_TEXT = boot.cssText || '';
  const CUSTOM_CSS_TEXT = boot.customCss || '';
  const THEME_VARS = boot.themeVars && typeof boot.themeVars === 'object' ? boot.themeVars : {};
  const MODULES = Object.assign(
    {
      theme: true,
      i18n: true,
      metrics: true,
      skillHealth: true,
      zoomShortcuts: true,
      outline: true,
      promptPalette: true,
      customCss: true,
      customJs: true
    },
    boot.modules || {}
  );

  const DEFAULT_THEME = typeof boot.theme === 'string' ? boot.theme.trim() : '';
  const THEMES = Array.isArray(boot.themes) ? boot.themes : [];
  const THEME_TOKENS_CSS = boot.themeTokensCss && typeof boot.themeTokensCss === 'object' ? boot.themeTokensCss : {};
  const THEME_CRAFT_CSS = boot.themeCraftCss && typeof boot.themeCraftCss === 'object' ? boot.themeCraftCss : {};
  // Populated by 24-live-scene.js before 90-tail.js mounts theme hooks so hooks receive runtime helpers explicitly on ctx.
  const AG_THEME_SDK = { createLiveScene: null, blobUrl: null };
  const DEFAULT_PRESET = boot.preset || 'light';
  const DEFAULT_EXCLUDE_I18N =
    'code, pre, kbd, samp, textarea, input, style, script, noscript, [contenteditable="true"], [data-markdown-root], [data-testid="user-message-content"], .agy-user-bubble, .monaco-editor, .monaco-diff-editor, .xterm, [class*="onyx-key"], .prose, .markdown, [class*="chat-message"], [class*="group/file-title"], [class*="file-title"], [class*="file-path"], [data-path], [data-file-path], [data-testid="breadcrumb-segment"], [data-testid="conversation-row-sidebar"] a[href^="/c/"], [data-testid="conversation-row-sidebar"] span.truncate, [data-testid="conversation-row-history"] a[href^="/c/"], [data-testid="conversation-row-history"] span.truncate, [data-testid="conversation-navigator-turn"], #ag-live-metrics-pill, .ag-live-metrics-pill, #ag-live-metrics-tooltip, #ag-skill-health-tooltip, #ag-outline-rail, #ag-prompt-palette, #ag-workbench-toast';

  const SELECTORS = Object.assign(
    {
      inputBoxId: 'antigravity.agentSidePanelInputBox',
      excludeI18n: DEFAULT_EXCLUDE_I18N
    },
    boot.selectors || {}
  );

  function revokeMediaBlobUrl(u) {
    if (typeof u === 'string' && u.indexOf('blob:') === 0 && window.URL && typeof window.URL.revokeObjectURL === 'function') {
      try { window.URL.revokeObjectURL(u); } catch (e) {}
    }
  }

  function zeroMediaCanvas(c) {
    if (c && typeof c === 'object' && typeof c.width === 'number' && typeof c.height === 'number') {
      try { c.width = 0; c.height = 0; } catch (e) {}
    }
  }

  function releaseBuildCacheEntry(entry) {
    const tex = entry && entry.tex;
    if (!tex || typeof tex !== 'object') return;
    for (const k of Object.keys(tex)) {
      const src = tex[k];
      if (!src || typeof src !== 'object') continue;
      if (typeof src.close === 'function') {
        try { src.close(); } catch (e) {}
      } else if (Array.isArray(src.pack)) {
        for (let i = 0; i < src.pack.length; i++) {
          const p = src.pack[i];
          if (p && typeof p.close === 'function') {
            try { p.close(); } catch (e) {}
          } else {
            zeroMediaCanvas(p);
          }
        }
      } else {
        zeroMediaCanvas(src);
      }
    }
  }

  function runHookDisposers(themeId) {
    const store = window.__ag_hook_disposers;
    if (!store || typeof store !== 'object') return;
    const owners =
      window.__ag_hook_disposer_owners && typeof window.__ag_hook_disposer_owners === 'object'
        ? window.__ag_hook_disposer_owners
        : null;
    const helpers = { revoke: revokeMediaBlobUrl, zeroCanvas: zeroMediaCanvas };
    const keys = Object.keys(store);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (themeId) {
        const owner = owners && owners[k];
        if (owner !== themeId) continue;
      }
      const fn = store[k];
      delete store[k];
      if (owners) delete owners[k];
      if (typeof fn === 'function') {
        try { fn(helpers); } catch (e) {}
      }
    }
    if (!themeId) {
      window.__ag_hook_disposers = null;
      window.__ag_hook_disposer_owners = null;
    }
  }

  function invalidateThemeMediaCaches(themeId, keepPrefix) {
    if (window.__agSceneArtStore && typeof window.__agSceneArtStore === 'object') {
      const art = window.__agSceneArtStore;
      for (const k of Object.keys(art)) {
        const dropByPrefix = typeof keepPrefix === 'string' && keepPrefix !== '' && !k.startsWith(keepPrefix);
        const dropByTheme = Boolean(themeId && k.indexOf(':' + themeId + ':') !== -1);
        if (dropByPrefix || dropByTheme || (!themeId && !keepPrefix)) {
          revokeMediaBlobUrl(art[k]);
          delete art[k];
        }
      }
    }
    if (window.__agSceneBuildCache && typeof window.__agSceneBuildCache.forEach === 'function') {
      try {
        for (const pair of Array.from(window.__agSceneBuildCache.entries())) {
          const k = pair[0];
          const dropByPrefix =
            typeof keepPrefix === 'string' && keepPrefix !== '' && (typeof k !== 'string' || !k.startsWith(keepPrefix));
          const dropByTheme = Boolean(themeId && typeof k === 'string' && k.indexOf(':' + themeId + ':') !== -1);
          if (dropByPrefix || dropByTheme || (!themeId && !keepPrefix)) {
            window.__agSceneBuildCache.delete(k);
            releaseBuildCacheEntry(pair[1]);
          }
        }
      } catch (e) {}
    }
  }

  function clearHookManagedVars() {
    const vars = window.__ag_hook_managed_vars;
    if (!vars || typeof vars !== 'object') return;
    const style = document && document.documentElement && document.documentElement.style;
    for (const k in vars) {
      if (Object.prototype.hasOwnProperty.call(vars, k) && style && typeof style.removeProperty === 'function') {
        try { style.removeProperty(k); } catch (e) {}
      }
    }
    window.__ag_hook_managed_vars = null;
  }

  function unmountActiveThemeHook() {
    const prev = window.__ag_active_theme_state;
    const prevId = prev && typeof prev.id === 'string' ? prev.id : '';
    if (prev && prev.hook && typeof prev.hook.unmount === 'function') {
      try {
        prev.hook.unmount();
      } catch (e) {}
    }
    clearHookManagedVars();
    window.__ag_active_theme_state = null;
    if (prevId) {
      runHookDisposers(prevId);
    }
  }

  function runRegisteredCleanups() {
    if (Array.isArray(window.__ag_cleanup_fns) && window.__ag_cleanup_fns.length > 0) {
      const prevCleanups = window.__ag_cleanup_fns.splice(0, window.__ag_cleanup_fns.length);
      for (let i = 0; i < prevCleanups.length; i++) {
        try {
          if (typeof prevCleanups[i] === 'function') prevCleanups[i]();
        } catch (e) {}
      }
    }
    window.__ag_cleanup_fns = [];
    window.__ag_zoom_keydown_fn = null;
    if (window.__ag_dcl_handler) {
      try {
        window.removeEventListener('DOMContentLoaded', window.__ag_dcl_handler);
      } catch (e) {}
      window.__ag_dcl_handler = null;
    }
    if (window.__ag_pane_route_observer) {
      try {
        window.__ag_pane_route_observer.disconnect();
      } catch (e) {}
      window.__ag_pane_route_observer = null;
    }
    if (window.__ag_lease_timer) {
      try {
        clearInterval(window.__ag_lease_timer);
      } catch (e) {}
      window.__ag_lease_timer = null;
    }
    const prevState = window.__ag_active_theme_state;
    const versionChanged = Boolean(window.__ag_patch_version && window.__ag_patch_version !== PATCH_VERSION);
    const shouldUnmountPrev = Boolean(
      prevState && (!ENABLED || MODULES.theme === false || versionChanged || (DEFAULT_THEME && prevState.id && prevState.id !== DEFAULT_THEME))
    );
    if (shouldUnmountPrev) {
      unmountActiveThemeHook();
    }
    if (!ENABLED || MODULES.theme === false || versionChanged) {
      if (!window.__ag_active_theme_state) {
        runHookDisposers();
      } else {
        const keepId = window.__ag_active_theme_state.id;
        const store = window.__ag_hook_disposers;
        const owners = window.__ag_hook_disposer_owners;
        if (store && typeof store === 'object') {
          const helpers = { revoke: revokeMediaBlobUrl, zeroCanvas: zeroMediaCanvas };
          for (const k of Object.keys(store)) {
            if (!owners || owners[k] !== keepId) {
              const fn = store[k];
              delete store[k];
              if (owners) delete owners[k];
              if (typeof fn === 'function') {
                try { fn(helpers); } catch (e) {}
              }
            }
          }
        }
      }
      const keepPrefix =
        ENABLED && MODULES.theme !== false ? 'v3:' + PATCH_VERSION + ':' + (window.__ag_hook_chunk_rev || 0) + ':' : '';
      invalidateThemeMediaCaches('', keepPrefix);
    }
  }

  runRegisteredCleanups();

  if (!window.__ag_orig_text_map) {
    window.__ag_orig_text_map = new WeakMap();
  }
  const origTextMap = window.__ag_orig_text_map;

  function restoreAllTranslations(root = document.body) {
    if (!root) return;
    try {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const rec = origTextMap.get(node);
        if (rec) {
          if (node.nodeValue === rec.lastVal) {
            node.nodeValue = rec.origRaw;
          }
          origTextMap.delete(node);
        }
      }
      const attrNames = ['title', 'placeholder', 'aria-label'];
      const attrEls = root.querySelectorAll
        ? root.querySelectorAll(
            '[data-ag-orig-title], [data-ag-orig-title-last], [data-ag-orig-placeholder], [data-ag-orig-placeholder-last], [data-ag-orig-aria-label], [data-ag-orig-aria-label-last]'
          )
        : [];
      for (let i = 0; i < attrEls.length; i++) {
        const el = attrEls[i];
        for (let j = 0; j < attrNames.length; j++) {
          const attr = attrNames[j];
          const origAttr = 'data-ag-orig-' + attr;
          const lastAttr = origAttr + '-last';
          if (el.hasAttribute(origAttr) || el.hasAttribute(lastAttr)) {
            const savedOrig = el.getAttribute(origAttr);
            const savedLast = el.getAttribute(lastAttr);
            const cur = el.getAttribute(attr);
            if (savedOrig !== null && (savedLast === null || cur === savedLast)) {
              el.setAttribute(attr, savedOrig);
            }
            el.removeAttribute(origAttr);
            el.removeAttribute(lastAttr);
            delete el['__ag_attr_ver_' + attr];
          }
        }
      }
      window.__ag_i18n_applied = false;
    } catch (e) {}
  }

  const ORDERED_STYLE_IDS = ['agyprism-style', 'ag-theme-tokens', 'ag-theme-pack', 'ag-typography-preset', 'ag-user-theme-vars', 'ag-user-custom-style', 'ag-update-badge-style'];
  const USE_ADOPTED_SHEETS = Boolean(
    typeof CSSStyleSheet === 'function' &&
      CSSStyleSheet.prototype &&
      typeof CSSStyleSheet.prototype.replaceSync === 'function' &&
      typeof document !== 'undefined' &&
      Array.isArray(document.adoptedStyleSheets)
  );

  function getAdoptedSlotsStore() {
    if (!window.__ag_style_sheets || typeof window.__ag_style_sheets !== 'object') {
      window.__ag_style_sheets = Object.create(null);
    }
    return window.__ag_style_sheets;
  }

  function ensureAdoptedSheetSlots() {
    if (!USE_ADOPTED_SHEETS) return null;
    const store = getAdoptedSlotsStore();
    const ordered = [];
    for (let i = 0; i < ORDERED_STYLE_IDS.length; i++) {
      const id = ORDERED_STYLE_IDS[i];
      let sheet = store[id];
      if (!sheet || !(sheet instanceof CSSStyleSheet)) {
        // Reuse any pre-existing slot sheet mounted by NewDocShim if present in adoptedStyleSheets.
        const current = document.adoptedStyleSheets;
        for (let j = 0; j < current.length; j++) {
          if (current[j] && current[j].__ag_slot_id === id) {
            sheet = current[j];
            break;
          }
        }
        if (!sheet) {
          sheet = new CSSStyleSheet();
          sheet.__ag_css_text = '';
          sheet.__ag_css_key = '';
        }
        sheet.__ag_slot_id = id;
        store[id] = sheet;
      }
      const legacyEl = document.getElementById(id);
      if (legacyEl && legacyEl.tagName === 'STYLE' && !legacyEl.hasAttribute('data-ag-fallback-slot')) {
        try { legacyEl.remove(); } catch (e) {}
      }
      ordered.push(sheet);
    }

    const cur = document.adoptedStyleSheets;
    const n = ordered.length;
    let alreadyAligned = cur.length >= n;
    if (alreadyAligned) {
      const baseIdx = cur.length - n;
      for (let i = 0; i < n; i++) {
        if (cur[baseIdx + i] !== ordered[i]) {
          alreadyAligned = false;
          break;
        }
      }
      if (alreadyAligned) {
        for (let i = 0; i < baseIdx; i++) {
          const s = cur[i];
          if (s && (s.__ag_slot_id || ordered.indexOf(s) !== -1)) {
            alreadyAligned = false;
            break;
          }
        }
      }
    }
    if (!alreadyAligned) {
      const owned = new Set(ordered);
      const kept = [];
      for (let i = 0; i < cur.length; i++) {
        const s = cur[i];
        if (!owned.has(s) && !(s && s.__ag_slot_id)) {
          kept.push(s);
        }
      }
      document.adoptedStyleSheets = kept.concat(ordered);
    }
    return store;
  }

  function insertFallbackStyleEl(el, slotId) {
    const head = document.head || document.getElementsByTagName('head')[0] || document.documentElement;
    if (!head) return;
    const idx = ORDERED_STYLE_IDS.indexOf(slotId);
    if (idx >= 0 && typeof head.insertBefore === 'function') {
      for (let i = idx + 1; i < ORDERED_STYLE_IDS.length; i++) {
        const nextEl = document.getElementById(ORDERED_STYLE_IDS[i]);
        if (nextEl && nextEl.parentNode === head) {
          if (el.parentNode !== head || el.nextElementSibling !== nextEl) {
            head.insertBefore(el, nextEl);
          }
          return;
        }
      }
    }
    if (el.parentNode !== head) {
      head.appendChild(el);
    }
  }

  function importFallbackSlotId(slotId) {
    return slotId + '-imports';
  }

  // Constructable Stylesheets ignore/reject @import; split leading @import statements into a companion
  // <style> element while keeping all remaining rules inside the ordered adoptedStyleSheets slot.
  function splitLeadingAtImports(cssText) {
    const src = typeof cssText === 'string' ? cssText : '';
    if (!/@import\b/i.test(src)) return { imports: '', rest: src };
    const len = src.length;
    let i = 0;
    const importStmts = [];
    let restStart = 0;
    const skipWsAndComments = () => {
      while (i < len) {
        const ch = src.charCodeAt(i);
        if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 12 || ch === 0xfeff) {
          i++;
          continue;
        }
        if (ch === 47 && i + 1 < len && src.charCodeAt(i + 1) === 42) {
          const end = src.indexOf('*/', i + 2);
          i = end === -1 ? len : end + 2;
          continue;
        }
        break;
      }
    };
    const scanStatementEnd = (start) => {
      let j = start;
      let quote = 0;
      let paren = 0;
      while (j < len) {
        const ch = src.charCodeAt(j);
        if (quote) {
          if (ch === 92) {
            j += 2;
            continue;
          }
          if (ch === quote) quote = 0;
          j++;
          continue;
        }
        if (ch === 34 || ch === 39) {
          quote = ch;
          j++;
          continue;
        }
        if (ch === 47 && j + 1 < len && src.charCodeAt(j + 1) === 42) {
          const end = src.indexOf('*/', j + 2);
          j = end === -1 ? len : end + 2;
          continue;
        }
        if (ch === 40) {
          paren++;
          j++;
          continue;
        }
        if (ch === 41) {
          if (paren > 0) paren--;
          j++;
          continue;
        }
        if (ch === 59 && paren === 0) return j + 1;
        if (ch === 123 && paren === 0) return -1;
        j++;
      }
      return len;
    };
    while (i < len) {
      skipWsAndComments();
      if (i >= len) break;
      const tail = src.slice(i);
      if (/^@charset\b/i.test(tail)) {
        const end = scanStatementEnd(i + 8);
        if (end === -1) break;
        i = end;
        restStart = i;
        continue;
      }
      if (/^@import(?:\s|['"]|url\()/i.test(tail)) {
        const end = scanStatementEnd(i + 7);
        if (end === -1) break;
        importStmts.push(src.slice(i, end).trim());
        i = end;
        restStart = i;
        continue;
      }
      break;
    }
    if (importStmts.length === 0) return { imports: '', rest: src };
    return { imports: importStmts.join('\n'), rest: src.slice(restStart) };
  }

  function removeImportFallbackEl(slotId) {
    const impEl = document.getElementById(importFallbackSlotId(slotId));
    if (impEl && impEl.tagName === 'STYLE') {
      try { impEl.remove(); } catch (e) {}
      return true;
    }
    return false;
  }

  function setStyleSlot(slotId, cssText, cacheKey) {
    const next = typeof cssText === 'string' ? cssText : '';
    let useFallbackEl = !USE_ADOPTED_SHEETS;
    if (!useFallbackEl) {
      const store = ensureAdoptedSheetSlots();
      const sheet = store && store[slotId];
      if (!sheet) return false;
      if (cacheKey !== undefined && sheet.__ag_css_key === cacheKey) return false;
      const split = splitLeadingAtImports(next);
      const sheetNext = split.rest;
      const importsNext = split.imports;
      let changed = false;
      const fbEl = document.getElementById(slotId);
      if (sheet.__ag_css_text !== sheetNext) {
        try {
          sheet.replaceSync(sheetNext);
          sheet.__ag_css_text = sheetNext;
          changed = true;
        } catch (e) {
          // Fall back to a <style> element if the Constructable Stylesheet rejects a rule.
          try { sheet.replaceSync(''); } catch (err) {}
          sheet.__ag_css_text = '';
          sheet.__ag_css_key = '';
          removeImportFallbackEl(slotId);
          useFallbackEl = true;
        }
      }
      if (!useFallbackEl) {
        if (fbEl && fbEl.tagName === 'STYLE' && fbEl.hasAttribute('data-ag-fallback-slot')) {
          try { fbEl.remove(); } catch (e) {}
          changed = true;
        }
        if (importsNext) {
          const impId = importFallbackSlotId(slotId);
          let impEl = document.getElementById(impId);
          if (!impEl) {
            impEl = document.createElement('style');
            impEl.id = impId;
          }
          impEl.setAttribute('data-ag-fallback-slot', '1');
          insertFallbackStyleEl(impEl, slotId);
          if (impEl.textContent !== importsNext) {
            impEl.textContent = importsNext;
            changed = true;
          }
        } else if (removeImportFallbackEl(slotId)) {
          changed = true;
        }
        if (cacheKey !== undefined) sheet.__ag_css_key = cacheKey;
        return changed;
      }
    }
    removeImportFallbackEl(slotId);
    let el = document.getElementById(slotId);
    if (!el) {
      el = document.createElement('style');
      el.id = slotId;
    }
    if (USE_ADOPTED_SHEETS) el.setAttribute('data-ag-fallback-slot', '1');
    insertFallbackStyleEl(el, slotId);
    if (cacheKey !== undefined && el.__ag_css_key === cacheKey) return false;
    let changed = false;
    if (el.textContent !== next) {
      el.textContent = next;
      changed = true;
    }
    if (cacheKey !== undefined) el.__ag_css_key = cacheKey;
    return changed;
  }

  function clearStyleSlot(slotId) {
    if (USE_ADOPTED_SHEETS) {
      const store = window.__ag_style_sheets;
      const sheet = store && store[slotId];
      if (sheet && sheet instanceof CSSStyleSheet) {
        if (sheet.__ag_css_text !== '') {
          try { sheet.replaceSync(''); } catch (e) {}
          sheet.__ag_css_text = '';
        }
        sheet.__ag_css_key = '';
      }
    }
    removeImportFallbackEl(slotId);
    const el = document.getElementById(slotId);
    if (el && el.tagName === 'STYLE') {
      try { el.remove(); } catch (e) {}
    }
  }

  function clearAllStyleSlots() {
    if (USE_ADOPTED_SHEETS) {
      const store = window.__ag_style_sheets;
      const owned = new Set();
      if (store && typeof store === 'object') {
        for (let i = 0; i < ORDERED_STYLE_IDS.length; i++) {
          const s = store[ORDERED_STYLE_IDS[i]];
          if (s && s instanceof CSSStyleSheet) {
            owned.add(s);
            try { s.replaceSync(''); } catch (e) {}
            s.__ag_css_text = '';
            s.__ag_css_key = '';
          }
        }
      }
      const cur = document.adoptedStyleSheets;
      const kept = [];
      let removed = false;
      for (let i = 0; i < cur.length; i++) {
        const s = cur[i];
        if (owned.has(s) || (s && s.__ag_slot_id)) {
          try { s.replaceSync(''); } catch (e) {}
          removed = true;
        } else {
          kept.push(s);
        }
      }
      if (removed) {
        document.adoptedStyleSheets = kept;
      }
      window.__ag_style_sheets = null;
    }
    for (let i = 0; i < ORDERED_STYLE_IDS.length; i++) {
      removeImportFallbackEl(ORDERED_STYLE_IDS[i]);
      const el = document.getElementById(ORDERED_STYLE_IDS[i]);
      if (el) {
        try { el.remove(); } catch (e) {}
      }
    }
  }

  let hasThemeVarChatFontSize = false;
  let hasTypoChatFontSize = false;

  function syncCustomFontSizeAttr() {
    if (hasThemeVarChatFontSize || hasTypoChatFontSize) {
      document.documentElement.setAttribute('data-ag-custom-font-size', 'true');
    } else {
      document.documentElement.removeAttribute('data-ag-custom-font-size');
    }
  }

  const TYPOGRAPHY_PRESETS = Object.freeze({
    theme: null,
    modern: {
      fontSans: "'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', system-ui, sans-serif",
      fontMono: "'SF Mono', 'Fira Code', Menlo, Monaco, ui-monospace, SFMono-Regular, 'PingFang SC', Consolas, monospace",
      chatFontSize: 15,
      codeFontSize: 13,
      lineHeight: 1.65
    },
    editorial: {
      fontSans: "'Source Han Serif SC', 'Noto Serif SC', 'Songti SC', 'STSong', 'LXGW WenKai', Georgia, 'Times New Roman', serif",
      fontMono: "'JetBrains Mono', 'Cascadia Code', 'SF Mono', Consolas, ui-monospace, monospace",
      chatFontSize: 16,
      codeFontSize: 13,
      lineHeight: 1.75
    },
    compact: {
      fontSans: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei UI', sans-serif",
      fontMono: "'JetBrains Mono', 'Cascadia Code', 'Fira Code', 'SF Mono', Consolas, ui-monospace, monospace",
      chatFontSize: 14,
      codeFontSize: 12,
      lineHeight: 1.52
    },
    comfort: {
      fontSans: "'PingFang SC', 'Microsoft YaHei UI', 'Hiragino Sans GB', 'Inter', -apple-system, system-ui, sans-serif",
      fontMono: "'Cascadia Code', 'JetBrains Mono', 'SF Mono', Consolas, ui-monospace, monospace",
      chatFontSize: 17,
      codeFontSize: 15,
      lineHeight: 1.78
    }
  });

  const FONT_STACK_FALLBACK_SANS = "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', system-ui, sans-serif";
  const FONT_STACK_FALLBACK_MONO = "'SF Mono', Consolas, ui-monospace, monospace";

  function buildFontStack(raw, kind) {
    const clean = String(raw || '').trim().replace(/[;{}\r\n\\<>]/g, '');
    if (!clean) return '';
    if (/url\s*\(|@import|expression\s*\(/i.test(clean)) return '';
    const fallback = kind === 'mono' ? FONT_STACK_FALLBACK_MONO : FONT_STACK_FALLBACK_SANS;
    if (clean.indexOf(',') !== -1) {
      return `${clean}, ${fallback}`;
    }
    const quoted = /^['"].*['"]$/.test(clean) ? clean : `'${clean.replace(/'/g, '')}'`;
    return `${quoted}, ${fallback}`;
  }

  function applyTypographyConfig(rawCfg) {
    const cfg = rawCfg && typeof rawCfg === 'object' ? rawCfg : {};
    const presetKey = typeof cfg.preset === 'string' && Object.prototype.hasOwnProperty.call(TYPOGRAPHY_PRESETS, cfg.preset)
      ? cfg.preset
      : 'theme';
    const preset = TYPOGRAPHY_PRESETS[presetKey];

    const customSans = buildFontStack(cfg.fontSans, 'sans');
    const customMono = buildFontStack(cfg.fontMono, 'mono');
    const fontSans = customSans || (preset ? preset.fontSans : '');
    const fontMono = customMono || (preset ? preset.fontMono : '');

    const rawChat = Number(cfg.chatFontSize || 0);
    const chatSize = rawChat >= 12 && rawChat <= 22 ? Math.round(rawChat) : (preset ? preset.chatFontSize : 0);
    const rawCode = Number(cfg.codeFontSize || 0);
    const codeSize = rawCode >= 11 && rawCode <= 20 ? Math.round(rawCode) : (preset ? preset.codeFontSize : 0);
    const rawLH = Number(cfg.lineHeight || 0);
    const lineHeight = rawLH >= 1.3 && rawLH <= 2.0 ? Math.round(rawLH * 100) / 100 : (preset ? preset.lineHeight : 0);
    const density = cfg.uiDensity === 'compact' || cfg.uiDensity === 'comfortable' ? cfg.uiDensity : 'standard';

    const decls = [];
    if (fontSans) decls.push(`--ag-typo-font-sans: ${fontSans};`);
    if (fontMono) decls.push(`--ag-typo-font-mono: ${fontMono};`);
    if (chatSize > 0) decls.push(`--ag-typo-chat-font-size: ${chatSize}px;`);
    if (codeSize > 0) decls.push(`--ag-typo-code-font-size: ${codeSize}px;`);
    if (lineHeight > 0) decls.push(`--ag-typo-line-height: ${lineHeight};`);

    if (decls.length === 0) {
      clearStyleSlot('ag-typography-preset');
    } else {
      setStyleSlot('ag-typography-preset', `:root, html[data-ag-theme] { ${decls.join(' ')} }`);
    }

    if (presetKey !== 'theme') {
      document.documentElement.setAttribute('data-ag-typography-preset', presetKey);
    } else {
      document.documentElement.removeAttribute('data-ag-typography-preset');
    }

    hasTypoChatFontSize = chatSize > 0;
    syncCustomFontSizeAttr();

    if (codeSize > 0) {
      document.documentElement.setAttribute('data-ag-custom-code-font-size', 'true');
    } else {
      document.documentElement.removeAttribute('data-ag-custom-code-font-size');
    }
    if (lineHeight > 0) {
      document.documentElement.setAttribute('data-ag-custom-line-height', 'true');
    } else {
      document.documentElement.removeAttribute('data-ag-custom-line-height');
    }
    if (density !== 'standard') {
      document.documentElement.setAttribute('data-ag-ui-density', density);
    } else {
      document.documentElement.removeAttribute('data-ag-ui-density');
    }
  }
  window.__ag_apply_typography = applyTypographyConfig;

  function applyThemeVars(varsObj) {
    const keys = Object.keys(varsObj || {});
    const decls = [];

    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = varsObj[k];
      if (!k.startsWith('--') || v === null || v === undefined || String(v).trim() === '') continue;
      const cleanVal = String(v).trim().replace(/[;{}]/g, '');
      decls.push(`${k}: ${cleanVal} !important;`);
    }

    if (decls.length === 0) {
      clearStyleSlot('ag-user-theme-vars');
    } else {
      const selectors = [
        ':root',
        'html[data-ag-os]',
        'html[data-ag-os]:is([data-ag-os], [data-ag-theme][data-ag-wallpaper][data-ag-page-type][data-ag-theme-mode])',
        'html[data-ag-os]:is([data-ag-os], [data-ag-theme][data-ag-theme-mode]) body:is(body, [data-agy-theme][data-newux-theme="onyx"]:not(.dark):not(.theme-dark))',
        'html[data-ag-os][data-ag-theme] body[data-agy-theme][data-newux-theme="onyx"]:not(.dark):not(.theme-dark)',
        'html[data-ag-os][data-ag-theme][data-ag-theme-mode="light"] body[data-agy-theme][data-newux-theme="onyx"]:not(.dark):not(.theme-dark)',
        'html[data-ag-os][data-ag-theme] body[data-agy-theme][data-newux-theme="onyx"].dark',
        'html[data-ag-os][data-ag-theme] body[data-agy-theme][data-newux-theme="onyx"].theme-dark',
        'html[data-ag-os][data-ag-theme][data-ag-theme-mode="dark"] body[data-agy-theme][data-newux-theme="onyx"]',
        'html[data-ag-os][data-ag-theme][data-ag-theme-mode="dark"] body[data-agy-theme][data-newux-theme="onyx"].dark',
        'html[data-ag-os][data-ag-theme][data-ag-theme-mode="dark"] body[data-agy-theme][data-newux-theme="onyx"].theme-dark'
      ].join(', ');
      setStyleSlot('ag-user-theme-vars', `${selectors} { ${decls.join(' ')} }`);
    }

    hasThemeVarChatFontSize = Boolean(varsObj && varsObj['--ag-chat-font-size']);
    syncCustomFontSizeAttr();
  }

  function releaseGlobalMediaCaches() {
    if (window.__agBlobUrls && typeof window.__agBlobUrls.forEach === 'function') {
      try { window.__agBlobUrls.forEach((u) => revokeMediaBlobUrl(u)); } catch (e) {}
      try { window.__agBlobUrls.clear(); } catch (e) {}
    }
    window.__agBlobUrls = null;

    invalidateThemeMediaCaches();
    window.__agSceneArtStore = null;
    window.__agSceneBuildCache = null;

    runHookDisposers();
  }

  function parseThemeModeToken(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return null;
    if (s === 'dark' || /(?:^|[-_\s])dark(?:$|[-_\s])/.test(s)) return 'dark';
    if (s === 'light' || /(?:^|[-_\s])light(?:$|[-_\s])/.test(s)) return 'light';
    return null;
  }

  function hasDarkClass(el) {
    return Boolean(
      el &&
        el.classList &&
        (el.classList.contains('dark') || el.classList.contains('theme-dark') || el.classList.contains('dark-theme'))
    );
  }

  function hasLightClass(el) {
    return Boolean(
      el &&
        el.classList &&
        (el.classList.contains('theme-light') || el.classList.contains('light-theme') || el.classList.contains('light'))
    );
  }

  function readColorScheme(el) {
    const cs = String((el && el.style && el.style.colorScheme) || '').trim().toLowerCase();
    if (cs === 'dark' || cs === 'light') return cs;
    return null;
  }

  function readStoredThemeMode() {
    try {
      const raw =
        typeof Storage !== 'undefined' && Storage.prototype && typeof Storage.prototype.getItem === 'function'
          ? Storage.prototype.getItem.call(localStorage, 'theme-mode')
          : typeof localStorage !== 'undefined'
          ? localStorage.getItem('theme-mode')
          : null;
      return typeof raw === 'string' ? raw.trim().toLowerCase() : null;
    } catch (e) {
      return null;
    }
  }

  function prefersDarkScheme() {
    try {
      return Boolean(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    } catch (e) {
      return false;
    }
  }

  // Unified host Light/Dark detector shared by 00-head.js, 20-theme-sync.js, and 50-telemetry-ui.js.
  function detectExplicitHostThemeMode(opts) {
    const rootEl = document.documentElement;
    const bodyEl = document.body;
    const preferAgAttr = Boolean(opts && opts.preferAgAttr);

    if (IS_SWARM_PLUGIN_FRAME) {
      const hostMode = window.__ag_host_theme_mode;
      if (hostMode === 'dark' || hostMode === 'light') return hostMode;
      if (hasDarkClass(bodyEl) || hasDarkClass(rootEl)) return 'dark';
      if (hasLightClass(bodyEl) || hasLightClass(rootEl)) return 'light';
      if (bodyEl && typeof bodyEl.getAttribute === 'function') {
        const bMode = parseThemeModeToken(bodyEl.getAttribute('data-theme')) || parseThemeModeToken(bodyEl.getAttribute('data-agy-theme'));
        if (bMode) return bMode;
      }
      if (rootEl && typeof rootEl.getAttribute === 'function') {
        const rMode = parseThemeModeToken(rootEl.getAttribute('data-theme'));
        if (rMode) return rMode;
      }
      const cs = readColorScheme(bodyEl) || readColorScheme(rootEl);
      if (cs) return cs;
      return prefersDarkScheme() ? 'dark' : 'light';
    }

    if (preferAgAttr && rootEl && typeof rootEl.getAttribute === 'function') {
      const agMode = rootEl.getAttribute('data-ag-theme-mode');
      if (agMode === 'dark' || agMode === 'light') return agMode;
    }

    if (hasDarkClass(bodyEl)) return 'dark';
    if (hasLightClass(bodyEl)) return 'light';
    if (bodyEl && typeof bodyEl.getAttribute === 'function') {
      const bodyTheme = parseThemeModeToken(bodyEl.getAttribute('data-theme'));
      if (bodyTheme) return bodyTheme;
      const bodyAgyPrism = parseThemeModeToken(bodyEl.getAttribute('data-agy-theme'));
      if (bodyAgyPrism) return bodyAgyPrism;
    }
    const bodyCs = readColorScheme(bodyEl);
    if (bodyCs) return bodyCs;

    if (hasDarkClass(rootEl)) return 'dark';
    if (hasLightClass(rootEl)) return 'light';
    if (rootEl && typeof rootEl.getAttribute === 'function') {
      const docTheme = parseThemeModeToken(rootEl.getAttribute('data-theme'));
      if (docTheme) return docTheme;
    }
    const docCs = readColorScheme(rootEl);
    if (docCs) return docCs;

    const stored = readStoredThemeMode();
    if (stored === 'light') return 'light';
    if (stored === 'dark') return 'dark';
    if (stored === 'system' || stored === 'auto') {
      return prefersDarkScheme() ? 'dark' : 'light';
    }

    // Tailwind light mode removes .dark without adding .light; when body already exists without any dark signal,
    // treat it as light instead of letting OS dark preference override explicit light Antigravity.
    if (bodyEl) return 'light';
    return null;
  }

  function detectHostThemeMode(opts) {
    const explicit = detectExplicitHostThemeMode(opts);
    if (explicit) return explicit;
    return prefersDarkScheme() ? 'dark' : 'light';
  }

  function teardownAll() {
    runRegisteredCleanups();
    unmountActiveThemeHook();
    if (window.__ag_theme_msg_fn) {
      try { window.removeEventListener('message', window.__ag_theme_msg_fn); } catch (e) {}
      window.__ag_theme_msg_fn = null;
    }
    clearAllStyleSlots();
    for (const id of [
      'ag-live-metrics-pill',
      'ag-side-metrics-pill',
      'ag-live-metrics-tooltip',
      'ag-pill-measure-host'
    ]) {
      const el = document.getElementById(id);
      if (el) el.remove();
    }
    document.querySelectorAll('.ag-live-metrics-pill').forEach((el) => el.remove());
    document.querySelectorAll('[data-ag-row-mode]').forEach((el) => el.removeAttribute('data-ag-row-mode'));
    document.querySelectorAll('svg[data-ag-icon]').forEach((el) => {
      try { el.removeAttribute('data-ag-icon'); } catch (e) {}
    });
    if (window.__ag_i18n_observer) {
      try { window.__ag_i18n_observer.disconnect(); } catch (e) {}
      window.__ag_i18n_observer = null;
    }
    if (window.__ag_icon_tagger_observer) {
      try { window.__ag_icon_tagger_observer.disconnect(); } catch (e) {}
      window.__ag_icon_tagger_observer = null;
    }
    if (window.__ag_icon_tagger_theme_fn) {
      try { window.removeEventListener('agyprism:theme-changed', window.__ag_icon_tagger_theme_fn); } catch (e) {}
      window.__ag_icon_tagger_theme_fn = null;
    }
    if (window.__ag_metrics_route_watcher) {
      try { clearInterval(window.__ag_metrics_route_watcher); } catch (e) {}
      window.__ag_metrics_route_watcher = null;
    }
    if (window.__ag_live_probe_timer) {
      try { clearInterval(window.__ag_live_probe_timer); } catch (e) {}
      window.__ag_live_probe_timer = null;
    }
    if (window.__ag_theme_mode_observer) {
      try { window.__ag_theme_mode_observer.disconnect(); } catch (e) {}
      window.__ag_theme_mode_observer = null;
    }
    if (!IS_SWARM_PLUGIN_FRAME && typeof document.querySelectorAll === 'function') {
      try {
        const mode = detectHostThemeMode();
        const payload = { type: 'agyprism:theme', theme: '', mode, nativeYield: false, css: '' };
        const frames = document.querySelectorAll('iframe[src^="plugin://agyprism--agyprism-"]');
        for (let i = 0; i < frames.length; i++) {
          if (frames[i] && frames[i].contentWindow && typeof frames[i].contentWindow.postMessage === 'function') {
            try { frames[i].contentWindow.postMessage(payload, '*'); } catch (e) {}
          }
        }
      } catch (e) {}
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('ag_telemetry_dock_mode');
        localStorage.removeItem('ag_telemetry_dock_scope');
      }
    } catch (e) {}
    if (typeof window.__ag_cleanup_skill_health === 'function') {
      try { window.__ag_cleanup_skill_health(); } catch (e) {}
    }
    releaseGlobalMediaCaches();
    window.__ag_hook_chunk_rev = 0;
    window.__ag_theme_hook_revs = null;
    window.__ag_hook_disposer_owners = null;
    window.__AGYPRISM_CTX__ = null;
    window.__AG_LIVE_SCENE_CORE__ = null;
    window.__ag_teardown_all = null;
    window.__ag_i18n_dict = null;
    window.__ag_pane_states = null;
    window.__ag_zoom_keydown_fn = null;
    window.__ag_sync_preset_fn = null;
    window.__ag_set_host_theme_mode = null;
    window.__ag_apply_theme = null;
    window.__ag_apply_scene_prefs = null;
    window.__ag_load_theme_chunk = null;
    window.__ag_update_dock = null;
    window.__ag_get_themes = null;
    window.__ag_get_theme_payload = null;
    window.__ag_theme_css = null;
    window.__ag_tag_icons = null;
    window.__ag_render_metrics = null;
    window.__ag_apply_prefs = null;
    window.__ag_on_route_change = null;
    window.__ag_emit_route_change = null;
    window.__ag_schedule_route_check = null;
    window.__ag_refresh_wait_ui = null;
    window.__ag_get_watched_cascade_ids = null;
    window.__ag_set_update_available = null;
    window.__ag_update_available = false;
    if (window.__ag_upd_badge_obs) {
      try { window.__ag_upd_badge_obs.disconnect(); } catch (e) {}
      window.__ag_upd_badge_obs = null;
    }
    if (window.__ag_upd_badge_timer) {
      clearTimeout(window.__ag_upd_badge_timer);
      window.__ag_upd_badge_timer = 0;
    }
    try {
      document.querySelectorAll('[data-ag-studio-entry]').forEach((el) => {
        try { el.removeAttribute('data-ag-studio-entry'); } catch (e) {}
      });
    } catch (e) {}
    window.__ag_last_metrics = null;
    window.__ag_metrics_by_cid = null;
    window.__ag_native_theme_active = false;
    window.__ag_backdrop_prefs = null;
    window.__ag_style_ready = false;
    window.__ag_body_ready = false;
    applyThemeVars({});
    applyTypographyConfig({});
    for (const attr of [
      'data-ag-theme',
      'data-ag-preset',
      'data-ag-theme-mode',
      'data-ag-native-theme',
      'data-ag-icon-pack',
      'data-ag-page-type',
      'data-ag-os',
      'data-ag-custom-font-size',
      'data-ag-custom-code-font-size',
      'data-ag-custom-line-height',
      'data-ag-typography-preset',
      'data-ag-ui-density',
      'data-ag-dynamic-bg',
      'data-ag-scene-res',
      'data-ag-scene-quality',
      'data-ag-wallpaper',
      'data-ag-canvas-stage',
      'data-ag-view',
      'data-ag-backdrop-style',
      'data-ag-clean-chat',
      'data-ag-chrome-blur',
      'data-ag-update-available',
      'data-ag-has-hole'
    ]) {
      document.documentElement.removeAttribute(attr);
    }
    for (const v of [
      '--ag-wallpaper', '--ag-wallpaper-chat', '--ag-wallpaper-ambient',
      '--ag-main-art-pos', '--ag-side-art-pos', '--ag-sidebar-art-pos',
      '--ag-veil-chrome', '--ag-veil-chrome-end', '--ag-veil-chrome-blur',
      '--ag-veil-chat-core', '--ag-veil-chat-edge', '--ag-veil-chat-m1', '--ag-veil-chat-m2',
      '--ag-veil-chat-feather', '--ag-veil-edge-reveal', '--ag-veil-side-panel', '--ag-veil-ambient-blur'
    ]) {
      document.documentElement.style.removeProperty(v);
    }
    try {
      document.querySelectorAll('[data-ag-chrome-veil="1"], [data-ag-main-backdrop="1"], [data-ag-side-backdrop="1"], canvas[data-ag-scene-bg="1"]').forEach((el) => el.remove());
    } catch (e) {}
    clearHookManagedVars();
    restoreAllTranslations(document.body);
    window.__ag_patch_version = PATCH_VERSION + '-disabled';
  }

  if (!ENABLED) {
    teardownAll();
    return;
  }

  window.__ag_teardown_all = teardownAll;

  // Ephemeral lease watchdog: self-heals UI back to native state if the sidecar stops permanently
  // (e.g. plugin disabled or uninstalled in Antigravity, including Windows TerminateProcess).
  if (boot.ephemeralLease === true && !IS_SWARM_PLUGIN_FRAME && typeof setInterval === 'function') {
    const LEASE_INTERVAL_MS = 5000;
    const LEASE_SLEEP_JUMP_MS = 10000;
    const LEASE_MAX_MISSES = 3;
    let leaseLastTick = Date.now();
    let leaseLastPingAt = 0;
    let leaseMissed = 0;
    window.__ag_lease_ack = leaseLastTick;
    window.__ag_lease_timer = setInterval(() => {
      const now = Date.now();
      const dt = now - leaseLastTick;
      leaseLastTick = now;
      if (document.hidden || (document.visibilityState && document.visibilityState !== 'visible')) {
        leaseMissed = 0;
        leaseLastPingAt = 0;
        return;
      }
      if (dt > LEASE_SLEEP_JUMP_MS) {
        leaseMissed = 0;
        leaseLastPingAt = now;
        try {
          if (typeof window.__agLeasePing === 'function') window.__agLeasePing('1');
        } catch (e) {}
        return;
      }
      if (leaseLastPingAt > 0) {
        const latestAck = Math.max(Number(window.__ag_lease_ack) || 0, Number(window.__ag_last_daemon_hb) || 0);
        if (latestAck >= leaseLastPingAt) {
          leaseMissed = 0;
        } else {
          leaseMissed += 1;
          if (leaseMissed >= LEASE_MAX_MISSES) {
            teardownAll();
            return;
          }
        }
      }
      leaseLastPingAt = now;
      try {
        if (typeof window.__agLeasePing === 'function') window.__agLeasePing('1');
      } catch (e) {}
    }, LEASE_INTERVAL_MS);
  }

  const nextCssText = CSS_TEXT || '/* AgyPrism active */';
  setStyleSlot('agyprism-style', nextCssText);
  window.__ag_style_ready = true;

  const detectedOs =
    boot.platform || (/Win/i.test(navigator.platform || '') ? 'win32' : /Mac/i.test(navigator.platform || '') ? 'darwin' : 'linux');
  document.documentElement.setAttribute('data-ag-os', detectedOs);
  if (IS_SWARM_PLUGIN_FRAME) {
    document.documentElement.setAttribute('data-ag-page-type', 'plugin');
  }
  if (MODULES.theme !== false) {
    applyTypographyConfig(boot.typography);
    applyThemeVars(THEME_VARS);
  } else {
    unmountActiveThemeHook();
    runHookDisposers();
    invalidateThemeMediaCaches();
    if (window.__ag_theme_msg_fn) {
      try { window.removeEventListener('message', window.__ag_theme_msg_fn); } catch (e) {}
      window.__ag_theme_msg_fn = null;
    }
    clearStyleSlot('ag-theme-tokens');
    clearStyleSlot('ag-theme-pack');
    window.__ag_native_theme_active = false;
    window.__ag_backdrop_prefs = null;
    applyThemeVars({});
    applyTypographyConfig({});
    for (const attr of ['data-ag-theme', 'data-ag-preset', 'data-ag-theme-mode', 'data-ag-native-theme', 'data-ag-icon-pack', 'data-ag-custom-font-size', 'data-ag-custom-code-font-size', 'data-ag-custom-line-height', 'data-ag-typography-preset', 'data-ag-ui-density', 'data-ag-dynamic-bg', 'data-ag-scene-res', 'data-ag-scene-quality', 'data-ag-wallpaper', 'data-ag-canvas-stage', 'data-ag-view', 'data-ag-backdrop-style', 'data-ag-clean-chat', 'data-ag-chrome-blur', 'data-ag-has-hole']) {
      document.documentElement.removeAttribute(attr);
    }
    for (const v of [
      '--ag-wallpaper', '--ag-wallpaper-chat', '--ag-wallpaper-ambient',
      '--ag-main-art-pos', '--ag-side-art-pos', '--ag-sidebar-art-pos',
      '--ag-veil-chrome', '--ag-veil-chrome-end', '--ag-veil-chrome-blur',
      '--ag-veil-chat-core', '--ag-veil-chat-edge', '--ag-veil-chat-m1', '--ag-veil-chat-m2',
      '--ag-veil-chat-feather', '--ag-veil-edge-reveal', '--ag-veil-side-panel', '--ag-veil-ambient-blur'
    ]) {
      document.documentElement.style.removeProperty(v);
    }
    try {
      document.querySelectorAll('[data-ag-chrome-veil="1"], [data-ag-main-backdrop="1"], [data-ag-side-backdrop="1"], canvas[data-ag-scene-bg="1"]').forEach((el) => el.remove());
    } catch (e) {}
  }

  if (MODULES.customCss && CUSTOM_CSS_TEXT.trim()) {
    setStyleSlot('ag-user-custom-style', CUSTOM_CSS_TEXT);
  } else {
    clearStyleSlot('ag-user-custom-style');
  }

  function ensureStylesAtEndOfHead() {
    if (USE_ADOPTED_SHEETS) {
      ensureAdoptedSheetSlots();
      return;
    }
    const h = document.head || document.getElementsByTagName('head')[0];
    if (!h) return;
    const base = document.getElementById('agyprism-style');
    if (!base) return;
    const present = [];
    let needsMove = base.parentNode !== h;
    for (let i = 0; i < ORDERED_STYLE_IDS.length; i++) {
      const el = document.getElementById(ORDERED_STYLE_IDS[i]);
      if (el) {
        present.push(el);
        if (el.parentNode !== h) needsMove = true;
      }
    }
    if (!needsMove) {
      let seenIdx = 0;
      let seenCount = 1;
      for (let sib = base.nextElementSibling; sib; sib = sib.nextElementSibling) {
        const orderPos = ORDERED_STYLE_IDS.indexOf(sib.id);
        if (orderPos !== -1) {
          if (orderPos <= seenIdx) {
            needsMove = true;
            break;
          }
          seenIdx = orderPos;
          seenCount++;
        } else if (sib.tagName === 'LINK' || sib.tagName === 'STYLE') {
          needsMove = true;
          break;
        }
      }
      if (!needsMove && seenCount !== present.length && base.nextElementSibling !== undefined) {
        needsMove = true;
      }
    }
    if (needsMove) {
      for (let i = 0; i < present.length; i++) {
        h.appendChild(present[i]);
      }
    }
  }
