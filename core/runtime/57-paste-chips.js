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
    let lastAnchorEditor = null;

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

    function isComposerEditor(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.closest && el.closest('#ag-prompt-palette, #ag-quick-palette, #ag-paste-chip-preview')) return false;
      const isEd = el.tagName === 'TEXTAREA' || el.isContentEditable;
      if (!isEd) return false;
      const box = document.getElementById(
        (typeof SELECTORS === 'object' && SELECTORS && SELECTORS.inputBoxId) || 'antigravity.agentSidePanelInputBox'
      );
      if (box && box.contains(el)) return true;
      if (el.getAttribute && el.getAttribute('data-lexical-editor') === 'true') return true;
      return false;
    }

    function findComposerEditor() {
      if (lastAnchorEditor && lastAnchorEditor.isConnected) return lastAnchorEditor;
      const box = document.getElementById(
        (typeof SELECTORS === 'object' && SELECTORS && SELECTORS.inputBoxId) || 'antigravity.agentSidePanelInputBox'
      );
      if (box) {
        const ed = box.querySelector('[contenteditable="true"], textarea');
        if (ed) return ed;
      }
      return document.querySelector('[data-lexical-editor="true"], [contenteditable="true"]');
    }

    function findInputBoxContainer(editor) {
      const box = document.getElementById(
        (typeof SELECTORS === 'object' && SELECTORS && SELECTORS.inputBoxId) || 'antigravity.agentSidePanelInputBox'
      );
      if (box) return box;
      return editor && editor.parentElement ? editor.parentElement : null;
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
        editor.focus();
        if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
          const val = editor.value || '';
          const sep = val && !val.endsWith('\n') ? '\n' : '';
          editor.value = val + sep + text;
          const pos = editor.value.length;
          if (typeof editor.setSelectionRange === 'function') {
            editor.setSelectionRange(pos, pos);
          }
          editor.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        }
        // ContentEditable / Lexical：将光标移到末尾再执行 insertText，确保触发框架内部状态更新
        const sel = window.getSelection ? window.getSelection() : null;
        if (sel && document.createRange) {
          const range = document.createRange();
          range.selectNodeContents(editor);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        const curText = String(editor.innerText || editor.textContent || '').replace(/[\u200B\uFEFF]/g, '');
        const payload = curText.trim().length > 0 ? '\n' + text : text;
        if (typeof document.execCommand === 'function') {
          document.execCommand('insertText', false, payload);
          return true;
        }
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

    function flushChipsAndReplay(replayFn) {
      if (chips.length === 0 || flushing) return false;
      const ed = findComposerEditor();
      if (!ed) return false;
      flushing = true;
      const merged = chips.map((c) => c.text).join('\n\n');
      chips = [];
      closePreview();
      removeBarIfEmpty();
      insertTextIntoEditor(ed, merged);
      setTimeout(() => {
        try {
          if (typeof replayFn === 'function') replayFn(ed);
        } finally {
          setTimeout(() => { flushing = false; }, 60);
        }
      }, 24);
      return true;
    }

    function isSendButton(target) {
      if (!target || !target.closest) return null;
      const btn = target.closest('button');
      if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return null;
      if (btn.closest('#ag-prompt-palette, #ag-quick-palette, #ag-paste-chips-bar, #ag-paste-chip-preview')) return null;
      const meta = (
        (btn.getAttribute('aria-label') || '') + ' ' +
        (btn.getAttribute('title') || '') + ' ' +
        (btn.getAttribute('data-testid') || '') + ' ' +
        (btn.textContent || '')
      ).toLowerCase();
      if (/\b(stop|cancel|abort|pause)\b|停止|取消/.test(meta)) return null;
      const box = document.getElementById(
        (typeof SELECTORS === 'object' && SELECTORS && SELECTORS.inputBoxId) || 'antigravity.agentSidePanelInputBox'
      );
      if (btn.type === 'submit' && box && box.contains(btn)) return btn;
      if (/\b(send|submit)\b|发送/.test(meta)) return btn;
      return null;
    }

    const onPaste = (e) => {
      if (!enabled || !e || !e.clipboardData) return;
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
      if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.keyCode === 229) {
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
      flushChipsAndReplay((ed) => {
        ed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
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
      flushChipsAndReplay(() => {
        if (btn && btn.isConnected) btn.click();
      });
    };

    document.addEventListener('paste', onPaste, true);
    window.addEventListener('keydown', onKeydown, true);
    document.addEventListener('click', onClick, true);

    window.__ag_paste_chips_api = {
      classifyPastedText,
      shouldFoldPaste,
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
      document.removeEventListener('paste', onPaste, true);
      window.removeEventListener('keydown', onKeydown, true);
      document.removeEventListener('click', onClick, true);
      chips = [];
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
