  // 高颜值脱敏分享卡片生成器（纯前端 Canvas 按需渲染，导出后立即释放显存，平时零常驻 DOM/内存）
  (function initShareCardEngine() {
    if (typeof IS_SWARM_PLUGIN_FRAME !== 'undefined' && IS_SWARM_PLUGIN_FRAME) return;

    // 隐私脱敏管线：清除 API Key、Bearer Token、邮箱、本地绝对路径与内网 IP
    function sanitizeShareText(raw) {
      let s = String(raw == null ? '' : raw);
      if (!s) return '';
      // 1. 常见密钥 / Token
      s = s.replace(/\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[baprs]-[0-9A-Za-z-]{10,})\b/g, '[已脱敏密钥]');
      s = s.replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, '$1[已脱敏令牌]');
      // 2. 邮箱地址
      s = s.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[已脱敏邮箱]');
      // 3. Windows / Unix 本地绝对路径（保留最后 1-2 段文件名便于阅读上下文）
      s = s.replace(/[A-Za-z]:\\(?:[^\s"'`<>|]+\\)+([^\s"'`<>|\\]+)/g, '~\\…\\$1');
      s = s.replace(/(?:\/Users|\/home)\/[^/\s"'`]+(?:\/[^\s"'`]+)*\/([^\s"'`/]+)/g, '~/…/$1');
      // 4. IPv4 地址
      s = s.replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{2,5})?\b/g, '[已脱敏IP]');
      return s.trim();
    }

    function readThemePalette() {
      const root = document.documentElement;
      const cs = typeof getComputedStyle === 'function' && root ? getComputedStyle(root) : null;
      const getVar = (k, fb) => {
        if (!cs) return fb;
        const v = String(cs.getPropertyValue(k) || '').trim();
        return v || fb;
      };
      const mode = root ? root.getAttribute('data-ag-theme-mode') || 'dark' : 'dark';
      const themeId = root ? root.getAttribute('data-ag-theme') || 'washi' : 'washi';
      const isLight = mode === 'light';
      return {
        themeId,
        mode,
        isLight,
        bg: getVar('--background', isLight ? '#f6f2ea' : '#141318'),
        card: getVar('--card', isLight ? '#fffdf9' : '#1d1c24'),
        fg: getVar('--foreground', isLight ? '#1f1d1a' : '#f1efe9'),
        muted: getVar('--muted-foreground', isLight ? '#6b655c' : '#9c968b'),
        accent: getVar('--ag-accent', getVar('--primary', isLight ? '#a24a38' : '#d89b5e')),
        good: getVar('--ag-c-cache', '#10b981')
      };
    }

    function drawRoundedRect(ctx, x, y, w, h, r) {
      const rr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    }

    function wrapLines(ctx, text, maxWidth, maxLines) {
      const paras = String(text || '').split(/\r?\n/);
      const out = [];
      for (let p = 0; p < paras.length; p++) {
        const line = paras[p];
        if (!line) {
          if (out.length > 0 && out[out.length - 1] !== '') out.push('');
          if (out.length >= maxLines) break;
          continue;
        }
        let cur = '';
        for (let i = 0; i < line.length; i++) {
          const next = cur + line[i];
          if (ctx.measureText(next).width > maxWidth && cur) {
            out.push(cur);
            cur = line[i];
            if (out.length >= maxLines) break;
          } else {
            cur = next;
          }
        }
        if (out.length >= maxLines) break;
        if (cur) out.push(cur);
        if (out.length >= maxLines) break;
      }
      if (out.length >= maxLines) {
        out[maxLines - 1] = out[maxLines - 1].replace(/.$/, '…');
      }
      return out.slice(0, maxLines);
    }

    function fmtTokSimple(n) {
      const v = Number(n) || 0;
      if (v <= 0) return '0';
      if (v >= 1e8) return (v / 1e8).toFixed(2).replace(/\.?0+$/, '') + '亿';
      if (v >= 1e6) return (v / 1e6).toFixed(2).replace(/\.?0+$/, '') + '百万';
      if (v >= 1e4) return (v / 1e4).toFixed(1).replace(/\.?0+$/, '') + '万';
      if (v >= 1e3) return (v / 1e3).toFixed(1).replace(/\.?0+$/, '') + '千';
      return String(Math.round(v));
    }

    function exportCanvasPng(canvas, filename, onToast) {
      return new Promise((resolve) => {
        const release = () => {
          try {
            canvas.width = 0;
            canvas.height = 0;
          } catch (e) {}
        };
        if (!canvas || typeof canvas.toBlob !== 'function') {
          release();
          resolve(false);
          return;
        }
        canvas.toBlob((blob) => {
          release();
          if (!blob) {
            resolve(false);
            return;
          }
          let copied = false;
          const tryDownload = () => {
            try {
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = filename;
              a.style.display = 'none';
              document.body.appendChild(a);
              a.click();
              setTimeout(() => {
                try { a.remove(); } catch (e) {}
                try { URL.revokeObjectURL(url); } catch (e) {}
              }, 1000);
            } catch (e) {}
          };
          if (navigator.clipboard && typeof navigator.clipboard.write === 'function' && typeof ClipboardItem === 'function') {
            navigator.clipboard
              .write([new ClipboardItem({ 'image/png': blob })])
              .then(() => {
                copied = true;
                if (typeof onToast === 'function') onToast('已复制脱敏分享卡片到剪贴板');
                resolve(true);
              })
              .catch(() => {
                tryDownload();
                if (typeof onToast === 'function') onToast('已下载脱敏分享卡片：' + filename);
                resolve(true);
              });
          } else {
            tryDownload();
            if (typeof onToast === 'function') onToast('已下载脱敏分享卡片：' + filename);
            resolve(!copied);
          }
        }, 'image/png');
      });
    }

    function drawCardShell(ctx, W, H, pal, badgeText, subtitle) {
      // 外层主题渐变画布
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, pal.bg);
      grad.addColorStop(1, pal.isLight ? '#ece4d8' : '#0c0d13');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // 柔和主题光晕点缀
      const glow = ctx.createRadialGradient(W * 0.85, H * 0.14, 10, W * 0.85, H * 0.14, W * 0.55);
      glow.addColorStop(0, pal.accent);
      glow.addColorStop(1, 'transparent');
      ctx.save();
      ctx.globalAlpha = pal.isLight ? 0.12 : 0.16;
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();

      // 内层无边框色块主卡
      const pad = 28;
      drawRoundedRect(ctx, pad, pad, W - pad * 2, H - pad * 2, 20);
      ctx.save();
      ctx.shadowColor = pal.isLight ? 'rgba(20,16,12,0.10)' : 'rgba(0,0,0,0.42)';
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
      ctx.fillStyle = pal.card;
      ctx.fill();
      ctx.restore();

      // 顶部品牌与日期栏
      ctx.fillStyle = pal.accent;
      ctx.font = '600 13px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('AgyPrism · ' + badgeText, pad + 26, pad + 36);

      ctx.fillStyle = pal.muted;
      ctx.font = '400 12px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      const rightW = ctx.measureText(subtitle).width;
      ctx.fillText(subtitle, W - pad - 26 - rightW, pad + 36);

      // 底部水印
      const foot = '由 AgyPrism 自动隐私脱敏生成 · 主题 ' + pal.themeId;
      ctx.fillStyle = pal.muted;
      ctx.font = '400 11px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(foot, pad + 26, H - pad - 18);
    }

    // 导出今日用量战报卡片
    function exportLedgerCard(onToast) {
      const brief = window.__ag_last_ledger_brief || null;
      const today = (brief && brief.today) || null;
      const month = (brief && brief.month) || null;
      const daily = Array.isArray(brief && brief.daily30) ? brief.daily30.slice(-7) : [];
      const topModels = Array.isArray(brief && brief.topModels) ? brief.topModels.slice(0, 3) : [];
      const summary = today && today.calls > 0 ? today : month;
      if (!summary || !summary.calls) {
        if (typeof onToast === 'function') onToast('暂无用量账本数据，完成一次对话后再试');
        return Promise.resolve(false);
      }
      const isToday = Boolean(today && today.calls > 0);
      const pal = readThemePalette();
      const W = 720;
      const H = 460;
      const dpr = 2;
      const canvas = document.createElement('canvas');
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      const ctx = canvas.getContext('2d');
      if (!ctx) return Promise.resolve(false);
      ctx.scale(dpr, dpr);

      const d = new Date();
      const dateStr = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      drawCardShell(ctx, W, H, pal, isToday ? '今日用量战报' : '近30天用量战报', dateStr);

      const pad = 54;
      // 4 格核心指标
      const metrics = [
        { k: '累计调用', v: String(summary.calls) + ' 次' },
        { k: '总 Token', v: fmtTokSimple(summary.totalTok) },
        { k: '缓存读命中', v: Math.round(Number(summary.cacheHitPct) || 0) + '%', accent: true },
        { k: '缓存节省', v: fmtTokSimple(summary.savedTok) }
      ];
      const boxW = (W - pad * 2 - 30) / 4;
      for (let i = 0; i < metrics.length; i++) {
        const bx = pad + i * (boxW + 10);
        const by = 92;
        drawRoundedRect(ctx, bx, by, boxW, 84, 12);
        ctx.fillStyle = pal.isLight ? 'rgba(0,0,0,0.035)' : 'rgba(255,255,255,0.045)';
        ctx.fill();

        ctx.fillStyle = pal.muted;
        ctx.font = '500 11.5px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(metrics[i].k, bx + 14, by + 28);

        ctx.fillStyle = metrics[i].accent ? pal.good : pal.fg;
        ctx.font = '700 24px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(metrics[i].v, bx + 14, by + 62);
      }

      // 常用模型排行 + 近 7 日趋势柱图
      ctx.fillStyle = pal.muted;
      ctx.font = '600 12px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('常用模型', pad, 212);
      ctx.fillText('近 7 日 Token 趋势', W / 2 + 12, 212);

      for (let i = 0; i < topModels.length; i++) {
        const m = topModels[i];
        const y = 236 + i * 44;
        drawRoundedRect(ctx, pad, y - 16, W / 2 - pad - 18, 36, 10);
        ctx.fillStyle = pal.isLight ? 'rgba(0,0,0,0.03)' : 'rgba(255,255,255,0.035)';
        ctx.fill();
        ctx.fillStyle = pal.fg;
        ctx.font = '500 12.5px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
        const name = String(m.model || 'Unknown').slice(0, 22);
        ctx.fillText(name, pad + 12, y + 6);
        const right = fmtTokSimple(m.totalTok);
        ctx.fillStyle = pal.muted;
        const rw = ctx.measureText(right).width;
        ctx.fillText(right, W / 2 - 30 - rw, y + 6);
      }

      if (daily.length > 0) {
        const chartX = W / 2 + 12;
        const chartY = 228;
        const chartW = W / 2 - pad - 12;
        const chartH = 128;
        let maxTok = 1;
        for (let i = 0; i < daily.length; i++) {
          maxTok = Math.max(maxTok, Number(daily[i].totalTok) || 0);
        }
        const barGap = 10;
        const barW = Math.max(12, Math.floor((chartW - barGap * (daily.length - 1)) / daily.length));
        for (let i = 0; i < daily.length; i++) {
          const pt = daily[i];
          const val = Number(pt.totalTok) || 0;
          const h = Math.max(6, Math.round((val / maxTok) * (chartH - 22)));
          const x = chartX + i * (barW + barGap);
          const y = chartY + (chartH - 22) - h;
          drawRoundedRect(ctx, x, y, barW, h, 6);
          ctx.fillStyle = i === daily.length - 1 ? pal.accent : pal.isLight ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.18)';
          ctx.fill();
          ctx.fillStyle = pal.muted;
          ctx.font = '400 10px "Segoe UI", sans-serif';
          const lbl = String(pt.date || '').slice(5);
          ctx.fillText(lbl, x, chartY + chartH - 4);
        }
      }

      return exportCanvasPng(canvas, 'agyprism-ledger-' + dateStr + '.png', onToast);
    }

    // 抓取当前选中文本或最近一轮问答，自动脱敏后导出分享卡片
    function collectShareSnippet() {
      try {
        const sel = window.getSelection ? String(window.getSelection() || '').trim() : '';
        if (sel && sel.length >= 8) {
          return { title: '精选片段', body: sanitizeShareText(sel) };
        }
      } catch (e) {}
      const candidates = document.querySelectorAll(
        '[data-testid*="message"], [data-testid*="turn"], article, .prose, .markdown-body'
      );
      for (let i = candidates.length - 1; i >= 0; i--) {
        const el = candidates[i];
        if (!el || el.closest('#ag-quick-palette, #ag-prompt-palette, #ag-live-metrics-tooltip')) continue;
        const txt = String(el.innerText || '').trim();
        if (txt.length >= 20) {
          return { title: '当前对话精选', body: sanitizeShareText(txt) };
        }
      }
      return null;
    }

    function exportConversationCard(onToast) {
      const snip = collectShareSnippet();
      if (!snip || !snip.body) {
        if (typeof onToast === 'function') onToast('未检测到可导出的对话内容，可先选中一段文字再试');
        return Promise.resolve(false);
      }
      const pal = readThemePalette();
      const W = 720;
      const dpr = 2;
      const tmp = document.createElement('canvas');
      const tctx = tmp.getContext('2d');
      if (!tctx) return Promise.resolve(false);
      tctx.font = '400 15px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      const lines = wrapLines(tctx, snip.body, W - 128, 16);
      tmp.width = 0;
      tmp.height = 0;

      const lineH = 26;
      const H = Math.max(280, 150 + lines.length * lineH + 54);
      const canvas = document.createElement('canvas');
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      const ctx = canvas.getContext('2d');
      if (!ctx) return Promise.resolve(false);
      ctx.scale(dpr, dpr);

      const d = new Date();
      const dateStr = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      drawCardShell(ctx, W, H, pal, snip.title, dateStr);

      ctx.fillStyle = pal.fg;
      ctx.font = '400 15px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], 64, 114 + i * lineH);
      }
      return exportCanvasPng(canvas, 'agyprism-share-' + dateStr + '.png', onToast);
    }

    window.__ag_share_card = {
      sanitizeShareText,
      exportLedgerCard,
      exportConversationCard
    };

    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(() => {
        window.__ag_share_card = null;
      });
    }
  })();
