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
