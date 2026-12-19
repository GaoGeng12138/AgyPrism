import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const quotaPath = path.resolve('core/runtime/55-model-quota.js');
const quotaSrc = fs.readFileSync(quotaPath, 'utf8');

function loadQuotaHarness({ summaryGroups = [], triggerText = 'Gemini 4 Neon (Medium)' } = {}) {
  const storeState = {
    modelQuotaApi: {
      queries: summaryGroups.length
        ? {
            'getModelQuota(undefined)': {
              endpointName: 'getModelQuota',
              status: 'fulfilled',
              fulfilledTimeStamp: Date.now(),
              data: { groups: summaryGroups }
            }
          }
        : {}
    }
  };
  const fiber = {
    memoizedProps: { store: { getState: () => storeState } },
    dependencies: null,
    return: null
  };
  const anchorEl = {
    __reactFiber$test: fiber,
    isConnected: true,
    innerText: triggerText,
    textContent: triggerText
  };

  const doc = {
    body: null,
    getElementById: () => null,
    querySelector: (sel) => (sel.includes('model-selector-trigger') ? anchorEl : null),
    querySelectorAll: (sel) => (sel.includes('new-conversation-button') ? [anchorEl] : [])
  };
  const win = {
    __ag_cleanup_fns: [],
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  const ctx = {
    IS_SWARM_PLUGIN_FRAME: false,
    MODULES: { metrics: true },
    window: win,
    document: doc,
    sessionStorage: { getItem: () => null, setItem: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Boolean,
    Promise,
    RegExp,
    Infinity
  };
  vm.createContext(ctx);
  // 注入导出钩子以便直接测试核心合并函数
  const instrumented = quotaSrc.replace(
    'window.__ag_refresh_pill_quota = renderPillQuota;',
    'window.__ag_refresh_pill_quota = renderPillQuota;\nwindow.__ag_test_exports = { getQuotaFamilies, getActiveFamilyQuota, tryHydrateSummaryQuota };'
  );
  vm.runInContext(instrumented, ctx);
  win.__ag_test_exports.tryHydrateSummaryQuota(false);
  return {
    win,
    ...win.__ag_test_exports
  };
}

test('周额度低于 5h 窗口时，GetUserStatus 返回的周额度不得覆盖 5h 窗口', () => {
  const now = Date.now();
  const reset5hIso = new Date(now + 3 * 3600 * 1000).toISOString();
  const resetWeeklyIso = new Date(now + (4 * 24 + 15) * 3600 * 1000).toISOString();

  const h = loadQuotaHarness({
    summaryGroups: [
      {
        displayName: 'Gemini',
        buckets: [
          { window: '5h', remainingFraction: 0.85, resetTime: reset5hIso },
          { window: 'weekly', remainingFraction: 0.23, resetTime: resetWeeklyIso }
        ]
      }
    ]
  });

  // GetUserStatus 在周额度成为瓶颈时返回周额度的 23% 与 4d15h 重置时间
  h.win.__ag_set_model_quotas({
    models: [
      { label: 'Gemini 4 Neon', model: 'MODEL_GEMINI_4', remainingFraction: 0.23, resetTime: resetWeeklyIso }
    ]
  });

  const fams = h.getQuotaFamilies();
  assert.equal(fams.length, 1);
  assert.equal(fams[0].pct5h, 85);
  assert.equal(fams[0].reset5h, Date.parse(reset5hIso));
  assert.equal(fams[0].pctWeekly, 23);
  assert.equal(fams[0].resetWeekly, Date.parse(resetWeeklyIso));

  const active = h.getActiveFamilyQuota();
  assert.equal(active.pct5h, 85);
  assert.equal(active.pctWeekly, 23);
});

test('周额度临近重置（<6h）且低于 5h 窗口时，仍通过 resetTime 匹配归入周额度', () => {
  const now = Date.now();
  const reset5hIso = new Date(now + 4.5 * 3600 * 1000).toISOString();
  const resetWeeklyIso = new Date(now + 3 * 3600 * 1000).toISOString();

  const h = loadQuotaHarness({
    summaryGroups: [
      {
        displayName: 'Gemini',
        buckets: [
          { window: '5h', remainingFraction: 1.0, resetTime: reset5hIso },
          { window: 'weekly', remainingFraction: 0.2, resetTime: resetWeeklyIso }
        ]
      }
    ]
  });

  h.win.__ag_set_model_quotas({
    models: [
      { label: 'Gemini 4 Neon', model: 'MODEL_GEMINI_4', remainingFraction: 0.18, resetTime: resetWeeklyIso }
    ]
  });

  const fams = h.getQuotaFamilies();
  assert.equal(fams[0].pct5h, 100);
  assert.equal(fams[0].pctWeekly, 18);
});

test('5h 窗口消耗更低时，GetUserStatus 实时保鲜 5h 窗口而不影响周额度', () => {
  const now = Date.now();
  const reset5hIso = new Date(now + 2 * 3600 * 1000).toISOString();
  const resetWeeklyIso = new Date(now + 5 * 24 * 3600 * 1000).toISOString();

  const h = loadQuotaHarness({
    summaryGroups: [
      {
        displayName: 'Gemini',
        buckets: [
          { window: '5h', remainingFraction: 0.5, resetTime: reset5hIso },
          { window: 'weekly', remainingFraction: 0.8, resetTime: resetWeeklyIso }
        ]
      }
    ]
  });

  h.win.__ag_set_model_quotas({
    models: [
      { label: 'Gemini 4 Neon', model: 'MODEL_GEMINI_4', remainingFraction: 0.35, resetTime: reset5hIso }
    ]
  });

  const fams = h.getQuotaFamilies();
  assert.equal(fams[0].pct5h, 35);
  assert.equal(fams[0].pctWeekly, 80);
});

test('无 summaryGroups 兜底时，重置时间超过 6h 的 GetUserStatus 数据归入周额度而非 5h 窗口', () => {
  const now = Date.now();
  const resetWeeklyIso = new Date(now + (4 * 24 + 15) * 3600 * 1000).toISOString();

  const h = loadQuotaHarness({ summaryGroups: [] });
  h.win.__ag_set_model_quotas({
    models: [
      { label: 'Gemini 4 Neon', model: 'MODEL_GEMINI_4', remainingFraction: 0.23, resetTime: resetWeeklyIso }
    ]
  });

  const fams = h.getQuotaFamilies();
  assert.equal(fams.length, 1);
  assert.equal(fams[0].pct5h, null);
  assert.equal(fams[0].pctWeekly, 23);
  assert.equal(fams[0].resetWeekly, Date.parse(resetWeeklyIso));
});
