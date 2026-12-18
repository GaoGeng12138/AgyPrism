  // ============================================================
  // Wide Editorial Theme Cards (Left Real Canvas + Right Monograph)
  // ============================================================

  function resolveCardSubtitle(t, modeKey) {
    const v = findThemeVariant(t, modeKey);
    if (v && typeof v.subtitle === 'string' && v.subtitle.trim()) return v.subtitle.trim();
    const modeSub = t && t.sceneSubtitle && typeof t.sceneSubtitle[modeKey] === 'string' ? t.sceneSubtitle[modeKey].trim() : '';
    if (modeSub) return modeSub;
    if (t && typeof t.subtitle === 'string' && t.subtitle.trim()) return t.subtitle.trim();
    return '';
  }

  function resolveStageBackdrop(t, modeKey) {
    const v = findThemeVariant(t, modeKey);
    if (v && typeof v.stageFallback === 'string' && v.stageFallback.trim()) return v.stageFallback.trim();
    const modeBg = t && t.stageFallback && typeof t.stageFallback[modeKey] === 'string' ? t.stageFallback[modeKey].trim() : '';
    if (modeBg) return modeBg;
    const isDk = isThemeVariantDark(t, modeKey);
    const swKey = isDk ? 'dark' : 'light';
    const sw = t && t.swatches && Array.isArray(t.swatches[swKey]) ? t.swatches[swKey] : [];
    if (sw.length >= 2) return 'linear-gradient(145deg, ' + sw[0] + ' 0%, ' + sw[1] + ' 100%)';
    return isDk ? '#15161A' : '#F4F5F7';
  }

  function createSvgEl(tag, attrs) {
    if (typeof document.createElementNS !== 'function') return null;
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      for (const k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) {
          el.setAttribute(k, String(attrs[k]));
        }
      }
    }
    return el;
  }

  function applyPreviewSlotStyle(el, slot, mode, isComposerSlot) {
    if (!el || !slot || typeof slot !== 'object' || !el.style) return false;
    const modeKey = mode === 'dark' ? 'dark' : 'light';
    const modeOverride = slot[modeKey] && typeof slot[modeKey] === 'object' ? slot[modeKey] : null;
    let applied = false;
    const map = [
      ['top', 'top'],
      ['right', 'right'],
      ['bottom', 'bottom'],
      ['left', 'left'],
      ['width', 'width'],
      ['height', 'height'],
      ['borderRadius', 'borderRadius'],
      ['background', 'background'],
      ['opacity', 'opacity']
    ];
    for (let i = 0; i < map.length; i++) {
      const key = map[i][0];
      const prop = map[i][1];
      const val =
        modeOverride && typeof modeOverride[key] === 'string' && modeOverride[key].trim()
          ? modeOverride[key]
          : slot[key];
      if (typeof val === 'string' && val.trim()) {
        el.style[prop] = val.trim();
        applied = true;
      } else {
        el.style[prop] = '';
      }
    }
    const image = (modeOverride && modeOverride.image) || slot.image;
    // Clearing backgroundImage after setting the shorthand also erases a
    // gradient supplied via the slot background (notably the paint ridge).
    if (typeof image === 'string' && image.trim()) {
      el.style.backgroundImage = image.trim();
      applied = true;
    } else if (isComposerSlot && !el.style.background) {
      el.style.backgroundImage = 'var(--sk-crest-image, none)';
    }
    return applied;
  }

  function hasCompiledPreviewTokens(themeId) {
    if (!themeId || !document) return false;
    const needle = '[data-scene-theme="' + themeId + '"]';
    const previewEl = byId('ag-studio-preview-tokens');
    if (previewEl) {
      return (previewEl.textContent || '').indexOf(needle) >= 0;
    }
    if (!document.head || typeof document.head.querySelectorAll !== 'function') return false;
    const styles = document.head.querySelectorAll('style');
    for (let i = 0; i < styles.length; i++) {
      const txt = styles[i].textContent || '';
      if (txt.indexOf(needle) >= 0) return true;
    }
    return false;
  }

  function applyCustomStageFallbackVars(stageEl, themeObj, mode) {
    if (!stageEl || !themeObj || !stageEl.style || typeof stageEl.style.setProperty !== 'function') return;
    // Preview tokens for all discovered built-in & user themes are compiled into #ag-studio-preview-tokens;
    // only fall back to swatch-derived inline vars if no compiled rule exists for this theme ID.
    if (hasCompiledPreviewTokens(String(themeObj.id || ''))) {
      if (typeof stageEl.style.removeProperty === 'function') {
        const keys = ['--sk-shell', '--sk-bg', '--sk-composer', '--sk-accent', '--sk-send-bg', '--sk-send-fg'];
        for (let i = 0; i < keys.length; i++) stageEl.style.removeProperty(keys[i]);
      }
      return;
    }
    const sw = themeObj.swatches && Array.isArray(themeObj.swatches[mode]) ? themeObj.swatches[mode] : [];
    const accent = (themeObj.accent && themeObj.accent[mode]) || sw[3] || '';
    if (sw[0]) stageEl.style.setProperty('--sk-shell', sw[0]);
    if (sw[1]) stageEl.style.setProperty('--sk-bg', sw[1]);
    if (sw[2]) stageEl.style.setProperty('--sk-composer', sw[2]);
    if (accent) {
      stageEl.style.setProperty('--sk-accent', accent);
      stageEl.style.setProperty('--sk-send-bg', accent);
      stageEl.style.setProperty('--sk-send-fg', isLightColor(accent) ? '#111318' : '#FFFFFF');
    }
  }

  // Authentic Antigravity Home UI skeleton overlaid cleanly on top of the live WebGL2 canvas:
  // frosted left sidebar + quiet upper-middle greeting + bottom-anchored composer island.
  function buildStageSkeleton(themeObj, initialMode) {
    const preview = themeObj && themeObj.preview && typeof themeObj.preview === 'object' ? themeObj.preview : null;
    const skel = createEl('div', 'ag-st-skel');
    skel.setAttribute('aria-hidden', 'true');
    let gSlot = null;
    let cSlot = null;

    const sb = createEl('aside', 'ag-st-skel-sb');
    const sbTop = createEl('div', 'ag-st-skel-sb-top');
    sbTop.appendChild(createEl('i', 'ag-st-skel-brand'));
    sbTop.appendChild(createEl('i', 'ag-st-skel-tool'));
    sbTop.appendChild(createEl('i', 'ag-st-skel-tool'));
    sb.appendChild(sbTop);

    const newBtn = createEl('div', 'ag-st-skel-new');
    newBtn.appendChild(createEl('i', 'ag-st-skel-plus'));
    const newLbl = createEl('span', 'ag-st-skel-bar');
    newLbl.style.width = '54%';
    newBtn.appendChild(newLbl);
    sb.appendChild(newBtn);

    const nav = createEl('div', 'ag-st-skel-nav');
    const navSpecs = [
      { w: '56%', on: false },
      { w: '46%', on: false },
      { w: '62%', on: true }
    ];
    for (let i = 0; i < navSpecs.length; i++) {
      const nr = createEl('div', 'ag-st-skel-nav-row' + (navSpecs[i].on ? ' is-on' : ''));
      nr.appendChild(createEl('i', 'ag-st-skel-ico'));
      const nb = createEl('span', 'ag-st-skel-bar');
      nb.style.width = navSpecs[i].w;
      nr.appendChild(nb);
      nav.appendChild(nr);
    }
    sb.appendChild(nav);

    sb.appendChild(createEl('div', 'ag-st-skel-sep'));

    const list = createEl('div', 'ag-st-skel-list');
    const rowWidths = ['76%', '58%', '84%', '48%', '68%', '54%'];
    for (let i = 0; i < rowWidths.length; i++) {
      const r = createEl('span', 'ag-st-skel-row');
      r.style.width = rowWidths[i];
      list.appendChild(r);
    }
    sb.appendChild(list);

    const foot = createEl('div', 'ag-st-skel-sb-foot');
    foot.appendChild(createEl('i', 'ag-st-skel-ico'));
    const fb = createEl('span', 'ag-st-skel-bar');
    fb.style.width = '44%';
    foot.appendChild(fb);
    sb.appendChild(foot);

    const main = createEl('div', 'ag-st-skel-main');

    const greet = createEl('div', 'ag-st-skel-greet');
    greet.appendChild(createEl('span', 'ag-st-skel-greet-text', '接下来做什么？'));
    if (preview && preview.greetingSlot) {
      gSlot = createEl('i', 'ag-st-skel-greeting-slot');
      if (applyPreviewSlotStyle(gSlot, preview.greetingSlot, initialMode, false)) {
        greet.appendChild(gSlot);
      } else {
        gSlot = null;
      }
    }
    main.appendChild(greet);

    const composer = createEl('div', 'ag-st-skel-composer');
    if (preview && preview.composerSlot) {
      cSlot = createEl('div', 'ag-st-skel-composer-slot');
      if (applyPreviewSlotStyle(cSlot, preview.composerSlot, initialMode, true)) {
        composer.appendChild(cSlot);
      } else {
        cSlot = null;
      }
    }

    const cMeta = createEl('div', 'ag-st-skel-c-meta');
    const chipWidths = ['20px', '28px', '18px'];
    for (let i = 0; i < chipWidths.length; i++) {
      const ch = createEl('span', 'ag-st-skel-chip');
      ch.style.width = chipWidths[i];
      cMeta.appendChild(ch);
    }
    composer.appendChild(cMeta);

    composer.appendChild(createEl('div', 'ag-st-skel-c-input'));

    const cFoot = createEl('div', 'ag-st-skel-c-foot');
    const cLeft = createEl('div', 'ag-st-skel-c-left');
    cLeft.appendChild(createEl('i', 'ag-st-skel-c-dot'));
    cLeft.appendChild(createEl('span', 'ag-st-skel-c-model'));
    cFoot.appendChild(cLeft);

    const cRight = createEl('div', 'ag-st-skel-c-right');
    cRight.appendChild(createEl('span', 'ag-st-skel-c-auto'));
    const send = createEl('span', 'ag-st-skel-send');
    const arrow = createSvgEl('svg', {
      viewBox: '0 0 12 12',
      fill: 'none',
      width: '8',
      height: '8'
    });
    if (arrow) {
      const p = createSvgEl('path', {
        d: 'M6 9.5V2.8M3.2 5.4L6 2.5L8.8 5.4',
        stroke: 'currentColor',
        'stroke-width': '1.65',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      });
      if (p) arrow.appendChild(p);
      send.appendChild(arrow);
    }
    cRight.appendChild(send);
    cFoot.appendChild(cRight);
    composer.appendChild(cFoot);

    main.appendChild(composer);
    skel.appendChild(sb);
    skel.appendChild(main);
    skel.__agSyncSlots = (mode) => {
      if (gSlot && preview && preview.greetingSlot) {
        applyPreviewSlotStyle(gSlot, preview.greetingSlot, mode, false);
      }
      if (cSlot && preview && preview.composerSlot) {
        applyPreviewSlotStyle(cSlot, preview.composerSlot, mode, true);
      }
    };
    return skel;
  }

  function findThemeDisplayName(id) {
    for (let i = 0; i < st.themes.length; i++) {
      const t = st.themes[i];
      if (t && t.id === id) {
        return (typeof t.name === 'string' && t.name.trim()) || id;
      }
    }
    return id;
  }

  function renderThemeCard(t, index) {
    const id = String(t.id || '');
    const themeEnabled = isStudioThemeEnabled();
    const active = themeEnabled && id !== '' && id === st.activeTheme;
    const queued = !themeEnabled && st.settingsLoaded && id !== '' && id === st.committedTheme;
    const hasCustomVariants = Boolean(t && Array.isArray(t.variants) && t.variants.length > 0);
    const modeSpecs = getThemeVariants(t);
    const cardMode = resolveThemeVariantKey(t, st.cardModes[id], st.mode);
    st.cardModes[id] = cardMode;

    const displayName = (t && typeof t.name === 'string' && t.name.trim()) || id;
    const desc = (t && typeof t.description === 'string' && t.description.trim()) || '';

    const card = createEl('article', 'ag-st-card' + (active ? ' is-active' : '') + (queued ? ' is-queued' : ''));
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.setAttribute('data-theme-id', id);
    card.setAttribute('data-active', active ? 'true' : 'false');
    card.setAttribute('data-queued', queued ? 'true' : 'false');
    card.setAttribute('aria-pressed', active || queued ? 'true' : 'false');
    card.setAttribute('aria-label', displayName);

    // Left: 16:10 live WebGL2 artwork canvas + authentic Antigravity Home UI skeleton
    // Static-wallpaper-only user themes render via CSS --sk-wallpaper on .ag-st-stage;
    // skipping the opaque 2D fallback canvas prevents burying the wallpaper image.
    const isStaticWallpaperOnly = !(t && t.hasScene) && !!(t && t.backdrop && t.backdrop.hasStaticWallpaper);
    const stage = createEl('div', 'ag-st-stage');
    stage.setAttribute('data-scene-theme', id);
    stage.setAttribute('data-scene-mode', cardMode);
    stage.style.setProperty('--st-stage-fallback', resolveStageBackdrop(t, cardMode));
    applyCustomStageFallbackVars(stage, t, cardMode);

    let mainCanvas = null;
    if (!isStaticWallpaperOnly) {
      mainCanvas = createEl('canvas', 'ag-st-stage-canvas');
      mainCanvas.width = StudioSceneEngine.RENDER_W;
      mainCanvas.height = StudioSceneEngine.RENDER_H;
      mainCanvas.setAttribute('aria-hidden', 'true');
      stage.appendChild(mainCanvas);
    }
    const skel = buildStageSkeleton(t, cardMode);
    stage.appendChild(skel);

    // Right: Monograph editorial metadata + Light/Dark live thumbnail switchers
    const body = createEl('div', 'ag-st-card-body');

    const top = createEl('div', 'ag-st-card-top');
    const idxWrap = createEl('div', 'ag-st-card-meta');
    const idxLabel = (index + 1 < 10 ? '0' : '') + (index + 1);
    idxWrap.appendChild(createEl('span', 'ag-st-card-idx', idxLabel));
    if (t && t.source === 'user') {
      idxWrap.appendChild(createEl('span', 'ag-st-card-source', '自定义'));
    }
    top.appendChild(idxWrap);

    const stateSlot = createEl('div', 'ag-st-card-state');
    const activeBadge = createEl('span', 'ag-st-card-active');
    activeBadge.appendChild(createEl('i'));
    activeBadge.appendChild(createEl('span', '', '使用中'));
    stateSlot.appendChild(activeBadge);
    stateSlot.appendChild(createEl('span', 'ag-st-card-queued', '已选 · 待启用'));
    stateSlot.appendChild(createEl('span', 'ag-st-card-apply', '切换'));
    const cloneBtn = createEl('button', 'ag-st-card-clone', '克隆');
    cloneBtn.type = 'button';
    cloneBtn.title = '克隆到 user/themes/ 进行热重载二开';
    cloneBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (cloneBtn.disabled) return;
      cloneBtn.disabled = true;
      cloneBtn.textContent = '克隆中…';
      callBackend('studio_clone_theme', { sourceId: id })
        .then((res) => {
          if (res && res.settings) {
            applySettingsData(res.settings, true, res.themeCss, res.previewCss);
          }
          showToast('已克隆到外置主题：' + (res && res.id ? res.id : id + '-custom'), false);
        })
        .catch((err) => {
          showToast((err && err.message) || '克隆主题失败', true);
        })
        .finally(() => {
          cloneBtn.disabled = false;
          cloneBtn.textContent = '克隆';
        });
    });
    stateSlot.appendChild(cloneBtn);
    top.appendChild(stateSlot);
    body.appendChild(top);

    const copy = createEl('div', 'ag-st-card-copy');
    copy.appendChild(createEl('h2', 'ag-st-card-name', displayName));
    const subEl = createEl('div', 'ag-st-card-sub', resolveCardSubtitle(t, cardMode));
    copy.appendChild(subEl);
    if (desc) {
      copy.appendChild(createEl('p', 'ag-st-card-desc', desc));
    }
    body.appendChild(copy);

    // Bottom: Real-rendered Light & Dark (or Theme Variants) side-by-side preview thumbnails
    const thumbGridClass = modeSpecs.length >= 5 ? ' is-5' : modeSpecs.length >= 4 ? ' is-4' : '';
    const thumbs = createEl('div', 'ag-st-thumbs' + thumbGridClass);
    const thumbBtns = [];

    function setCardPreview(nextMode, persistActiveVariant) {
      const m = resolveThemeVariantKey(t, nextMode, st.mode);
      if (st.cardModes[id] !== m) {
        st.cardModes[id] = m;
        StudioSceneEngine.stopHover();
        stage.setAttribute('data-scene-mode', m);
        stage.style.setProperty('--st-stage-fallback', resolveStageBackdrop(t, m));
        applyCustomStageFallbackVars(stage, t, m);
        if (skel && typeof skel.__agSyncSlots === 'function') skel.__agSyncSlots(m);
        subEl.textContent = resolveCardSubtitle(t, m);
        for (let k = 0; k < thumbBtns.length; k++) {
          const on = thumbBtns[k].getAttribute('data-thumb-mode') === m;
          thumbBtns[k].classList.toggle('is-selected', on);
          thumbBtns[k].setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        if (mainCanvas) {
          StudioSceneEngine.attach(mainCanvas, id, m, true, true, true, true);
        }
      }
      if (persistActiveVariant) {
        st.explicitCardModes[id] = m;
        if (id === st.activeTheme || id === st.committedTheme) {
          if (hasCustomVariants) {
            syncRootVariantAttr(id, m);
            scheduleAccentContrast();
          }
          const tsPatch = Object.create(null);
          tsPatch[id] = { variant: m };
          saveSettingsPatch({ themeSettings: tsPatch });
        }
      }
    }

    for (let mIdx = 0; mIdx < modeSpecs.length; mIdx++) {
      const ms = modeSpecs[mIdx];
      const on = cardMode === ms.key;
      const tb = createEl('button', 'ag-st-thumb' + (on ? ' is-selected' : ''));
      tb.type = 'button';
      tb.setAttribute('data-thumb-mode', ms.key);
      tb.setAttribute('aria-pressed', on ? 'true' : 'false');
      tb.setAttribute('aria-label', displayName + ' ' + ms.label + '预览');
      tb.style.setProperty('--st-thumb-bg', resolveStageBackdrop(t, ms.key));

      const tcv = createEl('canvas', 'ag-st-thumb-canvas');
      tcv.width = 288;
      tcv.height = 180;
      tcv.setAttribute('aria-hidden', 'true');
      tb.appendChild(tcv);
      tb.appendChild(createEl('span', 'ag-st-thumb-tag', ms.label));

      tb.addEventListener('click', (e) => {
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        setCardPreview(ms.key, true);
      });

      thumbBtns.push(tb);
      thumbs.appendChild(tb);
      StudioSceneEngine.attach(tcv, id, ms.key, ms.key === cardMode, false, ms.key === cardMode, false);
    }

    body.appendChild(thumbs);
    card.appendChild(stage);
    card.appendChild(body);

    // Mount real canvas artwork onto main stage (bgOnly=true avoids duplicate 2D chrome on Classic)
    if (mainCanvas) {
      StudioSceneEngine.attach(mainCanvas, id, cardMode, true, true, true, false);
      StudioSceneEngine.bindStageHover(stage, mainCanvas, id, () => st.cardModes[id] || st.mode);
    }

    card.addEventListener('click', () => selectTheme(id));
    card.addEventListener('keydown', (e) => {
      if (!e || (e.key !== 'Enter' && e.key !== ' ')) return;
      if (e.target && e.target !== card) return;
      e.preventDefault();
      selectTheme(id);
    });
    return card;
  }

  function createLoadingCard(delayMs) {
    const card = createEl('div', 'ag-st-loading-card');
    if (card.style && typeof card.style.setProperty === 'function') {
      card.style.setProperty('--st-loading-delay', delayMs + 'ms');
    }

    card.appendChild(createEl('div', 'ag-st-loading-stage ag-st-shimmer'));

    const body = createEl('div', 'ag-st-loading-body');

    const top = createEl('div', 'ag-st-loading-top');
    top.appendChild(createEl('span', 'ag-st-loading-line is-idx ag-st-shimmer'));
    top.appendChild(createEl('span', 'ag-st-loading-line is-pill ag-st-shimmer'));
    body.appendChild(top);

    const copy = createEl('div', 'ag-st-loading-copy');
    copy.appendChild(createEl('span', 'ag-st-loading-line is-title ag-st-shimmer'));
    copy.appendChild(createEl('span', 'ag-st-loading-line is-sub ag-st-shimmer'));
    copy.appendChild(createEl('span', 'ag-st-loading-line is-desc ag-st-shimmer'));
    copy.appendChild(createEl('span', 'ag-st-loading-line is-desc is-short ag-st-shimmer'));
    body.appendChild(copy);

    const thumbs = createEl('div', 'ag-st-loading-thumbs');
    thumbs.appendChild(createEl('div', 'ag-st-loading-thumb ag-st-shimmer'));
    thumbs.appendChild(createEl('div', 'ag-st-loading-thumb ag-st-shimmer'));
    body.appendChild(thumbs);

    card.appendChild(body);
    return card;
  }

  function renderGalleryLoading(targetGrid) {
    const grid = targetGrid || dom.grid || byId('ag-st-grid');
    if (!grid) return;
    st.galleryLoading = true;
    grid.setAttribute('aria-busy', 'true');
    grid.textContent = '';

    const wrap = createEl('div', 'ag-st-loading');
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-live', 'polite');

    const bar = createEl('div', 'ag-st-loading-bar');
    const spinner = createEl('span', 'ag-st-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    bar.appendChild(spinner);
    bar.appendChild(createEl('span', 'ag-st-loading-label', '正在加载主题列表…'));
    wrap.appendChild(bar);

    const cards = createEl('div', 'ag-st-loading-cards');
    cards.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) {
      cards.appendChild(createLoadingCard(i * 140));
    }
    wrap.appendChild(cards);
    grid.appendChild(wrap);
  }

  function renderGalleryEmpty(msg, targetGrid) {
    const grid = targetGrid || dom.grid || byId('ag-st-grid');
    if (!grid) return;
    st.galleryLoading = false;
    grid.removeAttribute('aria-busy');
    grid.textContent = '';
    grid.appendChild(createEl('div', 'ag-st-empty', msg));
  }

  function renderGallery() {
    const grid = dom.grid || byId('ag-st-grid');
    if (!grid) return;
    const focused = document.activeElement;
    const oldCard = focused && focused.closest && focused.closest('[data-theme-id]');
    const focusId = oldCard && oldCard.getAttribute('data-theme-id');
    const focusMode = oldCard && focused.getAttribute('data-thumb-mode');
    StudioSceneEngine.stopHover();
    StudioSceneEngine.resetSubscribers();
    st.galleryLoading = false;
    grid.removeAttribute('aria-busy');
    grid.textContent = '';
    if (!Array.isArray(st.themes) || st.themes.length === 0) {
      st.themesSig = '';
      grid.appendChild(createEl('div', 'ag-st-empty', '暂无主题'));
      syncThemeNotice();
      return;
    }
    st.themesSig = themesSignature(st.themes);
    const sorted = st.themes.slice().sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99));
    if (typeof document.createDocumentFragment === 'function') {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < sorted.length; i++) {
        frag.appendChild(renderThemeCard(sorted[i], i));
      }
      grid.appendChild(frag);
    } else {
      for (let i = 0; i < sorted.length; i++) {
        grid.appendChild(renderThemeCard(sorted[i], i));
      }
    }
    if (focusId) {
      const card = Array.from(grid.children).find((el) => el.getAttribute('data-theme-id') === focusId);
      const target = card && focusMode ? card.querySelector('[data-thumb-mode="' + focusMode + '"]') : card;
      if (target) target.focus({ preventScroll: true });
    }
    syncThemeNotice();
  }

  function syncGalleryActiveState() {
    const grid = dom.grid || byId('ag-st-grid');
    const cards = grid ? grid.children : document.querySelectorAll('.ag-st-card[data-theme-id]');
    const themeEnabled = isStudioThemeEnabled();
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const themeId = typeof card.getAttribute === 'function' ? card.getAttribute('data-theme-id') : null;
      if (!themeId) continue;
      const on = themeEnabled && themeId === st.activeTheme;
      const queued = !themeEnabled && st.settingsLoaded && themeId === st.committedTheme;
      card.classList.toggle('is-active', on);
      card.classList.toggle('is-queued', queued);
      card.setAttribute('data-active', on ? 'true' : 'false');
      card.setAttribute('data-queued', queued ? 'true' : 'false');
      card.setAttribute('aria-pressed', on || queued ? 'true' : 'false');
    }
    syncThemeNotice();
  }

  function isStudioThemeEnabled(data) {
    const s = data && typeof data === 'object' ? data : st.settings;
    return (
      !(s && s.config && s.config.enabled === false) &&
      !(s && s.config && s.config.modules && s.config.modules.theme === false) &&
      !(s && s.installedFeatures && s.installedFeatures.theme === false)
    );
  }

  function selectTheme(id) {
    if (!id) return;
    const prevTheme = st.committedTheme || st.activeTheme || '';
    const prevActiveTheme = st.activeTheme || '';
    const styleEl = document.getElementById('ag-theme-pack');
    const prevCss = styleEl && typeof styleEl.textContent === 'string' ? styleEl.textContent : '';
    const canApplyVisual = isStudioThemeEnabled();
    const selectedThemeObj = findThemeEntry(id);
    const hasCustomVariants = Boolean(selectedThemeObj && Array.isArray(selectedThemeObj.variants) && selectedThemeObj.variants.length > 0);
    const resolvedCardMode = resolveThemeVariantKey(selectedThemeObj, st.cardModes[id], st.mode);
    const savedExistingVariant = Boolean(
      st.settings &&
      st.settings.config &&
      st.settings.config.themeSettings &&
      st.settings.config.themeSettings[id] &&
      typeof st.settings.config.themeSettings[id].variant === 'string' &&
      st.settings.config.themeSettings[id].variant.trim()
    );
    const shouldPersistVariant =
      hasCustomVariants ||
      Boolean(st.explicitCardModes[id]) ||
      resolvedCardMode !== st.mode ||
      savedExistingVariant;
    const chosenVariant = shouldPersistVariant ? resolvedCardMode : '';
    const savePayload = { theme: id };
    if (chosenVariant) {
      const tsPatch = Object.create(null);
      tsPatch[id] = { variant: chosenVariant };
      savePayload.themeSettings = tsPatch;
    }
    if (st.settings && st.settings.config) {
      const nextCfg = cloneConfig(st.settings.config);
      nextCfg.theme = id;
      if (chosenVariant) {
        if (!nextCfg.themeSettings || typeof nextCfg.themeSettings !== 'object') nextCfg.themeSettings = Object.create(null);
        nextCfg.themeSettings[id] = Object.assign({}, nextCfg.themeSettings[id] || {}, { variant: chosenVariant });
      }
      st.settings = Object.assign({}, st.settings, { config: nextCfg });
    }
    if (canApplyVisual) {
      st.activeTheme = id;
      syncRootVariantAttr(id, chosenVariant);
      syncGalleryActiveState();
      if (Object.prototype.hasOwnProperty.call(st.themeCssCache, id)) {
        if (document.documentElement) {
          document.documentElement.setAttribute('data-ag-theme', id);
        }
        fetchStudioThemeCss(id, '');
      }
    } else {
      st.committedTheme = id;
      syncGalleryActiveState();
    }

    st.themeSaving = true;
    const seq = ++st.themeReqSeq;
    const saveSeq = ++st.settingsSaveSeq;
    const run = () => {
      if (seq !== st.themeReqSeq) return;
      return callBackend('studio_save_settings', savePayload)
        .then((data) => {
          if (seq !== st.themeReqSeq) return;
          const resolvedTheme =
            (data && data.config && typeof data.config.theme === 'string' && data.config.theme.trim()) || id;
          st.committedTheme = resolvedTheme;
          st.lastSettingsAt = Date.now();
          if (data && typeof data === 'object') {
            if (typeof data.themeCss === 'string' && data.themeCss.trim() && !isHostCraftCss(data.themeCss)) {
              st.themeCssCache[resolvedTheme] = data.themeCss;
            }
          }
          const enabledNow = isStudioThemeEnabled(data);
          if (enabledNow) {
            st.activeTheme = resolvedTheme;
          }
          if (saveSeq === st.settingsSaveSeq) {
            applySettingsData(data, true);
          } else if (
            enabledNow &&
            st.activeTheme === resolvedTheme &&
            data &&
            typeof data.themeCss === 'string' &&
            data.themeCss.trim()
          ) {
            if (document.documentElement) {
              document.documentElement.setAttribute('data-ag-theme', resolvedTheme);
            }
            cacheAndApplyThemeCss(resolvedTheme, data.themeCss);
          }
          if (!enabledNow) {
            const name = findThemeDisplayName(resolvedTheme);
            const masterOff = Boolean(data && data.config && data.config.enabled === false);
            const modOff = Boolean(data && data.config && data.config.modules && data.config.modules.theme === false);
            if (masterOff) {
              showToast('已选定「' + name + '」，启用 AgyPrism 后生效', false);
            } else if (modOff) {
              showToast('已选定「' + name + '」，开启「主题外观」后生效', false);
            } else {
              showToast('已选定「' + name + '」', false);
            }
          }
        })
        .catch((err) => {
          if (seq !== st.themeReqSeq) return;
          const rollbackTheme = prevTheme;
          st.committedTheme = rollbackTheme;
          if (st.settings && st.settings.config) {
            const nextCfg = cloneConfig(st.settings.config);
            nextCfg.theme = rollbackTheme;
            st.settings = Object.assign({}, st.settings, { config: nextCfg });
          }
          if (canApplyVisual && isStudioThemeEnabled()) {
            const rollbackCss = rollbackTheme && rollbackTheme === prevActiveTheme ? prevCss : '';
            st.activeTheme = rollbackTheme;
            if (document.documentElement) {
              if (rollbackTheme) document.documentElement.setAttribute('data-ag-theme', rollbackTheme);
              else document.documentElement.removeAttribute('data-ag-theme');
            }
            syncGalleryActiveState();
            if (rollbackTheme) {
              fetchStudioThemeCss(rollbackTheme, rollbackCss);
            } else {
              st.themeCssReqSeq++;
              st.themeCssPendingId = '';
              setThemePackStyle(rollbackCss);
              scheduleAccentContrast();
            }
          } else {
            syncGalleryActiveState();
          }
          showToast((err && err.message) || '保存失败', true);
        });
    };
    st.settingsSaveQueue = st.settingsSaveQueue.then(run, run).finally(() => {
      if (seq === st.themeReqSeq) st.themeSaving = false;
    });
  }
