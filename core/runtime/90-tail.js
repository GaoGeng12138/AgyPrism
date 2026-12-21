  window.__AGYPRISM_CTX__ = {
    version: PATCH_VERSION,
    theme: typeof activeThemeId === 'string' && activeThemeId ? activeThemeId : DEFAULT_THEME,
    themes: THEMES.slice(),
    preset: DEFAULT_PRESET,
    config: boot.userConfig && typeof boot.userConfig === 'object' ? boot.userConfig : {},
    modules: Object.assign({}, MODULES),
    telemetryLayout: boot.telemetryLayout || 'compact',
    themeVars: Object.assign({}, THEME_VARS),
    dict: typeof DICT !== 'undefined' ? DICT : {},
    get metrics() {
      return window.__ag_last_metrics || null;
    },
    applyTheme: typeof window.__ag_apply_theme === 'function' ? window.__ag_apply_theme : () => '',
    syncPreset: typeof syncThemePreset === 'function' ? syncThemePreset : () => {},
    ensureMetricsPill: typeof ensureMetricsPill === 'function' ? ensureMetricsPill : () => null,
    onCleanup(fn) {
      if (typeof fn === 'function' && Array.isArray(window.__ag_cleanup_fns)) {
        window.__ag_cleanup_fns.push(fn);
      }
    }
  };

  function runUserCustomScript() {
    if (!MODULES.customJs || typeof boot.customJs !== 'string' || !boot.customJs.trim()) return;
    try {
      const fn = new Function('ctx', 'themeCtx', boot.customJs);
      fn(window.__AGYPRISM_CTX__, window.__AGYPRISM_CTX__);
    } catch (e) {
      try {
        console.error('[AgyPrism] user/custom.js error:', e);
      } catch (err) {}
    }
  }

  const UPDATE_BADGE_CSS =
    'html[data-ag-update-available="1"] [data-ag-studio-entry="1"]{position:relative!important;}' +
    'html[data-ag-update-available="1"] [data-ag-studio-entry="1"]::after{' +
    'content:""!important;position:absolute!important;top:6px!important;right:6px!important;' +
    'width:6px!important;height:6px!important;border-radius:999px!important;' +
    'background:#ef4444!important;box-shadow:0 0 0 1.5px var(--sidebar,rgba(0,0,0,0.25))!important;' +
    'pointer-events:none!important;}';

  function tagStudioSidebarEntry() {
    if (IS_SWARM_PLUGIN_FRAME || !ENABLED || !document.body) return;
    const scope = document.querySelector('aside, .bg-sidebar, [data-testid="sidebar"]') || document.body;
    const btns = scope.querySelectorAll('button, a, [role="button"]');
    for (let i = 0; i < btns.length; i++) {
      const el = btns[i];
      if (!el || typeof el.getAttribute !== 'function') continue;
      const sidecarId = String(el.getAttribute('data-sidecar-id') || '');
      const href = String(el.getAttribute('href') || '');
      const aria = String(el.getAttribute('data-ag-orig-aria-label') || el.getAttribute('aria-label') || '');
      const title = String(el.getAttribute('data-ag-orig-title') || el.getAttribute('title') || '');
      const rawTxt = typeof el.textContent === 'string' ? el.textContent.replace(/\s+/g, ' ').trim() : '';
      const txt = rawTxt.length <= 48 ? rawTxt : '';
      // 仅精确匹配插件导航入口，避免误伤名称含 AgyPrism 的项目或对话项
      const exactEntryRe = /^(?:agyprism(?:\s+studio)?|主题工坊)$/i;
      const isStudio =
        /agyprism/i.test(sidecarId) ||
        /\/studio(?:$|[/?#])/i.test(href) ||
        exactEntryRe.test(aria.trim()) ||
        exactEntryRe.test(title.trim()) ||
        exactEntryRe.test(txt);
      if (isStudio) {
        if (el.getAttribute('data-ag-studio-entry') !== '1') {
          el.setAttribute('data-ag-studio-entry', '1');
        }
      } else if (el.getAttribute('data-ag-studio-entry') === '1') {
        el.removeAttribute('data-ag-studio-entry');
      }
    }
  }

  function setUpdateBadge(avail) {
    if (IS_SWARM_PLUGIN_FRAME || !ENABLED) return;
    const on = Boolean(avail);
    window.__ag_update_available = on;
    const root = document.documentElement;
    if (!on) {
      if (root) root.removeAttribute('data-ag-update-available');
      clearStyleSlot('ag-update-badge-style');
      if (window.__ag_upd_badge_obs) {
        try { window.__ag_upd_badge_obs.disconnect(); } catch (e) {}
        window.__ag_upd_badge_obs = null;
      }
      if (window.__ag_upd_badge_timer) {
        clearTimeout(window.__ag_upd_badge_timer);
        window.__ag_upd_badge_timer = 0;
      }
      try {
        document.querySelectorAll('[data-ag-studio-entry]').forEach((el) => {
          try { el.removeAttribute('data-ag-studio-entry'); } catch (e) {}
        });
      } catch (e) {}
      return;
    }
    if (root) root.setAttribute('data-ag-update-available', '1');
    setStyleSlot('ag-update-badge-style', UPDATE_BADGE_CSS);
    tagStudioSidebarEntry();
    const sidebar = document.querySelector('aside, .bg-sidebar, [data-testid="sidebar"]');
    if (sidebar && !window.__ag_upd_badge_obs && typeof MutationObserver === 'function') {
      try {
        const obs = new MutationObserver(() => {
          if (window.__ag_upd_badge_timer) return;
          window.__ag_upd_badge_timer = setTimeout(() => {
            window.__ag_upd_badge_timer = 0;
            if (window.__ag_update_available) tagStudioSidebarEntry();
          }, 120);
        });
        obs.observe(sidebar, { childList: true, subtree: true });
        window.__ag_upd_badge_obs = obs;
      } catch (e) {}
    }
  }

  window.__ag_set_update_available = setUpdateBadge;

  function finishDomMount() {
    if (MODULES.theme !== false && typeof initThemeHooks === 'function') {
      initThemeHooks();
    } else {
      document.documentElement.removeAttribute('data-ag-theme');
      document.documentElement.removeAttribute('data-ag-theme-variant');
      document.documentElement.removeAttribute('data-ag-preset');
      document.documentElement.removeAttribute('data-ag-theme-mode');
      document.documentElement.removeAttribute('data-ag-icon-pack');
    }
    if (MODULES.i18n && document.body && typeof scanBodyFn === 'function') {
      if (typeof i18nSyncedWithBody === 'undefined' || !i18nSyncedWithBody) {
        scanBodyFn(document.body);
        if (window.__ag_i18n_observer && typeof I18N_OBS_OPTS !== 'undefined') {
          try {
            window.__ag_i18n_observer.observe(document.body, I18N_OBS_OPTS);
          } catch (e) {}
        }
        i18nSyncedWithBody = true;
      }
    } else if (document.body && window.__ag_i18n_applied) {
      restoreAllTranslations(document.body);
    }
    if (!IS_SWARM_PLUGIN_FRAME && typeof checkRouteAndMountMetrics === 'function') {
      checkRouteAndMountMetrics();
    }
    if (!IS_SWARM_PLUGIN_FRAME && window.__ag_update_available === true && typeof window.__ag_set_update_available === 'function') {
      window.__ag_set_update_available(true);
    }
    ensureStylesAtEndOfHead();
    if (!IS_SWARM_PLUGIN_FRAME && ENABLED && typeof window.__ag_maybe_play_intro === 'function') {
      window.__ag_maybe_play_intro();
    }
  }

  if (!document.body) {
    window.__ag_dcl_handler = () => {
      window.__ag_dcl_handler = null;
      window.__ag_body_ready = true;
      finishDomMount();
      runUserCustomScript();
    };
    window.addEventListener('DOMContentLoaded', window.__ag_dcl_handler, { once: true });
  } else {
    window.__ag_body_ready = true;
    finishDomMount();
    runUserCustomScript();
  }

  window.__ag_patch_version = PATCH_VERSION;
})(__AG_BOOT_PAYLOAD__);
