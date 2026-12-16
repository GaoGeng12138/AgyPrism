  const SHORTCUT_RECORDER_SELECTOR =
    '[aria-label^="Recording shortcut"], [data-ag-orig-aria-label^="Recording shortcut"], ' +
    '[data-testid*="shortcut-record"], [data-testid*="record-shortcut"], [data-testid*="shortcut-capture"], ' +
    '[data-testid*="keybinding-record"], [data-testid*="shortcut-input"], [data-testid*="keybinding-input"], ' +
    '[data-shortcut-recorder], [data-recording="true"], .defineKeybindingWidget';

  function isEditableShortcutInput(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    const isEditable =
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      el.isContentEditable === true ||
      (typeof el.getAttribute === 'function' && el.getAttribute('contenteditable') === 'true');
    if (!isEditable) return false;
    const getAttr = (k) => (typeof el.getAttribute === 'function' ? el.getAttribute(k) || '' : '');
    const idMeta = [getAttr('data-testid'), getAttr('name'), el.id || ''].filter(Boolean).join(' ');
    if (/(?:shortcut|keybind|hotkey)[-_]?(?:input|record|capture|bind|field)/i.test(idMeta)) return true;
    const labelMeta = [
      getAttr('aria-label'),
      getAttr('data-ag-orig-aria-label'),
      getAttr('placeholder'),
      getAttr('data-ag-orig-placeholder')
    ]
      .filter(Boolean)
      .join(' ');
    return /record(?:ing)?\s+(?:a\s+)?(?:shortcut|keybind|hotkey)|press\s+(?:a\s+)?keys?|capture\s+(?:shortcut|key)|keybinding|录制.*快捷键|按下按键/i.test(
      labelMeta
    );
  }

  function isShortcutRecording(e) {
    const targets = [];
    if (e && e.target && e.target.nodeType === 1) targets.push(e.target);
    if (
      document &&
      document.activeElement &&
      document.activeElement.nodeType === 1 &&
      document.activeElement !== (e && e.target)
    ) {
      targets.push(document.activeElement);
    }
    for (let i = 0; i < targets.length; i++) {
      const el = targets[i];
      if (isEditableShortcutInput(el)) return true;
      if (typeof el.closest === 'function') {
        try {
          if (el.closest(SHORTCUT_RECORDER_SELECTOR)) return true;
          const dlg = el.closest('[role="dialog"], [aria-modal="true"]');
          if (dlg && typeof dlg.getAttribute === 'function') {
            const dlgMeta = [
              dlg.getAttribute('data-testid'),
              dlg.getAttribute('aria-label'),
              dlg.getAttribute('data-ag-orig-aria-label')
            ]
              .filter(Boolean)
              .join(' ');
            if (
              /(?:shortcut|keybind|hotkey)[-_]?(?:capture|record|modal)/i.test(dlgMeta) ||
              (/shortcut|keybind|hotkey|快捷键/i.test(dlgMeta) && /record|capture|bind|录制|绑定/i.test(dlgMeta))
            ) {
              return true;
            }
          }
        } catch (err) {}
      }
    }
    if (document && typeof document.querySelector === 'function') {
      try {
        if (document.querySelector('[aria-label^="Recording shortcut"], [data-ag-orig-aria-label^="Recording shortcut"]')) {
          return true;
        }
      } catch (err) {}
    }
    return false;
  }

  const isMacZoom = detectedOs === 'darwin';
  const onZoomKeydown = (e) => {
    if (MODULES.zoomShortcuts === false) return;
    if (e.isComposing) return;
    const modKey = isMacZoom ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!modKey || e.altKey) return;

    let action = 0;
    if (e.key === '-' || e.key === '_' || (!e.shiftKey && e.code === 'NumpadSubtract')) {
      action = -1;
    } else if (e.key === '=' || e.key === '+' || (!e.shiftKey && e.code === 'NumpadAdd')) {
      action = 1;
    } else if (e.key === '0' || (!e.shiftKey && e.code === 'Numpad0' && e.key !== 'Insert')) {
      action = 2;
    } else {
      return;
    }

    if (isShortcutRecording(e)) return;

    const native = window.electronNative;
    if (!native) return;

    if (action === -1) {
      if (typeof native.zoomOut === 'function') {
        e.preventDefault();
        e.stopPropagation();
        native.zoomOut();
      }
    } else if (action === 1) {
      if (typeof native.zoomIn === 'function') {
        e.preventDefault();
        e.stopPropagation();
        native.zoomIn();
      }
    } else if (action === 2) {
      if (e.repeat) return;
      const resetFn = typeof native.resetZoom === 'function' ? native.resetZoom : native.zoomReset;
      if (typeof resetFn === 'function') {
        e.preventDefault();
        e.stopPropagation();
        resetFn.call(native);
      }
    }
  };

  if (MODULES.zoomShortcuts !== false) {
    window.__ag_zoom_keydown_fn = onZoomKeydown;

    let zoomDispatcher = null;
    if (!window.__ag_zoom_guard_installed) {
      window.__ag_zoom_guard_installed = true;
      zoomDispatcher = (e) => {
        if (typeof window.__ag_zoom_keydown_fn === 'function') {
          window.__ag_zoom_keydown_fn(e);
        }
      };
      window.addEventListener('keydown', zoomDispatcher, true);
    }

    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(() => {
        if (window.__ag_zoom_keydown_fn === onZoomKeydown) {
          window.__ag_zoom_keydown_fn = null;
        }
        if (zoomDispatcher) {
          if (typeof window.removeEventListener === 'function') {
            try {
              window.removeEventListener('keydown', zoomDispatcher, true);
              window.__ag_zoom_guard_installed = false;
            } catch (e) {}
          }
          zoomDispatcher = null;
        }
      });
    }
  }
