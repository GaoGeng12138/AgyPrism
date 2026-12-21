  // 消息发送主题配对动效：按需创建瞬态 Canvas 2D 浮层，动画结束立即归零并卸载，静置零 CPU/GPU 占用
  (function initSendEffect() {
    if (typeof IS_SWARM_PLUGIN_FRAME !== 'undefined' && IS_SWARM_PLUGIN_FRAME) return;

    if (typeof window.__ag_cleanup_send_effect === 'function') {
      try { window.__ag_cleanup_send_effect(); } catch (e) {}
    }

    const CANVAS_ID = 'ag-send-fx-canvas';
    const GLEAM_CLASS = 'ag-composer-edge-gleam';
    const PULSE_CLASS = 'ag-send-pulse';
    const COOLDOWN_MS = 260;
    const VALID_STYLES = { prism: 1, ink: 1, corona: 1, impasto: 1, seasons: 1 };

    let enabled = !boot || boot.sendEffect !== false;
    window.__ag_send_effect_enabled = enabled;

    let rafId = 0;
    let activeCanvas = null;
    let activePulseEl = null;
    let pulseTimer = 0;
    let lastTriggerAt = 0;

    // 输入岛上下边缘跟随鼠标流光状态（零常驻 rAF，仅 pointermove 时按需单帧更新）
    let gleamHost = null;
    let gleamEl = null;
    let gleamRaf = 0;
    let gleamBurstTimer = 0;
    let lastPointerX = 0;
    let lastPointerY = 0;
    let cachedRect = null;
    let cachedRectAt = 0;
    let themeAttrObserver = null;

    function isReducedMotion() {
      try {
        return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (e) {
        return false;
      }
    }

    function readCssColor(varNames, fallback) {
      try {
        const root = document.documentElement;
        const body = document.body;
        const rs = root ? getComputedStyle(root) : null;
        const bs = body ? getComputedStyle(body) : null;
        for (let i = 0; i < varNames.length; i++) {
          const name = varNames[i];
          const v = (bs && bs.getPropertyValue(name).trim()) || (rs && rs.getPropertyValue(name).trim());
          if (v && v !== 'transparent' && v !== 'none') return v;
        }
      } catch (e) {}
      return fallback;
    }

    function resolveSendEffectPreset(themeId, mode, variant, themesList) {
      const safeMode = mode === 'dark' ? 'dark' : 'light';
      const safeVariant = String(variant || '').trim().toLowerCase();
      let style = 'prism';
      const list = Array.isArray(themesList) ? themesList : (typeof THEMES !== 'undefined' && Array.isArray(THEMES) ? THEMES : []);
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (m && m.id === themeId && typeof m.sendEffect === 'string') {
          const cand = m.sendEffect.trim().toLowerCase();
          if (VALID_STYLES[cand]) style = cand;
          break;
        }
      }
      return { style, mode: safeMode, variant: safeVariant };
    }

    function buildPaletteForPreset(preset) {
      const { style, mode, variant } = preset;
      const isDark = mode === 'dark';

      if (style === 'ink') {
        return isDark
          ? {
              ring: ['#E0B24C', '#C4533C'],
              beam: '#F0C76B',
              edgeGradient: 'linear-gradient(90deg, #9C6F26 0%, #F5D786 28%, #D4583B 54%, #F5D786 78%, #9C6F26 100%)',
              particles: ['#F4D27A', '#D9A23D', '#E8BA55', '#C84B31'],
              kind: 'gold-ink',
              duration: 840
            }
          : {
              ring: ['#3C4148', '#B83B2A'],
              beam: '#B83B2A',
              edgeGradient: 'linear-gradient(90deg, #7C838C 0%, #2E343C 30%, #C0392B 56%, #525B66 80%, #7C838C 100%)',
              particles: ['#2C3036', '#565D66', '#838A94', '#C0392B'],
              kind: 'ink-drop',
              duration: 800
            };
      }

      if (style === 'corona') {
        return isDark
          ? {
              ring: ['#F2B857', '#7E8CE0'],
              beam: '#F7CE76',
              edgeGradient: 'linear-gradient(90deg, #E8B354 0%, #7B8FF0 30%, #A77BDB 56%, #FFE29E 82%, #E8B354 100%)',
              particles: ['#FFE09E', '#F2B857', '#9AA8F2', '#DCE3FF'],
              kind: 'stardust',
              duration: 860
            }
          : {
              ring: ['#6E7FC4', '#5CA8B5'],
              beam: '#7D8ED1',
              edgeGradient: 'linear-gradient(90deg, #E8B48A 0%, #4EA8B8 32%, #6F82CC 60%, #D894B8 84%, #E8B48A 100%)',
              particles: ['#7E8DC6', '#5CA8B5', '#D6A4C4', '#F0C49A'],
              kind: 'mirror-ripple',
              duration: 800
            };
      }

      if (style === 'impasto') {
        return isDark
          ? {
              ring: ['#E0A84B', '#48A89A'],
              beam: '#E8B85F',
              edgeGradient: 'linear-gradient(90deg, #E8B85F 0%, #4BB5A4 32%, #C76D9E 62%, #9CC46E 86%, #E8B85F 100%)',
              particles: ['#E8B85F', '#4BB5A4', '#C76D9E', '#8FBF6B'],
              kind: 'dab',
              duration: 820
            }
          : {
              ring: ['#D64572', '#4AA89B'],
              beam: '#D64572',
              edgeGradient: 'linear-gradient(90deg, #F0A754 0%, #D64572 32%, #4AA89B 62%, #5C82C9 86%, #F0A754 100%)',
              particles: ['#D64572', '#4AA89B', '#F0A754', '#5C82C9'],
              kind: 'dab',
              duration: 800
            };
      }

      if (style === 'seasons') {
        if (variant === 'spring') {
          return {
            ring: ['#F5A9C2', '#FBD3E1'],
            beam: '#F5A9C2',
            edgeGradient: 'linear-gradient(90deg, #E88AA9 0%, #FFE3EE 34%, #F5C396 66%, #F5A9C2 100%)',
            particles: ['#F7B2C8', '#FCE0EA', '#E88AA9', '#FFD1DF'],
            kind: 'petal',
            duration: 900
          };
        }
        if (variant === 'summer') {
          return {
            ring: ['#5CE1B8', '#D8F279'],
            beam: '#79F0C8',
            edgeGradient: 'linear-gradient(90deg, #46D6A8 0%, #E5FA8C 36%, #72F2CE 68%, #46D6A8 100%)',
            particles: ['#DDF77E', '#74F2C6', '#A7F59E', '#FFF3A1'],
            kind: 'firefly',
            duration: 920
          };
        }
        if (variant === 'autumn') {
          return {
            ring: ['#E8823A', '#D94B38'],
            beam: '#F2A359',
            edgeGradient: 'linear-gradient(90deg, #F5BE58 0%, #E05438 36%, #F09243 68%, #F5BE58 100%)',
            particles: ['#F09243', '#D94E34', '#F5BE58', '#C43E2B'],
            kind: 'leaf',
            duration: 880
          };
        }
        if (variant === 'winter') {
          return {
            ring: ['#8DC8FA', '#DDF0FF'],
            beam: '#B5DEFF',
            edgeGradient: 'linear-gradient(90deg, #6BB2F5 0%, #F0F8FF 36%, #8FA8F8 68%, #6BB2F5 100%)',
            particles: ['#EAF5FF', '#9ED2FF', '#CBE8FF', '#FFFFFF'],
            kind: 'snow',
            duration: 900
          };
        }
        return {
          ring: ['#7BDFF2', '#F2A6C4'],
          beam: '#98E8D8',
          edgeGradient: 'linear-gradient(90deg, #F5A9C2 0%, #6BE8C0 34%, #F5B458 66%, #8DC8FA 100%)',
          particles: ['#F7B2C8', '#8AF0C8', '#F29D4B', '#9ED2FF'],
          kind: 'seasons-all',
          duration: 900
        };
      }

      // 默认 prism 光学棱镜风格：自动跟随当前主题主色（完美适配纯净主题及任意用户自定义主题）
      const primary = readCssColor(['--primary', '--ag-tt-accent', '--accent'], isDark ? '#7EA6FF' : '#4F6EF7');
      const secondary = isDark ? '#6EE7DF' : '#818CF8';
      const warmEdge = isDark ? '#F0C060' : '#E69F45';
      return {
        ring: [primary, secondary],
        beam: primary,
        edgeGradient:
          'linear-gradient(90deg, ' +
          warmEdge +
          ' 0%, ' +
          primary +
          ' 34%, ' +
          secondary +
          ' 66%, ' +
          warmEdge +
          ' 100%)',
        particles: [primary, secondary, isDark ? '#E2E8F0' : '#A5B4FC'],
        kind: 'prism',
        duration: 720
      };
    }

    function teardownCanvas() {
      if (rafId) {
        try { cancelAnimationFrame(rafId); } catch (e) {}
        rafId = 0;
      }
      if (activeCanvas) {
        try {
          activeCanvas.width = 0;
          activeCanvas.height = 0;
          if (activeCanvas.parentNode) activeCanvas.parentNode.removeChild(activeCanvas);
        } catch (e) {}
        activeCanvas = null;
      }
      const stale = document.getElementById(CANVAS_ID);
      if (stale && stale.parentNode) {
        try {
          stale.width = 0;
          stale.height = 0;
          stale.parentNode.removeChild(stale);
        } catch (e) {}
      }
    }

    function clearPulse() {
      if (pulseTimer) {
        clearTimeout(pulseTimer);
        pulseTimer = 0;
      }
      if (activePulseEl) {
        try {
          activePulseEl.classList.remove(PULSE_CLASS);
          activePulseEl.removeAttribute('data-ag-send-fx');
        } catch (e) {}
        activePulseEl = null;
      }
    }

    function getCurrentPalette() {
      const root = document.documentElement;
      const themeId = (root && root.getAttribute('data-ag-theme')) || '';
      const mode = (root && root.getAttribute('data-ag-theme-mode')) || 'light';
      const variant = (root && root.getAttribute('data-ag-theme-variant')) || '';
      const preset = resolveSendEffectPreset(themeId, mode, variant);
      return { preset, palette: buildPaletteForPreset(preset) };
    }

    function teardownGleam() {
      if (gleamRaf) {
        try { cancelAnimationFrame(gleamRaf); } catch (e) {}
        gleamRaf = 0;
      }
      if (gleamBurstTimer) {
        clearTimeout(gleamBurstTimer);
        gleamBurstTimer = 0;
      }
      if (gleamEl && gleamEl.parentNode) {
        try { gleamEl.parentNode.removeChild(gleamEl); } catch (e) {}
      }
      gleamEl = null;
      gleamHost = null;
      cachedRect = null;
      cachedRectAt = 0;
    }

    function ensureGleamOverlay() {
      if (window.__ag_send_effect_enabled === false || isReducedMotion() || !document.body) {
        teardownGleam();
        return null;
      }
      const host =
        document.getElementById(SELECTORS.inputBoxId || 'antigravity.agentSidePanelInputBox') ||
        (document.querySelector && document.querySelector('.surface-composer'));
      if (!host || !host.isConnected) {
        teardownGleam();
        return null;
      }
      if (gleamHost === host && gleamEl && gleamEl.isConnected) {
        return gleamEl;
      }
      teardownGleam();
      // 确保定位上下文存在，避免流光层脱离输入岛
      try {
        const cs = getComputedStyle(host);
        if (cs && cs.position === 'static') {
          host.style.position = 'relative';
        }
      } catch (e) {}
      const el = document.createElement('div');
      el.className = GLEAM_CLASS;
      el.setAttribute('aria-hidden', 'true');
      el.setAttribute('data-ag-no-i18n', '1');
      host.appendChild(el);
      gleamHost = host;
      gleamEl = el;
      syncGleamTheme();
      return el;
    }

    function syncGleamTheme() {
      if (!gleamEl || !gleamEl.isConnected) return;
      const { palette } = getCurrentPalette();
      try {
        gleamEl.style.setProperty('--ag-edge-grad', palette.edgeGradient);
      } catch (e) {}
    }

    function updateGleamFrame() {
      gleamRaf = 0;
      if (document.hidden || window.__ag_send_effect_enabled === false) {
        teardownGleam();
        return;
      }
      const el = ensureGleamOverlay();
      if (!el || !gleamHost || !gleamHost.getBoundingClientRect) return;
      const now = Date.now();
      if (!cachedRect || now - cachedRectAt > 120) {
        cachedRect = gleamHost.getBoundingClientRect();
        cachedRectAt = now;
      }
      if (!cachedRect || cachedRect.width < 24 || cachedRect.height < 16) {
        el.style.setProperty('--ag-gleam-op', '0');
        return;
      }
      const relX = Math.max(0, Math.min(cachedRect.width, lastPointerX - cachedRect.left));
      const relY = Math.max(0, Math.min(cachedRect.height, lastPointerY - cachedRect.top));
      const distY =
        lastPointerY < cachedRect.top
          ? cachedRect.top - lastPointerY
          : lastPointerY > cachedRect.bottom
            ? lastPointerY - cachedRect.bottom
            : 0;
      // 鼠标越靠近输入岛流光越清晰，远距离水平移动时保持柔和的光学响应
      const proximity = Math.max(0.38, 1 - distY / 520);
      el.style.setProperty('--ag-gleam-x', relX.toFixed(1) + 'px');
      el.style.setProperty('--ag-gleam-y', relY.toFixed(1) + 'px');
      el.style.setProperty('--ag-gleam-op', proximity.toFixed(3));
    }

    function triggerGleamBurst() {
      const el = ensureGleamOverlay();
      if (!el) return;
      if (gleamBurstTimer) {
        clearTimeout(gleamBurstTimer);
        gleamBurstTimer = 0;
      }
      el.classList.remove('is-burst');
      void el.offsetWidth;
      el.classList.add('is-burst');
      gleamBurstTimer = setTimeout(() => {
        gleamBurstTimer = 0;
        if (gleamEl && gleamEl.isConnected) gleamEl.classList.remove('is-burst');
      }, 360);
    }

    function findComposerContainer(el) {
      const box = document.getElementById(SELECTORS.inputBoxId || 'antigravity.agentSidePanelInputBox');
      if (box && (!el || box.contains(el))) return box;
      if (el && el.closest) {
        const card = el.closest('[data-testid*="composer"], [data-testid*="input"], form, .rounded-2xl, .rounded-xl');
        if (card) return card;
      }
      return box || el || null;
    }

    function isChatComposerTarget(target) {
      if (!target || target.nodeType !== 1) return false;
      if (target.closest && target.closest('#ag-prompt-palette, #ag-outline-rail, [role="dialog"], [role="listbox"], [role="menu"]')) {
        return false;
      }
      const box = document.getElementById(SELECTORS.inputBoxId || 'antigravity.agentSidePanelInputBox');
      if (box && box.contains(target)) {
        return Boolean(
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          (target.closest && target.closest('[contenteditable="true"], [data-lexical-editor="true"], textarea'))
        );
      }
      if (target.matches && target.matches('[data-lexical-editor="true"], [data-lexical-editor="true"] *')) {
        return true;
      }
      if (target.tagName === 'TEXTAREA' && target.closest && target.closest('form, [class*="composer"], [class*="input"]')) {
        return true;
      }
      return false;
    }

    function composerHasContent(el) {
      if (!el) return false;
      const editor =
        el.tagName === 'TEXTAREA' || el.isContentEditable
          ? el
          : (el.querySelector && el.querySelector('[data-lexical-editor="true"], [contenteditable="true"], textarea')) || el;
      const text =
        editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT'
          ? String(editor.value || '')
          : String(editor.innerText || editor.textContent || '');
      if (text.replace(/[\s\u200B\uFEFF]/g, '').length > 0) return true;
      const container = findComposerContainer(editor);
      if (container && container.querySelector && container.querySelector('img, [data-testid*="attachment"], [data-testid*="chip"]')) {
        return true;
      }
      return false;
    }

    function isSendKeyEvent(e) {
      if (!e) return false;
      if (e.key !== 'Enter') return false;
      if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
      if (e.isComposing || e.keyCode === 229) return false;
      return true;
    }

    function isSendButton(target) {
      if (!target || !target.closest) return false;
      const btn = target.closest('button');
      if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return null;
      if (btn.closest('#ag-prompt-palette, #ag-outline-rail')) return null;
      const meta = (
        (btn.getAttribute('aria-label') || '') +
        ' ' +
        (btn.getAttribute('title') || '') +
        ' ' +
        (btn.getAttribute('data-testid') || '') +
        ' ' +
        (btn.textContent || '')
      ).toLowerCase();
      if (/\b(stop|cancel|abort|pause)\b|停止|取消/.test(meta)) return null;
      const inBox = Boolean(
        document.getElementById(SELECTORS.inputBoxId || 'antigravity.agentSidePanelInputBox')?.contains(btn)
      );
      if (btn.type === 'submit' && inBox) return btn;
      if (/\b(send|submit)\b|发送/.test(meta)) return btn;
      return null;
    }

    function createParticles(originX, originY, spreadW, palette) {
      const count = palette.kind === 'prism' ? 12 : palette.kind === 'ink-drop' ? 16 : 20;
      const list = [];
      for (let i = 0; i < count; i++) {
        const u = count > 1 ? i / (count - 1) : 0.5;
        const jitter = (Math.random() - 0.5) * 0.16;
        const px = originX + (u - 0.5 + jitter) * spreadW;
        const py = originY + (Math.random() - 0.5) * 10;
        const angle = -Math.PI / 2 + (u - 0.5) * 1.35 + (Math.random() - 0.5) * 0.45;
        const speed = 38 + Math.random() * 88;
        const shape =
          palette.kind === 'seasons-all'
            ? ['petal', 'firefly', 'leaf', 'snow'][i % 4]
            : palette.kind;
        list.push({
          x: px,
          y: py,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - (shape === 'firefly' ? 18 : 10),
          size: shape === 'dab' ? 3.2 + Math.random() * 4.2 : 2.1 + Math.random() * 3.4,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 5.2,
          color: palette.particles[i % palette.particles.length],
          shape,
          phase: Math.random() * Math.PI * 2,
          delay: Math.random() * 0.12
        });
      }
      return list;
    }

    function drawParticle(ctx, p, life, tSec) {
      const alpha = life < 0.2 ? life / 0.2 : Math.pow(Math.max(0, 1 - (life - 0.2) / 0.8), 1.45);
      if (alpha <= 0.01) return;
      ctx.save();
      ctx.globalAlpha = alpha * 0.9;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = p.color;

      if (p.shape === 'petal') {
        const s = p.size * (0.9 + 0.2 * (1 - life));
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.bezierCurveTo(s * 0.9, -s * 0.5, s * 0.85, s * 0.7, 0, s);
        ctx.bezierCurveTo(-s * 0.85, s * 0.7, -s * 0.9, -s * 0.5, 0, -s);
        ctx.fill();
      } else if (p.shape === 'leaf') {
        const s = p.size * 1.15;
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.lineTo(s * 0.7, -s * 0.1);
        ctx.lineTo(0, s);
        ctx.lineTo(-s * 0.7, -s * 0.1);
        ctx.closePath();
        ctx.fill();
      } else if (p.shape === 'snow') {
        const s = p.size * 1.05;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        for (let k = 0; k < 3; k++) {
          const a = (k * Math.PI) / 3;
          ctx.moveTo(Math.cos(a) * -s, Math.sin(a) * -s);
          ctx.lineTo(Math.cos(a) * s, Math.sin(a) * s);
        }
        ctx.stroke();
      } else if (p.shape === 'firefly') {
        const pulse = 0.65 + 0.35 * Math.sin(tSec * 14 + p.phase);
        ctx.globalAlpha = alpha * pulse;
        ctx.shadowBlur = 10;
        ctx.shadowColor = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.72, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.shape === 'dab') {
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size * 1.25, p.size * 0.58, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.shape === 'stardust') {
        const s = p.size;
        ctx.shadowBlur = 6;
        ctx.shadowColor = p.color;
        ctx.beginPath();
        ctx.moveTo(0, -s * 1.3);
        ctx.lineTo(s * 0.32, -s * 0.32);
        ctx.lineTo(s * 1.3, 0);
        ctx.lineTo(s * 0.32, s * 0.32);
        ctx.lineTo(0, s * 1.3);
        ctx.lineTo(-s * 0.32, s * 0.32);
        ctx.lineTo(-s * 1.3, 0);
        ctx.lineTo(-s * 0.32, -s * 0.32);
        ctx.closePath();
        ctx.fill();
      } else if (p.shape === 'gold-ink') {
        const glint = 0.55 + 0.45 * Math.abs(Math.cos(tSec * 10 + p.phase));
        ctx.globalAlpha = alpha * glint;
        ctx.fillRect(-p.size * 0.7, -p.size * 0.45, p.size * 1.4, p.size * 0.9);
      } else if (p.shape === 'ink-drop') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (0.75 + 0.35 * life), 0, Math.PI * 2);
        ctx.fill();
      } else {
        // prism / mirror-ripple 细锐光棱菱点
        const s = p.size * 0.9;
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.lineTo(s * 0.55, 0);
        ctx.lineTo(0, s);
        ctx.lineTo(-s * 0.55, 0);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    function playSendEffect(originEl) {
      if (window.__ag_send_effect_enabled === false || !document.body || document.hidden) return;
      const now = Date.now();
      if (now - lastTriggerAt < COOLDOWN_MS) return;
      lastTriggerAt = now;

      const { preset, palette } = getCurrentPalette();
      triggerGleamBurst();

      const container = findComposerContainer(originEl);
      if (container) {
        clearPulse();
        activePulseEl = container;
        container.setAttribute('data-ag-send-fx', preset.style);
        container.classList.remove(PULSE_CLASS);
        void container.offsetWidth;
        container.classList.add(PULSE_CLASS);
        pulseTimer = setTimeout(clearPulse, 460);
      }

      if (isReducedMotion()) return;

      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const rect = container && container.getBoundingClientRect ? container.getBoundingClientRect() : null;
      const hasRect = Boolean(rect && rect.width > 16 && rect.height > 12);
      const originX = hasRect ? rect.left + rect.width * 0.5 : vw * 0.5;
      const originY = hasRect ? rect.top + Math.min(18, rect.height * 0.25) : vh - 110;
      const spreadW = hasRect ? Math.min(rect.width * 0.72, 420) : 260;

      teardownCanvas();
      const canvas = document.createElement('canvas');
      canvas.id = CANVAS_ID;
      canvas.setAttribute('data-ag-no-i18n', '1');
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText =
        'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:9985;';
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(vw * dpr));
      canvas.height = Math.max(1, Math.round(vh * dpr));
      document.body.appendChild(canvas);
      activeCanvas = canvas;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        teardownCanvas();
        return;
      }

      const particles = createParticles(originX, originY, spreadW, palette);
      const duration = palette.duration;
      const startTs = performance.now();
      let prevTs = startTs;

      function frame(ts) {
        if (!activeCanvas || document.hidden) {
          teardownCanvas();
          return;
        }
        const elapsed = ts - startTs;
        const progress = Math.min(1, elapsed / duration);
        const dt = Math.min(0.05, Math.max(0.001, (ts - prevTs) / 1000));
        prevTs = ts;
        const tSec = elapsed / 1000;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, vw, vh);

        // 1. 输入岛顶部扫光束（复刻 obsidian-prism 发射瞬间的光学棱镜扫光）
        const beamP = Math.min(1, progress / 0.52);
        if (beamP < 1) {
          const easeBeam = 1 - Math.pow(1 - beamP, 3);
          const halfSpan = (spreadW * 0.62) * easeBeam;
          const beamAlpha = (1 - beamP) * 0.68;
          const grad = ctx.createLinearGradient(originX - halfSpan, originY, originX + halfSpan, originY);
          grad.addColorStop(0, 'rgba(255,255,255,0)');
          grad.addColorStop(0.5, palette.beam);
          grad.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.save();
          ctx.globalAlpha = beamAlpha;
          ctx.strokeStyle = grad;
          ctx.lineWidth = 2.2 * (1 - beamP * 0.4);
          ctx.beginPath();
          ctx.moveTo(originX - halfSpan, originY);
          ctx.lineTo(originX + halfSpan, originY);
          ctx.stroke();
          ctx.restore();
        }

        // 2. 双层主题光学/墨韵波纹环（阻尼缓出）
        for (let rIdx = 0; rIdx < 2; rIdx++) {
          const rp = Math.max(0, Math.min(1, (progress - rIdx * 0.09) / 0.72));
          if (rp <= 0 || rp >= 1) continue;
          const easeR = 1 - Math.pow(1 - rp, 3.2);
          const rx = 28 + easeR * Math.max(spreadW * 0.55, 130);
          const ry = 10 + easeR * 44;
          ctx.save();
          ctx.globalAlpha = Math.pow(1 - rp, 1.8) * (rIdx === 0 ? 0.5 : 0.32);
          ctx.strokeStyle = palette.ring[rIdx % palette.ring.length];
          ctx.lineWidth = (rIdx === 0 ? 1.8 : 1.2) * (1 - rp * 0.5);
          ctx.beginPath();
          ctx.ellipse(originX, originY, rx, ry, 0, Math.PI, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        // 3. 主题配对微粒物理演进
        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          const pLife = (progress - p.delay) / (1 - p.delay);
          if (pLife <= 0 || pLife >= 1) continue;
          const drag = p.shape === 'firefly' ? 0.96 : 0.94;
          p.vx *= Math.pow(drag, dt * 60);
          p.vy *= Math.pow(drag, dt * 60);
          if (p.shape === 'petal' || p.shape === 'leaf' || p.shape === 'snow') {
            p.vx += Math.sin(tSec * 6.5 + p.phase) * 28 * dt;
            p.vy += 18 * dt;
          } else if (p.shape === 'firefly') {
            p.vx += Math.cos(tSec * 7.5 + p.phase) * 34 * dt;
            p.vy -= 14 * dt;
          } else {
            p.vy += 26 * dt;
          }
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.rot += p.vrot * dt;
          drawParticle(ctx, p, pLife, tSec);
        }

        if (progress < 1) {
          rafId = requestAnimationFrame(frame);
        } else {
          teardownCanvas();
        }
      }

      rafId = requestAnimationFrame(frame);
    }

    const onKeydown = (e) => {
      if (window.__ag_send_effect_enabled === false) return;
      if (!isSendKeyEvent(e)) return;
      const pp = document.getElementById('ag-prompt-palette');
      if (pp && pp.getAttribute('data-visible') === '1') return;
      if (!isChatComposerTarget(e.target)) return;
      if (!composerHasContent(e.target)) return;
      playSendEffect(e.target);
    };

    const onClick = (e) => {
      if (window.__ag_send_effect_enabled === false) return;
      const btn = isSendButton(e && e.target);
      if (!btn) return;
      const container = findComposerContainer(btn);
      if (container && !composerHasContent(container)) return;
      playSendEffect(btn);
    };

    const onPointerMove = (e) => {
      if (!e || document.hidden || window.__ag_send_effect_enabled === false) return;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      if (!gleamRaf) {
        gleamRaf = requestAnimationFrame(updateGleamFrame);
      }
    };

    const onPointerLeave = () => {
      if (gleamEl && gleamEl.isConnected) {
        gleamEl.style.setProperty('--ag-gleam-op', '0');
      }
    };

    const onViewportResize = () => {
      cachedRect = null;
      cachedRectAt = 0;
    };

    const onVisibility = () => {
      if (document.hidden) {
        teardownCanvas();
        clearPulse();
        onPointerLeave();
      }
    };

    if (typeof MutationObserver === 'function' && document.documentElement) {
      themeAttrObserver = new MutationObserver(() => {
        syncGleamTheme();
      });
      try {
        themeAttrObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-ag-theme', 'data-ag-theme-mode', 'data-ag-theme-variant']
        });
      } catch (e) {}
    }

    window.addEventListener('keydown', onKeydown, true);
    document.addEventListener('click', onClick, true);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave, { passive: true });
    window.addEventListener('blur', onPointerLeave);
    window.addEventListener('resize', onViewportResize, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    window.__ag_trigger_send_effect = playSendEffect;
    window.__ag_sync_send_effect_state = function (on) {
      if (on === false) {
        teardownCanvas();
        clearPulse();
        teardownGleam();
      } else {
        syncGleamTheme();
      }
    };
    window.__ag_send_effect_helpers = {
      resolveSendEffectPreset,
      buildPaletteForPreset,
      isSendKeyEvent
    };

    window.__ag_cleanup_send_effect = function () {
      teardownCanvas();
      clearPulse();
      teardownGleam();
      if (themeAttrObserver) {
        try { themeAttrObserver.disconnect(); } catch (e) {}
        themeAttrObserver = null;
      }
      window.removeEventListener('keydown', onKeydown, true);
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('blur', onPointerLeave);
      window.removeEventListener('resize', onViewportResize);
      document.removeEventListener('visibilitychange', onVisibility);
      window.__ag_trigger_send_effect = null;
      window.__ag_sync_send_effect_state = null;
      window.__ag_send_effect_helpers = null;
      window.__ag_cleanup_send_effect = null;
    };

    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(() => {
        if (typeof window.__ag_cleanup_send_effect === 'function') {
          window.__ag_cleanup_send_effect();
        }
      });
    }
  })();
