  // 工作台增强模块：长对话提问大纲导航、快捷提示词胶囊、隐私脱敏模式与自动切换主题
  (function initWorkbenchExtras() {
    if (typeof IS_SWARM_PLUGIN_FRAME !== 'undefined' && IS_SWARM_PLUGIN_FRAME) return;

    if (typeof window.__ag_cleanup_workbench_extras === 'function') {
      try { window.__ag_cleanup_workbench_extras(); } catch (e) {}
    }

    const OUTLINE_ID = 'ag-outline-rail';
    const PALETTE_ID = 'ag-prompt-palette';
    const TOAST_ID = 'ag-workbench-toast';

    let privacyMode = Boolean(boot && boot.privacyMode);
    let taskNotifySound = !boot || boot.taskNotifySound !== false;
    let autoThemeCfg = boot && boot.autoTheme && typeof boot.autoTheme === 'object' ? boot.autoTheme : {};
    let promptList = Array.isArray(boot && boot.prompts) ? boot.prompts : [];

    window.__ag_task_notify_sound = taskNotifySound;

    let outlineTimer = null;
    let outlineObserver = null;
    let outlineItems = [];
    let outlineSig = '';
    let autoThemeTimer = null;
    let lastAutoThemeApplied = '';
    let toastTimer = null;

    let paletteSelectedIdx = 0;
    let paletteFiltered = [];
    let paletteAnchorEl = null;
    let paletteTriggeredByPrefix = false;

    function escapeHtml(raw) {
      return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function showWorkbenchToast(msg) {
      if (!document.body || !msg) return;
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      let el = document.getElementById(TOAST_ID);
      if (!el) {
        el = document.createElement('div');
        el.id = TOAST_ID;
        el.className = 'ag-mq-toast';
        el.setAttribute('data-ag-no-i18n', '1');
        document.body.appendChild(el);
      }
      el.textContent = msg;
      toastTimer = setTimeout(() => {
        toastTimer = null;
        const cur = document.getElementById(TOAST_ID);
        if (cur) cur.remove();
      }, 2400);
    }

    // 1. 隐私脱敏模式
    function applyPrivacyMode(on, silent) {
      privacyMode = Boolean(on);
      try {
        if (privacyMode) {
          document.documentElement.setAttribute('data-ag-privacy', '1');
        } else {
          document.documentElement.removeAttribute('data-ag-privacy');
        }
      } catch (e) {}
      if (!silent) {
        showWorkbenchToast(privacyMode ? '已开启隐私脱敏模式 (Alt+Shift+P)' : '已关闭隐私脱敏模式');
      }
    }
    applyPrivacyMode(privacyMode, true);

    // 2. 长对话提问大纲导航
    function isOutlineEnabled() {
      return typeof MODULES === 'object' && MODULES ? MODULES.outline !== false : true;
    }

    function removeOutlineRail() {
      const el = document.getElementById(OUTLINE_ID);
      if (el) el.remove();
      outlineItems = [];
      outlineSig = '';
    }

    function collectUserTurns() {
      const nodes = document.querySelectorAll('[data-testid="user-message-content"], .agy-user-bubble');
      const items = [];
      const seen = new Set();
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (!node || !node.isConnected) continue;
        // 避免嵌套匹配导致重复计数
        if (node.closest && node.parentElement && node.parentElement.closest('[data-testid="user-message-content"], .agy-user-bubble')) {
          continue;
        }
        if (seen.has(node)) continue;
        seen.add(node);
        const text = String(node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        items.push({
          el: node,
          idx: items.length + 1,
          text: text.length > 28 ? text.slice(0, 28) + '…' : text
        });
      }
      return items;
    }

    function renderOutlineRail() {
      if (!isOutlineEnabled() || !document.body) {
        removeOutlineRail();
        return;
      }
      const items = collectUserTurns();
      if (items.length < 2) {
        removeOutlineRail();
        return;
      }
      const sig = items.map((it) => it.idx + ':' + it.text).join('|');
      outlineItems = items;
      let rail = document.getElementById(OUTLINE_ID);
      if (rail && sig === outlineSig) return;
      outlineSig = sig;

      if (!rail) {
        rail = document.createElement('div');
        rail.id = OUTLINE_ID;
        rail.setAttribute('data-ag-no-i18n', '1');
        rail.setAttribute('aria-label', '长对话提问大纲');
        rail.addEventListener('click', (e) => {
          const btn = e.target && e.target.closest ? e.target.closest('[data-ol-idx]') : null;
          if (!btn) return;
          const idx = Number(btn.getAttribute('data-ol-idx'));
          const hit = outlineItems[idx];
          if (!hit || !hit.el || !hit.el.isConnected) return;
          try {
            hit.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            hit.el.classList.remove('ag-outline-target-flash');
            void hit.el.offsetWidth;
            hit.el.classList.add('ag-outline-target-flash');
            setTimeout(() => {
              if (hit.el && hit.el.isConnected) hit.el.classList.remove('ag-outline-target-flash');
            }, 950);
          } catch (err) {}
        });
        document.body.appendChild(rail);
      }

      // 刻度条最多渲染 24 条避免超长会话撑出屏幕，目录列表保留完整条目可滚动
      const step = items.length > 24 ? Math.ceil(items.length / 24) : 1;
      let ticksHtml = '<div class="ag-ol-ticks">';
      for (let i = 0; i < items.length; i += step) {
        ticksHtml += '<button type="button" class="ag-ol-tick" data-ol-idx="' + i + '" title="#' + items[i].idx + ' ' + escapeHtml(items[i].text) + '"></button>';
      }
      ticksHtml += '</div>';

      let popHtml = '<div class="ag-ol-pop"><div class="ag-ol-hd"><span>提问大纲</span><span>' + items.length + ' 轮</span></div><div class="ag-ol-list">';
      for (let i = 0; i < items.length; i++) {
        popHtml += '<button type="button" class="ag-ol-item" data-ol-idx="' + i + '"><span class="ag-ol-idx">#' + items[i].idx + '</span><span class="ag-ol-txt">' + escapeHtml(items[i].text) + '</span></button>';
      }
      popHtml += '</div></div>';
      rail.innerHTML = ticksHtml + popHtml;
    }

    function scheduleOutlineScan() {
      if (!isOutlineEnabled()) return;
      if (outlineTimer) return;
      outlineTimer = setTimeout(() => {
        outlineTimer = null;
        if (!document.hidden) renderOutlineRail();
      }, 380);
    }

    if (typeof MutationObserver === 'function' && document.body) {
      outlineObserver = new MutationObserver((mutations) => {
        if (document.hidden || !isOutlineEnabled()) return;
        for (let i = 0; i < mutations.length; i++) {
          const t = mutations[i].target;
          if (t && t.id === OUTLINE_ID) continue;
          if (t && t.closest && (t.closest('#' + OUTLINE_ID) || t.closest('#' + PALETTE_ID))) continue;
          if (mutations[i].addedNodes && mutations[i].addedNodes.length > 0) {
            scheduleOutlineScan();
            break;
          }
        }
      });
      try {
        outlineObserver.observe(document.body, { childList: true, subtree: true });
      } catch (e) {}
      scheduleOutlineScan();
    }

    // 3. 快捷提示词模糊搜索胶囊
    function isPromptPaletteEnabled() {
      return typeof MODULES === 'object' && MODULES ? MODULES.promptPalette !== false : true;
    }

    function findActiveComposer() {
      const active = document.activeElement;
      if (active && (active.tagName === 'TEXTAREA' || active.isContentEditable)) {
        return active;
      }
      const box = document.getElementById(SELECTORS.inputBoxId || 'antigravity.agentSidePanelInputBox');
      if (box) {
        const ed = box.querySelector('[contenteditable="true"], textarea');
        if (ed) return ed;
      }
      return document.querySelector('[data-lexical-editor="true"], [contenteditable="true"]');
    }

    function closePromptPalette() {
      const el = document.getElementById(PALETTE_ID);
      if (el) {
        el.removeAttribute('data-visible');
      }
      paletteAnchorEl = null;
      paletteTriggeredByPrefix = false;
    }

    function insertPromptTemplate(item) {
      if (!item || !item.content) return;
      const target = paletteAnchorEl && paletteAnchorEl.isConnected ? paletteAnchorEl : findActiveComposer();
      const selText = (() => {
        try {
          const s = window.getSelection ? String(window.getSelection() || '').trim() : '';
          return s;
        } catch (e) {
          return '';
        }
      })();
      const finalText = String(item.content).replace(/\{\{selection\}\}/g, selText);
      const stripTrigger = paletteTriggeredByPrefix;
      closePromptPalette();
      if (!target) {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(finalText);
            showWorkbenchToast('已复制到剪贴板：' + item.title);
          }
        } catch (e) {}
        return;
      }
      try {
        target.focus();
        if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') {
          const val = target.value || '';
          const start = typeof target.selectionStart === 'number' ? target.selectionStart : val.length;
          const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : val.length;
          const cutStart = stripTrigger && start >= 2 && val.slice(start - 2, start) === ';;' ? start - 2 : start;
          target.value = val.slice(0, cutStart) + finalText + val.slice(end);
          const nextPos = cutStart + finalText.length;
          target.setSelectionRange(nextPos, nextPos);
          target.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          if (stripTrigger && typeof document.execCommand === 'function') {
            document.execCommand('delete', false);
            document.execCommand('delete', false);
          }
          if (typeof document.execCommand === 'function') {
            document.execCommand('insertText', false, finalText);
          }
        }
      } catch (e) {
        showWorkbenchToast('插入提示词失败，请重试');
      }
    }

    function renderPromptPaletteList(query) {
      const el = document.getElementById(PALETTE_ID);
      if (!el) return;
      const listEl = el.querySelector('.ag-pp-list');
      if (!listEl) return;
      const q = String(query || '').trim().toLowerCase();
      paletteFiltered = (Array.isArray(promptList) ? promptList : []).filter((it) => {
        if (!q) return true;
        return (
          String(it.title || '').toLowerCase().includes(q) ||
          String(it.trigger || '').toLowerCase().includes(q) ||
          String(it.content || '').toLowerCase().includes(q)
        );
      });
      if (paletteSelectedIdx >= paletteFiltered.length) paletteSelectedIdx = 0;
      if (paletteFiltered.length === 0) {
        listEl.innerHTML = '<div class="ag-pp-empty">未找到匹配的快捷提示词，可在 AgyPrism Studio 设置中添加</div>';
        return;
      }
      let html = '';
      for (let i = 0; i < paletteFiltered.length; i++) {
        const it = paletteFiltered[i];
        const cls = i === paletteSelectedIdx ? 'ag-pp-item is-selected' : 'ag-pp-item';
        const trig = it.trigger ? '<span class="ag-pp-trigger">;;' + escapeHtml(it.trigger) + '</span>' : '';
        html +=
          '<button type="button" class="' + cls + '" data-pp-idx="' + i + '">' +
          '<div class="ag-pp-row"><span class="ag-pp-title">' + escapeHtml(it.title) + '</span>' + trig + '</div>' +
          '<div class="ag-pp-preview">' + escapeHtml(String(it.content || '').replace(/\s+/g, ' ')) + '</div>' +
          '</button>';
      }
      listEl.innerHTML = html;
    }

    function openPromptPalette(anchor, triggeredByPrefix) {
      if (!isPromptPaletteEnabled() || !document.body) return;
      paletteAnchorEl = anchor || findActiveComposer();
      paletteTriggeredByPrefix = Boolean(triggeredByPrefix);
      paletteSelectedIdx = 0;

      let el = document.getElementById(PALETTE_ID);
      if (!el) {
        el = document.createElement('div');
        el.id = PALETTE_ID;
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-label', '快捷提示词胶囊');
        el.setAttribute('data-ag-no-i18n', '1');
        el.innerHTML =
          '<div class="ag-pp-head">' +
          '<input type="text" class="ag-pp-input" placeholder="搜索提示词标题、短码或内容…" />' +
          '<span class="ag-pp-hint">↑↓ 选择 · Enter 插入</span>' +
          '</div>' +
          '<div class="ag-pp-list"></div>';
        const input = el.querySelector('.ag-pp-input');
        input.addEventListener('input', () => {
          paletteSelectedIdx = 0;
          renderPromptPaletteList(input.value);
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            closePromptPalette();
            if (paletteAnchorEl && paletteAnchorEl.isConnected) paletteAnchorEl.focus();
            return;
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (paletteFiltered.length > 0) {
              paletteSelectedIdx = (paletteSelectedIdx + 1) % paletteFiltered.length;
              renderPromptPaletteList(input.value);
            }
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (paletteFiltered.length > 0) {
              paletteSelectedIdx = (paletteSelectedIdx - 1 + paletteFiltered.length) % paletteFiltered.length;
              renderPromptPaletteList(input.value);
            }
            return;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            if (paletteFiltered[paletteSelectedIdx]) {
              insertPromptTemplate(paletteFiltered[paletteSelectedIdx]);
            }
          }
        });
        el.addEventListener('click', (e) => {
          const btn = e.target && e.target.closest ? e.target.closest('[data-pp-idx]') : null;
          if (!btn) return;
          const idx = Number(btn.getAttribute('data-pp-idx'));
          if (paletteFiltered[idx]) insertPromptTemplate(paletteFiltered[idx]);
        });
        document.body.appendChild(el);
      }

      const input = el.querySelector('.ag-pp-input');
      if (input) input.value = '';
      renderPromptPaletteList('');

      const rect = paletteAnchorEl && paletteAnchorEl.getBoundingClientRect ? paletteAnchorEl.getBoundingClientRect() : null;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const left = rect && rect.width > 0 ? Math.max(12, Math.min(rect.left, vw - 392)) : Math.round((vw - 380) / 2);
      const bottom = rect && rect.top > 180 ? Math.max(16, vh - rect.top + 10) : 96;
      el.style.left = left + 'px';
      el.style.bottom = bottom + 'px';
      el.setAttribute('data-visible', '1');
      if (input) setTimeout(() => input.focus(), 0);
    }

    // 4. 按时段与工作区自动切换主题
    function evaluateAutoTheme() {
      if (MODULES.theme === false || typeof window.__ag_apply_theme !== 'function') return;
      const cfg = autoThemeCfg;
      if (!cfg || typeof cfg !== 'object') return;
      let target = '';

      // 优先匹配工作区/窗口标题关键词规则
      const rules = Array.isArray(cfg.workspaceRules) ? cfg.workspaceRules : [];
      if (rules.length > 0) {
        const title = String(document.title || '').toLowerCase();
        const crumbEl = document.querySelector('[data-testid="breadcrumb-segment"]');
        const crumb = crumbEl ? String(crumbEl.textContent || '').toLowerCase() : '';
        const haystack = title + ' ' + crumb;
        for (let i = 0; i < rules.length; i++) {
          const r = rules[i];
          const kw = String(r && r.match || '').trim().toLowerCase();
          const th = String(r && r.theme || '').trim();
          if (kw && th && haystack.includes(kw)) {
            target = th;
            break;
          }
        }
      }

      // 其次按白天/夜晚时段切换
      if (!target && cfg.scheduleEnabled) {
        const h = new Date().getHours();
        const dayStart = Number.isFinite(Number(cfg.dayStartHour)) ? Number(cfg.dayStartHour) : 7;
        const nightStart = Number.isFinite(Number(cfg.nightStartHour)) ? Number(cfg.nightStartHour) : 19;
        const isDay = dayStart < nightStart ? h >= dayStart && h < nightStart : h >= dayStart || h < nightStart;
        target = isDay ? String(cfg.dayTheme || '').trim() : String(cfg.nightTheme || '').trim();
      }

      if (!target) return;
      const current = document.documentElement.getAttribute('data-ag-theme') || '';
      if (target !== current && target !== lastAutoThemeApplied) {
        lastAutoThemeApplied = target;
        try { window.__ag_apply_theme(target); } catch (e) {}
      }
    }

    function syncAutoThemeTimer() {
      if (autoThemeTimer) {
        clearInterval(autoThemeTimer);
        autoThemeTimer = null;
      }
      const cfg = autoThemeCfg;
      const active = Boolean(
        cfg &&
        (cfg.scheduleEnabled || (Array.isArray(cfg.workspaceRules) && cfg.workspaceRules.length > 0))
      );
      if (!active) return;
      evaluateAutoTheme();
      autoThemeTimer = setInterval(() => {
        if (!document.hidden) evaluateAutoTheme();
      }, 60000);
    }
    syncAutoThemeTimer();

    // 全局快捷键与输入监听
    let lastSemicolonAt = 0;
    const onKeydown = (e) => {
      if (!e || e.isComposing) return;
      // Alt+Shift+P：一键切换隐私脱敏模式
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && String(e.key || '').toLowerCase() === 'p') {
        e.preventDefault();
        e.stopPropagation();
        applyPrivacyMode(!privacyMode, false);
        return;
      }
      // Alt+/：打开快捷提示词胶囊
      if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === '/' || e.code === 'Slash')) {
        if (isPromptPaletteEnabled()) {
          e.preventDefault();
          e.stopPropagation();
          openPromptPalette(findActiveComposer(), false);
        }
        return;
      }
      // 在输入框内连续键入两次分号 ;; 呼出快捷提示词胶囊
      if (isPromptPaletteEnabled() && e.key === ';' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const t = e.target;
        const inEditor = t && (t.tagName === 'TEXTAREA' || t.isContentEditable);
        if (inEditor) {
          const now = Date.now();
          if (now - lastSemicolonAt <= 420) {
            lastSemicolonAt = 0;
            setTimeout(() => openPromptPalette(t, true), 16);
          } else {
            lastSemicolonAt = now;
          }
        }
      }
    };

    const onDocClick = (e) => {
      const pp = document.getElementById(PALETTE_ID);
      if (pp && pp.getAttribute('data-visible') === '1') {
        if (!pp.contains(e.target)) closePromptPalette();
      }
    };

    window.addEventListener('keydown', onKeydown, true);
    document.addEventListener('click', onDocClick, true);

    window.__ag_apply_workbench_prefs = function (prefs) {
      if (!prefs || typeof prefs !== 'object') return;
      if (typeof prefs.privacyMode === 'boolean' && prefs.privacyMode !== privacyMode) {
        applyPrivacyMode(prefs.privacyMode, true);
      }
      if (typeof prefs.taskNotifySound === 'boolean') {
        taskNotifySound = prefs.taskNotifySound;
        window.__ag_task_notify_sound = taskNotifySound;
      }
      if (Object.prototype.hasOwnProperty.call(prefs, 'prompts') && Array.isArray(prefs.prompts)) {
        promptList = prefs.prompts;
      }
      if (Object.prototype.hasOwnProperty.call(prefs, 'autoTheme') && prefs.autoTheme && typeof prefs.autoTheme === 'object') {
        autoThemeCfg = prefs.autoTheme;
        lastAutoThemeApplied = '';
        syncAutoThemeTimer();
      }
    };

    window.__ag_cleanup_workbench_extras = function () {
      if (outlineTimer) {
        clearTimeout(outlineTimer);
        outlineTimer = null;
      }
      if (autoThemeTimer) {
        clearInterval(autoThemeTimer);
        autoThemeTimer = null;
      }
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      if (outlineObserver) {
        try { outlineObserver.disconnect(); } catch (e) {}
        outlineObserver = null;
      }
      window.removeEventListener('keydown', onKeydown, true);
      document.removeEventListener('click', onDocClick, true);
      removeOutlineRail();
      const pp = document.getElementById(PALETTE_ID);
      if (pp) pp.remove();
      const t = document.getElementById(TOAST_ID);
      if (t) t.remove();
      try { document.documentElement.removeAttribute('data-ag-privacy'); } catch (e) {}
      window.__ag_apply_workbench_prefs = null;
      window.__ag_cleanup_workbench_extras = null;
    };

    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(() => {
        if (typeof window.__ag_cleanup_workbench_extras === 'function') {
          window.__ag_cleanup_workbench_extras();
        }
      });
    }
  })();
