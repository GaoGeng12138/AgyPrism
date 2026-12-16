  // Hook source is accepted exclusively from the app-only MCP call. Cached HTML
  // and ordinary settings/tool messages never supply executable user content.
  const studioSync = (() => {
    let cursor = '';
    let inFlight = false;
    let stopped = false;
    let timer = 0;
    let epoch = 0;
    let snapshot = '';
    let warned = false;

    function key(theme) {
      return theme && theme.hasScene && theme.hookRevision ? theme.source + ':' + theme.hookRevision : '';
    }

    function reconcile(data) {
      const allowed = data.config && data.config.modules && data.config.modules.customJs === true;
      // Boot and open_studio can hydrate the same snapshot while its first
      // hook request is pending. Keep snapshot identity separate from the
      // request cursor, which must be empty until missing factories arrive.
      const identity = JSON.stringify([
        data.cursor, allowed, data.themes.map((t) => [t.id, t.revision, t.source, key(t)])
      ]);
      if (identity !== snapshot) {
        snapshot = identity;
        ++epoch;
      }
      cursor = data.cursor || '';
      for (const id of Object.keys(studioHookKeys)) {
        const next = data.themes.find((t) => t.id === id);
        // Retain a same-source factory until its replacement is registered.
        if (!next || !key(next) || !studioHookKeys[id].startsWith(next.source + ':') || (next.source === 'user' && !allowed)) {
          StudioSceneEngine.invalidate(id);
          delete THEME_HOOKS[id];
          delete studioHookKeys[id];
        }
      }
      for (const t of data.themes) {
        if (key(t) && studioHookKeys[t.id] !== key(t) && (allowed || t.source === 'builtin')) cursor = '';
      }
    }

    function register(body) {
      // A separate script keeps a bad factory out of the Studio bootstrap.
      const script = document.createElement('script');
      script.textContent = 'document.currentScript.factory = function(ctx) {\n"use strict";\n' + body + '\n};';
      try {
        document.head.appendChild(script);
        if (typeof script.factory !== 'function') throw new Error('无法加载场景脚本');
        return script.factory;
      } finally {
        script.remove();
      }
    }

    function hasPendingBackdropTimers() {
      return Boolean(st.backdropSaveTimers && Object.keys(st.backdropSaveTimers).length > 0);
    }

    async function refresh() {
      if (stopped || document.hidden || !mcpConnected || inFlight || st.themeSaving || st.pendingSaveCount || st.settingsInFlight || hasPendingBackdropTimers()) return;
      inFlight = true;
      const seq = epoch;
      const save = st.settingsSaveSeq;
      try {
        const reply = await mcpApp.callServerTool({
          name: 'studio_sync_themes',
          arguments: { cursor, known: Object.assign({}, studioHookKeys) }
        });
        if (stopped || seq !== epoch || save !== st.settingsSaveSeq || st.themeSaving || st.pendingSaveCount || st.settingsInFlight || hasPendingBackdropTimers()) return;
        const update = reply && reply.structuredContent;
        if (!update || reply.isError || !update.cursor) throw new Error('主题同步失败');
        if (!update.settings) {
          warned = false;
          return;
        }
        const data = update.settings;
        const allowed = data.config.modules.customJs === true;
        const changed = [];
        let failed = '';
        for (const t of data.themes) {
          if (!key(t) || studioHookKeys[t.id] === key(t) || (!allowed && t.source === 'user')) continue;
          const body = update.hooks && update.hooks[t.id];
          if (typeof body !== 'string') {
            failed = t.name + ' · 缺少场景脚本';
            continue;
          }
          try {
            changed.push([t, register(body)]);
          } catch (e) {
            failed = t.name + ' · ' + e.message;
          }
        }
        for (const [t, factory] of changed) {
          StudioSceneEngine.invalidate(t.id);
          THEME_HOOKS[t.id] = factory;
          studioHookKeys[t.id] = key(t);
        }
        if (changed.length) st.themesSig = '';
        applySettingsData({ ...data, cursor: update.cursor }, false, update.themeCss, update.previewCss);
        if (failed && !warned) showToast(failed, true);
        warned = Boolean(failed);
      } catch (e) {
        if (stopped || seq !== epoch || save !== st.settingsSaveSeq) return;
        if (!warned) showToast('主题同步失败，正在重试', true);
        warned = true;
      } finally {
        inFlight = false;
      }
    }
    return {
      reconcile,
      refresh,
      start() {
        if (timer || stopped) return;
        refresh();
        timer = setInterval(refresh, 1500);
      },
      stop() {
        stopped = true;
        clearInterval(timer);
      }
    };
  })();
