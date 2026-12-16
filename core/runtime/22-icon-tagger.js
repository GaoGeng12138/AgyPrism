  // React-safe semantic SVG icon tagger: ONLY sets/removes `data-ag-icon` on <svg> elements.
  // Stable Lucide icons are matched directly in 25-icons.css; this tags semantic/context icons only.
  (() => {
    if (IS_SWARM_PLUGIN_FRAME) return;

    const ICON_ATTR = 'data-ag-icon';
    const FAST_SKIP_ANCESTOR =
      '[role="dialog"], [role="alertdialog"], [data-base-ui-portal], [data-radix-popper-content-wrapper], ' +
      '[data-markdown-root], .prose, .markdown, [data-testid="user-message-content"], ' +
      '[data-lexical-editor="true"], .monaco-editor, .monaco-diff-editor, .xterm, ' +
      '[role="menu"], [role="listbox"], [role="option"], [role="menuitem"], ' +
      '[data-popover-popup], [data-menu-popup], [data-select-popup], [data-hover-card-popup], ' +
      '.agy-overlay, .agy-fastpick, .quick-input-widget, [class*="bottom-full"], ' +
      '[data-ag-icon-ignore], [data-ag-scene-bg], [data-ag-probe="1"], ' +
      '#ag-live-metrics-pill, .ag-live-metrics-pill, #ag-live-metrics-tooltip, ' +
      '[data-testid*="tool-call"], [data-testid*="tool-card"], [data-testid*="diff-card"], ' +
      '[data-testid*="file-change"], [data-testid*="review-card"], [data-testid*="diff-viewer"]';

    const NEGATIVE_CLASS_RE =
      /\blucide-shield-(alert|off|x|ban|question|minus)\b|\blucide-pin-off\b|\blucide-folder-open\b|\blucide-(more|ellipsis)-vertical\b|\blucide-octagon-(alert|x)\b|\blucide-(triangle-alert|alert-triangle|alert-circle|circle-alert)\b/;
    const CHEVRON_CLASS_RE = /\blucide-chevron-(down|up)\b|\blucide-chevrons-up-down\b|\blucide-caret\b/;
    const CLEAR_NEG_RE = /\b(clear|reset|delete|archive|close|remove|show|hide)\b|清除|清空|重置|删除|归档|关闭|移除|显示|隐藏/;
    const inputBoxIdRaw = String(SELECTORS.inputBoxId || 'antigravity.agentSidePanelInputBox');

    if (window.__ag_icon_tagger_observer) {
      try { window.__ag_icon_tagger_observer.disconnect(); } catch (e) {}
      window.__ag_icon_tagger_observer = null;
    }
    if (window.__ag_icon_tagger_theme_fn) {
      try { window.removeEventListener('agyprism:theme-changed', window.__ag_icon_tagger_theme_fn); } catch (e) {}
      window.__ag_icon_tagger_theme_fn = null;
    }

    let classifiedSvgs = typeof WeakSet === 'function' ? new WeakSet() : null;
    let fastSkipCache = typeof WeakMap === 'function' ? new WeakMap() : null;

    const attrVal = (el, name) => (el && typeof el.getAttribute === 'function' ? String(el.getAttribute(name) || '').trim() : '');
    const isSvg = (n) => Boolean(n && (n.tagName === 'svg' || n.tagName === 'SVG'));
    function matchesSel(el, sel) {
      if (!el || typeof el.matches !== 'function') return false;
      try { return el.matches(sel); } catch (e) { return false; }
    }
    function getClass(el) {
      const c = attrVal(el, 'class');
      if (c) return c.toLowerCase();
      try { return el && el.className && typeof el.className.baseVal === 'string' ? el.className.baseVal.toLowerCase() : ''; } catch (e) { return ''; }
    }
    function clearAllIconTags() {
      try {
        if (document && typeof document.querySelectorAll === 'function') {
          document.querySelectorAll('svg[' + ICON_ATTR + ']').forEach((el) => { try { el.removeAttribute(ICON_ATTR); } catch (e) {} });
        }
      } catch (e) {}
      if (typeof WeakSet === 'function') classifiedSvgs = new WeakSet();
      if (typeof WeakMap === 'function') fastSkipCache = new WeakMap();
    }

    if (!ENABLED || MODULES.theme === false) {
      clearAllIconTags();
      window.__ag_tag_icons = null;
      return;
    }

    function shouldTagIcons(detail) {
      if ((detail && detail.nativeYield) || attrVal(document.documentElement, 'data-ag-native-theme') === 'active' || window.__ag_native_theme_active === true) return false;
      if (attrVal(document.documentElement, 'data-ag-icon-pack') === 'on') return true;
      if (detail && detail.manifest && typeof detail.manifest.hasIconPack === 'boolean') {
        return detail.manifest.hasIconPack;
      }
      const themeId = (detail && typeof detail.theme === 'string' && detail.theme.trim()) || attrVal(document.documentElement, 'data-ag-theme') || DEFAULT_THEME;
      if (!themeId) return false;
      if (Array.isArray(THEMES)) {
        for (let i = 0; i < THEMES.length; i++) {
          if (THEMES[i] && THEMES[i].id === themeId && typeof THEMES[i].hasIconPack === 'boolean') {
            return THEMES[i].hasIconPack;
          }
        }
      }
      const craft = (THEME_CRAFT_CSS && THEME_CRAFT_CSS[themeId]) || '';
      return craft.indexOf(ICON_ATTR) !== -1 || craft.indexOf('--ag-ico-') !== -1;
    }

    function gatherMeta(el) {
      if (!el) return '';
      const aria = attrVal(el, 'data-ag-orig-aria-label') || attrVal(el, 'aria-label');
      const title = attrVal(el, 'data-ag-orig-title') || attrVal(el, 'title');
      return [attrVal(el, 'data-testid'), attrVal(el, 'href'), aria, title].filter(Boolean).join(' ').toLowerCase();
    }
    function getCompactText(el) {
      if (!el || typeof el.textContent !== 'string') return '';
      const raw = el.textContent.replace(/\s+/g, ' ').trim();
      return raw.length <= 48 ? raw : '';
    }
    function isHiddenNode(el, checkAria) {
      if (!el) return false;
      if (typeof el.hasAttribute === 'function' && el.hasAttribute('hidden')) return true;
      if (checkAria && attrVal(el, 'aria-hidden') === 'true') return true;
      const c = getClass(el);
      return /(?:^|\s)opacity-0(?:\s|$)/.test(c) && !/(?:^|\s)opacity-100(?:\s|$)/.test(c);
    }
    function isHiddenInHost(svg, host) {
      if (isHiddenNode(svg, false)) return true;
      for (let cur = svg.parentElement || svg.parentNode; cur && cur !== host; cur = cur.parentElement || cur.parentNode) {
        if ((cur.nodeType === undefined || cur.nodeType === 1) && isHiddenNode(cur, true)) return true;
      }
      return false;
    }
    function isPrimaryButtonSvg(svg, host) {
      if (!host || typeof host.querySelectorAll !== 'function') return true;
      if (isHiddenInHost(svg, host)) return false;
      const svgs = host.querySelectorAll('svg');
      if (!svgs || svgs.length <= 1) return true;
      for (let i = 0; i < svgs.length; i++) {
        if (isHiddenInHost(svgs[i], host) || CHEVRON_CLASS_RE.test(getClass(svgs[i]))) continue;
        return svgs[i] === svg;
      }
      return false;
    }
    function isHeroLogoSvg(svg, homeRoot, cls) {
      if (/\blucide\b|\blucide-|\banimate-spin\b/.test(cls) || /\b(?:w|h|size)-(?:[1-6]|3\.5|4\.5|5\.5)\b/.test(cls)) return false;
      let depth = 0, hasWrapperText = false;
      for (let cur = svg.parentElement || svg.parentNode; cur && cur !== homeRoot; cur = cur.parentElement || cur.parentNode) {
        if (cur.nodeType !== undefined && cur.nodeType !== 1) continue;
        depth++;
        const tag = (cur.tagName || '').toUpperCase();
        if (tag === 'P' || tag === 'LI' || tag === 'TABLE' || tag === 'FORM') return false;
        if (matchesSel(cur, '[role="alert"], [role="status"], [role="banner"], .agy-card, [data-testid*="tip"], [data-testid*="banner"], [data-testid*="card"], [data-testid*="alert"], [data-testid*="warning"]')) return false;
        if (typeof cur.textContent === 'string' && cur.textContent.trim().length > 0) hasWrapperText = true;
      }
      const wAttr = parseFloat(attrVal(svg, 'width')), hAttr = parseFloat(attrVal(svg, 'height'));
      const hasAttrDims = !isNaN(wAttr) && !isNaN(hAttr) && wAttr > 0 && hAttr > 0;
      if (hasAttrDims && (Math.max(wAttr, hAttr) < 28 || Math.max(wAttr, hAttr) > 260)) return false;
      if (attrVal(homeRoot, 'data-testid') === 'home-greeting') return depth <= 2;
      if (/\b(logo|brand|emblem|antigravity|hero)\b/.test(gatherMeta(svg) + ' ' + cls)) return true;
      return depth <= 2 && !hasWrapperText && (hasAttrDims || /\b(?:w|h|size)-(?:[89]|1[0-9]|2[0-4])\b/.test(cls));
    }

    const isAlertShield = (cls, meta, txt) =>
      /(?:^|\s)text-(?:destructive|red|amber|orange|yellow|rose|warning|error)\b/.test(cls) ||
      /\b(turbo|alert|warn|warning|danger|unrestricted|bypass|yolo|full access|allow all|no confirmation|disabled?|off|unsafe|risk)\b|全自动放行|全自动|无限制|全部允许|跳过审批|警告|危险|已关闭/.test((meta + ' ' + txt).toLowerCase());
    const isRemote = (cls, meta, txt) =>
      /\blucide-(cloud|globe|server|network|container|wifi)\b/.test(cls) ||
      /\b(remote|ssh|cloud|devbox|sandbox|container|codespace)\b|远程|云端/.test((meta + ' ' + txt).toLowerCase());
    const isUnpin = (meta, txt) => /\bunpin\b|取消置顶|取消固定/.test((meta + ' ' + txt).toLowerCase());
    function isMoreMeta(meta, txt, allowActions) {
      if (!meta || CLEAR_NEG_RE.test(meta)) return false;
      const lowTxt = (txt || '').toLowerCase();
      if (lowTxt && CLEAR_NEG_RE.test(lowTxt)) return false;
      if (/\b(load more|view more|see more|read more)\b|加载更多|查看更多|展开更多|再显示/.test(meta + ' ' + lowTxt)) return false;
      return allowActions ? /\b(more|options|menu|actions|overflow)\b|更多/.test(meta) : /\b(more|options|menu|overflow)\b|更多/.test(meta);
    }

    function classifySvg(svg) {
      if (!svg || typeof svg.closest !== 'function') return '';
      const cls = getClass(svg);
      if (/\banimate-spin\b|\blucide-loader(?:-2|-circle)?\b/.test(cls)) return '';
      let host = null, homeRoot = null, inComposer = false, inSidebar = false, inConvRow = false, inHeader = false;
      for (let cur = svg, depth = 0; cur && depth < 64; cur = cur.parentElement || cur.parentNode, depth++) {
        if (cur.nodeType !== undefined && cur.nodeType !== 1) continue;
        if (fastSkipCache && fastSkipCache.get(cur) === true) return '';
        if (matchesSel(cur, FAST_SKIP_ANCESTOR)) {
          if (fastSkipCache && cur.isConnected !== false) { fastSkipCache.set(cur, true); if (svg.isConnected !== false) fastSkipCache.set(svg, true); }
          return '';
        }
        const tag = (cur.tagName || '').toUpperCase(), cid = cur.id || attrVal(cur, 'id'), role = attrVal(cur, 'role'), tid = attrVal(cur, 'data-testid');
        if (!host && (tag === 'BUTTON' || tag === 'A' || role === 'button')) host = cur;
        if (!homeRoot && (tid === 'home-greeting' || tid === 'home-splash-content')) homeRoot = cur;
        if (!inComposer && (cid === inputBoxIdRaw || tid === 'side-question-tab-composer')) inComposer = true;
        if (!inSidebar && (tag === 'ASIDE' || tid === 'sidebar' || (cur.classList ? cur.classList.contains('bg-sidebar') : matchesSel(cur, '.bg-sidebar')))) inSidebar = true;
        if (!inConvRow && (tid === 'conversation-row-sidebar' || tid === 'conversation-row-history')) inConvRow = true;
        if (!inHeader && (tag === 'HEADER' || tag === 'NAV' || role === 'toolbar' || tid === 'titlebar' || tid === 'top-bar')) inHeader = true;
      }
      if (homeRoot && !host && !inComposer) return isHeroLogoSvg(svg, homeRoot, cls) ? 'hero-logo' : '';
      if (CHEVRON_CLASS_RE.test(cls) || NEGATIVE_CLASS_RE.test(cls) || !host || !isPrimaryButtonSvg(svg, host)) return '';
      if (matchesSel(host, '[data-testid="voice-live-pill"]') && !matchesSel(host, 'button[data-testid="send-button"], .agy-send-button')) return '';

      const meta = (gatherMeta(svg) + ' ' + gatherMeta(host)).trim(), txt = getCompactText(host);
      if (/\bagyprism\b|\/studio(?:$|[/?#])|主题工坊/i.test(meta + ' ' + txt) || /agyprism/i.test(attrVal(host, 'data-sidecar-id'))) return 'studio';
      if (inConvRow) {
        if (!isUnpin(meta, txt) && (/\blucide-pin\b/.test(cls) || (!CLEAR_NEG_RE.test(meta) && /\bpin\b|置顶|固定/.test(meta)))) return 'pin';
        if (/\blucide-ellipsis\b|\blucide-more-horizontal\b/.test(cls) || isMoreMeta(meta, txt, true)) return 'more';
        return '';
      }
      if (inComposer) {
        if (matchesSel(host, 'button[data-testid="send-button"], .agy-send-button')) return 'send';
        if (/\blucide-circle-stop\b|\blucide-square-stop\b/.test(cls) || matchesSel(host, 'button[data-testid="input-cancel-button"], button[data-testid="stop-button"], [data-testid="cancel-button"]') || (!/\blucide-octagon\b/.test(cls) && /\b(cancel|stop|abort)\b|取消|停止/.test(meta))) return 'stop';
        if (!isRemote(cls, meta, txt) && (/\blucide-laptop\b|\blucide-monitor\b|\blucide-computer\b/.test(cls) || matchesSel(host, '[data-testid="location-selector-trigger"]') || /\blocation-selector\b|this computer|本机/.test(meta) || /^(本机|local|this computer)$/i.test(txt))) return 'local';
        if (!isAlertShield(cls + ' ' + getClass(host), meta, txt) && (/\blucide-shield\b|\blucide-shield-check\b/.test(cls) || matchesSel(host, '[data-testid="permissions-selector-trigger"], [data-testid="permissions-preset-option-default"]') || /\b(?:permission|shield)\b|自动判断|敏感确认|严格模式|审批|权限/.test(meta) || /^(?:自动判断|自动|敏感确认|严格模式|严格|auto|auto-approve|strict|ask|审批)(?:\s*\((?:auto|default|strict|ask|preview|auto preview)\))?$/i.test(txt))) return 'shield';
        return '';
      }
      if (inSidebar) {
        if (/\blucide-clock\b|\blucide-timer\b|\blucide-alarm-clock\b|\blucide-workflow\b/.test(cls) || matchesSel(host, 'a[href="/automations"]') || /\bautomation/.test(meta) || /^(自动化任务|自动化|automations?)$/i.test(txt)) return 'automation';
        if (/\blucide-sparkles\b|\blucide-wand-sparkles\b|\blucide-puzzle\b|\blucide-blocks\b/.test(cls) || matchesSel(host, 'a[href="/customizations"], a[href="/skills"], a[href="/plugins"]') || /\b(customization|skill|plugin)/.test(meta) || /^(技能与自定义|扩展插件|插件市场|插件|customizations?|skills?|plugins?)$/i.test(txt)) return 'skills';
      }
      if (matchesSel(host, '[data-testid="settings-button"], a[href="/settings"]') || (!CLEAR_NEG_RE.test(meta) && (/\bsettings\b|系统设置/.test(meta) || txt === '系统设置' || txt === 'Settings'))) return 'settings';
      if (!CLEAR_NEG_RE.test(meta) && !isUnpin(meta, txt) && (/\blucide-pin\b/.test(cls) || /\bpin\b|置顶|固定/.test(meta))) return 'pin';
      if ((inSidebar || inHeader) && isMoreMeta(meta, txt, false)) return 'more';
      return '';
    }

    function hasFastSkip(el, batchSafe) {
      if (!el || typeof el.closest !== 'function') return false;
      if (fastSkipCache) {
        if (fastSkipCache.get(el) === true) return true;
        if (el.parentElement && fastSkipCache.get(el.parentElement) === true) { if (el.isConnected !== false) fastSkipCache.set(el, true); return true; }
      }
      if (batchSafe && batchSafe.has(el)) return false;
      try {
        const hit = el.closest(FAST_SKIP_ANCESTOR);
        if (hit) { if (fastSkipCache && el.isConnected !== false) { fastSkipCache.set(el, true); fastSkipCache.set(hit, true); } return true; }
        if (batchSafe) batchSafe.add(el);
      } catch (e) {}
      return false;
    }

    function tagSingleSvg(svg, force) {
      if (!svg) return;
      if (force) { if (classifiedSvgs) classifiedSvgs.delete(svg); }
      else if (classifiedSvgs && classifiedSvgs.has(svg)) return;
      const next = classifySvg(svg), prev = attrVal(svg, ICON_ATTR);
      if (next) { if (prev !== next) { try { svg.setAttribute(ICON_ATTR, next); } catch (e) {} } }
      else if (prev) { try { svg.removeAttribute(ICON_ATTR); } catch (e) {} }
      if (classifiedSvgs) classifiedSvgs.add(svg);
    }

    function scanIcons(root, force) {
      const forceRescan = force !== false;
      try {
        if (isSvg(root)) { tagSingleSvg(root, forceRescan); return; }
        const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
        if (!scope || typeof scope.querySelectorAll !== 'function') return;
        const svgs = scope.querySelectorAll('svg');
        for (let i = 0; i < svgs.length; i++) tagSingleSvg(svgs[i], forceRescan);
      } catch (e) {}
    }

    let dirtyRoots = new Set(), rafId = 0, timerId = 0, disposed = false, taggerActive = false;
    function cancelFlush() {
      if (rafId && typeof cancelAnimationFrame === 'function') { try { cancelAnimationFrame(rafId); } catch (e) {} rafId = 0; }
      if (timerId) { try { clearTimeout(timerId); } catch (e) {} timerId = 0; }
    }
    function flushDirtyRoots() {
      rafId = 0; timerId = 0;
      if (disposed || !taggerActive || dirtyRoots.size === 0) return;
      const rootSet = dirtyRoots; dirtyRoots = new Set();
      const batchSafe = new Set();
      rootSet.forEach((r) => {
        if (!r || r.isConnected === false) return;
        for (let p = r.parentNode; p; p = p.parentNode) if (rootSet.has(p) || (fastSkipCache && fastSkipCache.get(p) === true)) return;
        if (hasFastSkip(r, batchSafe)) return;
        if (isSvg(r)) tagSingleSvg(r, false);
        else if (typeof r.querySelectorAll === 'function') scanIcons(r, false);
      });
    }
    function scheduleFlush() {
      if (disposed || !taggerActive || rafId || timerId) return;
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(flushDirtyRoots);
      } else {
        timerId = setTimeout(flushDirtyRoots, 16);
      }
    }
    function stopObserver() {
      dirtyRoots.clear(); cancelFlush();
      if (window.__ag_icon_tagger_observer) { try { window.__ag_icon_tagger_observer.disconnect(); } catch (e) {} window.__ag_icon_tagger_observer = null; }
    }
    function queueHostSvgs(hostEl) {
      if (!hostEl || typeof hostEl.querySelectorAll !== 'function') return false;
      const svgs = hostEl.querySelectorAll('svg');
      if (!svgs || svgs.length === 0) return false;
      for (let i = 0; i < svgs.length; i++) {
        if (classifiedSvgs) classifiedSvgs.delete(svgs[i]);
        dirtyRoots.add(svgs[i]);
      }
      return true;
    }
    function startObserver() {
      if (disposed || !taggerActive || !document.body || typeof MutationObserver !== 'function' || window.__ag_icon_tagger_observer) return;
      try {
        const obs = new MutationObserver((records) => {
          if (disposed || !taggerActive) return;
          let queued = false;
          const batchSafe = new Set();
          for (let i = 0; i < records.length; i++) {
            const rec = records[i];
            if (!rec) continue;
            if (rec.type === 'attributes') {
              const target = rec.target;
              if (!target || target.nodeType !== 1 || hasFastSkip(target, batchSafe)) continue;
              if (isSvg(target)) {
                if (classifiedSvgs) classifiedSvgs.delete(target);
                dirtyRoots.add(target);
                queued = true;
                continue;
              }
              const tag = (target.tagName || '').toUpperCase();
              const isHost = tag === 'BUTTON' || tag === 'A' || attrVal(target, 'role') === 'button';
              let hostEl = isHost ? target : null;
              if (!hostEl && rec.attributeName === 'class' && typeof target.closest === 'function') {
                const parentHost = target.closest('button, a, [role="button"]');
                if (parentHost && !hasFastSkip(parentHost, batchSafe)) hostEl = parentHost;
              }
              if (hostEl && queueHostSvgs(hostEl)) queued = true;
              continue;
            }
            if (rec.type !== 'childList') continue;
            const target = rec.target;
            if (target && target.nodeType === 1 && hasFastSkip(target, batchSafe)) continue;
            if (target && target.nodeType === 1) {
              const tag = (target.tagName || '').toUpperCase();
              const hostEl =
                tag === 'BUTTON' || tag === 'A' || attrVal(target, 'role') === 'button'
                  ? target
                  : typeof target.closest === 'function'
                  ? target.closest('button, a, [role="button"]')
                  : null;
              if (hostEl && !hasFastSkip(hostEl, batchSafe) && queueHostSvgs(hostEl)) {
                queued = true;
              }
            }
            if (!rec.addedNodes || rec.addedNodes.length === 0) continue;
            for (let j = 0; j < rec.addedNodes.length; j++) {
              const node = rec.addedNodes[j];
              if (!node || node.nodeType !== 1 || !node.tagName) continue;
              if (matchesSel(node, FAST_SKIP_ANCESTOR)) { if (fastSkipCache && node.isConnected !== false) fastSkipCache.set(node, true); continue; }
              if (isSvg(node)) { if (classifiedSvgs) classifiedSvgs.delete(node); dirtyRoots.add(node); queued = true; }
              else if ((!node.children || node.children.length > 0) && typeof node.querySelector === 'function' && node.querySelector('svg')) { dirtyRoots.add(node); queued = true; }
            }
          }
          if (queued) scheduleFlush();
        });
        obs.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'aria-label', 'title', 'data-testid']
        });
        window.__ag_icon_tagger_observer = obs;
      } catch (e) {}
    }

    function stopTagging() { taggerActive = false; stopObserver(); clearAllIconTags(); }
    function syncTaggerLifecycle(detail) {
      if (disposed) return;
      if (!shouldTagIcons(detail)) { stopTagging(); return; }
      if (!document.body || taggerActive) return;
      taggerActive = true;
      scanIcons(document, true);
      startObserver();
    }

    window.__ag_tag_icons = (root, force) => { if (disposed || !shouldTagIcons()) { stopTagging(); return; } scanIcons(root, force); };
    const onThemeChanged = (ev) => syncTaggerLifecycle(ev && ev.detail);
    if (typeof window.addEventListener === 'function') {
      window.__ag_icon_tagger_theme_fn = onThemeChanged;
      window.addEventListener('agyprism:theme-changed', onThemeChanged);
    }
    let onIconDcl = null;
    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(() => {
        disposed = true; taggerActive = false; stopObserver();
        if (onIconDcl && typeof window.removeEventListener === 'function') {
          try { window.removeEventListener('DOMContentLoaded', onIconDcl); } catch (e) {}
          onIconDcl = null;
        }
        if (window.__ag_icon_tagger_theme_fn === onThemeChanged) {
          try { window.removeEventListener('agyprism:theme-changed', onThemeChanged); } catch (e) {}
          window.__ag_icon_tagger_theme_fn = null;
        }
        window.__ag_tag_icons = null;
        clearAllIconTags();
      });
    }
    if (document.body) syncTaggerLifecycle();
    else if (typeof window.addEventListener === 'function') {
      onIconDcl = () => { onIconDcl = null; if (!disposed) syncTaggerLifecycle(); };
      window.addEventListener('DOMContentLoaded', onIconDcl, { once: true });
    }
  })();
