  // Skill 解析健康度告警：在主界面用量统计胶囊左侧展示失败提示，支持悬停查看、复制路径、定位/打开与一键修复
  (function initSkillHealthUI() {
    if (typeof IS_SWARM_PLUGIN_FRAME !== 'undefined' && IS_SWARM_PLUGIN_FRAME) return;

    // 热重载或重新注入前，彻底清理上一版的监听器与残留 DOM，避免旧 listener 劫持新按钮
    if (typeof window.__ag_cleanup_skill_health === 'function') {
      try { window.__ag_cleanup_skill_health(); } catch (e) {}
    }

    const TOOLTIP_ID = 'ag-skill-health-tooltip';
    const BADGE_CLASS = 'ag-skill-alert-badge';
    const SHOW_DELAY_MS = 85;
    const HIDE_DELAY_MS = 450;

    try {
      const staleTt = document.getElementById(TOOLTIP_ID);
      if (staleTt) staleTt.remove();
      document.querySelectorAll('.' + BADGE_CLASS).forEach((el) => el.remove());
    } catch (e) {}

    let state = { sig: '', failedCount: 0, totalScanned: 0, items: [] };
    let ctxHealth = { sig: '', warnings: [], overheadPct: 0, totalTokens: 0 };
    let showTimer = null;
    let hideTimer = null;
    let undoTimer = null;
    let pinned = false;
    let ownerBadge = null;
    let busyPaths = {};
    let rescanBusy = false;
    let toastMsg = '';
    let toastKind = ''; // ok | err
    let lastUndo = null; // { token, name }
    let reqSeq = 0;

    function escapeHtml(raw) {
      return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function isEnabled() {
      return typeof MODULES === 'object' && MODULES ? MODULES.skillHealth !== false : true;
    }

    function hasCtxAlert() {
      return Boolean(isEnabled() && ctxHealth && Array.isArray(ctxHealth.warnings) && ctxHealth.warnings.length > 0);
    }

    function hasAlert() {
      const hasSkill = Boolean(isEnabled() && state && state.failedCount > 0 && Array.isArray(state.items) && state.items.length > 0);
      return hasSkill || hasCtxAlert();
    }

    function fmtTokCompact(n) {
      const v = Number(n) || 0;
      if (v >= 1000000) return (v / 1000000).toFixed(1) + 'M';
      if (v >= 1000) return (v / 1000).toFixed(1) + 'k';
      return String(Math.round(v));
    }

    function scopeLabel(scope, source) {
      if (scope === 'plugin') return source ? '插件 · ' + source : '插件';
      if (scope === 'workspace') return source ? '工作区 · ' + source : '工作区';
      return '全局';
    }

    function shortPath(p) {
      const s = String(p || '');
      if (s.length <= 54) return s;
      const parts = s.split(/[\\/]/).filter(Boolean);
      if (parts.length <= 3) return '…' + s.slice(-52);
      return '…/' + parts.slice(-3).join('/');
    }

    function clearTimers() {
      if (showTimer) {
        clearTimeout(showTimer);
        showTimer = null;
      }
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    }

    function tooltipEl() {
      return document.getElementById(TOOLTIP_ID);
    }

    function isTooltipOpen(tt) {
      return Boolean(tt && tt.getAttribute('data-visible') === '1');
    }

    function hideTooltip() {
      clearTimers();
      pinned = false;
      const tt = tooltipEl();
      if (tt) {
        tt.removeAttribute('data-visible');
        tt.style.display = 'none';
      }
      if (ownerBadge && ownerBadge.isConnected) {
        ownerBadge.removeAttribute('data-open');
      }
      ownerBadge = null;
    }

    function positionTooltip(badge, tt) {
      if (!badge || !tt) return;
      try {
        const rect = badge.getBoundingClientRect();
        if (!rect || (rect.width === 0 && rect.height === 0)) return;
        const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
        const vh = window.innerHeight || document.documentElement.clientHeight || 800;
        const ttW = tt.offsetWidth || 340;
        const ttH = tt.offsetHeight || 220;
        const anchorX = rect.left + rect.width / 2;
        const left = Math.max(12, Math.min(Math.round(anchorX - ttW / 2), vw - ttW - 12));
        const spaceAbove = Math.max(0, Math.round(rect.top - 18));
        const spaceBelow = Math.max(0, Math.round(vh - rect.bottom - 18));
        const placeBelow = spaceAbove < Math.min(ttH, 240) && spaceBelow > spaceAbove;
        tt.style.left = left + 'px';
        tt.style.setProperty('--ag-sh-arrow-x', Math.max(18, Math.min(ttW - 18, Math.round(anchorX - left))) + 'px');
        if (placeBelow) {
          tt.setAttribute('data-placement', 'below');
          tt.style.top = Math.max(12, Math.round(rect.bottom + 9)) + 'px';
          tt.style.bottom = 'auto';
          tt.style.maxHeight = Math.max(140, Math.min(420, spaceBelow)) + 'px';
        } else {
          tt.removeAttribute('data-placement');
          tt.style.top = 'auto';
          tt.style.bottom = Math.max(12, Math.round(vh - rect.top + 9)) + 'px';
          tt.style.maxHeight = Math.max(140, Math.min(420, spaceAbove)) + 'px';
        }
      } catch (e) {}
    }

    function sendAction(action, payload) {
      if (typeof window.__agSkillAction !== 'function') {
        setToast('侧车未连接，无法执行操作', 'err');
        return false;
      }
      reqSeq += 1;
      const body = Object.assign({ reqId: 'sh-' + reqSeq, action }, payload || {});
      try {
        window.__agSkillAction(JSON.stringify(body));
        return true;
      } catch (e) {
        setToast('发送操作请求失败', 'err');
        return false;
      }
    }

    function copyText(text, btn) {
      const done = () => {
        if (btn && btn.isConnected) {
          const orig = btn.getAttribute('data-orig-label') || btn.textContent;
          btn.setAttribute('data-orig-label', orig);
          btn.textContent = '已复制';
          btn.setAttribute('data-copied', '1');
          setTimeout(() => {
            if (btn && btn.isConnected) {
              btn.textContent = orig;
              btn.removeAttribute('data-copied');
            }
          }, 1400);
        }
      };
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(done).catch(() => {
          fallbackCopy(text, done);
        });
      } else {
        fallbackCopy(text, done);
      }
    }

    function fallbackCopy(text, cb) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        if (cb) cb();
      } catch (e) {}
    }

    function setToast(msg, kind) {
      toastMsg = String(msg || '');
      toastKind = kind || '';
      const tt = tooltipEl();
      if (tt && isTooltipOpen(tt)) {
        renderTooltip(tt);
        if (ownerBadge && ownerBadge.isConnected) positionTooltip(ownerBadge, tt);
      }
    }

    function setUndo(token, name) {
      if (undoTimer) {
        clearTimeout(undoTimer);
        undoTimer = null;
      }
      if (!token) {
        lastUndo = null;
        return;
      }
      lastUndo = { token, name: name || '' };
      undoTimer = setTimeout(() => {
        lastUndo = null;
        undoTimer = null;
        const tt = tooltipEl();
        if (tt && isTooltipOpen(tt)) {
          if (!hasAlert()) {
            hideTooltip();
          } else {
            renderTooltip(tt);
          }
        }
        syncAllBadges();
      }, 30000);
    }

    function renderTooltip(tt) {
      if (!tt) return;
      const items = Array.isArray(state.items) ? state.items : [];
      const count = state.failedCount || items.length;
      let html = '<div class="ag-sh-panel">';
      html += '<div class="ag-sh-head">';
      html += '<div class="ag-sh-title-wrap">';
      html += '<span class="ag-sh-dot" aria-hidden="true"></span>';
      html += '<span class="ag-sh-title">环境与上下文体检</span>';
      const totalIssues = count + (ctxHealth.warnings ? ctxHealth.warnings.length : 0);
      if (totalIssues > 0) {
        html += '<span class="ag-sh-count">' + totalIssues + '</span>';
      }
      html += '</div>';
      html += '<div class="ag-sh-head-acts">';
      html += '<button type="button" class="ag-sh-rescan" data-sh-act="rescan"' + (rescanBusy ? ' disabled' : '') + ' title="重新扫描 Skills">' + (rescanBusy ? '扫描中…' : '↻ 重扫') + '</button>';
      html += '<button type="button" class="ag-sh-close" data-sh-act="close" title="关闭" aria-label="关闭">×</button>';
      html += '</div>';
      html += '</div>';

      if (toastMsg || lastUndo) {
        html += '<div class="ag-sh-banner' + (toastKind === 'err' ? ' is-err' : toastKind === 'ok' ? ' is-ok' : '') + '">';
        html += '<span class="ag-sh-banner-msg">' + escapeHtml(toastMsg || '已修复 Skill 文件') + '</span>';
        if (lastUndo && lastUndo.token) {
          html += '<button type="button" class="ag-sh-undo-btn" data-sh-act="undo" data-token="' + escapeHtml(lastUndo.token) + '">撤销</button>';
        }
        html += '</div>';
      }

      if (items.length === 0) {
        html += '<div class="ag-sh-empty">当前所有 Skill 均已通过解析校验。</div>';
      } else {
        html += '<div class="ag-sh-list">';
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          const pathStr = String(it.path || '');
          const isBusy = Boolean(busyPaths[pathStr]);
          const lineTag = it.line > 0 ? '<span class="ag-sh-line">L' + it.line + '</span>' : '';
          html += '<div class="ag-sh-item">';
          html += '<div class="ag-sh-item-top">';
          html += '<span class="ag-sh-name" title="' + escapeHtml(it.name) + '">' + escapeHtml(it.name || '未命名 Skill') + '</span>';
          html += '<span class="ag-sh-meta"><span class="ag-sh-scope">' + escapeHtml(scopeLabel(it.scope, it.source)) + '</span>' + lineTag + '</span>';
          html += '</div>';
          html += '<div class="ag-sh-msg">' + escapeHtml(it.message) + '</div>';
          html += '<div class="ag-sh-path" title="' + escapeHtml(pathStr) + '">' + escapeHtml(shortPath(pathStr)) + '</div>';
          html += '<div class="ag-sh-actions">';
          if (it.fixable && !it.readOnly) {
            html += '<button type="button" class="ag-sh-btn is-primary" data-sh-act="fix" data-path="' + escapeHtml(pathStr) + '"' + (isBusy ? ' disabled' : '') + '>' + (isBusy ? '修复中…' : '一键修复') + '</button>';
          } else if (it.readOnly) {
            html += '<span class="ag-sh-ro-tag" title="外部插件自带 Skill 为只读，避免更新覆盖">只读</span>';
          }
          html += '<button type="button" class="ag-sh-btn" data-sh-act="open" data-path="' + escapeHtml(pathStr) + '">打开</button>';
          html += '<button type="button" class="ag-sh-btn" data-sh-act="reveal" data-path="' + escapeHtml(pathStr) + '">定位</button>';
          html += '<button type="button" class="ag-sh-btn" data-sh-act="copy" data-path="' + escapeHtml(pathStr) + '">复制路径</button>';
          html += '</div>';
          html += '</div>';
        }
        html += '</div>';
        if (count > items.length) {
          html += '<div class="ag-sh-foot">仅展示前 ' + items.length + ' 条，共 ' + count + ' 个解析失败项</div>';
        }
      }
      if (ctxHealth.warnings && ctxHealth.warnings.length > 0) {
        html += '<div class="ag-sh-ctx-section">';
        html += '<div class="ag-sh-ctx-hd"><span>上下文大户诊断</span><span>静态占比 ' + ctxHealth.overheadPct + '%</span></div>';
        for (let i = 0; i < ctxHealth.warnings.length; i++) {
          const w = ctxHealth.warnings[i];
          html += '<div class="ag-sh-ctx-row"><span>' + escapeHtml(w.label) + '</span><span>' + fmtTokCompact(w.tokens) + ' tok (' + w.pct + '%)</span></div>';
        }
        html += '<div class="ag-sh-ctx-tip">建议按需关闭当前未使用的 MCP 服务或精简常驻 Rules，以降低每轮上下文与配额消耗。</div>';
        html += '</div>';
      }
      html += '</div>';
      if (tt.__agLastHtml === html) return;
      tt.__agLastHtml = html;
      tt.innerHTML = html;
    }

    function ensureTooltipEl() {
      let tt = tooltipEl();
      if (!tt && document.body) {
        tt = document.createElement('div');
        tt.id = TOOLTIP_ID;
        tt.setAttribute('role', 'dialog');
        tt.setAttribute('aria-label', 'Skill 解析异常列表');
        tt.style.display = 'none';
        document.body.appendChild(tt);

        const cancelHide = () => {
          if (hideTimer) {
            clearTimeout(hideTimer);
            hideTimer = null;
          }
        };
        tt.addEventListener('mouseenter', cancelHide);
        tt.addEventListener('mousemove', cancelHide);
        tt.addEventListener('mousedown', (e) => {
          cancelHide();
          e.stopPropagation();
        });
        tt.addEventListener('mouseleave', () => {
          if (!pinned) scheduleHide();
        });
        tt.addEventListener('click', (e) => {
          e.stopPropagation();
          cancelHide();
          const btn = e.target && e.target.closest ? e.target.closest('[data-sh-act]') : null;
          if (!btn || btn.disabled) return;
          const act = btn.getAttribute('data-sh-act');
          if (act === 'close') {
            hideTooltip();
            return;
          }
          // 用户点击浮层内任意操作按钮后自动固定浮层，避免操作中途自动收起
          pinned = true;
          const p = btn.getAttribute('data-path') || '';
          if (act === 'copy') {
            if (p) copyText(p, btn);
            return;
          }
          if (act === 'rescan') {
            rescanBusy = true;
            btn.disabled = true;
            btn.textContent = '扫描中…';
            sendAction('rescan', {});
            return;
          }
          if (act === 'undo') {
            const tok = btn.getAttribute('data-token') || '';
            if (tok) sendAction('undo', { undoToken: tok });
            return;
          }
          if (act === 'fix') {
            if (!p) return;
            busyPaths[p] = true;
            btn.disabled = true;
            btn.textContent = '修复中…';
            toastMsg = '';
            sendAction('fix', { path: p });
            return;
          }
          if (act === 'open' || act === 'reveal') {
            if (p) sendAction(act, { path: p });
          }
        });
      }
      return tt;
    }

    function showTooltip(badge, pin) {
      clearTimers();
      if (typeof window.__ag_hide_metrics_tooltip === 'function') {
        try { window.__ag_hide_metrics_tooltip(); } catch (e) {}
      }
      const tt = ensureTooltipEl();
      if (!tt || !badge || !badge.isConnected) return;
      ownerBadge = badge;
      if (pin) pinned = true;
      renderTooltip(tt);
      tt.style.display = 'block';
      tt.setAttribute('data-visible', '1');
      badge.setAttribute('data-open', '1');
      positionTooltip(badge, tt);
    }

    function scheduleShow(badge) {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
      const tt = tooltipEl();
      if (isTooltipOpen(tt) && ownerBadge === badge) return;
      if (showTimer) return;
      showTimer = setTimeout(() => {
        showTimer = null;
        showTooltip(badge, false);
      }, SHOW_DELAY_MS);
    }

    function scheduleHide() {
      if (pinned) return;
      if (showTimer) {
        clearTimeout(showTimer);
        showTimer = null;
      }
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        hideTimer = null;
        if (!pinned) hideTooltip();
      }, HIDE_DELAY_MS);
    }

    function syncSkillBadgeForPill(pill) {
      if (!pill || !pill.isConnected) return false;
      const paneKey = pill.getAttribute('data-ag-pane') || 'main';
      // 仅在主对话输入框的用量胶囊左侧展示，避免侧栏小窗拥挤
      if (paneKey !== 'main') return false;

      let badge = pill.querySelector('.' + BADGE_CLASS);
      const visible = hasAlert();
      if (!visible) {
        if (badge) {
          if (ownerBadge === badge && !lastUndo) hideTooltip();
          badge.remove();
          return true;
        }
        return false;
      }

      const skillCount = state.failedCount || 0;
      const ctxCount = ctxHealth.warnings ? ctxHealth.warnings.length : 0;
      const count = skillCount + ctxCount;
      const labelFull = skillCount > 0 ? (ctxCount > 0 ? skillCount + ' 异常 · 上下文偏重' : skillCount + ' Skills 异常') : '上下文偏重';
      const labelShort = skillCount > 0 ? skillCount + ' Skills' : '上下文偏重';
      let changed = false;

      if (!badge) {
        badge = document.createElement('button');
        badge.type = 'button';
        badge.className = BADGE_CLASS;
        badge.setAttribute('aria-label', '检测到 ' + count + ' 个 Skill 解析失败');
        badge.innerHTML =
          '<span class="ag-sh-ico" aria-hidden="true">⚠</span>' +
          '<span class="ag-sh-txt-full"></span>' +
          '<span class="ag-sh-txt-short"></span>' +
          '<span class="ag-sh-txt-min"></span>';

        badge.addEventListener('mouseenter', (e) => {
          e.stopPropagation();
          scheduleShow(badge);
        });
        badge.addEventListener('mouseleave', (e) => {
          e.stopPropagation();
          scheduleHide();
        });
        badge.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const tt = tooltipEl();
          if (pinned && isTooltipOpen(tt) && ownerBadge === badge) {
            hideTooltip();
          } else {
            showTooltip(badge, true);
          }
        });

        const textEl = pill.querySelector('.ag-live-metrics-text');
        if (textEl) {
          pill.insertBefore(badge, textEl);
        } else {
          pill.insertBefore(badge, pill.firstChild);
        }
        changed = true;
      }

      if (badge.getAttribute('data-count') !== String(count)) {
        badge.setAttribute('data-count', String(count));
        badge.setAttribute('aria-label', '检测到 ' + count + ' 个 Skill 解析失败');
        const fullEl = badge.querySelector('.ag-sh-txt-full');
        const shortEl = badge.querySelector('.ag-sh-txt-short');
        const minEl = badge.querySelector('.ag-sh-txt-min');
        if (fullEl) fullEl.textContent = labelFull;
        if (shortEl) shortEl.textContent = labelShort;
        if (minEl) minEl.textContent = String(count);
        changed = true;
      }

      return changed;
    }

    let badgeRefreshRaf = 0;
    function syncAllBadges(deferRefresh) {
      const mainPill = document.getElementById('ag-live-metrics-pill');
      if (mainPill) {
        syncSkillBadgeForPill(mainPill);
      }
      if (typeof window.__ag_refresh_wait_ui !== 'function') return;
      if (deferRefresh) {
        if (badgeRefreshRaf) return;
        const schedule = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
        badgeRefreshRaf = schedule(() => {
          badgeRefreshRaf = 0;
          if (typeof window.__ag_refresh_wait_ui === 'function') {
            try { window.__ag_refresh_wait_ui(); } catch (e) {}
          }
        });
        return;
      }
      try { window.__ag_refresh_wait_ui(); } catch (e) {}
    }

    function onDocClick(e) {
      const tt = tooltipEl();
      if (!isTooltipOpen(tt)) return;
      const target = e && e.target;
      if (tt && target && tt.contains(target)) return;
      if (ownerBadge && target && ownerBadge.contains(target)) return;
      hideTooltip();
    }

    function onDocKeydown(e) {
      if (e && e.key === 'Escape') {
        const tt = tooltipEl();
        if (isTooltipOpen(tt)) hideTooltip();
      }
    }

    document.addEventListener('click', onDocClick, true);
    document.addEventListener('keydown', onDocKeydown, true);

    window.__ag_has_skill_alert = hasAlert;
    window.__ag_sync_skill_badge = syncSkillBadgeForPill;
    window.__ag_hide_skill_tooltip = hideTooltip;

    window.__ag_set_ctx_health = function (view) {
      const groups = view && Array.isArray(view.breakdown) ? view.breakdown : [];
      const total = Number(view && view.breakdownTotal) || 0;
      const warnings = [];
      let overheadTokens = 0;
      if (total >= 8000 && groups.length > 0) {
        for (let i = 0; i < groups.length; i++) {
          const g = groups[i];
          if (!g || g.key === 'msg') continue;
          const tok = Number(g.tokens) || 0;
          if (tok <= 0) continue;
          overheadTokens += tok;
          const pct = Math.round((tok / total) * 100);
          if ((g.key === 'mcp' || g.key === 'cfg' || g.key === 'tools') && (pct >= 22 || tok >= 28000)) {
            const topItem = Array.isArray(g.items) && g.items.length > 0 && g.items[0].name ? ' · ' + g.items[0].name : '';
            warnings.push({ label: (g.label || g.key) + topItem, tokens: tok, pct });
          }
        }
      }
      const overheadPct = total > 0 ? Math.round((overheadTokens / total) * 100) : 0;
      if (overheadPct >= 42 && warnings.length === 0 && total >= 12000) {
        warnings.push({ label: '系统与工具静态开销合计', tokens: overheadTokens, pct: overheadPct });
      }
      const nextSig = overheadPct + '|' + warnings.map((w) => w.label + ':' + w.pct).join(',');
      if (ctxHealth.sig === nextSig) return;
      ctxHealth = { sig: nextSig, warnings, overheadPct, totalTokens: total };
      // __ag_set_ctx_health 在 paintPill 内部被调用，必须异步延迟刷新等待 UI，避免未挂载 pill 期间同步重入导致重复创建
      syncAllBadges(true);
      const tt = tooltipEl();
      if (tt && isTooltipOpen(tt)) {
        if (!hasAlert() && !lastUndo) {
          hideTooltip();
        } else {
          renderTooltip(tt);
          if (ownerBadge && ownerBadge.isConnected) positionTooltip(ownerBadge, tt);
        }
      }
    };

    window.__ag_set_skill_health = function (snap) {
      if (!snap || typeof snap !== 'object') return;
      const nextSig = String(snap.sig || '');
      const nextCount = Number(snap.failedCount) || 0;
      const nextItems = Array.isArray(snap.items) ? snap.items : [];
      if (state.sig === nextSig && state.failedCount === nextCount && state.items.length === nextItems.length) {
        return;
      }
      state = {
        sig: nextSig,
        failedCount: nextCount,
        totalScanned: Number(snap.totalScanned) || 0,
        items: nextItems
      };
      syncAllBadges();
      const tt = tooltipEl();
      if (tt && isTooltipOpen(tt)) {
        if (!hasAlert() && !lastUndo) {
          hideTooltip();
        } else {
          renderTooltip(tt);
          if (ownerBadge && ownerBadge.isConnected) positionTooltip(ownerBadge, tt);
        }
      }
    };

    window.__ag_on_skill_action_result = function (res) {
      if (!res || typeof res !== 'object') return;
      if (res.path) delete busyPaths[res.path];
      if (res.action === 'rescan') rescanBusy = false;

      if (res.action === 'fix' && res.ok) {
        setUndo(res.undoToken || '', '');
        toastMsg = res.message || '已自动修复并验证通过';
        toastKind = 'ok';
      } else if (res.action === 'undo' && res.ok) {
        setUndo('', '');
        toastMsg = res.message || '已撤销修改';
        toastKind = 'ok';
      } else if (!res.ok && res.message) {
        toastMsg = res.message;
        toastKind = 'err';
      } else if (res.action === 'rescan' && res.ok) {
        const nextCount = res.snapshot && typeof res.snapshot.failedCount === 'number'
          ? res.snapshot.failedCount
          : state.failedCount;
        toastMsg = nextCount > 0 ? '重扫完成，仍有 ' + nextCount + ' 个异常' : '重扫完成，所有 Skill 正常';
        toastKind = 'ok';
      }

      if (res.snapshot && typeof res.snapshot === 'object') {
        window.__ag_set_skill_health(res.snapshot);
      }
      const tt = tooltipEl();
      if (tt && isTooltipOpen(tt)) {
        if (!hasAlert() && !lastUndo && !toastMsg) {
          hideTooltip();
        } else {
          renderTooltip(tt);
          if (ownerBadge && ownerBadge.isConnected) positionTooltip(ownerBadge, tt);
        }
      }
    };

    window.__ag_cleanup_skill_health = function () {
      clearTimers();
      if (badgeRefreshRaf) {
        try {
          if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(badgeRefreshRaf);
          else clearTimeout(badgeRefreshRaf);
        } catch (e) {}
        badgeRefreshRaf = 0;
      }
      if (undoTimer) {
        clearTimeout(undoTimer);
        undoTimer = null;
      }
      document.removeEventListener('click', onDocClick, true);
      document.removeEventListener('keydown', onDocKeydown, true);
      const tt = tooltipEl();
      if (tt) tt.remove();
      document.querySelectorAll('.' + BADGE_CLASS).forEach((el) => el.remove());
      window.__ag_has_skill_alert = null;
      window.__ag_sync_skill_badge = null;
      window.__ag_hide_skill_tooltip = null;
      window.__ag_set_ctx_health = null;
      window.__ag_set_skill_health = null;
      window.__ag_on_skill_action_result = null;
      window.__ag_cleanup_skill_health = null;
    };
  })();
