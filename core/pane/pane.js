  // Host postMessage contract (window.parent only):
  // in: agyprism:state, agyprism:focus, agyprism:theme, theme-change
  // out: agyprism:ready, agyprism:hb, agyprism:prefs
  const TL_MIN_SLOT = 8;
  const EVENT_SOURCE_CLOSED =
    typeof EventSource === 'function' && typeof EventSource.CLOSED === 'number' ? EventSource.CLOSED : 2;

  const st = {
    cid: '',
    payload: null,
    view: null,
    turns: null,
    snap: null,
    barMode: 'hit',
    distScope: 'session',
    ctxExpanded: '',
    prefsSeen: false,
    pinnedIdx: -1,
    hoverIdx: -1,
    chartMeta: null,
    chartRaf: 0,
    themePaintRaf: 0,
    moveRaf: 0,
    pendingMove: null,
    lastHoverSig: '',
    // Distance from right edge keeps scrolled-back views anchored while auto-following at the tail.
    tlFromRight: 0,
    chartRo: null,
    rootRo: null,
    flowSvgW: 64,
    activeTheme: '',
    modeFromHost: false,
    themeFromHost: false,
    themeTokens: null,
    themeCssCache: Object.create(null),
    revisions: Object.create(null),
    themeCssReqSeq: 0,
    themeCssPendingId: '',
    themeCssPendingRevision: '',
    themeCssRetry: 0,
    metricsEs: null,
    metricsStreamCid: '',
    metricsReconnectTimer: 0,
    bootThemeTimer: 0,
    flashTimer: 0,
    focusTimer: 0,
    lastChartKey: '',
    activeTab: 'session',
    ledgerDays: 7,
    ledgerLoading: false,
    ledgerData: null,
    ledgerError: ''
  };

  const urlParams = (() => {
    try {
      return new URLSearchParams(window.location.search || '');
    } catch (e) {
      return new URLSearchParams();
    }
  })();
  const hasQueryToken = urlParams.has('token');
  const urlToken = (() => {
    let fromMeta = '';
    try {
      const meta = document.querySelector && document.querySelector('meta[name="ag-ui-token"]');
      fromMeta = meta && meta.getAttribute ? meta.getAttribute('content') || '' : '';
      if (meta && typeof meta.remove === 'function') meta.remove();
    } catch (e) {}
    const fromQuery = urlParams.get('token') || '';
    const resolved = fromMeta || fromQuery;
    if (resolved) {
      try {
        if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('ag_pane_token', resolved);
      } catch (e) {}
      return resolved;
    }
    try {
      if (typeof sessionStorage !== 'undefined') return sessionStorage.getItem('ag_pane_token') || '';
    } catch (e) {}
    return '';
  })();
  const initialCid = urlParams.get('conversationId') || '';
  if (hasQueryToken && typeof window.history !== 'undefined' && typeof window.history.replaceState === 'function') {
    try {
      const clean = new URL(window.location.href);
      clean.searchParams.delete('token');
      window.history.replaceState(null, '', clean.pathname + clean.search + clean.hash);
    } catch (e) {}
  }

  function apiFetch(path, timeoutMs) {
    const headers = { 'X-AgyPrism-UI': '1' };
    if (urlToken) {
      headers['x-sidecar-token'] = urlToken;
    }
    const opts = { method: 'GET', credentials: 'same-origin', headers };
    const ms = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 15000;
    let ctrl = null;
    let timer = 0;
    if (typeof AbortController === 'function') {
      ctrl = new AbortController();
      opts.signal = ctrl.signal;
      timer = setTimeout(() => {
        try {
          ctrl.abort();
        } catch (e) {}
      }, ms);
    }
    return fetch(path, opts)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error((data && data.error) || '请求失败 (' + res.status + ')');
          err.status = res.status;
          err.data = data;
          throw err;
        }
        return data;
      })
      .catch((err) => {
        if (err && err.name === 'AbortError') {
          const te = new Error('请求超时，请稍后重试');
          te.code = 'TIMEOUT';
          throw te;
        }
        throw err;
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
      });
  }

  const byId = (id) => document.getElementById(id);

  function resolveFlowSvgWidth() {
    const dock = byId('ag-telemetry-dock');
    const w =
      (dock && dock.clientWidth) ||
      (document.documentElement && document.documentElement.clientWidth) ||
      window.innerWidth ||
      320;
    return w > 0 && w <= 265 ? 46 : 64;
  }

  function postToHost(msg) {
    try {
      if (window.parent && window.parent !== window) window.parent.postMessage(msg, '*');
    } catch (e) {}
  }

  function payloadView(m) {
    return m && m.hasData && m.view && typeof m.view === 'object' ? m.view : null;
  }

  function setTheme(mode) {
    const want = mode === 'dark' ? 'dark' : 'light';
    const root = document.documentElement;
    const changed = root.getAttribute('data-ag-theme-mode') !== want;
    if (changed) root.setAttribute('data-ag-theme-mode', want);
    if (root.getAttribute('data-ag-page-type') !== 'plugin') root.setAttribute('data-ag-page-type', 'plugin');
    if (root.style.colorScheme !== want) root.style.colorScheme = want;
    if (document.body) document.body.classList.toggle('dark', want === 'dark');
    return changed;
  }

  function readThemeTokens() {
    const dock = byId('ag-telemetry-dock') || document.documentElement;
    if (!dock || typeof window.getComputedStyle !== 'function') return null;
    try {
      const cs = window.getComputedStyle(dock);
      const val = (name) => String(cs.getPropertyValue(name) || '').trim();
      const rawRadius = val('--ag-dk-bar-radius') || val('--ag-theme-bar-radius');
      const parsedRadius = rawRadius !== '' ? parseFloat(rawRadius) : NaN;
      const tokens = {
        barRadius: Number.isFinite(parsedRadius) ? Math.max(0, Math.min(8, parsedRadius)) : null
      };
      st.themeTokens = tokens;
      return tokens;
    } catch (e) {
      return null;
    }
  }

  function applyChartThemeStyles(root) {
    const dock = root || byId('ag-telemetry-dock');
    if (!dock) return;
    const tokens = st.themeTokens || readThemeTokens();
    if (!tokens) return;
    const barRx = tokens.barRadius !== null ? String(tokens.barRadius) : '';
    if (barRx !== '') {
      const rects = dock.querySelectorAll('.ag-u-bar rect:not(.ag-u-hit), .ag-dk-fempty, .ag-dk-fspine');
      for (let i = 0; i < rects.length; i++) {
        if (rects[i].getAttribute('rx') !== barRx) rects[i].setAttribute('rx', barRx);
        if (rects[i].getAttribute('ry') !== barRx) rects[i].setAttribute('ry', barRx);
      }
    }
  }

  function repaintChartsForTheme() {
    const run = () => {
      st.themePaintRaf = 0;
      readThemeTokens();
      const hc = byId('ag-telemetry-hover');
      if (hc) {
        hc.__agW = 0;
        hc.__agH = 0;
        hc.__agVw = 0;
        hc.__agVh = 0;
      }
      const box = byId('ag-dock-chart-box');
      if (box) box.__agRawSvg = '';
      paintChart();
      applyChartThemeStyles();
      if (st.pinnedIdx >= 0) syncPinnedHover();
    };
    if (typeof requestAnimationFrame === 'function') {
      if (st.themePaintRaf) return;
      st.themePaintRaf = requestAnimationFrame(run);
    } else {
      run();
    }
  }

  function setThemePackStyle(css) {
    if (typeof css !== 'string') return;
    const root = document.documentElement;
    let el = document.getElementById('ag-theme-pack');
    if (!el && css) {
      el = document.createElement('style');
      el.id = 'ag-theme-pack';
      (document.head || root).appendChild(el);
    }
    if (el && el.textContent !== css) {
      el.textContent = css;
    }
  }

  function isHostCraftCss(css) {
    return typeof css === 'string' && /\.surface-composer|\[data-ag-icon|\[data-testid="conversation-row-sidebar"/.test(css);
  }

  function applyResolvedThemeAttr(themeId) {
    const root = document.documentElement;
    if (!root) return;
    if (themeId) {
      if (root.getAttribute('data-ag-theme') !== themeId) root.setAttribute('data-ag-theme', themeId);
    } else {
      root.removeAttribute('data-ag-theme');
    }
  }

  function cancelThemeFetch() {
    ++st.themeCssReqSeq;
    if (st.themeCssRetry) clearTimeout(st.themeCssRetry);
    st.themeCssRetry = 0;
    st.themeCssPendingId = '';
    st.themeCssPendingRevision = '';
  }

  function fetchThemeCss(id, fallbackCss, expectedRevision = '', forceReload = false) {
    const current = st.revisions[id] || '';
    if (!forceReload && (!expectedRevision || current === expectedRevision) && st.themeCssCache[id]) {
      cancelThemeFetch();
      setThemePackStyle(st.themeCssCache[id]);
      applyResolvedThemeAttr(id);
      repaintChartsForTheme();
      return;
    }
    if (!forceReload && st.themeCssPendingId === id && st.themeCssPendingRevision === expectedRevision) return;
    cancelThemeFetch();
    if (fallbackCss && !st.themeCssCache[id]) {
      setThemePackStyle(fallbackCss);
      applyResolvedThemeAttr(id);
      repaintChartsForTheme();
    }
    if (typeof fetch !== 'function') return;
    const seq = st.themeCssReqSeq;
    const isCurrent = () => seq === st.themeCssReqSeq && st.activeTheme === id;
    st.themeCssPendingId = id;
    st.themeCssPendingRevision = expectedRevision;
    const headers = { 'X-AgyPrism-UI': '1' };
    if (urlToken) headers['x-sidecar-token'] = urlToken;
    const url = '/api/themes/css?theme=' + encodeURIComponent(id) + '&scope=pane';

    async function request(delay) {
      if (!isCurrent()) return;
      st.themeCssRetry = 0;
      try {
        const res = await fetch(url, { method: 'GET', credentials: 'same-origin', headers });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const resolved = (res.headers.get('X-AgyPrism-Theme') || id).trim();
        const revision = res.headers.get('X-AgyPrism-Revision') || '';
        const css = await res.text();
        if (!isCurrent()) return;
        // A removed theme can resolve to a different published pack. Its
        // revision belongs to that pack and cannot match the requested ID.
        if (!css.trim() || !resolved || (expectedRevision && (!revision || (resolved === id && revision !== expectedRevision)))) {
          throw new Error('Theme snapshot unavailable');
        }
        st.themeCssCache[resolved] = css;
        st.revisions[resolved] = revision;
        st.activeTheme = resolved;
        st.themeCssPendingId = '';
        st.themeCssPendingRevision = '';
        setThemePackStyle(css);
        applyResolvedThemeAttr(resolved);
        repaintChartsForTheme();
      } catch (e) {
        if (!isCurrent()) return;
        // Keep the last committed style and revision together until success.
        st.themeCssRetry = setTimeout(() => request(Math.min(delay * 2, 10000)), delay);
      }
    }
    request(250);
  }

  function bootInitialTheme() {
    if (st.themeFromHost || typeof fetch !== 'function') return;
    const headers = { 'X-AgyPrism-UI': '1' };
    if (urlToken) {
      headers['x-sidecar-token'] = urlToken;
    }
    fetch('/api/themes/css?scope=pane', { method: 'GET', credentials: 'same-origin', headers })
      .then(async (res) => {
        if (!res.ok) return;
        const cfgTheme = ((res.headers && res.headers.get && res.headers.get('X-AgyPrism-Theme')) || '').trim();
        const cfgPreset = ((res.headers && res.headers.get && res.headers.get('X-AgyPrism-Preset')) || '').trim().toLowerCase();
        const css = await res.text();
        if (st.themeFromHost) return;
        let modeChanged = false;
        if (!st.modeFromHost && (cfgPreset === 'dark' || cfgPreset === 'light')) {
          setTheme(cfgPreset);
          modeChanged = true;
        }
        if (!cfgTheme && !(typeof css === 'string' && css.trim())) {
          st.activeTheme = '';
          applyResolvedThemeAttr('');
          setThemePackStyle('');
          repaintChartsForTheme();
          return;
        }
        if (!st.activeTheme && cfgTheme) {
          st.activeTheme = cfgTheme;
          if (typeof css === 'string' && css.trim()) {
            st.revisions[cfgTheme] = res.headers.get('X-AgyPrism-Revision') || '';
            st.themeCssCache[cfgTheme] = css;
            setThemePackStyle(css);
          }
          applyResolvedThemeAttr(cfgTheme);
          repaintChartsForTheme();
          return;
        }
        if (modeChanged) repaintChartsForTheme();
      })
      .catch(() => {});
  }

  function cancelBootInitialTheme() {
    if (st.bootThemeTimer) {
      clearTimeout(st.bootThemeTimer);
      st.bootThemeTimer = 0;
    }
  }

  function applyThemePack(d) {
    if (!d || typeof d !== 'object') return;
    st.themeFromHost = true;
    cancelBootInitialTheme();
    const root = document.documentElement;
    if (root.getAttribute('data-ag-page-type') !== 'plugin') root.setAttribute('data-ag-page-type', 'plugin');
    if (d.mode === 'dark' || d.mode === 'light') {
      st.modeFromHost = true;
      setTheme(d.mode);
    }
    if (d.nativeYield) {
      st.activeTheme = '';
      applyResolvedThemeAttr('');
      cancelThemeFetch();
      setThemePackStyle('');
      repaintChartsForTheme();
      return;
    }
    let nextTheme = st.activeTheme;
    if (typeof d.theme === 'string') {
      nextTheme = d.theme.trim();
      st.activeTheme = nextTheme;
      if (!nextTheme) {
        applyResolvedThemeAttr('');
        cancelThemeFetch();
        if (typeof d.css !== 'string') setThemePackStyle('');
      }
    }
    const hasIncomingCss = typeof d.css === 'string' && d.css.trim() !== '';
    const fallbackCss = hasIncomingCss && !isHostCraftCss(d.css) ? d.css : '';
    if (nextTheme) {
      const forceReload = Boolean(d.reload || d.force || (!d.revision && hasIncomingCss));
      fetchThemeCss(nextTheme, fallbackCss, d.revision || '', forceReload);
    } else if (typeof d.css === 'string') {
      cancelThemeFetch();
      setThemePackStyle(fallbackCss);
      repaintChartsForTheme();
    } else {
      repaintChartsForTheme();
    }
  }

  function buildDom() {
    const dock = document.createElement('div');
    dock.id = 'ag-telemetry-dock';
    dock.setAttribute('role', 'main');
    dock.setAttribute('aria-label', '用量统计');
    dock.innerHTML =
      '<div class="ag-dk-tabs" id="ag-dock-tabs">' +
      '<div class="ag-dk-tab-seg">' +
      '<button type="button" class="ag-dk-tab is-active" data-dock-tab="session">当前会话</button>' +
      '<button type="button" class="ag-dk-tab" data-dock-tab="ledger">用量账本</button>' +
      '</div>' +
      '</div>' +
      '<div class="ag-dk-header" id="ag-dock-header" hidden>' +
      '<div class="ag-dk-alert ag-tt-wait-note" id="ag-dock-alert"></div>' +
      '</div>' +
      '<div class="ag-dk-body" id="ag-dock-body"></div>' +
      '<div class="ag-dk-ledger" id="ag-dock-ledger" hidden style="display:none"></div>';
    document.body.appendChild(dock);

    const tabsEl = byId('ag-dock-tabs');
    if (tabsEl) {
      tabsEl.addEventListener('click', (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('[data-dock-tab]') : null;
        if (!btn) return;
        const tab = btn.getAttribute('data-dock-tab');
        if (tab && tab !== st.activeTab) switchDockTab(tab);
      });
    }
    const ledgerEl = byId('ag-dock-ledger');
    if (ledgerEl) {
      ledgerEl.addEventListener('click', (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('[data-ledger-days]') : null;
        if (btn) {
          const days = Number(btn.getAttribute('data-ledger-days')) || 7;
          if (days !== st.ledgerDays) {
            st.ledgerDays = days;
            loadLedgerView(true);
          }
          return;
        }
        const ref = e.target && e.target.closest ? e.target.closest('[data-ledger-refresh]') : null;
        if (ref) loadLedgerView(true);
      });
    }

    const hc = document.createElement('div');
    hc.id = 'ag-telemetry-hover';
    hc.className = 'ag-dk-hover';
    document.body.appendChild(hc);

    const body = byId('ag-dock-body');
    body.addEventListener('click', onBodyClick);
    body.addEventListener('mousemove', onBodyMove);
    body.addEventListener('mouseleave', onBodyLeave);
    body.addEventListener('scroll', () => {
      setTurnLabelHover('');
      if (st.hoverIdx >= 0) {
        st.hoverIdx = -1;
        highlightBar(st.pinnedIdx);
      }
      if (st.pinnedIdx >= 0) {
        syncPinnedHover();
      } else {
        hideHover(true);
      }
    }, { passive: true });
  }

  function fmtLedgerTok(n) {
    const v = Number(n) || 0;
    if (v >= 1000000000) return (v / 1000000000).toFixed(2) + 'B';
    if (v >= 1000000) return (v / 1000000).toFixed(2) + 'M';
    if (v >= 1000) return (v / 1000).toFixed(1) + 'k';
    return String(Math.round(v));
  }

  function escLedger(raw) {
    return String(raw || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function switchDockTab(tab) {
    st.activeTab = tab === 'ledger' ? 'ledger' : 'session';
    const tabsEl = byId('ag-dock-tabs');
    if (tabsEl) {
      tabsEl.querySelectorAll('[data-dock-tab]').forEach((b) => {
        b.classList.toggle('is-active', b.getAttribute('data-dock-tab') === st.activeTab);
      });
    }
    const header = byId('ag-dock-header');
    const body = byId('ag-dock-body');
    const ledger = byId('ag-dock-ledger');
    if (st.activeTab === 'ledger') {
      hideHover(true);
      if (header) { header.hidden = true; header.style.display = 'none'; }
      if (body) { body.hidden = true; body.style.display = 'none'; }
      if (ledger) { ledger.hidden = false; ledger.style.display = ''; }
      loadLedgerView(false);
    } else {
      if (ledger) { ledger.hidden = true; ledger.style.display = 'none'; }
      if (body) { body.hidden = false; body.style.display = ''; }
      if (header) {
        const showHeader = Boolean(st.snap && st.snap.noteHtml);
        header.hidden = !showHeader;
        header.style.display = showHeader ? '' : 'none';
      }
    }
  }

  function loadLedgerView(force) {
    if (st.ledgerLoading) return;
    if (!force && st.ledgerData && st.ledgerData.days === st.ledgerDays) {
      renderLedgerView();
      return;
    }
    st.ledgerLoading = true;
    st.ledgerError = '';
    renderLedgerView();
    apiFetch('/api/metrics/ledger?days=' + encodeURIComponent(String(st.ledgerDays)), 10000)
      .then((data) => {
        st.ledgerData = data || null;
        st.ledgerError = '';
      })
      .catch((err) => {
        st.ledgerError = (err && err.message) || '读取用量账本失败';
      })
      .finally(() => {
        st.ledgerLoading = false;
        renderLedgerView();
      });
  }

  function renderLedgerView() {
    const el = byId('ag-dock-ledger');
    if (!el) return;
    const days = st.ledgerDays;
    let html =
      '<div class="ag-lg-bar">' +
      '<div class="ag-lg-ranges">' +
      '<button type="button" class="ag-lg-pill' + (days === 7 ? ' is-active' : '') + '" data-ledger-days="7">近 7 天</button>' +
      '<button type="button" class="ag-lg-pill' + (days === 30 ? ' is-active' : '') + '" data-ledger-days="30">近 30 天</button>' +
      '</div>' +
      '<button type="button" class="ag-lg-pill" data-ledger-refresh="1">' + (st.ledgerLoading ? '刷新中…' : '↻ 刷新') + '</button>' +
      '</div>';

    if (st.ledgerLoading && !st.ledgerData) {
      el.innerHTML = html + '<div class="ag-lg-empty">正在读取本地跨会话账本…</div>';
      return;
    }
    if (st.ledgerError) {
      el.innerHTML = html + '<div class="ag-lg-empty">' + escLedger(st.ledgerError) + '</div>';
      return;
    }
    const d = st.ledgerData || {};
    const s = d.summary || {};
    const daily = Array.isArray(d.daily) ? d.daily : [];
    const models = Array.isArray(d.models) ? d.models : [];
    const tools = Array.isArray(d.tools) ? d.tools : [];
    const skills = Array.isArray(d.skills) ? d.skills : [];

    html +=
      '<div class="ag-lg-kpis">' +
      '<div class="ag-lg-kpi"><span class="ag-lg-k">总调用</span><span class="ag-lg-v">' + (Number(s.calls) || 0) + '</span></div>' +
      '<div class="ag-lg-kpi"><span class="ag-lg-k">总 Token</span><span class="ag-lg-v">' + fmtLedgerTok(s.totalTok) + '</span></div>' +
      '<div class="ag-lg-kpi"><span class="ag-lg-k">缓存命中</span><span class="ag-lg-v">' + Math.round(Number(s.cacheHitPct) || 0) + '%</span></div>' +
      '<div class="ag-lg-kpi"><span class="ag-lg-k">缓存节省</span><span class="ag-lg-v">' + fmtLedgerTok(s.savedTok) + '</span></div>' +
      '</div>';

    if (daily.length > 0) {
      const maxTok = daily.reduce((m, p) => Math.max(m, Number(p.totalTok) || 0), 1);
      html += '<div class="ag-lg-card"><div class="ag-lg-sec-hd"><span>每日消耗趋势</span><span>' + (s.activeDays || 0) + ' 活跃天</span></div><div class="ag-lg-bars">';
      for (let i = 0; i < daily.length; i++) {
        const pt = daily[i];
        const pct = Math.max(4, Math.round(((Number(pt.totalTok) || 0) / maxTok) * 100));
        const label = String(pt.date || '').slice(5);
        html +=
          '<div class="ag-lg-bar-col" title="' + escLedger(pt.date + ' · ' + (pt.calls || 0) + ' 次 · ' + fmtLedgerTok(pt.totalTok)) + '">' +
          '<div class="ag-lg-bar-fill" style="height:' + pct + '%"></div>' +
          '</div>';
      }
      html += '</div></div>';
    }

    if (models.length > 0) {
      const maxM = models.reduce((m, r) => Math.max(m, Number(r.totalTok) || 0), 1);
      html += '<div class="ag-lg-card"><div class="ag-lg-sec-hd"><span>模型用量排行</span><span>Top ' + Math.min(6, models.length) + '</span></div><div class="ag-lg-list">';
      for (let i = 0; i < Math.min(6, models.length); i++) {
        const r = models[i];
        const pct = Math.max(4, Math.round(((Number(r.totalTok) || 0) / maxM) * 100));
        html +=
          '<div class="ag-lg-row">' +
          '<div class="ag-lg-row-top"><span class="ag-lg-name">' + escLedger(r.model || 'unknown') + '</span><span class="ag-lg-val">' + fmtLedgerTok(r.totalTok) + ' · ' + (r.calls || 0) + '次</span></div>' +
          '<div class="ag-lg-track"><div class="ag-lg-fill" style="width:' + pct + '%"></div></div>' +
          '</div>';
      }
      html += '</div></div>';
    }

    if (tools.length > 0) {
      const maxT = tools.reduce((m, r) => Math.max(m, Number(r.avgTok) || 0), 1);
      html += '<div class="ag-lg-card"><div class="ag-lg-sec-hd"><span>上下文大户（MCP / 工具）</span><span>均值</span></div><div class="ag-lg-list">';
      for (let i = 0; i < Math.min(6, tools.length); i++) {
        const r = tools[i];
        const pct = Math.max(4, Math.round(((Number(r.avgTok) || 0) / maxT) * 100));
        const tag = r.isMcp ? '<span class="ag-lg-tag">MCP</span>' : '';
        html +=
          '<div class="ag-lg-row">' +
          '<div class="ag-lg-row-top"><span class="ag-lg-name">' + tag + escLedger(r.name || '') + '</span><span class="ag-lg-val">' + fmtLedgerTok(r.avgTok) + ' tok</span></div>' +
          '<div class="ag-lg-track"><div class="ag-lg-fill is-tool" style="width:' + pct + '%"></div></div>' +
          '</div>';
      }
      html += '</div></div>';
    }

    if (skills.length > 0 || s.calls > 0) {
      const totalSkillUses = Number(s.skillUses) || skills.reduce((sum, r) => sum + (Number(r.uses) || 0), 0);
      html += '<div class="ag-lg-card"><div class="ag-lg-sec-hd"><span>Skills 使用排行</span><span>' + (totalSkillUses > 0 ? '共 ' + totalSkillUses + ' 次' : '0 次') + '</span></div>';
      if (skills.length > 0) {
        const maxS = skills.reduce((m, r) => Math.max(m, Number(r.uses) || 0), 1);
        html += '<div class="ag-lg-list">';
        for (let i = 0; i < Math.min(8, skills.length); i++) {
          const r = skills[i];
          const uses = Number(r.uses) || 0;
          const pct = Math.max(4, Math.round((uses / maxS) * 100));
          html +=
            '<div class="ag-lg-row">' +
            '<div class="ag-lg-row-top"><span class="ag-lg-name" title="' + escLedger(r.name || '') + '"><span class="ag-lg-tag is-skill">SKILL</span>' + escLedger(r.name || '') + '</span><span class="ag-lg-val">' + uses + ' 次</span></div>' +
            '<div class="ag-lg-track"><div class="ag-lg-fill is-skill" style="width:' + pct + '%"></div></div>' +
            '</div>';
        }
        html += '</div>';
      } else {
        html += '<div class="ag-lg-sub-empty">暂无 Skills 调用记录，触发任意 Skill 后自动统计</div>';
      }
      html += '</div>';
    }

    if (!s.calls && daily.length === 0 && skills.length === 0) {
      html += '<div class="ag-lg-empty">暂无跨会话统计记录，开始对话后会自动汇总。</div>';
    }
    el.innerHTML = html;
  }

  function showHover(html, anchor, compact) {
    const hc = byId('ag-telemetry-hover');
    if (!hc || !html) return;
    const nextCls = 'ag-dk-hover is-visible' + (compact ? ' is-compact' : '');
    const clsChanged = hc.className !== nextCls;
    if (clsChanged) hc.className = nextCls;
    const htmlChanged = hc.__agRaw !== html;
    if (htmlChanged) {
      hc.__agRaw = html;
      hc.innerHTML = html;
    }
    const vw = document.documentElement.clientWidth || window.innerWidth || 320;
    const vh = document.documentElement.clientHeight || window.innerHeight || 600;
    const pad = vw >= 20 ? 8 : 0;
    if (htmlChanged || clsChanged || hc.__agVw !== vw || hc.__agVh !== vh || !hc.__agW || !hc.__agH) {
      hc.__agW = hc.offsetWidth || Math.min(244, Math.max(0, vw - pad * 2));
      hc.__agH = hc.offsetHeight || 160;
      hc.__agVw = vw;
      hc.__agVh = vh;
    }
    const cw = hc.__agW;
    const ch = Math.min(hc.__agH, Math.max(0, vh - pad * 2));
    const x = typeof anchor.x === 'number' ? anchor.x : vw / 2;
    const maxLeft = vw - cw - pad;
    const left = maxLeft <= pad ? Math.max(0, Math.round((vw - cw) / 2)) : Math.max(pad, Math.min(Math.round(x - cw / 2), maxLeft));
    const below = Math.round(anchor.bottom + 8);
    const above = Math.round(anchor.top - ch - 8);
    let top;
    if (below + ch <= vh - pad) {
      top = below;
    } else if (above >= pad) {
      top = above;
    } else {
      const spaceBelow = vh - pad - anchor.bottom;
      const spaceAbove = anchor.top - pad;
      top = spaceAbove > spaceBelow ? pad : Math.max(pad, vh - ch - pad);
    }
    const tf = 'translate3d(' + left + 'px,' + top + 'px,0)';
    if (hc.style.transform !== tf) hc.style.transform = tf;
  }

  function chartAnchor(idx) {
    const box = byId('ag-dock-chart-box');
    const scroller = byId('ag-dock-tl-scroll');
    const meta = st.chartMeta;
    if (!box) return null;
    const r = (scroller || box).getBoundingClientRect();
    const br = box.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const body = byId('ag-dock-body');
    const vr = body ? body.getBoundingClientRect() : null;
    const visTop = vr ? Math.max(0, vr.top) : 0;
    const visBottom = vr ? Math.min(window.innerHeight || vr.bottom, vr.bottom) : (window.innerHeight || 600);
    const inViewY = r.bottom > visTop + 4 && r.top < visBottom - 4;
    let x = r.left + r.width / 2;
    let inViewX = true;
    if (meta && meta.slot > 0 && idx >= 0 && br.width > 0) {
      const rawX = br.left + ((meta.x0 + idx * meta.slot + meta.bw / 2) / meta.W) * br.width;
      const halfW = (((meta.bw || meta.slot) / meta.W) * br.width) / 2;
      inViewX = rawX + halfW >= r.left && rawX - halfW <= r.right;
      x = Math.max(r.left, Math.min(r.right, rawX));
    }
    return { top: Math.max(r.top, visTop), bottom: Math.min(r.bottom, visBottom), x, visible: inViewX && inViewY };
  }

  function syncPinnedHover() {
    const hc = byId('ag-telemetry-hover');
    if (!hc || st.pinnedIdx < 0 || !st.view) return false;
    const anchor = chartAnchor(st.pinnedIdx);
    if (!anchor || !anchor.visible) {
      st.lastHoverSig = '';
      hc.classList.remove('is-visible');
      return true;
    }
    const pinSig = 'pin:' + st.pinnedIdx;
    const html =
      st.lastHoverSig === pinSig && hc.__agRaw
        ? hc.__agRaw
        : renderDockStepHover(st.view, st.pinnedIdx, true);
    if (!html) return false;
    st.lastHoverSig = pinSig;
    showHover(html, anchor, false);
    return true;
  }

  function hideHover(force) {
    const hc = byId('ag-telemetry-hover');
    if (!hc) return;
    if (!force && st.pinnedIdx >= 0 && st.view) {
      if (syncPinnedHover()) return;
    }
    st.lastHoverSig = '';
    hc.classList.remove('is-visible');
  }

  function paintChart() {
    const box = byId('ag-dock-chart-box');
    const view = st.view;
    if (!box || !view) return;
    const scroller = byId('ag-dock-tl-scroll');
    const taxis = byId('ag-dock-turn-axis');
    const bar = byId('ag-dock-tl-bar');
    const n = Array.isArray(view.history) ? view.history.length : 0;
    const viewW = Math.round(scroller ? scroller.clientWidth : box.clientWidth || box.getBoundingClientRect().width || 0);
    if (viewW < 40) return;
    const width = n > 0 ? Math.max(120, viewW, n * TL_MIN_SLOT) : viewW;
    const showBar = width - viewW > 0.5;
    // Toggle scrollbar visibility before reading box.clientHeight so flex height settles once (no double SVG render).
    if (bar && bar.hidden === showBar) bar.hidden = !showBar;
    const height = Math.round(box.clientHeight || box.getBoundingClientRect().height || 0);
    if (height < 24) return;
    const wpx = width + 'px';
    const taxisWpx = Math.max(120, width) + 'px';
    if (box.style.width !== wpx) box.style.width = wpx;
    if (taxis && taxis.style.width !== taxisWpx) taxis.style.width = taxisWpx;

    const tokens = st.themeTokens || readThemeTokens();
    const res = renderDockUnifiedChart(view, {
      width,
      height,
      barMode: st.barMode,
      hoverIdx: st.hoverIdx,
      pinnedIdx: st.pinnedIdx,
      barRadius: tokens && tokens.barRadius !== null ? tokens.barRadius : undefined
    });
    st.chartMeta = res.meta;
    if (box.__agRawSvg !== res.html) {
      box.__agRawSvg = res.html;
      box.innerHTML = res.html;
    }
    if (taxis) {
      const axisHtml = renderDockTurnAxis(view, res.meta);
      if (taxis.__agRawAxis !== axisHtml) {
        taxis.__agRawAxis = axisHtml;
        taxis.innerHTML = axisHtml;
      }
    }
    let nextScrollLeft = 0;
    if (scroller) {
      const maxLeft = Math.max(0, width - viewW);
      scroller.classList.toggle('is-scrollable', maxLeft > 0);
      nextScrollLeft = Math.max(0, maxLeft - Math.max(0, st.tlFromRight || 0));
      if (Math.abs(scroller.scrollLeft - nextScrollLeft) > 0.5) scroller.scrollLeft = nextScrollLeft;
    }
    syncTimelineBar(width, viewW, nextScrollLeft);
  }

  function syncTimelineBar(preSw, preCw, preScrollLeft) {
    const scroller = byId('ag-dock-tl-scroll');
    const bar = byId('ag-dock-tl-bar');
    if (!scroller) return;
    const sw = typeof preSw === 'number' ? preSw : scroller.scrollWidth;
    const cw = typeof preCw === 'number' ? preCw : scroller.clientWidth;
    const curScrollLeft = typeof preScrollLeft === 'number' ? preScrollLeft : scroller.scrollLeft;
    const taxisWrap = byId('ag-dock-taxis-wrap');
    const needAxisSync = taxisWrap && Math.abs(taxisWrap.scrollLeft - curScrollLeft) > 0.5;
    if (!bar) {
      if (needAxisSync) taxisWrap.scrollLeft = curScrollLeft;
      return;
    }
    const maxLeft = Math.max(0, sw - cw);
    const show = maxLeft > 0.5;
    if (needAxisSync) taxisWrap.scrollLeft = curScrollLeft;
    if (bar.hidden === show) bar.hidden = !show;
    if (!show) return;
    const thumb = bar.querySelector('.ag-dk-tlthumb');
    const trackW = bar.clientWidth;
    if (!thumb || trackW <= 0) return;
    const thumbW = Math.max(24, Math.round((cw / sw) * trackW));
    const left = (curScrollLeft / maxLeft) * (trackW - thumbW);
    const wpx = thumbW + 'px';
    if (thumb.style.width !== wpx) thumb.style.width = wpx;
    const tf = 'translate3d(' + left.toFixed(1) + 'px,0,0)';
    if (thumb.style.transform !== tf) thumb.style.transform = tf;
  }

  function bindTimelineBar() {
    const bar = byId('ag-dock-tl-bar');
    if (!bar || bar.__agTlBound) return;
    bar.__agTlBound = true;
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const scroller = byId('ag-dock-tl-scroll');
      const thumb = bar.querySelector('.ag-dk-tlthumb');
      if (!scroller || !thumb) return;
      const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
      if (maxLeft <= 0) return;
      e.preventDefault();
      const thumbW = thumb.offsetWidth;
      const travel = Math.max(1, bar.clientWidth - thumbW);
      const r = bar.getBoundingClientRect();
      const thumbL = (scroller.scrollLeft / maxLeft) * travel;
      const x = e.clientX - r.left;
      if (x < thumbL || x > thumbL + thumbW) {
        scroller.scrollLeft = ((x - thumbW / 2) / travel) * maxLeft;
      }
      const startX = e.clientX;
      const startLeft = scroller.scrollLeft;
      bar.classList.add('is-dragging');
      try { bar.setPointerCapture(e.pointerId); } catch (err) {}
      const move = (ev) => {
        scroller.scrollLeft = startLeft + ((ev.clientX - startX) / travel) * maxLeft;
      };
      const up = () => {
        bar.classList.remove('is-dragging');
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', up);
        bar.removeEventListener('pointercancel', up);
      };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
      bar.addEventListener('pointercancel', up);
    });
  }

  function revealTimelineIdx(idx) {
    const scroller = byId('ag-dock-tl-scroll');
    const meta = st.chartMeta;
    if (!scroller || !meta || !(meta.slot > 0) || idx < 0) return;
    const left = meta.x0 + idx * meta.slot;
    const right = left + meta.slot;
    const pad = meta.slot * 2;
    let next = scroller.scrollLeft;
    if (left - pad < next) next = left - pad;
    else if (right + pad > next + scroller.clientWidth) next = right + pad - scroller.clientWidth;
    const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    next = Math.max(0, Math.min(maxLeft, next));
    st.tlFromRight = maxLeft - next;
    if (Math.abs(scroller.scrollLeft - next) > 0.5) scroller.scrollLeft = next;
  }

  function scheduleChartPaint() {
    if (st.chartRaf) return;
    st.chartRaf = requestAnimationFrame(() => {
      st.chartRaf = 0;
      paintChart();
      if (st.pinnedIdx >= 0) hideHover(false);
    });
  }

  function bindTurnAxisWheel() {
    const scroller = byId('ag-dock-tl-scroll');
    const taxisWrap = byId('ag-dock-taxis-wrap');
    if (taxisWrap && scroller && !taxisWrap.__agTlBound) {
      taxisWrap.__agTlBound = true;
      taxisWrap.addEventListener('wheel', (e) => {
        if (scroller.scrollWidth <= scroller.clientWidth + 1) return;
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? scroller.clientWidth : 1;
        const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
        if (!d) return;
        e.preventDefault();
        scroller.scrollLeft += d;
      }, { passive: false });
    }
  }

  function attachChartObserver() {
    if (st.chartRo) {
      try { st.chartRo.disconnect(); } catch (e) {}
      st.chartRo = null;
    }
    const scroller = byId('ag-dock-tl-scroll');
    if (scroller && !scroller.__agTlBound) {
      scroller.__agTlBound = true;
      scroller.addEventListener('scroll', () => {
        st.tlFromRight = Math.max(0, scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft);
        syncTimelineBar();
        setTurnLabelHover('');
        if (st.hoverIdx >= 0) {
          st.hoverIdx = -1;
          highlightBar(st.pinnedIdx);
        }
        if (st.pinnedIdx >= 0) {
          syncPinnedHover();
        } else {
          hideHover(true);
        }
      }, { passive: true });
      scroller.addEventListener('wheel', (e) => {
        if (scroller.scrollWidth <= scroller.clientWidth + 1) return;
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? scroller.clientWidth : 1;
        const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
        if (!d) return;
        e.preventDefault();
        scroller.scrollLeft += d;
      }, { passive: false });
    }
    bindTurnAxisWheel();
    bindTimelineBar();
    const target = scroller || byId('ag-dock-chart-box');
    if (!target || typeof ResizeObserver === 'undefined') return;
    st.chartRo = new ResizeObserver(() => scheduleChartPaint());
    try { st.chartRo.observe(target); } catch (e) {}
  }

  function highlightBar(idx) {
    const box = byId('ag-dock-chart-box');
    const view = st.view;
    const meta = st.chartMeta;
    if (!box || !view || !meta) return;
    const svg = box.querySelector('svg[data-ag-unified]');
    if (!svg) return;
    const hist = Array.isArray(view.history) ? view.history : [];
    const active = idx >= 0 && idx < hist.length;
    svg.classList.toggle('is-active', active);
    if (svg.__agHlBar) {
      svg.__agHlBar.classList.remove('is-hl');
      svg.__agHlBar = null;
    } else {
      const prev = svg.querySelector('.ag-u-bar.is-hl');
      if (prev) prev.classList.remove('is-hl');
    }
    if (!active) return;
    const bar = svg.querySelector('.ag-u-bar[data-i="' + idx + '"]');
    if (bar) {
      bar.classList.add('is-hl');
      svg.__agHlBar = bar;
    }
    const cx = (meta.x0 + idx * meta.slot + meta.bw / 2).toFixed(1);
    const guide = svg.__agGuide || (svg.__agGuide = svg.querySelector('.ag-u-guide'));
    if (svg.__agDot === undefined) svg.__agDot = svg.querySelector('.ag-u-dot');
    const dot = svg.__agDot;
    if (guide) {
      guide.setAttribute('x1', cx);
      guide.setAttribute('x2', cx);
    }
    if (dot) {
      const py =
        meta.ptY && typeof meta.ptY[idx] === 'number'
          ? meta.ptY[idx]
          : meta.mode === 'ctx'
            ? meta.top + (meta.H - meta.top - 5) * (1 - tmClamp(tmNum(hist[idx].ctx) / meta.limit, 0, 1))
            : null;
      if (py !== null) {
        dot.setAttribute('cx', cx);
        dot.setAttribute('cy', py.toFixed(1));
        dot.style.display = '';
      } else {
        dot.style.display = 'none';
      }
    }
  }

  function setFlowFocus(flow, key) {
    if (!flow) return;
    if (key) {
      if (flow.getAttribute('data-focus-key') !== key) flow.setAttribute('data-focus-key', key);
    } else if (flow.hasAttribute('data-focus-key')) {
      flow.removeAttribute('data-focus-key');
    }
  }

  function setCtxFocus(bwrap, key) {
    if (!bwrap) return;
    if (key) {
      if (bwrap.getAttribute('data-ctx-focus') !== key) bwrap.setAttribute('data-ctx-focus', key);
    } else if (bwrap.hasAttribute('data-ctx-focus')) {
      bwrap.removeAttribute('data-ctx-focus');
    }
  }

  function setTurnLabelHover(turnKey) {
    const taxis = byId('ag-dock-turn-axis');
    if (!taxis) return;
    const key = turnKey !== undefined && turnKey !== null ? String(turnKey) : '';
    const prev = taxis.__agHoverLbl;
    if (prev && prev.isConnected) {
      if (key && prev.getAttribute('data-turn') === key) {
        if (!prev.classList.contains('is-hover')) prev.classList.add('is-hover');
        return;
      }
      prev.classList.remove('is-hover');
      taxis.__agHoverLbl = null;
    } else if (prev) {
      taxis.__agHoverLbl = null;
    }
    if (!key) return;
    const safeKey = key.replace(/[^\w-]/g, '');
    if (!safeKey) return;
    const next = taxis.querySelector('.ag-dk-tlbl[data-turn="' + safeKey + '"]');
    if (next) {
      next.classList.add('is-hover');
      taxis.__agHoverLbl = next;
    }
  }

  function savePrefs() {
    postToHost({ type: 'agyprism:prefs', barMode: st.barMode, distScope: st.distScope });
  }

  function patchPinChip() {
    const body = byId('ag-dock-body');
    if (!body || !st.view) return false;
    const tlSec = body.querySelector('.ag-dk-sec-tl');
    const wrap = tlSec ? tlSec.querySelector('.ag-dk-twrap') : null;
    if (!wrap) return false;
    const chipHtml = renderDockPinChip(st.view, st.pinnedIdx);
    if (tlSec.__agPinHtml !== chipHtml) {
      const existing = wrap.querySelector('.ag-dk-pin');
      if (existing) existing.remove();
      if (chipHtml) wrap.insertAdjacentHTML('beforeend', chipHtml);
      tlSec.__agPinHtml = chipHtml;
    }
    return true;
  }

  function patchBarModeUi() {
    const body = byId('ag-dock-body');
    if (!body || !st.view) return false;
    const tlSec = body.querySelector('.ag-dk-sec-tl');
    const pills = tlSec ? tlSec.querySelector('[data-ag-barmode]') : null;
    if (!pills) return false;
    const btns = pills.querySelectorAll('button[data-mode]');
    for (let i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('is-active', btns[i].getAttribute('data-mode') === st.barMode);
    }
    tlSec.__agBarMode = st.barMode;
    st.lastChartKey = '';
    paintChart();
    return true;
  }

  function patchDistSection() {
    const body = byId('ag-dock-body');
    if (!body || !st.view) return false;
    const sec = body.querySelector('.ag-dk-sec-dist');
    if (!sec) return false;
    const tokens = st.themeTokens || readThemeTokens();
    st.flowSvgW = resolveFlowSvgWidth();
    const html = renderDockDistSectionInner(
      st.view,
      st.distScope,
      tokens && tokens.barRadius !== null ? tokens.barRadius : undefined,
      st.flowSvgW
    );
    if (sec.__agRaw !== html) {
      sec.__agRaw = html;
      sec.innerHTML = html;
    }
    return true;
  }

  function findCtxSub(sec, key) {
    if (!sec || !key) return null;
    const subs = sec.querySelectorAll('.ag-dk-csub');
    for (let i = 0; i < subs.length; i++) {
      if (subs[i].getAttribute('data-ag-ctx-sub') === key) return subs[i];
    }
    return null;
  }

  function patchCtxSection() {
    const body = byId('ag-dock-body');
    if (!body || !st.view) return false;
    const sec = body.querySelector('.ag-dk-sec-ctx');
    if (!sec) return false;
    const level = tmLevel((st.view && st.view.ctx) || {});
    if (sec.getAttribute('data-level') !== level) sec.setAttribute('data-level', level);
    const html = renderDockCtxSectionInner(st.view, st.ctxExpanded);
    if (sec.__agRaw !== html) {
      const prevSub = sec.querySelector('.ag-dk-csub');
      const prevSubKey = prevSub ? prevSub.getAttribute('data-ag-ctx-sub') : '';
      const prevSubTop = prevSub ? prevSub.scrollTop : 0;
      sec.__agRaw = html;
      sec.innerHTML = html;
      if (prevSubKey && prevSubTop > 0) {
        const nextSub = findCtxSub(sec, prevSubKey);
        if (nextSub) nextSub.scrollTop = prevSubTop;
      }
    }
    return true;
  }

  function toggleCtxBreakdown(key) {
    if (!key) return;
    const list = st.view && st.view.ctx && Array.isArray(st.view.ctx.breakdown) ? st.view.ctx.breakdown : [];
    const grp = list.find((g) => g && g.key === key && g.expandable && Array.isArray(g.items) && g.items.length > 0);
    if (!grp) return;
    st.ctxExpanded = st.ctxExpanded === key ? '' : key;
    if (!patchCtxSection()) render(true);
    hideHover(true);
  }

  function onBodyClick(e) {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    const ctxBtn = t.closest('[data-ag-ctx-toggle]');
    if (ctxBtn) {
      toggleCtxBreakdown(ctxBtn.getAttribute('data-ag-ctx-toggle') || '');
      return;
    }
    const ctxSeg = t.closest('[data-ag-ctx-seg]');
    if (ctxSeg) {
      toggleCtxBreakdown(ctxSeg.getAttribute('data-ag-ctx-seg') || '');
      return;
    }
    const modeBtn = t.closest('[data-ag-barmode] button[data-mode]');
    if (modeBtn) {
      const next = modeBtn.getAttribute('data-mode');
      if (next === 'hit' || next === 'ctx' || next === 'dur' || next === 'out') {
        if (st.barMode !== next) {
          st.barMode = next;
          savePrefs();
          if (!patchBarModeUi()) render(true);
        }
      }
      return;
    }
    const scopeBtn = t.closest('[data-ag-distscope] button[data-scope]');
    if (scopeBtn) {
      const next = scopeBtn.getAttribute('data-scope');
      if (next === 'turn' || next === 'session') {
        if (st.distScope !== next) {
          st.distScope = next;
          savePrefs();
          if (!patchDistSection()) render(true);
          hideHover(true);
        }
      }
      return;
    }
    if (t.closest('[data-ag-unpin]')) {
      st.pinnedIdx = -1;
      st.lastHoverSig = '';
      if (patchPinChip()) {
        highlightBar(st.hoverIdx);
      } else {
        render(true);
      }
      hideHover(true);
      return;
    }
    const chartSvg = t.closest('svg[data-ag-unified]');
    if (chartSvg) {
      const hist = Array.isArray(st.view && st.view.history) ? st.view.history : [];
      let clickedIdx = -1;
      const barEl = t.closest('.ag-u-bar[data-i]');
      if (barEl) {
        const parsed = parseInt(barEl.getAttribute('data-i') || '', 10);
        if (Number.isInteger(parsed) && parsed >= 0 && parsed < hist.length) {
          clickedIdx = parsed;
        }
      }
      if (clickedIdx < 0 && st.chartMeta && st.chartMeta.slot > 0 && hist.length > 0 && typeof e.clientX === 'number') {
        const rect = chartSvg.getBoundingClientRect();
        if (rect.width > 0) {
          const x = ((e.clientX - rect.left) / rect.width) * st.chartMeta.W;
          if (x >= st.chartMeta.x0 - st.chartMeta.slot / 2) {
            clickedIdx = Math.max(0, Math.min(hist.length - 1, Math.floor((x - st.chartMeta.x0) / st.chartMeta.slot)));
          }
        }
      }
      if (clickedIdx < 0) clickedIdx = st.hoverIdx;
      if (clickedIdx >= 0 && clickedIdx < hist.length) {
        st.hoverIdx = clickedIdx;
        st.pinnedIdx = st.pinnedIdx === clickedIdx ? -1 : clickedIdx;
        st.lastHoverSig = '';
        if (patchPinChip()) {
          highlightBar(st.pinnedIdx >= 0 ? st.pinnedIdx : st.hoverIdx);
          if (st.pinnedIdx >= 0) {
            const html = renderDockStepHover(st.view, st.pinnedIdx, true);
            const anchor = chartAnchor(st.pinnedIdx);
            if (html && anchor && anchor.visible) {
              st.lastHoverSig = 'bar:' + st.pinnedIdx + ':1';
              showHover(html, anchor, false);
            }
          } else {
            hideHover(true);
          }
        } else {
          render(true);
          if (st.pinnedIdx < 0) hideHover(true);
        }
      }
    }
  }

  function clearBarHover() {
    if (st.hoverIdx === -1) return;
    st.hoverIdx = -1;
    highlightBar(st.pinnedIdx);
  }

  function processBodyMove(ev) {
    const view = st.view;
    const target = ev && ev.target && ev.target.closest ? ev.target : null;
    if (!view || !target) return;
    const body = byId('ag-dock-body');
    const flowEl = () => body.querySelector('.ag-dk-flow[data-ag-flow-scope]');
    const ctxBarWrap = () => body.querySelector('.ag-dk-sec-ctx .ag-dk-bwrap');

    const ctxKeyEl = target.closest('[data-ag-ctx-key], [data-ag-ctx-seg]');
    const ctxFocusKey = ctxKeyEl
      ? ctxKeyEl.getAttribute('data-ag-ctx-key') || ctxKeyEl.getAttribute('data-ag-ctx-seg') || ''
      : '';
    setCtxFocus(ctxBarWrap(), ctxFocusKey);

    const tseg = target.closest('.ag-dk-tseg[data-ag-turn]');
    setTurnLabelHover(tseg ? tseg.getAttribute('data-ag-turn') || '' : '');

    const chartSvg = target.closest('svg[data-ag-unified]');
    if (chartSvg && st.chartMeta) {
      const hist = Array.isArray(view.history) ? view.history : [];
      const rect = chartSvg.getBoundingClientRect();
      const meta = st.chartMeta;
      if (!rect.width || !meta.slot || hist.length === 0) return;
      const x = ((ev.clientX - rect.left) / rect.width) * meta.W;
      if (x < meta.x0 - meta.slot / 2) {
        if (st.hoverIdx !== -1) {
          clearBarHover();
          hideHover(false);
        }
        return;
      }
      const idx = Math.max(0, Math.min(hist.length - 1, Math.floor((x - meta.x0) / meta.slot)));
      const sig = 'bar:' + idx + ':' + (st.pinnedIdx === idx ? '1' : '0');
      if (st.hoverIdx === idx && st.lastHoverSig === sig) return;
      st.hoverIdx = idx;
      st.lastHoverSig = sig;
      highlightBar(idx);
      const html = renderDockStepHover(view, idx, st.pinnedIdx === idx);
      const anchor = chartAnchor(idx);
      if (html && anchor) showHover(html, anchor, false);
      return;
    }
    clearBarHover();

    if (tseg) {
      const turnNum = Number(tseg.getAttribute('data-ag-turn')) || 0;
      const sig = 'turn:' + turnNum;
      if (st.lastHoverSig === sig) return;
      const html = renderDockTurnHover(view, st.turns, turnNum);
      if (html) {
        st.lastHoverSig = sig;
        const r = tseg.getBoundingClientRect();
        showHover(html, { top: r.top, bottom: r.bottom, x: r.left + r.width / 2 }, false);
      }
      return;
    }

    const flow = target.closest('.ag-dk-flow[data-ag-flow-scope]');
    if (flow) {
      const scope = flow.getAttribute('data-ag-flow-scope') || 'session';
      const keyEl = target.closest('[data-ag-fkey]');
      const focusKey = keyEl ? keyEl.getAttribute('data-ag-fkey') || '' : '';
      setFlowFocus(flow, focusKey);
      const sig = 'flow:' + scope + ':' + focusKey;
      const html = st.lastHoverSig === sig ? (byId('ag-telemetry-hover') && byId('ag-telemetry-hover').__agRaw) : renderDockFlowHover(view, scope, focusKey);
      if (html) {
        st.lastHoverSig = sig;
        const r = flow.getBoundingClientRect();
        const y = Math.max(r.top, Math.min(r.bottom, ev.clientY));
        showHover(html, { top: y - 14, bottom: y + 14 }, false);
      }
      return;
    }

    const tipEl = target.closest('[data-ag-tip]');
    if (tipEl) {
      setFlowFocus(flowEl(), '');
      const tipKey = tipEl.getAttribute('data-ag-tip') || '';
      const sig = 'tip:' + tipKey;
      if (st.lastHoverSig === sig) return;
      const html = renderDockContextHover(view, tipKey);
      if (html) {
        st.lastHoverSig = sig;
        const r = tipEl.getBoundingClientRect();
        showHover(html, { top: r.top, bottom: r.bottom, x: r.left + r.width / 2 }, true);
      }
      return;
    }

    setFlowFocus(flowEl(), '');
    hideHover(false);
  }

  function onBodyMove(e) {
    if (!st.view || !e) return;
    st.pendingMove = { target: e.target, clientX: e.clientX, clientY: e.clientY };
    if (typeof requestAnimationFrame === 'function') {
      if (st.moveRaf) return;
      st.moveRaf = requestAnimationFrame(() => {
        st.moveRaf = 0;
        const ev = st.pendingMove;
        st.pendingMove = null;
        if (ev) processBodyMove(ev);
      });
    } else {
      const ev = st.pendingMove;
      st.pendingMove = null;
      processBodyMove(ev);
    }
  }

  function onBodyLeave() {
    if (st.moveRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(st.moveRaf);
      st.moveRaf = 0;
    }
    st.pendingMove = null;
    clearBarHover();
    setTurnLabelHover('');
    const body = byId('ag-dock-body');
    if (body) {
      setFlowFocus(body.querySelector('.ag-dk-flow[data-ag-flow-scope]'), '');
      setCtxFocus(body.querySelector('.ag-dk-sec-ctx .ag-dk-bwrap'), '');
    }
    hideHover(false);
  }

  function onKeyDown(e) {
    if (st.pinnedIdx < 0 || !st.view) return;
    const hist = Array.isArray(st.view.history) ? st.view.history : [];
    if (e.key === 'Escape') {
      st.pinnedIdx = -1;
      st.lastHoverSig = '';
      if (patchPinChip()) {
        highlightBar(st.hoverIdx);
      } else {
        render(true);
      }
      hideHover(true);
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && hist.length > 0) {
      e.preventDefault();
      const step = e.key === 'ArrowLeft' ? -1 : 1;
      const nextIdx = Math.max(0, Math.min(hist.length - 1, st.pinnedIdx + step));
      if (nextIdx === st.pinnedIdx) return;
      st.hoverIdx = -1;
      st.pinnedIdx = nextIdx;
      st.lastHoverSig = '';
      if (patchPinChip()) {
        revealTimelineIdx(st.pinnedIdx);
        highlightBar(st.pinnedIdx);
        hideHover(false);
      } else {
        render(true);
        revealTimelineIdx(st.pinnedIdx);
      }
    }
  }

  function flashSection(sec) {
    if (!sec) return;
    const el = document.querySelector('#ag-telemetry-dock [data-ag-sec="' + String(sec).replace(/[^\w-]/g, '') + '"]');
    if (!el) return;
    el.classList.add('is-flash');
    if (st.flashTimer) clearTimeout(st.flashTimer);
    st.flashTimer = setTimeout(() => {
      st.flashTimer = 0;
      el.classList.remove('is-flash');
    }, 650);
  }

  function decodeBasicEntities(s) {
    return String(s || '').replace(/&(amp|lt|gt|quot|#39|#x27);/gi, (_, ent) => {
      switch (ent.toLowerCase()) {
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        default:
          return "'";
      }
    });
  }

  function renderSafeNoteHtml(container, rawHtml) {
    container.textContent = '';
    const src = String(rawHtml || '');
    if (!src) return;
    const ALLOWED_SPAN_CLASSES = { 'ag-tt-note-row': true, 'ag-tt-note-sub': true };
    const stack = [container];
    const tokenRe = /<(\/?)(strong|code|br|span)\b([^>]*)>|([^<]+)|(<[^>]*>)/gi;
    let m;
    while ((m = tokenRe.exec(src)) !== null) {
      if (m[4]) {
        stack[stack.length - 1].appendChild(document.createTextNode(decodeBasicEntities(m[4])));
        continue;
      }
      if (m[5]) {
        continue;
      }
      const isClose = m[1] === '/';
      const tag = m[2].toLowerCase();
      const attrs = m[3] || '';
      if (tag === 'br') {
        if (!isClose) stack[stack.length - 1].appendChild(document.createElement('br'));
        continue;
      }
      if (isClose) {
        for (let i = stack.length - 1; i > 0; i--) {
          if (stack[i].tagName && stack[i].tagName.toLowerCase() === tag) {
            stack.length = i;
            break;
          }
        }
        continue;
      }
      const el = document.createElement(tag);
      if (tag === 'span') {
        const cm = attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        const rawCls = cm ? (cm[1] !== undefined ? cm[1] : cm[2] || '') : '';
        const safeCls = rawCls
          .split(/\s+/)
          .filter((tok) => Object.prototype.hasOwnProperty.call(ALLOWED_SPAN_CLASSES, tok))
          .join(' ');
        if (safeCls) el.className = safeCls;
      }
      stack[stack.length - 1].appendChild(el);
      stack.push(el);
    }
  }

  function syncHeader() {
    const snap = st.snap;
    const headerEl = byId('ag-dock-header');
    const alertEl = byId('ag-dock-alert');
    if (alertEl) {
      const noteHtml = snap && typeof snap.noteHtml === 'string' ? snap.noteHtml.trim() : '';
      const hasAlert = Boolean(noteHtml);
      const ALLOWED_NOTE_CLASSES = { 'is-visible': true, 'is-error': true };
      const safeNoteClass =
        snap && typeof snap.noteClass === 'string'
          ? snap.noteClass
              .trim()
              .split(/\s+/)
              .filter((tok) => Object.prototype.hasOwnProperty.call(ALLOWED_NOTE_CLASSES, tok))
              .join(' ')
          : '';
      const cls = 'ag-dk-alert ag-tt-wait-note' + (safeNoteClass ? ' ' + safeNoteClass : '');
      if (alertEl.className !== cls) alertEl.className = cls;
      if (headerEl && headerEl.hidden !== !hasAlert) {
        headerEl.hidden = !hasAlert;
        scheduleChartPaint();
      }
      if (alertEl.getAttribute('data-ag-note-html') !== noteHtml) {
        alertEl.setAttribute('data-ag-note-html', noteHtml);
        renderSafeNoteHtml(alertEl, noteHtml);
        scheduleChartPaint();
      }
    }
  }

  function render(force) {
    syncHeader();
    const body = byId('ag-dock-body');
    if (!body) return;
    if (!st.view) {
      const msg = st.cid ? '等待首次模型调用数据…' : '打开一个对话后显示用量统计';
      const emptyHtml = '<div class="ag-dk-empty-state">' + msg + '</div>';
      if (body.__agMounted || body.__agRaw !== emptyHtml) {
        if (st.chartRo) {
          try { st.chartRo.disconnect(); } catch (e) {}
          st.chartRo = null;
        }
        body.__agMounted = false;
        body.__agRaw = emptyHtml;
        body.innerHTML = emptyHtml;
        st.chartMeta = null;
        st.lastChartKey = '';
      }
      hideHover(true);
      return;
    }
    const hist = Array.isArray(st.view.history) ? st.view.history : [];
    const histLen = hist.length;
    if (st.pinnedIdx >= histLen) st.pinnedIdx = -1;
    const tokens = st.themeTokens || readThemeTokens();
    const barRadius = tokens && tokens.barRadius !== null ? tokens.barRadius : undefined;
    const turnSegs = tmTurnSegmentsFromHistory(hist, tmNum(st.view.turn && st.view.turn.index));
    const hasTurnAxis = turnSegs.length > 0 && turnSegs.some((s) => s.turn > 0);
    const chartKey =
      (st.payload && typeof st.payload.sig === 'string' && st.payload.sig
        ? st.payload.sig
        : String(histLen) + ':' + tmNum(st.view.ctx && st.view.ctx.used)) +
      '|' +
      st.barMode +
      '|' +
      st.pinnedIdx +
      '|' +
      (barRadius !== undefined ? barRadius : '');

    if (!body.__agMounted) {
      st.flowSvgW = resolveFlowSvgWidth();
      const html = renderDockBody(st.view, {
        barMode: st.barMode,
        distScope: st.distScope,
        pinnedIdx: st.pinnedIdx,
        ctxExpanded: st.ctxExpanded,
        barRadius,
        flowSvgW: st.flowSvgW
      });
      body.__agMounted = true;
      body.__agRaw = '';
      body.innerHTML = html;
      const ctxSec = body.querySelector('.ag-dk-sec-ctx');
      const tlSec = body.querySelector('.ag-dk-sec-tl');
      const distSec = body.querySelector('.ag-dk-sec-dist');
      if (ctxSec) ctxSec.__agRaw = renderDockCtxSectionInner(st.view, st.ctxExpanded);
      if (tlSec) {
        tlSec.__agPinHtml = renderDockPinChip(st.view, st.pinnedIdx);
        tlSec.__agBarMode = st.barMode;
      }
      if (distSec) distSec.__agRaw = renderDockDistSectionInner(st.view, st.distScope, barRadius, st.flowSvgW);
      st.lastHoverSig = '';
      st.lastChartKey = chartKey;
      attachChartObserver();
      paintChart();
      if (st.pinnedIdx >= 0) hideHover(false);
      return;
    }

    // Incremental section-level patch keeps #ag-dock-tl-scroll, ResizeObserver, and scroll/wheel bindings alive.
    let anyChanged = false;
    const ctxSec = body.querySelector('.ag-dk-sec-ctx');
    if (ctxSec) {
      const level = tmLevel((st.view && st.view.ctx) || {});
      if (ctxSec.getAttribute('data-level') !== level) ctxSec.setAttribute('data-level', level);
      const ctxHtml = renderDockCtxSectionInner(st.view, st.ctxExpanded);
      if (force || ctxSec.__agRaw !== ctxHtml) {
        const prevSub = ctxSec.querySelector('.ag-dk-csub');
        const prevSubKey = prevSub ? prevSub.getAttribute('data-ag-ctx-sub') : '';
        const prevSubTop = prevSub ? prevSub.scrollTop : 0;
        ctxSec.__agRaw = ctxHtml;
        ctxSec.innerHTML = ctxHtml;
        if (prevSubKey && prevSubTop > 0) {
          const nextSub = findCtxSub(ctxSec, prevSubKey);
          if (nextSub) nextSub.scrollTop = prevSubTop;
        }
        anyChanged = true;
      }
    }

    const tlSec = body.querySelector('.ag-dk-sec-tl');
    if (tlSec) {
      const chipHtml = renderDockPinChip(st.view, st.pinnedIdx);
      if (force || tlSec.__agPinHtml !== chipHtml) {
        const wrap = tlSec.querySelector('.ag-dk-twrap');
        if (wrap) {
          const existing = wrap.querySelector('.ag-dk-pin');
          if (existing) existing.remove();
          if (chipHtml) wrap.insertAdjacentHTML('beforeend', chipHtml);
        }
        tlSec.__agPinHtml = chipHtml;
        anyChanged = true;
      }
      if (force || tlSec.__agBarMode !== st.barMode) {
        const pills = tlSec.querySelector('[data-ag-barmode]');
        if (pills) {
          const btns = pills.querySelectorAll('button[data-mode]');
          for (let i = 0; i < btns.length; i++) {
            btns[i].classList.toggle('is-active', btns[i].getAttribute('data-mode') === st.barMode);
          }
        }
        tlSec.__agBarMode = st.barMode;
        anyChanged = true;
      }
      const existingAxisWrap = byId('ag-dock-taxis-wrap');
      if (hasTurnAxis && !existingAxisWrap) {
        tlSec.insertAdjacentHTML(
          'beforeend',
          '<div class="ag-dk-taxis-wrap" id="ag-dock-taxis-wrap"><div class="ag-dk-taxis" id="ag-dock-turn-axis" data-ag-taxis="1"></div></div>'
        );
        bindTurnAxisWheel();
        anyChanged = true;
      } else if (!hasTurnAxis && existingAxisWrap) {
        existingAxisWrap.remove();
        anyChanged = true;
      }
    }

    const distSec = body.querySelector('.ag-dk-sec-dist');
    if (distSec) {
      st.flowSvgW = resolveFlowSvgWidth();
      const distHtml = renderDockDistSectionInner(st.view, st.distScope, barRadius, st.flowSvgW);
      if (force || distSec.__agRaw !== distHtml) {
        distSec.__agRaw = distHtml;
        distSec.innerHTML = distHtml;
        anyChanged = true;
      }
    }

    const chartChanged = force || st.lastChartKey !== chartKey;
    if (chartChanged) {
      st.lastChartKey = chartKey;
      st.lastHoverSig = '';
      paintChart();
      if (st.pinnedIdx >= 0) hideHover(false);
    } else if (anyChanged && st.pinnedIdx >= 0) {
      st.lastHoverSig = '';
      hideHover(false);
    }
  }

  function applyPayload(p) {
    st.payload = p && typeof p === 'object' ? p : null;
    st.view = payloadView(st.payload);
    st.turns = st.payload && Array.isArray(st.payload.turns) ? st.payload.turns : null;
    render(false);
  }

  function fetchMetricsOnce(cid) {
    if (!cid) return;
    apiFetch('/api/metrics?cid=' + encodeURIComponent(cid))
      .then((res) => {
        if (st.cid !== cid) return;
        if (res && res.ready && res.payload) applyPayload(res.payload);
      })
      .catch(() => {});
  }

  function cancelMetricsReconnect() {
    if (st.metricsReconnectTimer) {
      clearTimeout(st.metricsReconnectTimer);
      st.metricsReconnectTimer = 0;
    }
  }

  function scheduleMetricsReconnect(cid) {
    if (!cid || st.cid !== cid || !isPaneVisible() || st.metricsReconnectTimer) return;
    st.metricsReconnectTimer = setTimeout(() => {
      st.metricsReconnectTimer = 0;
      if (st.cid === cid && isPaneVisible()) {
        connectMetricsStream(cid);
      }
    }, 2000);
  }

  function closeMetricsStream() {
    cancelMetricsReconnect();
    if (st.metricsEs) {
      try {
        st.metricsEs.close();
      } catch (e) {}
      st.metricsEs = null;
    }
    st.metricsStreamCid = '';
  }

  function isPaneVisible() {
    if (typeof document === 'undefined') return true;
    if (document.hidden) return false;
    const w = document.documentElement ? document.documentElement.clientWidth : 1;
    const h = document.documentElement ? document.documentElement.clientHeight : 1;
    return w > 0 && h > 0;
  }

  function connectMetricsStream(cid) {
    if (!cid) {
      closeMetricsStream();
      return;
    }
    if (!isPaneVisible()) {
      closeMetricsStream();
      return;
    }
    if (st.metricsEs && st.metricsStreamCid === cid && st.metricsEs.readyState !== EVENT_SOURCE_CLOSED) return;
    closeMetricsStream();
    st.metricsStreamCid = cid;
    if (typeof EventSource !== 'function') {
      fetchMetricsOnce(cid);
      return;
    }
    let url = '/api/metrics/stream?cid=' + encodeURIComponent(cid);
    if (urlToken) url += '&token=' + encodeURIComponent(urlToken);
    try {
      const es = new EventSource(url);
      st.metricsEs = es;
      es.addEventListener('open', () => {
        cancelMetricsReconnect();
      });
      es.addEventListener('metrics', (ev) => {
        cancelMetricsReconnect();
        if (st.cid !== cid) return;
        try {
          applyPayload(JSON.parse(ev.data));
        } catch (e) {}
      });
      es.addEventListener('ping', () => {
        cancelMetricsReconnect();
        postToHost({ type: 'agyprism:hb' });
      });
      es.addEventListener('replaced', () => {
        // Server evicted this older SSE stream to keep HTTP/1.1 connection slots free; wait until pane is active again.
        if (st.metricsEs === es) closeMetricsStream();
      });
      es.onerror = () => {
        if (!isPaneVisible()) {
          if (st.metricsEs === es) closeMetricsStream();
          return;
        }
        if (es.readyState === EVENT_SOURCE_CLOSED && st.metricsEs === es) {
          closeMetricsStream();
          scheduleMetricsReconnect(cid);
        }
        fetchMetricsOnce(cid);
      };
    } catch (e) {
      fetchMetricsOnce(cid);
      scheduleMetricsReconnect(cid);
    }
  }

  function ensureMetricsStream() {
    if (!st.cid) return;
    if (!isPaneVisible()) {
      closeMetricsStream();
      return;
    }
    if (!st.metricsEs || st.metricsStreamCid !== st.cid || st.metricsEs.readyState === EVENT_SOURCE_CLOSED) {
      connectMetricsStream(st.cid);
    }
  }

  function applyState(d) {
    const cid = typeof d.cid === 'string' ? d.cid : '';
    if (cid !== st.cid) {
      st.cid = cid;
      st.payload = null;
      st.view = null;
      st.turns = null;
      st.pinnedIdx = -1;
      st.hoverIdx = -1;
      st.ctxExpanded = '';
      st.tlFromRight = 0;
      hideHover(true);
      connectMetricsStream(cid);
      render(false);
    }
    let prefsChanged = false;
    if (!st.prefsSeen && d.prefs && typeof d.prefs === 'object') {
      st.prefsSeen = true;
      if ((d.prefs.barMode === 'hit' || d.prefs.barMode === 'ctx' || d.prefs.barMode === 'dur' || d.prefs.barMode === 'out') && d.prefs.barMode !== st.barMode) {
        st.barMode = d.prefs.barMode;
        prefsChanged = true;
      }
      if ((d.prefs.distScope === 'turn' || d.prefs.distScope === 'session') && d.prefs.distScope !== st.distScope) {
        st.distScope = d.prefs.distScope;
        prefsChanged = true;
      }
    }
    let modeChanged = false;
    if (d.theme) {
      st.modeFromHost = true;
      modeChanged = setTheme(d.theme);
    }
    st.snap = d.snap && typeof d.snap === 'object' ? d.snap : null;
    if (Object.prototype.hasOwnProperty.call(d, 'payload') && d.payload) {
      applyPayload(d.payload);
      if (modeChanged) repaintChartsForTheme();
      return;
    }
    if (prefsChanged && st.view) {
      render(false);
      if (modeChanged) repaintChartsForTheme();
      return;
    }
    syncHeader();
    if (modeChanged) repaintChartsForTheme();
  }

  function isAllowedHostOrigin(origin) {
    if (!origin || origin === 'null') return true;
    if (window.location && origin === window.location.origin) return true;
    return /^(?:vscode-file|file|app|plugin):\/\/|^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(origin);
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || e.source === window) return;
    if (typeof e.origin === 'string' && !isAllowedHostOrigin(e.origin)) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'agyprism:state') {
      applyState(d);
    } else if (d.type === 'agyprism:theme') {
      applyThemePack(d);
    } else if (d.type === 'agyprism:focus') {
      if (st.focusTimer) clearTimeout(st.focusTimer);
      st.focusTimer = setTimeout(() => {
        st.focusTimer = 0;
        flashSection(d.sec);
      }, 45);
    } else if (d.type === 'theme-change') {
      const p = d.payload && typeof d.payload === 'object' ? d.payload : d;
      const name = String(p.themeType || p.theme || '');
      if (name) {
        st.modeFromHost = true;
        setTheme(/dark/i.test(name) ? 'dark' : 'light');
        repaintChartsForTheme();
      }
    }
  });
  window.addEventListener('keydown', onKeyDown);

  const paramMode = urlParams.get('mode');
  const presetAttrMode =
    document.documentElement && document.documentElement.getAttribute
      ? document.documentElement.getAttribute('data-ag-theme-mode')
      : '';
  const initialMode =
    paramMode === 'dark' || paramMode === 'light'
      ? paramMode
      : presetAttrMode === 'dark' || presetAttrMode === 'light'
      ? presetAttrMode
      : window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  if (paramMode === 'dark' || paramMode === 'light') {
    st.modeFromHost = true;
  }
  const rawParamTheme = (urlParams.get('theme') || '').trim();
  const paramTheme = /^[a-zA-Z0-9_-]+$/.test(rawParamTheme) ? rawParamTheme : '';
  const presetAttrTheme = (
    (document.documentElement && document.documentElement.getAttribute
      ? document.documentElement.getAttribute('data-ag-theme')
      : '') || ''
  ).trim();
  const initialTheme = paramTheme || presetAttrTheme;
  if (initialTheme) {
    st.activeTheme = initialTheme;
    document.documentElement.setAttribute('data-ag-theme', initialTheme);
  }
  setTheme(initialMode);
  buildDom();
  if (document.body) {
    document.body.classList.toggle('dark', document.documentElement.getAttribute('data-ag-theme-mode') === 'dark');
  }
  if (initialTheme) {
    fetchThemeCss(initialTheme, '');
  }
  if (initialCid) {
    st.cid = initialCid;
    connectMetricsStream(initialCid);
  }
  render(true);
  postToHost({ type: 'agyprism:ready' });
  st.bootThemeTimer = setTimeout(() => {
    st.bootThemeTimer = 0;
    if (!st.themeFromHost && (!st.activeTheme || !st.modeFromHost)) bootInitialTheme();
  }, 150);
  function cleanupPane() {
    cancelThemeFetch();
    closeMetricsStream();
    cancelBootInitialTheme();
    if (st.flashTimer) {
      clearTimeout(st.flashTimer);
      st.flashTimer = 0;
    }
    if (st.focusTimer) {
      clearTimeout(st.focusTimer);
      st.focusTimer = 0;
    }
    if (typeof cancelAnimationFrame === 'function') {
      if (st.chartRaf) {
        try { cancelAnimationFrame(st.chartRaf); } catch (e) {}
        st.chartRaf = 0;
      }
      if (st.themePaintRaf) {
        try { cancelAnimationFrame(st.themePaintRaf); } catch (e) {}
        st.themePaintRaf = 0;
      }
      if (st.moveRaf) {
        try { cancelAnimationFrame(st.moveRaf); } catch (e) {}
        st.moveRaf = 0;
      }
    }
    st.pendingMove = null;
    if (st.chartRo) {
      try { st.chartRo.disconnect(); } catch (e) {}
      st.chartRo = null;
    }
    if (st.rootRo) {
      try { st.rootRo.disconnect(); } catch (e) {}
      st.rootRo = null;
    }
  }
  window.addEventListener('beforeunload', cleanupPane);
  window.addEventListener('pagehide', cleanupPane);
  document.addEventListener('visibilitychange', ensureMetricsStream);
  window.addEventListener('focus', ensureMetricsStream);
  document.addEventListener('pointerenter', ensureMetricsStream);
  if (typeof ResizeObserver === 'function' && document.documentElement) {
    try {
      st.rootRo = new ResizeObserver((entries) => {
        const cr = entries && entries[0] && entries[0].contentRect;
        if (cr) {
          if (cr.width <= 0 || cr.height <= 0) {
            closeMetricsStream();
            return;
          }
          const nextFlowW = cr.width <= 265 ? 46 : 64;
          if (st.flowSvgW !== nextFlowW) {
            st.flowSvgW = nextFlowW;
            patchDistSection();
          }
          if (
            !document.hidden &&
            st.cid &&
            (!st.metricsEs || st.metricsStreamCid !== st.cid || st.metricsEs.readyState === EVENT_SOURCE_CLOSED)
          ) {
            connectMetricsStream(st.cid);
          }
          return;
        }
        ensureMetricsStream();
      });
      st.rootRo.observe(document.documentElement);
    } catch (e) {}
  }
