  // 粘贴长文本自动折叠芯片：拦截大段报错日志/JSON/代码粘贴，折叠为带行数标签的紧凑胶囊，发送时无缝自动还原
  (function initPasteChips() {
    if (typeof IS_SWARM_PLUGIN_FRAME !== 'undefined' && IS_SWARM_PLUGIN_FRAME) return;

    if (typeof window.__ag_cleanup_paste_chips === 'function') {
      try { window.__ag_cleanup_paste_chips(); } catch (e) {}
    }

    const BAR_ID = 'ag-paste-chips-bar';
    const PREVIEW_ID = 'ag-paste-chip-preview';
    const MIN_LINES = 12;
    const MIN_CHARS = 600;
    const MAX_CHARS = 500000;
    const MAX_CHIPS = 8;

    let enabled = window.__ag_paste_chips_enabled !== false;
    window.__ag_paste_chips_enabled = enabled;

    let chips = [];
    let chipSeq = 1;
    let flushing = false;
    let bypassPaste = false;
    let disposed = false;
    let lastAnchorEditor = null;
    const pendingTimers = new Set();

    function scheduleTimer(fn, ms) {
      const id = setTimeout(() => {
        pendingTimers.delete(id);
        if (disposed) return;
        fn();
      }, ms);
      pendingTimers.add(id);
      return id;
    }

    function clearPendingTimers() {
      for (const id of pendingTimers) {
        clearTimeout(id);
      }
      pendingTimers.clear();
    }

    function escapeHtml(raw) {
      return String(raw == null ? '' : raw)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function fmtChars(n) {
      if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.?0+$/, '') + '万字';
      if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.?0+$/, '') + 'k';
      return n + '字';
    }

    // 轻量分类识别：区分 JSON / 报错堆栈 / 日志 / 代码 / 长文本，纯 O(1) 头部采样零卡顿
    function classifyPastedText(text) {
      const s = String(text || '');
      const trimmed = s.trim();
      const lines = s.split(/\r\n|\r|\n/).length;
      const chars = s.length;
      const head = trimmed.slice(0, 1200);

      let kind = 'text';
      let label = '长文本';

      if (
        (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
        (trimmed.startsWith('[') && trimmed.endsWith(']'))
      ) {
        try {
          if (chars <= 150000) {
            JSON.parse(trimmed);
            kind = 'json';
            label = 'JSON';
          } else {
            kind = 'json';
            label = 'JSON';
          }
        } catch (e) {}
      }

      if (kind === 'text') {
        if (
          /(Traceback \(most recent call last\)|^\s+at\s+\S+\s+\(|Exception:|Error:|panic:|fatal error:|goroutine \d+)/im.test(
            head
          )
        ) {
          kind = 'error';
          label = '报错堆栈';
        } else if (
          /(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}|\[(?:INFO|WARN|ERROR|DEBUG)\]|\b(?:INFO|WARN|ERROR|FATAL)\b)/m.test(
            head
          )
        ) {
          kind = 'log';
          label = '日志';
        } else if (
          /\b(function|const|let|var|import|export|class|interface|def|func|package|return|SELECT|CREATE TABLE)\b/.test(
            head
          )
        ) {
          kind = 'code';
          label = '代码片段';
        }
      }

      return { kind, label, lines, chars };
    }

    function shouldFoldPaste(text) {
      if (typeof text !== 'string') return false;
      const len = text.length;
      if (len === 0 || len > MAX_CHARS) return false;
      if (len >= MIN_CHARS) return true;
      let nl = 1;
      for (let i = 0; i < len; i++) {
        if (text.charCodeAt(i) === 10) {
          nl++;
          if (nl >= MIN_LINES) return true;
        }
      }
      return false;
    }

    function getInputBoxId() {
      return (typeof SELECTORS === 'object' && SELECTORS && SELECTORS.inputBoxId) || 'antigravity.agentSidePanelInputBox';
    }

    function isComposerEditor(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.closest && el.closest('#ag-prompt-palette, #ag-quick-palette, #ag-paste-chip-preview')) return false;
      const isEd = el.tagName === 'TEXTAREA' || el.isContentEditable;
      if (!isEd) return false;
      const boxId = getInputBoxId();
      if (el.closest && el.closest('[id="' + boxId + '"], [data-testid="agent-input-box"], [data-testid="side-question-tab-composer"]')) {
        return true;
      }
      const box = document.getElementById(boxId);
      if (box && box.contains(el)) return true;
      if (el.getAttribute && el.getAttribute('data-lexical-editor') === 'true') return true;
      return false;
    }

    function findComposerEditor(preferred) {
      if (preferred && preferred.isConnected && isComposerEditor(preferred)) return preferred;
      if (lastAnchorEditor && lastAnchorEditor.isConnected) return lastAnchorEditor;
      const active = document.activeElement;
      if (active && isComposerEditor(active)) return active;
      const box = document.getElementById(getInputBoxId());
      if (box) {
        const ed = box.querySelector('[data-lexical-editor="true"], [contenteditable="true"], textarea');
        if (ed) return ed;
      }
      return document.querySelector('[data-lexical-editor="true"], [contenteditable="true"]');
    }

    function findInputBoxContainer(anchor) {
      const boxId = getInputBoxId();
      if (anchor && anchor.closest) {
        const nearest = anchor.closest('[id="' + boxId + '"], [data-testid="agent-input-box"], [data-testid="side-question-tab-composer"]');
        if (nearest) return nearest;
      }
      const box = document.getElementById(boxId);
      if (box) return box;
      return anchor && anchor.parentElement ? anchor.parentElement : null;
    }

    function readEditorText(editor) {
      if (!editor) return '';
      if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
        return String(editor.value || '');
      }
      return String(editor.innerText != null ? editor.innerText : editor.textContent || '').replace(/[\u200B\uFEFF]/g, '');
    }

    function normalizeForCheck(raw) {
      return String(raw || '').replace(/\s+/g, ' ').trim();
    }

    function hasInsertedText(editor, beforeLen, rawInserted) {
      const after = readEditorText(editor);
      const minDelta = Math.max(1, Math.min(String(rawInserted || '').length, 16));
      if (after.length < beforeLen + minDelta) return false;
      const probe = normalizeForCheck(rawInserted).slice(0, 32);
      if (!probe) return true;
      return normalizeForCheck(after).includes(probe);
    }

    function placeCaretAtEnd(editor) {
      if (!editor) return;
      try {
        if (typeof editor.focus === 'function') editor.focus();
        const sel = window.getSelection ? window.getSelection() : null;
        if (!sel || typeof document.createRange !== 'function') return;
        const range = document.createRange();
        // 定位到最后一个文本节点末尾，避免落在根元素边界导致 Lexical 选区无法映射
        let lastText = null;
        if (typeof document.createTreeWalker === 'function' && typeof NodeFilter !== 'undefined') {
          const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, null);
          let n = walker.nextNode();
          while (n) {
            lastText = n;
            n = walker.nextNode();
          }
        }
        if (lastText) {
          range.setStart(lastText, lastText.nodeValue ? lastText.nodeValue.length : 0);
          range.collapse(true);
        } else {
          range.selectNodeContents(editor);
          range.collapse(false);
        }
        sel.removeAllRanges();
        sel.addRange(range);
      } catch (e) {}
    }

    function setNativeInputValue(editor, nextVal) {
      const proto = Object.getPrototypeOf(editor);
      const setter = proto && Object.getOwnPropertyDescriptor(proto, 'value') && Object.getOwnPropertyDescriptor(proto, 'value').set;
      if (setter) setter.call(editor, nextVal);
      else editor.value = nextVal;
      const pos = nextVal.length;
      if (typeof editor.setSelectionRange === 'function') {
        editor.setSelectionRange(pos, pos);
      }
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    }

    function trySyntheticPaste(editor, payload) {
      if (typeof ClipboardEvent !== 'function' || typeof DataTransfer !== 'function') return false;
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', payload);
        const ev = new ClipboardEvent('paste', {
          clipboardData: dt,
          bubbles: true,
          cancelable: true
        });
        bypassPaste = true;
        try {
          editor.dispatchEvent(ev);
        } finally {
          bypassPaste = false;
        }
        return Boolean(ev.defaultPrevented);
      } catch (e) {
        bypassPaste = false;
        return false;
      }
    }

    function tryExecCommandInsert(editor, payload) {
      try {
        if (typeof document.execCommand === 'function') {
          return Boolean(document.execCommand('insertText', false, payload));
        }
      } catch (e) {}
      return false;
    }

    function tryBeforeInputInsert(editor, payload) {
      if (typeof InputEvent !== 'function') return false;
      try {
        const opts = {
          inputType: 'insertFromPaste',
          data: payload,
          bubbles: true,
          cancelable: true
        };
        if (typeof DataTransfer === 'function') {
          const dt = new DataTransfer();
          dt.setData('text/plain', payload);
          opts.dataTransfer = dt;
        }
        const ev = new InputEvent('beforeinput', opts);
        editor.dispatchEvent(ev);
        return Boolean(ev.defaultPrevented);
      } catch (e) {
        return false;
      }
    }

    function closePreview() {
      const pv = document.getElementById(PREVIEW_ID);
      if (pv) pv.remove();
    }

    function removeBarIfEmpty() {
      if (chips.length > 0) return;
      closePreview();
      const bar = document.getElementById(BAR_ID);
      if (bar) bar.remove();
    }

    function insertTextIntoEditor(editor, text) {
      if (!editor || !text) return false;
      try {
        if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
          editor.focus();
          const val = editor.value || '';
          const sep = val && !val.endsWith('\n') ? '\n' : '';
          setNativeInputValue(editor, val + sep + text);
          return true;
        }
        placeCaretAtEnd(editor);
        const curText = readEditorText(editor);
        const payload = curText.trim().length > 0 ? '\n' + text : text;
        // 优先走原生 paste 事件，确保 Lexical PASTE_COMMAND 原子写入内部 EditorState
        if (trySyntheticPaste(editor, payload)) return true;
        if (tryExecCommandInsert(editor, payload)) return true;
        if (tryBeforeInputInsert(editor, payload)) return true;
      } catch (e) {}
      return false;
    }

    function expandChipById(id) {
      const idx = chips.findIndex((c) => c.id === id);
      if (idx < 0) return;
      const item = chips[idx];
      chips.splice(idx, 1);
      closePreview();
      renderChipsBar();
      const ed = findComposerEditor();
      if (ed) insertTextIntoEditor(ed, item.text);
    }

    function removeChipById(id) {
      chips = chips.filter((c) => c.id !== id);
      closePreview();
      renderChipsBar();
    }

    function openChipPreview(item, anchorEl) {
      if (!item || !document.body) return;
      closePreview();
      const pv = document.createElement('div');
      pv.id = PREVIEW_ID;
      pv.setAttribute('role', 'dialog');
      pv.setAttribute('aria-label', '粘贴内容预览');
      pv.setAttribute('data-ag-no-i18n', '1');
      const snippet = item.text.length > 4000 ? item.text.slice(0, 4000) + '\n…（发送时将自动还原全部 ' + item.chars + ' 字符）' : item.text;
      pv.innerHTML =
        '<div class="ag-pc-pv-hd">' +
        '<span>' + escapeHtml(item.label) + ' · ' + item.lines + ' 行 · ' + escapeHtml(fmtChars(item.chars)) + '</span>' +
        '<div class="ag-pc-pv-acts">' +
        '<button type="button" class="ag-pc-pv-btn" data-pc-expand="' + item.id + '">展开到输入框</button>' +
        '<button type="button" class="ag-pc-pv-btn" data-pc-close="1">关闭</button>' +
        '</div>' +
        '</div>' +
        '<pre class="ag-pc-pv-code">' + escapeHtml(snippet) + '</pre>';
      pv.addEventListener('click', (e) => {
        const exp = e.target && e.target.closest ? e.target.closest('[data-pc-expand]') : null;
        if (exp) {
          expandChipById(Number(exp.getAttribute('data-pc-expand')));
          return;
        }
        if (e.target && e.target.closest && e.target.closest('[data-pc-close]')) {
          closePreview();
        }
      });
      document.body.appendChild(pv);
      const rect = anchorEl && anchorEl.getBoundingClientRect ? anchorEl.getBoundingClientRect() : null;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const left = rect ? Math.max(12, Math.min(rect.left, vw - 460)) : Math.round((vw - 440) / 2);
      const bottom = rect ? Math.max(16, vh - rect.top + 8) : 110;
      pv.style.left = left + 'px';
      pv.style.bottom = bottom + 'px';
    }

    function renderChipsBar() {
      if (chips.length === 0) {
        removeBarIfEmpty();
        return;
      }
      const ed = findComposerEditor();
      const box = findInputBoxContainer(ed);
      if (!box) return;
      let bar = document.getElementById(BAR_ID);
      if (!bar) {
        bar = document.createElement('div');
        bar.id = BAR_ID;
        bar.setAttribute('data-ag-no-i18n', '1');
        bar.addEventListener('click', (e) => {
          const del = e.target && e.target.closest ? e.target.closest('[data-pc-del]') : null;
          if (del) {
            e.stopPropagation();
            removeChipById(Number(del.getAttribute('data-pc-del')));
            return;
          }
          const chipBtn = e.target && e.target.closest ? e.target.closest('[data-pc-id]') : null;
          if (chipBtn) {
            const id = Number(chipBtn.getAttribute('data-pc-id'));
            const item = chips.find((c) => c.id === id);
            if (item) openChipPreview(item, chipBtn);
          }
        });
      }
      if (!box.contains(bar)) {
        box.insertBefore(bar, box.firstChild);
      }
      let html = '';
      for (let i = 0; i < chips.length; i++) {
        const c = chips[i];
        html +=
          '<div class="ag-pc-chip" data-kind="' + escapeHtml(c.kind) + '" data-pc-id="' + c.id + '" title="点击预览或展开；发送时自动拼入全文">' +
          '<span class="ag-pc-dot" aria-hidden="true"></span>' +
          '<span class="ag-pc-label">' + escapeHtml(c.label) + '</span>' +
          '<span class="ag-pc-meta">' + c.lines + ' 行 · ' + escapeHtml(fmtChars(c.chars)) + '</span>' +
          '<button type="button" class="ag-pc-del" data-pc-del="' + c.id + '" aria-label="移除折叠文本">×</button>' +
          '</div>';
      }
      bar.innerHTML = html;
    }

    function flushChipsAndReplay(editorHint, replayFn) {
      if (typeof editorHint === 'function') {
        replayFn = editorHint;
        editorHint = null;
      }
      if (chips.length === 0 || flushing) return false;
      const ed = findComposerEditor(editorHint);
      if (!ed) return false;
      flushing = true;
      const merged = chips.map((c) => c.text).join('\n\n');
      const curText = readEditorText(ed);
      const beforeLen = curText.length;
      const payload = curText.trim().length > 0 ? '\n' + merged : merged;

      const finishAndReplay = () => {
        chips = [];
        closePreview();
        removeBarIfEmpty();
        scheduleTimer(() => {
          try {
            if (typeof replayFn === 'function') replayFn(ed);
          } finally {
            scheduleTimer(() => { flushing = false; }, 80);
          }
        }, 32);
      };

      const abortWithoutLoss = () => {
        // 写入未生效时绝不丢弃芯片，也不发出不完整消息
        flushing = false;
      };

      if (ed.tagName === 'TEXTAREA' || ed.tagName === 'INPUT') {
        try {
          ed.focus();
          const val = ed.value || '';
          const sep = val && !val.endsWith('\n') ? '\n' : '';
          setNativeInputValue(ed, val + sep + merged);
          if (hasInsertedText(ed, beforeLen, merged)) {
            finishAndReplay();
            return true;
          }
        } catch (e) {}
        abortWithoutLoss();
        return false;
      }

      const wasFocused = document.activeElement === ed || (ed.contains && ed.contains(document.activeElement));
      placeCaretAtEnd(ed);

      const attemptStrategies = () => {
        // 策略 1：合成 paste 事件触发 Lexical 原生 PASTE_COMMAND
        trySyntheticPaste(ed, payload);
        scheduleTimer(() => {
          if (hasInsertedText(ed, beforeLen, merged)) {
            finishAndReplay();
            return;
          }
          // 策略 2：回退 execCommand('insertText')（兼容普通 contenteditable）
          placeCaretAtEnd(ed);
          tryExecCommandInsert(ed, payload);
          scheduleTimer(() => {
            if (hasInsertedText(ed, beforeLen, merged)) {
              finishAndReplay();
              return;
            }
            // 策略 3：回退 beforeinput(insertFromPaste)
            placeCaretAtEnd(ed);
            tryBeforeInputInsert(ed, payload);
            scheduleTimer(() => {
              if (hasInsertedText(ed, beforeLen, merged)) {
                finishAndReplay();
                return;
              }
              abortWithoutLoss();
            }, 24);
          }, 24);
        }, 24);
      };

      // 点击发送按钮会先使编辑器失焦，留一帧让 Lexical 同步 focus 与 selectionchange
      if (wasFocused) {
        attemptStrategies();
      } else {
        scheduleTimer(attemptStrategies, 16);
      }
      return true;
    }

    function isSendButton(target) {
      if (!target || !target.closest) return null;
      const btn = target.closest('button, [role="button"]');
      if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return null;
      if (btn.closest('#ag-prompt-palette, #ag-quick-palette, #ag-paste-chips-bar, #ag-paste-chip-preview')) return null;
      const meta = (
        (btn.getAttribute('aria-label') || '') + ' ' +
        (btn.getAttribute('title') || '') + ' ' +
        (btn.getAttribute('data-testid') || '') + ' ' +
        (btn.getAttribute('data-tooltip-id') || '') + ' ' +
        (btn.textContent || '')
      ).toLowerCase();
      if (/\b(stop|cancel|abort|pause)\b|停止|取消/.test(meta)) return null;
      if (btn.matches && btn.matches('[data-testid="input-cancel-button"], [data-testid="stop-button"], [data-testid="cancel-button"], [data-ag-icon="stop"]')) {
        return null;
      }
      if (
        (btn.matches && btn.matches('button[data-testid="send-button"], button[data-testid="input-send-button"], .agy-send-button, [data-ag-icon="send"]')) ||
        (btn.querySelector && btn.querySelector('[data-ag-icon="send"]'))
      ) {
        return btn;
      }
      const boxId = getInputBoxId();
      const box =
        (btn.closest && btn.closest('[id="' + boxId + '"], [data-testid="agent-input-box"], [data-testid="side-question-tab-composer"]')) ||
        document.getElementById(boxId);
      const inBox = Boolean(box && box.contains(btn));
      if (btn.type === 'submit' && inBox) return btn;
      if (/\b(send|submit)\b|发送/.test(meta) && (inBox || /send-button|input-send-button/.test(meta))) return btn;
      return null;
    }

    const onPaste = (e) => {
      if (!enabled || flushing || bypassPaste || !e || !e.clipboardData) return;
      // 有文件/图片时完全放行给原生处理
      if (e.clipboardData.files && e.clipboardData.files.length > 0) return;
      const target = e.target;
      const editor = isComposerEditor(target)
        ? target
        : target && target.closest
          ? target.closest('[contenteditable="true"], textarea')
          : null;
      if (!editor || !isComposerEditor(editor)) return;
      const text = e.clipboardData.getData('text/plain');
      if (!shouldFoldPaste(text)) return;

      e.preventDefault();
      e.stopPropagation();
      lastAnchorEditor = editor;

      if (chips.length >= MAX_CHIPS) {
        chips.shift();
      }
      const meta = classifyPastedText(text);
      chips.push({
        id: chipSeq++,
        text,
        kind: meta.kind,
        label: meta.label,
        lines: meta.lines,
        chars: meta.chars
      });
      renderChipsBar();
    };

    const onKeydown = (e) => {
      if (chips.length === 0 || flushing || !e) return;
      if (e.key === 'Escape') {
        closePreview();
        return;
      }
      if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.isComposing || e.keyCode === 229) {
        return;
      }
      const editor = isComposerEditor(e.target)
        ? e.target
        : e.target && e.target.closest
          ? e.target.closest('[contenteditable="true"], textarea')
          : null;
      if (!editor || !isComposerEditor(editor)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const enterOpts = {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        ctrlKey: Boolean(e.ctrlKey),
        metaKey: Boolean(e.metaKey),
        bubbles: true,
        cancelable: true
      };
      flushChipsAndReplay(editor, (ed) => {
        if (document.activeElement !== ed && typeof ed.focus === 'function') ed.focus();
        ed.dispatchEvent(new KeyboardEvent('keydown', enterOpts));
      });
    };

    const onClick = (e) => {
      const pv = document.getElementById(PREVIEW_ID);
      if (pv && !pv.contains(e.target) && !(e.target && e.target.closest && e.target.closest('#' + BAR_ID))) {
        closePreview();
      }
      if (chips.length === 0 || flushing) return;
      const btn = isSendButton(e.target);
      if (!btn) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const box = findInputBoxContainer(btn);
      const ed = (box && box.querySelector('[data-lexical-editor="true"], [contenteditable="true"], textarea')) || findComposerEditor();
      flushChipsAndReplay(ed, (flushedEd) => {
        if (btn && btn.isConnected && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') {
          btn.click();
          return;
        }
        const fallbackEd = findComposerEditor(flushedEd);
        if (fallbackEd) {
          if (typeof fallbackEd.focus === 'function') fallbackEd.focus();
          fallbackEd.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        }
      });
    };

    document.addEventListener('paste', onPaste, true);
    window.addEventListener('keydown', onKeydown, true);
    document.addEventListener('click', onClick, true);

    window.__ag_paste_chips_api = {
      classifyPastedText,
      shouldFoldPaste,
      isSendButton,
      getChipsCount: () => chips.length,
      setEnabled: (on) => {
        enabled = Boolean(on);
        window.__ag_paste_chips_enabled = enabled;
        if (!enabled && chips.length > 0) {
          const ed = findComposerEditor();
          if (ed) insertTextIntoEditor(ed, chips.map((c) => c.text).join('\n\n'));
          chips = [];
          removeBarIfEmpty();
        }
      },
      isEnabled: () => enabled
    };

    window.__ag_cleanup_paste_chips = function () {
      disposed = true;
      clearPendingTimers();
      document.removeEventListener('paste', onPaste, true);
      window.removeEventListener('keydown', onKeydown, true);
      document.removeEventListener('click', onClick, true);
      chips = [];
      flushing = false;
      bypassPaste = false;
      lastAnchorEditor = null;
      closePreview();
      const bar = document.getElementById(BAR_ID);
      if (bar) bar.remove();
      window.__ag_paste_chips_api = null;
      window.__ag_cleanup_paste_chips = null;
    };

    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(() => {
        if (typeof window.__ag_cleanup_paste_chips === 'function') {
          window.__ag_cleanup_paste_chips();
        }
      });
    }
  })();
