  // ============================================================
  // Settings Rendering
  // ============================================================

  function renderUpdateSection() {
    const s = st.settings;
    const u = (s && s.update) || {};
    const cur = fmtVer(u.currentVersion || (s && s.version) || '');
    const latest = fmtVer(u.latestVersion || '');
    const phase = u.phase || 'idle';
    const busy = phase === 'downloading' || phase === 'verifying' || phase === 'installing' || phase === 'restarting';
    const avail = Boolean(u.updateAvailable && u.latestVersion);

    const tabDot = dom.updDot || byId('ag-st-upd-dot');
    if (tabDot) tabDot.classList.toggle('is-on', avail && phase !== 'done');

    const verDot = dom.verDot || byId('ag-st-ver-dot');
    const verEl = dom.verEl || byId('ag-st-ver');
    const noteEl = dom.updNote || byId('ag-st-upd-note');
    const btn = dom.updBtn || byId('ag-st-upd-btn');
    const progEl = dom.progEl || byId('ag-st-prog');
    const barEl = dom.progBar || byId('ag-st-prog-bar');
    if (!verEl || !btn || !noteEl) return;

    if (st.applyingUpdate) {
      if (verDot) verDot.style.display = 'inline-block';
      verEl.textContent = avail ? cur + ' → ' + latest : cur;
      setInlineNote(noteEl, u.message || '正在启动更新…', '');
      btn.className = 'ag-st-btn is-primary';
      btn.disabled = true;
      btn.textContent = '更新中…';
      return;
    }

    if (busy) {
      if (verDot) verDot.style.display = 'inline-block';
      verEl.textContent = avail ? cur + ' → ' + latest : cur;
      setInlineNote(noteEl, u.message || '正在更新…', '');
      btn.className = 'ag-st-btn is-primary';
      btn.disabled = true;
      btn.textContent = phase === 'downloading' ? '下载中…' : phase === 'restarting' ? '重启中…' : '安装中…';
      if (progEl && barEl) {
        progEl.classList.add('is-on');
        barEl.style.width = Math.max(6, Math.min(100, Number(u.percent) || 12)) + '%';
      }
      return;
    }

    if (progEl && barEl) {
      progEl.classList.remove('is-on');
      barEl.style.width = '0%';
    }

    if (avail) {
      const hasErr = phase === 'error' || Boolean(u.error);
      if (verDot) {
        verDot.style.display = 'inline-block';
        verDot.className = 'ag-st-dot ' + (hasErr ? 'is-err' : 'is-warn');
      }
      verEl.textContent = cur + ' → ' + latest;
      if (hasErr) {
        setInlineNote(noteEl, u.error || u.message || '更新失败，请重试', 'err');
      } else {
        setInlineNote(noteEl, u.releaseNote || '发现新版本', 'warn');
      }
      btn.className = phase === 'done' ? 'ag-st-btn is-primary' : 'ag-st-btn is-primary has-upd-dot';
      btn.disabled = st.rollingBack;
      btn.textContent = hasErr ? '重试更新' : '立即更新';
      return;
    }

    const checking = st.checkingUpdate || phase === 'checking';
    if (verDot) verDot.style.display = 'none';
    verEl.textContent = cur;
    btn.className = 'ag-st-btn';
    btn.disabled = checking || st.rollingBack;
    btn.textContent = checking ? '检查中…' : '检查更新';

    if (u.error) {
      setInlineNote(noteEl, u.error, 'err');
    } else if (phase === 'done') {
      setInlineNote(noteEl, u.message || '已更新至最新版本', '');
    } else if (st.userCheckedUpdate && u.checkStatus === 'no_release') {
      setInlineNote(noteEl, '暂无发布版本', '');
    } else if (st.userCheckedUpdate && u.checkStatus === 'up_to_date') {
      setInlineNote(noteEl, '当前已是最新版本', '');
    } else if (s && s.config && s.config.autoUpdate) {
      setInlineNote(noteEl, '已开启后台自动检查与静默更新', '');
    } else {
      setInlineNote(noteEl, '', '');
    }
  }

  function currentUiSceneResolution() {
    const seg = dom.resSeg || document.querySelector('[data-set-seg="sceneResolution"]');
    if (seg) {
      const onBtn = seg.querySelector('button.is-on[data-val]');
      if (onBtn) return normalizeSceneResolution(onBtn.getAttribute('data-val'));
    }
    return normalizeSceneResolution(st.settings && st.settings.config && st.settings.config.sceneResolution);
  }

  function syncSceneResolutionUi(activeVal) {
    const model = computeMonitorResModel();
    const active = normalizeSceneResolution(activeVal);
    const seg = dom.resSeg || document.querySelector('[data-set-seg="sceneResolution"]');
    let activeTier = model.tiers[3];
    if (seg) {
      const btns = seg.querySelectorAll('button[data-val]');
      for (let i = 0; i < btns.length; i++) {
        const b = btns[i];
        const val = b.getAttribute('data-val');
        let tier = null;
        for (let j = 0; j < model.tiers.length; j++) {
          if (model.tiers[j].val === val) {
            tier = model.tiers[j];
            break;
          }
        }
        if (!tier) continue;
        if (tier.val === active) activeTier = tier;
        b.textContent = tier.label;
        const tip = tier.name + ' · ' + tier.w + '×' + tier.h;
        b.title = tip;
        b.setAttribute('aria-label', tip);
      }
    } else {
      for (let j = 0; j < model.tiers.length; j++) {
        if (model.tiers[j].val === active) {
          activeTier = model.tiers[j];
          break;
        }
      }
    }
    const noteEl = dom.resNote || byId('ag-st-res-note');
    if (noteEl && activeTier) {
      const suffix = active === 'native' ? '（原生 · 默认）' : '';
      const text = '显示器 ' + model.physW + '×' + model.physH + ' · 渲染 ' + activeTier.w + '×' + activeTier.h + suffix;
      setInlineNote(noteEl, text, '');
    }
  }

  function syncSceneQualityUi(activeVal) {
    const active = normalizeSceneQuality(activeVal);
    let item = SCENE_QUALITY_ITEMS[2];
    for (let i = 0; i < SCENE_QUALITY_ITEMS.length; i++) {
      if (SCENE_QUALITY_ITEMS[i].val === active) {
        item = SCENE_QUALITY_ITEMS[i];
        break;
      }
    }
    const noteEl = dom.qualityNote || byId('ag-st-quality-note');
    if (noteEl && item) {
      setInlineNote(noteEl, item.note, '');
    }
  }

  function syncSceneRowsMuted(dynOn) {
    const muted = !dynOn;
    if (dom.resRow) dom.resRow.classList.toggle('is-muted', muted);
    if (dom.qualityRow) dom.qualityRow.classList.toggle('is-muted', muted);
  }

  function refreshGalleryForSceneChange() {
    if (!Array.isArray(st.themes) || st.themes.length === 0) return;
    if (document.hidden || st.tab !== 'gallery') {
      st.galleryDirty = true;
    } else {
      st.galleryDirty = false;
      renderGallery();
    }
  }

  function renderLauncherGuide() {
    const guide = dom.launcherGuide || byId('ag-st-launcher-guide');
    if (!guide) return;
    const s = st.settings || {};
    const launcherPath = typeof s.launcherPath === 'string' ? s.launcherPath.trim() : '';
    const hasErr = Boolean(st.launcherError);
    const shouldShow = Boolean(st.launcherGuideOpen && (launcherPath || hasErr));
    guide.hidden = !shouldShow;
    if (!shouldShow) return;

    const copy = getLauncherPlatformCopy(s.platform);
    guide.classList.toggle('is-warn', hasErr);
    setGuideEmblemIcon(dom.guideIcon, hasErr);

    if (dom.guideTitle) {
      dom.guideTitle.textContent = hasErr
        ? '未检测到 Antigravity 安装位置'
        : st.launcherJustCreated
          ? '快捷方式已创建'
          : '快捷方式使用引导';
    }
    if (dom.guideSub) {
      dom.guideSub.textContent = hasErr
        ? st.launcherError + '；可手动附带启动参数或开启「自动重启」。'
        : '原图标完整保留；用新快捷方式启动免重启，可与「自动重启」共存。';
    }

    if (dom.guideArtifact) {
      dom.guideArtifact.hidden = hasErr || !launcherPath;
    }
    if (dom.guidePlatTag) {
      dom.guidePlatTag.textContent = copy.platTag;
    }
    if (dom.guidePath) {
      dom.guidePath.textContent = launcherPath;
      dom.guidePath.title = launcherPath;
    }
    if (dom.guideRevealBtn) {
      dom.guideRevealBtn.textContent = copy.fullReveal;
      dom.guideRevealBtn.classList.toggle('is-primary', Boolean(st.launcherJustCreated && !hasErr));
    }

    const stepsContainer = dom.guideSteps || byId('ag-st-guide-steps');
    if (stepsContainer) {
      clearChildren(stepsContainer);
      const list = hasErr ? copy.manualSteps : copy.steps;
      stepsContainer.classList.toggle('is-two-col', list.length === 2);
      for (let i = 0; i < list.length; i++) {
        const step = list[i];
        const card = createEl('div', 'ag-st-guide-step');
        const head = createEl('div', 'ag-st-guide-step-head');
        head.appendChild(createEl('span', 'ag-st-guide-num', String(i + 1)));
        head.appendChild(createEl('span', 'ag-st-guide-step-title', step.title));
        card.appendChild(head);
        card.appendChild(createEl('div', 'ag-st-guide-step-desc', step.desc));
        stepsContainer.appendChild(card);
      }
    }

    const doc = st.doctor;
    const disconnected = Boolean(doc && doc.cdpReachable === false);
    const connected = Boolean(doc && doc.cdpReachable === true);
    if (dom.guideStatus && dom.guideStatusDot && dom.guideStatusText) {
      dom.guideStatus.classList.toggle('is-warn', disconnected);
      if (disconnected) {
        dom.guideStatusDot.className = 'ag-st-dot is-warn';
        dom.guideStatusText.textContent = '当前窗口未带调试参数，退出后用新快捷方式打开即生效';
      } else if (connected) {
        dom.guideStatusDot.className = 'ag-st-dot';
        dom.guideStatusText.textContent = '当前窗口已生效，下次起用新快捷方式启动即可免重启';
      } else {
        dom.guideStatusDot.className = 'ag-st-dot is-idle';
        dom.guideStatusText.textContent = '原图标仍可随时用于打开原版界面';
      }
    }

    if (dom.guideCopyBtn && dom.guideCopyLabel) {
      dom.guideCopyBtn.classList.toggle('is-primary', hasErr && !st.flagCopied);
      dom.guideCopyBtn.classList.toggle('is-copied', Boolean(st.flagCopied));
      dom.guideCopyLabel.textContent = st.flagCopied ? '已复制 ' + CDP_LAUNCH_FLAG : CDP_LAUNCH_FLAG;
    }
  }

  function getCurrentThemeManifest() {
    const id =
      st.activeTheme ||
      st.committedTheme ||
      (st.settings && st.settings.config && st.settings.config.theme) ||
      '';
    if (!id || !Array.isArray(st.themes)) return null;
    for (let i = 0; i < st.themes.length; i++) {
      if (st.themes[i] && st.themes[i].id === id) return st.themes[i];
    }
    return null;
  }

  function resolveEffectiveBackdrop(manifest, cfg) {
    const bd = manifest && manifest.backdrop;
    if (!bd || !bd.enabled) return null;
    const isDark = st.mode === 'dark';
    const defs = (isDark ? bd.dark : bd.light) || {};
    const allOv = (cfg && cfg.themeSettings && typeof cfg.themeSettings === 'object') ? cfg.themeSettings : {};
    const ov = (allOv[manifest.id] && typeof allOv[manifest.id] === 'object') ? allOv[manifest.id] : {};
    const rawStyle = typeof ov.style === 'string' && ov.style.trim() ? ov.style.trim().toLowerCase() : (defs.style || 'scenic');
    const style = rawStyle === 'off' || rawStyle === 'soft' || rawStyle === 'scenic' || rawStyle === 'immersive' ? rawStyle : 'scenic';
    const imm = style === 'immersive';
    const soft = style === 'soft';
    const clamp = (v, lo, hi, fb) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : fb;
    };
    const defChrome = clamp(defs.chrome, 20, 98, 80);
    const defChromeEnd = clamp(defs.chromeEnd, 15, 98, Math.max(15, defChrome - 5));
    const chromeDelta = Math.max(0, defChrome - defChromeEnd);
    const defChatCore = clamp(defs.chatCore, 80, 100, 90);
    const defChatEdge = clamp(defs.chatEdge, 20, 98, 50);
    const defFeather = clamp(defs.chatFeather, 0, 100, 80);
    const defBlur = clamp(defs.ambientBlur, 0, 40, 6);
    const defReveal = clamp(defs.edgeReveal, 0, 100, 100);
    const defChromeBlur = clamp(defs.chromeBlur, 0, 24, 12);
    const defSide = clamp(defs.sidePanel, 65, 100, isDark ? 88 : 86);

    const baseChrome = imm ? clamp(defChrome - 10, 20, 98, defChrome) : defChrome;
    const baseChatCore = imm ? clamp(defChatCore - 3, 80, 100, defChatCore) : defChatCore;
    const baseChatEdge = soft
      ? clamp(defChatEdge + 14, 48, 88, defChatEdge)
      : imm
        ? clamp(defChatEdge - 10, 20, 98, defChatEdge)
        : defChatEdge;
    const baseBlur = soft ? clamp(defBlur + 14, 28, 40, defBlur) : defBlur;
    const baseReveal = soft ? 0 : imm ? clamp(defReveal + 18, 0, 100, defReveal) : defReveal;
    const baseSide = imm ? clamp(defSide - 5, 65, 100, defSide) : defSide;

    const chrome = ov.chrome != null ? clamp(ov.chrome, 20, 98, baseChrome) : baseChrome;
    const supportsDyn = Boolean(bd.supportsDynamic);
    const supportsInt = Boolean(bd.supportsInteractive);
    const globalDyn = cfg.dynamicBackground !== false;
    const values = {
      dynamic: supportsDyn && (typeof ov.dynamic === 'boolean' ? ov.dynamic : (globalDyn && defs.dynamic !== false)),
      interactive: supportsInt && (typeof ov.interactive === 'boolean' ? ov.interactive : (defs.interactive !== false)),
      style,
      chrome,
      chromeEnd: clamp(chrome - chromeDelta, 15, 98, defChromeEnd),
      chromeBlur: ov.chromeBlur != null ? clamp(ov.chromeBlur, 0, 24, defChromeBlur) : defChromeBlur,
      chatCore: ov.chatCore != null ? clamp(ov.chatCore, 80, 100, baseChatCore) : baseChatCore,
      chatEdge: ov.chatEdge != null ? clamp(ov.chatEdge, 20, 98, baseChatEdge) : baseChatEdge,
      chatFeather: ov.chatFeather != null ? clamp(ov.chatFeather, 0, 100, defFeather) : defFeather,
      ambientBlur: ov.ambientBlur != null ? clamp(ov.ambientBlur, 0, 40, baseBlur) : baseBlur,
      edgeReveal: soft ? 0 : (ov.edgeReveal != null ? clamp(ov.edgeReveal, 0, 100, baseReveal) : baseReveal),
      sidePanel: ov.sidePanel != null ? clamp(ov.sidePanel, 65, 100, baseSide) : baseSide,
      cleanChat: typeof ov.cleanChat === 'boolean' ? ov.cleanChat : Boolean(defs.cleanChat)
    };
    const hasCustom = Object.keys(ov).length > 0;
    return { bd, values, hasCustom, themeId: manifest.id, chromeDelta };
  }

  const BACKDROP_FIELD_LABELS = {
    chrome: { label: '顶栏与侧栏透明度', unit: '%', zone: 'chrome', invert: true },
    chromeBlur: { label: '侧栏模糊度', unit: 'px', zone: 'chrome' },
    chatCore: { label: '正文区透明度', unit: '%', zone: 'core', invert: true },
    chatEdge: { label: '两侧留白透明度', unit: '%', zone: 'wing', invert: true },
    chatFeather: { label: '渐变过渡宽度', unit: '%', zone: 'wing' },
    ambientBlur: { label: '背景模糊度', unit: 'px', zone: 'wing' },
    edgeReveal: { label: '两侧清晰度', unit: '%', zone: 'wing' },
    style: { label: '背景透出方式', unit: '', zone: '' },
    cleanChat: { label: '对话区隐藏前景装饰', unit: '', zone: '' }
  };

  function clearPreviewHideTimer() {
    if (st.previewHideTimer) {
      clearTimeout(st.previewHideTimer);
      st.previewHideTimer = 0;
    }
    if (st.previewFadeTimer) {
      clearTimeout(st.previewFadeTimer);
      st.previewFadeTimer = 0;
    }
  }

  function clearBackdropSaveTimers() {
    if (!st.backdropSaveTimers) return;
    for (const k in st.backdropSaveTimers) {
      if (Object.prototype.hasOwnProperty.call(st.backdropSaveTimers, k)) {
        try { clearTimeout(st.backdropSaveTimers[k]); } catch (e) {}
        delete st.backdropSaveTimers[k];
      }
    }
  }

  function closeBackdropPreview(force) {
    if (!force && st.previewPinned) return;
    clearPreviewHideTimer();
    if (st.previewRaf && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(st.previewRaf); } catch (e) {}
      st.previewRaf = 0;
    }
    st.previewOpen = false;
    st.previewPinned = false;
    st.previewDragging = false;
    st.previewHover = false;
    st.previewActiveField = '';
    if (dom.previewCard) {
      dom.previewCard.classList.remove('is-show', 'is-dragging');
      dom.previewCard.hidden = true;
    }
    if (dom.themePreviewBtn) {
      dom.themePreviewBtn.classList.remove('is-on');
      dom.themePreviewBtn.setAttribute('aria-pressed', 'false');
    }
    if (dom.previewPinBtn) {
      dom.previewPinBtn.classList.remove('is-on');
      dom.previewPinBtn.setAttribute('aria-pressed', 'false');
      dom.previewPinBtn.textContent = '固定';
    }
  }

  function scheduleHideBackdropPreview(delayMs) {
    clearPreviewHideTimer();
    if (st.previewPinned || st.previewDragging || st.previewHover) return;
    st.previewHideTimer = setTimeout(() => {
      st.previewHideTimer = 0;
      if (st.previewPinned || st.previewDragging || st.previewHover) return;
      if (!dom.previewCard) return;
      dom.previewCard.classList.remove('is-show', 'is-dragging');
      st.previewOpen = false;
      st.previewActiveField = '';
      st.previewFadeTimer = setTimeout(() => {
        st.previewFadeTimer = 0;
        if (!st.previewOpen && dom.previewCard) dom.previewCard.hidden = true;
      }, 200);
    }, delayMs || 1500);
  }

  function setBackdropPreviewPin(nextPinned) {
    st.previewPinned = Boolean(nextPinned);
    if (st.previewPinned) clearPreviewHideTimer();
    if (dom.themePreviewBtn) {
      dom.themePreviewBtn.classList.toggle('is-on', st.previewPinned);
      dom.themePreviewBtn.setAttribute('aria-pressed', st.previewPinned ? 'true' : 'false');
    }
    if (dom.previewPinBtn) {
      dom.previewPinBtn.classList.toggle('is-on', st.previewPinned);
      dom.previewPinBtn.setAttribute('aria-pressed', st.previewPinned ? 'true' : 'false');
      dom.previewPinBtn.textContent = st.previewPinned ? '已固定' : '固定';
    }
  }

  function positionBackdropPreview(anchorEl) {
    const card = dom.previewCard;
    if (!card) return;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const pad = 16;
    const topPad = vh >= 360 ? 60 : pad;
    const maxWByH = Math.floor(Math.max(120, vh - topPad - pad - 56) * 16 / 10) + 24;
    const cardW = Math.max(240, Math.min(680, vw - pad * 2, maxWByH));
    card.style.width = cardW + 'px';
    const stageH = Math.round((cardW - 24) * 10 / 16);
    const cardH = stageH + 56;
    const target = anchorEl && typeof anchorEl.getBoundingClientRect === 'function'
      ? anchorEl
      : (dom.secTheme && typeof dom.secTheme.getBoundingClientRect === 'function' ? dom.secTheme : null);
    let left = Math.round((vw - cardW) * 0.5);
    let top = Math.max(topPad, Math.round(topPad + (vh - topPad - pad - cardH) * 0.5));
    if (target) {
      const r = target.getBoundingClientRect();
      const gap = 14;
      const roomAbove = r.top - topPad;
      const roomBelow = vh - r.bottom - pad;
      if (roomAbove >= cardH + gap) {
        top = Math.round(r.top - cardH - gap);
      } else if (roomBelow >= cardH + gap) {
        top = Math.round(r.bottom + gap);
      } else if (roomAbove >= roomBelow) {
        top = topPad;
      } else {
        top = Math.max(topPad, vh - cardH - pad);
      }
      // On very short viewports where vertical placement overlaps the active slider row, nudge horizontally away from the thumb.
      const overlapsY = top < r.bottom + 4 && top + cardH > r.top - 4;
      if (overlapsY && vw >= cardW + 300) {
        const anchorCenterX = r.left + r.width * 0.5;
        if (anchorCenterX < vw * 0.5) left = Math.round(vw - cardW - pad);
        else left = pad;
      } else {
        left = Math.max(pad, Math.min(vw - cardW - pad, Math.round(r.left + r.width * 0.5 - cardW * 0.5)));
      }
    }
    card.style.left = Math.max(pad, Math.min(Math.max(pad, vw - cardW - pad), left)) + 'px';
    card.style.top = Math.max(topPad, Math.min(Math.max(topPad, vh - cardH - pad), top)) + 'px';
  }

  function readPreviewStageVars(stageEl, manifest, isDark) {
    const fbBg = isDark ? [0.07, 0.08, 0.11] : [0.97, 0.96, 0.95];
    const fbShell = isDark ? [0.05, 0.06, 0.08] : [0.93, 0.92, 0.91];
    let bgRgb = null;
    let shellRgb = null;
    let wallpaperCss = '';
    try {
      if (stageEl && typeof window.getComputedStyle === 'function') {
        const cs = window.getComputedStyle(stageEl);
        bgRgb = parseColorRgb(cs.getPropertyValue('--sk-bg'));
        shellRgb = parseColorRgb(cs.getPropertyValue('--sk-shell'));
        wallpaperCss = (cs.getPropertyValue('--sk-wallpaper') || '').trim();
      }
    } catch (e) {}
    const sw = manifest && manifest.swatches && Array.isArray(manifest.swatches[isDark ? 'dark' : 'light'])
      ? manifest.swatches[isDark ? 'dark' : 'light']
      : [];
    if (!shellRgb && sw[0]) shellRgb = parseColorRgb(sw[0]);
    if (!bgRgb && sw[1]) bgRgb = parseColorRgb(sw[1]);
    return {
      bgColor: bgRgb ? [bgRgb[0] / 255, bgRgb[1] / 255, bgRgb[2] / 255] : fbBg,
      shellColor: shellRgb ? [shellRgb[0] / 255, shellRgb[1] / 255, shellRgb[2] / 255] : fbShell,
      wallpaperCss
    };
  }

  function collectLiveBackdropValues(resolved) {
    const v = Object.assign({}, resolved.values);
    if (dom.bdSliders) {
      for (let i = 0; i < dom.bdSliders.length; i++) {
        const item = dom.bdSliders[i];
        if (!item || !item.input || item.input.disabled) continue;
        const activeOrPending = Boolean((st.previewDragging && st.previewActiveField === item.field) || st.backdropSaveTimers[item.field]);
        if (!activeOrPending) continue;
        const rawN = Math.round(Number(item.input.value));
        if (Number.isFinite(rawN)) v[item.field] = item.invert ? (100 - rawN) : rawN;
      }
    }
    const delta = typeof resolved.chromeDelta === 'number' ? resolved.chromeDelta : 5;
    v.chromeEnd = Math.max(15, Math.min(98, v.chrome - delta));
    if (v.style === 'soft') v.edgeReveal = 0;
    return v;
  }

  function renderBackdropPreviewCard() {
    st.previewRaf = 0;
    if (!st.previewOpen || !dom.previewCard || !dom.previewStage || !dom.previewCanvas) return;
    const manifest = getCurrentThemeManifest();
    const cfg = (st.settings && st.settings.config) || {};
    const resolved = st.settingsLoaded && manifest ? resolveEffectiveBackdrop(manifest, cfg) : null;
    if (!resolved) {
      closeBackdropPreview(true);
      return;
    }
    const hasCustomVariants = Boolean(manifest && Array.isArray(manifest.variants) && manifest.variants.length > 0);
    const modeKey = hasCustomVariants
      ? resolveThemeVariantKey(manifest, st.cardModes[manifest.id], st.mode)
      : (st.mode === 'dark' ? 'dark' : 'light');
    const isDark = hasCustomVariants ? isThemeVariantDark(manifest, modeKey) : modeKey === 'dark';
    const v = collectLiveBackdropValues(resolved);

    dom.previewStage.setAttribute('data-scene-theme', manifest.id);
    dom.previewStage.setAttribute('data-scene-mode', modeKey);
    dom.previewStage.classList.toggle('is-dark', isDark);
    if (typeof applyCustomStageFallbackVars === 'function') {
      applyCustomStageFallbackVars(dom.previewStage, manifest, modeKey);
    }

    if (dom.previewTitle) {
      const vObj = hasCustomVariants ? findThemeVariant(manifest, modeKey) : null;
      const modeLabel = vObj ? vObj.label : (isDark ? '深色' : '浅色');
      dom.previewTitle.textContent = (manifest.name || manifest.id) + ' · ' + modeLabel;
    }
    if (dom.previewStyleBadge) {
      let badge = v.style;
      for (let i = 0; i < BACKDROP_STYLE_ITEMS.length; i++) {
        if (BACKDROP_STYLE_ITEMS[i].val === v.style) {
          badge = BACKDROP_STYLE_ITEMS[i].badge || BACKDROP_STYLE_ITEMS[i].label;
          break;
        }
      }
      dom.previewStyleBadge.textContent = badge;
    }

    const fieldMeta = st.previewActiveField ? BACKDROP_FIELD_LABELS[st.previewActiveField] : null;
    if (dom.previewParamPill) {
      if (fieldMeta && st.previewActiveField !== 'style' && st.previewActiveField !== 'cleanChat') {
        const dispVal = fieldMeta.invert ? (100 - v[st.previewActiveField]) : v[st.previewActiveField];
        dom.previewParamPill.textContent = fieldMeta.label + ' · ' + String(dispVal) + fieldMeta.unit;
        dom.previewParamPill.hidden = false;
      } else if (st.previewActiveField === 'cleanChat') {
        dom.previewParamPill.textContent = (resolved.bd.cleanChatLabel || '对话区隐藏前景装饰') + ' · ' + (v.cleanChat ? '开' : '关');
        dom.previewParamPill.hidden = false;
      } else {
        dom.previewParamPill.hidden = true;
      }
    }

    const activeZone = fieldMeta && st.previewDragging ? fieldMeta.zone : '';
    if (dom.previewZones) {
      dom.previewZones.chrome.classList.toggle('is-hi', activeZone === 'chrome');
      dom.previewZones.core.classList.toggle('is-hi', activeZone === 'core');
      dom.previewZones.wingL.classList.toggle('is-hi', activeZone === 'wing');
      dom.previewZones.wingR.classList.toggle('is-hi', activeZone === 'wing');
    }

    const stageVars = readPreviewStageVars(dom.previewStage, manifest, isDark);
    StudioSceneEngine.renderBackdropPreview(
      dom.previewCanvas,
      manifest,
      modeKey,
      {
        winW: 1280,
        winH: 800,
        dpr: 2,
        mainRect: [244, 52, 1018, 732],
        mainRadius: 18,
        chatCol: [753, 245],
        style: v.style,
        chrome: v.chrome / 100,
        chromeEnd: v.chromeEnd / 100,
        chromeBlur: v.chromeBlur,
        chatCore: v.chatCore / 100,
        chatEdge: v.chatEdge / 100,
        chatFeather: v.chatFeather / 100,
        ambientBlur: v.ambientBlur,
        edgeReveal: v.edgeReveal / 100,
        sidePanel: v.sidePanel / 100,
        cleanChat: Boolean(v.cleanChat),
        bgColor: stageVars.bgColor,
        shellColor: stageVars.shellColor,
        wallpaperCss: stageVars.wallpaperCss
      },
      scheduleBackdropPreviewRender
    );
  }

  function scheduleBackdropPreviewRender() {
    if (!st.previewOpen || st.previewRaf) return;
    if (typeof requestAnimationFrame === 'function') {
      st.previewRaf = requestAnimationFrame(renderBackdropPreviewCard);
    } else {
      renderBackdropPreviewCard();
    }
  }

  function openBackdropPreview(anchorEl, field, opts) {
    if (!dom.previewCard || st.tab !== 'settings') return;
    const manifest = getCurrentThemeManifest();
    const cfg = (st.settings && st.settings.config) || {};
    if (!st.settingsLoaded || !manifest || !resolveEffectiveBackdrop(manifest, cfg)) return;

    clearPreviewHideTimer();
    const o = opts || {};
    st.previewOpen = true;
    if (typeof o.pinned === 'boolean') setBackdropPreviewPin(o.pinned);
    if (typeof o.dragging === 'boolean') st.previewDragging = o.dragging;
    if (field !== undefined) st.previewActiveField = field;
    if (anchorEl) st.previewAnchorEl = anchorEl;

    dom.previewCard.hidden = false;
    dom.previewCard.classList.toggle('is-dragging', Boolean(st.previewDragging));
    positionBackdropPreview(st.previewAnchorEl);
    requestAnimationFrame(() => {
      if (st.previewOpen && dom.previewCard) dom.previewCard.classList.add('is-show');
    });
    scheduleBackdropPreviewRender();
    if (o.autoHideMs && !st.previewPinned && !st.previewDragging) {
      scheduleHideBackdropPreview(o.autoHideMs);
    }
  }

  function renderThemeBackdropSection() {
    const sec = dom.secTheme || byId('ag-st-sec-theme');
    if (!sec) return;
    const s = st.settings;
    const cfg = (s && s.config) || {};
    const manifest = getCurrentThemeManifest();
    const resolved = st.settingsLoaded && manifest ? resolveEffectiveBackdrop(manifest, cfg) : null;
    if (!resolved) {
      sec.hidden = true;
      closeBackdropPreview(true);
      return;
    }
    sec.hidden = false;
    const masterEnabled = cfg.enabled !== false && !(cfg.modules && cfg.modules.theme === false);
    sec.classList.toggle('is-master-off', !masterEnabled);

    if (dom.themeSecTitle) {
      const modeTag = st.mode === 'dark' ? '深色' : '浅色';
      dom.themeSecTitle.textContent = '当前主题 · ' + (manifest.name || manifest.id) + '（' + modeTag + '）';
    }
    if (dom.themePreviewBtn) {
      dom.themePreviewBtn.disabled = !masterEnabled;
    }
    if (dom.themeResetBtn) {
      dom.themeResetBtn.hidden = !resolved.hasCustom;
      dom.themeResetBtn.disabled = !masterEnabled;
    }

    const v = resolved.values;
    const isOff = v.style === 'off';
    const isSoft = v.style === 'soft';

    if (dom.bdDynRow && dom.bdDynSw) {
      const showDyn = Boolean(resolved.bd.supportsDynamic);
      dom.bdDynRow.hidden = !showDyn;
      if (showDyn) {
        dom.bdDynRow.classList.toggle('is-muted', !masterEnabled);
        dom.bdDynSw.disabled = !masterEnabled;
        dom.bdDynSw.classList.toggle('is-on', Boolean(v.dynamic));
        dom.bdDynSw.setAttribute('aria-checked', v.dynamic ? 'true' : 'false');
      }
    }
    if (dom.bdIntRow && dom.bdIntSw) {
      const showInt = Boolean(resolved.bd.supportsInteractive);
      dom.bdIntRow.hidden = !showInt;
      if (showInt) {
        dom.bdIntRow.classList.toggle('is-muted', !masterEnabled);
        dom.bdIntSw.disabled = !masterEnabled;
        dom.bdIntSw.classList.toggle('is-on', Boolean(v.interactive));
        dom.bdIntSw.setAttribute('aria-checked', v.interactive ? 'true' : 'false');
      }
    }

    if (dom.bdStyleBtns) {
      for (let i = 0; i < dom.bdStyleBtns.length; i++) {
        const b = dom.bdStyleBtns[i];
        const on = b.getAttribute('data-bd-style') === v.style;
        b.disabled = !masterEnabled;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    }
    if (dom.bdStyleNote) {
      let note = '';
      for (let i = 0; i < BACKDROP_STYLE_ITEMS.length; i++) {
        if (BACKDROP_STYLE_ITEMS[i].val === v.style) {
          note = BACKDROP_STYLE_ITEMS[i].note;
          break;
        }
      }
      setInlineNote(dom.bdStyleNote, note, '');
    }

    if (dom.bdSliders) {
      for (let i = 0; i < dom.bdSliders.length; i++) {
        const item = dom.bdSliders[i];
        if (item.field === 'chromeBlur') {
          item.row.hidden = !resolved.bd.supportsChromeBlur;
        }
        const num = v[item.field];
        const muted =
          !masterEnabled ||
          (isOff && item.field !== 'chrome' && item.field !== 'chromeBlur') ||
          (isSoft && item.field === 'edgeReveal');
        item.row.classList.toggle('is-muted', muted);
        item.input.disabled = muted;
        const isActivelyDragging = Boolean((st.previewDragging && st.previewActiveField === item.field) || st.backdropSaveTimers[item.field]);
        if (!isActivelyDragging) {
          const disp = item.invert ? (100 - num) : num;
          item.input.value = String(disp);
          item.valSpan.textContent = String(disp) + item.unit;
        }
      }
    }

    if (dom.bdCleanRow && dom.bdCleanSw) {
      const showClean = Boolean(resolved.bd.supportsCleanChat);
      dom.bdCleanRow.hidden = !showClean;
      if (showClean) {
        const lbl = resolved.bd.cleanChatLabel || '对话区隐藏前景装饰';
        if (dom.bdCleanTitle) dom.bdCleanTitle.textContent = lbl;
        dom.bdCleanSw.setAttribute('aria-label', lbl);
        dom.bdCleanRow.classList.toggle('is-muted', !masterEnabled || isOff);
        dom.bdCleanSw.disabled = !masterEnabled || isOff;
        dom.bdCleanSw.classList.toggle('is-on', Boolean(v.cleanChat));
        dom.bdCleanSw.setAttribute('aria-checked', v.cleanChat ? 'true' : 'false');
      }
    }
    if (st.previewOpen) {
      scheduleBackdropPreviewRender();
    }
  }

  function renderSettings() {
    renderUpdateSection();
    const s = st.settings;
    if (s && st.settingsLoaded) {
      const cfg = s.config || {};
      const feats = s.installedFeatures || {};

      const masterEnabled = cfg.enabled !== false;
      const autoRelaunchOn = Boolean(cfg.autoRelaunch);
      const launcherPath = typeof s.launcherPath === 'string' ? s.launcherPath.trim() : '';
      const platCopy = getLauncherPlatformCopy(s.platform);
      const effectiveSceneRes = normalizeSceneResolution(cfg.sceneResolution);
      const effectiveSceneQuality = normalizeSceneQuality(cfg.sceneQuality);

      for (let i = 0; i < dom.segRows.length; i++) {
        const seg = dom.segRows[i];
        const cur =
          seg.key === 'sceneResolution'
            ? effectiveSceneRes
            : seg.key === 'sceneQuality'
              ? effectiveSceneQuality
              : cfg[seg.key];
        for (let j = 0; j < seg.buttons.length; j++) {
          const b = seg.buttons[j];
          const on = b.getAttribute('data-val') === cur;
          b.disabled = false;
          b.classList.toggle('is-on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
      }

      syncSceneResolutionUi(effectiveSceneRes);
      syncSceneQualityUi(effectiveSceneQuality);

      for (let i = 0; i < MODULE_ITEMS.length; i++) {
        const item = MODULE_ITEMS[i];
        const sw = dom.modSwByKey[item.key];
        if (!sw) continue;
        const installed = !item.feature || feats[item.feature] !== false;
        const modVal =
          cfg.modules && Object.prototype.hasOwnProperty.call(cfg.modules, item.key)
            ? Boolean(cfg.modules[item.key])
            : installed;
        const on = installed && modVal;
        sw.classList.toggle('is-on', on);
        sw.setAttribute('aria-checked', on ? 'true' : 'false');
        sw.disabled = !installed;
        const tag = dom.modTagByKey[item.key];
        if (tag) tag.style.display = installed ? 'none' : 'inline';
      }

      syncSceneRowsMuted(masterEnabled);

      const autoSw = dom.autoSw || byId('ag-st-autoupd-sw');
      if (autoSw) {
        const autoOn = Boolean(cfg.autoUpdate);
        autoSw.disabled = false;
        autoSw.classList.toggle('is-on', autoOn);
        autoSw.setAttribute('aria-checked', autoOn ? 'true' : 'false');
      }

      const masterSw = dom.masterSw || byId('ag-st-master-sw');
      if (masterSw) {
        masterSw.disabled = false;
        masterSw.classList.toggle('is-on', masterEnabled);
        masterSw.setAttribute('aria-checked', masterEnabled ? 'true' : 'false');
      }
      const autoRelaunchSw = dom.autoRelaunchSw || byId('ag-st-autorelaunch-sw');
      if (autoRelaunchSw) {
        autoRelaunchSw.disabled = false;
        autoRelaunchSw.classList.toggle('is-on', autoRelaunchOn);
        autoRelaunchSw.setAttribute('aria-checked', autoRelaunchOn ? 'true' : 'false');
      }
      if (dom.autoRelaunchRow) dom.autoRelaunchRow.classList.toggle('is-muted', !masterEnabled);
      if (dom.launcherRow) dom.launcherRow.classList.toggle('is-muted', !masterEnabled);

      const launcherBadge = dom.launcherBadge || byId('ag-st-launcher-badge');
      if (launcherBadge) {
        launcherBadge.hidden = !launcherPath;
      }
      const launcherGuideBtn = dom.launcherGuideBtn || byId('ag-st-launcher-guide-btn');
      if (launcherGuideBtn) {
        const showGuideToggle = Boolean(launcherPath || st.launcherGuideOpen);
        launcherGuideBtn.style.display = showGuideToggle ? 'inline-flex' : 'none';
        launcherGuideBtn.textContent = st.launcherGuideOpen ? '收起引导' : '使用引导';
      }
      const launcherRevealBtn = dom.launcherRevealBtn || byId('ag-st-launcher-reveal-btn');
      if (launcherRevealBtn) {
        launcherRevealBtn.style.display = launcherPath ? 'inline-flex' : 'none';
        launcherRevealBtn.textContent = platCopy.shortReveal;
      }
      const launcherCreateBtn = dom.launcherCreateBtn || byId('ag-st-launcher-create-btn');
      if (launcherCreateBtn) {
        launcherCreateBtn.disabled = st.creatingLauncher;
        launcherCreateBtn.classList.toggle('is-primary', !launcherPath);
        launcherCreateBtn.textContent = st.creatingLauncher
          ? '创建中…'
          : launcherPath
            ? '重新创建'
            : '创建快捷方式';
      }

      if (dom.secDisplay) dom.secDisplay.classList.toggle('is-master-off', !masterEnabled);
      if (dom.secMods) dom.secMods.classList.toggle('is-master-off', !masterEnabled);

      const rbBtn = dom.rbBtn || byId('ag-st-rb-btn');
      if (rbBtn) {
        const show = Boolean(s.rollbackAvailable || st.rollingBack);
        rbBtn.style.display = show ? 'inline-flex' : 'none';
        rbBtn.classList.toggle('is-confirm', !st.rollingBack && st.rollbackConfirm);
        rbBtn.disabled = st.rollingBack || st.applyingUpdate;
        rbBtn.textContent = st.rollingBack ? '回滚中…' : st.rollbackConfirm ? '确认回滚？' : '回滚';
      }
    } else {
      for (let i = 0; i < dom.segRows.length; i++) {
        const seg = dom.segRows[i];
        for (let j = 0; j < seg.buttons.length; j++) {
          seg.buttons[j].disabled = true;
        }
      }
      for (let i = 0; i < MODULE_ITEMS.length; i++) {
        const sw = dom.modSwByKey[MODULE_ITEMS[i].key];
        if (sw) sw.disabled = true;
      }
      const autoSw = dom.autoSw || byId('ag-st-autoupd-sw');
      if (autoSw) autoSw.disabled = true;
      const masterSw = dom.masterSw || byId('ag-st-master-sw');
      if (masterSw) masterSw.disabled = true;
      const autoRelaunchSw = dom.autoRelaunchSw || byId('ag-st-autorelaunch-sw');
      if (autoRelaunchSw) autoRelaunchSw.disabled = true;
      const launcherCreateBtn = dom.launcherCreateBtn || byId('ag-st-launcher-create-btn');
      if (launcherCreateBtn) launcherCreateBtn.disabled = true;
      syncSceneResolutionUi('native');
      syncSceneQualityUi('high');
      syncSceneRowsMuted(true);
    }

    const docDot = dom.docDot || byId('ag-st-doc-dot');
    const docNote = dom.docNote || byId('ag-st-doc-note');
    if (docDot && docNote) {
      const doc = st.doctor;
      const disconnected = Boolean(doc && doc.cdpReachable === false);
      if (!doc) {
        docDot.className = 'ag-st-dot is-idle';
        setInlineNote(docNote, st.userCheckedDoctor ? '检测中…' : '', '');
      } else if (disconnected) {
        docDot.className = 'ag-st-dot is-warn';
        setInlineNote(docNote, '调试端口未连接，请用带参数快捷方式打开或开启上方「自动重启」后重开', 'warn');
      } else if (doc.ok) {
        docDot.className = 'ag-st-dot';
        setInlineNote(docNote, st.userCheckedDoctor ? '已连接' : '', '');
      } else {
        docDot.className = 'ag-st-dot is-err';
        const rawSummary = String(doc.summary || '').trim();
        const cleanSummary = !rawSummary || /\bCDP\b/i.test(rawSummary) ? '连接异常' : rawSummary;
        setInlineNote(docNote, cleanSummary, 'err');
      }
    }
    const dirNote = dom.dirNote || byId('ag-st-dir-note');
    if (dirNote) {
      const errs = s && Array.isArray(s.themeErrors) ? s.themeErrors : [];
      if (errs.length > 0) {
        const items = errs.map((e) => {
          const rec = e || {};
          return (rec.id ? String(rec.id) + ': ' : '') + (rec.error ? String(rec.error) : '格式无效');
        });
        const prefix = errs.length > 1 ? errs.length + ' 个自定义主题加载失败 · ' : '自定义主题加载失败 · ';
        setInlineNote(dirNote, prefix + items.join('；'), 'warn');
      } else {
        setInlineNote(dirNote, '', '');
      }
    }
    renderThemeBackdropSection();
    renderTypographySection();
    renderWorkbenchExtrasSection();
    renderLauncherGuide();
    syncThemeNotice();
  }

  function findTypographyPreset(val) {
    const key = typeof val === 'string' && val ? val : 'theme';
    for (let i = 0; i < TYPOGRAPHY_PRESET_ITEMS.length; i++) {
      if (TYPOGRAPHY_PRESET_ITEMS[i].val === key) return TYPOGRAPHY_PRESET_ITEMS[i];
    }
    return TYPOGRAPHY_PRESET_ITEMS[0];
  }

  function isTypographyCustomActive(typo) {
    if (!typo || typeof typo !== 'object') return false;
    return Boolean(
      (typo.preset && typo.preset !== 'theme') ||
        typo.fontSans ||
        typo.fontMono ||
        Number(typo.chatFontSize) > 0 ||
        Number(typo.codeFontSize) > 0 ||
        Number(typo.lineHeight) > 0 ||
        (typo.uiDensity && typo.uiDensity !== 'standard')
    );
  }

  function buildDropdownOptionBtn(val, label, previewFamily, isSelected) {
    const optBtn = createEl('button', 'ag-st-dd-opt' + (isSelected ? ' is-on' : ''));
    optBtn.type = 'button';
    optBtn.setAttribute('role', 'option');
    optBtn.setAttribute('data-val', val);
    optBtn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    const txt = createEl('span', 'ag-st-dd-opt-text', label);
    if (previewFamily) txt.style.fontFamily = previewFamily;
    const check = createEl('span', 'ag-st-dd-opt-check', '✓');
    check.setAttribute('aria-hidden', 'true');
    optBtn.appendChild(txt);
    optBtn.appendChild(check);
    return optBtn;
  }

  function renderFontDropdownList(ctrl) {
    if (!ctrl || !ctrl.listEl) return;
    const q = ctrl.searchInput ? String(ctrl.searchInput.value || '').trim().toLowerCase() : '';
    const activeVal = ctrl.currentVal || '';
    const options = ctrl.options || [];
    const frag = document.createDocumentFragment();

    // 1. 推荐预设组
    const presetNodes = [];
    for (let i = 0; i < options.length; i++) {
      const item = options[i];
      if (item.val === '__custom__') continue;
      if (q && item.label.toLowerCase().indexOf(q) === -1 && item.val.toLowerCase().indexOf(q) === -1) continue;
      presetNodes.push(buildDropdownOptionBtn(item.val, item.label, item.val || '', item.val === activeVal));
    }
    if (presetNodes.length > 0) {
      frag.appendChild(createEl('div', 'ag-st-dd-group-title', '推荐预设'));
      for (let i = 0; i < presetNodes.length; i++) frag.appendChild(presetNodes[i]);
    }

    // 2. 本机已安装字体组
    const sysFonts = Array.isArray(st.systemFonts) ? st.systemFonts : [];
    const matchedSys = [];
    for (let i = 0; i < sysFonts.length; i++) {
      const name = sysFonts[i];
      if (q && name.toLowerCase().indexOf(q) === -1) continue;
      matchedSys.push(name);
    }
    const maxRender = 80;
    const sysTitle = st.systemFontsLoading
      ? '本机已安装字体（扫描中…）'
      : '本机已安装字体' + (st.systemFontsLoaded ? ' (' + matchedSys.length + ')' : '');
    frag.appendChild(createEl('div', 'ag-st-dd-group-title', sysTitle));
    if (st.systemFontsLoading && matchedSys.length === 0) {
      frag.appendChild(createEl('div', 'ag-st-dd-empty', '正在扫描本机字体…'));
    } else if (matchedSys.length === 0) {
      frag.appendChild(createEl('div', 'ag-st-dd-empty', q ? '无匹配的本机字体' : '暂未检测到本机字体'));
    } else {
      const limit = Math.min(matchedSys.length, maxRender);
      for (let i = 0; i < limit; i++) {
        const name = matchedSys[i];
        const preview = "'" + name.replace(/'/g, '') + "', sans-serif";
        frag.appendChild(buildDropdownOptionBtn(name, name, preview, name === activeVal));
      }
      if (matchedSys.length > maxRender) {
        frag.appendChild(createEl('div', 'ag-st-dd-empty', '还有 ' + (matchedSys.length - maxRender) + ' 款字体，请输入关键词搜索'));
      }
    }

    // 3. 手动输入兜底项
    if (!q) {
      frag.appendChild(createEl('div', 'ag-st-dd-group-title', '高级'));
      const isManual =
        Boolean(activeVal) &&
        !options.some((o) => o.val === activeVal) &&
        !sysFonts.some((n) => n === activeVal);
      frag.appendChild(buildDropdownOptionBtn('__custom__', '自定义字体栈…', '', isManual));
    }

    ctrl.listEl.innerHTML = '';
    ctrl.listEl.appendChild(frag);
  }

  function loadSystemFonts(force) {
    if (st.systemFontsLoading) return Promise.resolve();
    if (st.systemFontsLoaded && !force) return Promise.resolve();
    st.systemFontsLoading = true;
    if (dom.typoSansDd && dom.typoSansDd.dd.classList.contains('is-open')) renderFontDropdownList(dom.typoSansDd);
    if (dom.typoMonoDd && dom.typoMonoDd.dd.classList.contains('is-open')) renderFontDropdownList(dom.typoMonoDd);
    return callBackend('studio_list_fonts', {})
      .then((res) => {
        st.systemFontsLoading = false;
        st.systemFontsLoaded = true;
        st.systemFonts = res && Array.isArray(res.fonts) ? res.fonts : [];
        if (dom.typoSansDd && dom.typoSansDd.dd.classList.contains('is-open')) renderFontDropdownList(dom.typoSansDd);
        if (dom.typoMonoDd && dom.typoMonoDd.dd.classList.contains('is-open')) renderFontDropdownList(dom.typoMonoDd);
      })
      .catch(() => {
        st.systemFontsLoading = false;
        if (dom.typoSansDd && dom.typoSansDd.dd.classList.contains('is-open')) renderFontDropdownList(dom.typoSansDd);
        if (dom.typoMonoDd && dom.typoMonoDd.dd.classList.contains('is-open')) renderFontDropdownList(dom.typoMonoDd);
      });
  }

  function syncFontControl(ctrl, rawVal, disabled) {
    if (!ctrl || !ctrl.btn || !ctrl.input) return;
    const val = typeof rawVal === 'string' ? rawVal.trim() : '';
    ctrl.currentVal = val;
    const options = ctrl.options || [];
    let matchedOpt = null;
    for (let i = 0; i < options.length; i++) {
      if (options[i].val !== '__custom__' && options[i].val === val) {
        matchedOpt = options[i];
        break;
      }
    }
    ctrl.btn.disabled = disabled;
    ctrl.input.disabled = disabled;
    if (disabled && ctrl.dd && ctrl.dd.classList.contains('is-open')) {
      ctrl.dd.classList.remove('is-open');
      ctrl.btn.setAttribute('aria-expanded', 'false');
      ctrl.menu.hidden = true;
    }
    if (matchedOpt) {
      ctrl.labelEl.textContent = matchedOpt.label;
      ctrl.labelEl.style.fontFamily = matchedOpt.val || '';
      if (document.activeElement !== ctrl.input) {
        ctrl.input.hidden = true;
        ctrl.input.value = '';
      }
    } else {
      ctrl.labelEl.textContent = val;
      ctrl.labelEl.style.fontFamily = val ? "'" + val.replace(/'/g, '') + "', sans-serif" : '';
      // 若是已知本机字体则不强制展开手动文本框，仅在用户主动点「自定义字体栈…」或正在编辑时显示
      if (document.activeElement !== ctrl.input && ctrl.input.hidden) {
        ctrl.input.value = val;
      }
    }
    if (ctrl.dd && ctrl.dd.classList.contains('is-open')) {
      renderFontDropdownList(ctrl);
    }
  }

  function updateTypographyPreview(typo) {
    const cfg = typo && typeof typo === 'object' ? typo : {};
    const preset = findTypographyPreset(cfg.preset);
    const fontSans = (cfg.fontSans && String(cfg.fontSans).trim()) || preset.fontSans;
    const fontMono = (cfg.fontMono && String(cfg.fontMono).trim()) || preset.fontMono;
    const chatSize = Number(cfg.chatFontSize) >= 12 ? Number(cfg.chatFontSize) : preset.chatFontSize;
    const codeSize = Number(cfg.codeFontSize) >= 11 ? Number(cfg.codeFontSize) : preset.codeFontSize;
    const lh = Number(cfg.lineHeight) >= 1.3 ? Number(cfg.lineHeight) : preset.lineHeight;
    if (dom.typoPreviewBody) {
      dom.typoPreviewBody.style.fontFamily = fontSans;
      dom.typoPreviewBody.style.fontSize = chatSize + 'px';
      dom.typoPreviewBody.style.lineHeight = String(lh);
    }
    if (dom.typoPreviewCode) {
      dom.typoPreviewCode.style.fontFamily = fontMono;
      dom.typoPreviewCode.style.fontSize = codeSize + 'px';
    }
  }

  function renderTypographySection() {
    if (!dom.secTypo) return;
    const s = st.settings;
    const cfg = (s && s.config) || {};
    const masterOn = cfg.enabled !== false;
    const themeModOn = !(cfg.modules && cfg.modules.theme === false);
    const disabled = !st.settingsLoaded || !masterOn || !themeModOn;
    const typo = cfg.typography && typeof cfg.typography === 'object' ? cfg.typography : {};
    const preset = findTypographyPreset(typo.preset);

    dom.secTypo.classList.toggle('is-muted', !masterOn || !themeModOn);

    if (dom.typoResetBtn) {
      const hasCustom = isTypographyCustomActive(typo);
      dom.typoResetBtn.hidden = !hasCustom;
      dom.typoResetBtn.disabled = disabled || !hasCustom;
    }
    if (dom.typoNote) {
      dom.typoNote.textContent = preset.note;
    }
    for (let i = 0; i < dom.typoPresetBtns.length; i++) {
      const b = dom.typoPresetBtns[i];
      const on = b.getAttribute('data-typo-preset') === preset.val;
      b.disabled = disabled;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }

    syncFontControl(dom.typoSansDd, typo.fontSans, disabled);
    syncFontControl(dom.typoMonoDd, typo.fontMono, disabled);

    const density = typo.uiDensity === 'compact' || typo.uiDensity === 'comfortable' ? typo.uiDensity : 'standard';
    for (let i = 0; i < dom.typoDensityBtns.length; i++) {
      const b = dom.typoDensityBtns[i];
      const on = b.getAttribute('data-typo-density') === density;
      b.disabled = disabled;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }

    for (let i = 0; i < dom.typoSliders.length; i++) {
      const item = dom.typoSliders[i];
      const customVal = Number(typo[item.field] || 0);
      const effectiveVal = customVal > 0 ? customVal : preset[item.field];
      item.input.disabled = disabled;
      item.input.value = String(effectiveVal);
      if (item.field === 'lineHeight') {
        item.valSpan.textContent = customVal > 0 ? effectiveVal.toFixed(2) : '默认 ' + effectiveVal.toFixed(2);
      } else {
        item.valSpan.textContent = customVal > 0 ? effectiveVal + item.unit : '默认 ' + effectiveVal + item.unit;
      }
    }

    updateTypographyPreview(typo);
  }

  function scheduleTypographySave(partial, immediate) {
    if (st.typoSaveTimer) {
      clearTimeout(st.typoSaveTimer);
      st.typoSaveTimer = 0;
    }
    if (immediate) {
      return saveSettingsPatch({ typography: partial });
    }
    st.typoSaveTimer = setTimeout(() => {
      st.typoSaveTimer = 0;
      saveSettingsPatch({ typography: partial });
    }, 160);
    return Promise.resolve();
  }

  function renderWorkbenchExtrasSection() {
    const s = st.settings;
    const cfg = (s && s.config) || {};
    const disabled = !st.settingsLoaded || cfg.enabled === false;

    const rawPrivacy = cfg.privacyMode;
    const privacyLevel =
      rawPrivacy === 'deep'
        ? 'deep'
        : rawPrivacy === 'light' || rawPrivacy === true
          ? 'light'
          : 'off';
    const privacyBtns = Array.isArray(dom.privacyBtns) ? dom.privacyBtns : [];
    for (let i = 0; i < privacyBtns.length; i++) {
      const b = privacyBtns[i];
      const on = b.getAttribute('data-privacy-mode') === privacyLevel;
      b.disabled = disabled;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const soundSw = dom.notifySoundSw || byId('ag-st-notify-sound-sw');
    if (soundSw) {
      const on = cfg.taskNotifySound !== false;
      soundSw.disabled = disabled;
      soundSw.classList.toggle('is-on', on);
      soundSw.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    const desktopNotifySw = dom.notifyDesktopSw || byId('ag-st-notify-desktop-sw');
    if (desktopNotifySw) {
      const on = cfg.taskNotifyDesktop !== false;
      desktopNotifySw.disabled = disabled;
      desktopNotifySw.classList.toggle('is-on', on);
      desktopNotifySw.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    const sendFxSw = dom.sendEffectSw || byId('ag-st-send-effect-sw');
    if (sendFxSw) {
      const on = cfg.sendEffect !== false;
      sendFxSw.disabled = disabled;
      sendFxSw.classList.toggle('is-on', on);
      sendFxSw.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    const introSw = dom.introAnimationSw || byId('ag-st-intro-animation-sw');
    if (introSw) {
      const on = cfg.introAnimation !== false;
      introSw.disabled = disabled;
      introSw.classList.toggle('is-on', on);
      introSw.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    const powerSw = dom.adaptivePowerSw || byId('ag-st-adaptive-power-sw');
    if (powerSw) {
      const on = cfg.adaptivePower !== false;
      powerSw.disabled = disabled;
      powerSw.classList.toggle('is-on', on);
      powerSw.setAttribute('aria-checked', on ? 'true' : 'false');
    }

    const at = (cfg.autoTheme && typeof cfg.autoTheme === 'object') ? cfg.autoTheme : {};
    const atOn = Boolean(at.scheduleEnabled);
    const atSw = dom.autoThemeSw || byId('ag-st-autotheme-sw');
    if (atSw) {
      atSw.disabled = disabled;
      atSw.classList.toggle('is-on', atOn);
      atSw.setAttribute('aria-checked', atOn ? 'true' : 'false');
    }
    const atPanel = dom.autoThemePanel || byId('ag-st-autotheme-panel');
    if (atPanel) {
      atPanel.hidden = !atOn;
    }

    const themes = Array.isArray(st.themes) ? st.themes : [];
    const fillThemeSelect = (selId, curVal) => {
      const sel = byId(selId);
      if (!sel) return;
      sel.disabled = disabled;
      const sig = themes.map((t) => t.id + ':' + (t.name || t.id)).join('|');
      if (sel.__agOptSig !== sig) {
        sel.__agOptSig = sig;
        let opts = '<option value="">不切换</option>';
        for (let i = 0; i < themes.length; i++) {
          const t = themes[i];
          opts += '<option value="' + String(t.id).replace(/"/g, '&quot;') + '">' + String(t.name || t.id) + ' (' + t.id + ')</option>';
        }
        sel.innerHTML = opts;
      }
      if (document.activeElement !== sel) {
        sel.value = curVal || '';
      }
    };
    fillThemeSelect('ag-st-at-day-theme', at.dayTheme || '');
    fillThemeSelect('ag-st-at-night-theme', at.nightTheme || '');
    fillThemeSelect('ag-st-at-late-theme', at.lateNightTheme || '');

    const dayHourEl = byId('ag-st-at-day-hour');
    if (dayHourEl && document.activeElement !== dayHourEl) {
      dayHourEl.disabled = disabled;
      dayHourEl.value = String(typeof at.dayStartHour === 'number' ? at.dayStartHour : 7);
    }
    const nightHourEl = byId('ag-st-at-night-hour');
    if (nightHourEl && document.activeElement !== nightHourEl) {
      nightHourEl.disabled = disabled;
      nightHourEl.value = String(typeof at.nightStartHour === 'number' ? at.nightStartHour : 19);
    }
    const lateHourEl = byId('ag-st-at-late-hour');
    if (lateHourEl && document.activeElement !== lateHourEl) {
      lateHourEl.disabled = disabled;
      lateHourEl.value = String(typeof at.lateNightStartHour === 'number' && at.lateNightStartHour > 0 ? at.lateNightStartHour : 23);
    }
    const wsRulesEl = byId('ag-st-at-ws-rules');
    if (wsRulesEl && document.activeElement !== wsRulesEl) {
      wsRulesEl.disabled = disabled;
      const rules = Array.isArray(at.workspaceRules) ? at.workspaceRules : [];
      wsRulesEl.value = rules.map((r) => (r.match || '') + '=' + (r.theme || '')).filter(Boolean).join('\n');
    }

    const ppListEl = byId('ag-st-prompts-list');
    if (ppListEl) {
      const prompts = Array.isArray(cfg.prompts) ? cfg.prompts : [];
      if (st.promptEditIdx >= prompts.length) {
        st.promptEditIdx = -1;
      }
      const editingIdx = st.promptEditIdx;
      const ppSig =
        (disabled ? '1' : '0') +
        '|' +
        editingIdx +
        '|' +
        prompts
          .map((p) => (p.id || '') + '\x1f' + (p.title || '') + '\x1f' + (p.trigger || '') + '\x1f' + (p.content || ''))
          .join('\x1e');
      // 正在行内编辑或列表内容未变化时跳过重建，避免后台轮询打断文本选中或清空未保存草稿
      const activeEditRow = ppListEl.querySelector('.ag-st-pp-row.is-editing');
      const editingFocused =
        editingIdx >= 0 &&
        Boolean(activeEditRow) &&
        activeEditRow.getAttribute('data-pp-idx') === String(editingIdx) &&
        activeEditRow.contains(document.activeElement);
      if (ppListEl.dataset.ppSig !== ppSig && !editingFocused) {
        ppListEl.dataset.ppSig = ppSig;
        if (prompts.length === 0) {
          ppListEl.innerHTML = '<div class="ag-st-inline-note">暂无快捷提示词模板，可在下方添加。</div>';
        } else {
          ppListEl.innerHTML = '';
          for (let i = 0; i < prompts.length; i++) {
            const p = prompts[i];
            if (i === editingIdx) {
              const editItem = createEl('div', 'ag-st-pp-row is-editing');
              editItem.setAttribute('data-pp-idx', String(i));
              editItem.draggable = false;

              const editForm = createEl('div', 'ag-st-pp-edit-form');
              const editRow = createEl('div', 'ag-st-pp-form-row');

              const titleInput = createEl('input', 'ag-st-input ag-st-pp-edit-title');
              titleInput.type = 'text';
              titleInput.maxLength = 48;
              titleInput.placeholder = '模板标题（如：先给方案）';
              titleInput.value = String(p.title || '');
              titleInput.disabled = disabled;

              const trigInput = createEl('input', 'ag-st-input ag-st-pp-edit-trigger');
              trigInput.type = 'text';
              trigInput.maxLength = 24;
              trigInput.placeholder = '短码（可选，如 plan）';
              trigInput.value = String(p.trigger || '');
              trigInput.disabled = disabled;

              editRow.appendChild(titleInput);
              editRow.appendChild(trigInput);

              const contentInput = createEl('textarea', 'ag-st-textarea ag-st-pp-edit-content');
              contentInput.rows = 3;
              contentInput.maxLength = 4000;
              contentInput.placeholder = '提示词正文（支持 {{selection}} 占位符）';
              contentInput.value = String(p.content || '');
              contentInput.disabled = disabled;

              const editActions = createEl('div', 'ag-st-pp-edit-actions');
              const cancelBtn = createEl('button', 'ag-st-btn', '取消');
              cancelBtn.type = 'button';
              cancelBtn.disabled = disabled;
              cancelBtn.setAttribute('data-pp-edit-cancel', '1');

              const saveBtn = createEl('button', 'ag-st-btn is-primary', '保存');
              saveBtn.type = 'button';
              saveBtn.disabled = disabled;
              saveBtn.setAttribute('data-pp-edit-save-idx', String(i));

              editActions.appendChild(cancelBtn);
              editActions.appendChild(saveBtn);

              editForm.appendChild(editRow);
              editForm.appendChild(contentInput);
              editForm.appendChild(editActions);
              editItem.appendChild(editForm);
              ppListEl.appendChild(editItem);
              continue;
            }

            const canReorder = !disabled && prompts.length > 1 && editingIdx < 0;
            const item = createEl('div', 'ag-st-pp-row');
            item.setAttribute('data-pp-idx', String(i));
            // 默认关闭整行拖拽，仅在按住左侧抓手时临时开启，确保正文可直接框选复制
            item.draggable = false;

            const handle = createEl('span', canReorder ? 'ag-st-pp-handle' : 'ag-st-pp-handle is-disabled', '⋮⋮');
            handle.title = canReorder ? '按住抓手拖拽调整顺序' : '';
            handle.setAttribute('aria-hidden', 'true');

            const info = createEl('div', 'ag-st-pp-info');
            const top = createEl('div', 'ag-st-pp-title-line');
            top.appendChild(createEl('span', 'ag-st-row-label', p.title || '未命名'));
            if (p.trigger) top.appendChild(createEl('span', 'ag-st-pp-code', ';;' + p.trigger));
            info.appendChild(top);
            info.appendChild(createEl('div', 'ag-st-inline-note ag-st-pp-content', String(p.content || '')));

            const actions = createEl('div', 'ag-st-pp-actions');
            const copyBtn = createEl('button', 'ag-st-btn', '复制');
            copyBtn.type = 'button';
            copyBtn.title = '复制提示词正文';
            copyBtn.setAttribute('data-pp-copy-idx', String(i));

            const editBtn = createEl('button', 'ag-st-btn', '编辑');
            editBtn.type = 'button';
            editBtn.disabled = disabled;
            editBtn.setAttribute('data-pp-edit-idx', String(i));

            const upBtn = createEl('button', 'ag-st-btn ag-st-pp-move-btn', '↑');
            upBtn.type = 'button';
            upBtn.title = '上移';
            upBtn.setAttribute('aria-label', '上移');
            upBtn.disabled = disabled || i === 0;
            upBtn.setAttribute('data-pp-move-idx', String(i));
            upBtn.setAttribute('data-pp-move-dir', '-1');

            const downBtn = createEl('button', 'ag-st-btn ag-st-pp-move-btn', '↓');
            downBtn.type = 'button';
            downBtn.title = '下移';
            downBtn.setAttribute('aria-label', '下移');
            downBtn.disabled = disabled || i === prompts.length - 1;
            downBtn.setAttribute('data-pp-move-idx', String(i));
            downBtn.setAttribute('data-pp-move-dir', '1');

            const delBtn = createEl('button', 'ag-st-btn', '删除');
            delBtn.type = 'button';
            delBtn.disabled = disabled;
            delBtn.setAttribute('data-pp-del-idx', String(i));

            actions.appendChild(copyBtn);
            actions.appendChild(editBtn);
            actions.appendChild(upBtn);
            actions.appendChild(downBtn);
            actions.appendChild(delBtn);

            item.appendChild(handle);
            item.appendChild(info);
            item.appendChild(actions);
            ppListEl.appendChild(item);
          }
        }
      }
    }
  }

  function themeItemSignature(t) {
    return t ? t.id + ':' + t.revision : '';
  }

  function themesSignature(list) {
    if (!Array.isArray(list) || list.length === 0) return '';
    const customJsOn = !(st.settings && st.settings.config && st.settings.config.modules && st.settings.config.modules.customJs === false);
    return (
      st.mode +
      '|' +
      (customJsOn ? '1' : '0') +
      '|' +
      st.previewCssSig +
      '|' +
      list.map((t) => themeItemSignature(t)).join(';')
    );
  }

  function applySettingsData(data, keepActiveTheme, extraThemeCss, extraPreviewCss) {
    if (!data || typeof data !== 'object') return;
    st.settings = data;
    st.settingsLoaded = true;
    const hasExtraPreview = typeof extraPreviewCss === 'string' && extraPreviewCss.trim() !== '';
    const hasDataPreview = typeof data.previewCss === 'string';
    if (hasExtraPreview) {
      setPreviewTokensStyle(extraPreviewCss);
    } else if (hasDataPreview) {
      setPreviewTokensStyle(data.previewCss);
    }
    let themeContentChanged = false;
    if (Array.isArray(data.themes)) {
      studioSync.reconcile(data);
      st.themes = data.themes;
      const nextMap = Object.create(null);
      for (let i = 0; i < data.themes.length; i++) {
        const t = data.themes[i];
        if (!t || !t.id) continue;
        const sig = themeItemSignature(t);
        nextMap[t.id] = sig;
        if (Object.prototype.hasOwnProperty.call(st.themeSigsById, t.id) && st.themeSigsById[t.id] !== sig) {
          // studioSync owns factory replacement and disposal. A CSS revision
          // alone must not dispose a working scene.
          delete st.themeCssCache[t.id];
          themeContentChanged = true;
        }
      }
      for (const oldId in st.themeSigsById) {
        if (!Object.prototype.hasOwnProperty.call(nextMap, oldId)) {
          StudioSceneEngine.invalidate(oldId);
          delete st.themeCssCache[oldId];
          themeContentChanged = true;
        }
      }
      st.themeSigsById = nextMap;
    }
    if (themeContentChanged) {
      ++st.themeCssReqSeq;
      st.themeCssPendingId = '';
    }
    const customJsOn = !(data.config && data.config.modules && data.config.modules.customJs === false);
    const customJsChanged = StudioSceneEngine.setCustomJsEnabled(customJsOn);
    const cfgTheme = data.config && typeof data.config.theme === 'string' ? data.config.theme.trim() : '';
    if (cfgTheme) st.committedTheme = cfgTheme;
    const incomingCss =
      typeof extraThemeCss === 'string' && extraThemeCss.trim()
        ? extraThemeCss
        : typeof data.themeCss === 'string' && data.themeCss.trim()
          ? data.themeCss
          : '';
    const themeEnabled = isStudioThemeEnabled(data);
    if (!themeEnabled) {
      st.activeTheme = '';
      if (document.documentElement) {
        document.documentElement.removeAttribute('data-ag-theme');
        document.documentElement.removeAttribute('data-ag-theme-variant');
      }
      st.themeCssReqSeq++;
      st.themeCssPendingId = '';
      setThemePackStyle('');
      syncGalleryActiveState();
      scheduleAccentContrast();
    } else {
      if (!st.activeTheme) {
        st.activeTheme = cfgTheme || (st.themes[0] ? String(st.themes[0].id || '') : '');
      } else if (!keepActiveTheme && cfgTheme) {
        st.activeTheme = cfgTheme;
      }
      if (st.activeTheme) {
        if (document.documentElement) {
          document.documentElement.setAttribute('data-ag-theme', st.activeTheme);
        }
        syncRootVariantAttr(st.activeTheme);
        if (incomingCss && (!cfgTheme || cfgTheme === st.activeTheme)) {
          cacheAndApplyThemeCss(st.activeTheme, incomingCss);
        } else {
          fetchStudioThemeCss(st.activeTheme, '');
        }
      }
    }
    const cfgQuality = normalizeSceneQuality(data.config && data.config.sceneQuality);
    const cfgRes = normalizeSceneResolution(data.config && data.config.sceneResolution);
    const qualityChanged = StudioSceneEngine.setScenePrefs(cfgQuality, cfgRes);
    const nextSig = themesSignature(st.themes);
    if (!st.bootReady && mcpSdk) {
      st.bootGalleryDeferred = true;
    } else if (nextSig !== st.themesSig || st.galleryLoading || themeContentChanged || customJsChanged) {
      st.themesSig = nextSig;
      if (document.hidden || st.tab !== 'gallery') {
        st.galleryDirty = true;
        syncGalleryActiveState();
      } else {
        st.galleryDirty = false;
        renderGallery();
      }
    } else if (qualityChanged) {
      refreshGalleryForSceneChange();
      syncGalleryActiveState();
    } else {
      syncGalleryActiveState();
    }
    renderSettings();
    const phase = data.update && data.update.phase;
    if (phase === 'downloading' || phase === 'verifying' || phase === 'installing' || phase === 'restarting') {
      startUpdatePoll();
    }
  }

  function hydrateFromToolResult(payload) {
    if (!payload || typeof payload !== 'object') return;
    mcpHydrated = true;
    if (mcpFallbackTimer) {
      clearTimeout(mcpFallbackTimer);
      mcpFallbackTimer = 0;
    }
    if (payload.doctor && typeof payload.doctor === 'object') {
      st.doctor = payload.doctor;
      st.lastDoctorAt = Date.now();
    }
    const extractedThemes = Array.isArray(payload.themes)
      ? payload.themes
      : payload.themes && Array.isArray(payload.themes.themes)
        ? payload.themes.themes
        : [];
    const incomingCss =
      typeof payload.themeCss === 'string' && payload.themeCss.trim()
        ? payload.themeCss
        : payload.settings && typeof payload.settings.themeCss === 'string'
          ? payload.settings.themeCss
          : '';
    const incomingPreviewCss =
      typeof payload.previewCss === 'string' && payload.previewCss.trim()
        ? payload.previewCss
        : payload.settings && typeof payload.settings.previewCss === 'string'
          ? payload.settings.previewCss
          : '';
    if (payload.settings && typeof payload.settings === 'object') {
      const settingsObj =
        (!Array.isArray(payload.settings.themes) || payload.settings.themes.length === 0) && extractedThemes.length > 0
          ? Object.assign({}, payload.settings, { themes: extractedThemes })
          : payload.settings;
      st.lastSettingsAt = Date.now();
      applySettingsData(settingsObj, false, incomingCss, incomingPreviewCss);
    } else if (extractedThemes.length > 0) {
      if (incomingPreviewCss) {
        setPreviewTokensStyle(incomingPreviewCss);
      }
      st.themes = extractedThemes;
      const active =
        (payload.themes && typeof payload.themes.active === 'string' && payload.themes.active.trim()) ||
        st.activeTheme ||
        (extractedThemes[0] ? String(extractedThemes[0].id || '') : '');
      if (active && isStudioThemeEnabled()) {
        st.activeTheme = active;
        if (!st.committedTheme) st.committedTheme = active;
        if (document.documentElement) {
          document.documentElement.setAttribute('data-ag-theme', active);
        }
        syncRootVariantAttr(active);
        if (incomingCss) {
          cacheAndApplyThemeCss(active, incomingCss);
        } else {
          fetchStudioThemeCss(active, '');
        }
      }
      if (!st.bootReady && mcpSdk) {
        st.bootGalleryDeferred = true;
      } else {
        st.themesSig = themesSignature(st.themes);
        renderGallery();
      }
      renderSettings();
    } else if (payload.doctor) {
      renderSettings();
    }
    if (payload.tab === 'gallery' || payload.tab === 'settings') {
      setTab(payload.tab, true);
    }
    if (mcpConnected) {
      if (!st.settingsLoaded) loadSettings();
      if (!st.doctor && st.tab === 'settings') loadDoctor(false);
    }
  }

  function loadSettings() {
    if (st.settingsInFlight || st.themeSaving || st.pendingSaveCount) return Promise.resolve();
    st.settingsInFlight = true;
    if (st.themes.length === 0 && !st.galleryLoading) {
      renderGalleryLoading();
    }
    const saveSeqAtStart = st.settingsSaveSeq;
    return callBackend('studio_get_settings', {})
      .then((data) => {
        st.lastSettingsAt = Date.now();
        if (st.settingsSaveSeq === saveSeqAtStart) {
          applySettingsData(data, false);
        }
        const upd = data && data.update;
        if (!st.autoCheckedOnBoot && !st.checkingUpdate && upd && !upd.checkedAt && !upd.updateAvailable && upd.phase === 'idle') {
          st.autoCheckedOnBoot = true;
          callBackend('studio_update_check', {})
            .then((next) => {
              if (!st.settings) st.settings = {};
              st.settings.update = next;
              renderUpdateSection();
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (st.themes.length === 0) {
          renderGalleryEmpty('未连接到本地服务');
        } else {
          showToast((err && err.message) || '刷新设置失败', true);
        }
      })
      .finally(() => {
        st.settingsInFlight = false;
      });
  }

  function loadDoctor(fromUser) {
    if (fromUser) {
      st.userCheckedDoctor = true;
      if (st.doctorCheckNoticeTimer) {
        clearTimeout(st.doctorCheckNoticeTimer);
        st.doctorCheckNoticeTimer = 0;
      }
      const docNote = byId('ag-st-doc-note');
      setInlineNote(docNote, '检测中…', '');
    }
    if (st.doctorInFlight) return Promise.resolve();
    st.doctorInFlight = true;
    return callBackend('studio_doctor', {})
      .then((data) => {
        st.lastDoctorAt = Date.now();
        st.doctor = data;
        renderSettings();
        if (fromUser && data && data.ok && data.cdpReachable !== false) {
          st.doctorCheckNoticeTimer = setTimeout(() => {
            st.userCheckedDoctor = false;
            st.doctorCheckNoticeTimer = 0;
            renderSettings();
          }, 2200);
        }
      })
      .catch((err) => {
        const summary =
          err && err.message ? err.message : '本地服务连接中断';
        st.doctor = { ok: false, summary };
        renderSettings();
      })
      .finally(() => {
        st.doctorInFlight = false;
      });
  }

  function applyPatchToConfig(cfg, patch) {
    const next = cloneConfig(cfg);
    if (!patch || typeof patch !== 'object') return next;
    for (const k in patch) {
      if (!Object.prototype.hasOwnProperty.call(patch, k)) continue;
      if (k === 'modules' && patch.modules && typeof patch.modules === 'object') {
        for (const mk in patch.modules) {
          if (Object.prototype.hasOwnProperty.call(patch.modules, mk)) {
            next.modules[mk] = Boolean(patch.modules[mk]);
          }
        }
      } else if (k === 'themeSettings' && patch.themeSettings && typeof patch.themeSettings === 'object') {
        if (!next.themeSettings || typeof next.themeSettings !== 'object') next.themeSettings = Object.create(null);
        for (const tid in patch.themeSettings) {
          if (!Object.prototype.hasOwnProperty.call(patch.themeSettings, tid)) continue;
          const ov = patch.themeSettings[tid];
          if (ov === null) {
            delete next.themeSettings[tid];
          } else if (ov && typeof ov === 'object') {
            next.themeSettings[tid] = Object.assign({}, next.themeSettings[tid] || {}, ov);
          }
        }
      } else if (k === 'typography' && patch.typography && typeof patch.typography === 'object') {
        if (patch.typography.reset) {
          next.typography = {};
        } else {
          next.typography = Object.assign({}, next.typography || {}, patch.typography);
        }
      } else {
        next[k] = patch[k];
      }
    }
    return next;
  }

  function saveSettingsPatch(patch) {
    if (!st.settingsLoaded) return Promise.resolve();
    const prevConfig = cloneConfig(st.settings && st.settings.config);
    if (st.pendingSaveCount === 0) {
      st.optimisticBaseConfig = prevConfig;
    }
    st.pendingSaveCount++;
    if (st.settings && typeof st.settings === 'object') {
      st.settings = Object.assign({}, st.settings, { config: applyPatchToConfig(prevConfig, patch) });
    }
    renderSettings();
    const seq = ++st.settingsSaveSeq;
    const run = () =>
      callBackend('studio_save_settings', patch)
        .then((data) => {
          st.pendingSaveCount = Math.max(0, st.pendingSaveCount - 1);
          st.lastSettingsAt = Date.now();
          if (data && typeof data === 'object') {
            const cfgTheme =
              data.config && typeof data.config.theme === 'string' ? data.config.theme.trim() : '';
            if (cfgTheme) st.committedTheme = cfgTheme;
            if (seq === st.settingsSaveSeq) {
              st.optimisticBaseConfig = null;
              applySettingsData(data, true);
            } else {
              st.optimisticBaseConfig = cloneConfig(data.config);
              const keepCfg = cloneConfig(st.settings && st.settings.config);
              st.settings = Object.assign({}, data, { config: keepCfg });
            }
          }
          if (seq !== st.settingsSaveSeq) return true;
          if (patch && typeof patch.enabled === 'boolean') {
            showToast(patch.enabled ? '已启用 AgyPrism' : '已关闭，保留侧边栏入口', false);
          } else if (patch && typeof patch.introAnimation === 'boolean') {
            showToast(
              patch.introAnimation ? '已开启开场动画 · 首次进入窗口时自动播放' : '已关闭开场动画',
              false
            );
          } else if (patch && typeof patch.autoRelaunch === 'boolean') {
            showToast(
              patch.autoRelaunch ? '已开启自动重启 · 缺少调试参数时将自动补全' : '已关闭自动重启',
              false
            );
          }
          return true;
        })
        .catch((err) => {
          st.pendingSaveCount = Math.max(0, st.pendingSaveCount - 1);
          showToast((err && err.message) || '保存失败', true);
          if (seq !== st.settingsSaveSeq) return false;
          const rollbackCfg = cloneConfig(st.optimisticBaseConfig || prevConfig);
          st.optimisticBaseConfig = null;
          if (st.settings && typeof st.settings === 'object') {
            st.settings = Object.assign({}, st.settings, { config: rollbackCfg });
          }
          const customJsChanged = StudioSceneEngine.setCustomJsEnabled(rollbackCfg.modules.customJs !== false);
          const qualityChanged = StudioSceneEngine.setScenePrefs(rollbackCfg.sceneQuality, rollbackCfg.sceneResolution);
          if (customJsChanged || qualityChanged) {
            refreshGalleryForSceneChange();
          }
          renderSettings();
          syncGalleryActiveState();
          return false;
        });
    st.settingsSaveQueue = st.settingsSaveQueue.then(run, run);
    return st.settingsSaveQueue;
  }

  function scheduleReloadSettings(delayMs) {
    if (st.reloadSettingsTimer) {
      clearTimeout(st.reloadSettingsTimer);
      st.reloadSettingsTimer = 0;
    }
    st.reloadSettingsTimer = setTimeout(() => {
      st.reloadSettingsTimer = 0;
      loadSettings();
    }, delayMs);
  }

  function stopUpdatePoll() {
    if (st.pollTimer) {
      clearInterval(st.pollTimer);
      st.pollTimer = 0;
    }
    st.pollInFlight = false;
    st.pollErrCount = 0;
  }

  function startUpdatePoll() {
    if (st.pollTimer) return;
    st.pollErrCount = 0;
    const applyUpdateTick = (u) => {
      if (!u || typeof u !== 'object') return;
      st.pollErrCount = 0;
      if (!st.settings) st.settings = {};
      st.settings.update = u;
      if (u.currentVersion) st.settings.version = u.currentVersion;
      renderUpdateSection();
      if (u.phase === 'done' || u.phase === 'error' || u.phase === 'idle') {
        stopUpdatePoll();
        if (u.phase === 'done') scheduleReloadSettings(2200);
      }
    };
    st.pollTimer = setInterval(() => {
      if (st.pollInFlight) return;
      st.pollInFlight = true;
      callBackend('studio_update_status', {})
        .then(applyUpdateTick)
        .catch((err) => {
          if (err && err.data && typeof err.data.phase === 'string') {
            applyUpdateTick(err.data);
            return;
          }
          st.pollErrCount++;
          if (st.pollErrCount >= 5) {
            stopUpdatePoll();
            if (!st.settings) st.settings = {};
            st.settings.update = Object.assign({}, st.settings.update, {
              phase: 'error',
              error: (err && err.message) || '获取更新状态失败'
            });
            renderUpdateSection();
          }
        })
        .finally(() => {
          st.pollInFlight = false;
        });
    }, 300);
  }

  function resetRollbackConfirm() {
    st.rollbackConfirm = false;
    if (st.rollbackTimer) {
      clearTimeout(st.rollbackTimer);
      st.rollbackTimer = 0;
    }
    renderSettings();
  }
