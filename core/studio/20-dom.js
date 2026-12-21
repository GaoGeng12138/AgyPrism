  function setMode(mode) {
    const want = mode === 'dark' ? 'dark' : 'light';
    const changed = st.mode !== want;
    st.mode = want;
    const root = document.documentElement;
    if (root.getAttribute('data-ag-theme-mode') !== want) root.setAttribute('data-ag-theme-mode', want);
    if (root.getAttribute('data-ag-page-type') !== 'plugin') root.setAttribute('data-ag-page-type', 'plugin');
    if (root.style.colorScheme !== want) root.style.colorScheme = want;
    if (document.body) document.body.classList.toggle('dark', want === 'dark');
    scheduleAccentContrast();
    if (changed) {
      // Sync per-card default preview mode to new host light/dark mode
      st.cardModes = Object.create(null);
      if (st.themes.length > 0) {
        st.themesSig = '';
        if (!st.bootReady && mcpSdk) {
          st.bootGalleryDeferred = true;
        } else if (document.hidden || st.tab !== 'gallery') {
          st.galleryDirty = true;
        } else {
          st.galleryDirty = false;
          renderGallery();
        }
      }
      if (typeof renderThemeBackdropSection === 'function') {
        renderThemeBackdropSection();
      }
    }
  }

  function applyMcpHostContext(ctx) {
    if (!ctx || typeof ctx !== 'object') return;
    if (ctx.theme === 'dark' || ctx.theme === 'light') {
      if (mcpSdk && typeof mcpSdk.applyDocumentTheme === 'function') {
        try {
          mcpSdk.applyDocumentTheme(ctx.theme);
        } catch (e) {}
      }
      setMode(ctx.theme);
    }
    if (ctx.styles && ctx.styles.variables && typeof ctx.styles.variables === 'object') {
      if (mcpSdk && typeof mcpSdk.applyHostStyleVariables === 'function') {
        try {
          mcpSdk.applyHostStyleVariables(ctx.styles.variables);
        } catch (e) {}
      }
    }
    scheduleAccentContrast();
  }

  function setThemePackStyle(css) {
    if (typeof css !== 'string') return;
    const root = document.documentElement;
    let styleEl = document.getElementById('ag-theme-pack');
    if (!styleEl && css) {
      styleEl = document.createElement('style');
      styleEl.id = 'ag-theme-pack';
      (document.head || root).appendChild(styleEl);
    }
    if (styleEl && styleEl.textContent !== css) {
      styleEl.textContent = css;
    }
  }

  function setPreviewTokensStyle(css) {
    if (typeof css !== 'string') return;
    const nextCss = css.trim() ? css : '';
    st.previewCssSig = hashString(nextCss);
    let styleEl = byId('ag-studio-preview-tokens');
    if (!styleEl && nextCss && document.head && typeof document.createElement === 'function') {
      styleEl = document.createElement('style');
      styleEl.id = 'ag-studio-preview-tokens';
      document.head.appendChild(styleEl);
    }
    if (styleEl && styleEl.textContent !== nextCss) {
      styleEl.textContent = nextCss;
    }
  }

  function isHostCraftCss(css) {
    return typeof css === 'string' && /\.surface-composer|\[data-ag-icon|\[data-testid="conversation-row-sidebar"/.test(css);
  }

  function cacheAndApplyThemeCss(themeId, css) {
    const id = typeof themeId === 'string' ? themeId.trim() : '';
    const safeCss = typeof css === 'string' && !isHostCraftCss(css) ? css : '';
    if (!id || !safeCss.trim()) return false;
    st.themeCssCache[id] = safeCss;
    if (st.activeTheme === id) {
      st.themeCssReqSeq++;
      st.themeCssPendingId = '';
      setThemePackStyle(safeCss);
      scheduleAccentContrast();
    }
    return true;
  }

  function fetchStudioThemeCss(themeId, fallbackCss) {
    const id = typeof themeId === 'string' ? themeId.trim() : '';
    const safeFallback = typeof fallbackCss === 'string' && !isHostCraftCss(fallbackCss) ? fallbackCss : '';
    if (!id) {
      st.themeCssReqSeq++;
      st.themeCssPendingId = '';
      if (safeFallback || fallbackCss === '') setThemePackStyle(safeFallback);
      scheduleAccentContrast();
      return;
    }
    if (Object.prototype.hasOwnProperty.call(st.themeCssCache, id)) {
      st.themeCssReqSeq++;
      st.themeCssPendingId = '';
      setThemePackStyle(st.themeCssCache[id]);
      scheduleAccentContrast();
      return;
    }
    if (st.themeCssPendingId === id) {
      scheduleAccentContrast();
      return;
    }
    if (safeFallback) {
      setThemePackStyle(safeFallback);
      scheduleAccentContrast();
    }
    const seq = ++st.themeCssReqSeq;
    st.themeCssPendingId = id;
    callBackend('studio_get_theme_css', { theme: id })
      .then((res) => {
        const css = res && typeof res.css === 'string' ? res.css : typeof res === 'string' ? res : '';
        const resolved = res && typeof res.theme === 'string' && res.theme.trim() ? res.theme.trim() : id;
        if (typeof css === 'string' && css.trim() && !isHostCraftCss(css)) {
          if (seq !== st.themeCssReqSeq || st.activeTheme !== id) return;
          const target = st.themes.find((t) => t.id === resolved);
          if (!target || res.revision !== target.revision) {
            if (typeof studioSync === 'object' && studioSync && typeof studioSync.refresh === 'function') {
              studioSync.refresh();
            }
            return;
          }
          st.themeCssCache[resolved] = css;
          if (resolved !== id) {
            st.activeTheme = resolved;
            st.committedTheme = resolved;
          }
          if (document.documentElement) {
            document.documentElement.setAttribute('data-ag-theme', resolved);
          }
          setThemePackStyle(css);
          if (resolved !== id) syncGalleryActiveState();
          scheduleAccentContrast();
        } else if (seq === st.themeCssReqSeq && st.activeTheme === id && safeFallback) {
          setThemePackStyle(safeFallback);
          scheduleAccentContrast();
        }
      })
      .catch(() => {
        if (seq !== st.themeCssReqSeq || st.activeTheme !== id) return;
        if (safeFallback) {
          setThemePackStyle(safeFallback);
        }
        scheduleAccentContrast();
      })
      .finally(() => {
        if (seq === st.themeCssReqSeq && st.themeCssPendingId === id) st.themeCssPendingId = '';
      });
  }

  function clearConfirmTimers() {
    st.rollbackConfirm = false;
    if (st.rollbackTimer) {
      clearTimeout(st.rollbackTimer);
      st.rollbackTimer = 0;
    }
  }

  function scheduleSafeRefresh() {
    Promise.resolve().then(() => {
      const now = Date.now();
      if (!st.settings || now - st.lastSettingsAt > 3000) {
        try {
          loadSettings();
        } catch (e) {}
      }
      if (!st.doctor || now - st.lastDoctorAt > 3000) {
        try {
          loadDoctor(false);
        } catch (e) {}
      }
    });
  }

  function setTab(nextTab, skipRefresh) {
    const tab = nextTab === 'settings' ? 'settings' : 'gallery';
    st.tab = tab;
    if (tab !== 'gallery') StudioSceneEngine.stopHover();
    if (tab !== 'settings' && typeof closeBackdropPreview === 'function') {
      closeBackdropPreview(true);
    }

    const tabBtns = dom.tabBtns.length ? dom.tabBtns : document.querySelectorAll('.ag-st-tab[data-tab]');
    for (let i = 0; i < tabBtns.length; i++) {
      const btn = tabBtns[i];
      const on = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    }

    const galleryPanel = dom.galleryPanel || byId('ag-st-panel-gallery');
    const settingsPanel = dom.settingsPanel || byId('ag-st-panel-settings');
    const onGallery = tab === 'gallery';
    const onSettings = tab === 'settings';

    if (galleryPanel) {
      galleryPanel.hidden = !onGallery;
      galleryPanel.style.display = onGallery ? '' : 'none';
      galleryPanel.classList.toggle('is-active', onGallery);
    }
    if (settingsPanel) {
      settingsPanel.hidden = !onSettings;
      settingsPanel.style.display = onSettings ? '' : 'none';
      settingsPanel.classList.toggle('is-active', onSettings);
    }

    try {
      const scroller = dom.scroller || byId('ag-st-scroll');
      if (scroller) scroller.scrollTop = 0;
    } catch (e) {}

    if (onGallery && !document.hidden) {
      if (st.galleryDirty) {
        st.galleryDirty = false;
        try {
          renderGallery();
        } catch (e) {}
      } else {
        StudioSceneEngine.resumeQueue();
      }
      if (!skipRefresh) {
        studioSync.refresh();
      }
    }
    if (onSettings) {
      clearConfirmTimers();
      try {
        renderSettings();
      } catch (e) {}
      if (!skipRefresh) {
        scheduleSafeRefresh();
      }
    }
  }

  function setInlineNote(el, text, tone) {
    if (!el) return;
    const msg = String(text || '').trim();
    el.textContent = msg;
    el.title = msg;
    el.hidden = !msg;
    el.className = 'ag-st-inline-note' + (tone === 'err' ? ' is-err' : tone === 'warn' ? ' is-warn' : '');
  }

  function buildSegmentRow(label, key, items) {
    const row = createEl('div', 'ag-st-row');
    const info = createEl('div', 'ag-st-row-info');
    info.appendChild(createEl('div', 'ag-st-row-label', label));

    const ctrl = createEl('div', 'ag-st-row-ctrl');
    const seg = createEl('div', 'ag-st-seg');
    seg.setAttribute('data-set-seg', key);
    for (let i = 0; i < items.length; i++) {
      const b = createEl('button', '', items[i].label);
      b.type = 'button';
      b.setAttribute('data-val', items[i].val);
      seg.appendChild(b);
    }
    ctrl.appendChild(seg);
    row.appendChild(info);
    row.appendChild(ctrl);
    return row;
  }

  function syncThemeNotice() {
    const notice = dom.themeNotice || byId('ag-st-theme-notice');
    const s = st.settings;
    if (notice) {
      const masterOff = Boolean(s && s.config && s.config.enabled === false);
      const themeOff = st.settingsLoaded && !isStudioThemeEnabled();
      const cdpDisconnected = Boolean(st.doctor && st.doctor.cdpReachable === false);
      if (dom.themeNoticeText) {
        if (masterOff) {
          dom.themeNoticeText.textContent = 'AgyPrism 当前已关闭，开启后主题样式即刻生效';
        } else if (themeOff) {
          dom.themeNoticeText.textContent = '「主题外观」模块当前已关闭，开启后主题样式即刻生效';
        } else if (cdpDisconnected) {
          dom.themeNoticeText.textContent = '当前窗口未以调试参数启动，请用带参数快捷方式打开或在设置中开启自动重启';
        }
      }
      notice.hidden = !(themeOff || (st.settingsLoaded && cdpDisconnected));
    }
    const errBanner = dom.themeErrorsBanner || byId('ag-st-theme-errors');
    if (errBanner) {
      const errs = s && Array.isArray(s.themeErrors) ? s.themeErrors : [];
      if (errs.length === 0) {
        errBanner.hidden = true;
      } else {
        errBanner.hidden = false;
        if (dom.themeErrorsTitle) {
          dom.themeErrorsTitle.textContent =
            errs.length === 1 ? '1 个自定义主题加载失败' : errs.length + ' 个自定义主题加载失败';
        }
        if (dom.themeErrorsList) {
          clearChildren(dom.themeErrorsList);
          for (let i = 0; i < errs.length; i++) {
            const item = errs[i] || {};
            const line = (item.id ? String(item.id) + '：' : '') + (item.error ? String(item.error) : '格式无效');
            dom.themeErrorsList.appendChild(createEl('div', 'ag-st-notice-item', line));
          }
        }
      }
    }
  }

  function normalizeStudioPlatform(raw) {
    const p = String(raw || '').trim().toLowerCase();
    if (p === 'darwin' || p === 'macos') return 'darwin';
    if (p === 'windows' || p === 'win32') return 'windows';
    return 'linux';
  }

  function getLauncherPlatformCopy(rawPlatform) {
    const plat = normalizeStudioPlatform(rawPlatform);
    if (plat === 'darwin') {
      return {
        plat,
        shortReveal: '在访达中显示',
        fullReveal: '在访达中显示',
        revealToast: '已在访达中定位启动器',
        platTag: 'macOS 启动器',
        steps: [
          {
            title: '找到启动器',
            desc: '已在 ~/Applications 生成「Antigravity (AgyPrism).app」，原应用不变。'
          },
          {
            title: '拖入程序坞',
            desc: '拖入 Dock 或用聚焦搜索打开，平时启动免重启。'
          },
          {
            title: '退出后重开',
            desc: '按 ⌘Q 退出当前窗口后从它启动；可同开「自动重启」做更新兜底。'
          }
        ],
        manualSteps: [
          {
            title: '复制调试参数',
            desc: '点击下方按钮复制 --remote-debugging-port=0。'
          },
          {
            title: '附带参数启动',
            desc: '运行 open -a "Antigravity" --args --remote-debugging-port=0，或开启「自动重启」。'
          }
        ]
      };
    }
    if (plat === 'windows') {
      return {
        plat,
        shortReveal: '打开位置',
        fullReveal: '在资源管理器中定位',
        revealToast: '已在资源管理器中定位快捷方式',
        platTag: 'Windows 快捷方式',
        steps: [
          {
            title: '找到图标',
            desc: '桌面已生成「Antigravity (AgyPrism)」，原快捷方式完整保留。'
          },
          {
            title: '固定常用',
            desc: '右键可「固定到任务栏」或开始菜单，以后启动免重启。'
          },
          {
            title: '退出后重开',
            desc: '退出当前窗口后双击它打开；可同开「自动重启」做更新兜底。'
          }
        ],
        manualSteps: [
          {
            title: '复制调试参数',
            desc: '点击下方按钮复制 --remote-debugging-port=0。'
          },
          {
            title: '加到快捷方式',
            desc: '右键快捷方式 → 属性 → 在「目标」末尾空一格粘贴，或开启「自动重启」。'
          }
        ]
      };
    }
    return {
      plat,
      shortReveal: '打开目录',
      fullReveal: '打开所在目录',
      revealToast: '已打开启动器目录',
      platTag: 'Linux 应用入口',
      steps: [
        {
          title: '找到入口',
          desc: '已在 ~/.local/share/applications 生成独立入口，原入口不变。'
        },
        {
          title: '固定收藏',
          desc: '在应用菜单搜索「Antigravity (AgyPrism)」并固定，启动免重启。'
        },
        {
          title: '退出后重开',
          desc: '退出当前窗口后从新入口打开；可同开「自动重启」做更新兜底。'
        }
      ],
      manualSteps: [
        {
          title: '复制调试参数',
          desc: '点击下方按钮复制 --remote-debugging-port=0。'
        },
        {
          title: '加到启动命令',
          desc: '在启动命令或 .desktop 的 Exec 行附加该参数，或开启「自动重启」。'
        }
      ]
    };
  }

  function buildHintControl(opts) {
    const anchor = createEl('span', 'ag-st-hint-anchor');
    const btn = createEl('button', 'ag-st-hint-btn');
    if (opts.btnId) btn.id = opts.btnId;
    btn.type = 'button';
    btn.setAttribute('aria-label', opts.ariaLabel || '查看说明');
    if (opts.tipId) btn.setAttribute('aria-describedby', opts.tipId);
    const svg = createSvgEl('svg', { width: '13', height: '13', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' });
    if (svg) {
      svg.appendChild(createSvgEl('circle', { cx: '8', cy: '8', r: '6.2', stroke: 'currentColor', 'stroke-width': '1.25' }));
      svg.appendChild(createSvgEl('path', { d: 'M8 7.3V11', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linecap': 'round' }));
      svg.appendChild(createSvgEl('circle', { cx: '8', cy: '5.1', r: '0.8', fill: 'currentColor' }));
      btn.appendChild(svg);
    } else {
      btn.textContent = 'i';
    }
    const tip = createEl('div', 'ag-st-tip' + (opts.up ? ' is-up' : ''));
    if (opts.tipId) tip.id = opts.tipId;
    tip.setAttribute('role', 'tooltip');
    if (Array.isArray(opts.nodes)) {
      for (let i = 0; i < opts.nodes.length; i++) {
        tip.appendChild(opts.nodes[i]);
      }
    } else if (opts.text) {
      tip.textContent = String(opts.text);
    }
    anchor.appendChild(btn);
    anchor.appendChild(tip);
    const entry = {
      anchor,
      btn,
      tip,
      row: opts.row || null,
      sec: opts.sec || null,
      defaultUp: Boolean(opts.up),
      pinned: false
    };
    dom.hintEntries.push(entry);
    return anchor;
  }

  function positionHintTip(entry) {
    if (!entry || !entry.anchor || !entry.tip) return;
    if (typeof entry.anchor.getBoundingClientRect !== 'function') return;
    const r = entry.anchor.getBoundingClientRect();
    const vw = (document.documentElement && document.documentElement.clientWidth) || window.innerWidth || 0;
    const vh = (document.documentElement && document.documentElement.clientHeight) || window.innerHeight || 0;
    const tipW = entry.tip.offsetWidth || Math.min(300, Math.max(180, vw - 44));
    const tipH = entry.tip.offsetHeight || 68;
    const spaceRight = vw - (r.left - 6);
    const spaceLeft = r.right + 6;
    const flipRight = vw > 0 && spaceRight < tipW + 12 && spaceLeft > spaceRight;
    entry.tip.classList.toggle('is-right', flipRight);
    let flipUp = Boolean(entry.defaultUp);
    if (vh > 0) {
      const spaceBelow = vh - r.bottom - 12;
      const spaceAbove = r.top - 12;
      if (flipUp && spaceAbove < tipH && spaceBelow > spaceAbove) flipUp = false;
      else if (!flipUp && spaceBelow < tipH && spaceAbove > spaceBelow) flipUp = true;
    }
    entry.tip.classList.toggle('is-up', flipUp);
  }

  function setHintOpen(entry, open) {
    if (!entry) return;
    if (open) positionHintTip(entry);
    entry.anchor.classList.toggle('is-open', open);
    entry.tip.classList.toggle('is-show', open);
    if (entry.row) entry.row.classList.toggle('is-tip-open', open);
    if (entry.sec) {
      if (open) {
        entry.sec.classList.add('is-tip-open');
      } else {
        let anyInSec = false;
        for (let i = 0; i < dom.hintEntries.length; i++) {
          const other = dom.hintEntries[i];
          if (other.sec === entry.sec && other.tip.classList.contains('is-show')) {
            anyInSec = true;
            break;
          }
        }
        entry.sec.classList.toggle('is-tip-open', anyInSec);
      }
    }
  }

  function closeAllHints(except) {
    for (let i = 0; i < dom.hintEntries.length; i++) {
      const entry = dom.hintEntries[i];
      if (entry === except) continue;
      entry.pinned = false;
      setHintOpen(entry, false);
    }
  }

  function onDocPointerDownHints(e) {
    const target = e && e.target;
    for (let i = 0; i < dom.hintEntries.length; i++) {
      const entry = dom.hintEntries[i];
      if (!entry.tip.classList.contains('is-show')) continue;
      if (target && typeof entry.anchor.contains === 'function' && entry.anchor.contains(target)) {
        return;
      }
    }
    closeAllHints(null);
  }

  function onDocKeyDownHints(e) {
    if (e && e.key === 'Escape') {
      closeAllHints(null);
    }
  }

  function clearChildren(el) {
    if (!el) return;
    el.textContent = '';
  }

  function setGuideEmblemIcon(iconEl, isWarn) {
    if (!iconEl) return;
    clearChildren(iconEl);
    const svg = createSvgEl('svg', { width: '14', height: '14', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' });
    if (svg) {
      if (isWarn) {
        svg.appendChild(createSvgEl('path', { d: 'M8 4.2V8.8', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round' }));
        svg.appendChild(createSvgEl('circle', { cx: '8', cy: '11.6', r: '0.95', fill: 'currentColor' }));
      } else {
        svg.appendChild(createSvgEl('path', { d: 'M3.5 8.3L6.6 11.4L12.6 5.2', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      }
      iconEl.appendChild(svg);
    } else {
      iconEl.textContent = isWarn ? '!' : '✓';
    }
  }

  function buildDom() {
    const app = createEl('div');
    app.id = 'ag-studio-app';

    // Quiet 52px top bar: segmented tabs left
    const topbar = createEl('header', 'ag-st-topbar');
    const topInner = createEl('div', 'ag-st-topbar-inner');

    const tabs = createEl('nav', 'ag-st-tabs');
    tabs.id = 'ag-st-tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'AgyPrism');

    const tabGallery = createEl('button', 'ag-st-tab');
    tabGallery.type = 'button';
    tabGallery.setAttribute('role', 'tab');
    tabGallery.setAttribute('data-tab', 'gallery');
    tabGallery.setAttribute('aria-controls', 'ag-st-panel-gallery');
    tabGallery.appendChild(createEl('span', '', '主题'));

    const tabSettings = createEl('button', 'ag-st-tab');
    tabSettings.type = 'button';
    tabSettings.setAttribute('role', 'tab');
    tabSettings.setAttribute('data-tab', 'settings');
    tabSettings.setAttribute('aria-controls', 'ag-st-panel-settings');
    tabSettings.appendChild(createEl('span', '', '设置'));
    const updDot = createEl('i', 'ag-st-tab-dot');
    updDot.id = 'ag-st-upd-dot';
    tabSettings.appendChild(updDot);

    tabs.appendChild(tabGallery);
    tabs.appendChild(tabSettings);

    topInner.appendChild(tabs);
    topbar.appendChild(topInner);

    const scroller = createEl('div', 'ag-st-scroll');
    scroller.id = 'ag-st-scroll';

    const main = createEl('main', 'ag-st-main');

    // Panel 1: Wide Vertical Editorial Theme Exhibition Gallery
    const galleryPanel = createEl('section', 'ag-st-panel');
    galleryPanel.id = 'ag-st-panel-gallery';
    galleryPanel.setAttribute('role', 'tabpanel');
    galleryPanel.setAttribute('aria-label', '主题');

    const themeNotice = createEl('div', 'ag-st-notice');
    themeNotice.id = 'ag-st-theme-notice';
    themeNotice.hidden = true;
    const themeNoticeText = createEl('span', '', '「主题外观」模块当前已关闭，开启后主题样式即刻生效');
    themeNotice.appendChild(themeNoticeText);
    const noticeBtn = createEl('button', 'ag-st-text-btn', '前往设置');
    noticeBtn.id = 'ag-st-notice-settings-btn';
    noticeBtn.type = 'button';
    themeNotice.appendChild(noticeBtn);
    galleryPanel.appendChild(themeNotice);

    const themeErrorsBanner = createEl('div', 'ag-st-notice is-err');
    themeErrorsBanner.id = 'ag-st-theme-errors';
    themeErrorsBanner.setAttribute('role', 'alert');
    themeErrorsBanner.hidden = true;
    const themeErrorsBody = createEl('div', 'ag-st-notice-body');
    const themeErrorsTitle = createEl('div', 'ag-st-notice-title', '');
    const themeErrorsList = createEl('div', 'ag-st-notice-list');
    themeErrorsBody.appendChild(themeErrorsTitle);
    themeErrorsBody.appendChild(themeErrorsList);
    const themeErrorsDirBtn = createEl('button', 'ag-st-text-btn', '打开主题目录');
    themeErrorsDirBtn.id = 'ag-st-errors-dir-btn';
    themeErrorsDirBtn.type = 'button';
    themeErrorsBanner.appendChild(themeErrorsBody);
    themeErrorsBanner.appendChild(themeErrorsDirBtn);
    galleryPanel.appendChild(themeErrorsBanner);

    const grid = createEl('div', 'ag-st-grid');
    grid.id = 'ag-st-grid';
    renderGalleryLoading(grid);
    galleryPanel.appendChild(grid);

    // Panel 2: Control Panel Settings
    const settingsPanel = createEl('section', 'ag-st-panel');
    settingsPanel.id = 'ag-st-panel-settings';
    settingsPanel.setAttribute('role', 'tabpanel');
    settingsPanel.setAttribute('aria-label', '设置');

    const setGrid = createEl('div', 'ag-st-settings-grid');

    dom.hintEntries = [];

    // Top full-width section: independent master toggle, cold-start auto-relaunch, and on-demand CDP shortcut + guide
    const secMaster = createEl('section', 'ag-st-sec ag-st-sec-master');
    secMaster.appendChild(createEl('h2', 'ag-st-sec-title', '启动与开关'));

    // Row 1: 插件总开关
    const masterRow = createEl('div', 'ag-st-row');
    masterRow.id = 'ag-st-master-row';
    const masterInfo = createEl('div', 'ag-st-row-info');
    const masterLabel = createEl('div', 'ag-st-row-label');
    masterLabel.appendChild(createEl('span', '', '启用 AgyPrism'));
    masterLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-master-hint-btn',
        tipId: 'ag-st-master-hint-tip',
        ariaLabel: '启用 AgyPrism 说明',
        text: '插件总开关，关闭后立即恢复原界面并保留侧边栏入口。',
        row: masterRow,
        sec: secMaster
      })
    );
    masterInfo.appendChild(masterLabel);
    const masterCtrl = createEl('div', 'ag-st-row-ctrl');
    const masterSw = createSwitch('启用 AgyPrism', 'ag-st-master-sw', '');
    masterCtrl.appendChild(masterSw);
    masterRow.appendChild(masterInfo);
    masterRow.appendChild(masterCtrl);
    secMaster.appendChild(masterRow);

    // Row 2: 进入 Antigravity 开场动画
    const introRow = createEl('div', 'ag-st-row');
    introRow.id = 'ag-st-intro-animation-row';
    const introInfo = createEl('div', 'ag-st-row-info');
    const introLabel = createEl('div', 'ag-st-row-label');
    introLabel.appendChild(createEl('span', '', '开场动画'));
    introLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-intro-animation-hint-btn',
        tipId: 'ag-st-intro-animation-hint-tip',
        ariaLabel: '开场动画说明',
        text: '首次进入 Antigravity 窗口时播放主题配对棱镜粒子汇聚与光圈揭幕动效，点击或按 Esc 可随时跳过；按 Alt+K 可随时重播。',
        row: introRow,
        sec: secMaster
      })
    );
    introInfo.appendChild(introLabel);
    const introCtrl = createEl('div', 'ag-st-row-ctrl');
    const introSw = createSwitch('开场动画', 'ag-st-intro-animation-sw', '');
    dom.introAnimationSw = introSw;
    introCtrl.appendChild(introSw);
    introRow.appendChild(introInfo);
    introRow.appendChild(introCtrl);
    secMaster.appendChild(introRow);

    // Row 3: 是否自动重启（默认关闭）
    const autoRelaunchRow = createEl('div', 'ag-st-row');
    autoRelaunchRow.id = 'ag-st-autorelaunch-row';
    const autoRelaunchInfo = createEl('div', 'ag-st-row-info');
    const autoRelaunchLabel = createEl('div', 'ag-st-row-label');
    autoRelaunchLabel.appendChild(createEl('span', '', '自动重启'));
    autoRelaunchLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-autorelaunch-hint-btn',
        tipId: 'ag-st-autorelaunch-hint-tip',
        ariaLabel: '自动重启说明',
        nodes: [
          createEl('span', '', '需以调试参数'),
          createEl('code', 'ag-st-code-chip', CDP_LAUNCH_FLAG),
          createEl('span', '', '启动才能运行；开启后缺参数时自动重开一次，可与快捷方式共存。')
        ],
        row: autoRelaunchRow,
        sec: secMaster
      })
    );
    autoRelaunchInfo.appendChild(autoRelaunchLabel);
    const autoRelaunchCtrl = createEl('div', 'ag-st-row-ctrl');
    const autoRelaunchSw = createSwitch('自动重启', 'ag-st-autorelaunch-sw', '');
    autoRelaunchCtrl.appendChild(autoRelaunchSw);
    autoRelaunchRow.appendChild(autoRelaunchInfo);
    autoRelaunchRow.appendChild(autoRelaunchCtrl);
    secMaster.appendChild(autoRelaunchRow);

    // Row 3: 带参数快捷方式（点击后创建 + 交互引导）
    const launcherRow = createEl('div', 'ag-st-row is-launcher-row');
    launcherRow.id = 'ag-st-launcher-row';
    const launcherInfo = createEl('div', 'ag-st-row-info');
    const launcherLabel = createEl('div', 'ag-st-row-label');
    launcherLabel.appendChild(createEl('span', '', '带参数快捷方式'));
    launcherLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-launcher-hint-btn',
        tipId: 'ag-st-launcher-hint-tip',
        ariaLabel: '带参数快捷方式说明',
        text: '创建独立「Antigravity (AgyPrism)」快捷方式，启动免重启，原图标保留且可与自动重启共存。',
        row: launcherRow,
        sec: secMaster
      })
    );
    const launcherBadge = createEl('span', 'ag-st-status-pill', '已创建');
    launcherBadge.id = 'ag-st-launcher-badge';
    launcherBadge.hidden = true;
    launcherLabel.appendChild(launcherBadge);
    launcherInfo.appendChild(launcherLabel);

    const launcherCtrl = createEl('div', 'ag-st-row-ctrl');
    const launcherGuideBtn = createEl('button', 'ag-st-text-btn', '使用引导');
    launcherGuideBtn.id = 'ag-st-launcher-guide-btn';
    launcherGuideBtn.type = 'button';
    launcherGuideBtn.style.display = 'none';
    const launcherRevealBtn = createEl('button', 'ag-st-text-btn', '打开位置');
    launcherRevealBtn.id = 'ag-st-launcher-reveal-btn';
    launcherRevealBtn.type = 'button';
    launcherRevealBtn.style.display = 'none';
    const launcherCreateBtn = createEl('button', 'ag-st-btn is-primary', '创建快捷方式');
    launcherCreateBtn.id = 'ag-st-launcher-create-btn';
    launcherCreateBtn.type = 'button';
    launcherCtrl.appendChild(launcherGuideBtn);
    launcherCtrl.appendChild(launcherRevealBtn);
    launcherCtrl.appendChild(launcherCreateBtn);

    // Inline Interactive User Guidance Panel (shown after clicking Create or toggling Guide)
    const launcherGuide = createEl('div', 'ag-st-guide');
    launcherGuide.id = 'ag-st-launcher-guide';
    launcherGuide.hidden = true;
    launcherGuide.setAttribute('role', 'region');
    launcherGuide.setAttribute('aria-label', '带参数快捷方式使用引导');

    const guideHead = createEl('div', 'ag-st-guide-head');
    const guideLead = createEl('div', 'ag-st-guide-lead');
    const guideIcon = createEl('span', 'ag-st-guide-icon');
    setGuideEmblemIcon(guideIcon, false);
    const guideTitles = createEl('div', 'ag-st-guide-titles');
    const guideTitle = createEl('div', 'ag-st-guide-title', '带参数快捷方式使用引导');
    guideTitle.id = 'ag-st-guide-title';
    const guideSub = createEl('div', 'ag-st-guide-sub', '');
    guideSub.id = 'ag-st-guide-sub';
    guideTitles.appendChild(guideTitle);
    guideTitles.appendChild(guideSub);
    guideLead.appendChild(guideIcon);
    guideLead.appendChild(guideTitles);
    const guideCloseBtn = createEl('button', 'ag-st-text-btn', '收起');
    guideCloseBtn.id = 'ag-st-launcher-guide-close';
    guideCloseBtn.type = 'button';
    guideHead.appendChild(guideLead);
    guideHead.appendChild(guideCloseBtn);
    launcherGuide.appendChild(guideHead);

    const guideArtifact = createEl('div', 'ag-st-guide-artifact');
    guideArtifact.id = 'ag-st-guide-artifact';
    const guideArtifactMeta = createEl('div', 'ag-st-guide-artifact-meta');
    const guidePlatTag = createEl('span', 'ag-st-guide-plat-tag', '');
    guidePlatTag.id = 'ag-st-guide-plat-tag';
    const guidePath = createEl('div', 'ag-st-guide-path', '');
    guidePath.id = 'ag-st-guide-path';
    guideArtifactMeta.appendChild(guidePlatTag);
    guideArtifactMeta.appendChild(guidePath);
    const guideRevealBtn = createEl('button', 'ag-st-btn is-primary', '在资源管理器中定位');
    guideRevealBtn.id = 'ag-st-guide-reveal-btn';
    guideRevealBtn.type = 'button';
    guideArtifact.appendChild(guideArtifactMeta);
    guideArtifact.appendChild(guideRevealBtn);
    launcherGuide.appendChild(guideArtifact);

    const guideSteps = createEl('div', 'ag-st-guide-steps');
    guideSteps.id = 'ag-st-guide-steps';
    launcherGuide.appendChild(guideSteps);

    const guideFoot = createEl('div', 'ag-st-guide-foot');
    const guideStatus = createEl('div', 'ag-st-guide-status');
    guideStatus.id = 'ag-st-guide-status';
    const guideStatusDot = createEl('i', 'ag-st-dot is-idle');
    guideStatusDot.id = 'ag-st-guide-status-dot';
    const guideStatusText = createEl('span', '', '');
    guideStatusText.id = 'ag-st-guide-status-text';
    guideStatus.appendChild(guideStatusDot);
    guideStatus.appendChild(guideStatusText);

    const guideFlagWrap = createEl('div', 'ag-st-guide-flag-wrap');
    guideFlagWrap.appendChild(createEl('span', 'ag-st-guide-flag-label', '启动参数'));
    const guideCopyBtn = createEl('button', 'ag-st-guide-copy');
    guideCopyBtn.id = 'ag-st-guide-copy-flag';
    guideCopyBtn.type = 'button';
    guideCopyBtn.setAttribute('aria-label', '复制启动参数 --remote-debugging-port=0');
    const copySvg = createSvgEl('svg', { width: '12', height: '12', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' });
    if (copySvg) {
      copySvg.appendChild(createSvgEl('rect', { x: '5.5', y: '5.5', width: '8', height: '8', rx: '1.6', stroke: 'currentColor', 'stroke-width': '1.3' }));
      copySvg.appendChild(createSvgEl('path', { d: 'M10.5 5.5V3.9C10.5 3.12 9.88 2.5 9.1 2.5H3.9C3.12 2.5 2.5 3.12 2.5 3.9V9.1C2.5 9.88 3.12 10.5 3.9 10.5H5.5', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linecap': 'round' }));
      guideCopyBtn.appendChild(copySvg);
    }
    const guideCopyLabel = createEl('span', '', CDP_LAUNCH_FLAG);
    guideCopyBtn.appendChild(guideCopyLabel);
    guideFlagWrap.appendChild(guideCopyBtn);
    guideFoot.appendChild(guideStatus);
    guideFoot.appendChild(guideFlagWrap);
    launcherGuide.appendChild(guideFoot);

    launcherRow.appendChild(launcherInfo);
    launcherRow.appendChild(launcherCtrl);
    launcherRow.appendChild(launcherGuide);
    secMaster.appendChild(launcherRow);

    setGrid.appendChild(secMaster);

    // Dynamic per-theme section: renders controls solely for the currently active theme (hidden for non-backdrop themes).
    const secTheme = createEl('section', 'ag-st-sec ag-st-sec-theme');
    secTheme.id = 'ag-st-sec-theme';
    secTheme.hidden = true;

    const themeSecHead = createEl('div', 'ag-st-sec-head');
    const themeSecTitle = createEl('h2', 'ag-st-sec-title', '当前主题');
    themeSecTitle.id = 'ag-st-theme-sec-title';
    const themeSecActions = createEl('div', 'ag-st-sec-actions');
    const themePreviewBtn = createEl('button', 'ag-st-text-btn ag-st-pv-trigger', '实时预览');
    themePreviewBtn.id = 'ag-st-theme-preview-btn';
    themePreviewBtn.type = 'button';
    themePreviewBtn.setAttribute('aria-pressed', 'false');
    const themeResetBtn = createEl('button', 'ag-st-text-btn', '恢复默认');
    themeResetBtn.id = 'ag-st-theme-reset-btn';
    themeResetBtn.type = 'button';
    themeResetBtn.hidden = true;
    themeSecActions.appendChild(themePreviewBtn);
    themeSecActions.appendChild(themeResetBtn);
    themeSecHead.appendChild(themeSecTitle);
    themeSecHead.appendChild(themeSecActions);
    secTheme.appendChild(themeSecHead);

    // Per-theme live rendering & pointer interaction switches (shown only for live WebGL2 themes)
    function buildThemeToggleRow(idPrefix, label, hintText) {
      const row = createEl('div', 'ag-st-row');
      row.id = idPrefix + '-row';
      row.hidden = true;
      const info = createEl('div', 'ag-st-row-info');
      const lbl = createEl('div', 'ag-st-row-label');
      lbl.appendChild(createEl('span', '', label));
      if (hintText) {
        lbl.appendChild(
          buildHintControl({
            btnId: idPrefix + '-hint-btn',
            tipId: idPrefix + '-hint-tip',
            ariaLabel: label + '说明',
            text: hintText,
            row,
            sec: secTheme
          })
        );
      }
      info.appendChild(lbl);
      const ctrl = createEl('div', 'ag-st-row-ctrl');
      const sw = createSwitch(label, idPrefix + '-sw', '');
      ctrl.appendChild(sw);
      row.appendChild(info);
      row.appendChild(ctrl);
      return { row, sw };
    }

    const bdDynToggle = buildThemeToggleRow(
      'ag-st-bd-dyn',
      '动态渲染',
      '开启后首页与对话页背景持续动态播放；关闭后定格为静态画面，静置时不占 GPU。'
    );
    const bdIntToggle = buildThemeToggleRow(
      'ag-st-bd-int',
      '鼠标交互',
      '开启后背景跟随鼠标移动产生视差与光影反馈，停动后自动休眠；关闭后固定视角。'
    );
    secTheme.appendChild(bdDynToggle.row);
    secTheme.appendChild(bdIntToggle.row);

    // Row: 背景透出方式 (关闭 / 全区模糊 / 边缘渐透 / 通透沉浸)
    const bdStyleRow = createEl('div', 'ag-st-row is-scene-row is-style-row');
    bdStyleRow.id = 'ag-st-bd-style-row';
    const bdStyleInfo = createEl('div', 'ag-st-row-info');
    const bdStyleLabel = createEl('div', 'ag-st-row-label');
    bdStyleLabel.appendChild(createEl('span', '', '背景透出方式'));
    const bdStyleNote = createEl('div', 'ag-st-inline-note ag-st-bd-style-note');
    bdStyleNote.id = 'ag-st-bd-style-note';
    bdStyleInfo.appendChild(bdStyleLabel);
    bdStyleInfo.appendChild(bdStyleNote);
    const bdStyleCtrl = createEl('div', 'ag-st-row-ctrl');
    const bdStyleSeg = createEl('div', 'ag-st-seg is-bd-style');
    bdStyleSeg.id = 'ag-st-bd-style-seg';
    for (let i = 0; i < BACKDROP_STYLE_ITEMS.length; i++) {
      const item = BACKDROP_STYLE_ITEMS[i];
      const b = createEl('button', '', item.label);
      b.type = 'button';
      b.setAttribute('data-bd-style', item.val);
      b.title = item.label + ' · ' + item.note;
      bdStyleSeg.appendChild(b);
    }
    bdStyleCtrl.appendChild(bdStyleSeg);
    bdStyleRow.appendChild(bdStyleInfo);
    bdStyleRow.appendChild(bdStyleCtrl);
    secTheme.appendChild(bdStyleRow);

    function buildSliderRow(field, label, min, max, step, unit, hintText, invert) {
      const row = createEl('div', 'ag-st-row is-slider-row');
      row.setAttribute('data-bd-row', field);
      const info = createEl('div', 'ag-st-row-info');
      const lbl = createEl('div', 'ag-st-row-label');
      lbl.appendChild(createEl('span', '', label));
      if (hintText) {
        lbl.appendChild(
          buildHintControl({
            btnId: 'ag-st-bd-' + field + '-hint-btn',
            tipId: 'ag-st-bd-' + field + '-hint-tip',
            ariaLabel: label + '说明',
            text: hintText,
            row,
            sec: secTheme
          })
        );
      }
      info.appendChild(lbl);
      const ctrl = createEl('div', 'ag-st-row-ctrl is-slider-ctrl');
      const input = createEl('input', 'ag-st-slider');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.setAttribute('data-bd-slider', field);
      input.setAttribute('aria-label', label);
      const valSpan = createEl('span', 'ag-st-slider-val', '--');
      valSpan.setAttribute('data-bd-val', field);
      valSpan.setAttribute('data-unit', unit);
      ctrl.appendChild(input);
      ctrl.appendChild(valSpan);
      row.appendChild(info);
      row.appendChild(ctrl);
      return { row, input, valSpan, field, unit, invert: Boolean(invert) };
    }

    const bdSlidersGrid = createEl('div', 'ag-st-bd-grid');
    const bdSliders = [
      buildSliderRow('chrome', '顶栏与侧栏透明度', 2, 80, 1, '%', '顶栏与左侧边栏的背景透明度，数值越高背景越清晰。', true),
      buildSliderRow('chromeBlur', '侧栏模糊度', 0, 24, 2, 'px', '顶栏与左侧边栏的背景模糊程度，0px 为清晰无模糊。'),
      buildSliderRow('chatCore', '正文区透明度', 0, 20, 1, '%', '中间对话文字区域的背景透明度，0% 为纯实底（最高 20% 以保证阅读清晰）。', true),
      buildSliderRow('chatEdge', '两侧留白透明度', 2, 80, 1, '%', '对话文字左右两侧空白区域的背景透明度，数值越高越通透。', true),
      buildSliderRow('chatFeather', '渐变过渡宽度', 0, 100, 1, '%', '正文区到两侧留白之间的透明度渐变宽度占留白比例（0% 直接切换，100% 铺满留白）。'),
      buildSliderRow('ambientBlur', '背景模糊度', 0, 40, 2, 'px', '对话区底层背景的模糊程度，0px 为清晰原图。'),
      buildSliderRow('edgeReveal', '两侧清晰度', 0, 100, 5, '%', '开启背景模糊时，左右两侧留白还原为清晰原图的比例。')
    ];
    for (let i = 0; i < bdSliders.length; i++) {
      bdSlidersGrid.appendChild(bdSliders[i].row);
    }
    secTheme.appendChild(bdSlidersGrid);

    // Optional per-theme clean chat toggle (e.g., Washi light "对话区隐藏诗词")
    const bdCleanRow = createEl('div', 'ag-st-row');
    bdCleanRow.id = 'ag-st-bd-clean-row';
    bdCleanRow.hidden = true;
    const bdCleanInfo = createEl('div', 'ag-st-row-info');
    const bdCleanLabel = createEl('div', 'ag-st-row-label');
    const bdCleanTitle = createEl('span', '', '对话区隐藏前景装饰');
    bdCleanTitle.id = 'ag-st-bd-clean-title';
    bdCleanLabel.appendChild(bdCleanTitle);
    bdCleanInfo.appendChild(bdCleanLabel);
    const bdCleanCtrl = createEl('div', 'ag-st-row-ctrl');
    const bdCleanSw = createSwitch('对话区隐藏前景装饰', 'ag-st-bd-clean-sw', '');
    bdCleanCtrl.appendChild(bdCleanSw);
    bdCleanRow.appendChild(bdCleanInfo);
    bdCleanRow.appendChild(bdCleanCtrl);
    secTheme.appendChild(bdCleanRow);

    setGrid.appendChild(secTheme);

    // Section: 排版（字体与字号主题，独立叠加于视觉主题）
    const secTypo = createEl('section', 'ag-st-sec ag-st-sec-typography');
    secTypo.id = 'ag-st-sec-typography';
    const typoHead = createEl('div', 'ag-st-sec-head');
    typoHead.appendChild(createEl('h2', 'ag-st-sec-title', '排版'));
    const typoActions = createEl('div', 'ag-st-sec-actions');
    const typoResetBtn = createEl('button', 'ag-st-text-btn', '恢复默认');
    typoResetBtn.id = 'ag-st-typo-reset';
    typoResetBtn.type = 'button';
    typoResetBtn.hidden = true;
    typoActions.appendChild(typoResetBtn);
    typoHead.appendChild(typoActions);
    secTypo.appendChild(typoHead);

    const typoPresetRow = createEl('div', 'ag-st-row is-style-row');
    const typoPresetInfo = createEl('div', 'ag-st-row-info');
    const typoPresetLabel = createEl('div', 'ag-st-row-label');
    typoPresetLabel.appendChild(createEl('span', '', '排版主题'));
    const typoNote = createEl('div', 'ag-st-inline-note ag-st-bd-style-note');
    typoNote.id = 'ag-st-typo-note';
    typoPresetInfo.appendChild(typoPresetLabel);
    typoPresetInfo.appendChild(typoNote);
    const typoPresetCtrl = createEl('div', 'ag-st-row-ctrl');
    const typoPresetSeg = createEl('div', 'ag-st-seg is-bd-style');
    typoPresetSeg.id = 'ag-st-typo-preset-seg';
    for (let i = 0; i < TYPOGRAPHY_PRESET_ITEMS.length; i++) {
      const item = TYPOGRAPHY_PRESET_ITEMS[i];
      const b = createEl('button', '', item.label);
      b.type = 'button';
      b.setAttribute('data-typo-preset', item.val);
      b.title = item.label + ' · ' + item.note;
      typoPresetSeg.appendChild(b);
    }
    typoPresetCtrl.appendChild(typoPresetSeg);
    typoPresetRow.appendChild(typoPresetInfo);
    typoPresetRow.appendChild(typoPresetCtrl);
    secTypo.appendChild(typoPresetRow);

    const typoPreview = createEl('div', 'ag-st-typo-preview');
    const typoPreviewBody = createEl(
      'div',
      'ag-st-typo-preview-body',
      '纸墨留白，字距从容。AgyPrism Typography Preview 0123456789'
    );
    const typoPreviewCode = createEl(
      'code',
      'ag-st-typo-preview-code',
      'const theme = { font: "mono", size: 13, lineHeight: 1.65 };'
    );
    typoPreview.appendChild(typoPreviewBody);
    typoPreview.appendChild(typoPreviewCode);
    secTypo.appendChild(typoPreview);

    const typoGrid = createEl('div', 'ag-st-typo-grid');
    const typoColLeft = createEl('div', 'ag-st-typo-col');
    const typoColRight = createEl('div', 'ag-st-typo-col');

    function buildFontControl(idPrefix, label, options, placeholder) {
      const row = createEl('div', 'ag-st-row is-typo-font-row');
      const info = createEl('div', 'ag-st-row-info');
      const lbl = createEl('div', 'ag-st-row-label');
      lbl.appendChild(createEl('span', '', label));
      info.appendChild(lbl);
      const ctrl = createEl('div', 'ag-st-row-ctrl is-typo-font-ctrl');

      const dd = createEl('div', 'ag-st-dd');
      const btn = createEl('button', 'ag-st-dd-trigger');
      btn.id = idPrefix + '-trigger';
      btn.type = 'button';
      btn.setAttribute('aria-haspopup', 'listbox');
      btn.setAttribute('aria-expanded', 'false');
      btn.setAttribute('aria-label', label);
      const labelEl = createEl('span', 'ag-st-dd-label', options[0] ? options[0].label : '');
      const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chevron.setAttribute('class', 'ag-st-dd-chevron');
      chevron.setAttribute('viewBox', '0 0 12 12');
      chevron.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M2.5 4.25L6 7.75L9.5 4.25');
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', '1.4');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      chevron.appendChild(path);
      btn.appendChild(labelEl);
      btn.appendChild(chevron);

      const menu = createEl('div', 'ag-st-dd-menu');
      menu.setAttribute('role', 'listbox');
      menu.setAttribute('aria-label', label);
      menu.hidden = true;

      const searchBar = createEl('div', 'ag-st-dd-search-bar');
      const searchInput = createEl('input', 'ag-st-dd-search');
      searchInput.type = 'text';
      searchInput.placeholder = '搜索本机字体…';
      searchInput.setAttribute('aria-label', '搜索' + label);
      const refreshBtn = createEl('button', 'ag-st-dd-refresh', '↻');
      refreshBtn.type = 'button';
      refreshBtn.title = '刷新本机已安装字体';
      refreshBtn.setAttribute('aria-label', '刷新本机已安装字体');
      searchBar.appendChild(searchInput);
      searchBar.appendChild(refreshBtn);
      menu.appendChild(searchBar);

      const listEl = createEl('div', 'ag-st-dd-list');
      menu.appendChild(listEl);

      dd.appendChild(btn);
      dd.appendChild(menu);

      const input = createEl('input', 'ag-st-input');
      input.id = idPrefix + '-input';
      input.type = 'text';
      input.maxLength = 160;
      input.placeholder = placeholder;
      input.setAttribute('aria-label', label + '自定义字体名');
      input.hidden = true;
      ctrl.appendChild(dd);
      ctrl.appendChild(input);
      row.appendChild(info);
      row.appendChild(ctrl);
      return { row, dd, btn, labelEl, menu, searchInput, refreshBtn, listEl, input, options, currentVal: '' };
    }

    const typoSansCtrl = buildFontControl('ag-st-typo-sans', '正文字体', TYPO_SANS_OPTIONS, '输入本机字体名，如 LXGW WenKai');
    const typoMonoCtrl = buildFontControl('ag-st-typo-mono', '代码字体', TYPO_MONO_OPTIONS, '输入本机等宽字体，如 Maple Mono');
    typoColLeft.appendChild(typoSansCtrl.row);
    typoColLeft.appendChild(typoMonoCtrl.row);

    const typoDensityRow = createEl('div', 'ag-st-row');
    const typoDensityInfo = createEl('div', 'ag-st-row-info');
    const typoDensityLabel = createEl('div', 'ag-st-row-label');
    typoDensityLabel.appendChild(createEl('span', '', '界面密度'));
    typoDensityInfo.appendChild(typoDensityLabel);
    const typoDensityCtrl = createEl('div', 'ag-st-row-ctrl');
    const typoDensitySeg = createEl('div', 'ag-st-seg');
    typoDensitySeg.id = 'ag-st-typo-density-seg';
    for (let i = 0; i < UI_DENSITY_ITEMS.length; i++) {
      const item = UI_DENSITY_ITEMS[i];
      const b = createEl('button', '', item.label);
      b.type = 'button';
      b.setAttribute('data-typo-density', item.val);
      typoDensitySeg.appendChild(b);
    }
    typoDensityCtrl.appendChild(typoDensitySeg);
    typoDensityRow.appendChild(typoDensityInfo);
    typoDensityRow.appendChild(typoDensityCtrl);
    typoColLeft.appendChild(typoDensityRow);

    function buildTypoSliderRow(field, label, min, max, step, unit) {
      const row = createEl('div', 'ag-st-row is-slider-row');
      const info = createEl('div', 'ag-st-row-info');
      const lbl = createEl('div', 'ag-st-row-label');
      lbl.appendChild(createEl('span', '', label));
      info.appendChild(lbl);
      const ctrl = createEl('div', 'ag-st-row-ctrl is-slider-ctrl');
      const input = createEl('input', 'ag-st-slider');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.setAttribute('data-typo-slider', field);
      input.setAttribute('aria-label', label);
      const valSpan = createEl('span', 'ag-st-slider-val', '--');
      valSpan.setAttribute('data-typo-val', field);
      ctrl.appendChild(input);
      ctrl.appendChild(valSpan);
      row.appendChild(info);
      row.appendChild(ctrl);
      return { row, input, valSpan, field, unit };
    }

    const typoSliders = [
      buildTypoSliderRow('chatFontSize', '正文字号', 12, 22, 1, 'px'),
      buildTypoSliderRow('codeFontSize', '代码字号', 11, 20, 1, 'px'),
      buildTypoSliderRow('lineHeight', '正文行高', 1.35, 1.95, 0.05, '')
    ];
    for (let i = 0; i < typoSliders.length; i++) {
      typoColRight.appendChild(typoSliders[i].row);
    }

    typoGrid.appendChild(typoColLeft);
    typoGrid.appendChild(typoColRight);
    secTypo.appendChild(typoGrid);
    setGrid.appendChild(secTypo);

    // Section: 显示
    const secDisplay = createEl('section', 'ag-st-sec ag-st-sec-display');
    secDisplay.appendChild(createEl('h2', 'ag-st-sec-title', '显示'));
    secDisplay.appendChild(
      buildSegmentRow('状态栏', 'telemetryLayout', [
        { val: 'compact', label: '精简' },
        { val: 'detailed', label: '详细' }
      ])
    );
    secDisplay.appendChild(
      buildSegmentRow('缓存口径', 'telemetryCacheMode', [
        { val: 'step', label: '单步' },
        { val: 'session', label: '整场' }
      ])
    );

    const resRow = createEl('div', 'ag-st-row is-scene-row');
    resRow.id = 'ag-st-res-row';
    const resInfo = createEl('div', 'ag-st-row-info');
    const resLabel = createEl('div', 'ag-st-row-label');
    resLabel.appendChild(createEl('span', '', '分辨率'));
    const resNote = createEl('div', 'ag-st-inline-note');
    resNote.id = 'ag-st-res-note';
    resLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-res-hint-btn',
        tipId: 'ag-st-res-hint-tip',
        ariaLabel: '分辨率说明',
        nodes: [resNote],
        row: resRow,
        sec: secDisplay,
        up: true
      })
    );
    resInfo.appendChild(resLabel);
    const resCtrl = createEl('div', 'ag-st-row-ctrl');
    const resSeg = createEl('div', 'ag-st-seg is-quad');
    resSeg.setAttribute('data-set-seg', 'sceneResolution');
    for (let i = 0; i < SCENE_RES_TIERS.length; i++) {
      const tier = SCENE_RES_TIERS[i];
      const b = createEl('button', '', tier.name);
      b.type = 'button';
      b.setAttribute('data-val', tier.val);
      resSeg.appendChild(b);
    }
    resCtrl.appendChild(resSeg);
    resRow.appendChild(resInfo);
    resRow.appendChild(resCtrl);
    secDisplay.appendChild(resRow);

    const qualityRow = createEl('div', 'ag-st-row is-scene-row');
    qualityRow.id = 'ag-st-quality-row';
    const qualityInfo = createEl('div', 'ag-st-row-info');
    const qualityLabel = createEl('div', 'ag-st-row-label');
    qualityLabel.appendChild(createEl('span', '', '画质'));
    const qualityNote = createEl('div', 'ag-st-inline-note');
    qualityNote.id = 'ag-st-quality-note';
    qualityLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-quality-hint-btn',
        tipId: 'ag-st-quality-hint-tip',
        ariaLabel: '画质说明',
        nodes: [qualityNote],
        row: qualityRow,
        sec: secDisplay,
        up: true
      })
    );
    qualityInfo.appendChild(qualityLabel);
    const qualityCtrl = createEl('div', 'ag-st-row-ctrl');
    const qualitySeg = createEl('div', 'ag-st-seg is-quad');
    qualitySeg.setAttribute('data-set-seg', 'sceneQuality');
    for (let i = 0; i < SCENE_QUALITY_ITEMS.length; i++) {
      const item = SCENE_QUALITY_ITEMS[i];
      const b = createEl('button', '', item.label);
      b.type = 'button';
      b.setAttribute('data-val', item.val);
      const tip = item.label + ' · ' + item.note;
      b.title = tip;
      b.setAttribute('aria-label', tip);
      qualitySeg.appendChild(b);
    }
    qualityCtrl.appendChild(qualitySeg);
    qualityRow.appendChild(qualityInfo);
    qualityRow.appendChild(qualityCtrl);
    secDisplay.appendChild(qualityRow);

    // Section: 功能（横向网格矩阵，避免高瘦单列留白）
    const secMods = createEl('section', 'ag-st-sec ag-st-sec-modules');
    secMods.appendChild(createEl('h2', 'ag-st-sec-title', '功能'));
    const modGrid = createEl('div', 'ag-st-mod-grid');
    for (let i = 0; i < MODULE_ITEMS.length; i++) {
      const m = MODULE_ITEMS[i];
      const row = createEl('div', 'ag-st-row ag-st-mod-item');
      const info = createEl('div', 'ag-st-row-info');
      const lbl = createEl('div', 'ag-st-row-label');
      lbl.appendChild(createEl('span', '', m.label));
      if (m.hint) {
        lbl.appendChild(
          buildHintControl({
            btnId: 'ag-st-mod-' + m.key + '-hint-btn',
            tipId: 'ag-st-mod-' + m.key + '-hint-tip',
            ariaLabel: m.label + '说明',
            text: m.hint,
            row,
            sec: secMods,
            up: true
          })
        );
      }
      const tag = createEl('span', 'ag-st-uninstalled', '未安装');
      tag.setAttribute('data-mod-tag', m.key);
      tag.style.display = 'none';
      lbl.appendChild(tag);
      info.appendChild(lbl);

      const ctrl = createEl('div', 'ag-st-row-ctrl');
      ctrl.appendChild(createSwitch(m.label, '', m.key));

      row.appendChild(info);
      row.appendChild(ctrl);
      modGrid.appendChild(row);
    }
    secMods.appendChild(modGrid);
    setGrid.appendChild(secMods);
    setGrid.appendChild(secDisplay);

    // Section: 系统
    const secSys = createEl('section', 'ag-st-sec ag-st-sec-system');
    secSys.appendChild(createEl('h2', 'ag-st-sec-title', '系统与反馈'));

    const verRow = createEl('div', 'ag-st-row');
    verRow.id = 'ag-st-upd-row';
    const verInfo = createEl('div', 'ag-st-row-info');
    const verLabel = createEl('div', 'ag-st-row-label');
    const verDot = createEl('i', 'ag-st-dot is-warn');
    verDot.id = 'ag-st-ver-dot';
    verDot.style.display = 'none';
    verLabel.appendChild(verDot);
    verLabel.appendChild(createEl('span', '', '版本'));
    const verNum = createEl('span', 'ag-st-ver', 'v--');
    verNum.id = 'ag-st-ver';
    verLabel.appendChild(verNum);
    verLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-upd-hint-btn',
        tipId: 'ag-st-upd-hint-tip',
        ariaLabel: '检查更新与自动更新说明',
        text: '点击「检查更新」立即检测 GitHub 新版本；勾选「自动更新」后将在后台定期检测并自动热替换更新。',
        row: verRow,
        sec: secSys,
        up: true
      })
    );
    const updNote = createEl('div', 'ag-st-inline-note');
    updNote.id = 'ag-st-upd-note';
    updNote.hidden = true;
    verInfo.appendChild(verLabel);
    verInfo.appendChild(updNote);

    const verCtrl = createEl('div', 'ag-st-row-ctrl');
    const autoChk = createEl('button', 'ag-st-chk');
    autoChk.id = 'ag-st-autoupd-sw';
    autoChk.type = 'button';
    autoChk.setAttribute('role', 'checkbox');
    autoChk.setAttribute('aria-checked', 'false');
    autoChk.setAttribute('aria-label', '自动更新');
    autoChk.title = '勾选后自动检查并静默安装新版本';
    const autoChkBox = createEl('span', 'ag-st-chk-box');
    autoChkBox.setAttribute('aria-hidden', 'true');
    const autoChkSvg = createSvgEl('svg', { width: '10', height: '10', viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': 'true' });
    if (autoChkSvg) {
      autoChkSvg.appendChild(createSvgEl('path', { d: 'M2.3 6.2L4.9 8.8L9.8 3.5', stroke: 'currentColor', 'stroke-width': '1.85', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      autoChkBox.appendChild(autoChkSvg);
    }
    autoChk.appendChild(autoChkBox);
    autoChk.appendChild(createEl('span', 'ag-st-chk-label', '自动更新'));

    const rbBtn = createEl('button', 'ag-st-text-btn', '回滚');
    rbBtn.id = 'ag-st-rb-btn';
    rbBtn.type = 'button';
    rbBtn.style.display = 'none';
    const updBtn = createEl('button', 'ag-st-btn', '检查更新');
    updBtn.id = 'ag-st-upd-btn';
    updBtn.type = 'button';
    verCtrl.appendChild(autoChk);
    verCtrl.appendChild(rbBtn);
    verCtrl.appendChild(updBtn);

    const prog = createEl('div', 'ag-st-prog');
    prog.id = 'ag-st-prog';
    const progBar = createEl('i');
    progBar.id = 'ag-st-prog-bar';
    prog.appendChild(progBar);

    verRow.appendChild(verInfo);
    verRow.appendChild(verCtrl);
    verRow.appendChild(prog);
    secSys.appendChild(verRow);

    const docRow = createEl('div', 'ag-st-row');
    const docInfo = createEl('div', 'ag-st-row-info');
    const docLabel = createEl('div', 'ag-st-row-label');
    const docDot = createEl('i', 'ag-st-dot is-idle');
    docDot.id = 'ag-st-doc-dot';
    docLabel.appendChild(docDot);
    docLabel.appendChild(createEl('span', '', '连接'));
    const docNote = createEl('div', 'ag-st-inline-note');
    docNote.id = 'ag-st-doc-note';
    docNote.hidden = true;
    docInfo.appendChild(docLabel);
    docInfo.appendChild(docNote);

    const docCtrl = createEl('div', 'ag-st-row-ctrl');
    const docBtn = createEl('button', 'ag-st-text-btn', '重检');
    docBtn.id = 'ag-st-doc-btn';
    docBtn.type = 'button';
    docCtrl.appendChild(docBtn);
    docRow.appendChild(docInfo);
    docRow.appendChild(docCtrl);
    secSys.appendChild(docRow);

    const dirRow = createEl('div', 'ag-st-row');
    const dirInfo = createEl('div', 'ag-st-row-info');
    dirInfo.appendChild(createEl('div', 'ag-st-row-label', '配置与主题目录'));
    const dirNote = createEl('div', 'ag-st-inline-note');
    dirNote.id = 'ag-st-dir-note';
    dirNote.hidden = true;
    dirInfo.appendChild(dirNote);
    const dirCtrl = createEl('div', 'ag-st-row-ctrl');
    const themesDirBtn = createEl('button', 'ag-st-btn', '主题目录');
    themesDirBtn.id = 'ag-st-themes-dir-btn';
    themesDirBtn.type = 'button';
    const dirBtn = createEl('button', 'ag-st-btn', '配置目录');
    dirBtn.id = 'ag-st-dir-btn';
    dirBtn.type = 'button';
    dirCtrl.appendChild(themesDirBtn);
    dirCtrl.appendChild(dirBtn);
    dirRow.appendChild(dirInfo);
    dirRow.appendChild(dirCtrl);
    secSys.appendChild(dirRow);

    // 配置快照导出与导入行
    const snapRow = createEl('div', 'ag-st-row');
    const snapInfo = createEl('div', 'ag-st-row-info');
    snapInfo.appendChild(createEl('div', 'ag-st-row-label', '配置快照备份'));
    snapInfo.appendChild(createEl('div', 'ag-st-inline-note', '一键导出或导入 config / custom.css / i18n 覆写'));
    const snapCtrl = createEl('div', 'ag-st-row-ctrl');
    const exportBtn = createEl('button', 'ag-st-btn', '导出快照');
    exportBtn.id = 'ag-st-export-profile-btn';
    exportBtn.type = 'button';
    const importBtn = createEl('button', 'ag-st-btn', '导入快照');
    importBtn.id = 'ag-st-import-profile-btn';
    importBtn.type = 'button';
    const importFile = createEl('input', '');
    importFile.id = 'ag-st-import-profile-file';
    importFile.type = 'file';
    importFile.accept = '.json,application/json';
    importFile.hidden = true;
    snapCtrl.appendChild(exportBtn);
    snapCtrl.appendChild(importBtn);
    snapCtrl.appendChild(importFile);
    snapRow.appendChild(snapInfo);
    snapRow.appendChild(snapCtrl);
    secSys.appendChild(snapRow);

    // 问题反馈 (GitHub Issues) 挂载行：置于系统与反馈底部，支持查看列表与预填环境信息一键提 Issue
    const issueRow = createEl('div', 'ag-st-row');
    issueRow.id = 'ag-st-issue-row';
    const issueInfo = createEl('div', 'ag-st-row-info');
    const issueLabel = createEl('div', 'ag-st-row-label');
    issueLabel.appendChild(createEl('span', '', '问题反馈'));
    issueLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-issue-hint-btn',
        tipId: 'ag-st-issue-hint-tip',
        ariaLabel: '问题反馈说明',
        text: '前往 GitHub Issues 报告 Bug 或提交需求建议，系统会自动附带当前插件版本、操作系统与主题诊断信息。',
        row: issueRow,
        sec: secSys,
        up: true
      })
    );
    const issueNote = createEl('div', 'ag-st-inline-note', '遇到问题或有新功能想法？欢迎提交 GitHub Issue');
    issueInfo.appendChild(issueLabel);
    issueInfo.appendChild(issueNote);

    const issueCtrl = createEl('div', 'ag-st-row-ctrl');
    const issueListBtn = createEl('button', 'ag-st-text-btn', '查看 Issues');
    issueListBtn.id = 'ag-st-issue-list-btn';
    issueListBtn.type = 'button';
    const issueNewBtn = createEl('button', 'ag-st-btn', '提交问题');
    issueNewBtn.id = 'ag-st-issue-new-btn';
    issueNewBtn.type = 'button';
    issueCtrl.appendChild(issueListBtn);
    issueCtrl.appendChild(issueNewBtn);
    issueRow.appendChild(issueInfo);
    issueRow.appendChild(issueCtrl);
    secSys.appendChild(issueRow);

    // 独立通栏卡片：本地会话缓存体检与回收站清理（按需扫描，平时零常驻开销）
    const secCache = createEl('section', 'ag-st-sec ag-st-sec-cache');
    secCache.id = 'ag-st-brain-cache-box';
    secCache.innerHTML =
      '<div class="ag-st-sec-head ag-st-cache-head">' +
      '<div class="ag-st-cache-title-group">' +
      '<h2 class="ag-st-sec-title">本地会话缓存体检（brain/）</h2>' +
      '<div class="ag-st-inline-note" id="ag-st-cache-note">按需扫描临时脚本、上传附件与浏览器截图；默认移入回收站并保护 24h 内活跃会话</div>' +
      '</div>' +
      '<div class="ag-st-row-ctrl">' +
      '<button type="button" id="ag-st-cache-open-btn" class="ag-st-btn">打开目录</button>' +
      '<button type="button" id="ag-st-cache-scan-btn" class="ag-st-btn">扫描缓存</button>' +
      '</div>' +
      '</div>' +
      '<div class="ag-st-cache-body" id="ag-st-cache-body" hidden></div>';

    // 工作台增强与自动切主题卡片
    const secWb = createEl('section', 'ag-st-sec ag-st-sec-workbench');
    secWb.id = 'ag-st-workbench-sec';
    secWb.appendChild(createEl('h2', 'ag-st-sec-title', '工作台增强与自动切主题'));

    function makeToggleRow(id, label, note) {
      const row = createEl('div', 'ag-st-row');
      const info = createEl('div', 'ag-st-row-info');
      info.appendChild(createEl('div', 'ag-st-row-label', label));
      if (note) info.appendChild(createEl('div', 'ag-st-inline-note', note));
      const sw = createEl('button', 'ag-st-sw');
      sw.id = id;
      sw.type = 'button';
      sw.setAttribute('role', 'switch');
      sw.setAttribute('aria-checked', 'false');
      sw.appendChild(createEl('span', 'ag-st-sw-thumb'));
      row.appendChild(info);
      row.appendChild(sw);
      return { row, sw };
    }

    const privacyRow = createEl('div', 'ag-st-row');
    const privacyInfo = createEl('div', 'ag-st-row-info');
    privacyInfo.appendChild(createEl('div', 'ag-st-row-label', '隐私脱敏 / 截屏模式'));
    privacyInfo.appendChild(
      createEl(
        'div',
        'ag-st-inline-note',
        '轻度：模糊侧栏标题、路径与配额；深度：同步模糊当前对话正文（悬停临时查看，Alt+Shift+P 循环切换）'
      )
    );
    const privacyCtrl = createEl('div', 'ag-st-row-ctrl');
    const privacySeg = createEl('div', 'ag-st-seg');
    privacySeg.id = 'ag-st-privacy-seg';
    const PRIVACY_LEVELS = [
      { val: 'off', label: '关闭' },
      { val: 'light', label: '轻度' },
      { val: 'deep', label: '深度' },
    ];
    const privacyBtns = [];
    for (let i = 0; i < PRIVACY_LEVELS.length; i++) {
      const item = PRIVACY_LEVELS[i];
      const b = createEl('button', '', item.label);
      b.type = 'button';
      b.setAttribute('data-privacy-mode', item.val);
      b.setAttribute('aria-pressed', 'false');
      privacySeg.appendChild(b);
      privacyBtns.push(b);
    }
    privacyCtrl.appendChild(privacySeg);
    privacyRow.appendChild(privacyInfo);
    privacyRow.appendChild(privacyCtrl);
    dom.privacySeg = privacySeg;
    dom.privacyBtns = privacyBtns;
    secWb.appendChild(privacyRow);

    const soundRow = makeToggleRow('ag-st-notify-sound-sw', '任务提醒主题微音效', '窗口失焦时针对等待审批与长任务完成播放轻量合成音');
    dom.notifySoundSw = soundRow.sw;
    secWb.appendChild(soundRow.row);

    const desktopNotifyRow = makeToggleRow('ag-st-notify-desktop-sw', '长任务跨桌面系统通知', '切屏或最小化时通过系统原生通知提醒任务完成、等待审批与异常中断');
    dom.notifyDesktopSw = desktopNotifyRow.sw;
    secWb.appendChild(desktopNotifyRow.row);

    const sendFxRow = makeToggleRow('ag-st-send-effect-sw', '消息发送与输入岛主题光效', 'Enter 发送时的主题光纹微粒，以及输入岛上下边缘跟随鼠标滑移的主题流光');
    dom.sendEffectSw = sendFxRow.sw;
    secWb.appendChild(sendFxRow.row);

    const powerRow = makeToggleRow('ag-st-adaptive-power-sw', '离电 / 低帧自适应省电', '笔记本离电时自动降频，低电量（≤25%）或连续掉帧时自动定格/降档省电');
    dom.adaptivePowerSw = powerRow.sw;
    secWb.appendChild(powerRow.row);

    const schedRow = makeToggleRow('ag-st-autotheme-sw', '三段式昼夜节律自动切主题', '按白天 / 夜晚 / 深夜护眼三段时段自动切换主题（快捷键 Alt+K 可呼出全局命令面板）');
    dom.autoThemeSw = schedRow.sw;
    secWb.appendChild(schedRow.row);

    const atPanel = createEl('div', 'ag-st-at-panel');
    atPanel.id = 'ag-st-autotheme-panel';
    atPanel.hidden = true;
    dom.autoThemePanel = atPanel;

    const schedGrid = createEl('div', 'ag-st-at-grid');
    schedGrid.id = 'ag-st-autotheme-grid';
    schedGrid.innerHTML =
      '<label class="ag-st-at-field"><span>白天主题</span><select id="ag-st-at-day-theme" class="ag-st-input"></select></label>' +
      '<label class="ag-st-at-field"><span>白天起始(时)</span><input id="ag-st-at-day-hour" class="ag-st-input" type="number" min="0" max="23" value="7" /></label>' +
      '<label class="ag-st-at-field"><span>夜晚主题</span><select id="ag-st-at-night-theme" class="ag-st-input"></select></label>' +
      '<label class="ag-st-at-field"><span>夜晚起始(时)</span><input id="ag-st-at-night-hour" class="ag-st-input" type="number" min="0" max="23" value="19" /></label>' +
      '<label class="ag-st-at-field"><span>深夜护眼主题</span><select id="ag-st-at-late-theme" class="ag-st-input"></select></label>' +
      '<label class="ag-st-at-field"><span>深夜起始(时)</span><input id="ag-st-at-late-hour" class="ag-st-input" type="number" min="0" max="23" value="23" /></label>';
    atPanel.appendChild(schedGrid);

    const wsWrap = createEl('div', 'ag-st-at-ws');
    wsWrap.innerHTML =
      '<div class="ag-st-row-label">按工作区关键词绑定主题</div>' +
      '<div class="ag-st-inline-note">每行一条，格式：关键词=主题ID（例如 my-app=主题ID）</div>' +
      '<textarea id="ag-st-at-ws-rules" class="ag-st-textarea" rows="2" placeholder="例如：\nfrontend=theme-a\nbackend=theme-b"></textarea>' +
      '<div class="ag-st-at-actions"><button type="button" id="ag-st-at-save-btn" class="ag-st-btn">保存自动切主题规则</button></div>';
    atPanel.appendChild(wsWrap);
    secWb.appendChild(atPanel);

    // 快捷提示词模板卡片
    const secPrompts = createEl('section', 'ag-st-sec ag-st-sec-prompts');
    secPrompts.id = 'ag-st-prompts-sec';
    secPrompts.appendChild(createEl('h2', 'ag-st-sec-title', '快捷提示词模板（输入框 ;; 或 Alt+/ 呼出）'));
    const promptListEl = createEl('div', 'ag-st-pp-list');
    promptListEl.id = 'ag-st-prompts-list';
    secPrompts.appendChild(promptListEl);

    const promptForm = createEl('div', 'ag-st-pp-form');
    promptForm.innerHTML =
      '<div class="ag-st-pp-form-row">' +
      '<input id="ag-st-pp-title" class="ag-st-input" type="text" maxlength="48" placeholder="模板标题（如：先给方案）" />' +
      '<input id="ag-st-pp-trigger" class="ag-st-input" type="text" maxlength="24" placeholder="短码（可选，如 plan）" />' +
      '</div>' +
      '<textarea id="ag-st-pp-content" class="ag-st-textarea" rows="2" placeholder="提示词正文（支持 {{selection}} 占位符）"></textarea>' +
      '<div class="ag-st-at-actions"><button type="button" id="ag-st-pp-add-btn" class="ag-st-btn">添加快捷提示词</button></div>';
    secPrompts.appendChild(promptForm);

    setGrid.appendChild(secSys);
    setGrid.appendChild(secCache);
    setGrid.appendChild(secWb);
    setGrid.appendChild(secPrompts);
    settingsPanel.appendChild(setGrid);

    main.appendChild(galleryPanel);
    main.appendChild(settingsPanel);
    scroller.appendChild(main);

    // Floating Large Real-Time Backdrop Preview Card (GPU-identical PRESENT_FS compositor + mini Chat UI)
    const previewCard = createEl('aside', 'ag-st-pv-card');
    previewCard.id = 'ag-st-bd-preview';
    previewCard.setAttribute('role', 'region');
    previewCard.setAttribute('aria-label', '对话背景实时预览');
    previewCard.hidden = true;

    const previewHead = createEl('div', 'ag-st-pv-head');
    const previewLead = createEl('div', 'ag-st-pv-lead');
    const previewTitle = createEl('span', 'ag-st-pv-title', '实时预览');
    const previewStyleBadge = createEl('span', 'ag-st-pv-badge', '边缘渐透');
    previewLead.appendChild(previewTitle);
    previewLead.appendChild(previewStyleBadge);

    const previewMeta = createEl('div', 'ag-st-pv-meta');
    const previewParamPill = createEl('span', 'ag-st-pv-param', '');
    previewParamPill.hidden = true;
    const previewPinBtn = createEl('button', 'ag-st-pv-act', '固定');
    previewPinBtn.type = 'button';
    previewPinBtn.setAttribute('aria-pressed', 'false');
    const previewCloseBtn = createEl('button', 'ag-st-pv-act is-close', '×');
    previewCloseBtn.type = 'button';
    previewCloseBtn.setAttribute('aria-label', '关闭预览');
    previewMeta.appendChild(previewParamPill);
    previewMeta.appendChild(previewPinBtn);
    previewMeta.appendChild(previewCloseBtn);
    previewHead.appendChild(previewLead);
    previewHead.appendChild(previewMeta);

    const previewStage = createEl('div', 'ag-st-pv-stage');
    const previewCanvas = createEl('canvas', 'ag-st-pv-canvas');
    previewCanvas.width = 1280;
    previewCanvas.height = 800;
    previewStage.appendChild(previewCanvas);

    const previewUi = createEl('div', 'ag-st-pv-ui');
    previewUi.setAttribute('aria-hidden', 'true');

    // Miniature Top Chrome Bar
    const pvTop = createEl('div', 'ag-st-pv-top');
    const pvBrand = createEl('div', 'ag-st-pv-top-left');
    pvBrand.appendChild(createEl('i', 'ag-st-pv-brand-dot'));
    pvBrand.appendChild(createEl('span', 'ag-st-pv-crumb', 'AgyPrism / 对话界面实时预览'));
    const pvWinDots = createEl('div', 'ag-st-pv-win-dots');
    pvWinDots.appendChild(createEl('i'));
    pvWinDots.appendChild(createEl('i'));
    pvWinDots.appendChild(createEl('i'));
    pvTop.appendChild(pvBrand);
    pvTop.appendChild(pvWinDots);
    previewUi.appendChild(pvTop);

    // Miniature Left Sidebar
    const pvSb = createEl('div', 'ag-st-pv-sb');
    const pvSbNew = createEl('div', 'ag-st-pv-sb-new');
    pvSbNew.appendChild(createEl('i', 'ag-st-pv-plus'));
    pvSbNew.appendChild(createEl('span', '', '新建对话'));
    pvSb.appendChild(pvSbNew);

    const pvSbRows = [
      { text: '对话背景设置', on: true },
      { text: '主题透明度调整', on: false },
      { text: '浅色对比度检查', on: false },
      { text: '自定义壁纸接入指南', on: false }
    ];
    for (let i = 0; i < pvSbRows.length; i++) {
      const r = createEl('div', 'ag-st-pv-sb-row' + (pvSbRows[i].on ? ' is-on' : ''));
      r.appendChild(createEl('span', '', pvSbRows[i].text));
      pvSb.appendChild(r);
    }
    const pvZoneChrome = createEl('span', 'ag-st-pv-zone-tag is-chrome', '顶栏与侧栏');
    pvSb.appendChild(pvZoneChrome);
    const pvSbFoot = createEl('div', 'ag-st-pv-sb-foot', '系统设置');
    pvSb.appendChild(pvSbFoot);
    previewUi.appendChild(pvSb);

    // Miniature Main Rounded Inset Chat Pane
    const pvMain = createEl('div', 'ag-st-pv-main');
    const pvZoneWingL = createEl('span', 'ag-st-pv-zone-tag is-wing-l', '两侧留白');
    const pvZoneCore = createEl('span', 'ag-st-pv-zone-tag is-core', '正文区');
    const pvZoneWingR = createEl('span', 'ag-st-pv-zone-tag is-wing-r', '两侧留白');
    pvMain.appendChild(pvZoneWingL);
    pvMain.appendChild(pvZoneCore);
    pvMain.appendChild(pvZoneWingR);

    const pvCol = createEl('div', 'ag-st-pv-col');
    const pvMessages = createEl('div', 'ag-st-pv-msgs');

    const pvUserWrap = createEl('div', 'ag-st-pv-user-wrap');
    pvUserWrap.appendChild(createEl('div', 'ag-st-pv-user', '中间文字保持清晰，左右空白自然透出背景'));
    pvMessages.appendChild(pvUserWrap);

    const pvAssist = createEl('div', 'ag-st-pv-assist');
    pvAssist.appendChild(createEl('div', 'ag-st-pv-h', '实时预览当前背景参数'));
    pvAssist.appendChild(createEl('p', 'ag-st-pv-p', '中间正文区保持较低透明度确保阅读清晰，左右两侧留白随窗口宽度平滑渐变透出背景。'));

    const pvCode = createEl('div', 'ag-st-pv-code');
    pvCode.appendChild(createEl('div', 'ag-st-pv-code-line', 'chatVeil = mix(chatCore, chatEdge, wing);'));
    pvCode.appendChild(createEl('div', 'ag-st-pv-code-line is-dim', 'blurMix  = clamp(1.0 - wingBlur * edgeReveal);'));
    pvAssist.appendChild(pvCode);
    pvMessages.appendChild(pvAssist);

    const pvComposer = createEl('div', 'ag-st-pv-composer');
    pvComposer.appendChild(createEl('div', 'ag-st-pv-comp-input', '向智能体提问，键入 @ 引用上下文…'));
    const pvCompFoot = createEl('div', 'ag-st-pv-comp-foot');
    pvCompFoot.appendChild(createEl('span', 'ag-st-pv-comp-chip', 'Gemini · 自动'));
    pvCompFoot.appendChild(createEl('i', 'ag-st-pv-send'));
    pvComposer.appendChild(pvCompFoot);

    pvCol.appendChild(pvMessages);
    pvCol.appendChild(pvComposer);
    pvMain.appendChild(pvCol);
    previewUi.appendChild(pvMain);

    previewStage.appendChild(previewUi);
    previewCard.appendChild(previewHead);
    previewCard.appendChild(previewStage);

    const toast = createEl('div', 'ag-st-toast');
    toast.id = 'ag-st-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');

    app.appendChild(topbar);
    app.appendChild(scroller);
    app.appendChild(previewCard);
    app.appendChild(toast);
    document.body.appendChild(app);

    dom.tabBtns = [tabGallery, tabSettings];
    dom.themeNotice = themeNotice;
    dom.themeNoticeText = themeNoticeText;
    dom.themeErrorsBanner = themeErrorsBanner;
    dom.themeErrorsTitle = themeErrorsTitle;
    dom.themeErrorsList = themeErrorsList;
    dom.themeErrorsDirBtn = themeErrorsDirBtn;
    dom.galleryPanel = galleryPanel;
    dom.settingsPanel = settingsPanel;
    dom.secTheme = secTheme;
    dom.themeSecTitle = themeSecTitle;
    dom.themePreviewBtn = themePreviewBtn;
    dom.themeResetBtn = themeResetBtn;
    dom.previewCard = previewCard;
    dom.previewStage = previewStage;
    dom.previewCanvas = previewCanvas;
    dom.previewTitle = previewTitle;
    dom.previewStyleBadge = previewStyleBadge;
    dom.previewParamPill = previewParamPill;
    dom.previewPinBtn = previewPinBtn;
    dom.previewCloseBtn = previewCloseBtn;
    dom.previewZones = { chrome: pvZoneChrome, core: pvZoneCore, wingL: pvZoneWingL, wingR: pvZoneWingR };
    dom.bdStyleSeg = bdStyleSeg;
    dom.bdStyleBtns = Array.prototype.slice.call(bdStyleSeg.querySelectorAll('button[data-bd-style]'));
    dom.bdStyleNote = bdStyleNote;
    dom.bdSliders = bdSliders;
    dom.bdCleanRow = bdCleanRow;
    dom.bdCleanTitle = bdCleanTitle;
    dom.bdCleanSw = bdCleanSw;
    dom.bdDynRow = bdDynToggle.row;
    dom.bdDynSw = bdDynToggle.sw;
    dom.bdIntRow = bdIntToggle.row;
    dom.bdIntSw = bdIntToggle.sw;
    dom.secDisplay = secDisplay;
    dom.secMods = secMods;
    dom.secTypo = secTypo;
    dom.typoResetBtn = typoResetBtn;
    dom.typoPresetSeg = typoPresetSeg;
    dom.typoPresetBtns = Array.prototype.slice.call(typoPresetSeg.querySelectorAll('button[data-typo-preset]'));
    dom.typoNote = typoNote;
    dom.typoPreviewBody = typoPreviewBody;
    dom.typoPreviewCode = typoPreviewCode;
    dom.typoSansDd = typoSansCtrl;
    dom.typoMonoDd = typoMonoCtrl;
    dom.typoSliders = typoSliders;
    dom.typoDensitySeg = typoDensitySeg;
    dom.typoDensityBtns = Array.prototype.slice.call(typoDensitySeg.querySelectorAll('button[data-typo-density]'));
    dom.scroller = scroller;
    dom.grid = grid;
    dom.segRows = [];
    document.querySelectorAll('[data-set-seg]').forEach((seg) => {
      dom.segRows.push({
        key: seg.getAttribute('data-set-seg'),
        el: seg,
        buttons: Array.prototype.slice.call(seg.querySelectorAll('button[data-val]'))
      });
    });
    for (let i = 0; i < MODULE_ITEMS.length; i++) {
      const k = MODULE_ITEMS[i].key;
      dom.modSwByKey[k] = document.querySelector('[data-set-mod="' + k + '"]');
      dom.modTagByKey[k] = document.querySelector('[data-mod-tag="' + k + '"]');
    }
    dom.resRow = resRow;
    dom.resSeg = resSeg;
    dom.resNote = resNote;
    dom.qualityRow = qualityRow;
    dom.qualitySeg = qualitySeg;
    dom.qualityNote = qualityNote;
    dom.autoSw = byId('ag-st-autoupd-sw');
    dom.issueListBtn = issueListBtn;
    dom.issueNewBtn = issueNewBtn;
    dom.masterSw = masterSw;
    dom.autoRelaunchRow = autoRelaunchRow;
    dom.autoRelaunchSw = autoRelaunchSw;
    dom.launcherRow = launcherRow;
    dom.launcherBadge = launcherBadge;
    dom.launcherGuideBtn = launcherGuideBtn;
    dom.launcherRevealBtn = launcherRevealBtn;
    dom.launcherCreateBtn = launcherCreateBtn;
    dom.launcherGuide = launcherGuide;
    dom.guideIcon = guideIcon;
    dom.guideTitle = guideTitle;
    dom.guideSub = guideSub;
    dom.guideCloseBtn = guideCloseBtn;
    dom.guideArtifact = guideArtifact;
    dom.guidePlatTag = guidePlatTag;
    dom.guidePath = guidePath;
    dom.guideRevealBtn = guideRevealBtn;
    dom.guideSteps = guideSteps;
    dom.guideStatus = guideStatus;
    dom.guideStatusDot = guideStatusDot;
    dom.guideStatusText = guideStatusText;
    dom.guideCopyBtn = guideCopyBtn;
    dom.guideCopyLabel = guideCopyLabel;
    dom.rbBtn = rbBtn;
    dom.updDot = updDot;
    dom.verDot = verDot;
    dom.verEl = verNum;
    dom.updNote = updNote;
    dom.updBtn = updBtn;
    dom.progEl = prog;
    dom.progBar = progBar;
    dom.docDot = docDot;
    dom.docNote = docNote;
    dom.dirNote = dirNote;
    dom.toastEl = toast;

    bindEvents();
    renderSettings();
  }
