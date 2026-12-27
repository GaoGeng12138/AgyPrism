import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const shareCardSrc = fs.readFileSync(path.resolve('core/runtime/57-share-card.js'), 'utf8');
const workbenchSrc = fs.readFileSync(path.resolve('core/runtime/58-workbench-extras.js'), 'utf8');
const renderSrc = fs.readFileSync(path.resolve('core/runtime/45-telemetry-render.js'), 'utf8');

test('sanitizeShareText redacts keys, tokens, emails, local paths, and IPs', () => {
  const ctx = {
    window: { __ag_cleanup_fns: [] },
    document: { documentElement: null }
  };
  vm.createContext(ctx);
  vm.runInContext(shareCardSrc, ctx);
  const { sanitizeShareText } = ctx.window.__ag_share_card;

  // 脱敏测试用伪造样例（拆分拼接避免触发仓库密钥扫描误报）
  const fakeApiKey = 'sk-' + 'proj-1234567890abcdef123456';
  const input =
    `Key ${fakeApiKey}, Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig, ` +
    'mail alice@example.com, path C:\\Users\\Alice\\Secret\\app.go and /Users/alice/work/main.ts, ' +
    'host 192.168.1.42:8080';
  const out = sanitizeShareText(input);

  assert.ok(!out.includes(fakeApiKey));
  assert.ok(!out.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(!out.includes('alice@example.com'));
  assert.ok(!out.includes('C:\\Users\\Alice'));
  assert.ok(!out.includes('/Users/alice'));
  assert.ok(!out.includes('192.168.1.42'));
  assert.match(out, /app\.go/);
  assert.match(out, /main\.ts/);
});

test('resolveCircadianTheme supports 3-stage day/night/late-night schedule across midnight', () => {
  const attrs = new Map();
  const ctx = {
    boot: {},
    MODULES: { theme: true, promptPalette: true },
    SELECTORS: {},
    window: {
      __ag_cleanup_fns: [],
      addEventListener: () => {},
      removeEventListener: () => {}
    },
    document: {
      hidden: false,
      title: '',
      documentElement: {
        setAttribute: (k, v) => attrs.set(k, v),
        removeAttribute: (k) => attrs.delete(k),
        getAttribute: (k) => attrs.get(k) || ''
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null
    },
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {}
  };
  vm.createContext(ctx);
  vm.runInContext(workbenchSrc, ctx);
  const resolve = ctx.window.__ag_resolve_circadian_theme;
  assert.equal(typeof resolve, 'function');

  const cfg = {
    scheduleEnabled: true,
    dayTheme: 'washi',
    nightTheme: 'eclipse',
    lateNightTheme: 'herbarium',
    dayStartHour: 7,
    nightStartHour: 19,
    lateNightStartHour: 23
  };
  assert.equal(resolve(cfg, 10), 'washi');
  assert.equal(resolve(cfg, 20), 'eclipse');
  assert.equal(resolve(cfg, 23), 'herbarium');
  assert.equal(resolve(cfg, 2), 'herbarium');
  assert.equal(resolve(cfg, 6), 'herbarium');
  assert.equal(resolve(cfg, 7), 'washi');

  // 向后兼容：不设置深夜护眼主题时自动退化为日/夜两段
  const twoStage = {
    scheduleEnabled: true,
    dayTheme: 'washi',
    nightTheme: 'eclipse',
    dayStartHour: 7,
    nightStartHour: 19
  };
  assert.equal(resolve(twoStage, 2), 'eclipse');
});

test('renderDetailPanel includes cache TTL badge and cache miss attribution', () => {
  const ctx = { Date, Intl, Math };
  vm.createContext(ctx);
  vm.runInContext(renderSrc + '\nthis.__exports = { renderDetailPanel };', ctx);
  const { renderDetailPanel } = ctx.__exports;

  const html = renderDetailPanel({
    last: { model: 'claude-sonnet', ttft: 1.5, tps: 45, hit: 8 },
    session: { calls: 4, ttftMed: 1.2 },
    ctx: { level: 'ok' },
    health: {
      level: 'warn',
      cacheLastMs: Date.now() - 60_000,
      cacheTtlSec: 300,
      cacheMissCause: 'ttl_expired',
      cacheMissDetail: '间隔 6 分钟，前缀缓存已自然过期'
    }
  });
  assert.match(html, /缓存保鲜 ~/);
  assert.match(html, /缓存失效归因：间隔 6 分钟，前缀缓存已自然过期/);
});

test('paste chips classifies JSON, stack traces, logs, and respects line/char thresholds', () => {
  const pasteSrc = fs.readFileSync(path.resolve('core/runtime/57-paste-chips.js'), 'utf8');
  const ctx = {
    SELECTORS: {},
    window: {
      __ag_cleanup_fns: [],
      addEventListener: () => {},
      removeEventListener: () => {}
    },
    document: {
      addEventListener: () => {},
      removeEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null
    }
  };
  vm.createContext(ctx);
  vm.runInContext(pasteSrc, ctx);
  const api = ctx.window.__ag_paste_chips_api;
  assert.ok(api);

  // 短文本不折叠
  assert.equal(api.shouldFoldPaste('hello\nworld'), false);
  // >= 12 行自动折叠
  assert.equal(api.shouldFoldPaste(Array.from({ length: 12 }, (_, i) => 'line ' + i).join('\n')), true);
  // >= 600 字符自动折叠
  assert.equal(api.shouldFoldPaste('a'.repeat(620)), true);

  // 分类识别
  assert.equal(api.classifyPastedText('{"a": 1, "b": [2, 3]}').kind, 'json');
  assert.equal(api.classifyPastedText('Traceback (most recent call last):\n  File "a.py", line 1\nValueError: bad').kind, 'error');
  assert.equal(api.classifyPastedText('2026-12-21 22:00:01 [INFO] server started').kind, 'log');
  assert.equal(api.classifyPastedText('export function demo() {\n  return 42;\n}').kind, 'code');
});

test('workbench prompt palette preserves custom order and re-renders on live prefs update', () => {
  const attrs = new Map();
  let paletteListHtml = '';
  const paletteEl = {
    attrs: new Map([['data-visible', '1']]),
    getAttribute(k) {
      return this.attrs.get(k) || '';
    },
    querySelector(sel) {
      if (sel === '.ag-pp-list') {
        return {
          set innerHTML(v) {
            paletteListHtml = v;
          },
          get innerHTML() {
            return paletteListHtml;
          }
        };
      }
      if (sel === '.ag-pp-input') {
        return { value: '' };
      }
      return null;
    }
  };
  const ctx = {
    boot: {
      prompts: [
        { id: 'a', title: '第一项', trigger: 'first', content: 'A' },
        { id: 'b', title: '第二项', trigger: 'second', content: 'B' }
      ]
    },
    MODULES: { theme: true, promptPalette: true },
    SELECTORS: {},
    window: {
      __ag_cleanup_fns: [],
      addEventListener: () => {},
      removeEventListener: () => {}
    },
    document: {
      hidden: false,
      title: '',
      documentElement: {
        setAttribute: (k, v) => attrs.set(k, v),
        removeAttribute: (k) => attrs.delete(k),
        getAttribute: (k) => attrs.get(k) || ''
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      getElementById: (id) => (id === 'ag-prompt-palette' ? paletteEl : null),
      querySelector: () => null
    },
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {}
  };
  vm.createContext(ctx);
  vm.runInContext(workbenchSrc, ctx);

  ctx.window.__ag_apply_workbench_prefs({
    prompts: [
      { id: 'b', title: '第二项', trigger: 'second', content: 'B' },
      { id: 'a', title: '第一项', trigger: 'first', content: 'A' }
    ]
  });

  const idxB = paletteListHtml.indexOf('第二项');
  const idxA = paletteListHtml.indexOf('第一项');
  assert.ok(idxB >= 0 && idxA >= 0, 'both prompts should render');
  assert.ok(idxB < idxA, 'reordered prompt should appear before the second one');
});

test('paste chips flushes into Lexical via synthetic paste before replaying Enter and detects Antigravity send buttons', () => {
  const pasteSrc = fs.readFileSync(path.resolve('core/runtime/57-paste-chips.js'), 'utf8');
  const docListeners = new Map();
  const winListeners = new Map();
  const timers = [];
  let timerSeq = 1;

  function flushTimers(maxSteps = 20) {
    let steps = 0;
    while (timers.length > 0 && steps < maxSteps) {
      const next = timers.shift();
      if (!next.cancelled) next.fn();
      steps++;
    }
  }

  const barEl = {
    id: 'ag-paste-chips-bar',
    innerHTML: '',
    removed: false,
    setAttribute() {},
    addEventListener() {},
    remove() {
      this.removed = true;
    }
  };
  let barInserted = false;
  const sentPayloads = [];
  let acceptSyntheticPaste = true;

  const editorEl = {
    nodeType: 1,
    tagName: 'DIV',
    isContentEditable: true,
    isConnected: true,
    innerText: '直接把改好的 发给我吧',
    textContent: '直接把改好的 发给我吧',
    getAttribute(k) {
      return k === 'data-lexical-editor' ? 'true' : '';
    },
    closest() {
      return null;
    },
    contains() {
      return false;
    },
    focus() {},
    dispatchEvent(ev) {
      if (ev.type === 'paste' && acceptSyntheticPaste) {
        const text = ev.clipboardData.getData('text/plain');
        this.innerText += text;
        this.textContent = this.innerText;
        ev.preventDefault();
      } else if (ev.type === 'keydown' && ev.key === 'Enter') {
        sentPayloads.push(this.innerText);
      }
      return !ev.defaultPrevented;
    }
  };

  const boxEl = {
    id: 'antigravity.agentSidePanelInputBox',
    contains(el) {
      return el === editorEl || (barInserted && el === barEl);
    },
    insertBefore() {
      barInserted = true;
    },
    querySelector() {
      return editorEl;
    }
  };

  class MockDataTransfer {
    constructor() {
      this._data = new Map();
    }
    setData(type, val) {
      this._data.set(type, String(val));
    }
    getData(type) {
      return this._data.get(type) || '';
    }
  }

  class MockClipboardEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.clipboardData = init.clipboardData;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.defaultPrevented = false;
    }
    preventDefault() {
      this.defaultPrevented = true;
    }
  }

  class MockKeyboardEvent {
    constructor(type, init = {}) {
      this.type = type;
      Object.assign(this, init);
      this.defaultPrevented = false;
    }
    preventDefault() {
      this.defaultPrevented = true;
    }
  }

  const ctx = {
    SELECTORS: { inputBoxId: 'antigravity.agentSidePanelInputBox' },
    DataTransfer: MockDataTransfer,
    ClipboardEvent: MockClipboardEvent,
    KeyboardEvent: MockKeyboardEvent,
    setTimeout(fn) {
      const entry = { id: timerSeq++, fn, cancelled: false };
      timers.push(entry);
      return entry.id;
    },
    clearTimeout(id) {
      const item = timers.find((t) => t.id === id);
      if (item) item.cancelled = true;
    },
    window: {
      __ag_cleanup_fns: [],
      getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
      addEventListener(type, fn) {
        winListeners.set(type, fn);
      },
      removeEventListener(type) {
        winListeners.delete(type);
      }
    },
    document: {
      activeElement: editorEl,
      addEventListener(type, fn) {
        docListeners.set(type, fn);
      },
      removeEventListener(type) {
        docListeners.delete(type);
      },
      getElementById(id) {
        if (id === 'antigravity.agentSidePanelInputBox') return boxEl;
        if (id === 'ag-paste-chips-bar' && barInserted && !barEl.removed) return barEl;
        return null;
      },
      createElement() {
        return barEl;
      },
      createRange: () => ({
        selectNodeContents() {},
        collapse() {},
        setStart() {}
      }),
      querySelector: () => editorEl,
      // 模拟 execCommand 失效的场景，确保仍能通过合成 paste 写入 Lexical
      execCommand: () => false
    }
  };
  vm.createContext(ctx);
  vm.runInContext(pasteSrc, ctx);

  const api = ctx.window.__ag_paste_chips_api;
  const bigJson = JSON.stringify({ items: Array.from({ length: 40 }, (_, i) => ({ id: i, name: 'item_' + i })) });
  assert.ok(bigJson.length > 600);

  // 1. 粘贴长 JSON -> 折叠为芯片
  let pastePrevented = false;
  docListeners.get('paste')({
    target: editorEl,
    clipboardData: { files: [], getData: () => bigJson },
    preventDefault() {
      pastePrevented = true;
    },
    stopPropagation() {}
  });
  assert.equal(pastePrevented, true);
  assert.equal(api.getChipsCount(), 1);

  // 2. 按 Enter -> 拦截并先通过合成 paste 写入全文，再重放 Enter 发送
  let keyPrevented = false;
  winListeners.get('keydown')({
    key: 'Enter',
    target: editorEl,
    preventDefault() {
      keyPrevented = true;
    },
    stopImmediatePropagation() {}
  });
  assert.equal(keyPrevented, true);
  flushTimers();

  assert.equal(api.getChipsCount(), 0);
  assert.equal(sentPayloads.length, 1);
  assert.ok(sentPayloads[0].includes('直接把改好的 发给我吧'));
  assert.ok(sentPayloads[0].includes(bigJson));

  // 3. 当所有写入方式都未生效时，绝不丢弃芯片也不发送残缺消息
  acceptSyntheticPaste = false;
  editorEl.innerText = '再来一次';
  editorEl.textContent = '再来一次';
  docListeners.get('paste')({
    target: editorEl,
    clipboardData: { files: [], getData: () => bigJson },
    preventDefault() {},
    stopPropagation() {}
  });
  assert.equal(api.getChipsCount(), 1);
  winListeners.get('keydown')({
    key: 'Enter',
    target: editorEl,
    preventDefault() {},
    stopImmediatePropagation() {}
  });
  flushTimers();
  assert.equal(api.getChipsCount(), 1, 'chip must remain if editor insertion failed');
  assert.equal(sentPayloads.length, 1, 'must not send incomplete message when insertion failed');

  // 4. 发送按钮识别：覆盖 .agy-send-button、data-tooltip-id 与停止按钮排除
  const makeBtn = (attrs = {}, cls = '') => ({
    disabled: false,
    type: 'button',
    textContent: '',
    getAttribute: (k) => attrs[k] || '',
    closest: function (sel) {
      if (sel.includes('button')) return this;
      return null;
    },
    matches: (sel) => (cls && sel.includes('.' + cls)) || (attrs['data-testid'] && sel.includes(attrs['data-testid'])),
    querySelector: () => null
  });
  const agySendBtn = makeBtn({}, 'agy-send-button');
  const tooltipSendBtn = makeBtn({ 'data-tooltip-id': 'input-send-button-send-tooltip' });
  const cancelBtn = makeBtn({ 'data-tooltip-id': 'input-send-button-cancel-tooltip' });
  assert.equal(api.isSendButton(agySendBtn), agySendBtn);
  assert.equal(api.isSendButton(tooltipSendBtn), tooltipSendBtn);
  assert.equal(api.isSendButton(cancelBtn), null);
});
