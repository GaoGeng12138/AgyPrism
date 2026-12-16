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
    ensureStylesAtEndOfHead();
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
