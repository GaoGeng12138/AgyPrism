  // 进入 Antigravity 开场动画：按需创建瞬态 Canvas 2D 棱镜粒子汇聚与光圈揭幕动效，
  // 结束后立即归零画布、解绑监听并卸载 DOM，静置零 CPU/GPU 与零常驻内存占用。
  (function initIntroAnimation() {
    if (typeof IS_SWARM_PLUGIN_FRAME !== 'undefined' && IS_SWARM_PLUGIN_FRAME) return;

    if (typeof window.__ag_cleanup_intro_animation === 'function') {
      try { window.__ag_cleanup_intro_animation(); } catch (e) {}
    }

    const OVERLAY_ID = 'ag-intro-overlay';
    const SESSION_KEY = 'ag_intro_played_v1';
    const TOTAL_MS = 2900;
    const REDUCED_MS = 320;
    const SKIP_FADE_MS = 220;
    const VALID_STYLES = { prism: 1, ink: 1, corona: 1, impasto: 1, seasons: 1 };

    let enabled = !boot || boot.introAnimation !== false;
    window.__ag_intro_animation_enabled = enabled;

    let rafId = 0;
    let fallbackTimer = 0;
    let activeOverlay = null;
    let activeCanvas = null;
    let activeResize = null;
    let activeSkipKey = null;
    let activeSkipPointer = null;
    let activeVisibility = null;
    let running = false;

    function isReducedMotion() {
      try {
        return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (e) {
        return false;
      }
    }

    function hasPlayedInSession() {
      if (window.__ag_intro_played) return true;
      try {
        if (window.sessionStorage && window.sessionStorage.getItem(SESSION_KEY) === '1') {
          return true;
        }
      } catch (e) {}
      return false;
    }

    function markPlayedInSession() {
      window.__ag_intro_played = true;
      try {
        if (window.sessionStorage) {
          window.sessionStorage.setItem(SESSION_KEY, '1');
        }
      } catch (e) {}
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

    function resolveIntroPreset(themeId, mode, variant, themesList) {
      const safeMode = mode === 'dark' ? 'dark' : 'light';
      const safeVariant = String(variant || '').trim().toLowerCase();
      let style = 'prism';
      let themeName = themeId || 'AgyPrism';
      const list = Array.isArray(themesList)
        ? themesList
        : (typeof THEMES !== 'undefined' && Array.isArray(THEMES) ? THEMES : []);
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (m && m.id === themeId) {
          if (typeof m.name === 'string' && m.name.trim()) themeName = m.name.trim();
          if (typeof m.sendEffect === 'string') {
            const cand = m.sendEffect.trim().toLowerCase();
            if (VALID_STYLES[cand]) style = cand;
          }
          break;
        }
      }
      return { style, mode: safeMode, variant: safeVariant, themeName };
    }

    function buildIntroPalette(preset) {
      const { style, mode, variant } = preset;
      const isDark = mode === 'dark';

      if (style === 'ink') {
        return isDark
          ? {
              bg: '#0E0F12',
              bgGlow: 'rgba(224, 178, 76, 0.16)',
              primary: '#F0C76B',
              secondary: '#D4583B',
              tertiary: '#E8D5A8',
              text: '#F5EFE2',
              subtext: 'rgba(240, 199, 107, 0.78)',
              particles: ['#F4D27A', '#D9A23D', '#E8BA55', '#C84B31', '#F7E7C4'],
              kind: 'gold-ink'
            }
          : {
              bg: '#F4F0E6',
              bgGlow: 'rgba(184, 59, 42, 0.12)',
              primary: '#262A30',
              secondary: '#B83B2A',
              tertiary: '#5C646E',
              text: '#1E2228',
              subtext: 'rgba(184, 59, 42, 0.82)',
              particles: ['#2C3036', '#4E5660', '#B83B2A', '#7A828C', '#D05A47'],
              kind: 'ink'
            };
      }

      if (style === 'corona') {
        return isDark
          ? {
              bg: '#080B16',
              bgGlow: 'rgba(242, 184, 87, 0.18)',
              primary: '#F7CE76',
              secondary: '#7E8CE0',
              tertiary: '#B388EB',
              text: '#F5F7FF',
              subtext: 'rgba(247, 206, 118, 0.80)',
              particles: ['#FFE09E', '#F2B857', '#9AA8F2', '#DCE3FF', '#B388EB'],
              kind: 'corona'
            }
          : {
              bg: '#EEF2F8',
              bgGlow: 'rgba(110, 127, 196, 0.16)',
              primary: '#5C72C4',
              secondary: '#4EA8B8',
              tertiary: '#C98BB8',
              text: '#1D2538',
              subtext: 'rgba(92, 114, 196, 0.82)',
              particles: ['#6E7FC4', '#4EA8B8', '#D6A4C4', '#E8B48A', '#8CA0E0'],
              kind: 'corona'
            };
      }

      if (style === 'impasto') {
        return isDark
          ? {
              bg: '#141210',
              bgGlow: 'rgba(224, 152, 86, 0.16)',
              primary: '#E5A25D',
              secondary: '#5D8FC9',
              tertiary: '#D96B52',
              text: '#F6F0E6',
              subtext: 'rgba(229, 162, 93, 0.78)',
              particles: ['#E5A25D', '#5D8FC9', '#D96B52', '#F2D09B', '#8CB4E0'],
              kind: 'impasto'
            }
          : {
              bg: '#F3EDE2',
              bgGlow: 'rgba(196, 118, 62, 0.14)',
              primary: '#2F4D7D',
              secondary: '#C96A3B',
              tertiary: '#D6A14A',
              text: '#231F1B',
              subtext: 'rgba(201, 106, 59, 0.84)',
              particles: ['#2F4D7D', '#C96A3B', '#D6A14A', '#5C82B5', '#E08B58'],
              kind: 'impasto'
            };
      }

      if (style === 'seasons') {
        if (variant === 'spring') {
          return {
            bg: isDark ? '#121017' : '#FAF3F5',
            bgGlow: isDark ? 'rgba(244, 166, 194, 0.18)' : 'rgba(232, 134, 168, 0.16)',
            primary: isDark ? '#F5B0C8' : '#D4628B',
            secondary: isDark ? '#8BD4B8' : '#4E9E82',
            tertiary: '#FCE0EA',
            text: isDark ? '#FDF4F7' : '#2C1C23',
            subtext: isDark ? 'rgba(245, 176, 200, 0.82)' : 'rgba(212, 98, 139, 0.82)',
            particles: ['#F7B9CE', '#E885A8', '#8BD4B8', '#FFE4EE', '#F2A3BE'],
            kind: 'seasons'
          };
        }
        if (variant === 'summer') {
          return {
            bg: isDark ? '#0A1412' : '#EEF8F4',
            bgGlow: isDark ? 'rgba(116, 224, 168, 0.18)' : 'rgba(46, 168, 128, 0.15)',
            primary: isDark ? '#7CE8B4' : '#1F8A68',
            secondary: isDark ? '#F2DF74' : '#D9A726',
            tertiary: '#6ED4E8',
            text: isDark ? '#F0FBF6' : '#132A24',
            subtext: isDark ? 'rgba(124, 232, 180, 0.82)' : 'rgba(31, 138, 104, 0.82)',
            particles: ['#7CE8B4', '#F2DF74', '#6ED4E8', '#B8F5D4', '#4EC99E'],
            kind: 'seasons'
          };
        }
        if (variant === 'autumn') {
          return {
            bg: isDark ? '#160E0B' : '#FBF3EA',
            bgGlow: isDark ? 'rgba(235, 130, 72, 0.18)' : 'rgba(214, 96, 48, 0.15)',
            primary: isDark ? '#F09A5E' : '#C7522A',
            secondary: isDark ? '#E8C15A' : '#D48A28',
            tertiary: '#D95B43',
            text: isDark ? '#FDF5EE' : '#2C1A12',
            subtext: isDark ? 'rgba(240, 154, 94, 0.82)' : 'rgba(199, 82, 42, 0.82)',
            particles: ['#F09A5E', '#E8C15A', '#D95B43', '#F7C98B', '#C94D34'],
            kind: 'seasons'
          };
        }
        if (variant === 'winter') {
          return {
            bg: isDark ? '#0B111B' : '#EFF5FC',
            bgGlow: isDark ? 'rgba(138, 198, 255, 0.18)' : 'rgba(84, 146, 214, 0.15)',
            primary: isDark ? '#98D0FF' : '#3B7CC4',
            secondary: isDark ? '#C8E6FF' : '#6AA4DE',
            tertiary: '#E4F2FF',
            text: isDark ? '#F2F8FF' : '#152436',
            subtext: isDark ? 'rgba(152, 208, 255, 0.82)' : 'rgba(59, 124, 196, 0.82)',
            particles: ['#98D0FF', '#C8E6FF', '#E4F2FF', '#74B4F2', '#B2DCFF'],
            kind: 'seasons'
          };
        }
        return {
          bg: isDark ? '#0E1018' : '#F4F5F8',
          bgGlow: isDark ? 'rgba(148, 186, 245, 0.18)' : 'rgba(104, 138, 212, 0.14)',
          primary: isDark ? '#92C5FF' : '#4A79C8',
          secondary: isDark ? '#F2A3BE' : '#D46A92',
          tertiary: isDark ? '#8BD4B8' : '#E09A48',
          text: isDark ? '#F6F7FB' : '#1C2230',
          subtext: isDark ? 'rgba(182, 208, 248, 0.80)' : 'rgba(74, 121, 200, 0.80)',
          particles: ['#F5B0C8', '#7CE8B4', '#F09A5E', '#98D0FF', '#E8C15A'],
          kind: 'seasons'
        };
      }

      // Default: Prism (classic & custom themes, picking up --ag-accent when available)
      const accent = readCssColor(['--ag-accent', '--primary'], isDark ? '#66D9FF' : '#3B6EE8');
      return isDark
        ? {
            bg: '#090B12',
            bgGlow: 'rgba(98, 180, 255, 0.18)',
            primary: accent,
            secondary: '#A78BFA',
            tertiary: '#38BDF8',
            text: '#F4F7FF',
            subtext: 'rgba(164, 210, 255, 0.80)',
            particles: [accent, '#38BDF8', '#A78BFA', '#F472B6', '#FBBF24'],
            kind: 'prism'
          }
        : {
            bg: '#F4F6FB',
            bgGlow: 'rgba(76, 124, 240, 0.14)',
            primary: accent,
            secondary: '#7C5CE8',
            tertiary: '#0EA5E9',
            text: '#141B2D',
            subtext: 'rgba(59, 110, 232, 0.78)',
            particles: [accent, '#0EA5E9', '#7C5CE8', '#EC4899', '#F59E0B'],
            kind: 'prism'
          };
    }

    function teardown() {
      running = false;
      if (rafId) {
        try { cancelAnimationFrame(rafId); } catch (e) {}
        rafId = 0;
      }
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = 0;
      }
      if (activeResize) {
        try { window.removeEventListener('resize', activeResize); } catch (e) {}
        activeResize = null;
      }
      if (activeSkipKey) {
        try { window.removeEventListener('keydown', activeSkipKey, true); } catch (e) {}
        activeSkipKey = null;
      }
      if (activeSkipPointer) {
        try { window.removeEventListener('pointerdown', activeSkipPointer, true); } catch (e) {}
        activeSkipPointer = null;
      }
      if (activeVisibility) {
        try { document.removeEventListener('visibilitychange', activeVisibility); } catch (e) {}
        activeVisibility = null;
      }
      if (activeCanvas) {
        try {
          activeCanvas.width = 0;
          activeCanvas.height = 0;
        } catch (e) {}
        activeCanvas = null;
      }
      if (activeOverlay) {
        try {
          if (activeOverlay.parentNode) activeOverlay.parentNode.removeChild(activeOverlay);
        } catch (e) {}
        activeOverlay = null;
      }
    }

    function easeOutCubic(t) {
      const p = 1 - Math.max(0, Math.min(1, t));
      return 1 - p * p * p;
    }

    function easeInOutQuart(t) {
      const x = Math.max(0, Math.min(1, t));
      return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
    }

    function easeOutExpo(t) {
      const x = Math.max(0, Math.min(1, t));
      return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
    }

    function createParticles(count, palette, cx, cy, maxR) {
      const list = [];
      const golden = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < count; i++) {
        const angle = i * golden + (Math.random() - 0.5) * 0.45;
        const startDist = maxR * (0.28 + Math.random() * 0.68);
        const orbitDist = 34 + Math.random() * 68;
        const burstDist = maxR * (0.45 + Math.random() * 0.72);
        const swirl = (i % 2 === 0 ? 1 : -1) * (1.1 + Math.random() * 1.4);
        list.push({
          angle,
          startDist,
          orbitDist,
          burstDist,
          swirl,
          size: 1.5 + Math.random() * 2.8,
          color: palette.particles[i % palette.particles.length],
          alpha: 0.52 + Math.random() * 0.48,
          lift: 18 + Math.random() * 72,
          phase: Math.random() * Math.PI * 2,
          cx,
          cy
        });
      }
      return list;
    }

    function drawPrismEmblem(ctx, cx, cy, scale, alpha, sheenProgress, palette) {
      if (alpha <= 0.004 || scale <= 0.01) return;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.globalAlpha = alpha;

      // Outer luminous diamond/apex prism
      const h = 44;
      const w = 36;
      const drawApexPath = () => {
        ctx.beginPath();
        ctx.moveTo(0, -h);
        ctx.lineTo(w, h * 0.62);
        ctx.lineTo(0, h * 0.24);
        ctx.lineTo(-w, h * 0.62);
        ctx.closePath();
      };

      // Subtle inner glow
      const grad = ctx.createLinearGradient(-w, -h, w, h);
      grad.addColorStop(0, palette.primary);
      grad.addColorStop(0.5, palette.secondary);
      grad.addColorStop(1, palette.tertiary);

      ctx.save();
      ctx.shadowColor = palette.primary;
      ctx.shadowBlur = 22;
      drawApexPath();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = grad;
      ctx.stroke();
      ctx.restore();

      // Translucent facet fill
      drawApexPath();
      const facetGrad = ctx.createLinearGradient(0, -h, 0, h * 0.62);
      facetGrad.addColorStop(0, palette.primary);
      facetGrad.addColorStop(1, palette.secondary);
      ctx.save();
      ctx.globalAlpha = alpha * 0.16;
      ctx.fillStyle = facetGrad;
      ctx.fill();
      ctx.restore();

      // Center vertical ridge & inner inverted chevron (anti-gravity lift motif)
      ctx.beginPath();
      ctx.moveTo(0, -h);
      ctx.lineTo(0, h * 0.24);
      ctx.moveTo(-w * 0.46, h * 0.18);
      ctx.lineTo(0, -h * 0.36);
      ctx.lineTo(w * 0.46, h * 0.18);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = palette.tertiary;
      ctx.globalAlpha = alpha * 0.85;
      ctx.stroke();

      // Core singularity diamond
      ctx.beginPath();
      ctx.moveTo(0, -10);
      ctx.lineTo(7, 0);
      ctx.lineTo(0, 10);
      ctx.lineTo(-7, 0);
      ctx.closePath();
      ctx.fillStyle = palette.text;
      ctx.globalAlpha = alpha * 0.92;
      ctx.fill();

      // Diagonal specular sheen sweep across emblem
      if (sheenProgress > 0 && sheenProgress < 1) {
        ctx.save();
        drawApexPath();
        ctx.clip();
        const sx = -w * 2.2 + sheenProgress * w * 4.4;
        const sheenGrad = ctx.createLinearGradient(sx - 24, -h, sx + 24, h);
        sheenGrad.addColorStop(0, 'rgba(255,255,255,0)');
        sheenGrad.addColorStop(0.5, 'rgba(255,255,255,0.72)');
        sheenGrad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = sheenGrad;
        ctx.globalAlpha = alpha * 0.78;
        ctx.fillRect(-w * 1.4, -h * 1.2, w * 2.8, h * 2.2);
        ctx.restore();
      }

      ctx.restore();
    }

    function playIntroAnimation(opts) {
      const options = opts && typeof opts === 'object' ? opts : {};
      const force = Boolean(options.force);

      if (typeof IS_SWARM_PLUGIN_FRAME !== 'undefined' && IS_SWARM_PLUGIN_FRAME) return false;
      if (!force && !enabled) return false;
      if (!force && hasPlayedInSession()) return false;
      if (!document.body || document.hidden) return false;

      teardown();
      markPlayedInSession();
      running = true;

      const root = document.documentElement;
      const themeId = (root && root.getAttribute('data-ag-theme')) || (boot && boot.theme) || 'classic';
      const mode = (root && root.getAttribute('data-ag-theme-mode')) || (boot && boot.preset) || 'dark';
      const variant = (root && root.getAttribute('data-ag-theme-variant')) || '';
      const preset = resolveIntroPreset(themeId, mode, variant);
      const palette = buildIntroPalette(preset);
      const reduced = isReducedMotion();

      const overlay = document.createElement('div');
      overlay.id = OVERLAY_ID;
      overlay.setAttribute('aria-hidden', 'true');
      overlay.style.cssText =
        'position:fixed;inset:0;z-index:2147483640;pointer-events:auto;overflow:hidden;' +
        'display:flex;align-items:center;justify-content:center;user-select:none;' +
        'contain:strict;will-change:opacity;';

      if (reduced) {
        overlay.style.background = palette.bg;
        overlay.style.opacity = '0.92';
        overlay.style.transition = `opacity ${REDUCED_MS}ms ease-out`;
        document.body.appendChild(overlay);
        activeOverlay = overlay;
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (activeOverlay) {
            activeOverlay.style.pointerEvents = 'none';
            activeOverlay.style.opacity = '0';
          }
        });
        fallbackTimer = setTimeout(teardown, REDUCED_MS + 60);
        return true;
      }

      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;';
      overlay.appendChild(canvas);

      // Minimal GPU-composited wordmark container (transform + opacity only)
      const labelWrap = document.createElement('div');
      labelWrap.style.cssText =
        'position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;' +
        'margin-top:118px;pointer-events:none;will-change:transform,opacity;opacity:0;';

      const titleEl = document.createElement('div');
      titleEl.textContent = 'ANTIGRAVITY';
      titleEl.style.cssText =
        `font-family:var(--font-sans,system-ui,-apple-system,"Segoe UI",sans-serif);` +
        `font-size:18px;font-weight:600;letter-spacing:0.42em;padding-left:0.42em;` +
        `color:${palette.text};line-height:1.2;text-shadow:0 0 24px ${palette.bgGlow};`;

      const subEl = document.createElement('div');
      subEl.textContent = `AGYPRISM · ${preset.themeName.toUpperCase()}`;
      subEl.style.cssText =
        `margin-top:7px;font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);` +
        `font-size:10.5px;font-weight:500;letter-spacing:0.24em;padding-left:0.24em;` +
        `color:${palette.subtext};opacity:0.86;`;

      labelWrap.appendChild(titleEl);
      labelWrap.appendChild(subEl);
      overlay.appendChild(labelWrap);

      const skipHint = document.createElement('div');
      skipHint.textContent = '点击或按 Esc 跳过';
      skipHint.style.cssText =
        `position:absolute;bottom:28px;left:50%;transform:translate3d(-50%,0,0);` +
        `font-family:var(--font-sans,system-ui,-apple-system,"Segoe UI",sans-serif);` +
        `font-size:11px;letter-spacing:0.14em;color:${palette.subtext};` +
        `opacity:0;pointer-events:none;will-change:opacity;`;
      overlay.appendChild(skipHint);
      document.body.appendChild(overlay);

      activeOverlay = overlay;
      activeCanvas = canvas;

      const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d', { alpha: true }) : null;
      if (!ctx) {
        teardown();
        return false;
      }

      let width = Math.max(1, window.innerWidth || 1280);
      let height = Math.max(1, window.innerHeight || 720);
      let dpr = Math.min(window.devicePixelRatio || 1, 2);

      function syncSize() {
        width = Math.max(1, window.innerWidth || 1280);
        height = Math.max(1, window.innerHeight || 720);
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      syncSize();

      const maxR = Math.hypot(width * 0.5, height * 0.5);
      const particles = createParticles(64, palette, width * 0.5, height * 0.5 - 18, maxR);
      const rayCount = 8;

      let startAt = 0;
      let skipAt = 0;

      function requestSkip() {
        if (!running || skipAt) return;
        skipAt = performance.now();
        if (activeOverlay) activeOverlay.style.pointerEvents = 'none';
      }

      activeResize = syncSize;
      activeSkipKey = (e) => {
        if (e && (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter')) {
          requestSkip();
        }
      };
      activeSkipPointer = () => { requestSkip(); };
      activeVisibility = () => {
        if (document.hidden) teardown();
      };

      window.addEventListener('resize', activeResize, { passive: true });
      window.addEventListener('keydown', activeSkipKey, true);
      window.addEventListener('pointerdown', activeSkipPointer, true);
      document.addEventListener('visibilitychange', activeVisibility);

      // Safety fallback in case rAF is throttled
      fallbackTimer = setTimeout(teardown, TOTAL_MS + 450);

      function frame(now) {
        if (!running || !activeCanvas) return;
        if (!startAt) startAt = now;

        let skipAlpha = 1;
        if (skipAt) {
          const skipElapsed = now - skipAt;
          if (skipElapsed >= SKIP_FADE_MS) {
            teardown();
            return;
          }
          skipAlpha = 1 - easeOutCubic(skipElapsed / SKIP_FADE_MS);
        }

        const elapsed = now - startAt;
        const t = Math.min(1, elapsed / TOTAL_MS);

        if (t >= 1) {
          teardown();
          return;
        }

        // Release pointer events early during reveal so user can interact seamlessly
        if (t >= 0.74 && activeOverlay && activeOverlay.style.pointerEvents !== 'none') {
          activeOverlay.style.pointerEvents = 'none';
        }

        const cx = width * 0.5;
        const cy = height * 0.5 - 18;
        const currentMaxR = Math.hypot(width * 0.5, height * 0.5);

        ctx.clearRect(0, 0, width, height);

        // Stage timings (TOTAL_MS = 2900ms):
        // 0.00 - 0.32 (~0.93s) : Gravity convergence & singularity charge
        // 0.30 - 0.72 (~1.22s) : Ignition shockwave, prism emblem, sheen & ceremonial wordmark hold
        // 0.72 - 1.00 (~0.81s) : Anti-gravity lift & iris aperture dissolve reveal
        const convergeP = Math.min(1, t / 0.32);
        const igniteP = t < 0.30 ? 0 : Math.min(1, (t - 0.30) / 0.42);
        const revealP = t < 0.72 ? 0 : Math.min(1, (t - 0.72) / 0.28);

        const veilAlpha = (1 - easeInOutQuart(revealP)) * skipAlpha;

        // 1. Background curtain with subtle ambient radial aura
        if (veilAlpha > 0.004) {
          ctx.save();
          ctx.globalAlpha = veilAlpha;
          ctx.fillStyle = palette.bg;
          ctx.fillRect(0, 0, width, height);

          // Central ambient nebula glow
          const glowR = currentMaxR * (0.28 + easeOutExpo(igniteP) * 0.36);
          const aura = ctx.createRadialGradient(cx, cy, 4, cx, cy, glowR);
          aura.addColorStop(0, palette.bgGlow);
          aura.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = aura;
          ctx.fillRect(0, 0, width, height);

          // Iris aperture cut-out during final reveal for a crisp portal-opening sensation
          if (revealP > 0.02) {
            const apertureR = easeInOutQuart(revealP) * currentMaxR * 1.12;
            ctx.globalCompositeOperation = 'destination-out';
            const hole = ctx.createRadialGradient(cx, cy, Math.max(0, apertureR * 0.55), cx, cy, Math.max(1, apertureR));
            hole.addColorStop(0, 'rgba(0,0,0,1)');
            hole.addColorStop(0.75, 'rgba(0,0,0,0.85)');
            hole.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = hole;
            ctx.beginPath();
            ctx.arc(cx, cy, apertureR, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        // 2. Concentric orbital rings contracting into ignition
        const ringAlpha = (t < 0.30 ? easeOutCubic(convergeP) * 0.48 : (1 - easeOutCubic(igniteP)) * 0.58) * skipAlpha;
        if (ringAlpha > 0.005) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.globalAlpha = ringAlpha;
          const r1 = 150 - easeOutCubic(convergeP) * 86 + easeOutExpo(igniteP) * 28;
          ctx.beginPath();
          ctx.arc(0, 0, Math.max(12, r1), 0, Math.PI * 2);
          ctx.lineWidth = 1.1;
          ctx.strokeStyle = palette.primary;
          ctx.stroke();

          ctx.rotate(t * 2.4);
          ctx.setLineDash([18, 14]);
          ctx.beginPath();
          ctx.arc(0, 0, Math.max(18, r1 * 1.24), 0, Math.PI * 2);
          ctx.lineWidth = 1;
          ctx.strokeStyle = palette.secondary;
          ctx.stroke();
          ctx.restore();
        }

        // 3. Ignition prismatic rays & shockwave ring
        if (igniteP > 0 && igniteP < 1) {
          const waveEase = easeOutExpo(igniteP);
          const waveAlpha = Math.sin(igniteP * Math.PI) * (1 - revealP * 0.6) * skipAlpha;
          if (waveAlpha > 0.005) {
            ctx.save();
            // Primary shockwave ring
            const shockR = 26 + waveEase * Math.min(width, height) * 0.44;
            ctx.beginPath();
            ctx.arc(cx, cy, shockR, 0, Math.PI * 2);
            ctx.lineWidth = Math.max(0.8, 3.2 * (1 - waveEase));
            ctx.strokeStyle = palette.primary;
            ctx.globalAlpha = waveAlpha * 0.78;
            ctx.stroke();

            // Secondary chromatic ring
            const shockR2 = 18 + waveEase * Math.min(width, height) * 0.34;
            ctx.beginPath();
            ctx.arc(cx, cy, shockR2, 0, Math.PI * 2);
            ctx.lineWidth = Math.max(0.6, 2.0 * (1 - waveEase));
            ctx.strokeStyle = palette.secondary;
            ctx.globalAlpha = waveAlpha * 0.55;
            ctx.stroke();

            // Dispersion light rays
            ctx.translate(cx, cy);
            ctx.rotate(igniteP * 0.22);
            for (let i = 0; i < rayCount; i++) {
              const a = (i / rayCount) * Math.PI * 2;
              const inner = 24 + waveEase * 56;
              const outer = inner + 44 + waveEase * 120;
              const rg = ctx.createLinearGradient(
                Math.cos(a) * inner, Math.sin(a) * inner,
                Math.cos(a) * outer, Math.sin(a) * outer
              );
              rg.addColorStop(0, i % 2 === 0 ? palette.primary : palette.secondary);
              rg.addColorStop(1, 'rgba(0,0,0,0)');
              ctx.beginPath();
              ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
              ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
              ctx.lineWidth = 1.5 * (1 - igniteP * 0.65);
              ctx.strokeStyle = rg;
              ctx.globalAlpha = waveAlpha * 0.46;
              ctx.stroke();
            }
            ctx.restore();
          }
        }

        // 4. Orbital & Anti-Gravity Particles
        const pFade = (1 - easeInOutQuart(revealP)) * skipAlpha;
        if (pFade > 0.005) {
          ctx.save();
          for (let i = 0; i < particles.length; i++) {
            const p = particles[i];
            let dist;
            let ang;
            let liftY = 0;
            if (t < 0.32) {
              const k = easeOutCubic(convergeP);
              dist = p.startDist + (p.orbitDist - p.startDist) * k;
              ang = p.angle + p.swirl * (1 - k) * 0.95;
            } else {
              const expandP = Math.min(1, (t - 0.32) / 0.68);
              const k = easeOutExpo(expandP);
              dist = p.orbitDist + (p.burstDist - p.orbitDist) * k;
              ang = p.angle + p.swirl * expandP * 0.42;
              liftY = -p.lift * expandP * expandP;
            }
            const x = cx + Math.cos(ang) * dist;
            const y = cy + Math.sin(ang) * dist + liftY;
            const prevDist = t < 0.32 ? dist + 15 * (1 - convergeP) : Math.max(0, dist - 20 * (1 - revealP));
            const px = cx + Math.cos(ang - 0.04 * Math.sign(p.swirl)) * prevDist;
            const py = cy + Math.sin(ang - 0.04 * Math.sign(p.swirl)) * prevDist + liftY * 0.85;

            ctx.globalAlpha = p.alpha * pFade * (t < 0.12 ? t / 0.12 : 1);
            ctx.strokeStyle = p.color;
            ctx.lineWidth = p.size * 0.75;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(x, y);
            ctx.stroke();

            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(x, y, p.size * 0.55, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        // 5. Center Antigravity Prism Emblem
        const emblemIn = easeOutCubic(Math.min(1, t / 0.34));
        const emblemOut = easeInOutQuart(revealP);
        const emblemScale = (0.58 + emblemIn * 0.42) * (1 + emblemOut * 0.22);
        const emblemAlpha = emblemIn * (1 - emblemOut) * skipAlpha;
        const sheenP = t < 0.34 ? 0 : Math.min(1, (t - 0.34) / 0.32);
        const emblemFloatY = -easeOutCubic(Math.max(0, t - 0.30) / 0.70) * 14;
        drawPrismEmblem(ctx, cx, cy + emblemFloatY, emblemScale, emblemAlpha, sheenP, palette);

        // 6. Sync GPU-composited wordmark & subtle skip hint
        const labelIn = t < 0.28 ? 0 : easeOutCubic(Math.min(1, (t - 0.28) / 0.22));
        const labelOut = easeInOutQuart(Math.min(1, revealP * 1.15));
        const labelAlpha = labelIn * (1 - labelOut) * skipAlpha;
        const labelY = (1 - labelIn) * 16 - labelOut * 16;
        labelWrap.style.opacity = labelAlpha.toFixed(3);
        labelWrap.style.transform = `translate3d(0, ${labelY.toFixed(1)}px, 0)`;

        const hintIn = t < 0.22 ? 0 : Math.min(1, (t - 0.22) / 0.16);
        const hintOut = t < 0.66 ? 0 : Math.min(1, (t - 0.66) / 0.14);
        skipHint.style.opacity = (hintIn * (1 - hintOut) * 0.48 * skipAlpha).toFixed(3);

        rafId = requestAnimationFrame(frame);
      }

      rafId = requestAnimationFrame(frame);
      return true;
    }

    function maybePlayOnEntry() {
      if (!enabled) return false;
      return playIntroAnimation({ force: false });
    }

    window.__ag_play_intro_animation = playIntroAnimation;
    window.__ag_maybe_play_intro = maybePlayOnEntry;
    window.__ag_sync_intro_animation_state = function (on) {
      enabled = on !== false;
      window.__ag_intro_animation_enabled = enabled;
      if (!enabled && running) {
        teardown();
      }
    };
    window.__ag_intro_animation_helpers = {
      resolveIntroPreset,
      buildIntroPalette,
      hasPlayedInSession,
      markPlayedInSession,
      teardown
    };
    window.__ag_cleanup_intro_animation = function () {
      teardown();
      window.__ag_play_intro_animation = null;
      window.__ag_maybe_play_intro = null;
      window.__ag_sync_intro_animation_state = null;
      window.__ag_intro_animation_helpers = null;
      window.__ag_cleanup_intro_animation = null;
    };

    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(() => {
        if (typeof window.__ag_cleanup_intro_animation === 'function') {
          window.__ag_cleanup_intro_animation();
        }
      });
    }
  })();
