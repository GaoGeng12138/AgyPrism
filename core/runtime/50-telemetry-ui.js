  var ensureMetricsPill;
  var checkRouteAndMountMetrics;
  if (typeof IS_SWARM_PLUGIN_FRAME === 'undefined' || !IS_SWARM_PLUGIN_FRAME) {
  try {
    for (const staleId of [
      'ag-live-metrics-pill',
      'ag-side-metrics-pill',
      'ag-live-metrics-tooltip'
    ]) {
      const staleEl = document.getElementById(staleId);
      if (staleEl) staleEl.remove();
    }
    document.querySelectorAll('.ag-live-metrics-pill').forEach((el) => el.remove());
    document.querySelectorAll('[data-ag-row-mode]').forEach((el) => el.removeAttribute('data-ag-row-mode'));
    if (window.__ag_pane_states && typeof window.__ag_pane_states === 'object') {
      for (const k of Object.keys(window.__ag_pane_states)) {
        const ps = window.__ag_pane_states[k];
        if (ps && ps.ro) {
          try { ps.ro.disconnect(); } catch (e) {}
        }
        if (ps && ps.roRaf && typeof cancelAnimationFrame === 'function') {
          try { cancelAnimationFrame(ps.roRaf); } catch (e) {}
        }
      }
    }
    if (window.__ag_pane_route_observer) {
      try { window.__ag_pane_route_observer.disconnect(); } catch (e) {}
      window.__ag_pane_route_observer = null;
    }
    if (window.__ag_pane_route_raf && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(window.__ag_pane_route_raf); } catch (e) {}
      window.__ag_pane_route_raf = null;
    }
  } catch (e) {}

  const AG_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const metricsByCid = (window.__ag_metrics_by_cid =
    window.__ag_metrics_by_cid && typeof window.__ag_metrics_by_cid === 'object' ? window.__ag_metrics_by_cid : {});
  const paneStates = (window.__ag_pane_states = {});

  function getOrCreatePaneState(key) {
    if (!paneStates[key]) {
      paneStates[key] = {
        cid: '',
        waitTracker: null,
        rowMode: '',
        layoutSig: '',
        ro: null,
        roObserved: null,
        roObservedLeft: null,
        roObservedRight: null,
        roRaf: 0,
        lastSnap: null
      };
    }
    return paneStates[key];
  }

  function storeMetricsPayload(cid, payload) {
    if (!cid || !payload) return;
    if (Object.prototype.hasOwnProperty.call(metricsByCid, cid)) {
      delete metricsByCid[cid];
    }
    metricsByCid[cid] = payload;
    const keys = Object.keys(metricsByCid);
    if (keys.length > 12) {
      delete metricsByCid[keys[0]];
    }
  }

  function extractCascadeId() {
    try {
      const pathStr = String(window.location && window.location.pathname ? window.location.pathname : '');
      const mRoute = pathStr.match(/\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-zA-Z_-]{8,})/i);
      if (mRoute && mRoute[1]) return mRoute[1];
      const mainView = document.querySelector('[data-testid="conversation-view"][data-cascade-id]');
      const viewCid = mainView ? String(mainView.getAttribute('data-cascade-id') || '').trim() : '';
      if (AG_UUID_RE.test(viewCid)) return viewCid;
      if (!document.querySelector('[data-testid="home-greeting"], [data-testid="home-splash-content"]')) {
        const selRow = document.querySelector('[data-testid="conversation-row-sidebar"][data-selected="true"]');
        const selCid = selRow ? selRow.getAttribute('data-cascade-id') || '' : '';
        if (selCid) return selCid;
      }
    } catch (e) {}
    return '';
  }

  function extractSideCascadeId(sideContent) {
    try {
      if (!sideContent) return '';
      const convEl = sideContent.querySelector('[data-testid="side-question-tab-conversation"][data-cascade-id]');
      const attrCid = convEl ? String(convEl.getAttribute('data-cascade-id') || '').trim() : '';
      if (AG_UUID_RE.test(attrCid)) return attrCid;
    } catch (e) {}
    return '';
  }

  function discoverConversationPanes(preMainCid) {
    const panes = [];
    try {
      const boxes = document.querySelectorAll('[id="' + SELECTORS.inputBoxId + '"]');
      let mainFound = false;
      let sideFound = false;
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        const sideContent = box.closest ? box.closest('[data-testid="side-question-tab-content"]') : null;
        const inSide = Boolean(
          sideContent || (box.closest && box.closest('[data-testid="side-question-tab-composer"]'))
        );
        if (inSide) {
          if (sideFound) continue;
          sideFound = true;
          panes.push({
            key: 'side',
            pillId: 'ag-side-metrics-pill',
            inputBox: box,
            container: sideContent || box.parentElement || document,
            cid: extractSideCascadeId(sideContent)
          });
        } else {
          if (mainFound) continue;
          mainFound = true;
          panes.push({
            key: 'main',
            pillId: 'ag-live-metrics-pill',
            inputBox: box,
            container: (box.closest && box.closest('[data-testid="conversation-view"]')) || document,
            cid: typeof preMainCid === 'string' ? preMainCid : extractCascadeId()
          });
        }
      }
    } catch (e) {}
    return panes;
  }

  function getPaneByKey(paneKey) {
    const panes = discoverConversationPanes();
    for (let i = 0; i < panes.length; i++) {
      if (panes[i].key === paneKey) return panes[i];
    }
    return null;
  }

  function getWatchedCascadeIds(preMainCid) {
    const out = [];
    const add = (id) => {
      const s = String(id || '').trim();
      if (AG_UUID_RE.test(s) && !out.includes(s)) out.push(s);
    };
    add(typeof preMainCid === 'string' ? preMainCid : extractCascadeId());
    try {
      document.querySelectorAll('[data-testid="side-question-tab-content"]').forEach((sc) => {
        add(extractSideCascadeId(sc));
      });
    } catch (e) {}
    return out;
  }

  window.__ag_get_watched_cascade_ids = getWatchedCascadeIds;

  const TT_SHOW_DELAY_MS = 85;
  const TT_HIDE_DELAY_MS = 180;
  const PILL_FIT_LEVELS = ['full', 'short', 'units', 'min'];
  const PILL_MEASURE_HOST_ID = 'ag-pill-measure-host';

  function normalizePillShapeText(raw, stripTags) {
    const s = String(raw || '');
    if (!s) return '';
    let out = '';
    let inTag = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      if (stripTags) {
        if (ch === 60) {
          inTag = true;
          continue;
        }
        if (inTag) {
          if (ch === 62) inTag = false;
          continue;
        }
      }
      out += ch >= 48 && ch <= 57 ? '0' : s[i];
    }
    return out;
  }

  function getPillParts(pill) {
    let body = pill.__agBodyEl;
    if (!body || body.isConnected === false) {
      body = pill.querySelector('.ag-lm-body');
      pill.__agBodyEl = body || null;
    }
    let state = pill.__agStateEl;
    if (!state || state.isConnected === false) {
      state = pill.querySelector('.ag-lm-state');
      pill.__agStateEl = state || null;
    }
    return { body, state };
  }

  // Digits share identical glyph width under tabular-nums; collapse digits to avoid re-measuring on every streaming tick.
  function readPillShapeSig(pill) {
    const { body: bodyEl, state: stateEl } = getPillParts(pill);
    const bodyRaw = bodyEl ? bodyEl.__agShapeRaw || bodyEl.__agRaw || bodyEl.textContent : '';
    const stateRaw = stateEl ? stateEl.textContent : '';
    const skillBadge = pill.querySelector ? pill.querySelector('.ag-skill-alert-badge') : null;
    const skillCount = skillBadge ? skillBadge.getAttribute('data-count') || '1' : '';
    if (
      pill.__agLastShapeBody === bodyRaw &&
      pill.__agLastShapeState === stateRaw &&
      pill.__agLastShapeSkill === skillCount &&
      pill.__agLastShapeObj
    ) {
      return pill.__agLastShapeObj;
    }
    const bodyShape =
      bodyEl && bodyEl.__agShapeNormSrc === bodyRaw && bodyEl.__agShapeNorm !== undefined
        ? bodyEl.__agShapeNorm
        : normalizePillShapeText(bodyRaw, !(bodyEl && bodyEl.__agShapeNoTags));
    if (bodyEl) {
      bodyEl.__agShapeNormSrc = bodyRaw;
      bodyEl.__agShapeNorm = bodyShape;
    }
    const stateShape = normalizePillShapeText(stateRaw, false);
    const res = {
      sig: skillCount + '|' + bodyShape + '|' + stateShape,
      hasVisibleContent: Boolean(bodyRaw || stateRaw || skillCount)
    };
    pill.__agLastShapeBody = bodyRaw;
    pill.__agLastShapeState = stateRaw;
    pill.__agLastShapeSkill = skillCount;
    pill.__agLastShapeObj = res;
    return res;
  }

  function ensurePillMeasureHost() {
    if (!document.body) return null;
    let host = document.getElementById(PILL_MEASURE_HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = PILL_MEASURE_HOST_ID;
      host.setAttribute('aria-hidden', 'true');
      host.setAttribute('data-ag-probe', '1');
      host.style.cssText =
        'position:fixed !important;left:-10000px !important;top:0 !important;width:1200px !important;height:48px !important;' +
        'overflow:hidden !important;visibility:hidden !important;pointer-events:none !important;contain:strict !important;';
      document.body.appendChild(host);
    }
    return host;
  }

  function measurePillFitWidths(pill) {
    const host = ensurePillMeasureHost();
    if (!host) return null;
    const probes = [];
    try {
      for (let i = 0; i < PILL_FIT_LEVELS.length; i++) {
        const lv = PILL_FIT_LEVELS[i];
        const probe = pill.cloneNode(true);
        probe.removeAttribute('id');
        const innerId = probe.querySelector && probe.querySelector('[id]');
        if (innerId) innerId.removeAttribute('id');
        // Strip row-mode so bottom-mode's full-width CSS cannot poison intrinsic width measurement.
        probe.removeAttribute('data-ag-row-mode');
        probe.setAttribute('aria-hidden', 'true');
        probe.setAttribute('data-ag-probe', '1');
        probe.setAttribute('data-ag-fit', lv);
        probe.style.cssText =
          'position:absolute !important;left:0 !important;top:0 !important;display:inline-flex !important;' +
          'visibility:hidden !important;pointer-events:none !important;width:auto !important;' +
          'min-width:0 !important;max-width:none !important;flex:none !important;margin:0 !important;';
        host.appendChild(probe);
        probes.push(probe);
      }
      const widths = {};
      for (let i = 0; i < PILL_FIT_LEVELS.length; i++) {
        widths[PILL_FIT_LEVELS[i]] = Math.ceil(probes[i].getBoundingClientRect().width || 0);
      }
      return widths;
    } finally {
      for (let i = 0; i < probes.length; i++) {
        probes[i].remove();
      }
    }
  }

  function getTelemetryLayout() {
    return boot && boot.telemetryLayout === 'detailed' ? 'detailed' : 'compact';
  }

  function payloadView(m) {
    return m && m.hasData && m.view && typeof m.view === 'object' ? m.view : null;
  }

  function metricsTooltipEl() {
    return document.getElementById('ag-live-metrics-tooltip');
  }

  function isMetricsTooltipOpen(tt) {
    return Boolean(tt && tt.getAttribute('data-visible') === '1');
  }

  function clearMetricsTooltipTimers() {
    if (window.__ag_tt_show_timer) {
      clearTimeout(window.__ag_tt_show_timer);
      window.__ag_tt_show_timer = null;
    }
    if (window.__ag_tt_hide_timer) {
      clearTimeout(window.__ag_tt_hide_timer);
      window.__ag_tt_hide_timer = null;
    }
  }

  function pillAnchorEl(pill) {
    return pill.querySelector('.ag-live-metrics-text') || pill;
  }

  function positionMetricsTooltip(pill, tt, inputBox) {
    if (!pill || !tt) return;
    try {
      const anchor = pillAnchorEl(pill);
      const rect = anchor.getBoundingClientRect();
      const pillRect = pill.getBoundingClientRect();
      const box = inputBox || pill.closest('[id="' + SELECTORS.inputBoxId + '"]') || document.getElementById(SELECTORS.inputBoxId);
      const boxRect = box ? box.getBoundingClientRect() : null;
      const hasPillRect = pillRect.height > 0;
      const anchorTop = hasPillRect ? pillRect.top : boxRect ? boxRect.top : 0;
      const anchorBottom = hasPillRect ? pillRect.bottom : boxRect ? boxRect.bottom : anchorTop;
      const anchorX = rect.width > 0 ? rect.left + rect.width / 2 : boxRect ? boxRect.left + boxRect.width / 2 : 0;
      const ttW = tt.offsetWidth || 244;
      const mini = tt.querySelector ? tt.querySelector('.ag-mp-mini') : null;
      const ttH = Math.max(tt.offsetHeight || 0, mini ? (mini.scrollHeight || 0) + 2 : 0) || 160;
      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement.clientHeight || 800;
      const spaceAbove = Math.max(0, Math.round(anchorTop - 21));
      const spaceBelow = Math.max(0, Math.round(vh - anchorBottom - 21));
      const placeBelow = (spaceAbove < ttH || spaceAbove < 160) && spaceBelow > spaceAbove;
      const left = Math.max(12, Math.min(Math.round(anchorX - ttW / 2), vw - ttW - 12));
      tt.style.setProperty('--ag-tt-arrow-x', Math.max(16, Math.min(ttW - 16, Math.round(anchorX - left))) + 'px');
      tt.style.left = left + 'px';
      if (placeBelow) {
        tt.setAttribute('data-ag-placement', 'below');
        tt.style.setProperty('--ag-tt-max-h', Math.max(80, spaceBelow) + 'px');
        tt.style.bottom = 'auto';
        tt.style.top = Math.max(12, Math.round(anchorBottom + 9)) + 'px';
      } else {
        tt.removeAttribute('data-ag-placement');
        tt.style.setProperty('--ag-tt-max-h', Math.max(80, spaceAbove) + 'px');
        tt.style.top = 'auto';
        tt.style.bottom = Math.max(12, Math.round(vh - anchorTop + 9)) + 'px';
      }
    } catch (e) {}
  }

  function syncTooltipLiveOverlay(tt, snap, ownerPill, ownerBox) {
    if (!tt || !snap) return;
    const chipEl = tt.querySelector('.ag-tt-live-chip');
    if (chipEl) {
      if (chipEl.textContent !== snap.chipText) chipEl.textContent = snap.chipText;
      const targetChipClass = 'ag-tt-live-chip' + (snap.chipClass ? ' ' + snap.chipClass : '');
      if (chipEl.className !== targetChipClass) chipEl.className = targetChipClass;
    }
    const noteEl = tt.querySelector('.ag-tt-wait-note');
    if (noteEl) {
      const targetNoteClass = 'ag-tt-wait-note' + (snap.noteClass ? ' ' + snap.noteClass : '');
      if (noteEl.className !== targetNoteClass) noteEl.className = targetNoteClass;
      if (noteEl.getAttribute('data-ag-note-html') !== snap.noteHtml) {
        noteEl.setAttribute('data-ag-note-html', snap.noteHtml);
        noteEl.innerHTML = snap.noteHtml;
        if (ownerPill && isMetricsTooltipOpen(tt)) {
          positionMetricsTooltip(ownerPill, tt, ownerBox);
        }
      }
    }
  }

  function ensureMetricsTooltipEl() {
    let tt = metricsTooltipEl();
    if (!tt && document.body) {
      tt = document.createElement('div');
      tt.id = 'ag-live-metrics-tooltip';
      tt.setAttribute('data-mode', 'detail');
      document.body.appendChild(tt);
      tt.addEventListener('mouseenter', () => {
        if (window.__ag_tt_hide_timer) {
          clearTimeout(window.__ag_tt_hide_timer);
          window.__ag_tt_hide_timer = null;
        }
      });
      tt.addEventListener('mouseleave', () => {
        scheduleHideMetricsTooltip();
      });
    }
    return tt;
  }

  function renderMetricsTooltipContent(tt, view) {
    const html = renderDetailPanel(view);
    if (tt.__agRaw === html) return false;
    tt.__agRaw = html;
    tt.innerHTML = html;
    if (typeof window.__ag_refresh_pill_quota === 'function') {
      window.__ag_refresh_pill_quota();
    }
    return true;
  }

  function hydrateTooltipForPane(paneKey) {
    const tt = ensureMetricsTooltipEl();
    if (!tt) return null;
    const pane = getPaneByKey(paneKey);
    const cid = pane ? pane.cid : paneKey === 'main' ? extractCascadeId() : '';
    const view = payloadView(cid ? metricsByCid[cid] : null);
    if (!view) return null;
    if (tt.getAttribute('data-mode') !== 'detail') {
      tt.setAttribute('data-mode', 'detail');
    }
    window.__ag_tt_owner_pane = paneKey;
    tt.setAttribute('data-ag-owner-pane', paneKey);
    tt.__agView = view;
    renderMetricsTooltipContent(tt, view);
    const ps = paneStates[paneKey];
    if (ps && ps.lastSnap) syncTooltipLiveOverlay(tt, ps.lastSnap, null, null);
    const pill = document.getElementById(pane ? pane.pillId : 'ag-live-metrics-pill');
    return { tt, pane, pill };
  }

  function markOpenZone(paneKey, open) {
    document.querySelectorAll('.ag-live-metrics-pill').forEach((p) => {
      const want = open && p.getAttribute('data-ag-pane') === paneKey ? 'detail' : '';
      if ((p.getAttribute('data-ag-open') || '') === want) return;
      if (want) p.setAttribute('data-ag-open', want);
      else p.removeAttribute('data-ag-open');
    });
  }

  let ttRepositionRaf = 0;
  let ttRepositionBound = false;

  function _syncOpenTooltipPosition() {
    ttRepositionRaf = 0;
    const tt = metricsTooltipEl();
    if (!tt || !isMetricsTooltipOpen(tt)) {
      unbindTooltipRepositionListeners();
      return;
    }
    const paneKey = window.__ag_tt_owner_pane || 'main';
    const pane = getPaneByKey(paneKey);
    const pill = document.getElementById(
      pane ? pane.pillId : paneKey === 'side' ? 'ag-side-metrics-pill' : 'ag-live-metrics-pill'
    );
    if (!pill || pill.isConnected === false || pill.style.display === 'none') {
      hideMetricsTooltip();
      return;
    }
    const pr = pill.getBoundingClientRect ? pill.getBoundingClientRect() : null;
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    if (!pr || pr.width <= 0 || pr.height <= 0 || pr.bottom < 0 || pr.top > vh || pr.right < 0 || pr.left > vw) {
      hideMetricsTooltip();
      return;
    }
    positionMetricsTooltip(pill, tt, pane ? pane.inputBox : null);
  }

  function _scheduleTooltipReposition(e) {
    const tt = metricsTooltipEl();
    if (!tt || !isMetricsTooltipOpen(tt)) {
      unbindTooltipRepositionListeners();
      return;
    }
    if (e && e.type === 'scroll' && e.target && e.target.nodeType === 1 && tt.contains(e.target)) return;
    if (ttRepositionRaf) return;
    if (typeof requestAnimationFrame === 'function') {
      ttRepositionRaf = requestAnimationFrame(_syncOpenTooltipPosition);
    } else {
      _syncOpenTooltipPosition();
    }
  }

  function bindTooltipRepositionListeners() {
    if (ttRepositionBound) return;
    ttRepositionBound = true;
    window.addEventListener('resize', _scheduleTooltipReposition, { passive: true });
    window.addEventListener('scroll', _scheduleTooltipReposition, { capture: true, passive: true });
  }

  function unbindTooltipRepositionListeners() {
    if (ttRepositionRaf && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(ttRepositionRaf); } catch (e) {}
      ttRepositionRaf = 0;
    }
    if (!ttRepositionBound) return;
    ttRepositionBound = false;
    window.removeEventListener('resize', _scheduleTooltipReposition);
    window.removeEventListener('scroll', _scheduleTooltipReposition, true);
  }

  function showMetricsTooltip(paneKey, pin) {
    if (typeof window.__ag_hide_skill_tooltip === 'function') {
      try { window.__ag_hide_skill_tooltip(); } catch (e) {}
    }
    const res = hydrateTooltipForPane(paneKey);
    if (!res) return false;
    window.__ag_tt_pinned = Boolean(pin);
    if (pin) res.tt.setAttribute('data-pinned', '1');
    else res.tt.removeAttribute('data-pinned');
    if (res.pill) positionMetricsTooltip(res.pill, res.tt, res.pane ? res.pane.inputBox : null);
    res.tt.setAttribute('data-visible', '1');
    bindTooltipRepositionListeners();
    markOpenZone(paneKey, true);
    return true;
  }

  function hideMetricsTooltip() {
    clearMetricsTooltipTimers();
    unbindTooltipRepositionListeners();
    window.__ag_tt_pinned = false;
    const tt = metricsTooltipEl();
    if (tt) {
      tt.removeAttribute('data-visible');
      tt.removeAttribute('data-pinned');
    }
    markOpenZone('', false);
  }
  window.__ag_hide_metrics_tooltip = hideMetricsTooltip;

  function scheduleShowMetricsTooltip(paneKey) {
    if (window.__ag_tt_hide_timer) {
      clearTimeout(window.__ag_tt_hide_timer);
      window.__ag_tt_hide_timer = null;
    }
    if (window.__ag_tt_pinned) return;
    if (window.__ag_tt_show_timer) {
      clearTimeout(window.__ag_tt_show_timer);
      window.__ag_tt_show_timer = null;
    }
    if (isMetricsTooltipOpen(metricsTooltipEl()) && (window.__ag_tt_owner_pane || 'main') === paneKey) {
      showMetricsTooltip(paneKey, false);
      return;
    }
    window.__ag_tt_show_timer = setTimeout(() => {
      window.__ag_tt_show_timer = null;
      if (!window.__ag_tt_pinned) showMetricsTooltip(paneKey, false);
    }, TT_SHOW_DELAY_MS);
  }

  function scheduleHideMetricsTooltip() {
    if (window.__ag_tt_show_timer) {
      clearTimeout(window.__ag_tt_show_timer);
      window.__ag_tt_show_timer = null;
    }
    if (window.__ag_tt_pinned) return;
    if (window.__ag_tt_hide_timer) clearTimeout(window.__ag_tt_hide_timer);
    window.__ag_tt_hide_timer = setTimeout(() => {
      window.__ag_tt_hide_timer = null;
      if (!window.__ag_tt_pinned) hideMetricsTooltip();
    }, TT_HIDE_DELAY_MS);
  }

  const SIDE_PANE = Boolean(boot && boot.sidePane === true);
  const PANE_FRAME_SELECTOR = 'iframe[src^="plugin://agyprism--agyprism-"]';
  const DOCK_KEY_MODE = 'ag_telemetry_dock_mode';
  const DOCK_KEY_SCOPE = 'ag_telemetry_dock_scope';

  const nativePane = {
    prefsCache: null,
    sent: new WeakMap(),
    ready: new WeakSet()
  };

  function dockStorageGet(key) {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    } catch (e) {
      return null;
    }
  }

  function normDockBarMode(val) {
    return val === 'hit' || val === 'ctx' || val === 'dur' || val === 'out' ? val : 'hit';
  }

  function dockStorageSet(key, val) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, String(val));
    } catch (e) {}
    if (nativePane.prefsCache) {
      if (key === DOCK_KEY_MODE) {
        nativePane.prefsCache.barMode = normDockBarMode(val);
      } else if (key === DOCK_KEY_SCOPE) {
        nativePane.prefsCache.distScope = val === 'turn' ? 'turn' : 'session';
      }
    }
  }

  function panePrefs() {
    if (nativePane.prefsCache) {
      return { barMode: nativePane.prefsCache.barMode, distScope: nativePane.prefsCache.distScope };
    }
    const mode = dockStorageGet(DOCK_KEY_MODE);
    const prefs = {
      barMode: normDockBarMode(mode),
      distScope: dockStorageGet(DOCK_KEY_SCOPE) === 'turn' ? 'turn' : 'session'
    };
    nativePane.prefsCache = prefs;
    return { barMode: prefs.barMode, distScope: prefs.distScope };
  }

  function hostThemeMode() {
    return detectHostThemeMode({ preferAgAttr: true });
  }

  function paneFrames() {
    const out = [];
    try {
      document.querySelectorAll(PANE_FRAME_SELECTOR).forEach((f) => {
        let cid = '';
        try {
          cid = new URL(f.src).searchParams.get('conversationId') || '';
        } catch (e) {}
        if (f.contentWindow) out.push({ win: f.contentWindow, cid });
      });
    } catch (e) {}
    return out;
  }

  function snapForCid(cid) {
    for (const k of Object.keys(paneStates)) {
      const ps = paneStates[k];
      if (ps && ps.cid === cid && ps.lastSnap) {
        const s = ps.lastSnap;
        return {
          visualState: s.visualState,
          isExecuting: Boolean(s.isExecuting),
          chipText: s.chipText || '',
          noteHtml: s.noteHtml || '',
          noteClass: s.noteClass || ''
        };
      }
    }
    return null;
  }

  function postPaneState(frame, force) {
    const shown = frame.cid;
    const snap = snapForCid(shown);
    const theme = hostThemeMode();
    const prefs = panePrefs();
    const sig =
      shown +
      '|' +
      theme +
      '|' +
      prefs.barMode +
      '|' +
      prefs.distScope +
      '|' +
      (snap
        ? snap.visualState + '|' + (snap.isExecuting ? '1' : '0') + '|' + snap.chipText + '|' + snap.noteClass + '|' + snap.noteHtml
        : '');
    if (!force && nativePane.sent.get(frame.win) === sig) return;
    nativePane.sent.set(frame.win, sig);
    const msg = { type: 'agyprism:state', cid: shown, snap, theme, prefs };
    try {
      frame.win.postMessage(msg, '*');
    } catch (e) {}
  }

  function postPaneStates(force) {
    if (!SIDE_PANE) return;
    const frames = paneFrames();
    for (let i = 0; i < frames.length; i++) postPaneState(frames[i], force);
  }

  const _onPaneMessage = (e) => {
    const d = e && e.data;
    if (!d || typeof d !== 'object' || typeof d.type !== 'string' || d.type.indexOf('agyprism:') !== 0) return;
    const frame = paneFrames().find((f) => f.win === e.source);
    if (!frame) return;
    if (d.type === 'agyprism:ready') {
      nativePane.ready.add(frame.win);
      postPaneState(frame, true);
    } else if (d.type === 'agyprism:hb') {
      window.__ag_last_daemon_hb = Date.now();
    } else if (d.type === 'agyprism:prefs') {
      if (d.barMode === 'hit' || d.barMode === 'ctx' || d.barMode === 'dur' || d.barMode === 'out') dockStorageSet(DOCK_KEY_MODE, d.barMode);
      if (d.distScope === 'turn' || d.distScope === 'session') dockStorageSet(DOCK_KEY_SCOPE, d.distScope);
    }
  };

  function setPillContent(pill, bodyHtml, level) {
    const { body } = getPillParts(pill);
    if (body && body.__agRaw !== bodyHtml) {
      body.__agRaw = bodyHtml;
      body.__agShapeRaw = bodyHtml;
      body.__agShapeNoTags = false;
      body.__agStructKey = '';
      body.__agValEls = null;
      body.__agTtftEl = null;
      body.innerHTML = bodyHtml;
    }
    if (pill.getAttribute('data-level') !== level) pill.setAttribute('data-level', level);
  }

  function patchPillInPlace(pill, view, layout) {
    const { body } = getPillParts(pill);
    if (!body) return false;
    const last = view.last || {};
    const sess = view.session || {};
    const ctx = view.ctx || {};
    const sessionHit = view.cacheMode === 'session';
    const isDetailed = layout === 'detailed';
    const structKey = layout + '|' + (sessionHit ? '1' : '0');
    const v0 = tmFmtSec(last.ttft);
    const v1 = tmFmtTps(last.tps) + '/s';
    const v2 = tmFmtPct(sessionHit ? sess.hit : last.hit);
    const v3 = isDetailed ? tmFmtTok(last.out) : '';
    const isSlow = tmIsSlowTtft(last.ttft, sess.ttftMed);
    const shapeRaw = '首字' + v0 + '吞吐' + v1 + (sessionHit ? '累计缓存读' : '缓存读') + v2 + (isDetailed ? '输出' + v3 : '');
    const level = tmLevel(ctx);

    let patchedBody = false;
    if (body.__agStructKey === structKey && body.__agValEls && body.__agValEls.length === (isDetailed ? 4 : 3)) {
      const els = body.__agValEls;
      if (els[0].isConnected !== false) {
        if (els[0].textContent !== v0) els[0].textContent = v0;
        if (els[1].textContent !== v1) els[1].textContent = v1;
        if (els[2].textContent !== v2) els[2].textContent = v2;
        if (isDetailed && els[3].textContent !== v3) els[3].textContent = v3;
        if (body.__agTtftEl && body.__agTtftEl.classList) {
          body.__agTtftEl.classList.toggle('is-slow', isSlow);
        }
        body.__agShapeRaw = shapeRaw;
        body.__agShapeNoTags = true;
        body.__agRaw = '';
        patchedBody = true;
      }
    }
    if (!patchedBody) {
      const bodyHtml = renderPillMetrics(view, layout);
      if (body.__agRaw !== bodyHtml) {
        body.__agRaw = bodyHtml;
        body.innerHTML = bodyHtml;
      }
      body.__agShapeRaw = shapeRaw;
      body.__agShapeNoTags = true;
      const valEls = typeof body.querySelectorAll === 'function' ? body.querySelectorAll('.ag-lm-v') : null;
      if (valEls && valEls.length === (isDetailed ? 4 : 3)) {
        body.__agStructKey = structKey;
        body.__agValEls = valEls;
        body.__agTtftEl = body.querySelector ? body.querySelector('.ag-lm-ttft') : null;
      } else {
        body.__agStructKey = '';
        body.__agValEls = null;
        body.__agTtftEl = null;
      }
    }

    if (pill.getAttribute('data-level') !== level) pill.setAttribute('data-level', level);
    return true;
  }

  function paintPill(pill, m, fallbackLabel) {
    const view = payloadView(m);
    if (pill && pill.getAttribute('data-ag-pane') === 'main' && typeof window.__ag_set_ctx_health === 'function') {
      try { window.__ag_set_ctx_health(view); } catch (e) {}
    }
    if (view) {
      const layout = getTelemetryLayout();
      const rawSig = m && typeof m.sig === 'string' ? m.sig : '';
      const paintSig = rawSig ? 'v|' + rawSig + '|' + layout : '';
      if (paintSig && pill.__agPaintSig === paintSig && pill.hasAttribute('data-ag-has-data')) {
        return true;
      }
      if (!patchPillInPlace(pill, view, layout)) {
        const ctx = view.ctx || {};
        setPillContent(pill, renderPillMetrics(view, layout), tmLevel(ctx));
      }
      if (typeof window.__ag_refresh_pill_quota === 'function') {
        window.__ag_refresh_pill_quota();
      }
      if (typeof window.__ag_sync_conv_aura === 'function') {
        window.__ag_sync_conv_aura();
      }
      pill.__agPaintSig = paintSig;
      if (!pill.hasAttribute('data-ag-has-data')) pill.setAttribute('data-ag-has-data', '1');
      return true;
    }
    const emptySig = 'e|' + (fallbackLabel || '');
    if (pill.__agPaintSig === emptySig && !pill.hasAttribute('data-ag-has-data')) {
      return false;
    }
    const statusHtml = fallbackLabel ? '<span class="ag-lm-status">' + escapeStatusHtml(fallbackLabel) + '</span>' : '';
    setPillContent(pill, statusHtml, 'ok');
    pill.__agPaintSig = emptySig;
    if (pill.hasAttribute('data-ag-has-data')) pill.removeAttribute('data-ag-has-data');
    return false;
  }

  function findInputToolbarContext(inputBox) {
    if (!inputBox) return null;
    const modelTrigger = inputBox.querySelector('[data-testid="model-selector-trigger"]');
    if (!modelTrigger) return null;
    const isOurs = (el) => !!el && (el.classList.contains('ag-live-metrics-pill') || el.hasAttribute('data-ag-probe'));
    const groupsOf = (row) => {
      const kids = Array.prototype.filter.call(row.children, (el) => !isOurs(el));
      if (kids.length < 2) return null;
      const leftGroup = kids[0];
      const rightGroup = kids[kids.length - 1];
      if (!leftGroup.contains(modelTrigger)) return null;
      return { row, leftGroup, rightGroup };
    };

    const footer = modelTrigger.closest('.agy-composer-footer');
    if (footer && inputBox.contains(footer)) {
      const ctx = groupsOf(footer);
      if (ctx) return ctx;
    }
    let row = modelTrigger.parentElement;
    for (let i = 0; i < 8 && row && row !== inputBox; i++, row = row.parentElement) {
      const cs = getComputedStyle(row);
      if (!/flex/.test(cs.display) || /column/.test(cs.flexDirection)) continue;
      const ctx = groupsOf(row);
      if (ctx) return ctx;
    }
    return null;
  }

  function ensureMetricsPillForPane(pane, forceLayout = false, resetHysteresis = false) {
    if (!pane || !pane.inputBox) return null;
    const { key: paneKey, pillId, inputBox, cid } = pane;
    const ctx = findInputToolbarContext(inputBox);
    if (!ctx) return null;
    const { row, leftGroup, rightGroup } = ctx;
    const ps = getOrCreatePaneState(paneKey);

    let pill = document.getElementById(pillId) || ps.pillEl;
    if (!pill) {
      pill = document.createElement('div');
      pill.id = pillId;
      pill.className = 'ag-live-metrics-pill';
      pill.setAttribute('data-ag-pane', paneKey);
      // 先绑定到 paneState，防止 paintPill 回调期间重入 ensureMetricsPillForPane 时重复创建第二个同 id pill
      ps.pillEl = pill;
      const textSpanId = paneKey === 'main' ? ' id="ag-live-metrics-text"' : '';
      pill.innerHTML =
        '<span' +
        textSpanId +
        ' class="ag-live-metrics-text" data-ag-zone="detail"><span class="ag-lm-state"></span><span class="ag-lm-body"></span></span>';
      paintPill(pill, cid ? metricsByCid[cid] : null, '');

      const metricsZone = pill.querySelector('.ag-live-metrics-text') || pill;
      const onEnter = () => {
        const tt = metricsTooltipEl();
        const ownOpen = isMetricsTooltipOpen(tt) && (window.__ag_tt_owner_pane || 'main') === paneKey;
        if (ownOpen) {
          if (window.__ag_tt_hide_timer) {
            clearTimeout(window.__ag_tt_hide_timer);
            window.__ag_tt_hide_timer = null;
          }
          return;
        }
        if (window.__ag_tt_show_timer) return;
        scheduleShowMetricsTooltip(paneKey);
      };
      metricsZone.addEventListener('mouseenter', onEnter);

      metricsZone.addEventListener('mouseleave', () => {
        scheduleHideMetricsTooltip();
      });

      metricsZone.addEventListener('click', (e) => {
        e.stopPropagation();
        clearMetricsTooltipTimers();
        const tt = metricsTooltipEl();
        const isOwnPinned =
          window.__ag_tt_pinned &&
          isMetricsTooltipOpen(tt) &&
          (window.__ag_tt_owner_pane || 'main') === paneKey;
        if (isOwnPinned) {
          hideMetricsTooltip();
        } else {
          showMetricsTooltip(paneKey, true);
        }
      });
    }

    if (typeof window.__ag_sync_skill_badge === 'function') {
      window.__ag_sync_skill_badge(pill);
    }

    const needReobserve =
      ps.roObserved !== row || ps.roObservedLeft !== leftGroup || ps.roObservedRight !== rightGroup;
    const needToolbarMeasure = forceLayout || resetHysteresis || needReobserve || ps.toolbarDirty !== false || !ps.toolbarMetrics;
    if (needToolbarMeasure) {
      const rw = Math.round(row.getBoundingClientRect().width || 0);
      const measureIntrinsicWidth = (el, depth) => {
        if (!el || el === pill) return 0;
        let cs = null;
        try { cs = getComputedStyle(el); } catch (e) {}
        if (cs && cs.display === 'none') return 0;
        const kids = el.children;
        const grows = cs && (parseFloat(cs.flexGrow || '0') || 0) > 0;
        // Unwrap flex-growing containers so expanded empty space is not miscounted as occupied toolbar width.
        if (depth < 4 && (depth === 0 || grows) && kids && kids.length > 0) {
          let w = 0;
          let visible = 0;
          for (let i = 0; i < kids.length; i++) {
            const ch = kids[i];
            if (ch === pill) continue;
            const cw = measureIntrinsicWidth(ch, depth + 1);
            if (cw > 0) {
              w += cw;
              visible++;
            }
          }
          if (cs) {
            const gap = parseFloat(cs.columnGap || cs.gap || '0') || 0;
            const pad = (parseFloat(cs.paddingLeft || '0') || 0) + (parseFloat(cs.paddingRight || '0') || 0);
            if (visible > 1 && gap > 0) w += Math.ceil(gap * (visible - 1));
            if (pad > 0) w += Math.ceil(pad);
          }
          return w;
        }
        return Math.ceil((el.getBoundingClientRect && el.getBoundingClientRect().width) || 0);
      };
      ps.toolbarMetrics = {
        rowWidth: rw,
        leftUsed: measureIntrinsicWidth(leftGroup, 0),
        rightUsed: measureIntrinsicWidth(rightGroup, 0)
      };
      ps.toolbarDirty = false;
    }
    const rowWidth = ps.toolbarMetrics.rowWidth;
    const leftUsed = ps.toolbarMetrics.leftUsed;
    const rightUsed = ps.toolbarMetrics.rightUsed;
    if (resetHysteresis) ps.rowMode = '';
    const prevMode = ps.rowMode || '';

    const { sig: contentSig, hasVisibleContent } = readPillShapeSig(pill);
    if (forceLayout || ps.fitSig !== contentSig || !ps.fitWidths) {
      const measured = measurePillFitWidths(pill);
      if (measured) {
        ps.fitWidths = measured;
        const minW = measured[PILL_FIT_LEVELS[PILL_FIT_LEVELS.length - 1]] || 0;
        ps.fitSig = !hasVisibleContent || minW > 0 ? contentSig : '';
      }
    }
    const avail = rowWidth - leftUsed - rightUsed - 24;
    const curIdx = prevMode === 'bottom' ? PILL_FIT_LEVELS.length : PILL_FIT_LEVELS.indexOf(prevMode);
    let mode = 'bottom';
    if (rowWidth <= 0 || !ps.fitWidths || !row.parentElement) {
      mode = 'full';
    } else {
      for (let i = 0; i < PILL_FIT_LEVELS.length; i++) {
        const slack = curIdx >= 0 && i < curIdx ? 16 : 0;
        if (ps.fitWidths[PILL_FIT_LEVELS[i]] + slack <= avail) {
          mode = PILL_FIT_LEVELS[i];
          break;
        }
      }
    }
    const below = mode === 'bottom';
    let fit = mode;
    if (below) {
      fit = PILL_FIT_LEVELS[PILL_FIT_LEVELS.length - 1];
      for (const lv of PILL_FIT_LEVELS) {
        if (ps.fitWidths[lv] <= rowWidth - 16) {
          fit = lv;
          break;
        }
      }
    }
    const rowMode = below ? 'bottom' : 'middle';
    const sig = mode + ':' + fit + ':' + Math.round(rowWidth / 8) + ':' + Math.round(avail / 8);
    const rowAttrMismatch = !below && row.getAttribute('data-ag-row-mode') !== 'middle';
    const pillAttrMismatch = pill.getAttribute('data-ag-row-mode') !== rowMode || pill.getAttribute('data-ag-fit') !== fit;

    if (forceLayout || ps.layoutSig !== sig || rowAttrMismatch || pillAttrMismatch || !pill.isConnected || !inputBox.contains(pill)) {
      ps.rowMode = mode;
      ps.layoutSig = sig;
      inputBox.querySelectorAll('[data-ag-row-mode]').forEach((el) => {
        if (el !== pill && (below || el !== row)) el.removeAttribute('data-ag-row-mode');
      });
      if (!below) row.setAttribute('data-ag-row-mode', 'middle');
      pill.setAttribute('data-ag-row-mode', rowMode);
      pill.setAttribute('data-ag-fit', fit);
    }
    if (below) {
      if (pill.parentElement !== row.parentElement || row.nextElementSibling !== pill) {
        row.parentElement.insertBefore(pill, row.nextSibling);
      }
    } else if (pill.parentElement !== row || pill.nextElementSibling !== rightGroup) {
      row.insertBefore(pill, rightGroup);
    }
    ps.pillEl = pill;

    if (needReobserve && typeof ResizeObserver !== 'undefined') {
      if (ps.ro) {
        try { ps.ro.disconnect(); } catch (e) {}
      }
      if (ps.roRaf && typeof cancelAnimationFrame === 'function') {
        try { cancelAnimationFrame(ps.roRaf); } catch (e) {}
        ps.roRaf = 0;
      }
      ps.roObserved = row;
      ps.roObservedLeft = leftGroup;
      ps.roObservedRight = rightGroup;
      const lastWidths = typeof WeakMap === 'function' ? new WeakMap() : null;
      const runRelayout = () => {
        ps.roRaf = 0;
        ps.toolbarDirty = true;
        const curPane = getPaneByKey(paneKey);
        if (!curPane) return;
        const p = document.getElementById(pillId);
        if (!p || p.style.display === 'none') return;
        ensureMetricsPillForPane(curPane, false, false);
        const tt = metricsTooltipEl();
        if (tt && isMetricsTooltipOpen(tt) && (window.__ag_tt_owner_pane || 'main') === paneKey) {
          positionMetricsTooltip(p, tt, curPane.inputBox);
        }
      };
      ps.ro = new ResizeObserver((entries) => {
        // Ignore pure vertical height changes (e.g. multi-line typing in composer) unless width changed.
        if (lastWidths && Array.isArray(entries) && entries.length > 0) {
          let widthChanged = false;
          for (let i = 0; i < entries.length; i++) {
            const ent = entries[i];
            if (!ent || !ent.target) continue;
            const w = ent.contentRect ? Math.round(ent.contentRect.width) : -1;
            if (w < 0) {
              widthChanged = true;
              break;
            }
            const prevW = lastWidths.get(ent.target);
            if (prevW !== w) {
              lastWidths.set(ent.target, w);
              if (prevW !== undefined) {
                widthChanged = true;
              } else if (ent.target === row && ps.toolbarMetrics && Math.abs(w - ps.toolbarMetrics.rowWidth) > 1) {
                widthChanged = true;
              }
            }
          }
          if (!widthChanged) {
            const tt = metricsTooltipEl();
            if (tt && isMetricsTooltipOpen(tt) && (window.__ag_tt_owner_pane || 'main') === paneKey) {
              const p = document.getElementById(pillId);
              if (p) positionMetricsTooltip(p, tt, inputBox);
            }
            return;
          }
        }
        ps.toolbarDirty = true;
        if (typeof requestAnimationFrame === 'function') {
          if (ps.roRaf) return;
          ps.roRaf = requestAnimationFrame(runRelayout);
        } else {
          runRelayout();
        }
      });
      try { ps.ro.observe(inputBox); } catch (e) {}
      try { ps.ro.observe(row); } catch (e) {}
      try { ps.ro.observe(leftGroup); } catch (e) {}
      try { ps.ro.observe(rightGroup); } catch (e) {}
    }

    return pill;
  }

  function pruneStalePills(activePanes) {
    const activeKeys = new Set(activePanes.map((p) => p.key));
    for (const [k, pid] of [['main', 'ag-live-metrics-pill'], ['side', 'ag-side-metrics-pill']]) {
      if (activeKeys.has(k)) continue;
      const stale = document.getElementById(pid);
      if (stale) stale.remove();
      const ps = paneStates[k];
      if (ps) {
        if (ps.roObserved && ps.roObserved.removeAttribute) {
          try { ps.roObserved.removeAttribute('data-ag-row-mode'); } catch (e) {}
        }
        if (ps.ro) {
          try { ps.ro.disconnect(); } catch (e) {}
          ps.ro = null;
        }
        ps.roObserved = null;
        ps.roObservedLeft = null;
        ps.roObservedRight = null;
        ps.pillEl = null;
        if (ps.roRaf && typeof cancelAnimationFrame === 'function') {
          try { cancelAnimationFrame(ps.roRaf); } catch (e) {}
          ps.roRaf = 0;
        }
        ps.cid = '';
        ps.waitTracker = null;
        ps.lastSnap = null;
        ps.layoutSig = '';
        ps.rowMode = '';
      }
      if ((window.__ag_tt_owner_pane || '') === k) {
        hideMetricsTooltip();
      }
    }
  }

  ensureMetricsPill = function ensureMetricsPill(forceLayout = false, resetHysteresis = false) {
    const panes = discoverConversationPanes();
    pruneStalePills(panes);
    let mainPill = null;
    for (let i = 0; i < panes.length; i++) {
      const pill = ensureMetricsPillForPane(panes[i], forceLayout, resetHysteresis);
      if (panes[i].key === 'main') mainPill = pill;
    }
    return mainPill;
  }

  function applyPendingWaitVisualsForPane(pane, now, paintedCid, preLive) {
    const { key: paneKey, pillId, inputBox, container, cid: curCid } = pane;
    const ps = getOrCreatePaneState(paneKey);
    const m = curCid && metricsByCid[curCid] ? metricsByCid[curCid] : null;
    const st = m && m.status ? m.status : null;
    const live =
      preLive !== undefined
        ? preLive
        : typeof readLiveCascadeRuntimeState === 'function'
        ? readLiveCascadeRuntimeState(curCid, inputBox, container)
        : null;

    ps.cid = curCid;
    const activity = deriveActivity({ st, live });
    const liveMatched = Boolean(live && live.matched);
    const liveProgressLen = liveMatched ? Number(live.activeProgressLen) || 0 : 0;
    let contentLen = liveProgressLen;
    if (contentLen <= 0 && activity.isExecuting && typeof readActiveStreamProgressLen === 'function') {
      contentLen = readActiveStreamProgressLen(container);
      // Seed baseline DOM length on idle->executing transition so existing prose does not register as live streaming.
      if (ps.waitTracker && ps.waitTracker.cid === curCid && !ps.waitTracker.waitStartMs) {
        ps.waitTracker = Object.assign({}, ps.waitTracker, { contentLen });
      }
    }
    ps.waitTracker = advanceWaitTracker(ps.waitTracker, {
      now,
      cid: curCid,
      activity,
      stepCounts: [
        st && typeof st.totalSteps === 'number' ? st.totalSteps : 0,
        st && typeof st.totalGenerations === 'number' ? st.totalGenerations : 0,
        liveMatched && typeof live.totalStepsLen === 'number' ? live.totalStepsLen : 0
      ],
      contentLen,
      unconnected: Boolean(
        curCid && liveMatched && live.hasProvider && Number(live.aspStatus) === 0 && !live.hasTrajectory
      )
    });
    const { waitSec, unconnSec, isStreaming } = ps.waitTracker;
    const slowWaitSec = typeof WAIT_DEFAULTS === 'object' && WAIT_DEFAULTS ? WAIT_DEFAULTS.SLOW_WAIT_SEC : 60;
    const snap = computeStatusSnapshot({
      now,
      st,
      live,
      waitSec,
      unconnSec,
      lastHb: window.__ag_last_daemon_hb || 0,
      visibleSince: window.__ag_visible_since || 0,
      documentHidden: Boolean(document.hidden),
      navigatorOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
      hasConversation: Boolean(curCid),
      curModel:
        activity.isExecuting && waitSec >= slowWaitSec && typeof getSelectedModelLabel === 'function'
          ? getSelectedModelLabel(inputBox)
          : '',
      isStreaming
    });
    ps.lastSnap = snap;
    if (typeof advanceTaskNotifyTracker === 'function' && !window.__AG_DISABLE_TASK_NOTIFY__) {
      const focused =
        typeof document !== 'undefined' &&
        !document.hidden &&
        (typeof document.hasFocus !== 'function' || document.hasFocus());
      ps.notifyTracker = advanceTaskNotifyTracker(ps.notifyTracker, {
        now,
        cid: curCid,
        isExecuting: snap.isExecuting,
        isWaitingUser: snap.isWaitingUser,
        waitingFor: snap.waitingFor,
        visualState: snap.visualState,
        windowFocused: focused
      });
      if (ps.notifyTracker && ps.notifyTracker.event) {
        dispatchTaskAlert(ps.notifyTracker.event);
      }
    }

    const hasData = Boolean(payloadView(m));
    const hasActiveStatus = Boolean(
      snap.visualState === 'error' || snap.visualState === 'slow' || snap.isExecuting
    );
    const hasSkillAlert = Boolean(
      paneKey === 'main' &&
      MODULES.skillHealth &&
      typeof window.__ag_has_skill_alert === 'function' &&
      window.__ag_has_skill_alert()
    );
    const showPill = Boolean((MODULES.metrics && (hasData || hasActiveStatus)) || hasSkillAlert);

    let pill = document.getElementById(pillId);
    if (showPill && !pill) {
      pill = ensureMetricsPillForPane(pane, false, false);
    }

    if (pill) {
      const wasHidden = pill.style.display !== 'inline-flex';
      const disp = showPill ? 'inline-flex' : 'none';
      if (pill.style.display !== disp) pill.style.display = disp;

      let pillShapeChanged = false;
      if (showPill) {
        if (typeof window.__ag_sync_skill_badge === 'function' && window.__ag_sync_skill_badge(pill)) {
          pillShapeChanged = true;
        }
        if (!(hasData && paintedCid && curCid === paintedCid)) {
          const prevShape = readPillShapeSig(pill).sig;
          const fallbackLabel =
            snap.visualState === 'error'
              ? (snap.chipText || '连接异常')
              : snap.visualState === 'slow'
              ? (snap.chipText || '等待响应…')
              : snap.isExecuting
              ? (snap.chipText || '生成中…')
              : '';
          paintPill(pill, m, fallbackLabel);
          if (prevShape !== readPillShapeSig(pill).sig) pillShapeChanged = true;
        }
      } else {
        paintPill(pill, null, '');
        const ctx = findInputToolbarContext(inputBox);
        if (ctx && ctx.row && ctx.row.hasAttribute('data-ag-row-mode')) {
          ctx.row.removeAttribute('data-ag-row-mode');
        }
        ps.layoutSig = '';
        ps.rowMode = '';
        if (
          (window.__ag_tt_owner_pane || 'main') === paneKey &&
          (isMetricsTooltipOpen(metricsTooltipEl()) || window.__ag_tt_pinned || window.__ag_tt_show_timer)
        ) {
          hideMetricsTooltip();
        }
      }

      const state =
        snap.visualState === 'error' || snap.visualState === 'slow' || snap.isExecuting
          ? snap.visualState
          : 'idle';
      if (pill.getAttribute('data-state') !== state) pill.setAttribute('data-state', state);
      const live = snap.isExecuting ? '1' : '0';
      if (pill.getAttribute('data-ag-live') !== live) pill.setAttribute('data-ag-live', live);
      const compacting = Boolean(
        (m && m.view && m.view.ctx && m.view.ctx.compacting) ||
          activity.kind === 'compact'
      );
      if (compacting) {
        if (pill.getAttribute('data-compacting') !== '1') pill.setAttribute('data-compacting', '1');
      } else if (pill.hasAttribute('data-compacting')) {
        pill.removeAttribute('data-compacting');
      }
      const stateEl = getPillParts(pill).state;
      let stateTextChanged = false;
      if (stateEl) {
        const stateText =
          hasData && (state === 'slow' || state === 'error')
            ? snap.chipText || (state === 'error' ? '连接异常' : '等待响应')
            : '';
        if (stateEl.textContent !== stateText) {
          stateEl.textContent = stateText;
          stateTextChanged = true;
        }
      }
      if (showPill && (wasHidden || !ps.layoutSig || ps.toolbarDirty || stateTextChanged || pillShapeChanged)) {
        pill = ensureMetricsPillForPane(pane, false, false) || pill;
      }
      const wantTitle = !showPill || hasData ? '' : snap.dotTitle || '';
      if ((pill.getAttribute('title') || '') !== wantTitle) {
        if (wantTitle) pill.setAttribute('title', wantTitle);
        else pill.removeAttribute('title');
      }
    }

    if (
      !showPill &&
      (window.__ag_tt_owner_pane || 'main') === paneKey &&
      (isMetricsTooltipOpen(metricsTooltipEl()) || window.__ag_tt_pinned || window.__ag_tt_show_timer)
    ) {
      hideMetricsTooltip();
    }

    const tt = metricsTooltipEl();
    if (tt && (window.__ag_tt_owner_pane || 'main') === paneKey) {
      syncTooltipLiveOverlay(tt, snap, pill, inputBox);
    }

    return snap;
  }

  function needsLiveProbeTimer() {
    if (!MODULES.metrics || document.hidden) return false;
    const keys = Object.keys(paneStates);
    for (let i = 0; i < keys.length; i++) {
      const ps = paneStates[keys[i]];
      if (!ps) continue;
      const snap = ps.lastSnap;
      if (
        snap &&
        (snap.shouldStartWaitTimer ||
          snap.isExecuting ||
          snap.isStreamUnconnected ||
          snap.visualState === 'running' ||
          snap.visualState === 'slow')
      ) {
        return true;
      }
      const wt = ps.waitTracker;
      if (wt && (wt.waitStartMs > 0 || wt.unconnStartMs > 0 || wt.isStreaming)) {
        return true;
      }
    }
    return false;
  }

  function syncLiveProbeTimer() {
    if (needsLiveProbeTimer()) {
      if (!window.__ag_live_probe_timer) {
        window.__ag_live_probe_timer = setInterval(() => {
          if (document.hidden) {
            syncLiveProbeTimer();
            return;
          }
          applyPendingWaitVisuals();
        }, 1000);
      }
    } else if (window.__ag_live_probe_timer) {
      try { clearInterval(window.__ag_live_probe_timer); } catch (e) {}
      window.__ag_live_probe_timer = null;
    }
  }

  function applyPendingWaitVisuals(prePanes, _preMainCid, paintedCid, preLiveByKey) {
    if (!MODULES.metrics) {
      syncLiveProbeTimer();
      return null;
    }
    const now = Date.now();
    const panes = Array.isArray(prePanes) ? prePanes : discoverConversationPanes();
    if (!Array.isArray(prePanes)) pruneStalePills(panes);
    let mainSnap = null;
    for (let i = 0; i < panes.length; i++) {
      const preLive = preLiveByKey && Object.prototype.hasOwnProperty.call(preLiveByKey, panes[i].key) ? preLiveByKey[panes[i].key] : undefined;
      const snap = applyPendingWaitVisualsForPane(panes[i], now, paintedCid, preLive);
      if (panes[i].key === 'main') {
        mainSnap = snap;
      }
    }
    postPaneStates(false);
    syncLiveProbeTimer();
    return mainSnap;
  }

  window.__ag_refresh_wait_ui = applyPendingWaitVisuals;

  const PANE_ROUTE_SKIP_SELECTOR =
    '.bg-sidebar, aside, [data-testid="sidebar"], [data-testid="conversation-row-sidebar"], ' +
    '[role="dialog"], [role="alertdialog"], [data-base-ui-portal], [data-radix-popper-content-wrapper], ' +
    '[data-markdown-root], [data-lexical-editor="true"], .monaco-editor, .monaco-diff-editor, .xterm, .prose, .markdown, ' +
    '[data-testid="user-message-content"], [data-ag-scene-bg], [data-ag-probe="1"], ' +
    '#ag-live-metrics-pill, .ag-live-metrics-pill, #ag-live-metrics-tooltip, #ag-pill-measure-host';

  function ensurePaneRouteObserver() {
    if (!MODULES.metrics || !document.body || typeof MutationObserver === 'undefined') return;
    if (window.__ag_pane_route_observer) return;
    const scheduleSync = () => {
      if (window.__ag_pane_route_raf) return;
      window.__ag_pane_route_raf = requestAnimationFrame(() => {
        window.__ag_pane_route_raf = null;
        checkRouteAndMountMetrics();
      });
    };
    const skipCache = new WeakMap();
    const isSkippedTarget = (el) => {
      if (!el || el.nodeType !== 1 || !el.closest) return false;
      const cached = skipCache.get(el);
      if (cached !== undefined) return cached;
      const p = el.parentElement;
      if (p && skipCache.get(p) === true) {
        skipCache.set(el, true);
        return true;
      }
      const res = Boolean(el.closest(PANE_ROUTE_SKIP_SELECTOR));
      skipCache.set(el, res);
      return res;
    };
    window.__ag_pane_route_observer = new MutationObserver((mutations) => {
      let hitPane = false;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === 'attributes') {
          if (m.attributeName === 'data-cascade-id') {
            hitPane = true;
            break;
          }
          continue;
        }
        if (isSkippedTarget(m.target)) {
          continue;
        }
        const checkList = (nodes) => {
          if (!nodes || nodes.length === 0) return;
          for (let j = 0; j < nodes.length; j++) {
            const n = nodes[j];
            if (n.nodeType !== 1) continue;
            if (n.matches && n.matches(PANE_ROUTE_SKIP_SELECTOR)) continue;
            const tid = n.getAttribute ? n.getAttribute('data-testid') || '' : '';
            if (
              n.id === SELECTORS.inputBoxId ||
              tid === 'side-question-tab-content' ||
              tid === 'side-question-tab-composer' ||
              tid === 'side-question-tab-conversation' ||
              (n.querySelector &&
                n.querySelector('[data-testid="side-question-tab-content"], [id="' + SELECTORS.inputBoxId + '"]'))
            ) {
              hitPane = true;
              return;
            }
          }
        };
        checkList(m.addedNodes);
        if (!hitPane) checkList(m.removedNodes);
        if (hitPane) break;
      }
      if (hitPane) {
        scheduleSync();
      }
    });
    try {
      window.__ag_pane_route_observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-cascade-id']
      });
    } catch (e) {}
  }

  window.__ag_apply_prefs = function (prefs) {
    if (!prefs || typeof prefs !== 'object') return;
    if (prefs.telemetryLayout === 'compact' || prefs.telemetryLayout === 'detailed') {
      boot.telemetryLayout = prefs.telemetryLayout;
      if (window.__AGYPRISM_CTX__) window.__AGYPRISM_CTX__.telemetryLayout = prefs.telemetryLayout;
    }
    const panes = discoverConversationPanes();
    pruneStalePills(panes);
    for (let i = 0; i < panes.length; i++) {
      const pane = panes[i];
      const pill = document.getElementById(pane.pillId);
      if (pill && pane.cid && metricsByCid[pane.cid]) {
        paintPill(pill, metricsByCid[pane.cid], '');
        ensureMetricsPillForPane(pane, true, true);
      }
    }
    applyPendingWaitVisuals(panes);
  };

  window.__ag_render_metrics = function (payload) {
    window.__ag_last_daemon_hb = Date.now();
    if (!payload || typeof payload !== 'object') return;
    const payloadCid = String(payload.cid || payload.cascadeId || '').trim();
    if (!payloadCid) return;

    const panes = discoverConversationPanes();
    let mainCid = '';
    let matchedWatched = false;
    for (let i = 0; i < panes.length; i++) {
      if (panes[i].key === 'main') mainCid = panes[i].cid || '';
      if (panes[i].cid === payloadCid) matchedWatched = true;
    }
    if (!mainCid) mainCid = extractCascadeId();
    if (!matchedWatched) {
      if (payloadCid === mainCid) {
        matchedWatched = true;
      } else {
        const watched = getWatchedCascadeIds();
        if (!watched.includes(payloadCid)) return;
      }
    }

    storeMetricsPayload(payloadCid, payload);
    if (payloadCid === mainCid) {
      window.__ag_last_metrics = payload;
    }
    if (!MODULES.metrics) return;

    pruneStalePills(panes);
    // Read live runtime state before DOM mutations so loading-banner rect reads never cause a forced reflow.
    const preLiveByKey = {};
    if (typeof readLiveCascadeRuntimeState === 'function') {
      for (let i = 0; i < panes.length; i++) {
        const p = panes[i];
        preLiveByKey[p.key] = readLiveCascadeRuntimeState(p.cid, p.inputBox, p.container);
      }
    }
    const tt = metricsTooltipEl();
    const hasView = Boolean(payloadView(payload));
    for (let i = 0; i < panes.length; i++) {
      const pane = panes[i];
      if (pane.cid !== payloadCid) continue;
      if (!hasView) continue;
      const ps = getOrCreatePaneState(pane.key);
      let pill = ps.pillEl;
      if (!pill || pill.isConnected === false || pill.id !== pane.pillId) {
        pill = document.getElementById(pane.pillId);
        ps.pillEl = pill || null;
      }
      const needsMount = !pill || !pill.isConnected || !pane.inputBox.contains(pill);
      const prevFitSig = ps.fitSig || '';
      if (needsMount) {
        pill = ensureMetricsPillForPane(pane, false, false);
        ps.pillEl = pill || null;
      }
      if (pill && paintPill(pill, payload, '')) {
        const nextFitSig = readPillShapeSig(pill).sig;
        if (needsMount || ps.toolbarDirty || !ps.layoutSig || prevFitSig !== nextFitSig) {
          pill = ensureMetricsPillForPane(pane, false, false) || pill;
          ps.pillEl = pill || null;
        }
      }
      if (isMetricsTooltipOpen(tt) && (window.__ag_tt_owner_pane || 'main') === pane.key) {
        const res = hydrateTooltipForPane(pane.key);
        if (res && pill) positionMetricsTooltip(pill, res.tt, pane.inputBox);
      }
    }

    ensurePaneRouteObserver();
    applyPendingWaitVisuals(panes, mainCid, hasView ? payloadCid : '', preLiveByKey);
  };

  function currentRouteKey() {
    if (!window.location) return '';
    return String(window.location.pathname || '') + String(window.location.search || '') + String(window.location.hash || '');
  }
  let lastDispatchedRouteKey = currentRouteKey();
  function dispatchRouteChangeEvent(pathname) {
    try {
      const ev =
        typeof CustomEvent === 'function'
          ? new CustomEvent('agyprism:route-change', { detail: { pathname } })
          : typeof Event === 'function'
          ? new Event('agyprism:route-change')
          : null;
      if (ev && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(ev);
      }
    } catch (e) {}
  }
  function emitRouteChangeIfNeeded() {
    const curKey = currentRouteKey();
    if (curKey === lastDispatchedRouteKey) return;
    lastDispatchedRouteKey = curKey;
    dispatchRouteChangeEvent((window.location && window.location.pathname) || '');
  }
  window.__ag_emit_route_change = emitRouteChangeIfNeeded;

  const HEADER_TELEMETRY_BTN_ID = 'ag-header-telemetry-btn';
  // 与插件官方 logo.svg 及右侧「用量统计」标签页图标保持完全一致
  const HEADER_TELEMETRY_ICON_SVG =
    '<svg class="ag-ht-ico" viewBox="0 0 64 64" width="16" height="16" fill="none" aria-hidden="true">' +
    '<path class="ag-ht-c3" d="M25.5 13.5H28a5 5 0 0 1 5 5v11" transform="rotate(52 21 44)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path class="ag-ht-c2" d="M25.5 13.5H28a5 5 0 0 1 5 5v11" transform="rotate(26 21 44)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<rect class="ag-ht-c1" x="13" y="13.5" width="20" height="37" rx="5" stroke-width="2.8"/>' +
    '</svg>';
  let _headerToggleBusy = false;
  let _headerSyncTimer = 0;

  // 查找右侧辅助面板标签栏中已打开的「用量统计」标签页
  function findUsageAuxTab() {
    const byId = document.querySelector(
      '[data-testid="side-panel-tab-strip-scroller"] .agy-aux-tab:has(button[data-tab-id="sidecar__agyprism/agyprism__/"])'
    );
    if (byId) return byId;
    const tabs = document.querySelectorAll('[data-testid="side-panel-tab-strip-scroller"] .agy-aux-tab');
    for (let i = 0; i < tabs.length; i++) {
      const titleEl = tabs[i].querySelector('.agy-aux-tab-title');
      const txt = ((titleEl ? titleEl.textContent : tabs[i].textContent) || '').trim();
      if (txt === '用量统计') return tabs[i];
    }
    return null;
  }

  // 判断右侧辅助面板是否已展开且当前正停留在「用量统计」标签页
  function isUsageAuxPaneActive() {
    const auxBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
    if (!auxBtn || auxBtn.getAttribute('aria-expanded') !== 'true') return false;
    const tab = findUsageAuxTab();
    if (!tab) return false;
    const cls = String(tab.className || '');
    if (/\bbg-secondary\b/.test(cls) && !/\bbg-transparent\b/.test(cls)) return true;
    const iframe = document.querySelector('iframe[data-testid="sidecar-iframe"]');
    return !!(iframe && iframe.getBoundingClientRect().width > 0 && !/\bbg-transparent\b/.test(cls));
  }

  function scheduleHeaderTelemetrySync(delayMs) {
    if (_headerSyncTimer) clearTimeout(_headerSyncTimer);
    _headerSyncTimer = setTimeout(() => {
      _headerSyncTimer = 0;
      syncHeaderTelemetryBtn();
    }, delayMs || 150);
  }

  // 一键展开/切换到右侧「用量统计」AUX_PANE；若当前已在展示则直接收起右侧面板
  async function toggleUsageAuxPane() {
    if (_headerToggleBusy || !MODULES.metrics) return;
    _headerToggleBusy = true;
    const waitFor = (fn, maxMs) =>
      new Promise((resolve) => {
        const first = fn();
        if (first) return resolve(first);
        const deadline = Date.now() + (maxMs || 600);
        const step = () => {
          const hit = fn();
          if (hit || Date.now() >= deadline) return resolve(hit || null);
          setTimeout(step, 40);
        };
        setTimeout(step, 40);
      });
    try {
      const auxBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
      if (!auxBtn) return;
      if (isUsageAuxPaneActive()) {
        auxBtn.click();
        return;
      }
      if (auxBtn.getAttribute('aria-expanded') !== 'true') {
        auxBtn.click();
        await waitFor(
          () =>
            document.querySelector('[data-testid="side-panel-tab-strip-scroller"]') ||
            document.querySelector('[data-testid="side-panel-new-tab-button"]') ||
            document.querySelector('[data-testid="new-tab-card-extensions"]'),
          700
        );
      }
      const existingTab = findUsageAuxTab();
      if (existingTab) {
        const tabBtn = existingTab.querySelector(
          'button:not([aria-label*="关闭"]):not([aria-label*="Close"])'
        );
        if (tabBtn) tabBtn.click();
        return;
      }
      // 标签栏尚无「用量统计」标签时，依次进入新标签页 → 扩展插件 → 用量统计
      let extBtn = document.querySelector('[data-testid="new-tab-card-extensions"]');
      if (!extBtn) {
        const newTabBtn = document.querySelector('[data-testid="side-panel-new-tab-button"]');
        if (newTabBtn) {
          newTabBtn.click();
          extBtn = await waitFor(() => document.querySelector('[data-testid="new-tab-card-extensions"]'), 700);
        }
      }
      if (!extBtn) return;
      extBtn.click();
      const usageItem = await waitFor(() => {
        const items = document.querySelectorAll('[data-testid="plugins-submenu-item"]');
        for (let i = 0; i < items.length; i++) {
          const txt = (items[i].textContent || '').trim();
          if (txt === '用量统计' || txt.indexOf('用量统计') !== -1 || /agyprism/i.test(txt)) {
            return items[i];
          }
        }
        return null;
      }, 700);
      if (usageItem) usageItem.click();
    } catch (err) {
      try {
        console.warn('[AgyPrism] toggleUsageAuxPane failed:', err);
      } catch (e) {}
    } finally {
      _headerToggleBusy = false;
      scheduleHeaderTelemetrySync(180);
    }
  }

  // 将顶栏「用量统计」快捷按钮挂载在「更多操作（⋮）」按钮紧左侧并同步激活态
  function syncHeaderTelemetryBtn() {
    const existing = document.getElementById(HEADER_TELEMETRY_BTN_ID);
    if (!MODULES.metrics || IS_SWARM_PLUGIN_FRAME) {
      if (existing) existing.remove();
      return;
    }
    const moreBtn = document.querySelector('[data-testid="titlebar-more-actions"]');
    if (!moreBtn || !moreBtn.parentElement) return;
    let btn = existing;
    if (!btn) {
      btn = document.createElement('button');
      btn.id = HEADER_TELEMETRY_BTN_ID;
      btn.type = 'button';
      btn.className =
        'agy-button agy-button-sm inline-flex items-center font-medium transition-colors select-none outline-none cursor-pointer justify-center disabled:opacity-50 bg-transparent text-muted-foreground hover:text-foreground hover:bg-secondary focus-visible:text-foreground focus-visible:bg-secondary h-7 text-base rounded-md gap-1.5 px-2 whitespace-nowrap !text-compact !font-normal text-secondary-foreground ag-header-telemetry-btn';
      btn.setAttribute('data-ag-no-i18n', '1');
      btn.setAttribute('aria-label', '用量统计');
      btn.title = '打开或收起右侧「用量统计」面板';
      btn.innerHTML = HEADER_TELEMETRY_ICON_SVG + '<span class="ag-ht-lbl">用量统计</span>';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleUsageAuxPane();
      });
    }
    if (btn.parentElement !== moreBtn.parentElement || btn.nextElementSibling !== moreBtn) {
      moreBtn.parentElement.insertBefore(btn, moreBtn);
    }
    const active = isUsageAuxPaneActive();
    const nextActive = active ? '1' : '0';
    if (btn.getAttribute('data-active') !== nextActive) {
      btn.setAttribute('data-active', nextActive);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  checkRouteAndMountMetrics = function checkRouteAndMountMetrics() {
    emitRouteChangeIfNeeded();
    if (!MODULES.metrics) return;
    syncHeaderTelemetryBtn();
    const mainCid = extractCascadeId();
    const panes = discoverConversationPanes(mainCid);
    pruneStalePills(panes);

    const watchedIds = getWatchedCascadeIds(mainCid);
    const watchedSig = watchedIds.join(',');
    window.__ag_watched_cascade_id = mainCid || '';
    if (window.__ag_last_watched_sig !== watchedSig) {
      window.__ag_last_watched_sig = watchedSig;
      if (typeof window.__agRequestMetrics === 'function') {
        try { window.__agRequestMetrics(watchedSig); } catch (e) {}
      }
    }

    for (let i = 0; i < panes.length; i++) {
      const pane = panes[i];
      const ps = getOrCreatePaneState(pane.key);
      if (ps.cid !== pane.cid) {
        ps.cid = pane.cid;
        ps.waitTracker = null;
        if (pane.key === 'main') {
          window.__ag_last_metrics = pane.cid && metricsByCid[pane.cid] ? metricsByCid[pane.cid] : null;
        }
        if ((window.__ag_tt_owner_pane || 'main') === pane.key) {
          hideMetricsTooltip();
          const tt = metricsTooltipEl();
          if (tt) {
            tt.__agRaw = '';
            tt.__agView = null;
            tt.innerHTML = '';
          }
        }
        const pill = document.getElementById(pane.pillId);
        if (pill) paintPill(pill, pane.cid ? metricsByCid[pane.cid] : null, '');
      }
      if (pane.cid && payloadView(metricsByCid[pane.cid])) {
        const curPill = ps.pillEl && ps.pillEl.isConnected ? ps.pillEl : document.getElementById(pane.pillId);
        if (!curPill || !curPill.isConnected || !pane.inputBox.contains(curPill) || !ps.layoutSig || ps.toolbarDirty) {
          ensureMetricsPillForPane(pane, false, false);
        }
      }
    }

    ensurePaneRouteObserver();
    applyPendingWaitVisuals(panes, mainCid);
  };

  window.__ag_on_route_change = checkRouteAndMountMetrics;

  function scheduleRouteMetricsCheck() {
    if (window.__ag_route_check_timer) clearTimeout(window.__ag_route_check_timer);
    window.__ag_route_check_timer = setTimeout(() => {
      window.__ag_route_check_timer = null;
      if (typeof window.__ag_on_route_change === 'function') window.__ag_on_route_change();
    }, 40);
  }
  window.__ag_schedule_route_check = scheduleRouteMetricsCheck;

  let origHistoryPush = null;
  let origHistoryReplace = null;
  let wrappedHistoryPush = null;
  let wrappedHistoryReplace = null;
  if (!window.__ag_history_hooked && typeof history === 'object' && history) {
    window.__ag_history_hooked = true;
    origHistoryPush = history.pushState;
    origHistoryReplace = history.replaceState;
    const _origPush = origHistoryPush;
    const _origReplace = origHistoryReplace;
    wrappedHistoryPush = function () {
      const res = _origPush.apply(this, arguments);
      if (typeof window.__ag_emit_route_change === 'function') window.__ag_emit_route_change();
      if (typeof window.__ag_schedule_route_check === 'function') window.__ag_schedule_route_check();
      return res;
    };
    wrappedHistoryReplace = function () {
      const res = _origReplace.apply(this, arguments);
      if (typeof window.__ag_emit_route_change === 'function') window.__ag_emit_route_change();
      if (typeof window.__ag_schedule_route_check === 'function') window.__ag_schedule_route_check();
      return res;
    };
    history.pushState = wrappedHistoryPush;
    history.replaceState = wrappedHistoryReplace;
  }

  const _onPopState = () => {
    emitRouteChangeIfNeeded();
    scheduleRouteMetricsCheck();
  };
  const _onVisibility = () => {
    if (!document.hidden) {
      window.__ag_visible_since = Date.now();
      applyPendingWaitVisuals();
    } else {
      syncLiveProbeTimer();
    }
  };
  const _onNetworkChange = () => applyPendingWaitVisuals();
  const _closeMetricsTooltip = () => {
    hideMetricsTooltip();
  };
  const _onEscapeKey = (e) => {
    if (!e || e.key !== 'Escape') return;
    if (
      !window.__ag_tt_pinned &&
      !window.__ag_tt_show_timer &&
      !window.__ag_tt_hide_timer &&
      !isMetricsTooltipOpen(metricsTooltipEl())
    ) {
      return;
    }
    _closeMetricsTooltip();
  };
  const _onDocClick = (e) => {
    const t = e && e.target;
    if (
      MODULES.metrics &&
      t &&
      t.closest &&
      t.closest(
        '[data-testid="toggle-aux-sidebar"], .agy-aux-tab, [data-testid="plugins-submenu-item"], [data-testid="side-panel-new-tab-button"]'
      )
    ) {
      scheduleHeaderTelemetrySync(160);
    }
    if (!window.__ag_tt_pinned && !window.__ag_tt_show_timer && !isMetricsTooltipOpen(metricsTooltipEl())) {
      return;
    }
    if (!t || !t.closest) return;
    if (
      t.closest('.ag-live-metrics-pill') ||
      t.closest('#ag-live-metrics-pill') ||
      t.closest('#ag-live-metrics-tooltip')
    ) {
      return;
    }
    _closeMetricsTooltip();
  };

  window.__ag_tt_pinned = false;
  window.__ag_tt_owner_pane = 'main';
  window.__ag_last_watched_sig = '';

  window.addEventListener('popstate', _onPopState);
  document.addEventListener('visibilitychange', _onVisibility);
  window.addEventListener('online', _onNetworkChange);
  window.addEventListener('offline', _onNetworkChange);
  window.addEventListener('keydown', _onEscapeKey, true);
  window.addEventListener('message', _onPaneMessage);
  document.addEventListener('click', _onDocClick, true);

  if (MODULES.metrics) {
    if (!window.__ag_visible_since) window.__ag_visible_since = Date.now();
    window.__ag_metrics_route_watcher = setInterval(() => {
      if (!document.hidden) checkRouteAndMountMetrics();
    }, 5000);
    syncLiveProbeTimer();
  } else {
    try {
      const tt = metricsTooltipEl();
      if (tt) tt.remove();
      const hdrBtn = document.getElementById(HEADER_TELEMETRY_BTN_ID);
      if (hdrBtn) hdrBtn.remove();
      document.querySelectorAll('.ag-live-metrics-pill').forEach((el) => el.remove());
      document.querySelectorAll('[data-ag-row-mode]').forEach((el) => el.removeAttribute('data-ag-row-mode'));
    } catch (e) {}
  }

  let _taskAlertTimer = 0;
  function clearTaskAlertToast() {
    if (_taskAlertTimer) {
      clearTimeout(_taskAlertTimer);
      _taskAlertTimer = 0;
    }
    const el = document.getElementById('ag-task-alert-toast');
    if (el) el.remove();
  }

  // 极轻量 WebAudio 主题联动微音效：零静态音频资源，播放结束后自动关闭 AudioContext
  function playThemeAlertChime(kind) {
    if (window.__ag_task_notify_sound === false) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (typeof AudioCtx !== 'function') return;
    try {
      const ctx = new AudioCtx();
      const mode = (document.documentElement.getAttribute('data-ag-theme-mode') || 'light').toLowerCase();
      const wave = mode === 'dark' ? 'triangle' : 'sine';
      const now = ctx.currentTime;
      const notes =
        kind === 'approval'
          ? (mode === 'dark' ? [784, 1046.5] : [587.3, 880])
          : kind === 'error'
          ? [330, 261.6]
          : (mode === 'dark' ? [659.25, 783.99] : [523.25, 659.25]);
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, now + idx * 0.13);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.13);
        gain.gain.exponentialRampToValueAtTime(0.045, now + idx * 0.13 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.13 + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.13);
        osc.stop(now + idx * 0.13 + 0.24);
      });
      setTimeout(() => {
        try { ctx.close(); } catch (e) {}
      }, 650);
    } catch (e) {}
  }

  function dispatchTaskAlert(ev) {
    if (!ev || !ev.title) return;
    playThemeAlertChime(ev.kind || 'done');
    let sentNative = false;
    // 优先经由 Go 侧车发送跨桌面原生 OS 通知（绕过浏览器权限限制，窗口最小化/切屏也可触达）
    if (window.__ag_task_notify_desktop !== false && typeof window.__agNotifyDesktop === 'function') {
      try {
        window.__agNotifyDesktop(
          JSON.stringify({
            kind: ev.kind || 'done',
            title: String(ev.title || ''),
            body: String(ev.body || '')
          })
        );
        sentNative = true;
      } catch (e) {}
    }
    if (!sentNative) {
      try {
        if (typeof Notification === 'function' && Notification.permission === 'granted') {
          const n = new Notification(ev.title, { body: ev.body || '', silent: false });
          n.onclick = () => {
            try {
              window.focus();
              n.close();
            } catch (e) {}
          };
          sentNative = true;
        }
      } catch (e) {}
    }
    if (!sentNative && document.body) {
      clearTaskAlertToast();
      const toast = document.createElement('div');
      toast.id = 'ag-task-alert-toast';
      toast.className = 'ag-mq-toast';
      toast.setAttribute('data-ag-no-i18n', '1');
      toast.textContent = ev.title + (ev.body ? ' · ' + ev.body : '');
      document.body.appendChild(toast);
      _taskAlertTimer = setTimeout(clearTaskAlertToast, 6000);
    }
  }

  window.__ag_cleanup_fns.push(() => {
    clearTaskAlertToast();
    window.removeEventListener('popstate', _onPopState);
    document.removeEventListener('visibilitychange', _onVisibility);
    window.removeEventListener('online', _onNetworkChange);
    window.removeEventListener('offline', _onNetworkChange);
    window.removeEventListener('keydown', _onEscapeKey, true);
    window.removeEventListener('message', _onPaneMessage);
    document.removeEventListener('click', _onDocClick, true);
    unbindTooltipRepositionListeners();
    window.__ag_schedule_route_check = null;
    if (wrappedHistoryPush && typeof history === 'object' && history) {
      try {
        if (history.pushState === wrappedHistoryPush) history.pushState = origHistoryPush;
        if (history.replaceState === wrappedHistoryReplace) history.replaceState = origHistoryReplace;
      } catch (e) {}
      if (history.pushState !== wrappedHistoryPush && history.replaceState !== wrappedHistoryReplace) {
        window.__ag_history_hooked = false;
      }
      origHistoryPush = null;
      origHistoryReplace = null;
      wrappedHistoryPush = null;
      wrappedHistoryReplace = null;
    }
    if (_headerSyncTimer) {
      clearTimeout(_headerSyncTimer);
      _headerSyncTimer = 0;
    }
    _headerToggleBusy = false;
    for (const staleId of [
      'ag-live-metrics-pill',
      'ag-side-metrics-pill',
      'ag-live-metrics-tooltip',
      HEADER_TELEMETRY_BTN_ID
    ]) {
      const staleEl = document.getElementById(staleId);
      if (staleEl) {
        try { staleEl.remove(); } catch (e) {}
      }
    }
    try {
      document.querySelectorAll('.ag-live-metrics-pill').forEach((el) => el.remove());
      document.querySelectorAll('[data-ag-row-mode]').forEach((el) => el.removeAttribute('data-ag-row-mode'));
    } catch (e) {}
    window.__ag_tt_pinned = false;
    for (const k of Object.keys(paneStates)) {
      const ps = paneStates[k];
      if (!ps) continue;
      if (ps.ro) {
        try { ps.ro.disconnect(); } catch (e) {}
        ps.ro = null;
      }
      ps.roObserved = null;
      ps.roObservedLeft = null;
      ps.roObservedRight = null;
      ps.pillEl = null;
      ps.lastSnap = null;
      ps.waitTracker = null;
      if (ps.roRaf && typeof cancelAnimationFrame === 'function') {
        try { cancelAnimationFrame(ps.roRaf); } catch (e) {}
        ps.roRaf = 0;
      }
      delete paneStates[k];
    }
    if (window.__ag_pane_states === paneStates) {
      window.__ag_pane_states = null;
    }
    if (window.__ag_route_check_timer) {
      clearTimeout(window.__ag_route_check_timer);
      window.__ag_route_check_timer = null;
    }
    if (window.__ag_pane_route_observer) {
      try { window.__ag_pane_route_observer.disconnect(); } catch (e) {}
      window.__ag_pane_route_observer = null;
    }
    if (window.__ag_pane_route_raf && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(window.__ag_pane_route_raf); } catch (e) {}
      window.__ag_pane_route_raf = null;
    }
    if (window.__ag_metrics_route_watcher) {
      clearInterval(window.__ag_metrics_route_watcher);
      window.__ag_metrics_route_watcher = null;
    }
    if (window.__ag_live_probe_timer) {
      clearInterval(window.__ag_live_probe_timer);
      window.__ag_live_probe_timer = null;
    }
    if (window.__ag_tt_show_timer) {
      clearTimeout(window.__ag_tt_show_timer);
      window.__ag_tt_show_timer = null;
    }
    if (window.__ag_tt_hide_timer) {
      clearTimeout(window.__ag_tt_hide_timer);
      window.__ag_tt_hide_timer = null;
    }
    const measureHost = document.getElementById(PILL_MEASURE_HOST_ID);
    if (measureHost) {
      try { measureHost.remove(); } catch (e) {}
    }
    window.__ag_render_metrics = null;
    window.__ag_on_route_change = null;
    window.__ag_refresh_wait_ui = null;
    window.__ag_apply_prefs = null;
    window.__ag_get_watched_cascade_ids = null;
    window.__ag_emit_route_change = null;
  });
  }
