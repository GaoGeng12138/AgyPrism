  function bindEvents() {
    const tabBtns = dom.tabBtns.length ? dom.tabBtns : document.querySelectorAll('.ag-st-tab[data-tab]');
    for (let i = 0; i < tabBtns.length; i++) {
      tabBtns[i].addEventListener('click', (e) => {
        const target =
          (e.currentTarget && e.currentTarget.getAttribute && e.currentTarget) ||
          (e.target && e.target.closest ? e.target.closest('.ag-st-tab[data-tab]') : null);
        if (!target) return;
        setTab(target.getAttribute('data-tab'));
      });
    }

    const noticeSettingsBtn = byId('ag-st-notice-settings-btn');
    if (noticeSettingsBtn) {
      noticeSettingsBtn.addEventListener('click', () => setTab('settings'));
    }

    const errorsDirBtn = dom.themeErrorsDirBtn || byId('ag-st-errors-dir-btn');
    if (errorsDirBtn) {
      errorsDirBtn.addEventListener('click', () => {
        callBackend('studio_open_dir', { subdir: 'themes' })
          .then(() => showToast('已打开主题目录', false))
          .catch((err) => showToast((err && err.message) || '打开失败', true));
      });
    }

    const tabsEl = byId('ag-st-tabs');
    if (tabsEl) {
      tabsEl.addEventListener('keydown', (e) => {
        const list = Array.prototype.slice.call(tabsEl.querySelectorAll('.ag-st-tab[data-tab]'));
        if (list.length === 0) return;
        const current = e.target && e.target.closest ? e.target.closest('.ag-st-tab[data-tab]') : null;
        const idx = current ? list.indexOf(current) : 0;
        let nextIdx = -1;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % list.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + list.length) % list.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = list.length - 1;
        else if ((e.key === 'Enter' || e.key === ' ') && current) {
          e.preventDefault();
          setTab(current.getAttribute('data-tab'));
          return;
        }
        if (nextIdx >= 0 && list[nextIdx]) {
          e.preventDefault();
          list[nextIdx].focus();
          setTab(list[nextIdx].getAttribute('data-tab'));
        }
      });
    }

    document.querySelectorAll('[data-set-seg]').forEach((seg) => {
      const key = seg.getAttribute('data-set-seg');
      seg.addEventListener('click', (e) => {
        if (!st.settingsLoaded) return;
        const b = e.target && e.target.closest ? e.target.closest('button[data-val]') : null;
        if (!b || b.disabled) return;
        const val = b.getAttribute('data-val');
        const siblings = seg.querySelectorAll('button[data-val]');
        for (let i = 0; i < siblings.length; i++) {
          const on = siblings[i] === b;
          siblings[i].classList.toggle('is-on', on);
          siblings[i].setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        const patch = {};
        patch[key] = val;
        if (key === 'sceneResolution') {
          syncSceneResolutionUi(val);
          StudioSceneEngine.setScenePrefs(undefined, val);
        } else if (key === 'sceneQuality') {
          syncSceneQualityUi(val);
          if (StudioSceneEngine.setScenePrefs(val, undefined)) {
            refreshGalleryForSceneChange();
          }
        }
        saveSettingsPatch(patch);
      });
    });

    document.querySelectorAll('[data-set-mod]').forEach((sw) => {
      sw.addEventListener('click', () => {
        if (!st.settingsLoaded || sw.disabled) return;
        const key = sw.getAttribute('data-set-mod');
        const next = !sw.classList.contains('is-on');
        sw.classList.toggle('is-on', next);
        sw.setAttribute('aria-checked', next ? 'true' : 'false');
        const modules = {};
        modules[key] = next;
        saveSettingsPatch({ modules });
      });
    });

    // 触发版本检查或执行更新（供顶栏按钮、系统卡片按钮与开启自动更新时共用）
    function triggerStudioUpdateAction() {
      if (st.applyingUpdate || st.checkingUpdate || st.rollingBack) return;
      st.userCheckedUpdate = true;
      const u = (st.settings && st.settings.update) || {};
      if (u.updateAvailable && u.latestVersion) {
        st.applyingUpdate = true;
        renderSettings();
        callBackend('studio_update_apply', {})
          .then((next) => {
            st.applyingUpdate = false;
            if (!st.settings) st.settings = {};
            st.settings.update = next;
            renderSettings();
            const phase = next && next.phase;
            if (phase === 'downloading' || phase === 'verifying' || phase === 'installing' || phase === 'restarting') {
              startUpdatePoll();
            } else if (phase === 'done') {
              scheduleReloadSettings(2200);
            }
          })
          .catch((err) => {
            st.applyingUpdate = false;
            if (!st.settings) st.settings = {};
            st.settings.update = Object.assign({}, u, { phase: 'error', error: (err && err.message) || '更新失败' });
            renderSettings();
          });
        return;
      }
      st.checkingUpdate = true;
      if (!st.settings) st.settings = {};
      st.settings.update = Object.assign({}, u, { phase: 'checking', error: '' });
      renderUpdateSection();
      callBackend('studio_update_check', {})
        .then((next) => {
          st.checkingUpdate = false;
          st.settings.update = next;
          renderUpdateSection();
          const phase = next && next.phase;
          if (phase === 'downloading' || phase === 'verifying' || phase === 'installing' || phase === 'restarting') {
            startUpdatePoll();
          } else if (next && next.updateAvailable && next.latestVersion) {
            showToast('发现新版本 v' + String(next.latestVersion).replace(/^v/i, ''), false);
          } else if (next && next.checkStatus === 'up_to_date') {
            showToast('当前已是最新版本', false);
          }
        })
        .catch((err) => {
          st.checkingUpdate = false;
          st.settings.update = Object.assign({}, u, { phase: 'idle', error: (err && err.message) || '检查更新失败' });
          renderUpdateSection();
        });
    }

    // 打开 GitHub Issues 页面（供顶栏提 Issue、设置页提交问题与查看列表共用）
    function openStudioIssue(kind) {
      const targetKind = kind === 'list' ? 'list' : 'new';
      const fallbackUrl =
        targetKind === 'list'
          ? 'https://github.com/GaoGeng12138/AgyPrism/issues'
          : 'https://github.com/GaoGeng12138/AgyPrism/issues/new';
      callBackend('studio_open_issue', { kind: targetKind })
        .then(() => {
          showToast(targetKind === 'list' ? '已在浏览器打开 Issues 列表' : '已在浏览器打开问题提交页面', false);
        })
        .catch((err) => {
          if (mcpApp && typeof mcpApp.openLink === 'function') {
            Promise.resolve(mcpApp.openLink({ url: fallbackUrl }))
              .then(() => showToast('已打开 GitHub Issues', false))
              .catch(() => showToast((err && err.message) || '打开 GitHub Issues 失败', true));
            return;
          }
          showToast((err && err.message) || '打开 GitHub Issues 失败', true);
        });
    }

    const autoSw = byId('ag-st-autoupd-sw');
    if (autoSw) {
      autoSw.addEventListener('click', () => {
        if (!st.settingsLoaded || autoSw.disabled) return;
        const next = !autoSw.classList.contains('is-on');
        autoSw.classList.toggle('is-on', next);
        autoSw.setAttribute('aria-checked', next ? 'true' : 'false');
        saveSettingsPatch({ autoUpdate: next }).then((ok) => {
          if (!ok) return;
          showToast(next ? '已开启自动检查与自动更新' : '已关闭自动更新', false);
          if (next) triggerStudioUpdateAction();
        });
      });
    }

    // Per-theme backdrop settings bindings (scoped strictly to the currently active theme)
    function saveCurrentThemeBackdrop(partial, debounceKey) {
      const m = getCurrentThemeManifest();
      if (!m || !m.id || !st.settingsLoaded) return;
      const tid = m.id;
      const dispatch = () => {
        const ts = {};
        ts[tid] = partial;
        saveSettingsPatch({ themeSettings: ts });
      };
      if (!debounceKey) {
        dispatch();
        return;
      }
      if (st.backdropSaveTimers[debounceKey]) {
        clearTimeout(st.backdropSaveTimers[debounceKey]);
      }
      st.backdropSaveTimers[debounceKey] = setTimeout(() => {
        delete st.backdropSaveTimers[debounceKey];
        dispatch();
      }, 90);
    }

    if (dom.bdDynSw) {
      dom.bdDynSw.addEventListener('click', () => {
        if (!st.settingsLoaded || dom.bdDynSw.disabled) return;
        const next = !dom.bdDynSw.classList.contains('is-on');
        saveCurrentThemeBackdrop({ dynamic: next }, '');
      });
    }

    if (dom.bdIntSw) {
      dom.bdIntSw.addEventListener('click', () => {
        if (!st.settingsLoaded || dom.bdIntSw.disabled) return;
        const next = !dom.bdIntSw.classList.contains('is-on');
        saveCurrentThemeBackdrop({ interactive: next }, '');
      });
    }

    if (dom.themePreviewBtn) {
      dom.themePreviewBtn.addEventListener('click', () => {
        if (!st.settingsLoaded || dom.themePreviewBtn.disabled) return;
        if (st.previewOpen && st.previewPinned) {
          closeBackdropPreview(true);
        } else {
          openBackdropPreview(dom.secTheme, '', { pinned: true, dragging: false });
        }
      });
    }

    if (dom.previewPinBtn) {
      dom.previewPinBtn.addEventListener('click', () => {
        setBackdropPreviewPin(!st.previewPinned);
        if (!st.previewPinned && !st.previewHover && !st.previewDragging) {
          scheduleHideBackdropPreview(1200);
        }
      });
    }

    if (dom.previewCloseBtn) {
      dom.previewCloseBtn.addEventListener('click', () => {
        closeBackdropPreview(true);
      });
    }

    if (dom.previewCard) {
      dom.previewCard.addEventListener('mouseenter', () => {
        st.previewHover = true;
        clearPreviewHideTimer();
      });
      dom.previewCard.addEventListener('mouseleave', () => {
        st.previewHover = false;
        if (st.previewOpen && !st.previewPinned && !st.previewDragging) {
          scheduleHideBackdropPreview(900);
        }
      });
    }

    if (dom.bdStyleSeg) {
      dom.bdStyleSeg.addEventListener('click', (e) => {
        if (!st.settingsLoaded) return;
        const b = e.target && e.target.closest ? e.target.closest('button[data-bd-style]') : null;
        if (!b || b.disabled) return;
        clearBackdropSaveTimers();
        const val = b.getAttribute('data-bd-style');
        saveCurrentThemeBackdrop({ style: val }, '');
        openBackdropPreview(dom.bdStyleSeg.closest('.ag-st-row') || dom.secTheme, 'style', { dragging: false, autoHideMs: 2200 });
      });
    }

    function finishSliderDrag() {
      if (!st.previewDragging) return;
      st.previewDragging = false;
      if (dom.previewCard) dom.previewCard.classList.remove('is-dragging');
      scheduleBackdropPreviewRender();
      scheduleHideBackdropPreview(1500);
    }

    if (dom.bdSliders) {
      for (let i = 0; i < dom.bdSliders.length; i++) {
        const item = dom.bdSliders[i];
        const startDrag = () => {
          if (item.input.disabled) return;
          openBackdropPreview(item.row, item.field, { dragging: true });
        };
        item.input.addEventListener('pointerdown', startDrag);
        item.input.addEventListener('focus', () => {
          if (!item.input.disabled && !st.previewDragging) {
            openBackdropPreview(item.row, item.field, { dragging: false, autoHideMs: 2000 });
          }
        });
        item.input.addEventListener('input', () => {
          const disp = Math.round(Number(item.input.value));
          if (!Number.isFinite(disp)) return;
          item.valSpan.textContent = String(disp) + item.unit;
          if (!st.previewOpen) {
            openBackdropPreview(item.row, item.field, { dragging: true });
          } else {
            st.previewActiveField = item.field;
            st.previewAnchorEl = item.row;
            scheduleBackdropPreviewRender();
          }
          const stored = item.invert ? (100 - disp) : disp;
          const partial = {};
          partial[item.field] = stored;
          saveCurrentThemeBackdrop(partial, item.field);
        });
        item.input.addEventListener('pointerup', finishSliderDrag);
        item.input.addEventListener('pointercancel', finishSliderDrag);
        item.input.addEventListener('change', finishSliderDrag);
        item.input.addEventListener('blur', () => {
          if (st.previewOpen && !st.previewPinned && !st.previewHover) {
            st.previewDragging = false;
            if (dom.previewCard) dom.previewCard.classList.remove('is-dragging');
            scheduleHideBackdropPreview(1000);
          }
        });
      }
    }

    if (dom.bdCleanSw) {
      dom.bdCleanSw.addEventListener('click', () => {
        if (!st.settingsLoaded || dom.bdCleanSw.disabled) return;
        const next = !dom.bdCleanSw.classList.contains('is-on');
        saveCurrentThemeBackdrop({ cleanChat: next }, '');
        openBackdropPreview(dom.bdCleanRow || dom.secTheme, 'cleanChat', { dragging: false, autoHideMs: 2200 });
      });
    }

    if (dom.themeResetBtn) {
      dom.themeResetBtn.addEventListener('click', () => {
        if (!st.settingsLoaded || dom.themeResetBtn.disabled) return;
        const m = getCurrentThemeManifest();
        if (!m || !m.id) return;
        clearBackdropSaveTimers();
        const ts = {};
        ts[m.id] = null;
        saveSettingsPatch({ themeSettings: ts }).then((ok) => {
          if (!ok) return;
          showToast('已恢复「' + (m.name || m.id) + '」默认背景参数', false);
          if (st.previewOpen) scheduleBackdropPreviewRender();
        });
      });
    }

    if (dom.typoPresetSeg) {
      dom.typoPresetSeg.addEventListener('click', (e) => {
        if (!st.settingsLoaded) return;
        const b = e.target && e.target.closest ? e.target.closest('button[data-typo-preset]') : null;
        if (!b || b.disabled) return;
        const val = b.getAttribute('data-typo-preset');
        // 切换排版预设时清空旧的手动字号/行高/字体微调，让新预设完整呈现。
        scheduleTypographySave(
          { preset: val, fontSans: '', fontMono: '', chatFontSize: 0, codeFontSize: 0, lineHeight: 0 },
          true
        );
      });
    }

    const typoDropdowns = [dom.typoSansDd, dom.typoMonoDd].filter(Boolean);
    function closeAllTypoDropdowns(except) {
      for (let i = 0; i < typoDropdowns.length; i++) {
        const c = typoDropdowns[i];
        if (c === except) continue;
        c.dd.classList.remove('is-open');
        c.btn.setAttribute('aria-expanded', 'false');
        c.menu.hidden = true;
      }
    }

    function bindFontControlEvents(ctrl, field) {
      if (!ctrl || !ctrl.btn || !ctrl.menu || !ctrl.input) return;
      ctrl.btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!st.settingsLoaded || ctrl.btn.disabled) return;
        const willOpen = !ctrl.dd.classList.contains('is-open');
        closeAllTypoDropdowns(willOpen ? ctrl : null);
        ctrl.dd.classList.toggle('is-open', willOpen);
        ctrl.btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        ctrl.menu.hidden = !willOpen;
        if (willOpen) {
          if (ctrl.searchInput) ctrl.searchInput.value = '';
          renderFontDropdownList(ctrl);
          loadSystemFonts(false);
          if (ctrl.searchInput) ctrl.searchInput.focus();
        }
      });
      if (ctrl.searchInput) {
        ctrl.searchInput.addEventListener('click', (e) => e.stopPropagation());
        ctrl.searchInput.addEventListener('input', () => renderFontDropdownList(ctrl));
      }
      if (ctrl.refreshBtn) {
        ctrl.refreshBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          loadSystemFonts(true).then(() => {
            showToast('已刷新本机字体（' + st.systemFonts.length + ' 款）', false);
          });
        });
      }
      ctrl.menu.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!st.settingsLoaded || ctrl.btn.disabled) return;
        const optBtn = e.target && e.target.closest ? e.target.closest('button[data-val]') : null;
        if (!optBtn) return;
        const val = optBtn.getAttribute('data-val');
        closeAllTypoDropdowns(null);
        if (val === '__custom__') {
          ctrl.input.hidden = false;
          ctrl.input.value = ctrl.currentVal || '';
          ctrl.input.focus();
          return;
        }
        ctrl.input.hidden = true;
        ctrl.input.value = '';
        const partial = {};
        partial[field] = val;
        scheduleTypographySave(partial, true);
      });
      const commitCustomFont = () => {
        if (!st.settingsLoaded || ctrl.input.disabled || ctrl.input.hidden) return;
        const raw = String(ctrl.input.value || '').trim();
        const partial = {};
        partial[field] = raw;
        scheduleTypographySave(partial, true);
      };
      ctrl.input.addEventListener('blur', commitCustomFont);
      ctrl.input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          ctrl.input.blur();
        }
      });
    }
    bindFontControlEvents(dom.typoSansDd, 'fontSans');
    bindFontControlEvents(dom.typoMonoDd, 'fontMono');
    if (typoDropdowns.length > 0) {
      document.addEventListener('click', () => closeAllTypoDropdowns(null));
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeAllTypoDropdowns(null);
      });
    }

    if (dom.typoDensitySeg) {
      dom.typoDensitySeg.addEventListener('click', (e) => {
        if (!st.settingsLoaded) return;
        const b = e.target && e.target.closest ? e.target.closest('button[data-typo-density]') : null;
        if (!b || b.disabled) return;
        const val = b.getAttribute('data-typo-density');
        scheduleTypographySave({ uiDensity: val }, true);
      });
    }

    if (dom.typoSliders) {
      for (let i = 0; i < dom.typoSliders.length; i++) {
        const item = dom.typoSliders[i];
        item.input.addEventListener('input', () => {
          if (!st.settingsLoaded || item.input.disabled) return;
          const val = item.field === 'lineHeight' ? Math.round(Number(item.input.value) * 100) / 100 : Math.round(Number(item.input.value));
          item.valSpan.textContent = item.field === 'lineHeight' ? val.toFixed(2) : val + item.unit;
          const curTypo = Object.assign({}, (st.settings && st.settings.config && st.settings.config.typography) || {});
          curTypo[item.field] = val;
          updateTypographyPreview(curTypo);
          const partial = {};
          partial[item.field] = val;
          scheduleTypographySave(partial, false);
        });
      }
    }

    if (dom.typoResetBtn) {
      dom.typoResetBtn.addEventListener('click', () => {
        if (!st.settingsLoaded || dom.typoResetBtn.disabled) return;
        scheduleTypographySave({ reset: true }, true).then((ok) => {
          if (ok) showToast('已恢复默认排版设置', false);
        });
      });
    }

    if (dom.scroller && typeof dom.scroller.addEventListener === 'function') {
      dom.scroller.addEventListener('scroll', () => {
        if (st.previewOpen && !st.previewPinned) {
          positionBackdropPreview(st.previewAnchorEl);
        }
      }, { passive: true });
    }

    const updBtn = byId('ag-st-upd-btn');
    if (updBtn) {
      updBtn.addEventListener('click', () => {
        if (updBtn.disabled) return;
        triggerStudioUpdateAction();
      });
    }

    const issueNewBtn = dom.issueNewBtn || byId('ag-st-issue-new-btn');
    if (issueNewBtn) {
      issueNewBtn.addEventListener('click', () => openStudioIssue('new'));
    }
    const issueListBtn = dom.issueListBtn || byId('ag-st-issue-list-btn');
    if (issueListBtn) {
      issueListBtn.addEventListener('click', () => openStudioIssue('list'));
    }

    const rbBtn = byId('ag-st-rb-btn');
    if (rbBtn) {
      rbBtn.addEventListener('click', () => {
        if (st.rollingBack || st.applyingUpdate || rbBtn.disabled) return;
        if (!st.rollbackConfirm) {
          st.rollbackConfirm = true;
          renderSettings();
          st.rollbackTimer = setTimeout(() => resetRollbackConfirm(), 3500);
          return;
        }
        st.rollingBack = true;
        resetRollbackConfirm();
        callBackend('studio_rollback', {})
          .then((res) => {
            st.rollingBack = false;
            if (!st.settings) st.settings = {};
            const nextVer =
              res && typeof res.version === 'string' && res.version.trim()
                ? res.version.trim()
                : st.settings.version || '';
            if (nextVer) st.settings.version = nextVer;
            st.settings.rollbackAvailable = false;
            st.settings.update = Object.assign({}, st.settings.update, {
              phase: 'done',
              updateAvailable: false,
              currentVersion: nextVer || (st.settings.update && st.settings.update.currentVersion) || '',
              error: '',
              message: '已回滚'
            });
            renderSettings();
            scheduleReloadSettings(2000);
          })
          .catch((err) => {
            st.rollingBack = false;
            showToast((err && err.message) || '回滚失败', true);
            renderSettings();
          });
      });
    }

    const docBtn = byId('ag-st-doc-btn');
    if (docBtn) {
      docBtn.addEventListener('click', () => loadDoctor(true));
    }

    const themesDirBtn = byId('ag-st-themes-dir-btn');
    if (themesDirBtn) {
      themesDirBtn.addEventListener('click', () => {
        callBackend('studio_open_dir', { subdir: 'themes' })
          .then(() => showToast('已打开主题目录', false))
          .catch((err) => showToast((err && err.message) || '打开失败', true));
      });
    }

    const dirBtn = byId('ag-st-dir-btn');
    if (dirBtn) {
      dirBtn.addEventListener('click', () => {
        callBackend('studio_open_dir', {})
          .then(() => showToast('已打开目录', false))
          .catch((err) => showToast((err && err.message) || '打开失败', true));
      });
    }

    // 隐私脱敏、任务微音效、自动切主题与快捷提示词交互绑定
    const privacySeg = dom.privacySeg || byId('ag-st-privacy-seg');
    if (privacySeg) {
      privacySeg.addEventListener('click', (e) => {
        if (!st.settingsLoaded) return;
        const b = e.target && e.target.closest ? e.target.closest('button[data-privacy-mode]') : null;
        if (!b || b.disabled) return;
        const mode = b.getAttribute('data-privacy-mode') || 'off';
        saveSettingsPatch({ privacyMode: mode });
      });
    }
    const soundSw = dom.notifySoundSw || byId('ag-st-notify-sound-sw');
    if (soundSw) {
      soundSw.addEventListener('click', () => {
        if (!st.settingsLoaded || soundSw.disabled) return;
        saveSettingsPatch({ taskNotifySound: !soundSw.classList.contains('is-on') });
      });
    }
    const desktopNotifySw = dom.notifyDesktopSw || byId('ag-st-notify-desktop-sw');
    if (desktopNotifySw) {
      desktopNotifySw.addEventListener('click', () => {
        if (!st.settingsLoaded || desktopNotifySw.disabled) return;
        saveSettingsPatch({ taskNotifyDesktop: !desktopNotifySw.classList.contains('is-on') });
      });
    }
    const sendFxSw = dom.sendEffectSw || byId('ag-st-send-effect-sw');
    if (sendFxSw) {
      sendFxSw.addEventListener('click', () => {
        if (!st.settingsLoaded || sendFxSw.disabled) return;
        saveSettingsPatch({ sendEffect: !sendFxSw.classList.contains('is-on') });
      });
    }
    const introSw = dom.introAnimationSw || byId('ag-st-intro-animation-sw');
    if (introSw) {
      introSw.addEventListener('click', () => {
        if (!st.settingsLoaded || introSw.disabled) return;
        saveSettingsPatch({ introAnimation: !introSw.classList.contains('is-on') });
      });
    }
    const powerSw = dom.adaptivePowerSw || byId('ag-st-adaptive-power-sw');
    if (powerSw) {
      powerSw.addEventListener('click', () => {
        if (!st.settingsLoaded || powerSw.disabled) return;
        saveSettingsPatch({ adaptivePower: !powerSw.classList.contains('is-on') });
      });
    }

    function collectAutoThemePatch(overrideEnabled) {
      const atSw = dom.autoThemeSw || byId('ag-st-autotheme-sw');
      const scheduleEnabled =
        typeof overrideEnabled === 'boolean' ? overrideEnabled : Boolean(atSw && atSw.classList.contains('is-on'));
      const dayTheme = (byId('ag-st-at-day-theme') && byId('ag-st-at-day-theme').value) || '';
      const nightTheme = (byId('ag-st-at-night-theme') && byId('ag-st-at-night-theme').value) || '';
      const lateNightTheme = (byId('ag-st-at-late-theme') && byId('ag-st-at-late-theme').value) || '';
      const dayStartHour = Math.max(0, Math.min(23, parseInt((byId('ag-st-at-day-hour') && byId('ag-st-at-day-hour').value) || '7', 10) || 0));
      const nightStartHour = Math.max(0, Math.min(23, parseInt((byId('ag-st-at-night-hour') && byId('ag-st-at-night-hour').value) || '19', 10) || 0));
      const lateNightStartHour = Math.max(0, Math.min(23, parseInt((byId('ag-st-at-late-hour') && byId('ag-st-at-late-hour').value) || '23', 10) || 0));
      const rawRules = String((byId('ag-st-at-ws-rules') && byId('ag-st-at-ws-rules').value) || '');
      const workspaceRules = [];
      rawRules.split(/\r?\n/).forEach((line) => {
        const s = line.trim();
        const eq = s.indexOf('=');
        if (eq > 0 && eq < s.length - 1) {
          const match = s.slice(0, eq).trim();
          const theme = s.slice(eq + 1).trim();
          if (match && theme) workspaceRules.push({ match, theme });
        }
      });
      return { scheduleEnabled, dayTheme, nightTheme, lateNightTheme, dayStartHour, nightStartHour, lateNightStartHour, workspaceRules };
    }

    const atSw = dom.autoThemeSw || byId('ag-st-autotheme-sw');
    if (atSw) {
      atSw.addEventListener('click', () => {
        if (!st.settingsLoaded || atSw.disabled) return;
        const nextOn = !atSw.classList.contains('is-on');
        const atPanel = dom.autoThemePanel || byId('ag-st-autotheme-panel');
        if (atPanel) atPanel.hidden = !nextOn;
        saveSettingsPatch({ autoTheme: collectAutoThemePatch(nextOn) });
      });
    }
    const atSaveBtn = byId('ag-st-at-save-btn');
    if (atSaveBtn) {
      atSaveBtn.addEventListener('click', () => {
        if (!st.settingsLoaded) return;
        saveSettingsPatch({ autoTheme: collectAutoThemePatch() }).then((ok) => {
          if (ok !== false) showToast('已保存自动切主题规则', false);
        });
      });
    }

    function reorderPrompts(list, fromIdx, toIdx) {
      if (!Array.isArray(list)) return null;
      if (fromIdx < 0 || fromIdx >= list.length || toIdx < 0 || toIdx >= list.length || fromIdx === toIdx) {
        return null;
      }
      const next = list.slice();
      const moved = next.splice(fromIdx, 1)[0];
      next.splice(toIdx, 0, moved);
      return next;
    }

    function copyPlainText(text, okMsg, failMsg) {
      const value = String(text || '');
      const fallbackCopy = () => {
        try {
          const ta = document.createElement('textarea');
          ta.value = value;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          if (typeof ta.select === 'function') ta.select();
          const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
          if (ta.parentNode) ta.parentNode.removeChild(ta);
          return Boolean(ok);
        } catch (err) {
          return false;
        }
      };
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard
          .writeText(value)
          .then(() => showToast(okMsg, false))
          .catch(() => {
            if (fallbackCopy()) showToast(okMsg, false);
            else showToast(failMsg, true);
          });
      } else if (fallbackCopy()) {
        showToast(okMsg, false);
      } else {
        showToast(failMsg, true);
      }
    }

    const ppListEl = byId('ag-st-prompts-list');
    if (ppListEl) {
      function commitPromptEdit(idx, row) {
        if (!st.settingsLoaded || !row) return;
        const titleEl = row.querySelector('.ag-st-pp-edit-title');
        const trigEl = row.querySelector('.ag-st-pp-edit-trigger');
        const contentEl = row.querySelector('.ag-st-pp-edit-content');
        const title = String((titleEl && titleEl.value) || '').trim();
        const trigger = String((trigEl && trigEl.value) || '').trim();
        const content = String((contentEl && contentEl.value) || '').trim();
        if (!title || !content) {
          showToast('请填写模板标题与提示词正文', true);
          return;
        }
        const cur = Array.isArray(st.settings && st.settings.config && st.settings.config.prompts)
          ? st.settings.config.prompts.slice()
          : [];
        if (idx < 0 || idx >= cur.length) {
          st.promptEditIdx = -1;
          ppListEl.dataset.ppSig = '';
          renderSettings();
          return;
        }
        const prev = cur[idx] || {};
        cur[idx] = {
          id: prev.id || 'p-' + Date.now().toString(36),
          title,
          trigger,
          content
        };
        st.promptEditIdx = -1;
        ppListEl.dataset.ppSig = '';
        saveSettingsPatch({ prompts: cur }).then((ok) => {
          if (ok !== false) showToast('已保存快捷提示词', false);
        });
      }

      ppListEl.addEventListener('click', (e) => {
        if (!st.settingsLoaded) return;
        const copyBtn = e.target && e.target.closest ? e.target.closest('[data-pp-copy-idx]') : null;
        if (copyBtn) {
          const idx = Number(copyBtn.getAttribute('data-pp-copy-idx'));
          const cur = Array.isArray(st.settings && st.settings.config && st.settings.config.prompts)
            ? st.settings.config.prompts
            : [];
          if (idx >= 0 && idx < cur.length) {
            copyPlainText(cur[idx] && cur[idx].content, '已复制提示词正文', '复制失败，请手动选中正文复制');
          }
          return;
        }
        const editBtn = e.target && e.target.closest ? e.target.closest('[data-pp-edit-idx]') : null;
        if (editBtn) {
          const idx = Number(editBtn.getAttribute('data-pp-edit-idx'));
          if (Number.isInteger(idx) && idx >= 0) {
            st.promptEditIdx = idx;
            ppListEl.dataset.ppSig = '';
            renderSettings();
            const titleEl = ppListEl.querySelector('.ag-st-pp-row.is-editing .ag-st-pp-edit-title');
            if (titleEl && typeof titleEl.focus === 'function') titleEl.focus();
          }
          return;
        }
        const cancelBtn = e.target && e.target.closest ? e.target.closest('[data-pp-edit-cancel]') : null;
        if (cancelBtn) {
          st.promptEditIdx = -1;
          ppListEl.dataset.ppSig = '';
          renderSettings();
          return;
        }
        const saveBtn = e.target && e.target.closest ? e.target.closest('[data-pp-edit-save-idx]') : null;
        if (saveBtn) {
          const idx = Number(saveBtn.getAttribute('data-pp-edit-save-idx'));
          const row = saveBtn.closest('.ag-st-pp-row.is-editing');
          commitPromptEdit(idx, row);
          return;
        }
        const moveBtn = e.target && e.target.closest ? e.target.closest('[data-pp-move-idx]') : null;
        if (moveBtn) {
          const idx = Number(moveBtn.getAttribute('data-pp-move-idx'));
          const dir = Number(moveBtn.getAttribute('data-pp-move-dir'));
          const cur = Array.isArray(st.settings && st.settings.config && st.settings.config.prompts)
            ? st.settings.config.prompts
            : [];
          const next = reorderPrompts(cur, idx, idx + dir);
          if (next) {
            st.promptEditIdx = -1;
            ppListEl.dataset.ppSig = '';
            saveSettingsPatch({ prompts: next });
          }
          return;
        }
        const btn = e.target && e.target.closest ? e.target.closest('[data-pp-del-idx]') : null;
        if (!btn) return;
        const idx = Number(btn.getAttribute('data-pp-del-idx'));
        const cur = Array.isArray(st.settings && st.settings.config && st.settings.config.prompts)
          ? st.settings.config.prompts.slice()
          : [];
        if (idx >= 0 && idx < cur.length) {
          cur.splice(idx, 1);
          st.promptEditIdx = -1;
          ppListEl.dataset.ppSig = '';
          saveSettingsPatch({ prompts: cur }).then((ok) => {
            if (ok !== false) showToast('已删除快捷提示词', false);
          });
        }
      });

      ppListEl.addEventListener('keydown', (e) => {
        if (st.promptEditIdx < 0) return;
        const editRow = e.target && e.target.closest ? e.target.closest('.ag-st-pp-row.is-editing') : null;
        if (!editRow) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          st.promptEditIdx = -1;
          ppListEl.dataset.ppSig = '';
          renderSettings();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          const idx = Number(editRow.getAttribute('data-pp-idx'));
          commitPromptEdit(idx, editRow);
        }
      });

      let ppDragArmedRow = null;
      let ppDragIdx = -1;
      let ppDropRow = null;
      let ppDropAfter = false;

      function disarmPpDrag() {
        if (ppDragArmedRow) {
          ppDragArmedRow.draggable = false;
          ppDragArmedRow = null;
        }
      }

      function clearPpDragIndicator() {
        if (ppDropRow) {
          ppDropRow.classList.remove('is-drop-before', 'is-drop-after');
          ppDropRow = null;
          ppDropAfter = false;
        }
      }

      function clearPpDragState() {
        clearPpDragIndicator();
        disarmPpDrag();
        ppDragIdx = -1;
        const dragging = ppListEl.querySelector('.ag-st-pp-row.is-dragging');
        if (dragging) dragging.classList.remove('is-dragging');
      }

      // 仅在按下左侧抓手（⋮⋮）时临时开启整行拖拽，松手或拖拽结束立即还原，避免拦截正文框选复制
      ppListEl.addEventListener('mousedown', (e) => {
        disarmPpDrag();
        if (!st.settingsLoaded || st.promptEditIdx >= 0) return;
        const handle = e.target && e.target.closest ? e.target.closest('.ag-st-pp-handle:not(.is-disabled)') : null;
        if (!handle) return;
        const row = handle.closest('.ag-st-pp-row[data-pp-idx]');
        if (!row) return;
        row.draggable = true;
        ppDragArmedRow = row;
      });

      window.addEventListener('mouseup', disarmPpDrag);

      ppListEl.addEventListener('dragstart', (e) => {
        if (!st.settingsLoaded || st.promptEditIdx >= 0) {
          e.preventDefault();
          disarmPpDrag();
          return;
        }
        const row = e.target && e.target.closest ? e.target.closest('.ag-st-pp-row[data-pp-idx]') : null;
        if (!row || row !== ppDragArmedRow || !row.draggable) {
          e.preventDefault();
          return;
        }
        const idx = Number(row.getAttribute('data-pp-idx'));
        if (!Number.isInteger(idx) || idx < 0) {
          e.preventDefault();
          return;
        }
        ppDragIdx = idx;
        row.classList.add('is-dragging');
        try {
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(idx));
          }
        } catch (err) {}
      });

      ppListEl.addEventListener('dragover', (e) => {
        if (ppDragIdx < 0) return;
        e.preventDefault();
        try {
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        } catch (err) {}
        const row = e.target && e.target.closest ? e.target.closest('.ag-st-pp-row[data-pp-idx]') : null;
        if (!row) return;
        const targetIdx = Number(row.getAttribute('data-pp-idx'));
        if (targetIdx === ppDragIdx) {
          clearPpDragIndicator();
          return;
        }
        const rect = row.getBoundingClientRect();
        const after = e.clientY > rect.top + rect.height / 2;
        if (ppDropRow !== row || ppDropAfter !== after) {
          clearPpDragIndicator();
          ppDropRow = row;
          ppDropAfter = after;
          row.classList.add(after ? 'is-drop-after' : 'is-drop-before');
        }
      });

      ppListEl.addEventListener('dragleave', (e) => {
        if (ppDragIdx < 0) return;
        if (!e.relatedTarget || !ppListEl.contains(e.relatedTarget)) {
          clearPpDragIndicator();
        }
      });

      ppListEl.addEventListener('drop', (e) => {
        if (ppDragIdx < 0) return;
        e.preventDefault();
        const fromIdx = ppDragIdx;
        const row = (e.target && e.target.closest ? e.target.closest('.ag-st-pp-row[data-pp-idx]') : null) || ppDropRow;
        let after = ppDropAfter;
        if (row && row !== ppDropRow) {
          const rect = row.getBoundingClientRect();
          after = e.clientY > rect.top + rect.height / 2;
        }
        clearPpDragState();
        if (!row || !st.settingsLoaded) return;
        const rawTargetIdx = Number(row.getAttribute('data-pp-idx'));
        if (!Number.isInteger(rawTargetIdx) || rawTargetIdx < 0) return;
        const cur = Array.isArray(st.settings && st.settings.config && st.settings.config.prompts)
          ? st.settings.config.prompts
          : [];
        const insertAt = after ? rawTargetIdx + 1 : rawTargetIdx;
        const toIdx = Math.max(0, Math.min(cur.length - 1, insertAt > fromIdx ? insertAt - 1 : insertAt));
        const next = reorderPrompts(cur, fromIdx, toIdx);
        if (next) {
          saveSettingsPatch({ prompts: next });
        }
      });

      ppListEl.addEventListener('dragend', () => {
        clearPpDragState();
      });
    }
    const ppAddBtn = byId('ag-st-pp-add-btn');
    if (ppAddBtn) {
      ppAddBtn.addEventListener('click', () => {
        if (!st.settingsLoaded) return;
        const titleEl = byId('ag-st-pp-title');
        const trigEl = byId('ag-st-pp-trigger');
        const contentEl = byId('ag-st-pp-content');
        const title = String((titleEl && titleEl.value) || '').trim();
        const trigger = String((trigEl && trigEl.value) || '').trim();
        const content = String((contentEl && contentEl.value) || '').trim();
        if (!title || !content) {
          showToast('请填写模板标题与提示词正文', true);
          return;
        }
        const cur = Array.isArray(st.settings && st.settings.config && st.settings.config.prompts)
          ? st.settings.config.prompts.slice()
          : [];
        cur.push({ id: 'p-' + Date.now().toString(36), title, trigger, content });
        st.promptEditIdx = -1;
        if (ppListEl) ppListEl.dataset.ppSig = '';
        saveSettingsPatch({ prompts: cur }).then((ok) => {
          if (ok !== false) {
            if (titleEl) titleEl.value = '';
            if (trigEl) trigEl.value = '';
            if (contentEl) contentEl.value = '';
            showToast('已添加快捷提示词', false);
          }
        });
      });
    }

    const exportBtn = byId('ag-st-export-profile-btn');
    if (exportBtn) {
      exportBtn.addEventListener('click', () => {
        callBackend('studio_export_profile', {})
          .then((res) => {
            const snap = res && res.snapshot ? res.snapshot : res;
            const jsonText = JSON.stringify(snap, null, 2);
            try {
              const blob = new Blob([jsonText], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'agyprism-profile.json';
              document.body.appendChild(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            } catch (e) {}
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(jsonText).catch(() => {});
            }
            showToast('已导出配置快照（agyprism-profile.json）', false);
          })
          .catch((err) => showToast((err && err.message) || '导出快照失败', true));
      });
    }
    const importBtn = byId('ag-st-import-profile-btn');
    const importFile = byId('ag-st-import-profile-file');
    if (importBtn && importFile) {
      importBtn.addEventListener('click', () => {
        importFile.value = '';
        importFile.click();
      });
      importFile.addEventListener('change', () => {
        const file = importFile.files && importFile.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const parsed = JSON.parse(String(reader.result || ''));
            callBackend('studio_import_profile', { snapshot: parsed })
              .then((res) => {
                if (res) applySettingsData(res, false, res.themeCss, res.previewCss);
                showToast('配置快照导入成功并已热同步', false);
              })
              .catch((err) => showToast((err && err.message) || '导入快照失败', true));
          } catch (e) {
            showToast('快照文件不是有效的 JSON 格式', true);
          }
        };
        reader.readAsText(file);
      });
    }

    // 本地会话缓存体检（按需扫描 + 安全移入回收站）
    const cacheScanBtn = byId('ag-st-cache-scan-btn');
    const cacheOpenBtn = byId('ag-st-cache-open-btn');
    const cacheBodyEl = byId('ag-st-cache-body');
    const cacheNoteEl = byId('ag-st-cache-note');
    let cacheBusy = false;

    function fmtCacheBytes(b) {
      const n = Number(b) || 0;
      if (n <= 0) return '0 B';
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
      return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    }

    function escCache(raw) {
      return String(raw == null ? '' : raw)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function renderBrainCacheReport(rep) {
      if (!cacheBodyEl || !rep) return;
      cacheBodyEl.hidden = false;
      if (cacheNoteEl) {
        cacheNoteEl.textContent =
          '共 ' + (rep.sessionCount || 0) + ' 个会话（' + (rep.activeProtectedCount || 0) + ' 个 24h 内活跃已保护）· 移入回收站可随时找回';
      }
      const sessions = Array.isArray(rep.topSessions) ? rep.topSessions : [];
      let html =
        '<div class="ag-st-cache-kpis">' +
        '<div class="ag-st-cache-kpi"><span>总占用</span><b>' + fmtCacheBytes(rep.totalBytes) + '</b></div>' +
        '<div class="ag-st-cache-kpi"><span>临时脚本 scratch</span><b>' + fmtCacheBytes(rep.scratchBytes) + '</b></div>' +
        '<div class="ag-st-cache-kpi"><span>上传附件</span><b>' + fmtCacheBytes(rep.uploadsBytes) + '</b></div>' +
        '<div class="ag-st-cache-kpi"><span>浏览器截图</span><b>' + fmtCacheBytes(rep.recordingsBytes) + '</b></div>' +
        '</div>' +
        '<div class="ag-st-cache-acts">' +
        '<button type="button" class="ag-st-btn" data-cache-clean="scratch"' + (rep.cleanableScratchBytes > 0 ? '' : ' disabled') + '>清理临时脚本 (' + fmtCacheBytes(rep.cleanableScratchBytes) + ')</button>' +
        '<button type="button" class="ag-st-btn" data-cache-clean="uploads"' + (rep.cleanableUploadsBytes > 0 ? '' : ' disabled') + '>清理上传附件 (' + fmtCacheBytes(rep.cleanableUploadsBytes) + ')</button>' +
        '<button type="button" class="ag-st-btn" data-cache-clean="recordings"' + (rep.cleanableRecordingsBytes > 0 ? '' : ' disabled') + '>清理浏览器截图 (' + fmtCacheBytes(rep.cleanableRecordingsBytes) + ')</button>' +
        '<button type="button" class="ag-st-btn" data-cache-clean="inactive"' + (rep.inactiveCount > 0 ? '' : ' disabled') + '>清理 ' + (rep.inactiveDays || 7) + ' 天前旧会话 (' + (rep.inactiveCount || 0) + '个 · ' + fmtCacheBytes(rep.inactiveBytes) + ')</button>' +
        '</div>';

      if (sessions.length > 0) {
        html += '<div class="ag-st-cache-list">';
        for (let i = 0; i < sessions.length; i++) {
          const s = sessions[i];
          const shortId = String(s.id || '').length > 18 ? String(s.id).slice(0, 8) + '…' + String(s.id).slice(-6) : String(s.id || '');
          const sub =
            '脚本 ' + fmtCacheBytes(s.scratchBytes) +
            ' · 附件 ' + fmtCacheBytes(s.uploadsBytes) +
            (s.modifiedAt ? ' · ' + escCache(s.modifiedAt) : '');
          const badge = s.active ? '<span class="ag-st-cache-tag is-active">24h 活跃保护</span>' : '';
          const delBtn = s.active
            ? ''
            : '<button type="button" class="ag-st-btn ag-st-cache-mini" data-cache-del-sid="' + escCache(s.id) + '">移入回收站</button>';
          html +=
            '<div class="ag-st-cache-item">' +
            '<div class="ag-st-cache-meta">' +
            '<div class="ag-st-cache-top"><code title="' + escCache(s.id) + '">' + escCache(shortId) + '</code>' + badge + '<b>' + fmtCacheBytes(s.totalBytes) + '</b></div>' +
            '<div class="ag-st-cache-sub">' + sub + '</div>' +
            '</div>' +
            '<div class="ag-st-cache-item-acts">' +
            '<button type="button" class="ag-st-btn ag-st-cache-mini" data-cache-open-sid="' + escCache(s.id) + '">打开</button>' +
            delBtn +
            '</div>' +
            '</div>';
        }
        html += '</div>';
      } else {
        html += '<div class="ag-st-inline-note">当前未发现本地会话缓存目录。</div>';
      }
      cacheBodyEl.innerHTML = html;
    }

    function runBrainCacheScan() {
      if (cacheBusy || !cacheScanBtn) return;
      cacheBusy = true;
      cacheScanBtn.disabled = true;
      cacheScanBtn.textContent = '扫描中…';
      callBackend('studio_scan_brain_cache', { inactiveDays: 7 })
        .then((res) => {
          const rep = res && res.report ? res.report : res;
          if (rep) renderBrainCacheReport(rep);
        })
        .catch((err) => showToast((err && err.message) || '扫描会话缓存失败', true))
        .finally(() => {
          cacheBusy = false;
          cacheScanBtn.disabled = false;
          cacheScanBtn.textContent = '重新扫描';
        });
    }

    if (cacheScanBtn) {
      cacheScanBtn.addEventListener('click', runBrainCacheScan);
    }
    if (cacheOpenBtn) {
      cacheOpenBtn.addEventListener('click', () => {
        callBackend('studio_open_brain_cache_dir', {})
          .catch((err) => showToast((err && err.message) || '打开目录失败', true));
      });
    }
    if (cacheBodyEl) {
      cacheBodyEl.addEventListener('click', (e) => {
        const openBtn = e.target && e.target.closest ? e.target.closest('[data-cache-open-sid]') : null;
        if (openBtn) {
          const sid = openBtn.getAttribute('data-cache-open-sid') || '';
          callBackend('studio_open_brain_cache_dir', { sessionId: sid })
            .catch((err) => showToast((err && err.message) || '打开会话目录失败', true));
          return;
        }
        const delBtn = e.target && e.target.closest ? e.target.closest('[data-cache-del-sid]') : null;
        if (delBtn && !cacheBusy) {
          const sid = delBtn.getAttribute('data-cache-del-sid') || '';
          cacheBusy = true;
          delBtn.disabled = true;
          callBackend('studio_clean_brain_cache', { scope: 'session', olderThanDays: 7, sessionId: sid })
            .then((res) => {
              const r = res && res.result ? res.result : res;
              if (r && r.report) renderBrainCacheReport(r.report);
              showToast('已将该会话移入回收站（释放 ' + fmtCacheBytes(r && r.freedBytes) + '）', false);
            })
            .catch((err) => showToast((err && err.message) || '清理失败', true))
            .finally(() => { cacheBusy = false; });
          return;
        }
        const cleanBtn = e.target && e.target.closest ? e.target.closest('[data-cache-clean]') : null;
        if (cleanBtn && !cleanBtn.disabled && !cacheBusy) {
          const scope = cleanBtn.getAttribute('data-cache-clean') || '';
          cacheBusy = true;
          cleanBtn.disabled = true;
          callBackend('studio_clean_brain_cache', { scope, olderThanDays: 7 })
            .then((res) => {
              const r = res && res.result ? res.result : res;
              if (r && r.report) renderBrainCacheReport(r.report);
              showToast('已移入回收站 ' + ((r && r.movedCount) || 0) + ' 项（释放 ' + fmtCacheBytes(r && r.freedBytes) + '）', false);
            })
            .catch((err) => showToast((err && err.message) || '清理失败', true))
            .finally(() => { cacheBusy = false; });
        }
      });
    }

    const masterSw = dom.masterSw || byId('ag-st-master-sw');
    if (masterSw) {
      masterSw.addEventListener('click', () => {
        if (!st.settingsLoaded || masterSw.disabled) return;
        const next = !masterSw.classList.contains('is-on');
        masterSw.classList.toggle('is-on', next);
        masterSw.setAttribute('aria-checked', next ? 'true' : 'false');
        saveSettingsPatch({ enabled: next });
      });
    }

    const autoRelaunchSw = dom.autoRelaunchSw || byId('ag-st-autorelaunch-sw');
    if (autoRelaunchSw) {
      autoRelaunchSw.addEventListener('click', () => {
        if (!st.settingsLoaded || autoRelaunchSw.disabled) return;
        const next = !autoRelaunchSw.classList.contains('is-on');
        autoRelaunchSw.classList.toggle('is-on', next);
        autoRelaunchSw.setAttribute('aria-checked', next ? 'true' : 'false');
        saveSettingsPatch({ autoRelaunch: next });
      });
    }

    function revealLauncherShortcut() {
      callBackend('studio_reveal_launcher', {})
        .then(() => {
          const copy = getLauncherPlatformCopy(st.settings && st.settings.platform);
          showToast(copy.revealToast, false);
        })
        .catch((err) => showToast((err && err.message) || '定位失败', true));
    }

    const launcherCreateBtn = dom.launcherCreateBtn || byId('ag-st-launcher-create-btn');
    if (launcherCreateBtn) {
      launcherCreateBtn.addEventListener('click', () => {
        if (!st.settingsLoaded || st.creatingLauncher || launcherCreateBtn.disabled) return;
        st.creatingLauncher = true;
        st.launcherError = '';
        renderSettings();
        callBackend('studio_create_launcher', {})
          .then((res) => {
            st.creatingLauncher = false;
            const createdPath = res && typeof res.path === 'string' ? res.path.trim() : '';
            if (!st.settings) st.settings = {};
            if (createdPath) st.settings.launcherPath = createdPath;
            st.launcherError = '';
            st.launcherJustCreated = true;
            st.launcherGuideOpen = true;
            renderSettings();
            showToast('已创建带参数快捷方式，请查看下方引导', false);
          })
          .catch((err) => {
            st.creatingLauncher = false;
            st.launcherJustCreated = false;
            st.launcherError = (err && err.message) || '未能自动创建快捷方式';
            st.launcherGuideOpen = true;
            renderSettings();
            showToast(st.launcherError, true);
          });
      });
    }

    const launcherGuideBtn = dom.launcherGuideBtn || byId('ag-st-launcher-guide-btn');
    if (launcherGuideBtn) {
      launcherGuideBtn.addEventListener('click', () => {
        st.launcherGuideOpen = !st.launcherGuideOpen;
        if (!st.launcherGuideOpen) {
          st.launcherJustCreated = false;
          st.launcherError = '';
        }
        renderSettings();
      });
    }

    const guideCloseBtn = dom.guideCloseBtn || byId('ag-st-launcher-guide-close');
    if (guideCloseBtn) {
      guideCloseBtn.addEventListener('click', () => {
        st.launcherGuideOpen = false;
        st.launcherJustCreated = false;
        st.launcherError = '';
        renderSettings();
      });
    }

    const launcherRevealBtn = dom.launcherRevealBtn || byId('ag-st-launcher-reveal-btn');
    if (launcherRevealBtn) {
      launcherRevealBtn.addEventListener('click', revealLauncherShortcut);
    }

    const guideRevealBtn = dom.guideRevealBtn || byId('ag-st-guide-reveal-btn');
    if (guideRevealBtn) {
      guideRevealBtn.addEventListener('click', revealLauncherShortcut);
    }

    const guideCopyBtn = dom.guideCopyBtn || byId('ag-st-guide-copy-flag');
    if (guideCopyBtn) {
      guideCopyBtn.addEventListener('click', () => {
        const markCopied = () => {
          st.flagCopied = true;
          renderLauncherGuide();
          showToast('已复制启动参数 ' + CDP_LAUNCH_FLAG, false);
          if (st.copyFlagTimer) clearTimeout(st.copyFlagTimer);
          st.copyFlagTimer = setTimeout(() => {
            st.copyFlagTimer = 0;
            st.flagCopied = false;
            renderLauncherGuide();
          }, 1800);
        };
        const fallbackCopy = () => {
          try {
            const ta = document.createElement('textarea');
            ta.value = CDP_LAUNCH_FLAG;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            if (typeof ta.select === 'function') ta.select();
            const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
            if (ta.parentNode) ta.parentNode.removeChild(ta);
            return Boolean(ok);
          } catch (e) {
            return false;
          }
        };
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard
            .writeText(CDP_LAUNCH_FLAG)
            .then(markCopied)
            .catch(() => {
              if (fallbackCopy()) markCopied();
              else showToast('复制失败，请手动复制 ' + CDP_LAUNCH_FLAG, true);
            });
        } else if (fallbackCopy()) {
          markCopied();
        } else {
          showToast('请手动复制 ' + CDP_LAUNCH_FLAG, false);
        }
      });
    }
    for (let i = 0; i < dom.hintEntries.length; i++) {
      const entry = dom.hintEntries[i];
      entry.btn.addEventListener('mouseenter', () => {
        closeAllHints(entry);
        setHintOpen(entry, true);
      });
      entry.btn.addEventListener('mouseleave', () => {
        if (!entry.pinned) setHintOpen(entry, false);
      });
      entry.btn.addEventListener('focus', () => {
        closeAllHints(entry);
        setHintOpen(entry, true);
      });
      entry.btn.addEventListener('blur', () => {
        if (!entry.pinned) setHintOpen(entry, false);
      });
      entry.btn.addEventListener('click', (e) => {
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        const nextPin = !entry.pinned;
        closeAllHints(nextPin ? entry : null);
        entry.pinned = nextPin;
        setHintOpen(entry, nextPin);
      });
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('click', onDocPointerDownHints);
      document.addEventListener('keydown', onDocKeyDownHints);
    }
  }

  function onWindowResize() {
    if (st.resResizeTimer) {
      clearTimeout(st.resResizeTimer);
      st.resResizeTimer = 0;
    }
    st.resResizeTimer = setTimeout(() => {
      st.resResizeTimer = 0;
      syncSceneResolutionUi(currentUiSceneResolution());
    }, 120);
  }

  function onWindowFocus() {
    studioSync.refresh();
  }

  function onDocumentVisibilityChange() {
    if (!document.hidden) studioSync.refresh();
    if (document.hidden) {
      StudioSceneEngine.stopHover();
    } else {
      if (st.galleryDirty && st.tab === 'gallery') {
        st.galleryDirty = false;
        try { renderGallery(); } catch (e) {}
      }
    }
  }

  function scheduleInitialDoctor() {
    if (st.initialDoctorScheduled || st.doctor || st.doctorInFlight || !mcpConnected) return;
    st.initialDoctorScheduled = true;
    const trigger = () => {
      st.initialDoctorTimer = setTimeout(() => {
        st.initialDoctorTimer = 0;
        if (!st.doctor && !st.doctorInFlight && mcpConnected) {
          loadDoctor(false);
        }
      }, 160);
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(trigger);
    } else {
      trigger();
    }
  }

  function flushDeferredBootGallery() {
    if (st.bootWaitTimer) {
      clearTimeout(st.bootWaitTimer);
      st.bootWaitTimer = 0;
    }
    const wasDeferred = st.bootGalleryDeferred;
    st.bootReady = true;
    st.bootGalleryDeferred = false;
    if (wasDeferred && st.themes.length > 0) {
      if (document.hidden || st.tab !== 'gallery') {
        st.galleryDirty = true;
        syncGalleryActiveState();
      } else {
        st.galleryDirty = false;
        renderGallery();
      }
    }
    scheduleInitialDoctor();
  }

  function onPreviewKeyDown(e) {
    if (e && e.key === 'Escape' && st.previewOpen) {
      closeBackdropPreview(true);
    }
  }

  function onPreviewPointerEnd() {
    if (!st.previewDragging) return;
    st.previewDragging = false;
    if (dom.previewCard) dom.previewCard.classList.remove('is-dragging');
    scheduleBackdropPreviewRender();
    scheduleHideBackdropPreview(1500);
  }

  function onPreviewWindowResize() {
    if (st.previewOpen) positionBackdropPreview(st.previewAnchorEl);
  }

  function cleanupStudio() {
    stopUpdatePoll();
    clearBackdropSaveTimers();
    closeBackdropPreview(true);
    if (st.accentRaf && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(st.accentRaf); } catch (e) {}
      st.accentRaf = 0;
    }
    if (st.toastTimer) {
      clearTimeout(st.toastTimer);
      st.toastTimer = 0;
    }
    if (st.copyFlagTimer) {
      clearTimeout(st.copyFlagTimer);
      st.copyFlagTimer = 0;
    }
    if (st.resResizeTimer) {
      clearTimeout(st.resResizeTimer);
      st.resResizeTimer = 0;
    }
    if (st.rollbackTimer) {
      clearTimeout(st.rollbackTimer);
      st.rollbackTimer = 0;
    }
    if (st.doctorCheckNoticeTimer) {
      clearTimeout(st.doctorCheckNoticeTimer);
      st.doctorCheckNoticeTimer = 0;
    }
    if (st.reloadSettingsTimer) {
      clearTimeout(st.reloadSettingsTimer);
      st.reloadSettingsTimer = 0;
    }
    if (st.bootWaitTimer) {
      clearTimeout(st.bootWaitTimer);
      st.bootWaitTimer = 0;
    }
    if (st.initialDoctorTimer) {
      clearTimeout(st.initialDoctorTimer);
      st.initialDoctorTimer = 0;
    }
    if (mcpFallbackTimer) {
      clearTimeout(mcpFallbackTimer);
      mcpFallbackTimer = 0;
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      try { document.removeEventListener('click', onDocPointerDownHints); } catch (e) {}
      try { document.removeEventListener('keydown', onDocKeyDownHints); } catch (e) {}
      try { document.removeEventListener('visibilitychange', onDocumentVisibilityChange); } catch (e) {}
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      try { window.removeEventListener('resize', onWindowResize); } catch (e) {}
      try { window.removeEventListener('resize', onPreviewWindowResize); } catch (e) {}
      try { window.removeEventListener('keydown', onPreviewKeyDown); } catch (e) {}
      try { window.removeEventListener('pointerup', onPreviewPointerEnd); } catch (e) {}
      try { window.removeEventListener('pointercancel', onPreviewPointerEnd); } catch (e) {}
      try { window.removeEventListener('focus', onWindowFocus); } catch (e) {}
    }
    studioSync.stop();
    StudioSceneEngine.dispose();
  }
  window.addEventListener('resize', onWindowResize);
  window.addEventListener('resize', onPreviewWindowResize, { passive: true });
  window.addEventListener('keydown', onPreviewKeyDown);
  window.addEventListener('pointerup', onPreviewPointerEnd, { passive: true });
  window.addEventListener('pointercancel', onPreviewPointerEnd, { passive: true });
  window.addEventListener('focus', onWindowFocus);
  window.addEventListener('pagehide', cleanupStudio);
  window.addEventListener('beforeunload', cleanupStudio);
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onDocumentVisibilityChange);
  }

  async function initMcpApp() {
    if (!mcpSdk) {
      flushDeferredBootGallery();
      if (st.themes.length === 0) {
        renderGalleryEmpty('未检测到 MCP App 运行环境');
      }
      return;
    }
    const versionMeta =
      typeof document !== 'undefined' && typeof document.querySelector === 'function'
        ? document.querySelector('meta[name="ag-version"]')
        : null;
    const studioVersion =
      (versionMeta &&
        typeof versionMeta.getAttribute === 'function' &&
        String(versionMeta.getAttribute('content') || '').trim()) ||
      '0.7.9';
    const app = new mcpSdk.App({ name: 'AgyPrism Studio', version: studioVersion }, {}, { autoResize: false });
    mcpApp = app;

    // Register handlers before connect() per SEP-1865 so initial tool notifications are never missed.
    app.onteardown = async () => {
      cleanupStudio();
      return {};
    };
    app.ontoolinput = (params) => {
      const args = params && params.arguments;
      if (args && args.tab) setTab(args.tab, true);
    };
    app.ontoolresult = (result) => {
      if (result && result.isError) {
        const errData = extractToolResultData(result);
        const msg =
          (errData && typeof errData.error === 'string' && errData.error.trim()) ||
          (errData && typeof errData._rawText === 'string' && errData._rawText.trim()) ||
          '载入失败';
        showToast(msg, true);
        return;
      }
      const payload =
        result && result.structuredContent && typeof result.structuredContent === 'object'
          ? result.structuredContent
          : parseToolResultText(result);
      hydrateFromToolResult(payload);
    };
    app.onhostcontextchanged = (ctx) => {
      applyMcpHostContext(ctx);
    };

    const connectTask = (async () => {
      await app.connect();
      mcpConnected = true;
      studioSync.start();
      const ctx = typeof app.getHostContext === 'function' ? app.getHostContext() : null;
      applyMcpHostContext(ctx);
    })();
    mcpConnectPromise = connectTask;

    try {
      await connectTask;
    } catch (err) {
      mcpConnected = false;
      flushDeferredBootGallery();
      if (st.themes.length === 0) {
        renderGalleryEmpty('未连接到本地服务');
      } else {
        showToast('未连接到本地服务', true);
      }
      return;
    }

    flushDeferredBootGallery();

    if (!mcpHydrated) {
      mcpFallbackTimer = setTimeout(() => {
        mcpFallbackTimer = 0;
        if (!st.settingsLoaded) loadSettings();
        if (!st.doctor) loadDoctor(false);
      }, 120);
    } else {
      if (!st.settingsLoaded) loadSettings();
      if (!st.doctor) scheduleInitialDoctor();
    }
  }

  function hydrateInitialBoot() {
    if (!mcpSdk || typeof window === 'undefined') {
      st.bootReady = true;
      return;
    }
    const boot = window.__AG_STUDIO_BOOT__;
    if (!boot || typeof boot !== 'object') return;
    try {
      delete window.__AG_STUDIO_BOOT__;
    } catch (e) {
      window.__AG_STUDIO_BOOT__ = null;
    }
    if (boot.settings && typeof boot.settings === 'object') {
      st.lastSettingsAt = Date.now();
      applySettingsData(
        boot.settings,
        false,
        typeof boot.themeCss === 'string' ? boot.themeCss : '',
        typeof boot.previewCss === 'string' ? boot.previewCss : ''
      );
      if (st.bootGalleryDeferred && !st.bootWaitTimer) {
        st.bootWaitTimer = setTimeout(flushDeferredBootGallery, 60);
      }
    }
  }

  const presetAttrMode =
    document.documentElement && document.documentElement.getAttribute
      ? document.documentElement.getAttribute('data-ag-theme-mode')
      : '';
  const initialMode =
    presetAttrMode === 'dark' || presetAttrMode === 'light'
      ? presetAttrMode
      : window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  const initialTheme = (
    (document.documentElement && document.documentElement.getAttribute
      ? document.documentElement.getAttribute('data-ag-theme')
      : '') || ''
  ).trim();
  if (initialTheme) {
    st.activeTheme = initialTheme;
    st.committedTheme = initialTheme;
    document.documentElement.setAttribute('data-ag-theme', initialTheme);
  }
  const prePreviewEl = byId('ag-studio-preview-tokens');
  if (prePreviewEl) {
    st.previewCssSig = hashString(prePreviewEl.textContent || '');
  }
  setMode(initialMode);
  buildDom();
  setTab('gallery', true);
  hydrateInitialBoot();
  initMcpApp();
