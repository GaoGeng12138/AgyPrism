  const DOCK_MAX_SLOT = 26;
  const TM_TURN_SEGS_CACHE = new WeakMap();
  const TM_TURN_INDEX_CACHE = new WeakMap();

  function tmFlowSpineLayout(items, padY, spineH, gap, minH) {
    const pos = items.filter((it) => it.val > 0);
    if (pos.length === 0) return {};
    const total = pos.reduce((acc, it) => acc + it.val, 0);
    const usable = spineH - gap * (pos.length - 1);
    const heights = pos.map((it) => Math.max(minH, (it.val / total) * usable));
    const excess = heights.reduce((acc, h) => acc + h, 0) - usable;
    if (excess > 0) {
      const flexPool = heights.reduce((acc, h) => acc + Math.max(0, h - minH), 0);
      if (flexPool > 0) {
        for (let i = 0; i < heights.length; i++) {
          if (heights[i] > minH) {
            heights[i] -= excess * ((heights[i] - minH) / flexPool);
          }
        }
      }
    }
    const map = {};
    let curY = padY;
    for (let i = 0; i < pos.length; i++) {
      const h = heights[i];
      map[pos[i].key] = { y1: curY, y2: curY + h, h };
      curY += h + gap;
    }
    return map;
  }

  function tmTurnSegmentsFromHistory(hist, curTurnIdx) {
    if (Array.isArray(hist)) {
      const cached = TM_TURN_SEGS_CACHE.get(hist);
      if (cached && cached.curTurnIdx === curTurnIdx) return cached.segs;
    }
    const out = [];
    for (let i = 0; i < hist.length; i++) {
      const t = tmNum(hist[i].turn);
      const prev = out.length > 0 ? out[out.length - 1] : null;
      if (prev && prev.turn === t) {
        prev.count++;
        prev.endIdx = i;
      } else {
        out.push({ turn: t, count: 1, startIdx: i, endIdx: i, isCur: curTurnIdx > 0 && t === curTurnIdx });
      }
    }
    if (Array.isArray(hist)) {
      TM_TURN_SEGS_CACHE.set(hist, { curTurnIdx, segs: out });
    }
    return out;
  }

  function tmHistoryTurnIndex(hist) {
    if (!Array.isArray(hist) || hist.length === 0) return null;
    const len = hist.length;
    let atSum = 0;
    for (let i = 0; i < len; i++) atSum += tmNum(hist[i].at);
    const last = hist[len - 1];
    const stamp = len + '|' + atSum + '|' + tmNum(last && last.turn) + '|' + tmNum(last && last.dur);
    const cached = TM_TURN_INDEX_CACHE.get(hist);
    if (cached && cached.stamp === stamp) return cached.map;
    const map = new Map();
    for (let i = 0; i < len; i++) {
      const c = hist[i];
      const t = tmNum(c.turn);
      let rec = map.get(t);
      if (!rec) {
        rec = {
          firstAt: 0,
          endAt: 0,
          calls: 0,
          cr: 0,
          fresh: 0,
          out: 0,
          think: 0,
          resp: 0,
          streamDur: 0,
          totDur: 0,
          lastCtx: 0,
          model: ''
        };
        map.set(t, rec);
      }
      const at = tmNum(c.at);
      if (at > 0) {
        if (rec.firstAt === 0) rec.firstAt = at;
        rec.endAt = at + Math.max(0, tmNum(c.dur)) * 1000;
      }
      rec.calls++;
      rec.cr += tmNum(c.cr);
      rec.fresh += tmCallFresh(c);
      rec.out += tmNum(c.out);
      rec.think += tmNum(c.think);
      rec.resp += tmNum(c.resp);
      rec.streamDur += tmNum(c.gen);
      rec.totDur += tmNum(c.dur);
      rec.lastCtx = tmNum(c.ctx);
      rec.model = c.model || '';
    }
    TM_TURN_INDEX_CACHE.set(hist, { stamp, map });
    return map;
  }

  function tmEstLabelWidth(text) {
    let w = 6;
    for (let i = 0; i < text.length; i++) {
      w += text.charCodeAt(i) > 127 ? 9.6 : 5.8;
    }
    return w;
  }

  function renderDockTurnAxis(view, meta) {
    const v = view || {};
    const m = meta || {};
    const hist = Array.isArray(v.history) ? v.history : [];
    const W = Math.max(120, tmNum(m.W) || 296);
    const x0 = tmNum(m.x0);
    const slot = tmNum(m.slot);
    const gap = tmNum(m.gap);
    if (hist.length === 0 || slot <= 0) return '';

    const curTurnIdx = tmNum(v.turn && v.turn.index);
    const segs = tmTurnSegmentsFromHistory(hist, curTurnIdx);
    if (segs.length === 0 || !segs.some((s) => s.turn > 0)) return '';

    const n = segs.length;
    const boxes = segs.map((s) => {
      const left = x0 + s.startIdx * slot;
      const right = x0 + (s.endIdx + 1) * slot - gap;
      const segW = Math.max(2, right - left);
      const full = s.turn > 0 ? '第' + s.turn + '轮' : '前置';
      const short = s.turn > 0 ? String(s.turn) : '';
      const fullW = tmEstLabelWidth(full);
      const label = fullW <= segW + 2 ? full : short;
      const lw = label ? tmEstLabelWidth(label) - 4 : 0;
      const cx = left + segW / 2;
      const lblL = Math.max(0, Math.min(W - lw, cx - lw / 2));
      return { s, left, segW, label, lw, lblL, lblR: lblL + lw, show: false };
    });

    const minGap = 5;
    let minPlacedL = Infinity;
    for (let i = n - 1; i >= 0; i--) {
      const b = boxes[i];
      if (!b.label) continue;
      if (b.lblR + minGap > minPlacedL) continue;
      b.show = true;
      if (b.lblL < minPlacedL) minPlacedL = b.lblL;
    }

    let segsHtml = '';
    let lblsHtml = '';
    for (let i = 0; i < n; i++) {
      const b = boxes[i];
      segsHtml +=
        '<div class="ag-dk-tseg' +
        (b.s.isCur ? ' is-cur' : '') +
        (b.show ? ' has-lbl' : '') +
        '" data-ag-turn="' +
        b.s.turn +
        '" style="left:' +
        b.left.toFixed(1) +
        'px;width:' +
        b.segW.toFixed(1) +
        'px"></div>';
      if (b.show) {
        lblsHtml +=
          '<span class="ag-dk-tlbl" data-turn="' +
          b.s.turn +
          '"' +
          (b.s.isCur ? ' data-cur="1"' : '') +
          ' style="left:' +
          (b.lblL + b.lw / 2).toFixed(1) +
          'px">' +
          b.label +
          '</span>';
      }
    }
    return segsHtml + (lblsHtml ? '<div class="ag-dk-tlbls" aria-hidden="true">' + lblsHtml + '</div>' : '');
  }

  function tmFlowDistHtml(scope, stats, errors, subLabel, barRadius, svgWidth) {
    const prompt = tmNum(stats.prompt);
    const cr = tmNum(stats.cr);
    const fresh = tmNum(stats.fresh);
    const out = tmNum(stats.out);
    const think = tmNum(stats.think);
    const resp = tmNum(stats.resp);
    const total = cr + fresh + think + resp;
    const emptyRx = typeof barRadius === 'number' && isFinite(barRadius) ? String(barRadius) : '2.5';

    const items = [
      { key: 'cache', label: '缓存读', val: cr, color: 'var(--ag-c-cache)', dotCls: 'ag-c-cache' },
      { key: 'fresh', label: '读', val: fresh, color: 'var(--ag-c-fresh)', dotCls: 'ag-c-fresh' },
      { key: 'think', label: '思考', val: think, color: 'var(--ag-c-think)', dotCls: 'ag-c-think' },
      { key: 'resp', label: '输出', val: resp, color: 'var(--ag-c-resp)', dotCls: 'ag-c-resp' }
    ];

    const svgW = typeof svgWidth === 'number' && isFinite(svgWidth) ? Math.max(36, Math.min(80, Math.round(svgWidth))) : 64;
    const svgH = 124;
    const rowCenters = [14, 46, 78, 110];
    const spineX = 1;
    const spineW = svgW <= 50 ? 7.5 : 9;
    const startX = spineX + spineW + 2;
    const endX = svgW - 3;
    const c1x = startX + (endX - startX) * 0.46;
    const c2x = startX + (endX - startX) * 0.54;
    const segMap = tmFlowSpineLayout(items, 2, 120, 2.5, 4);

    let svgBody = '';
    if (total <= 0) {
      svgBody = '<rect class="ag-dk-fempty" x="' + spineX + '" y="2" width="' + spineW + '" height="120" rx="' + emptyRx + '" ry="' + emptyRx + '"/>';
    } else {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const seg = segMap[it.key];
        if (!seg) continue;
        const rc = rowCenters[i];
        const rHalf = tmClamp(seg.h * 0.2, 1.3, 5.2);
        const ry1 = rc - rHalf;
        const ry2 = rc + rHalf;
        const path =
          'M ' +
          startX +
          ' ' +
          seg.y1.toFixed(1) +
          ' C ' +
          c1x.toFixed(1) +
          ' ' +
          seg.y1.toFixed(1) +
          ', ' +
          c2x.toFixed(1) +
          ' ' +
          ry1.toFixed(1) +
          ', ' +
          endX +
          ' ' +
          ry1.toFixed(1) +
          ' L ' +
          endX +
          ' ' +
          ry2.toFixed(1) +
          ' C ' +
          c2x.toFixed(1) +
          ' ' +
          ry2.toFixed(1) +
          ', ' +
          c1x.toFixed(1) +
          ' ' +
          seg.y2.toFixed(1) +
          ', ' +
          startX +
          ' ' +
          seg.y2.toFixed(1) +
          ' Z';
        svgBody +=
          '<g class="ag-dk-fband" data-ag-fkey="' +
          it.key +
          '">' +
          '<rect class="ag-dk-fspine" x="' +
          spineX +
          '" y="' +
          seg.y1.toFixed(1) +
          '" width="' +
          spineW +
          '" height="' +
          seg.h.toFixed(1) +
          '" rx="' +
          emptyRx +
          '" ry="' +
          emptyRx +
          '" fill="' +
          it.color +
          '"/>' +
          '<path class="ag-dk-frib" d="' +
          path +
          '" fill="' +
          it.color +
          '"/>' +
          '<circle class="ag-dk-fnode" cx="' +
          endX +
          '" cy="' +
          rc +
          '" r="2" fill="' +
          it.color +
          '"/>' +
          '</g>';
      }
    }

    const rowsHtml = items
      .map((it) => {
        const share = total > 0 ? (it.val / total) * 100 : 0;
        const shareText = it.val > 0 && share < 0.1 ? '<0.1%' : tmFmtPct(share);
        return (
          '<div class="ag-dk-frow' +
          (it.val <= 0 ? ' is-zero' : '') +
          '" data-ag-fkey="' +
          it.key +
          '">' +
          '<span class="ag-dk-fname"><i class="' +
          it.dotCls +
          '"></i><span class="ag-dk-fntxt">' +
          it.label +
          '</span></span>' +
          '<span class="ag-dk-fval"><b>' +
          tmUnitHtml(tmFmtTok(it.val)) +
          '</b><span class="ag-dk-fpct">' +
          shareText +
          '</span></span>' +
          '</div>'
        );
      })
      .join('');

    return (
      '<div class="ag-dk-flow" data-ag-flow-scope="' +
      scope +
      '">' +
      '<div class="ag-dk-fstage">' +
      '<svg class="ag-dk-fsvg" width="' +
      svgW +
      '" height="' +
      svgH +
      '" viewBox="0 0 ' +
      svgW +
      ' ' +
      svgH +
      '" aria-hidden="true">' +
      svgBody +
      '</svg>' +
      '<div class="ag-dk-frows">' +
      rowsHtml +
      '</div>' +
      '</div>' +
      '<div class="ag-dk-ffoot">' +
      '<div class="ag-dk-rio">' +
      '<span class="ag-dk-rv" title="输入"><i class="ag-dk-arr is-in" aria-hidden="true">↓</i><b>' +
      tmUnitHtml(tmFmtTok(prompt)) +
      '</b></span>' +
      '<span class="ag-dk-rv" title="输出"><i class="ag-dk-arr is-out" aria-hidden="true">↑</i><b>' +
      tmUnitHtml(tmFmtTok(out)) +
      '</b></span>' +
      '</div>' +
      '<div class="ag-dk-rmeta">' +
      (subLabel ? tmEsc(subLabel) + ' · ' : '') +
      tmFmtInt(stats.calls) +
      '次 · ' +
      tmFmtShortSec(stats.dur) +
      (errors > 0 ? ' · <span class="ag-dk-err">' + tmFmtInt(errors) + '败</span>' : '') +
      '</div>' +
      '</div>' +
      '</div>'
    );
  }

  const CTX_BREAKDOWN_CLS = {
    msg: 'ag-c-ctx-msg',
    mcp: 'ag-c-ctx-mcp',
    tools: 'ag-c-ctx-tools',
    sys: 'ag-c-ctx-sys',
    cfg: 'ag-c-ctx-cfg'
  };

  function tmCtxBreakdownBar(groups, bTotal, used, limit) {
    let html = '<div class="ag-mp-bar ag-dk-cbar">';
    if (bTotal > 0 && limit > 0) {
      const fillPct = tmClamp((used > 0 ? used : bTotal) / limit, 0, 1) * 100;
      const pos = [];
      for (let i = 0; i < groups.length; i++) {
        const g = groups[i];
        const tok = Math.max(0, tmNum(g && g.tokens));
        if (tok > 0) pos.push({ g, tok });
      }
      if (pos.length > 0 && fillPct > 0) {
        const posTotal = pos.reduce((acc, p) => acc + p.tok, 0);
        const denom = Math.max(bTotal, posTotal);
        const minW = Math.min(0.6, fillPct / pos.length);
        const widths = pos.map((p) => Math.max(minW, (p.tok / denom) * fillPct));
        const excess = widths.reduce((acc, w) => acc + w, 0) - fillPct;
        if (excess > 0) {
          const flexPool = widths.reduce((acc, w) => acc + Math.max(0, w - minW), 0);
          if (flexPool > 0) {
            for (let i = 0; i < widths.length; i++) {
              if (widths[i] > minW) {
                widths[i] -= excess * ((widths[i] - minW) / flexPool);
              }
            }
          }
        }
        let rem = fillPct;
        for (let i = 0; i < pos.length; i++) {
          const w = Math.max(0, Math.min(rem, Math.floor(widths[i] * 100 + 0.5) / 100));
          rem = Math.max(0, rem - w);
          const g = pos[i].g;
          const cls = CTX_BREAKDOWN_CLS[g.key] || 'ag-c-ctx-cfg';
          html +=
            '<i class="' +
            cls +
            '" data-ag-ctx-seg="' +
            tmEsc(g.key) +
            '" style="width:' +
            w.toFixed(2) +
            '%"></i>';
        }
      }
    }
    return html + '</div>';
  }

  function tmCtxBreakdownList(groups, bTotal, used, limit, expandedKey) {
    if (!groups.length || bTotal <= 0) return '';
    const scale = limit > 0 ? ((used > 0 ? used : bTotal) / limit) * 100 : 100;
    const rows = groups
      .map((g) => {
        const tok = Math.max(0, tmNum(g.tokens));
        if (tok <= 0) return '';
        const key = String(g.key || '');
        const cls = CTX_BREAKDOWN_CLS[key] || 'ag-c-ctx-cfg';
        const items = Array.isArray(g.items) ? g.items : [];
        const canExpand = Boolean(g.expandable && items.length > 0);
        const isOpen = canExpand && expandedKey === key;
        const pct = (tok / bTotal) * scale;
        const pctText = pct > 0 && pct < 0.1 ? '<0.1%' : tmFmtPct(pct);
        const tag = canExpand ? 'button' : 'div';
        const openAttrs = canExpand
          ? ' type="button" data-ag-ctx-toggle="' + tmEsc(key) + '" aria-expanded="' + (isOpen ? 'true' : 'false') + '"'
          : '';
        const countHtml =
          isOpen && tmNum(g.count) > 0
            ? '<span class="ag-dk-ccnt">' + tmFmtInt(g.count) + '</span>'
            : '';

        let subHtml = '';
        if (isOpen) {
          subHtml =
            '<div class="ag-dk-csub" data-ag-ctx-sub="' +
            tmEsc(key) +
            '">' +
            items
              .map((it) => {
                const cnt = tmNum(it.count) > 1 ? '<span class="ag-dk-cscnt"> (' + tmFmtInt(it.count) + ')</span>' : '';
                return (
                  '<div class="ag-dk-csrow">' +
                  '<span class="ag-dk-csname" title="' +
                  tmEsc(it.name) +
                  '">' +
                  tmEsc(it.name) +
                  cnt +
                  '</span>' +
                  '<span class="ag-dk-csval">' +
                  tmUnitHtml(tmFmtTok(it.tokens)) +
                  '</span>' +
                  '</div>'
                );
              })
              .join('') +
            '</div>';
        }

        return (
          '<div class="ag-dk-cgrp">' +
          '<' +
          tag +
          openAttrs +
          ' class="ag-dk-crow' +
          (canExpand ? ' is-exp' : '') +
          (isOpen ? ' is-open' : '') +
          '" data-ag-ctx-key="' +
          tmEsc(key) +
          '">' +
          '<span class="ag-dk-cleft"><i class="ag-dk-csq ' +
          cls +
          '"></i><span class="ag-dk-cname">' +
          tmEsc(g.label) +
          '</span>' +
          countHtml +
          '</span>' +
          '<span class="ag-dk-cright"><span class="ag-dk-ctok">' +
          tmUnitHtml(tmFmtTok(tok)) +
          '</span><span class="ag-dk-cshare">' +
          pctText +
          '</span></span>' +
          '</' +
          tag +
          '>' +
          subHtml +
          '</div>'
        );
      })
      .join('');
    return '<div class="ag-dk-cbreak">' + rows + '</div>';
  }

  function renderDockPinChip(view, pinnedIdx) {
    const hist = Array.isArray(view && view.history) ? view.history : [];
    const idx = typeof pinnedIdx === 'number' && pinnedIdx >= 0 && pinnedIdx < hist.length ? pinnedIdx : -1;
    return idx >= 0
      ? '<button type="button" class="ag-dk-pin" data-ag-unpin="1" title="取消锁定">#' + tmFmtInt(hist[idx].n) + ' ×</button>'
      : '';
  }

  function tmCtxSlimDoctorHtml(tips, health) {
    const list = Array.isArray(tips) ? tips.filter((t) => t && t.title) : [];
    const missDetail = health && health.cacheMissDetail ? String(health.cacheMissDetail) : '';
    if (list.length === 0 && !missDetail) return '';
    let html = '<div class="ag-dk-slim">';
    html += '<div class="ag-dk-slim-hd">上下文瘦身诊断</div>';
    if (missDetail) {
      html +=
        '<div class="ag-dk-slim-item is-cache"><span class="ag-dk-slim-tag">缓存归因</span>' +
        '<span class="ag-dk-slim-txt">' +
        tmEsc(missDetail) +
        '</span></div>';
    }
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      html +=
        '<div class="ag-dk-slim-item" data-kind="' +
        tmEsc(it.kind || 'tip') +
        '"><span class="ag-dk-slim-tag">' +
        tmEsc(it.title) +
        '</span><span class="ag-dk-slim-txt">' +
        tmEsc(it.detail || '') +
        '</span></div>';
    }
    return html + '</div>';
  }

  function renderDockCtxSectionInner(view, ctxExpanded) {
    const v = view || {};
    const ctx = v.ctx || {};
    const limit = tmNum(ctx.limit);
    const marks =
      limit > 0
        ? '<i class="ag-dk-tick" style="left:75%"></i><i class="ag-dk-tick" style="left:90%"></i>'
        : '';
    const breakdown = !ctx.compacted && Array.isArray(ctx.breakdown) ? ctx.breakdown.filter((g) => g && tmNum(g.tokens) > 0) : [];
    const breakdownTotal = tmNum(ctx.breakdownTotal) || breakdown.reduce((a, g) => a + Math.max(0, tmNum(g.tokens)), 0);
    const expanded = typeof ctxExpanded === 'string' ? ctxExpanded : '';
    const ctxBarHtml =
      breakdown.length > 0
        ? tmCtxBreakdownBar(breakdown, breakdownTotal, tmNum(ctx.used), limit)
        : tmStackBar(
            ctx.compacted ? [['ag-c-compacted', ctx.used]] : [['ag-c-cache', ctx.cached], ['ag-c-fresh', ctx.fresh]],
            limit,
            'ag-dk-cbar'
          );
    const ctxNoteHtml =
      ctx.compacting || ctx.compacted
        ? '<div class="ag-dk-cquiet"><span class="is-cp">' +
          tmEsc(ctx.compacting ? '正在压缩上下文…' : '已压缩（当前为预估占用，下次对话后精确校准）') +
          '</span></div>'
        : '';
    return (
      '<div class="ag-dk-chero">' +
      '<div class="ag-dk-chead">' +
      '<span class="ag-dk-t">' +
      (ctx.compacted ? '上下文（预估）' : '上下文已用') +
      '</span>' +
      (ctx.compacted
        ? '<div class="ag-dk-cpct is-cp">已压缩 · ' + tmUnitHtml(tmFmtPct(ctx.pct)) + '</div>'
        : '<div class="ag-dk-cpct">' + tmUnitHtml(tmFmtPct(ctx.pct)) + '</div>') +
      '</div>' +
      '<div class="ag-dk-cratio" data-ag-tip="ctx-limit"><b>' +
      tmUnitHtml(tmFmtTok(ctx.used)) +
      '</b> / ' +
      tmUnitHtml(tmFmtTok(limit)) +
      '</div></div>' +
      '<div class="ag-dk-bwrap" data-ag-tip="ctx-bar">' +
      ctxBarHtml +
      marks +
      '</div>' +
      ctxNoteHtml +
      tmCtxBreakdownList(breakdown, breakdownTotal, tmNum(ctx.used), limit, expanded) +
      tmCtxSlimDoctorHtml(ctx.slimTips, v.health)
    );
  }

  function renderDockDistSectionInner(view, distScope, barRadius, flowSvgW) {
    const v = view || {};
    const turn = v.turn || {};
    const sess = v.session || {};
    const scope = distScope === 'turn' ? 'turn' : 'session';
    const turnFresh = tmNum(turn.in);
    const turnCr = tmNum(turn.cr);
    const turnStats = {
      prompt: turnFresh + turnCr,
      cr: turnCr,
      fresh: turnFresh,
      hit: tmNum(turn.hit),
      out: tmNum(turn.out),
      think: tmNum(turn.think),
      resp: tmNum(turn.resp),
      calls: tmNum(turn.calls),
      dur: tmNum(turn.dur)
    };
    const sessFresh = tmNum(sess.in) + tmNum(sess.cw);
    const sessStats = {
      prompt: tmNum(sess.prompt) || sessFresh + tmNum(sess.cr),
      cr: tmNum(sess.cr),
      fresh: sessFresh,
      hit: tmNum(sess.hit),
      out: tmNum(sess.out),
      think: tmNum(sess.think),
      resp: tmNum(sess.resp),
      calls: tmNum(sess.calls),
      dur: tmNum(sess.dur)
    };
    const turnSub = turn.index > 0 ? '第' + turn.index + '轮' : '';
    const sessSub = sess.turns > 0 ? sess.turns + '轮' : '';
    const activeStats = scope === 'turn' ? turnStats : sessStats;
    const activeSub = scope === 'turn' ? turnSub : sessSub;
    const activeErrors = scope === 'turn' ? 0 : tmNum(sess.errors);
    const activeTotal = tmNum(activeStats.cr) + tmNum(activeStats.fresh) + tmNum(activeStats.think) + tmNum(activeStats.resp);
    const activeHit = tmNum(activeStats.prompt) > 0 ? (tmNum(activeStats.cr) / tmNum(activeStats.prompt)) * 100 : tmNum(activeStats.hit);
    const activeBadgeCls = activeHit >= 85 ? ' is-good' : tmNum(activeStats.prompt) > 0 && activeHit < 30 ? ' is-warn' : '';
    return (
      '<div class="ag-dk-hd ag-dk-dist-hd"><span class="ag-dk-dist-sum">' +
      '<span class="ag-dk-t">累计</span>' +
      '<b class="ag-dk-dtot">' +
      tmUnitHtml(tmFmtTok(activeTotal)) +
      '</b>' +
      '<span class="ag-dk-fbadge' +
      activeBadgeCls +
      '">缓存 <b>' +
      tmUnitHtml(tmFmtPct(activeHit)) +
      '</b></span>' +
      '</span><div class="ag-dk-pills" data-ag-distscope="1">' +
      '<button type="button" data-scope="turn"' +
      (scope === 'turn' ? ' class="is-active"' : '') +
      '>本轮</button>' +
      '<button type="button" data-scope="session"' +
      (scope === 'session' ? ' class="is-active"' : '') +
      '>整场</button>' +
      '</div></div>' +
      tmFlowDistHtml(scope, activeStats, activeErrors, activeSub, barRadius, flowSvgW)
    );
  }

  function tmNormBarMode(mode) {
    return mode === 'hit' || mode === 'ctx' || mode === 'dur' || mode === 'out' ? mode : 'hit';
  }

  // Monotone cubic Hermite spline keeps smooth transitions strictly bounded within each segment's min/max.
  function tmMonotonePath(pts) {
    const m = pts.length;
    if (m === 0) return '';
    if (m === 1) return 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1);
    if (m === 2) {
      return 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1) + 'L' + pts[1][0].toFixed(1) + ' ' + pts[1][1].toFixed(1);
    }
    const dx = new Array(m - 1);
    const s = new Array(m - 1);
    for (let i = 0; i < m - 1; i++) {
      dx[i] = pts[i + 1][0] - pts[i][0];
      s[i] = dx[i] > 0 ? (pts[i + 1][1] - pts[i][1]) / dx[i] : 0;
    }
    const t = new Array(m);
    t[0] = s[0];
    t[m - 1] = s[m - 2];
    for (let i = 1; i < m - 1; i++) {
      if (s[i - 1] * s[i] <= 0) {
        t[i] = 0;
      } else {
        t[i] = (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / s[i - 1] + (dx[i] + 2 * dx[i - 1]) / s[i]);
      }
    }
    for (let i = 0; i < m - 1; i++) {
      if (s[i] === 0) {
        t[i] = 0;
        t[i + 1] = 0;
      } else {
        const a = t[i] / s[i];
        const b = t[i + 1] / s[i];
        const h = Math.hypot(a, b);
        if (h > 3) {
          const k = 3 / h;
          t[i] = k * a * s[i];
          t[i + 1] = k * b * s[i];
        }
      }
    }
    let d = 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1);
    for (let i = 0; i < m - 1; i++) {
      const step = dx[i] / 3;
      const c1x = pts[i][0] + step;
      const c1y = pts[i][1] + t[i] * step;
      const c2x = pts[i + 1][0] - step;
      const c2y = pts[i + 1][1] - t[i + 1] * step;
      d +=
        'C' +
        c1x.toFixed(1) +
        ' ' +
        c1y.toFixed(1) +
        ' ' +
        c2x.toFixed(1) +
        ' ' +
        c2y.toFixed(1) +
        ' ' +
        pts[i + 1][0].toFixed(1) +
        ' ' +
        pts[i + 1][1].toFixed(1);
    }
    return d;
  }

  function renderDockBody(view, state) {
    const v = view || {};
    const st = state || {};
    const ctx = v.ctx || {};
    const turn = v.turn || {};
    const hist = Array.isArray(v.history) ? v.history : [];
    const level = tmLevel(ctx);
    const barMode = tmNormBarMode(st.barMode);
    const distScope = st.distScope === 'turn' ? 'turn' : 'session';
    const pinChip = renderDockPinChip(v, st.pinnedIdx);

    const turnSegs = tmTurnSegmentsFromHistory(hist, tmNum(turn.index));
    const hasTurnAxis = turnSegs.length > 0 && turnSegs.some((s) => s.turn > 0);
    const turnAxisHtml = hasTurnAxis
      ? '<div class="ag-dk-taxis-wrap" id="ag-dock-taxis-wrap"><div class="ag-dk-taxis" id="ag-dock-turn-axis" data-ag-taxis="1"></div></div>'
      : '';

    return (
      '<section class="ag-dk-sec ag-dk-sec-ctx" data-ag-sec="ctx" data-level="' +
      level +
      '">' +
      renderDockCtxSectionInner(v, st.ctxExpanded) +
      '</section>' +
      '<section class="ag-dk-sec ag-dk-sec-tl" data-ag-sec="timeline">' +
      '<div class="ag-dk-hd"><span class="ag-dk-twrap"><span class="ag-dk-t">步进时间线</span>' +
      pinChip +
      '</span><div class="ag-dk-pills" data-ag-barmode="1">' +
      '<button type="button" data-mode="hit"' +
      (barMode === 'hit' ? ' class="is-active"' : '') +
      '>缓存</button>' +
      '<button type="button" data-mode="ctx"' +
      (barMode === 'ctx' ? ' class="is-active"' : '') +
      '>上下文</button>' +
      '<button type="button" data-mode="dur"' +
      (barMode === 'dur' ? ' class="is-active"' : '') +
      '>时间</button>' +
      '<button type="button" data-mode="out"' +
      (barMode === 'out' ? ' class="is-active"' : '') +
      '>输出</button>' +
      '</div></div>' +
      '<div class="ag-dk-tlwrap">' +
      '<div class="ag-dk-tlscroll" id="ag-dock-tl-scroll">' +
      '<div class="ag-dk-cbox" id="ag-dock-chart-box"></div>' +
      '</div>' +
      '</div>' +
      '<div class="ag-dk-tlbar" id="ag-dock-tl-bar" hidden><i class="ag-dk-tlthumb"></i></div>' +
      turnAxisHtml +
      '</section>' +
      '<section class="ag-dk-sec ag-dk-sec-dist" data-ag-sec="dist">' +
      renderDockDistSectionInner(v, distScope, st.barRadius, st.flowSvgW) +
      '</section>'
    );
  }

  function renderDockUnifiedChart(view, opts) {
    const v = view || {};
    const o = opts || {};
    const hist = Array.isArray(v.history) ? v.history : [];
    const n = hist.length;
    const W = Math.max(120, Math.round(tmNum(o.width) || 296));
    const H = Math.max(52, Math.round(tmNum(o.height) || 140));
    const top = 6;
    const mode = tmNormBarMode(o.barMode);
    const isCtx = mode === 'ctx';
    if (n === 0) {
      return {
        html: '<div class="ag-dk-empty">暂无调用记录</div>',
        meta: { W, H, top, x0: 0, slot: 0, bw: 0, limit: 1 }
      };
    }

    const ctx = v.ctx || {};
    const sess = v.session || {};
    const realLimit = tmNum(ctx.limit);
    let limit = Math.max(realLimit, 1);
    for (let i = 0; i < n; i++) {
      const cv = tmNum(hist[i].ctx);
      if (cv > limit) limit = cv;
    }
    const barRx = typeof o.barRadius === 'number' && isFinite(o.barRadius) ? String(o.barRadius) : '1.2';
    const barRxAttr = '" rx="' + barRx + '" ry="' + barRx + '"/>';
    const slot = Math.min(DOCK_MAX_SLOT, W / n);
    const gap = slot >= 24 ? Math.min(8, slot * 0.14) : slot >= 8 ? 2.2 : 1.2;
    const bw = Math.max(2, slot - gap);
    const x0 = W - slot * n;
    const cxOf = (i) => x0 + i * slot + bw / 2;
    const ctxY = (val) => top + (H - top - 5) * (1 - tmClamp(tmNum(val) / limit, 0, 1));
    const level = tmLevel(ctx);

    let turnSeps = '';
    for (let i = 1; i < n; i++) {
      if (hist[i].turn !== hist[i - 1].turn) {
        const sx = (x0 + i * slot - gap / 2).toFixed(1);
        turnSeps += '<line class="ag-u-tsep" x1="' + sx + '" y1="' + top + '" x2="' + sx + '" y2="' + (H - 1) + '"/>';
      }
    }

    const curTurn = tmNum(v.turn && v.turn.index);
    const hoverIdx = typeof o.hoverIdx === 'number' ? o.hoverIdx : -1;
    const pinnedIdx = typeof o.pinnedIdx === 'number' ? o.pinnedIdx : -1;
    const activeIdx = hoverIdx >= 0 && hoverIdx < n ? hoverIdx : pinnedIdx >= 0 && pinnedIdx < n ? pinnedIdx : -1;

    if (mode === 'hit') {
      const hitY = (pct) => top + (H - top - 5) * (1 - tmClamp(tmNum(pct) / 100, 0, 1));
      const ptY = new Array(n);
      const runs = [];
      let curRun = [];
      let missDots = '';
      let hitGroups = '';
      for (let i = 0; i < n; i++) {
        const c = hist[i];
        const x = x0 + i * slot;
        const px = cxOf(i);
        const stepPrompt = tmNum(c.cr) + tmCallFresh(c);
        if (stepPrompt > 0) {
          const hit = tmClamp(tmNum(c.hit), 0, 100);
          const py = hitY(hit);
          const isMiss = hit < 20;
          ptY[i] = py;
          curRun.push([px, py, isMiss]);
          if (isMiss) {
            missDots += '<circle class="ag-u-miss" cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="2.6"/>';
          }
        } else {
          ptY[i] = null;
          if (curRun.length > 0) {
            runs.push(curRun);
            curRun = [];
          }
        }
        hitGroups +=
          '<g class="ag-u-bar' +
          (activeIdx === i ? ' is-hl' : '') +
          '" data-i="' +
          i +
          '"><rect class="ag-u-hit" x="' +
          x.toFixed(1) +
          '" y="0" width="' +
          slot.toFixed(1) +
          '" height="' +
          H +
          '"/></g>';
      }
      if (curRun.length > 0) runs.push(curRun);

      let areas = '';
      let lines = '';
      let singles = '';
      for (let r = 0; r < runs.length; r++) {
        const seg = runs[r];
        if (seg.length >= 2) {
          const d = tmMonotonePath(seg);
          lines += '<path class="ag-u-line" d="' + d + '"/>';
          areas +=
            '<path class="ag-u-area" d="' +
            d +
            'L' +
            seg[seg.length - 1][0].toFixed(1) +
            ' ' +
            (H - 1) +
            'L' +
            seg[0][0].toFixed(1) +
            ' ' +
            (H - 1) +
            'Z"/>';
        } else if (seg.length === 1 && !seg[0][2]) {
          singles += '<circle class="ag-u-single" cx="' + seg[0][0].toFixed(1) + '" cy="' + seg[0][1].toFixed(1) + '" r="3"/>';
        }
      }

      const activeX = activeIdx >= 0 ? cxOf(activeIdx) : 0;
      const activeY = activeIdx >= 0 ? ptY[activeIdx] : null;
      const dotStyle = activeIdx >= 0 && activeY === null ? ' style="display:none"' : '';
      const html =
        '<svg class="ag-u-svg' +
        (activeIdx >= 0 ? ' is-active' : '') +
        '" data-ag-unified="1" data-mode="hit" data-level="' +
        level +
        '" viewBox="0 0 ' +
        W +
        ' ' +
        H +
        '" aria-hidden="true">' +
        '<line class="ag-u-grid" x1="0" y1="' + top + '" x2="' + W + '" y2="' + top + '"/>' +
        turnSeps +
        areas +
        lines +
        singles +
        missDots +
        hitGroups +
        '<line class="ag-u-guide" x1="' + activeX.toFixed(1) + '" y1="' + top + '" x2="' + activeX.toFixed(1) + '" y2="' + (H - 1) + '"/>' +
        '<circle class="ag-u-dot" cx="' + activeX.toFixed(1) + '" cy="' + (activeY !== null ? activeY.toFixed(1) : '0') + '" r="3.2"' + dotStyle + '/>' +
        '<line class="ag-u-grid" x1="0" y1="' + (H - 0.5) + '" x2="' + W + '" y2="' + (H - 0.5) + '"/>' +
        '</svg>';
      return { html, meta: { W, H, top, x0, slot, bw, gap, limit, mode, ptY } };
    }

    if (isCtx) {
      const pts = new Array(n);
      const ptY = new Array(n);
      let line = '';
      let cpDots = '';
      let hitGroups = '';
      for (let i = 0; i < n; i++) {
        const px = cxOf(i);
        const py = ctxY(hist[i].ctx);
        pts[i] = [px, py];
        ptY[i] = py;
        line += (i ? 'L' : 'M') + px.toFixed(1) + ' ' + py.toFixed(1);
        if (hist[i].cp) {
          cpDots += '<circle class="ag-u-cp" cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="2.8"/>';
        }
        const x = x0 + i * slot;
        hitGroups +=
          '<g class="ag-u-bar' +
          (activeIdx === i ? ' is-hl' : '') +
          '" data-i="' +
          i +
          '"><rect class="ag-u-hit" x="' +
          x.toFixed(1) +
          '" y="0" width="' +
          slot.toFixed(1) +
          '" height="' +
          H +
          '"/></g>';
      }
      const area =
        n >= 2 ? line + 'L' + pts[n - 1][0].toFixed(1) + ' ' + (H - 1) + 'L' + pts[0][0].toFixed(1) + ' ' + (H - 1) + 'Z' : '';
      const warnY = realLimit > 0 ? ctxY(realLimit * 0.75) : ctxY(limit * 0.75);
      // Snap horizontal threshold line to a half-pixel row so 1px strokes stay crisp across DPI scales.
      const warnLineY = Math.max(top + 0.5, Math.min(H - 2.5, Math.round(warnY) + 0.5));
      const activePt = activeIdx >= 0 ? pts[activeIdx] : [0, 0];
      const html =
        '<svg class="ag-u-svg' +
        (activeIdx >= 0 ? ' is-active' : '') +
        '" data-ag-unified="1" data-mode="ctx" data-level="' +
        level +
        '" viewBox="0 0 ' +
        W +
        ' ' +
        H +
        '" aria-hidden="true">' +
        '<line class="ag-u-grid" x1="0" y1="' + top + '" x2="' + W + '" y2="' + top + '"/>' +
        turnSeps +
        (n >= 2 ? '<path class="ag-u-area" d="' + area + '"/>' : '') +
        '<line class="ag-u-warn" x1="0" y1="' + warnLineY.toFixed(1) + '" x2="' + W + '" y2="' + warnLineY.toFixed(1) + '"/>' +
        (n >= 2
          ? '<path class="ag-u-line" d="' + line + '"/>'
          : '<circle class="ag-u-single" cx="' + pts[0][0].toFixed(1) + '" cy="' + pts[0][1].toFixed(1) + '" r="3"/>') +
        cpDots +
        hitGroups +
        '<line class="ag-u-guide" x1="' + activePt[0].toFixed(1) + '" y1="' + top + '" x2="' + activePt[0].toFixed(1) + '" y2="' + (H - 1) + '"/>' +
        '<circle class="ag-u-dot" cx="' + activePt[0].toFixed(1) + '" cy="' + activePt[1].toFixed(1) + '" r="3.2"/>' +
        '<line class="ag-u-grid" x1="0" y1="' + (H - 0.5) + '" x2="' + W + '" y2="' + (H - 0.5) + '"/>' +
        '</svg>';
      return { html, meta: { W, H, top, x0, slot, bw, gap, limit, mode, ptY, warnY } };
    }

    const maxBarH = H - top - 2;
    let cap = 100;
    if (mode === 'dur') {
      const vals = new Array(n);
      for (let i = 0; i < n; i++) {
        vals[i] = Math.max(0, tmNum(hist[i].ttft)) + Math.max(0, tmNum(hist[i].gen));
      }
      vals.sort((a, b) => a - b);
      const p90 = vals[Math.min(n - 1, Math.floor(n * 0.9))] || 1;
      const max = vals[n - 1] || 1;
      cap = Math.max(0.001, max > p90 * 2.1 && p90 > 0 ? p90 * 2.1 : max);
    } else if (mode === 'out') {
      cap = 100;
      for (let i = 0; i < n; i++) {
        const ov = tmNum(hist[i].out);
        if (ov > cap) cap = ov;
      }
    }

    let bars = '';
    for (let i = 0; i < n; i++) {
      const c = hist[i];
      const x = x0 + i * slot;
      const old = curTurn > 0 && c.turn !== curTurn;
      const hl = activeIdx === i;
      let inner = '<rect class="ag-u-hit" x="' + x.toFixed(1) + '" y="0" width="' + slot.toFixed(1) + '" height="' + H + '"/>';
      if (mode === 'dur') {
        const wait = Math.max(0, tmNum(c.ttft));
        const gen = Math.max(0, tmNum(c.gen));
        const tot = wait + gen;
        if (tot <= 0) {
          inner += '<rect class="ag-f-empty" x="' + x.toFixed(1) + '" y="' + (H - 1 - 2.5).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="2.5' + barRxAttr;
        } else {
          const h = Math.max(2.5, (Math.min(tot, cap) / cap) * maxBarH);
          const genH = h * (gen / tot);
          const waitH = h - genH;
          const hasGen = genH > 0.4;
          const hasWait = waitH > 0.4;
          if (hasGen) {
            const gh = hasWait ? genH : h;
            inner += '<rect class="ag-f-resp" x="' + x.toFixed(1) + '" y="' + (H - 1 - gh).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + gh.toFixed(1) + barRxAttr;
          }
          if (hasWait) {
            const wCls = tmIsSlowTtft(wait, sess.ttftMed) ? 'ag-f-warn' : 'ag-f-wait';
            const gapPx = hasGen ? (waitH > 1.9 ? 0.9 : Math.max(0, waitH - 1)) : 0;
            const wh = hasGen ? Math.max(0.4, waitH - gapPx) : h;
            const wy = hasGen ? H - 1 - genH - waitH : H - 1 - h;
            inner += '<rect class="' + wCls + '" x="' + x.toFixed(1) + '" y="' + wy.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + wh.toFixed(1) + barRxAttr;
          }
        }
      } else {
        const out = Math.max(0, tmNum(c.out));
        if (out <= 0) {
          inner += '<rect class="ag-f-empty" x="' + x.toFixed(1) + '" y="' + (H - 1 - 2.5).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="2.5' + barRxAttr;
        } else {
          const resp = Math.max(0, tmNum(c.resp));
          const h = Math.max(2.5, (out / cap) * maxBarH);
          const respH = h * tmClamp(resp / out, 0, 1);
          const thinkH = h - respH;
          const hasResp = respH > 0.4;
          const hasThink = thinkH > 0.4;
          if (hasResp) {
            const rh = hasThink ? respH : h;
            inner += '<rect class="ag-f-resp" x="' + x.toFixed(1) + '" y="' + (H - 1 - rh).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + rh.toFixed(1) + barRxAttr;
          }
          if (hasThink) {
            const gapPx = hasResp ? (thinkH > 1.9 ? 0.9 : Math.max(0, thinkH - 1)) : 0;
            const th = hasResp ? Math.max(0.4, thinkH - gapPx) : h;
            const ty = hasResp ? H - 1 - respH - thinkH : H - 1 - h;
            inner += '<rect class="ag-f-think" x="' + x.toFixed(1) + '" y="' + ty.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + th.toFixed(1) + barRxAttr;
          }
        }
      }
      bars += '<g class="ag-u-bar' + (old ? ' is-old' : '') + (hl ? ' is-hl' : '') + '" data-i="' + i + '">' + inner + '</g>';
    }

    const activeX = activeIdx >= 0 ? cxOf(activeIdx) : 0;
    const html =
      '<svg class="ag-u-svg' +
      (activeIdx >= 0 ? ' is-active' : '') +
      '" data-ag-unified="1" data-mode="' +
      mode +
      '" data-level="' +
      level +
      '" viewBox="0 0 ' +
      W +
      ' ' +
      H +
      '" aria-hidden="true">' +
      '<line class="ag-u-grid" x1="0" y1="' + top + '" x2="' + W + '" y2="' + top + '"/>' +
      turnSeps +
      '<line class="ag-u-guide" x1="' + activeX.toFixed(1) + '" y1="' + top + '" x2="' + activeX.toFixed(1) + '" y2="' + (H - 1) + '"/>' +
      bars +
      '<line class="ag-u-grid" x1="0" y1="' + (H - 0.5) + '" x2="' + W + '" y2="' + (H - 0.5) + '"/>' +
      '</svg>';

    return { html, meta: { W, H, top, x0, slot, bw, gap, limit, mode } };
  }

  function tmHoverRow(labelHtml, valHtml, extraCls) {
    return (
      '<div class="ag-hc-row' +
      (extraCls ? ' ' + extraCls : '') +
      '"><span>' +
      labelHtml +
      '</span><b>' +
      valHtml +
      '</b></div>'
    );
  }

  function tmHoverDot(cls) {
    return '<i class="ag-hc-dot ' + cls + '"></i>';
  }

  function tmHitClass(prompt, hit) {
    if (!(tmNum(prompt) > 0)) return '';
    const h = tmNum(hit);
    return h >= 85 ? 'is-good' : h < 30 ? 'is-warn' : '';
  }

  function renderDockStepHover(view, idx, isPinned) {
    const v = view || {};
    const hist = Array.isArray(v.history) ? v.history : [];
    const c = idx >= 0 && idx < hist.length ? hist[idx] : null;
    if (!c) return '';
    const sess = v.session || {};
    const limit = tmNum(v.ctx && v.ctx.limit);
    const slow = tmIsSlowTtft(c.ttft, sess.ttftMed);
    const ctxPct = limit > 0 ? (tmNum(c.ctx) / limit) * 100 : 0;
    const e2e = tmCallE2eTps(c);
    const fresh = tmCallFresh(c);
    const stepPrompt = tmNum(c.cr) + fresh;
    const hitCls = stepPrompt > 0 ? (c.hit >= 85 ? 'is-good' : c.hit < 20 ? 'is-warn' : '') : '';
    const prev = idx > 0 ? hist[idx - 1] : null;
    let missWhy = '';
    if (tmNum(c.ctx) > 0 && tmNum(c.cr) <= 0) {
      if (tmNum(c.n) <= 1) missWhy = '首次调用，还没有可复用的缓存';
      else if (prev && prev.model && c.model && prev.model !== c.model) missWhy = '换了模型，缓存不能跨模型复用';
      else missWhy = '服务端没接上缓存（空闲较久、缓存被回收等），整段重新读入';
    }

    return (
      '<div class="ag-hc-hd"><span class="ag-hc-title">#' +
      tmFmtInt(c.n) +
      (c.turn > 0 ? ' · 第' + c.turn + '轮' : '') +
      (slow ? '<span class="ag-hc-tag is-warn">慢</span>' : '') +
      (c.cp ? '<span class="ag-hc-tag is-cp">压缩后</span>' : '') +
      '</span><span class="ag-hc-sub">' +
      tmFmtSec(c.dur) +
      '</span></div>' +
      tmWaterfallBar(c, 'ag-hc-wf') +
      '<div class="ag-hc-grid">' +
      (tmNum(c.at) > 0 ? tmHoverRow('时间', tmFmtTime(c.at)) : '') +
      (c.model ? tmHoverRow('模型', '<span class="ag-hc-trunc" title="' + tmEsc(c.model) + '">' + tmEsc(c.model) + '</span>') : '') +
      tmHoverRow(tmHoverDot('ag-c-wait') + '首字 / 生成', '<span class="' + (slow ? 'is-warn' : '') + '">' + tmFmtSec(c.ttft) + '</span><u>/ ' + tmFmtSec(c.gen) + '</u>') +
      tmHoverRow('流式 / 端到端', tmFmtTps(c.tps) + '/s<u>/ ' + tmFmtTps(e2e) + '/s</u>') +
      tmHoverRow('上下文', tmFmtTok(c.ctx) + (limit > 0 ? '<u>' + tmFmtPct(ctxPct) + '</u>' : '')) +
      '<div class="ag-hc-div"></div>' +
      tmHoverRow(tmHoverDot('ag-c-cache') + '缓存读', '<span class="' + hitCls + '">' + tmFmtTok(c.cr) + '</span><u>' + tmFmtPct(c.hit) + '</u>') +
      tmHoverRow(tmHoverDot('ag-c-fresh') + '读', tmFmtTok(fresh)) +
      tmHoverRow(tmHoverDot('ag-c-think') + '思考 / ' + tmHoverDot('ag-c-resp') + '输出', tmFmtTok(c.think) + '<u>/ ' + tmFmtTok(c.resp) + '</u>') +
      (missWhy ? '<div class="ag-hc-note is-warn">未命中：' + tmEsc(missWhy) + '</div>' : '') +
      '</div>' +
      '<div class="ag-hc-hint">' +
      (isPinned ? '已锁定 · 方向键切换 · 再次点击解除' : '点击锁定 · 方向键逐帧切换') +
      '</div>'
    );
  }

  function tmResolveTurnSummary(view, turns, turnIdx) {
    const histIdx = tmHistoryTurnIndex(view && view.history);
    const histRec = histIdx ? histIdx.get(turnIdx) : null;
    const list = Array.isArray(turns) ? turns : [];
    for (let i = list.length - 1; i >= 0; i--) {
      if (tmNum(list[i].turnIndex) === turnIdx) {
        const t = list[i];
        const fresh = tmNum(t.inTok) + tmNum(t.cacheWrite);
        const cr = tmNum(t.cacheRead);
        const prompt = tmNum(t.promptTok) || fresh + cr;
        return {
          turnIndex: turnIdx,
          startedMs: tmNum(t.startedMs) || (histRec ? histRec.firstAt : 0),
          endedMs: histRec ? histRec.endAt : 0,
          calls: tmNum(t.steps),
          model: t.model || '',
          prompt,
          cr,
          fresh,
          hit: prompt > 0 ? (cr / prompt) * 100 : 0,
          out: tmNum(t.outTok),
          think: tmNum(t.thinkTok),
          resp: tmNum(t.respTok),
          streamDur: tmNum(t.streamDur),
          totDur: tmNum(t.totDur),
          tps: tmNum(t.tps),
          e2eTps: tmNum(t.e2eTps),
          lastCtx: tmNum(t.lastCtx),
          ctxPct: tmNum(t.ctxPct)
        };
      }
    }
    if (!histRec || histRec.calls === 0) return null;
    const prompt = histRec.cr + histRec.fresh;
    const limit = tmNum(view && view.ctx && view.ctx.limit);
    return {
      turnIndex: turnIdx,
      startedMs: histRec.firstAt,
      endedMs: histRec.endAt,
      calls: histRec.calls,
      model: histRec.model,
      prompt,
      cr: histRec.cr,
      fresh: histRec.fresh,
      hit: prompt > 0 ? (histRec.cr / prompt) * 100 : 0,
      out: histRec.out,
      think: histRec.think,
      resp: histRec.resp,
      streamDur: histRec.streamDur,
      totDur: histRec.totDur,
      tps: histRec.streamDur > 0 ? histRec.out / histRec.streamDur : 0,
      e2eTps: histRec.totDur > 0 ? histRec.out / histRec.totDur : 0,
      lastCtx: histRec.lastCtx,
      ctxPct: limit > 0 ? (histRec.lastCtx / limit) * 100 : 0
    };
  }

  function renderDockTurnHover(view, turns, turnIdx) {
    const t = tmResolveTurnSummary(view, turns, turnIdx);
    if (!t) return '';
    const freshPct = t.prompt > 0 ? tmClamp((t.fresh / t.prompt) * 100, 0, 100) : 0;
    const thinkPct = t.out > 0 ? tmClamp((t.think / t.out) * 100, 0, 100) : 0;
    const respPct = t.out > 0 ? tmClamp((t.resp / t.out) * 100, 0, 100) : 0;
    const hitCls = tmHitClass(t.prompt, t.hit);
    return (
      '<div class="ag-hc-hd"><span class="ag-hc-title">' +
      (t.turnIndex > 0 ? '第 ' + t.turnIndex + ' 轮' : '前置调用') +
      '</span><span class="ag-hc-sub">' +
      tmFmtInt(t.calls) +
      ' 次调用</span></div>' +
      '<div class="ag-hc-grid">' +
      (t.startedMs > 0
        ? tmHoverRow('时间', tmFmtTime(t.startedMs) + (t.endedMs > t.startedMs ? ' – ' + tmFmtTime(t.endedMs, t.startedMs) : ''))
        : '') +
      (t.model ? tmHoverRow('模型', '<span class="ag-hc-trunc">' + tmEsc(t.model) + '</span>') : '') +
      '<div class="ag-hc-div"></div>' +
      tmHoverRow('输入合计', tmFmtTok(t.prompt)) +
      tmHoverRow(tmHoverDot('ag-c-cache') + '缓存读', '<span class="' + hitCls + '">' + tmFmtTok(t.cr) + '</span><u>' + tmFmtPct(t.hit) + '</u>') +
      tmHoverRow(tmHoverDot('ag-c-fresh') + '读', tmFmtTok(t.fresh) + '<u>' + tmFmtPct(freshPct) + '</u>') +
      '<div class="ag-hc-div"></div>' +
      tmHoverRow('输出合计', tmFmtTok(t.out)) +
      tmHoverRow(tmHoverDot('ag-c-think') + '思考', tmFmtTok(t.think) + '<u>' + tmFmtPct(thinkPct) + '</u>') +
      tmHoverRow(tmHoverDot('ag-c-resp') + '输出', tmFmtTok(t.resp) + '<u>' + tmFmtPct(respPct) + '</u>') +
      '<div class="ag-hc-div"></div>' +
      tmHoverRow('流式 / 端到端', tmFmtTps(t.tps) + '/s<u>/ ' + tmFmtTps(t.e2eTps) + '/s</u>') +
      tmHoverRow('耗时（流式）', tmFmtSec(t.totDur) + '<u>(' + tmFmtSec(t.streamDur) + ')</u>') +
      (t.lastCtx > 0 ? tmHoverRow('结束上下文', tmFmtTok(t.lastCtx) + '<u>' + tmFmtPct(t.ctxPct) + '</u>') : '') +
      '</div>'
    );
  }

  function renderDockFlowHover(view, scope, focusKey) {
    const v = view || {};
    const turn = v.turn || {};
    const sess = v.session || {};
    const ctx = v.ctx || {};
    const isTurn = scope === 'turn';
    const isSpecific = focusKey === 'cache' || focusKey === 'fresh' || focusKey === 'think' || focusKey === 'resp';
    const dimIn = focusKey === 'think' || focusKey === 'resp' ? 'is-dim' : '';
    const dimOut = focusKey === 'cache' || focusKey === 'fresh' ? 'is-dim' : '';
    const dimCache = isSpecific ? (focusKey === 'cache' ? '' : 'is-dim') : dimIn;
    const dimFresh = isSpecific ? (focusKey === 'fresh' ? '' : 'is-dim') : dimIn;
    const dimThink = isSpecific ? (focusKey === 'think' ? '' : 'is-dim') : dimOut;
    const dimResp = isSpecific ? (focusKey === 'resp' ? '' : 'is-dim') : dimOut;

    const cr = isTurn ? tmNum(turn.cr) : tmNum(sess.cr);
    const fresh = isTurn ? tmNum(turn.in) : tmNum(sess.in) + tmNum(sess.cw);
    const prompt = isTurn ? cr + fresh : tmNum(sess.prompt) || cr + fresh;
    const hit = prompt > 0 ? (cr / prompt) * 100 : isTurn ? tmNum(turn.hit) : tmNum(sess.hit);
    const freshPct = prompt > 0 ? tmClamp((fresh / prompt) * 100, 0, 100) : 0;
    const out = isTurn ? tmNum(turn.out) : tmNum(sess.out);
    const think = isTurn ? tmNum(turn.think) : tmNum(sess.think);
    const resp = isTurn ? tmNum(turn.resp) : tmNum(sess.resp);
    const thinkPct = out > 0 ? tmClamp((think / out) * 100, 0, 100) : 0;
    const respPct = out > 0 ? tmClamp((resp / out) * 100, 0, 100) : 0;
    const hitCls = tmHitClass(prompt, hit);
    const dur = isTurn ? tmNum(turn.dur) : tmNum(sess.dur);
    const streamDur = isTurn ? tmNum(turn.streamDur) : tmNum(sess.streamDur);
    const tps = streamDur > 0 && out > 0 ? out / streamDur : 0;
    const e2e = dur > 0 && out > 0 ? out / dur : 0;

    return (
      '<div class="ag-hc-hd"><span class="ag-hc-title">' +
      (isTurn ? '本轮' + (turn.index > 0 ? ' · 第 ' + turn.index + ' 轮' : '') : '整场会话') +
      '</span><span class="ag-hc-sub">' +
      (isTurn
        ? tmFmtInt(turn.calls) + ' 次 · ' + tmFmtInt(turn.steps) + ' 步'
        : tmFmtInt(sess.turns) + ' 轮 · ' + tmFmtInt(sess.calls) + ' 次') +
      '</span></div>' +
      '<div class="ag-hc-grid">' +
      tmHoverRow('输入合计', tmFmtTok(prompt), dimIn) +
      tmHoverRow(tmHoverDot('ag-c-cache') + '缓存读', '<span class="' + hitCls + '">' + tmFmtTok(cr) + '</span><u>' + tmFmtPct(hit) + '</u>', dimCache) +
      tmHoverRow(tmHoverDot('ag-c-fresh') + '读', tmFmtTok(fresh) + '<u>' + tmFmtPct(freshPct) + '</u>', dimFresh) +
      '<div class="ag-hc-div"></div>' +
      tmHoverRow('输出合计', tmFmtTok(out), dimOut) +
      tmHoverRow(tmHoverDot('ag-c-think') + '思考', tmFmtTok(think) + '<u>' + tmFmtPct(thinkPct) + '</u>', dimThink) +
      tmHoverRow(tmHoverDot('ag-c-resp') + '输出', tmFmtTok(resp) + '<u>' + tmFmtPct(respPct) + '</u>', dimResp) +
      '<div class="ag-hc-div"></div>' +
      tmHoverRow('耗时' + (streamDur > 0 ? '（流式）' : ''), tmFmtSec(dur) + (streamDur > 0 ? '<u>(' + tmFmtSec(streamDur) + ')</u>' : '')) +
      (isTurn
        ? tps > 0
          ? tmHoverRow('流式 / 端到端', tmFmtTps(tps) + '/s<u>/ ' + tmFmtTps(e2e) + '/s</u>')
          : ''
        : tmHoverRow('首字 / 吞吐中位', tmFmtSec(sess.ttftMed) + '<u>/ ' + tmFmtTps(sess.tpsMed) + '/s</u>') +
          tmHoverRow(
            '失败 / 压缩',
            '<span class="' + (sess.errors > 0 ? 'is-err' : '') + '">' + tmFmtInt(sess.errors) + ' 次</span><u>/ ' + tmFmtInt(ctx.compactions) + ' 次</u>'
          )) +
      '</div>'
    );
  }

  function renderDockContextHover(view, tipKey) {
    const ctx = (view && view.ctx) || {};
    const limit = tmNum(ctx.limit);
    if (tipKey === 'ctx-bar') {
      if (ctx.compacted) {
        return (
          '<div class="ag-hc-grid">' +
          tmHoverRow('压缩前窗口', tmFmtTok(ctx.used) + '<u>(' + tmFmtInt(ctx.used) + ')</u>') +
          (ctx.summaryKb > 0 ? tmHoverRow('摘要大小', ctx.summaryKb + ' KB') : '') +
          '</div>'
        );
      }
      const cached = tmNum(ctx.cached);
      const fresh = tmNum(ctx.fresh);
      const ctxPrompt = cached + fresh;
      const ctxHit = ctxPrompt > 0 ? (cached / ctxPrompt) * 100 : 0;
      const hitCls = tmHitClass(ctxPrompt, ctxHit);
      return (
        '<div class="ag-hc-grid">' +
        tmHoverRow(tmHoverDot('ag-c-cache') + '缓存读', '<span class="' + hitCls + '">' + tmFmtTok(ctx.cached) + '</span><u>(' + tmFmtInt(ctx.cached) + ')</u>') +
        tmHoverRow(tmHoverDot('ag-c-fresh') + '读', tmFmtTok(ctx.fresh) + '<u>(' + tmFmtInt(ctx.fresh) + ')</u>') +
        tmHoverRow('剩余可用', tmFmtTok(ctx.remain)) +
        '</div>'
      );
    }
    if (tipKey === 'ctx-limit') {
      return (
        '<div class="ag-hc-grid">' +
        tmHoverRow('窗口上限', tmFmtTok(limit) + '<u>' + tmLimitSrcText(ctx.limitSrc) + '</u>') +
        tmHoverRow('历史峰值', tmFmtTok(ctx.peak) + (limit > 0 ? '<u>' + tmFmtPct((tmNum(ctx.peak) / limit) * 100) + '</u>' : '')) +
        tmHoverRow('已压缩次数', tmFmtInt(ctx.compactions) + ' 次') +
        '</div>'
      );
    }
    return '';
  }
