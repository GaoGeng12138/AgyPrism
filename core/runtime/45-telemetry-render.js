  function tmNum(v) {
    return typeof v === 'number' && isFinite(v) ? v : 0;
  }

  function tmEsc(s) {
    if (typeof escapeStatusHtml === 'function') return escapeStatusHtml(s);
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function tmTrim(fixed) {
    return fixed.indexOf('.') >= 0 ? fixed.replace(/\.?0+$/, '') : fixed;
  }

  const TM_INT_FMT =
    typeof Intl === 'object' && Intl && typeof Intl.NumberFormat === 'function'
      ? new Intl.NumberFormat('en-US')
      : null;

  function tmFmtInt(n) {
    const v = Math.round(tmNum(n));
    if (v > -1000 && v < 1000) return String(v);
    return TM_INT_FMT ? TM_INT_FMT.format(v) : v.toLocaleString('en-US');
  }

  function tmFmtTok(n) {
    const v = tmNum(n);
    if (v <= 0) return '0';
    if (v < 1000) return String(Math.round(v));
    if (v < 9950) return tmTrim((v / 1000).toFixed(1)) + '千';
    if (v < 999500) {
      const w = v / 10000;
      return tmTrim(w >= 100 ? String(Math.round(w)) : w.toFixed(1)) + '万';
    }
    if (v < 99950000) {
      const m = v / 1e6;
      return tmTrim(m >= 10 ? m.toFixed(1) : m.toFixed(2)) + '百万';
    }
    const y = v / 1e8;
    return tmTrim(y >= 10 ? y.toFixed(1) : y.toFixed(2)) + '亿';
  }

  function tmFmtSec(s) {
    const v = Math.max(0, tmNum(s));
    if (v < 10) return v.toFixed(1) + 's';
    if (v < 59.5) return Math.round(v) + 's';
    const total = Math.round(v);
    if (total < 3600) {
      const m = Math.floor(total / 60);
      const r = total % 60;
      return m + '分' + (r ? String(r).padStart(2, '0') + '秒' : '钟');
    }
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    return h + '小时' + (m ? String(m).padStart(2, '0') + '分' : '');
  }

  function tmFmtShortSec(s) {
    const v = Math.max(0, tmNum(s));
    if (v < 10) return v.toFixed(1) + 's';
    if (v < 59.5) return Math.round(v) + 's';
    const total = Math.round(v);
    if (total < 3600) {
      const m = Math.floor(total / 60);
      const r = total % 60;
      return m + 'm' + (r ? String(r).padStart(2, '0') + 's' : '');
    }
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    return h + 'h' + (m ? String(m).padStart(2, '0') + 'm' : '');
  }

  let _tmTodayStart = 0;
  let _tmTodayEnd = 0;
  let _tmTodayYear = 0;
  function tmEnsureTodayBounds() {
    const now = Date.now();
    if (now >= _tmTodayStart && now < _tmTodayEnd) return;
    const d = new Date(now);
    _tmTodayYear = d.getFullYear();
    _tmTodayStart = new Date(_tmTodayYear, d.getMonth(), d.getDate()).getTime();
    _tmTodayEnd = new Date(_tmTodayYear, d.getMonth(), d.getDate() + 1).getTime();
  }

  function tmPad2(x) {
    return x < 10 ? '0' + x : String(x);
  }

  function tmFmtTime(ms, sameDayAs) {
    const t = tmNum(ms);
    if (t <= 0) return '';
    tmEnsureTodayBounds();
    const d = new Date(t);
    const hm = tmPad2(d.getHours()) + ':' + tmPad2(d.getMinutes());
    const refMs = tmNum(sameDayAs);
    const isToday = t >= _tmTodayStart && t < _tmTodayEnd;
    if (refMs <= 0) {
      if (isToday) return hm + ':' + tmPad2(d.getSeconds());
    } else if (refMs >= _tmTodayStart && refMs < _tmTodayEnd) {
      if (isToday) return hm + ':' + tmPad2(d.getSeconds());
    } else {
      const rd = new Date(refMs);
      if (d.getFullYear() === rd.getFullYear() && d.getMonth() === rd.getMonth() && d.getDate() === rd.getDate()) {
        return hm;
      }
    }
    const md = d.getMonth() + 1 + '月' + d.getDate() + '日 ' + hm;
    return d.getFullYear() === _tmTodayYear ? md : d.getFullYear() + '年' + md;
  }

  function tmFmtPct(p) {
    const v = tmNum(p);
    if (v <= 0) return '0%';
    if (v < 10) return tmTrim(v.toFixed(1)) + '%';
    const r = Math.round(v);
    return (r >= 100 && v < 100 ? 99 : r) + '%';
  }

  function tmFmtTps(t) {
    const v = tmNum(t);
    if (v <= 0) return '0';
    return v < 10 ? tmTrim(v.toFixed(1)) : String(Math.round(v));
  }

  function tmUnitHtml(str) {
    return tmEsc(str).replace(/([^\d.,\s]+)/g, '<u>$1</u>');
  }

  function tmClamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function tmLevel(ctx) {
    const lv = ctx && ctx.level;
    return lv === 'warn' || lv === 'crit' || lv === 'compacted' ? lv : 'ok';
  }

  function tmLimitSrcText(src) {
    if (src === 'manual') return '手动设置';
    if (src === 'model') return '模型声明';
    return '默认值';
  }

  function tmIsSlowTtft(ttft, median) {
    const v = tmNum(ttft);
    const m = tmNum(median);
    return v >= 10 && m > 0 && v >= m * 3;
  }

  function tmCallE2eTps(c) {
    const dur = tmNum(c && c.dur);
    const out = tmNum(c && c.out);
    return dur > 0 && out > 0 ? out / dur : 0;
  }

  function tmCallFresh(c) {
    return Math.max(0, tmNum(c && c.in) + tmNum(c && c.cw));
  }

  function tmPillItem(key, value, cls, shortKey) {
    return (
      '<span class="ag-lm-item' +
      (cls ? ' ' + cls : '') +
      '"><span class="ag-lm-k"' +
      (shortKey ? ' data-short="' + tmEsc(shortKey) + '"' : '') +
      '>' +
      key +
      '</span><span class="ag-lm-v">' +
      tmEsc(value) +
      '</span></span>'
    );
  }

  function renderPillMetrics(view, layout) {
    const v = view || {};
    const last = v.last || {};
    const sess = v.session || {};
    const sessionHit = v.cacheMode === 'session';
    const items = [
      tmPillItem('首字', tmFmtSec(last.ttft), 'ag-lm-ttft' + (tmIsSlowTtft(last.ttft, sess.ttftMed) ? ' is-slow' : '')),
      tmPillItem('吞吐', tmFmtTps(last.tps) + '/s', ''),
      tmPillItem(sessionHit ? '累计缓存读' : '缓存读', tmFmtPct(sessionHit ? sess.hit : last.hit), 'ag-lm-cache', '缓存')
    ];
    let html = items.join('<span class="ag-lm-sep" aria-hidden="true"></span>');
    if (layout === 'detailed') {
      html += '<span class="ag-lm-sep ag-lm-opt-sep" aria-hidden="true"></span>' + tmPillItem('输出', tmFmtTok(last.out), 'ag-lm-opt');
    }
    return html;
  }

  function tmStackBar(parts, total, extraCls) {
    const sum = parts.reduce((a, p) => a + Math.max(0, tmNum(p[1])), 0);
    const denom = Math.max(sum, tmNum(total));
    let html = '<div class="ag-mp-bar' + (extraCls ? ' ' + extraCls : '') + '">';
    if (denom > 0) {
      for (let i = 0; i < parts.length; i++) {
        const val = Math.max(0, tmNum(parts[i][1]));
        if (val <= 0) continue;
        html += '<i class="' + parts[i][0] + '" style="width:' + ((val / denom) * 100).toFixed(2) + '%"></i>';
      }
    }
    return html + '</div>';
  }

  function tmWaterfallBar(last, cls) {
    const ttft = Math.max(0, tmNum(last && last.ttft));
    const gen = Math.max(0, tmNum(last && last.gen));
    const out = tmNum(last && last.out);
    const think = tmNum(last && last.think);
    const thinkShare = out > 0 ? tmClamp(think / out, 0, 1) : 0;
    const segs = [
      ['ag-c-wait', ttft],
      ['ag-c-think', gen * thinkShare],
      ['ag-c-resp', gen * (1 - thinkShare)]
    ];
    let html = '<div class="' + (cls || 'ag-mp-wf') + '">';
    for (let i = 0; i < segs.length; i++) {
      if (segs[i][1] <= 0) continue;
      html += '<i class="' + segs[i][0] + '" style="flex-grow:' + segs[i][1].toFixed(3) + '"></i>';
    }
    return html + '</div>';
  }

  function tmCacheFreshText(health) {
    if (!health || !health.cacheLastMs || !health.cacheTtlSec) return null;
    const ttlMs = Math.max(30, tmNum(health.cacheTtlSec)) * 1000;
    const remainMs = tmNum(health.cacheLastMs) + ttlMs - Date.now();
    if (remainMs <= 0) {
      return { warm: false, label: '缓存已冷却' };
    }
    const sec = Math.ceil(remainMs / 1000);
    return { warm: true, label: '缓存保鲜 ~' + tmFmtShortSec(sec) };
  }

  function renderDetailPanel(view) {
    const v = view || {};
    const last = v.last || {};
    const sess = v.session || {};
    const slowTtft = tmIsSlowTtft(last.ttft, sess.ttftMed);
    const e2e = tmCallE2eTps(last);
    const footLeft =
      (sess.calls > 1 && sess.ttftMed > 0 ? '中位 ' + tmFmtSec(sess.ttftMed) : '首轮调用') +
      (e2e > 0 ? ' · 端到端 ' + tmFmtTps(e2e) + '/s' : '');
    const health = v.health && typeof v.health === 'object' ? v.health : null;
    const fresh = tmCacheFreshText(health);
    const freshHtml = fresh
      ? '<span class="ag-mp-ttl' + (fresh.warm ? ' is-warm' : ' is-cold') + '">' + tmEsc(fresh.label) + '</span>'
      : '';
    const healthText =
      health && health.cacheMissDetail
        ? '缓存失效归因：' + health.cacheMissDetail
        : health && health.level && health.level !== 'ok' && health.reason
          ? health.reason
          : '';
    const healthLevel =
      health && health.level && health.level !== 'ok' ? health.level : health && health.cacheMissDetail ? 'warn' : '';
    const healthHtml = healthText
      ? '<div class="ag-mp-health" data-level="' +
        tmEsc(healthLevel || 'warn') +
        '"><span class="ag-mp-hdot" aria-hidden="true"></span><span>' +
        tmEsc(healthText) +
        '</span></div>'
      : '';

    return (
      '<div class="ag-mp ag-mp-mini" data-mode="detail" data-level="' +
      tmLevel(v.ctx) +
      '">' +
      '<div class="ag-mp-mini-hd"><span class="ag-mp-title">' +
      tmEsc(last.model || '模型调用') +
      '</span><span class="ag-tt-live-chip"></span></div>' +
      '<div class="ag-tt-wait-note"></div>' +
      '<div class="ag-mp-grid3">' +
      '<div class="ag-mp-cell' +
      (slowTtft ? ' is-slow' : '') +
      '"><div class="ag-mp-ck">首字</div><div class="ag-mp-cv">' +
      tmUnitHtml(tmFmtSec(last.ttft)) +
      '</div></div>' +
      '<div class="ag-mp-cell"><div class="ag-mp-ck">吞吐</div><div class="ag-mp-cv">' +
      tmUnitHtml(tmFmtTps(last.tps) + '/s') +
      '</div></div>' +
      '<div class="ag-mp-cell"><div class="ag-mp-ck">缓存读</div><div class="ag-mp-cv">' +
      tmUnitHtml(tmFmtPct(last.hit)) +
      '</div></div>' +
      '</div>' +
      tmWaterfallBar(last, 'ag-mp-wf') +
      healthHtml +
      '<div class="ag-mp-mini-foot"><span>' +
      tmEsc(footLeft) +
      '</span>' +
      freshHtml +
      '</div>' +
      '</div>'
    );
  }
