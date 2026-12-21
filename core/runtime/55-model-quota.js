  // 模型选择菜单：胶囊滑轨「推理等级」+ 状态栏 5h/周额度 + 悬停配额详情卡（全主题变量适配）
  (function initModelQuickControls() {
    if (IS_SWARM_PLUGIN_FRAME) return;

    const EFFORT_BAR_CLASS = 'ag-model-effort-bar';
    const MP_HIDDEN_ATTR = 'data-ag-mp-hidden';
    const RE_USAGE_MENU_TEXT = /^(查看用量|view\s+usage)$/i;
    const RE_UPGRADE_CARD_TEXT = /(google\s+ai\s+(pro|ultra)|higher\s+limits\s+on\s+ai|upgrade\s+to\s+ai|upgrade\s+for\s+highest|start\s+paid\s+pro|starter\s+quota|升级至\s*ai|升级\s*ai\s*(pro|ultra)|升级付费\s*pro|升级方案以享|入门配额)/i;
    const PILL_CTX_CLASS = 'ag-lm-ctx';
    const TOOLTIP_QUOTA_CLASS = 'ag-mp-quota-box';
    const TOOLTIP_VIAL_CLASS = 'ag-vial-col';
    const CONV_AURA_ORB_CLASS = 'ag-conv-aura-orb';
    const COMPACT_TOAST_ID = 'ag-compact-toast';
    const COMPACT_THRESHOLD_PCT = 90;
    const POPUP_SELECTOR = [
      '[data-testid="model-selector-panel"]',
      '[data-base-ui-portal] [role="menu"]',
      '[data-radix-popper-content-wrapper] [role="menu"]',
      '[role="listbox"]'
    ].join(', ');
    const ROW_ITEM_SELECTOR = '[role="menuitem"], [role="option"]';
    const ITEM_SELECTOR = '[role="menuitem"], [role="option"], [data-testid*="model"], button';
    const SUBMENU_ITEM_SELECTOR = '[role="menuitemradio"], [role="menuitem"], [role="option"], button';
    const RE_MODEL_NAME_TOKEN = /(gemini|claude|gpt|o1|o3|o4|sonnet|opus|haiku|orchestrator|deepseek|qwen|neon|carbon|hydrogen)/i;

    const EFFORT_LEVELS = [
      { id: 'low', label: 'Low', zh: '低' },
      { id: 'medium', label: 'Medium', zh: '中' },
      { id: 'high', label: 'High', zh: '高' },
      { id: 'xhigh', label: 'Extra High', zh: '极高' }
    ];

    let quotaList = [];
    let quotaIndex = [];
    let summaryGroups = []; // 官方同源 groups: [{ id, name, family, win5h: { pct, resetMs }, winWeekly: { pct, resetMs } }]
    let summaryFetchedAt = 0;
    let lastTriggerSig = '';
    let selectedFamily = '';
    let dismissedCompactByCid = {};
    let scanRaf = 0;
    let observer = null;
    let switching = false;

    function isVisibleEl(el) {
      if (!el || !el.isConnected) return false;
      if (el.hidden || el.hasAttribute('hidden') || el.hasAttribute('inert')) return false;
      if (el.getAttribute('aria-hidden') === 'true' || el.getAttribute('data-state') === 'closed') return false;
      return true;
    }

    function readRawText(el) {
      if (!el) return '';
      return String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    }

    function parseEffortFromText(text) {
      if (!text) return '';
      const s = String(text).trim();
      if (/\bextra\s+high\b/i.test(s) || /(?:^|[\s(·])极高(?:$|[\s)新])/.test(s)) return 'xhigh';
      if (/\bhigh\b/i.test(s) || /(?:^|[\s(·])高(?:$|[\s)新])/.test(s)) return 'high';
      if (/\bmedium\b/i.test(s) || /(?:^|[\s(·])中(?:$|[\s)新])/.test(s)) return 'medium';
      if (/\blow\b/i.test(s) || /(?:^|[\s(·])低(?:$|[\s)新])/.test(s)) return 'low';
      return '';
    }

    function normalizeModelKey(raw) {
      if (!raw) return '';
      return String(raw)
        .toLowerCase()
        .replace(/\(.*?\)/g, ' ')
        .replace(/\b(extra\s+high|medium|high|low|fast|thinking|preview|new)\b/g, ' ')
        .replace(/[\u65b0]/g, ' ')
        .replace(/[^a-z0-9.]+/g, ' ')
        .trim();
    }

    function familyOfLabel(raw) {
      const s = String(raw || '').toLowerCase();
      if (/(claude|anthropic|opus|sonnet|haiku|gpt|openai)/.test(s)) return 'Claude';
      if (/(gemini|google|neon|carbon|hydrogen|argon|orchestrator)/.test(s)) return 'Gemini';
      return 'Other';
    }

    function rebuildQuotaIndex(models) {
      quotaList = Array.isArray(models) ? models : [];
      quotaIndex = [];
      for (let i = 0; i < quotaList.length; i++) {
        const m = quotaList[i];
        if (!m || typeof m.remainingFraction !== 'number') continue;
        const keys = new Set();
        const kLabel = normalizeModelKey(m.label);
        const kModel = normalizeModelKey(m.model);
        if (kLabel) keys.add(kLabel);
        if (kModel) keys.add(kModel);
        keys.forEach((key) => quotaIndex.push({ key, item: m }));
      }
      quotaIndex.sort((a, b) => b.key.length - a.key.length);
    }

    function matchQuota(text) {
      if (!quotaIndex.length) return null;
      const norm = normalizeModelKey(text);
      if (!norm) return null;
      for (let i = 0; i < quotaIndex.length; i++) {
        if (quotaIndex[i].key === norm) return quotaIndex[i].item;
      }
      for (let i = 0; i < quotaIndex.length; i++) {
        const k = quotaIndex[i].key;
        if (k.length >= 4 && norm.includes(k)) return quotaIndex[i].item;
      }
      return null;
    }

    function parseTimeMs(v) {
      if (!v) return 0;
      if (typeof v === 'number' || typeof v === 'bigint') {
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0) return 0;
        return n > 1e11 ? n : n * 1000;
      }
      if (typeof v === 'string') {
        const ms = Date.parse(v);
        return Number.isFinite(ms) ? ms : 0;
      }
      if (typeof v === 'object' && v.seconds !== undefined) {
        const s = Number(v.seconds);
        const ns = Number(v.nanos || 0);
        if (!Number.isFinite(s) || s <= 0) return 0;
        return Math.round(s * 1000 + (Number.isFinite(ns) && ns > 0 ? ns / 1e6 : 0));
      }
      return 0;
    }

    function formatShortRemain(resetVal) {
      const targetMs = parseTimeMs(resetVal);
      if (!targetMs) return '';
      const diffMs = targetMs - Date.now();
      if (diffMs <= 0) return '';
      const totalMin = Math.ceil(diffMs / 60000);
      if (totalMin < 60) return `${totalMin}m`;
      const h = Math.floor(totalMin / 60);
      const m = totalMin % 60;
      if (h < 24) return m > 0 ? `${h}h${m}m` : `${h}h`;
      const d = Math.floor(h / 24);
      const rh = h % 24;
      return rh > 0 ? `${d}d${rh}h` : `${d}d`;
    }

    function parseBucketFraction(b) {
      if (!b || typeof b !== 'object' || b.disabled === true) return null;
      const resetMs = parseTimeMs(b.resetTime ?? b.resetAt);
      if (resetMs > 0 && resetMs <= Date.now()) {
        return { pct: 100, resetMs: 0 };
      }
      if (b.exhausted === true) {
        return { pct: 0, resetMs };
      }
      const raw =
        b.remainingFraction !== undefined
          ? b.remainingFraction
          : b.remaining && typeof b.remaining === 'object'
            ? (b.remaining.remainingFraction !== undefined ? b.remaining.remainingFraction : b.remaining.case === 'remainingFraction' ? b.remaining.value : b.remaining.value)
            : b.remaining;
      if (raw === undefined || raw === null || raw === '') {
        // Proto3 会省略值为 0 的 float 字段；存在未来 resetTime 但缺失 remainingFraction 时视为已耗尽（0%）
        return resetMs > Date.now() ? { pct: 0, resetMs } : null;
      }
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 0 || num > 1) return null;
      return { pct: Math.max(0, Math.min(100, Math.round(num * 100))), resetMs };
    }

    function bucketCadence(b) {
      const winRaw = String((b && b.window) || '').trim().toLowerCase().replace(/^quota[_-]?window[_-]?/, '');
      if (/^(?:5h|5hr|5[_-]?hours?|five[_-]?hours?)$/.test(winRaw)) return '5h';
      if (/^(?:weekly|week|1w|7d|7[_-]?days?)$/.test(winRaw)) return 'weekly';
      const idRaw = String((b && b.bucketId) || '').toLowerCase();
      if (/(?:^|[-_])(?:5h|5hr|5[_-]?hours?|five[_-]?hours?)(?:$|[-_])/.test(idRaw)) return '5h';
      if (/(?:^|[-_])(?:weekly|week|1w|7d|7[_-]?days?)(?:$|[-_])/.test(idRaw)) return 'weekly';
      return '';
    }

    function normalizeSummaryGroups(rawResp) {
      const root = rawResp && typeof rawResp === 'object' ? (rawResp.response && typeof rawResp.response === 'object' ? rawResp.response : rawResp) : null;
      if (!root) return [];
      const rawGroups = Array.isArray(root.groups) ? root.groups : [];
      const parsed = [];
      for (let i = 0; i < rawGroups.length; i++) {
        const g = rawGroups[i];
        if (!g || typeof g !== 'object') continue;
        const buckets = Array.isArray(g.buckets) ? g.buckets : [];
        let win5h = null;
        let winWeekly = null;
        const idTokens = [g.displayName, g.name, g.description];
        for (let j = 0; j < buckets.length; j++) {
          const b = buckets[j];
          if (!b || typeof b !== 'object') continue;
          if (b.bucketId) idTokens.push(b.bucketId);
          if (b.displayName) idTokens.push(b.displayName);
          const cad = bucketCadence(b);
          const info = parseBucketFraction(b);
          if (!info) continue;
          if (cad === '5h' && !win5h) win5h = info;
          else if (cad === 'weekly' && !winWeekly) winWeekly = info;
        }
        if (!win5h && !winWeekly) continue;
        const fam = familyOfLabel(idTokens.join(' '));
        const displayName = String(g.displayName || g.name || fam).trim();
        parsed.push({
          id: `${fam}-${i}`,
          name: displayName || fam,
          shortName: fam !== 'Other' ? fam : displayName,
          family: fam,
          win5h,
          winWeekly
        });
      }
      return parsed;
    }

    function findFiberAnchorTargets() {
      return document.querySelectorAll(
        '[data-testid="new-conversation-button"], [data-testid="home-greeting"], [data-testid="agent-input-box"], [data-testid="conversation-view"], [data-testid="conversation-row-sidebar"]'
      );
    }

    function findReduxStore() {
      const isStore = (st) => {
        if (!st || typeof st.getState !== 'function') return false;
        try {
          const s = st.getState();
          return Boolean(s && typeof s === 'object' && ((s.modelQuotaApi && s.modelQuotaApi.queries) || (s.trajectorySummaries && s.trajectorySummaries.summaries)));
        } catch (e) {
          return false;
        }
      };
      const pick = (obj) => {
        if (!obj || typeof obj !== 'object') return null;
        const st = obj.store || (obj.value && obj.value.store);
        return isStore(st) ? st : null;
      };
      try {
        const anchors = findFiberAnchorTargets();
        for (let i = 0; i < anchors.length; i++) {
          const el = anchors[i];
          const fk = el && Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
          for (let f = fk && el[fk], depth = 0; f && depth < 60; f = f.return, depth++) {
            const hit = pick(f.memoizedProps);
            if (hit) return hit;
            for (let d = f.dependencies && f.dependencies.firstContext; d; d = d.next) {
              const cHit = pick(d.memoizedValue);
              if (cHit) return cHit;
            }
          }
        }
      } catch (e) {}
      return null;
    }

    function findCloudCodeService() {
      const isCloud = (v) => Boolean(v && typeof v === 'object' && typeof v.retrieveUserQuotaSummary === 'function');
      const pick = (obj) => {
        if (!obj || typeof obj !== 'object') return null;
        const cand =
          (obj.core && obj.core.cloudCodeService) ||
          obj.cloudCodeService ||
          (obj.value && obj.value.core && obj.value.core.cloudCodeService) ||
          (obj.value && obj.value.cloudCodeService);
        return isCloud(cand) ? cand : null;
      };
      try {
        const anchors = findFiberAnchorTargets();
        for (let i = 0; i < anchors.length; i++) {
          const el = anchors[i];
          const fk = el && Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
          for (let f = fk && el[fk], depth = 0; f && depth < 60; f = f.return, depth++) {
            const hit = pick(f.memoizedProps);
            if (hit) return hit;
            for (let d = f.dependencies && f.dependencies.firstContext; d; d = d.next) {
              const cHit = pick(d.memoizedValue);
              if (cHit) return cHit;
            }
          }
        }
      } catch (e) {}
      return null;
    }

    function inspectReduxQuotaGroups() {
      try {
        const st = findReduxStore();
        const s = st && st.getState ? st.getState() : null;
        const queries = s && s.modelQuotaApi && s.modelQuotaApi.queries;
        if (!queries || typeof queries !== 'object') return [];
        let best = null;
        let bestScore = -1;
        const keys = Object.keys(queries);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          const q = queries[k];
          if (!q || q.status !== 'fulfilled' || !q.data || !Array.isArray(q.data.groups) || !q.data.groups.length) continue;
          const isExact = q.endpointName === 'getModelQuota' || /getModelQuota/i.test(k);
          const ft = Number(q.fulfilledTimeStamp || 0);
          const score = (isExact ? 1e15 : 0) + (Number.isFinite(ft) ? ft : 0);
          if (score > bestScore) {
            bestScore = score;
            best = q.data;
          }
        }
        return best ? normalizeSummaryGroups(best) : [];
      } catch (e) {
        return [];
      }
    }

    function tryHydrateSummaryQuota(allowCloudCall) {
      const fromRedux = inspectReduxQuotaGroups();
      if (fromRedux.length) {
        summaryGroups = fromRedux;
        renderPillQuota();
        return;
      }
      if (!allowCloudCall) return;
      const now = Date.now();
      if (summaryGroups.length && now - summaryFetchedAt < 300000) return;
      if (now - summaryFetchedAt < 180000) return;
      const svc = findCloudCodeService();
      if (!svc) return;
      summaryFetchedAt = now;
      Promise.resolve(svc.retrieveUserQuotaSummary(false))
        .then((res) => {
          const parsed = normalizeSummaryGroups(res);
          if (parsed.length) {
            summaryGroups = parsed;
            renderPillQuota();
          }
        })
        .catch(() => {});
    }

    const FIVE_HOUR_WINDOW_MAX_MS = 6 * 3600 * 1000;
    const RESET_MATCH_TOLERANCE_MS = 10 * 60 * 1000;

    // 区分 GetUserStatus 返回的有效配额窗口属于 5h 还是周额度：
    // 当周额度比 5h 更紧张时，GetUserStatus 会返回周额度的剩余比例与 resetTime（如 4d15h），不可误写入 5h 窗口
    function classifyLiveCadence(resetMs, ref5hMs, refWeeklyMs, now) {
      if (!resetMs || resetMs <= now) return '5h';
      if (resetMs - now > FIVE_HOUR_WINDOW_MAX_MS) return 'weekly';
      if (refWeeklyMs > 0) {
        const dW = Math.abs(resetMs - refWeeklyMs);
        const d5 = ref5hMs > 0 ? Math.abs(resetMs - ref5hMs) : Infinity;
        if (dW <= RESET_MATCH_TOLERANCE_MS && dW < d5) return 'weekly';
      }
      return '5h';
    }

    function getLiveByFamily(now) {
      const map = {};
      for (let i = 0; i < quotaList.length; i++) {
        const m = quotaList[i];
        if (!m || typeof m.remainingFraction !== 'number') continue;
        const fam = familyOfLabel(m.label || m.model);
        const resetMs = parseTimeMs(m.resetTime);
        const pct = resetMs > 0 && resetMs <= now ? 100 : Math.max(0, Math.min(100, Math.round(m.remainingFraction * 100)));
        const slot = resetMs > now + FIVE_HOUR_WINDOW_MAX_MS ? 'weekly' : 'w5';
        if (!map[fam]) map[fam] = { w5: null, weekly: null };
        const cur = map[fam][slot];
        if (!cur || pct < cur.pct) {
          map[fam][slot] = { pct, resetMs, label: m.label || m.model || fam };
        }
      }
      return map;
    }

    // 从当前会话的 RESOURCE_EXHAUSTED 报错中提取实时耗尽窗口与重置时间，避免官方配额缓存延迟造成误报「100% 充裕」
    function readExhaustedOverride() {
      const m = window.__ag_last_metrics;
      if (!m || typeof m !== 'object') return null;
      const st = m.status && typeof m.status === 'object' ? m.status : null;
      const stats = m.stats && typeof m.stats === 'object' ? m.stats : null;
      if (st && st.state && st.state !== 'error') return null;
      const msg = String((st && st.lastErrorMsg) || (stats && stats.lastErrorMsg) || '').trim();
      if (!msg || !/RESOURCE_EXHAUSTED|usage limit reached|quota.*exhausted/i.test(msg)) return null;
      // 剔除「Switch to ... models」引导切换建议，避免将当前受限家族误判为推荐切换的目标家族
      const primaryMsg = msg.replace(/switch\s+to\b[^.;\n]*/gi, '');
      let family = '';
      if (/third[- ]?party|claude|anthropic|gpt|openai/i.test(primaryMsg)) family = 'Claude';
      else if (/gemini/i.test(primaryMsg)) family = 'Gemini';
      else {
        const trigger = document.querySelector('[data-testid="model-selector-trigger"]');
        const triggerText = readRawText(trigger);
        family = triggerText ? familyOfLabel(triggerText) : '';
      }
      if (!family) return null;
      const cadence = /weekly|7[- ]?day|week/i.test(msg) ? 'weekly' : '5h';
      let resetMs = 0;
      const rm = msg.match(/resets?\s+in\s+(?:(\d+)\s*d)?\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?/i);
      if (rm && (rm[1] || rm[2] || rm[3] || rm[4])) {
        const sec =
          (Number(rm[1] || 0) * 86400) +
          (Number(rm[2] || 0) * 3600) +
          (Number(rm[3] || 0) * 60) +
          Number(rm[4] || 0);
        if (sec > 0) {
          const baseMs = Number(m.updatedAtMs || (stats && stats.updatedAtMs) || 0) || Date.now();
          resetMs = baseMs + sec * 1000;
          if (resetMs <= Date.now()) return null;
        }
      }
      return { family, cadence, resetMs };
    }

    function getQuotaFamilies() {
      const now = Date.now();
      const liveByFam = getLiveByFamily(now);
      const exhausted = readExhaustedOverride();
      let list;
      // 优先使用官方同源 summaryGroups（与「查看用量」100% 对齐）；
      // GetUserStatus 返回的是当前有效瓶颈窗口（可能是 5h 也可能是周额度），且对第三方模型常返回占位 100%，
      // 因此必须按 resetTime 识别窗口归属后再分别向更低值保鲜，防止周额度覆盖 5h 窗口或占位 100% 覆盖真实低额度
      if (summaryGroups.length) {
        list = summaryGroups.map((g) => {
          const live = liveByFam[g.family];
          let w5 = g.win5h ? (g.win5h.resetMs > 0 && g.win5h.resetMs <= now ? { pct: 100, resetMs: 0 } : { pct: g.win5h.pct, resetMs: g.win5h.resetMs }) : null;
          let ww = g.winWeekly ? (g.winWeekly.resetMs > 0 && g.winWeekly.resetMs <= now ? { pct: 100, resetMs: 0 } : { pct: g.winWeekly.pct, resetMs: g.winWeekly.resetMs }) : null;
          const ref5hMs = w5 ? w5.resetMs : 0;
          const refWeeklyMs = ww ? ww.resetMs : 0;
          if (live) {
            const candidates = [live.w5, live.weekly];
            for (let ci = 0; ci < candidates.length; ci++) {
              const cand = candidates[ci];
              if (!cand) continue;
              const cadence = classifyLiveCadence(cand.resetMs, ref5hMs, refWeeklyMs, now);
              if (cadence === 'weekly') {
                if (!ww || cand.pct < ww.pct) {
                  ww = { pct: cand.pct, resetMs: cand.resetMs || (ww ? ww.resetMs : 0) };
                }
              } else {
                if (!w5 || cand.pct < w5.pct) {
                  w5 = { pct: cand.pct, resetMs: cand.resetMs || (w5 ? w5.resetMs : 0) };
                }
              }
            }
          }
          return {
            id: g.id,
            name: g.shortName || g.name,
            family: g.family,
            pct5h: w5 ? w5.pct : null,
            reset5h: w5 ? w5.resetMs : 0,
            pctWeekly: ww ? ww.pct : null,
            resetWeekly: ww ? ww.resetMs : 0
          };
        });
      } else {
        // 兜底：若尚无 summaryGroups，按 resetTime 区分 5h 与周额度分组
        const order = ['Gemini', 'Claude', 'Other'];
        list = order
          .filter((k) => liveByFam[k] && (liveByFam[k].w5 || liveByFam[k].weekly))
          .map((k) => {
            const item = liveByFam[k];
            return {
              id: k,
              name: k,
              family: k,
              pct5h: item.w5 ? item.w5.pct : null,
              reset5h: item.w5 ? item.w5.resetMs : 0,
              pctWeekly: item.weekly ? item.weekly.pct : null,
              resetWeekly: item.weekly ? item.weekly.resetMs : 0
            };
          });
      }
      if (exhausted) {
        for (let i = 0; i < list.length; i++) {
          if (list[i].family !== exhausted.family) continue;
          if (exhausted.cadence === 'weekly') {
            list[i].pctWeekly = 0;
            if (exhausted.resetMs) list[i].resetWeekly = exhausted.resetMs;
          } else {
            list[i].pct5h = 0;
            if (exhausted.resetMs) list[i].reset5h = exhausted.resetMs;
          }
        }
      }
      return list;
    }

    function getActiveFamilyQuota() {
      const trigger = document.querySelector('[data-testid="model-selector-trigger"]');
      const triggerText = readRawText(trigger);
      const triggerFam = triggerText ? familyOfLabel(triggerText) : 'Gemini';

      // 先看官方同源 summaryGroups 里匹配的家族
      const families = getQuotaFamilies();
      const matchedFam = families.find((f) => f.family === triggerFam) || families[0] || null;

      // 同时检查 GetUserStatus 里对当前精确模型的实时分数（按窗口归属分别向更低值保鲜，防止周额度覆盖 5h 窗口或占位 100% 覆盖低额度）
      const exactLive = triggerText ? matchQuota(triggerText) : null;
      let pct5h = matchedFam ? matchedFam.pct5h : null;
      let reset5h = matchedFam ? matchedFam.reset5h : 0;
      let pctWeekly = matchedFam ? matchedFam.pctWeekly : null;
      let resetWeekly = matchedFam ? matchedFam.resetWeekly : 0;
      let label = matchedFam ? matchedFam.name : triggerFam;
      if (exactLive && typeof exactLive.remainingFraction === 'number') {
        const now = Date.now();
        const rms = parseTimeMs(exactLive.resetTime);
        const exactPct = rms > 0 && rms <= now ? 100 : Math.max(0, Math.min(100, Math.round(exactLive.remainingFraction * 100)));
        const cadence = classifyLiveCadence(rms, reset5h, resetWeekly, now);
        if (cadence === 'weekly') {
          if (pctWeekly === null || exactPct < pctWeekly) {
            pctWeekly = exactPct;
            resetWeekly = rms || resetWeekly;
          }
        } else {
          if (pct5h === null || exactPct < pct5h) {
            pct5h = exactPct;
            reset5h = rms || reset5h;
          }
        }
        label = exactLive.label || label;
      }
      if (pct5h === null && pctWeekly === null) return null;
      return {
        family: matchedFam ? matchedFam.family : triggerFam,
        label,
        pct5h,
        reset5h,
        pctWeekly,
        resetWeekly
      };
    }

    function fmtCompactTok(n) {
      const v = Number(n);
      if (!Number.isFinite(v) || v <= 0) return '0';
      if (v >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
      if (v >= 1e3) return (v / 1e3).toFixed(v >= 100e3 ? 0 : 1).replace(/\.0$/, '') + 'k';
      return String(Math.round(v));
    }

    function readContextInfo() {
      const m = window.__ag_last_metrics;
      if (!m || typeof m !== 'object') return null;
      const stats = m.stats || {};
      const vCtx = m.view && m.view.ctx ? m.view.ctx : {};
      const status = m.status || {};
      const used = Number(vCtx.used ?? stats.ctx ?? 0);
      const limit = Number(vCtx.limit ?? stats.contextLimit ?? 0);
      let pct = Number(vCtx.pct ?? stats.ctxPct);
      if (!Number.isFinite(pct) && limit > 0) pct = (used / limit) * 100;
      if (!Number.isFinite(pct)) return null;
      pct = Math.max(0, Math.min(100, Math.round(pct)));
      // 识别正在压缩或已完成压缩待首轮校准状态，实时切换为压缩态并刷新预估占比
      const compactingNow = Boolean(vCtx.compacting || stats.compactingNow || status.pendingKind === 'compact');
      const compacted = !compactingNow && Boolean(vCtx.compacted || vCtx.level === 'compacted' || stats.compactedPending);
      const level = compactingNow || compacted ? 'compacted' : pct >= 90 ? 'low' : pct >= 75 ? 'mid' : 'high';
      const cid = String(m.cid || m.cascadeId || 'default');
      return { used, limit: limit > 0 ? limit : 256000, pct, level, cid, compactingNow, compacted };
    }

    function triggerCompactCommand() {
      const box =
        document.querySelector('[data-testid="agent-input-box"]') ||
        document.getElementById('antigravity.agentSidePanelInputBox') ||
        document.body;
      const editor =
        box.querySelector('[contenteditable="true"][role="textbox"]') ||
        box.querySelector('[contenteditable="true"]') ||
        box.querySelector('textarea');
      if (!editor) return false;

      try {
        editor.focus();
        if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
          const proto = Object.getPrototypeOf(editor);
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(editor, '/compact');
          else editor.value = '/compact';
          editor.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          const sel = window.getSelection && window.getSelection();
          if (sel) {
            const range = document.createRange();
            range.selectNodeContents(editor);
            sel.removeAllRanges();
            sel.addRange(range);
          }
          const ok = typeof document.execCommand === 'function' && document.execCommand('insertText', false, '/compact');
          if (!ok) {
            editor.textContent = '/compact';
            editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '/compact' }));
          }
        }
      } catch (e) {
        return false;
      }

      setTimeout(() => {
        const sendBtn =
          box.querySelector('[data-testid="send-button"], [data-testid="input-send-button"], button[type="submit"], button[aria-label*="Send" i], button[aria-label*="发送"]') ||
          document.querySelector('[data-testid="send-button"], [data-testid="input-send-button"]');
        if (sendBtn && !sendBtn.disabled) {
          dispatchSelectClick(sendBtn);
        } else {
          try {
            editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
          } catch (e) {}
        }
      }, 100);
      return true;
    }

    function removeCompactToast() {
      const el = document.getElementById(COMPACT_TOAST_ID);
      if (el) el.remove();
    }

    function syncCompactToast(ctx) {
      if (!MODULES.metrics || !ctx) {
        removeCompactToast();
        return;
      }
      if (ctx.pct < 85 || ctx.compacted) {
        delete dismissedCompactByCid[ctx.cid];
      }
      if (ctx.pct < COMPACT_THRESHOLD_PCT || ctx.compactingNow || ctx.compacted || dismissedCompactByCid[ctx.cid]) {
        removeCompactToast();
        return;
      }

      let toast = document.getElementById(COMPACT_TOAST_ID);
      if (!toast) {
        toast = document.createElement('div');
        toast.id = COMPACT_TOAST_ID;
        toast.setAttribute('role', 'dialog');
        toast.setAttribute('aria-label', '上下文压缩提醒');
        toast.setAttribute('data-ag-no-i18n', '1');
        toast.innerHTML =
          '<div class="ag-ct-hd">' +
          '<span class="ag-ct-dot" aria-hidden="true"></span>' +
          '<span class="ag-ct-title"></span>' +
          '<span class="ag-ct-usage"></span>' +
          '<button type="button" class="ag-ct-close" aria-label="关闭">×</button>' +
          '</div>' +
          '<div class="ag-ct-desc">当前会话上下文已接近上限，建议执行压缩以保持响应速度与缓存命中率。</div>' +
          '<div class="ag-ct-actions">' +
          '<button type="button" class="ag-ct-btn ag-ct-primary">立即压缩 (/compact)</button>' +
          '<button type="button" class="ag-ct-btn ag-ct-ghost">稍后提醒</button>' +
          '</div>';

        const dismiss = () => {
          dismissedCompactByCid[toast.__agCid || ctx.cid] = true;
          removeCompactToast();
        };
        toast.querySelector('.ag-ct-close')?.addEventListener('click', dismiss);
        toast.querySelector('.ag-ct-ghost')?.addEventListener('click', dismiss);
        toast.querySelector('.ag-ct-primary')?.addEventListener('click', () => {
          dismissedCompactByCid[toast.__agCid || ctx.cid] = true;
          const ok = triggerCompactCommand();
          const btn = toast.querySelector('.ag-ct-primary');
          if (btn) btn.textContent = ok ? '已发送 /compact…' : '请在输入框运行 /compact';
          setTimeout(removeCompactToast, 1200);
        });
        document.body.appendChild(toast);
      }

      toast.__agCid = ctx.cid;
      const titleEl = toast.querySelector('.ag-ct-title');
      const usageEl = toast.querySelector('.ag-ct-usage');
      if (titleEl) titleEl.textContent = `上下文已达 ${ctx.pct}%`;
      if (usageEl) usageEl.textContent = `${fmtCompactTok(ctx.used)} / ${fmtCompactTok(ctx.limit)}`;
    }

    function renderTooltipVial(tt, card) {
      const ctx = readContextInfo();
      if (!ctx) return;
      tt.classList.add('ag-tt-has-vial');

      let layout = tt.querySelector('.ag-tt-vial-layout');
      if (!layout) {
        layout = document.createElement('div');
        layout.className = 'ag-tt-vial-layout';
        const vialCol = document.createElement('div');
        vialCol.className = TOOLTIP_VIAL_CLASS;
        vialCol.setAttribute('data-ag-no-i18n', '1');
        const mainCol = document.createElement('div');
        mainCol.className = 'ag-tt-main-col';
        if (card.parentNode === tt) {
          tt.insertBefore(layout, card);
          layout.appendChild(vialCol);
          layout.appendChild(mainCol);
          mainCol.appendChild(card);
        } else {
          return;
        }
      }

      const vialCol = layout.querySelector('.' + TOOLTIP_VIAL_CLASS);
      if (!vialCol) return;
      const t3 = fmtCompactTok(ctx.limit * 0.75);
      const t2 = fmtCompactTok(ctx.limit * 0.5);
      const t1 = fmtCompactTok(ctx.limit * 0.25);
      const fillH = Math.max(ctx.pct > 0 ? 6 : 0, Math.min(100, ctx.pct));
      const vialKey = ctx.compactingNow ? '压缩中' : ctx.compacted ? '已压缩' : 'CTX';
      const vialUsedPrefix = ctx.compacted ? '≈' : '';

      const html = `
        <div class="ag-vial-hd">
          <span class="ag-vial-k">${vialKey}</span>
          <span class="ag-vial-pct" data-level="${ctx.level}">${ctx.pct}%</span>
        </div>
        <div class="ag-vial-stage">
          <div class="ag-vial-tube" data-level="${ctx.level}">
            <div class="ag-vial-liquid" style="height:${fillH}%">
              <span class="ag-vial-meniscus"></span>
              <span class="ag-vial-bubbles" aria-hidden="true"><i></i><i></i><i></i></span>
            </div>
            <span class="ag-vial-gloss" aria-hidden="true"></span>
          </div>
          <div class="ag-vial-ticks" aria-hidden="true">
            <span style="bottom:75%">${t3}</span>
            <span style="bottom:50%">${t2}</span>
            <span style="bottom:25%">${t1}</span>
          </div>
        </div>
        <div class="ag-vial-foot">${vialUsedPrefix}${fmtCompactTok(ctx.used)} / ${fmtCompactTok(ctx.limit)}</div>`;

      if (vialCol.__agHtml !== html) {
        vialCol.__agHtml = html;
        vialCol.innerHTML = html;
      }
    }

    function renderTooltipQuotaCard() {
      const tt = document.getElementById('ag-live-metrics-tooltip');
      if (!tt || !tt.isConnected) return;
      const card = tt.querySelector('.ag-mp-mini');
      if (!card) return;

      renderTooltipVial(tt, card);

      const families = getQuotaFamilies();
      if (!families.length) return;

      const cur = getActiveFamilyQuota();
      if (!selectedFamily || !families.some((f) => f.id === selectedFamily)) {
        const byCur = cur && families.find((f) => f.family === cur.family);
        selectedFamily = byCur ? byCur.id : families[0].id;
      }
      const active = families.find((f) => f.id === selectedFamily) || families[0];

      let box = card.querySelector('.' + TOOLTIP_QUOTA_CLASS);
      if (!box) {
        box = document.createElement('div');
        box.className = TOOLTIP_QUOTA_CLASS;
        box.setAttribute('data-ag-no-i18n', '1');
        card.appendChild(box);
      }

      const vals = [active.pct5h, active.pctWeekly].filter((v) => v !== null);
      const healthPct = vals.length ? Math.min(...vals) : 100;
      const statusText = healthPct <= 0 ? '已耗尽' : healthPct >= 50 ? '充裕' : healthPct >= 20 ? '适中' : '紧张';
      const statusLevel = healthPct >= 50 ? 'high' : healthPct >= 20 ? 'mid' : 'low';

      const tabsHtml = families
        .map(
          (f) =>
            `<button type="button" class="ag-mq-tab" data-family="${f.id}" data-active="${f.id === active.id ? 'true' : 'false'}">${f.name}</button>`
        )
        .join('');

      const r5 = formatShortRemain(active.reset5h);
      const rw = formatShortRemain(active.resetWeekly);
      const row5h =
        active.pct5h !== null
          ? `<div class="ag-mq-row">
               <span class="ag-mq-rk">5h窗口</span>
               <span class="ag-mq-rbar"><i class="ag-mq-rfill" style="width:${active.pct5h}%"></i></span>
               <span class="ag-mq-rv">${active.pct5h}%${r5 ? ' · ' + r5 : ''}</span>
             </div>`
          : '';
      const rowWk =
        active.pctWeekly !== null
          ? `<div class="ag-mq-row">
               <span class="ag-mq-rk">周额度</span>
               <span class="ag-mq-rbar"><i class="ag-mq-rfill" style="width:${active.pctWeekly}%"></i></span>
               <span class="ag-mq-rv">${active.pctWeekly}%${rw ? ' · ' + rw : ''}</span>
             </div>`
          : '';

      const burnMeta = findFamilyBurnMeta(active);
      let burnHtml = '';
      if (burnMeta && burnMeta.burnRatePerHour > 0) {
        const etaStr = burnMeta.depleteInSec > 0 ? formatSecShort(burnMeta.depleteInSec) : '';
        const warnCls = burnMeta.willDepleteEarly ? ' is-warn' : '';
        const warnTag = burnMeta.willDepleteEarly ? ' · 预计早于重置' : '';
        burnHtml = `<div class="ag-mq-meta${warnCls}">消耗 ${burnMeta.burnRatePerHour.toFixed(1)}%/h${etaStr ? ' · 约 ' + etaStr + ' 耗尽' : ''}${warnTag}</div>`;
      }
      const acctHtml = renderAccountMetaHtml();

      const html = `
        <div class="ag-mq-hd">
          <div class="ag-mq-hl">
            <span class="ag-mq-fam">${active.name}</span>
            <span class="ag-mq-badge" data-level="${statusLevel}">${statusText}</span>
          </div>
          <div class="ag-mq-tabs" role="tablist">${tabsHtml}</div>
        </div>
        <div class="ag-mq-rows">${row5h}${rowWk}</div>${burnHtml}${acctHtml}`;

      if (box.__agHtml !== html) {
        box.__agHtml = html;
        box.innerHTML = html;
        const btns = box.querySelectorAll('.ag-mq-tab');
        for (let i = 0; i < btns.length; i++) {
          btns[i].addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            selectedFamily = btns[i].getAttribute('data-family') || '';
            renderTooltipQuotaCard();
          });
        }
      }
    }

    function renderPillQuota() {
      if (!MODULES.metrics) return;
      const pills = document.querySelectorAll('.ag-live-metrics-pill');
      const ctx = readContextInfo();

      if (pills.length) {
        for (let i = 0; i < pills.length; i++) {
          const pill = pills[i];
          if (!pill || !pill.isConnected) continue;
          // 清理旧版外部额度节点，外部状态栏仅展示上下文占比
          const oldQ = pill.querySelector('.ag-lm-quota');
          if (oldQ) oldQ.remove();

          let cEl = pill.querySelector('.' + PILL_CTX_CLASS);
          if (!ctx) {
            if (cEl) cEl.remove();
            continue;
          }
          if (!cEl) {
            cEl = document.createElement('span');
            cEl.className = PILL_CTX_CLASS;
            cEl.setAttribute('data-ag-no-i18n', '1');
            pill.appendChild(cEl);
          }

          const pillLabel = ctx.compactingNow ? '压缩中…' : ctx.compacted ? `已压缩 ${ctx.pct}%` : `${ctx.pct}%`;
          const html =
            '<span class="ag-lm-sep" aria-hidden="true"></span>' +
            `<span class="ag-lc-ring" style="--ag-ctx-p:${ctx.pct}%" aria-hidden="true"></span>` +
            `<span class="ag-lm-v">${pillLabel}</span>`;
          if (cEl.__agHtml !== html) {
            cEl.__agHtml = html;
            cEl.innerHTML = html;
          }
          cEl.setAttribute('data-level', ctx.level);
          cEl.title = ctx.compactingNow
            ? '正在压缩会话上下文…'
            : ctx.compacted
              ? `上下文已压缩，当前预估占用 ${ctx.pct}%（约 ${fmtCompactTok(ctx.used)} / ${fmtCompactTok(ctx.limit)}，下次对话后精确校准）`
              : `上下文占用 ${ctx.pct}%（${fmtCompactTok(ctx.used)} / ${fmtCompactTok(ctx.limit)}）`;
        }
      }
      renderTooltipQuotaCard();
      syncCompactToast(ctx);
    }

    function findActiveModelRow(modelItems) {
      if (!modelItems.length) return null;
      for (let i = 0; i < modelItems.length; i++) {
        const it = modelItems[i];
        if (
          it.getAttribute('aria-checked') === 'true' ||
          it.getAttribute('aria-selected') === 'true' ||
          it.getAttribute('data-state') === 'checked' ||
          it.getAttribute('data-selected') === 'true'
        ) {
          return it;
        }
      }
      for (let i = 0; i < modelItems.length; i++) {
        const it = modelItems[i];
        const svgs = it.querySelectorAll('svg');
        for (let s = 0; s < svgs.length; s++) {
          const cls = String(svgs[s].getAttribute('class') || '');
          const html = svgs[s].innerHTML || '';
          if (/check/i.test(cls) || /M20\s*6\s*9\s*17|polyline[^>]*20\s*6/i.test(html)) {
            return it;
          }
        }
      }
      const trigger = document.querySelector('[data-testid="model-selector-trigger"]');
      const triggerRaw = readRawText(trigger);
      const triggerIsOrch = /\borchestrator\b/i.test(triggerRaw);
      if (triggerIsOrch) {
        for (let i = 0; i < modelItems.length; i++) {
          const it = modelItems[i];
          if (it.getAttribute('data-testid') === 'model-selector-orchestrator' || /\borchestrator\b/i.test(readRawText(it))) {
            return it;
          }
        }
      }
      const triggerNorm = normalizeModelKey(triggerRaw);
      if (triggerNorm) {
        // 优先精确匹配 data-model-base 或完整归一化名，避免子串匹配被排在前面的模型截胡
        for (let i = 0; i < modelItems.length; i++) {
          const baseAttr = normalizeModelKey(modelItems[i].getAttribute('data-model-base') || '');
          if (baseAttr && baseAttr === triggerNorm) return modelItems[i];
        }
        for (let i = 0; i < modelItems.length; i++) {
          if (normalizeModelKey(readRawText(modelItems[i])) === triggerNorm) return modelItems[i];
        }
        let bestRow = null;
        let bestLen = 0;
        for (let i = 0; i < modelItems.length; i++) {
          const itemNorm = normalizeModelKey(readRawText(modelItems[i]));
          if (!itemNorm) continue;
          if ((triggerNorm.includes(itemNorm) || itemNorm.includes(triggerNorm)) && itemNorm.length > bestLen) {
            bestLen = itemNorm.length;
            bestRow = modelItems[i];
          }
        }
        if (bestRow) return bestRow;
      }
      return null;
    }

    // 仅匹配纯粹的推理强度选项（低/中/高/极高 / Low/Medium/High/Extra High），排除含模型名的 Orchestrator 子菜单项
    function parseSubmenuEffortItem(el) {
      const txt = readRawText(el);
      if (!txt || RE_MODEL_NAME_TOKEN.test(txt)) return '';
      return parseEffortFromText(txt);
    }

    function hasEffortOption(menuEl) {
      if (!menuEl || !isVisibleEl(menuEl)) return false;
      const items = menuEl.querySelectorAll(SUBMENU_ITEM_SELECTOR);
      for (let j = 0; j < items.length; j++) {
        if (parseSubmenuEffortItem(items[j])) {
          return true;
        }
      }
      return false;
    }

    function findSubmenuForEffort(mainPopup, activeRow) {
      // 若当前模型行是标准 SubmenuTrigger（带 aria-haspopup），必须严格等待其自身展开并通过 aria-controls 定位，
      // 严禁在它尚未展开时兜底命中其他模型（如鼠标路过 Orchestrator/Claude 残留的旧子菜单）导致错切模型。
      if (activeRow && activeRow.isConnected) {
        const hasPopup = activeRow.hasAttribute('aria-haspopup');
        const expanded = activeRow.getAttribute('aria-expanded') === 'true';
        const ctrlId = activeRow.getAttribute('aria-controls');
        if (ctrlId && (!hasPopup || expanded)) {
          const owned = document.getElementById(ctrlId);
          if (owned && owned !== mainPopup && hasEffortOption(owned)) {
            return owned;
          }
        }
        if (hasPopup) return null;
      }
      const menus = document.querySelectorAll('[role="menu"], [data-testid="model-selector-panel"]');
      for (let i = 0; i < menus.length; i++) {
        const m = menus[i];
        if (m === mainPopup || !hasEffortOption(m)) continue;
        return m;
      }
      return null;
    }

    function dispatchHoverLeave(row) {
      if (!row || !row.isConnected) return;
      const rect = row.getBoundingClientRect();
      const mouseOpts = { bubbles: true, cancelable: true, clientX: Math.max(0, rect.left - 8), clientY: rect.top };
      const ptrOpts = { ...mouseOpts, pointerType: 'mouse', isPrimary: true };
      try {
        row.dispatchEvent(new PointerEvent('pointerout', ptrOpts));
        row.dispatchEvent(new PointerEvent('pointerleave', { ...ptrOpts, bubbles: false }));
        row.dispatchEvent(new MouseEvent('mouseout', mouseOpts));
        row.dispatchEvent(new MouseEvent('mouseleave', { ...mouseOpts, bubbles: false }));
      } catch (e) {}
    }

    function dispatchHoverOpen(row) {
      const rect = row.getBoundingClientRect();
      const cx = rect.left + Math.min(rect.width * 0.5, 40);
      const cy = rect.top + rect.height * 0.5;
      const mouseOpts = { bubbles: true, cancelable: true, clientX: cx, clientY: cy };
      const ptrOpts = { ...mouseOpts, pointerType: 'mouse', isPrimary: true };
      try {
        row.dispatchEvent(new PointerEvent('pointerover', ptrOpts));
        row.dispatchEvent(new PointerEvent('pointerenter', { ...ptrOpts, bubbles: false }));
        row.dispatchEvent(new MouseEvent('mouseover', mouseOpts));
        row.dispatchEvent(new MouseEvent('mouseenter', { ...mouseOpts, bubbles: false }));
        row.dispatchEvent(new MouseEvent('mousemove', mouseOpts));
        row.dispatchEvent(new PointerEvent('pointermove', ptrOpts));
        row.focus({ preventScroll: true });
      } catch (e) {}
    }

    function dispatchSelectClick(el) {
      const rect = el.getBoundingClientRect();
      const mouseOpts = { bubbles: true, cancelable: true, clientX: rect.left + 8, clientY: rect.top + 8 };
      const ptrOpts = { ...mouseOpts, pointerType: 'mouse', isPrimary: true };
      try {
        el.dispatchEvent(new PointerEvent('pointerdown', ptrOpts));
        el.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
        el.dispatchEvent(new PointerEvent('pointerup', ptrOpts));
        el.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
        el.click();
      } catch (e) {
        try { el.click(); } catch (err) {}
      }
    }

    function switchEffortViaSubmenu(mainPopup, activeRow, targetLevelId, barEl, onFallback) {
      if (switching || !activeRow || !activeRow.isConnected) return;
      switching = true;
      barEl.setAttribute('data-switching', '1');

      const finish = (ok) => {
        switching = false;
        if (barEl && barEl.isConnected) barEl.removeAttribute('data-switching');
        if (ok) {
          if (barEl) barEl.__agPreviewNodes = null;
        } else if (typeof onFallback === 'function') {
          onFallback();
        }
      };

      const tryClickInSubmenu = (sub) => {
        const items = sub.querySelectorAll(SUBMENU_ITEM_SELECTOR);
        for (let i = 0; i < items.length; i++) {
          if (parseSubmenuEffortItem(items[i]) === targetLevelId) {
            dispatchSelectClick(items[i]);
            finish(true);
            return true;
          }
        }
        return false;
      };

      // 仅当已展开的子菜单明确属于 activeRow 时直接点击，否则先收起其他行残留子菜单再展开当前模型子菜单
      if (activeRow.getAttribute('aria-expanded') === 'true') {
        const existingSub = findSubmenuForEffort(mainPopup, activeRow);
        if (existingSub && tryClickInSubmenu(existingSub)) return;
      }

      if (mainPopup && mainPopup.querySelectorAll) {
        const openedOthers = mainPopup.querySelectorAll('[aria-expanded="true"]');
        for (let i = 0; i < openedOthers.length; i++) {
          if (openedOthers[i] !== activeRow) {
            dispatchHoverLeave(openedOthers[i]);
          }
        }
      }

      dispatchHoverOpen(activeRow);

      let attempts = 0;
      const timer = setInterval(() => {
        attempts++;
        if (!mainPopup.isConnected || !activeRow.isConnected) {
          clearInterval(timer);
          finish(false);
          return;
        }
        const sub = findSubmenuForEffort(mainPopup, activeRow);
        if (sub) {
          clearInterval(timer);
          if (!tryClickInSubmenu(sub)) finish(false);
          return;
        }
        if (attempts === 6 || attempts === 14) {
          dispatchHoverOpen(activeRow);
          try {
            activeRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true }));
          } catch (e) {}
        }
        if (attempts >= 35) {
          clearInterval(timer);
          finish(false);
        }
      }, 20);
    }

    // 滑轨位置百分比（4 个离散刻度对应轨道宽度内侧滑钮中心）
    const STOP_PERCENTS = [7, 35.5, 64.5, 93];
    const RE_EFFORT_LABEL_WORD = /\b(?:Extra\s+High|High|Medium|Low)\b/i;

    // 拖动期间实时同步底部模型按钮与当前模型行的推理等级文案，松手提交或取消时无损还原
    function collectEffortPreviewNodes(bar, activeRow) {
      if (Array.isArray(bar.__agPreviewNodes) && bar.__agPreviewNodes.length > 0) {
        return bar.__agPreviewNodes;
      }
      const list = [];
      const roots = [document.querySelector('[data-testid="model-selector-trigger"]'), activeRow];
      for (let r = 0; r < roots.length; r++) {
        const root = roots[r];
        if (!root || !root.isConnected || typeof document.createTreeWalker !== 'function') continue;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          const val = String(node.nodeValue || '');
          if (RE_EFFORT_LABEL_WORD.test(val)) {
            list.push({ node, orig: val });
          }
          node = walker.nextNode();
        }
      }
      bar.__agPreviewNodes = list;
      return list;
    }

    function applyEffortPreview(bar, activeRow, idx) {
      if (idx < 0 || idx >= EFFORT_LEVELS.length) return;
      const label = EFFORT_LEVELS[idx].label;
      const nodes = collectEffortPreviewNodes(bar, activeRow);
      for (let i = 0; i < nodes.length; i++) {
        const item = nodes[i];
        if (!item.node || !item.node.isConnected) continue;
        const nextVal = item.orig.replace(RE_EFFORT_LABEL_WORD, label);
        if (item.node.nodeValue !== nextVal) {
          item.node.nodeValue = nextVal;
        }
      }
    }

    function restoreEffortPreview(bar) {
      const nodes = bar && bar.__agPreviewNodes;
      if (Array.isArray(nodes)) {
        for (let i = 0; i < nodes.length; i++) {
          const item = nodes[i];
          if (item.node && item.node.isConnected && item.node.nodeValue !== item.orig) {
            item.node.nodeValue = item.orig;
          }
        }
      }
      if (bar) bar.__agPreviewNodes = null;
    }

    function updateSliderVisual(bar, idx, orchSubLabel) {
      const fill = bar.querySelector('.ag-me-fill');
      const knob = bar.querySelector('.ag-me-knob');
      const curEl = bar.querySelector('.ag-me-current');
      const dots = bar.querySelectorAll('.ag-me-dot');
      const orchTag = bar.querySelector('.ag-me-orch-tag');

      if (orchSubLabel !== null && orchSubLabel !== undefined) {
        bar.setAttribute('data-orchestrator', '1');
        bar.removeAttribute('data-effort');
        if (fill) fill.style.width = '100%';
        if (knob) knob.style.opacity = '0';
        if (curEl) curEl.textContent = orchSubLabel ? `Auto · ${orchSubLabel}` : 'Auto';
        if (orchTag) orchTag.textContent = '✦ 智能编排 · 自动调度';
        return;
      }

      bar.removeAttribute('data-orchestrator');
      if (idx < 0 || idx >= EFFORT_LEVELS.length) {
        bar.removeAttribute('data-effort');
        if (fill) fill.style.width = '0%';
        if (knob) knob.style.opacity = '0';
        return;
      }
      const lv = EFFORT_LEVELS[idx];
      const pct = STOP_PERCENTS[idx];
      bar.setAttribute('data-effort', lv.id);
      // 让流光填充向右延伸半个轨道高度，将白色圆钮完整包裹在彩色胶囊内部
      if (fill) fill.style.width = `calc(${pct}% + 13px)`;
      if (knob) {
        knob.style.opacity = '1';
        knob.style.left = `${pct}%`;
      }
      if (curEl) curEl.textContent = lv.label;
      for (let i = 0; i < dots.length; i++) {
        dots[i].setAttribute('data-passed', i <= idx ? 'true' : 'false');
      }
    }

    function ensureEffortBar(popup, modelItems) {
      const existingBars = popup.querySelectorAll('.' + EFFORT_BAR_CLASS);
      for (let i = 1; i < existingBars.length; i++) existingBars[i].remove();

      const activeRow = findActiveModelRow(modelItems);
      let bar = existingBars[0] || null;
      if (!activeRow) {
        if (bar) bar.remove();
        return;
      }

      const trigger = document.querySelector('[data-testid="model-selector-trigger"]');
      const rowText = readRawText(activeRow);
      const triggerText = readRawText(trigger);
      const isOrchestrator = /\borchestrator\b/i.test(rowText) || /\borchestrator\b/i.test(triggerText);
      const orchSubLabel = isOrchestrator
        ? rowText.replace(/\borchestrator\b/gi, '').replace(/[\u65b0]/g, '').replace(/\s+/g, ' ').trim()
        : null;
      const currentEffort = isOrchestrator ? '' : parseEffortFromText(rowText) || parseEffortFromText(triggerText);
      const currentIdx = EFFORT_LEVELS.findIndex((e) => e.id === currentEffort);

      if (!bar) {
        bar = document.createElement('div');
        bar.className = EFFORT_BAR_CLASS;
        bar.setAttribute('data-ag-no-i18n', '1');

        const head = document.createElement('div');
        head.className = 'ag-me-head';
        const title = document.createElement('span');
        title.className = 'ag-me-title';
        title.textContent = '推理等级';
        const cur = document.createElement('span');
        cur.className = 'ag-me-current';
        head.appendChild(title);
        head.appendChild(cur);

        const track = document.createElement('div');
        track.className = 'ag-me-track';
        track.setAttribute('role', 'slider');
        track.setAttribute('aria-label', '滑动或点击切换推理等级');

        const fill = document.createElement('span');
        fill.className = 'ag-me-fill';
        const wave = document.createElement('span');
        wave.className = 'ag-me-wave';
        const stars = document.createElement('span');
        stars.className = 'ag-me-stars';
        fill.appendChild(wave);
        fill.appendChild(stars);
        track.appendChild(fill);

        for (let i = 0; i < EFFORT_LEVELS.length; i++) {
          const dot = document.createElement('span');
          dot.className = 'ag-me-dot';
          dot.style.left = `${STOP_PERCENTS[i]}%`;
          dot.title = EFFORT_LEVELS[i].label + ' (' + EFFORT_LEVELS[i].zh + ')';
          track.appendChild(dot);
        }

        const knob = document.createElement('span');
        knob.className = 'ag-me-knob';
        track.appendChild(knob);

        const orchTag = document.createElement('span');
        orchTag.className = 'ag-me-orch-tag';
        track.appendChild(orchTag);

        let dragging = false;
        let previewIdx = -1;
        const indexFromClientX = (clientX) => {
          const rect = track.getBoundingClientRect();
          if (!rect.width) return -1;
          const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
          let best = 0;
          let bestDist = Infinity;
          for (let i = 0; i < STOP_PERCENTS.length; i++) {
            const d = Math.abs(pct - STOP_PERCENTS[i]);
            if (d < bestDist) {
              bestDist = d;
              best = i;
            }
          }
          return best;
        };

        track.addEventListener('pointerdown', (ev) => {
          if (ev.button !== 0) return;
          ev.preventDefault();
          ev.stopPropagation();
          if (bar.getAttribute('data-orchestrator') === '1') {
            dispatchHoverOpen(bar.__agActiveRow || activeRow);
            return;
          }
          dragging = true;
          bar.__agDragging = true;
          try { track.setPointerCapture(ev.pointerId); } catch (e) {}
          previewIdx = indexFromClientX(ev.clientX);
          if (previewIdx >= 0) {
            updateSliderVisual(bar, previewIdx, null);
            applyEffortPreview(bar, bar.__agActiveRow || activeRow, previewIdx);
          }
        });

        track.addEventListener('pointermove', (ev) => {
          if (!dragging) return;
          const idx = indexFromClientX(ev.clientX);
          if (idx >= 0 && idx !== previewIdx) {
            previewIdx = idx;
            updateSliderVisual(bar, previewIdx, null);
            applyEffortPreview(bar, bar.__agActiveRow || activeRow, previewIdx);
          }
        });

        const finishDrag = (ev, cancelled) => {
          if (!dragging) return;
          dragging = false;
          bar.__agDragging = false;
          try { track.releasePointerCapture(ev.pointerId); } catch (e) {}
          const finalIdx = previewIdx >= 0 ? previewIdx : indexFromClientX(ev.clientX);
          previewIdx = -1;
          const curIdx = typeof bar.__agCurrentIdx === 'number' ? bar.__agCurrentIdx : -1;
          if (cancelled || finalIdx < 0 || finalIdx >= EFFORT_LEVELS.length || finalIdx === curIdx) {
            restoreEffortPreview(bar);
            updateSliderVisual(bar, curIdx, null);
            return;
          }
          const targetRow = bar.__agActiveRow || activeRow;
          switchEffortViaSubmenu(popup, targetRow, EFFORT_LEVELS[finalIdx].id, bar, () => {
            restoreEffortPreview(bar);
            if (bar.isConnected && !bar.__agDragging) {
              updateSliderVisual(bar, curIdx, null);
            }
          });
        };

        track.addEventListener('pointerup', (ev) => finishDrag(ev, false));
        track.addEventListener('pointercancel', (ev) => finishDrag(ev, true));

        bar.appendChild(head);
        bar.appendChild(track);

        // 始终放在所有模型（含无权限的 Paid plan 模型列表）最下方，仅位于「查看用量 / 升级卡片」之前
        let anchor = popup.querySelector('[data-testid="model-selector-view-usage"], [data-testid="model-selector-plan-footer"]');
        if (!anchor) {
          const footerCandidates = popup.querySelectorAll('[role="menuitem"], button, a');
          for (let i = 0; i < footerCandidates.length; i++) {
            if (/^(查看用量|view usage)/i.test(readRawText(footerCandidates[i]))) {
              anchor = footerCandidates[i];
              break;
            }
          }
        }
        if (!anchor) {
          // 仅当分隔线之后不再包含任何模型行（例如 Paid plan 模型）时才作为锚点，避免把滑块插在菜单中间
          const seps = popup.querySelectorAll('[role="separator"]');
          for (let i = seps.length - 1; i >= 0; i--) {
            const sep = seps[i];
            let hasModelAfter = false;
            let sib = sep.nextElementSibling;
            while (sib) {
              if (RE_MODEL_NAME_TOKEN.test(readRawText(sib))) {
                hasModelAfter = true;
                break;
              }
              sib = sib.nextElementSibling;
            }
            if (!hasModelAfter) {
              anchor = sep;
              break;
            }
          }
        }
        if (anchor && anchor.parentNode) {
          anchor.parentNode.insertBefore(bar, anchor);
        } else {
          popup.appendChild(bar);
        }
      }

      bar.__agActiveRow = activeRow;
      bar.__agCurrentIdx = currentIdx;
      if (!bar.__agDragging && !switching) {
        updateSliderVisual(bar, currentIdx, isOrchestrator ? orchSubLabel : null);
      }
    }

    function hideModelPanelExtras(popup, modelItems) {
      if (!popup || !modelItems || !modelItems.length) return;
      const bar = popup.querySelector('.' + EFFORT_BAR_CLASS);
      const containsProtected = (el) => {
        if (!el || el === popup) return true;
        if (bar && (el === bar || el.contains(bar))) return true;
        for (let i = 0; i < modelItems.length; i++) {
          if (el === modelItems[i] || el.contains(modelItems[i])) return true;
        }
        return false;
      };
      const hoistSafeBlock = (el) => {
        let cur = el;
        while (cur && cur.parentElement && cur.parentElement !== popup && !containsProtected(cur.parentElement)) {
          cur = cur.parentElement;
        }
        return cur;
      };

      const candidates = popup.querySelectorAll('[role="menuitem"], button, a, div, section, footer');
      for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        if (!el || !el.isConnected || el.getAttribute(MP_HIDDEN_ATTR) === '1' || containsProtected(el)) continue;
        const txt = readRawText(el);
        if (!txt || txt.length > 160) continue;
        if (RE_USAGE_MENU_TEXT.test(txt) || RE_UPGRADE_CARD_TEXT.test(txt)) {
          const target = hoistSafeBlock(el);
          if (target && !containsProtected(target) && target.getAttribute(MP_HIDDEN_ATTR) !== '1') {
            target.setAttribute(MP_HIDDEN_ATTR, '1');
          }
        }
      }

      // 清理面板底部因隐藏冗余区块而残留的孤立分隔线
      const seps = popup.querySelectorAll('[role="separator"], hr');
      for (let i = 0; i < seps.length; i++) {
        const sep = seps[i];
        if (!sep || sep.getAttribute(MP_HIDDEN_ATTR) === '1') continue;
        let hasVisibleAfter = false;
        let sib = sep.nextElementSibling;
        while (sib) {
          if (sib.getAttribute(MP_HIDDEN_ATTR) !== '1') {
            hasVisibleAfter = true;
            break;
          }
          sib = sib.nextElementSibling;
        }
        if (!hasVisibleAfter || (bar && sep.previousElementSibling === bar)) {
          sep.setAttribute(MP_HIDDEN_ATTR, '1');
        }
      }
    }

    function scanModelMenus() {
      scanRaf = 0;
      if (!MODULES.metrics) return;
      renderPillQuota();

      const popups = Array.from(document.querySelectorAll(POPUP_SELECTOR));
      for (let p = 0; p < popups.length; p++) {
        const popup = popups[p];
        if (!isVisibleEl(popup)) continue;
        if (popups.some((other) => other !== popup && popup.contains(other) && isVisibleEl(other))) continue;

        // 优先直接匹配真正的交互行 [role="menuitem"] / [role="option"]，避免因行内包含 [data-testid*="model"] 文本 span 而把外层行过滤掉
        const rowItems = popup.querySelectorAll(ROW_ITEM_SELECTOR);
        const rawCandidates = rowItems.length > 0 ? rowItems : popup.querySelectorAll(ITEM_SELECTOR);
        const nestedCheckSelector = rowItems.length > 0 ? ROW_ITEM_SELECTOR : ITEM_SELECTOR;
        if (!rawCandidates.length) continue;

        const modelItems = [];
        for (let i = 0; i < rawCandidates.length; i++) {
          const item = rawCandidates[i];
          if (!item || !item.isConnected || item.closest('.' + EFFORT_BAR_CLASS)) continue;
          if (item.querySelector(nestedCheckSelector)) continue;
          const rawText = readRawText(item);
          if (!rawText || rawText.length > 80) continue;
          if (/^(查看用量|view usage|upgrade|升级)/i.test(rawText)) continue;
          if (/^(low|medium|high|extra\s+high|低|中|高|极高)$/i.test(rawText)) continue;
          if (/(gemini|claude|gpt|o1|o3|o4|sonnet|opus|haiku|orchestrator|deepseek|qwen)/i.test(rawText)) {
            modelItems.push(item);
          }
        }

        const isExplicitPanel = popup.getAttribute('data-testid') === 'model-selector-panel';
        if (!isExplicitPanel && modelItems.length < 2) continue;

        if (modelItems.length > 0) {
          ensureEffortBar(popup, modelItems);
          hideModelPanelExtras(popup, modelItems);
        }
      }
    }

    function syncConvAura() {
      if (!MODULES.metrics) return;
      // 顺便检测当前模型切换并无感吸纳 Redux 配额更新
      const trigger = document.querySelector('[data-testid="model-selector-trigger"]');
      const tSig = readRawText(trigger);
      if (tSig && tSig !== lastTriggerSig) {
        lastTriggerSig = tSig;
        selectedFamily = '';
        renderPillQuota();
      }
      tryHydrateSummaryQuota(false);

      const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"], .agy-sidebar-row');
      if (!rows.length) return;

      const hasCancelBtn = Boolean(
        document.querySelector('[data-testid="input-cancel-button"], [data-testid="stop-button"], [data-testid="cancel-button"], [data-testid="agent-loading"]')
      );
      const hasDecisionCard = Boolean(
        document.querySelector('[data-testid="interaction-takeover-card"], [data-testid="side-question-panel"]')
      );
      const m = window.__ag_last_metrics;
      const stats = m && m.stats ? m.stats : null;
      const isGenerating = Boolean(hasCancelBtn || (stats && (stats.generatingPending || stats.compactingNow)));
      const activeState = hasDecisionCard ? 'waiting' : isGenerating ? 'running' : '';

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!row || !row.isConnected) continue;
        const isSelected =
          row.getAttribute('data-selected') === 'true' ||
          row.getAttribute('aria-selected') === 'true' ||
          row.getAttribute('data-active') === 'true';

        // 非当前选中行若原生自带运行中 spinner，也可同步点亮
        const hasNativeSpinner = !isSelected && Boolean(row.querySelector('.animate-spin, [data-testid="agent-loading"]'));
        const state = isSelected ? activeState : hasNativeSpinner ? 'running' : '';

        if (state) {
          if (row.getAttribute('data-ag-conv-aura') !== state) {
            row.setAttribute('data-ag-conv-aura', state);
          }
          let orb = null;
          for (let c = 0; c < row.children.length; c++) {
            if (row.children[c].classList && row.children[c].classList.contains(CONV_AURA_ORB_CLASS)) {
              orb = row.children[c];
              break;
            }
          }
          if (!orb) {
            orb = document.createElement('span');
            orb.className = CONV_AURA_ORB_CLASS;
            orb.setAttribute('aria-hidden', 'true');
            orb.setAttribute('data-ag-no-i18n', '1');
            const ring = document.createElement('span');
            ring.className = 'ag-ca-ring';
            const core = document.createElement('span');
            core.className = 'ag-ca-core';
            orb.appendChild(ring);
            orb.appendChild(core);
            row.appendChild(orb);
          }
        } else {
          if (row.hasAttribute('data-ag-conv-aura')) {
            row.removeAttribute('data-ag-conv-aura');
          }
          const oldOrb = row.querySelector('.' + CONV_AURA_ORB_CLASS);
          if (oldOrb) oldOrb.remove();
        }
      }
    }

    function scheduleScan() {
      if (scanRaf) return;
      if (typeof requestAnimationFrame === 'function') {
        scanRaf = requestAnimationFrame(scanModelMenus);
      } else {
        scanRaf = setTimeout(scanModelMenus, 16);
      }
    }

    const REFILL_TOAST_ID = 'ag-refill-toast';
    const HOME_CARD_ID = 'ag-home-overview';
    const seenRefills = Object.create(null);
    let refillToastTimer = 0;
    let homeCollapsed = false;
    let homeScope = '30d';
    try {
      homeCollapsed = sessionStorage.getItem('ag_home_ov_collapsed') === '1';
      const savedScope = sessionStorage.getItem('ag_home_ov_scope');
      if (savedScope === '1d' || savedScope === '30d') homeScope = savedScope;
    } catch (e) {}

    function fmtBriefTok(n) {
      const v = Number(n) || 0;
      if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
      if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
      if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
      return String(Math.round(v));
    }

    function fmtLocalDateKey(d) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }

    function build30DayCellsHtml(dailyList) {
      const byDate = Object.create(null);
      let maxTok = 0;
      if (Array.isArray(dailyList)) {
        for (let i = 0; i < dailyList.length; i++) {
          const item = dailyList[i];
          if (!item || !item.date) continue;
          byDate[item.date] = item;
          if ((item.totalTok || 0) > maxTok) maxTok = item.totalTok || 0;
        }
      }
      const now = new Date();
      let cells = '';
      for (let offset = 29; offset >= 0; offset--) {
        const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
        const key = fmtLocalDateKey(dt);
        const rec = byDate[key];
        const tok = rec ? Number(rec.totalTok) || 0 : 0;
        const calls = rec ? Number(rec.calls) || 0 : 0;
        let lv = 0;
        if (tok > 0 && maxTok > 0) {
          const ratio = tok / maxTok;
          lv = ratio >= 0.75 ? 4 : ratio >= 0.45 ? 3 : ratio >= 0.2 ? 2 : 1;
        }
        const tip = rec
          ? `${key} · ${calls} 次调用 · ${fmtBriefTok(tok)} Token`
          : `${key} · 无记录`;
        const isToday = offset === 0 ? ' is-today' : '';
        cells += `<span class="ag-ho-cell lv-${lv}${isToday}" title="${escQuotaText(tip)}"></span>`;
      }
      return cells;
    }

    function removeHomeOverviewCard() {
      const old = document.getElementById(HOME_CARD_ID);
      if (old) old.remove();
    }

    function renderHomeOverviewCard() {
      if (!MODULES.metrics) {
        removeHomeOverviewCard();
        return;
      }
      const greeting = document.querySelector('[data-testid="home-greeting"]');
      if (!greeting || !isVisibleEl(greeting) || !greeting.parentElement) {
        removeHomeOverviewCard();
        return;
      }
      let card = document.getElementById(HOME_CARD_ID);
      if (!card || card.parentElement !== greeting.parentElement) {
        if (card) card.remove();
        card = document.createElement('div');
        card.id = HOME_CARD_ID;
        card.className = 'ag-home-overview';
        card.setAttribute('data-ag-no-i18n', '1');
        if (greeting.nextSibling) {
          greeting.parentElement.insertBefore(card, greeting.nextSibling);
        } else {
          greeting.parentElement.appendChild(card);
        }
      }

      const snap = window.__ag_last_model_quotas || null;
      const acct = snap && snap.account;
      const acctLabel = acct && (acct.email ? maskEmail(acct.email) : String(acct.name || '').trim());
      const planLabel = acct && String(acct.planName || '').trim();
      const brief = window.__ag_last_ledger_brief || null;
      const isMonth = homeScope === '30d';
      const sum = (brief && (isMonth ? brief.month || brief.today : brief.today)) || {};
      const models = Array.isArray(brief && (isMonth ? brief.monthModels || brief.topModels : brief.topModels))
        ? (isMonth ? brief.monthModels || brief.topModels : brief.topModels)
        : [];
      const topTools = Array.isArray(brief && (isMonth ? brief.monthTools || brief.topTools : brief.topTools))
        ? (isMonth ? brief.monthTools || brief.topTools : brief.topTools)
        : [];
      const topSkills = Array.isArray(brief && (isMonth ? brief.monthSkills || brief.topSkills : brief.topSkills))
        ? (isMonth ? brief.monthSkills || brief.topSkills : brief.topSkills)
        : [];
      const daily30 = Array.isArray(brief && brief.daily30) ? brief.daily30 : [];
      const families = getQuotaFamilies();
      const scopeTag = isMonth ? '近30天' : '今日';

      let bodyHtml = '';
      if (!homeCollapsed) {
        const kpiHtml =
          `<div class="ag-ho-kpis">` +
          `<div class="ag-ho-kpi"><span class="ag-ho-k">${scopeTag}调用</span><span class="ag-ho-v">${sum.calls || 0}</span></div>` +
          `<div class="ag-ho-kpi"><span class="ag-ho-k">${scopeTag} Token</span><span class="ag-ho-v">${fmtBriefTok(sum.totalTok)}</span></div>` +
          `<div class="ag-ho-kpi"><span class="ag-ho-k">缓存命中</span><span class="ag-ho-v">${(Number(sum.cacheHitPct) || 0).toFixed(1)}%</span></div>` +
          `<div class="ag-ho-kpi"><span class="ag-ho-k">缓存节省</span><span class="ag-ho-v">${fmtBriefTok(sum.savedTok)}</span></div>` +
          `</div>`;

        const activeDays = Number((brief && brief.month && brief.month.activeDays) || 0);
        const heatmapHtml =
          `<div class="ag-ho-box ag-ho-heatbox">` +
          `<div class="ag-ho-box-hd">` +
          `<span class="ag-ho-sub">近 30 天用量活跃度${activeDays ? ` · 活跃 ${activeDays} 天` : ''}</span>` +
          `<span class="ag-ho-legend"><span>少</span><i class="ag-ho-cell lv-0"></i><i class="ag-ho-cell lv-1"></i><i class="ag-ho-cell lv-2"></i><i class="ag-ho-cell lv-3"></i><i class="ag-ho-cell lv-4"></i><span>多</span></span>` +
          `</div>` +
          `<div class="ag-ho-heatgrid">${build30DayCellsHtml(daily30)}</div>` +
          `</div>`;

        let modelsHtml = '<div class="ag-ho-empty">对话后自动生成模型用量排名</div>';
        if (models.length) {
          const maxM = models[0].totalTok || 1;
          modelsHtml = models
            .slice(0, 5)
            .map((m, idx) => {
              const pct = Math.max(6, Math.min(100, Math.round(((m.totalTok || 0) / maxM) * 100)));
              const meta = [`${m.calls || 0}次`];
              if (m.avgTtft > 0) meta.push(`TTFT ${m.avgTtft}s`);
              if (m.avgTps > 0) meta.push(`${m.avgTps}/s`);
              return (
                `<div class="ag-ho-item">` +
                `<div class="ag-ho-row">` +
                `<span class="ag-ho-tname" title="${escQuotaText(m.model)}"><b class="ag-ho-rank">#${idx + 1}</b>${escQuotaText(m.model)}</span>` +
                `<span class="ag-ho-num">${fmtBriefTok(m.totalTok)} · ${meta.join(' · ')}</span>` +
                `</div>` +
                `<div class="ag-ho-bar"><i class="ag-ho-fill is-model" style="width:${pct}%"></i></div>` +
                `</div>`
              );
            })
            .join('');
        }

        let quotaHtml = '<div class="ag-ho-empty">等待同步模型额度…</div>';
        if (families.length) {
          quotaHtml = families
            .slice(0, 3)
            .map((f) => {
              const pct = f.pct5h !== null ? f.pct5h : f.pctWeekly !== null ? f.pctWeekly : 0;
              const rem = formatShortRemain(f.pct5h !== null ? f.reset5h : f.resetWeekly);
              const burn = findFamilyBurnMeta(f);
              const warn = burn && burn.willDepleteEarly ? ' is-warn' : '';
              return (
                `<div class="ag-ho-item">` +
                `<div class="ag-ho-row"><span>${escQuotaText(f.name)}</span><span class="ag-ho-num${warn}">${pct}%${rem ? ' · ' + rem : ''}</span></div>` +
                `<div class="ag-ho-bar"><i class="ag-ho-fill${warn}" style="width:${pct}%"></i></div>` +
                `</div>`
              );
            })
            .join('');
        }

        let toolsHtml = '<div class="ag-ho-empty">对话后自动统计 MCP / 工具占用</div>';
        if (topTools.length) {
          const maxT = topTools[0].peakTok || 1;
          toolsHtml = topTools
            .slice(0, 3)
            .map((it) => {
              const pct = Math.max(6, Math.min(100, Math.round(((it.peakTok || 0) / maxT) * 100)));
              return (
                `<div class="ag-ho-item">` +
                `<div class="ag-ho-row"><span class="ag-ho-tname" title="${escQuotaText(it.name)}">${it.isMcp ? '<b class="ag-ho-tag">MCP</b>' : ''}${escQuotaText(it.name)}</span><span class="ag-ho-num">${fmtBriefTok(it.peakTok)}</span></div>` +
                `<div class="ag-ho-bar"><i class="ag-ho-fill is-tool" style="width:${pct}%"></i></div>` +
                `</div>`
              );
            })
            .join('');
        }

        let skillsHtml = '<div class="ag-ho-empty">触发任意 Skill 后自动统计使用次数</div>';
        if (topSkills.length) {
          const maxS = topSkills[0].uses || 1;
          skillsHtml = topSkills
            .slice(0, 4)
            .map((it) => {
              const uses = Number(it.uses) || 0;
              const pct = Math.max(6, Math.min(100, Math.round((uses / maxS) * 100)));
              return (
                `<div class="ag-ho-item">` +
                `<div class="ag-ho-row"><span class="ag-ho-tname" title="${escQuotaText(it.name)}"><b class="ag-ho-tag is-skill">SKILL</b>${escQuotaText(it.name)}</span><span class="ag-ho-num">${uses} 次</span></div>` +
                `<div class="ag-ho-bar"><i class="ag-ho-fill is-skill" style="width:${pct}%"></i></div>` +
                `</div>`
              );
            })
            .join('');
        }
        const totalSkillUses = Number(sum.skillUses) || topSkills.reduce((acc, it) => acc + (Number(it.uses) || 0), 0);

        bodyHtml =
          kpiHtml +
          heatmapHtml +
          `<div class="ag-ho-bento">` +
          `<div class="ag-ho-stack">` +
          `<div class="ag-ho-box ag-ho-col"><div class="ag-ho-sub">${scopeTag}模型用量排名</div>${modelsHtml}</div>` +
          `<div class="ag-ho-box ag-ho-col"><div class="ag-ho-sub">${scopeTag} Skills 使用排行${totalSkillUses > 0 ? ` · 共 ${totalSkillUses} 次` : ''}</div>${skillsHtml}</div>` +
          `</div>` +
          `<div class="ag-ho-stack">` +
          `<div class="ag-ho-box ag-ho-col"><div class="ag-ho-sub">主力模型额度</div>${quotaHtml}</div>` +
          `<div class="ag-ho-box ag-ho-col"><div class="ag-ho-sub">MCP / 工具上下文 Top 3</div>${toolsHtml}</div>` +
          `</div>` +
          `</div>`;
      }

      const scopeBtns = homeCollapsed
        ? ''
        : `<div class="ag-ho-seg">` +
          `<button type="button" class="ag-ho-segbtn${homeScope === '30d' ? ' is-active' : ''}" data-ag-ho-scope="30d">30天</button>` +
          `<button type="button" class="ag-ho-segbtn${homeScope === '1d' ? ' is-active' : ''}" data-ag-ho-scope="1d">今日</button>` +
          `</div>`;

      const html =
        `<div class="ag-ho-hd">` +
        `<div class="ag-ho-hl">` +
        `<span class="ag-ho-title">用量与额度工作台</span>` +
        (acctLabel ? `<span class="ag-ho-acct">${escQuotaText(acctLabel)}</span>` : '') +
        (planLabel ? `<span class="ag-ho-plan">${escQuotaText(planLabel)}</span>` : '') +
        `</div>` +
        `<div class="ag-ho-hr">${scopeBtns}<button type="button" class="ag-ho-toggle" data-ag-ho-toggle="1">${homeCollapsed ? '展开 ▸' : '收起 ▾'}</button></div>` +
        `</div>` +
        bodyHtml;

      if (card.__agHtml !== html) {
        card.__agHtml = html;
        card.innerHTML = html;
        const btn = card.querySelector('[data-ag-ho-toggle="1"]');
        if (btn) {
          btn.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            homeCollapsed = !homeCollapsed;
            try {
              sessionStorage.setItem('ag_home_ov_collapsed', homeCollapsed ? '1' : '0');
            } catch (e) {}
            renderHomeOverviewCard();
          });
        }
        const scopeNodes = card.querySelectorAll('[data-ag-ho-scope]');
        for (let i = 0; i < scopeNodes.length; i++) {
          scopeNodes[i].addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const next = scopeNodes[i].getAttribute('data-ag-ho-scope');
            if ((next === '30d' || next === '1d') && next !== homeScope) {
              homeScope = next;
              try {
                sessionStorage.setItem('ag_home_ov_scope', homeScope);
              } catch (e) {}
              renderHomeOverviewCard();
            }
          });
        }
      }
    }

    function formatSecShort(sec) {
      const s = Math.max(0, Math.round(Number(sec) || 0));
      if (s < 60) return s + 's';
      const totalMin = Math.ceil(s / 60);
      const h = Math.floor(totalMin / 60);
      const m = totalMin % 60;
      if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
      return `${m}m`;
    }

    function escQuotaText(s) {
      return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    function maskEmail(email) {
      const s = String(email || '').trim();
      const at = s.indexOf('@');
      if (at <= 2) return s;
      return s.slice(0, Math.min(4, at)) + '…' + s.slice(at);
    }

    function renderAccountMetaHtml() {
      const snap = window.__ag_last_model_quotas;
      const acct = snap && snap.account;
      if (!acct || typeof acct !== 'object') return '';
      const idText = acct.email ? maskEmail(acct.email) : String(acct.name || '').trim();
      const plan = String(acct.planName || '').trim();
      if (!idText && !plan) return '';
      return `<div class="ag-mq-acct"><span class="ag-mq-acct-id" title="${escQuotaText(acct.email || acct.name || '')}">${escQuotaText(idText || '已登录')}</span>${plan ? `<span class="ag-mq-acct-plan">${escQuotaText(plan)}</span>` : ''}</div>`;
    }

    function findFamilyBurnMeta(active) {
      const snap = window.__ag_last_model_quotas;
      const list = snap && Array.isArray(snap.models) ? snap.models : [];
      if (!list.length || !active) return null;
      let best = null;
      const fam = String(active.family || '').toLowerCase();
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!m || typeof m.burnRatePerHour !== 'number' || m.burnRatePerHour <= 0) continue;
        const mf = familyOfLabel(m.label || m.model).toLowerCase();
        if (fam && fam !== 'other' && mf !== fam) continue;
        if (!best || (m.willDepleteEarly && !best.willDepleteEarly) || m.burnRatePerHour > best.burnRatePerHour) {
          best = m;
        }
      }
      return best;
    }

    function removeRefillToast() {
      if (refillToastTimer) {
        clearTimeout(refillToastTimer);
        refillToastTimer = 0;
      }
      const el = document.getElementById(REFILL_TOAST_ID);
      if (el) el.remove();
    }

    function notifyRefilledModels(models) {
      if (!Array.isArray(models) || !document.body) return;
      const names = [];
      for (let i = 0; i < models.length; i++) {
        const m = models[i];
        if (!m || !m.justRefilled) continue;
        const key = (m.model || m.label || '') + '|' + (m.resetTime || '');
        if (seenRefills[key]) continue;
        seenRefills[key] = 1;
        names.push(m.label || m.model || '模型');
      }
      if (!names.length) return;
      removeRefillToast();
      const toast = document.createElement('div');
      toast.id = REFILL_TOAST_ID;
      toast.className = 'ag-mq-toast';
      toast.setAttribute('data-ag-no-i18n', '1');
      toast.textContent = `${names.slice(0, 2).join(' / ')} 额度已回满`;
      document.body.appendChild(toast);
      refillToastTimer = setTimeout(removeRefillToast, 5000);
    }

    window.__ag_refresh_pill_quota = renderPillQuota;
    window.__ag_sync_conv_aura = syncConvAura;
    window.__ag_set_ledger_brief = (brief) => {
      if (!brief || typeof brief !== 'object') return;
      window.__ag_last_ledger_brief = brief;
      renderHomeOverviewCard();
    };
    window.__ag_set_model_quotas = (snap) => {
      if (!snap || typeof snap !== 'object') return;
      window.__ag_last_model_quotas = snap;
      rebuildQuotaIndex(snap.models);
      notifyRefilledModels(snap.models);
      tryHydrateSummaryQuota(true);
      renderPillQuota();
      renderHomeOverviewCard();
    };

    if (window.__ag_last_model_quotas && Array.isArray(window.__ag_last_model_quotas.models)) {
      rebuildQuotaIndex(window.__ag_last_model_quotas.models);
    }

    function onTriggerInteract(ev) {
      if (!MODULES.metrics) return;
      const target = ev && ev.target;
      if (target && target.closest && target.closest('[data-testid="model-selector-trigger"], [data-testid="model-selector-panel"], [role="menu"], [role="listbox"]')) {
        scheduleScan();
        setTimeout(scheduleScan, 60);
      }
    }

    if (typeof MutationObserver === 'function' && document.body) {
      observer = new MutationObserver((mutations) => {
        if (!MODULES.metrics) return;
        for (let i = 0; i < mutations.length; i++) {
          if (mutations[i].addedNodes && mutations[i].addedNodes.length > 0) {
            scheduleScan();
            return;
          }
        }
      });
      observer.observe(document.body, { childList: true, subtree: false });
    }
    window.addEventListener('pointerdown', onTriggerInteract, true);

    scheduleScan();
    syncConvAura();
    renderHomeOverviewCard();
    const auraTimer = setInterval(() => {
      syncConvAura();
      renderHomeOverviewCard();
    }, 900);
    setTimeout(() => tryHydrateSummaryQuota(true), 1200);

    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(() => {
        clearInterval(auraTimer);
        window.removeEventListener('pointerdown', onTriggerInteract, true);
        if (observer) {
          try { observer.disconnect(); } catch (e) {}
          observer = null;
        }
        if (scanRaf) {
          try {
            if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(scanRaf);
            else clearTimeout(scanRaf);
          } catch (e) {}
          scanRaf = 0;
        }
        try {
          document.querySelectorAll('[data-ag-conv-aura]').forEach((el) => el.removeAttribute('data-ag-conv-aura'));
          document.querySelectorAll('[' + MP_HIDDEN_ATTR + ']').forEach((el) => el.removeAttribute(MP_HIDDEN_ATTR));
          document.querySelectorAll('.' + EFFORT_BAR_CLASS + ', .' + PILL_CTX_CLASS + ', .' + TOOLTIP_QUOTA_CLASS + ', .' + TOOLTIP_VIAL_CLASS + ', .' + CONV_AURA_ORB_CLASS).forEach((el) => el.remove());
          removeCompactToast();
          removeRefillToast();
          removeHomeOverviewCard();
          const tt = document.getElementById('ag-live-metrics-tooltip');
          if (tt) tt.classList.remove('ag-tt-has-vial');
        } catch (e) {}
        window.__ag_set_ledger_brief = null;
        window.__ag_set_model_quotas = null;
        window.__ag_refresh_pill_quota = null;
        window.__ag_sync_conv_aura = null;
      });
    }
  })();
