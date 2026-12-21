import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const sendFxPath = path.resolve('core/runtime/59-send-effect.js');
const sendFxSrc = fs.readFileSync(sendFxPath, 'utf8');

function loadSendEffect(themes = [], bootOverrides = {}) {
  const listeners = { win: {}, doc: {} };
  const win = {
    __ag_cleanup_fns: [],
    addEventListener(ev, fn) { listeners.win[ev] = (listeners.win[ev] || 0) + 1; void fn; },
    removeEventListener(ev) { listeners.win[ev] = Math.max(0, (listeners.win[ev] || 0) - 1); },
    matchMedia: () => ({ matches: false })
  };
  const doc = {
    hidden: false,
    documentElement: { getAttribute: () => '' },
    body: null,
    getElementById: () => null,
    addEventListener(ev, fn) { listeners.doc[ev] = (listeners.doc[ev] || 0) + 1; void fn; },
    removeEventListener(ev) { listeners.doc[ev] = Math.max(0, (listeners.doc[ev] || 0) - 1); }
  };
  const ctx = {
    window: win,
    document: doc,
    boot: Object.assign({ sendEffect: true }, bootOverrides),
    THEMES: themes,
    SELECTORS: { inputBoxId: 'antigravity.agentSidePanelInputBox' },
    IS_SWARM_PLUGIN_FRAME: false,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    setTimeout,
    clearTimeout
  };
  vm.createContext(ctx);
  vm.runInContext(sendFxSrc, ctx);
  return { win, doc, listeners, helpers: win.__ag_send_effect_helpers };
}

test('resolveSendEffectPreset pairs theme manifest sendEffect and falls back to prism', () => {
  const manifests = [
    { id: 't-ink', sendEffect: 'ink' },
    { id: 't-corona', sendEffect: 'corona' },
    { id: 't-impasto', sendEffect: 'impasto' },
    { id: 't-seasons', sendEffect: 'seasons' },
    { id: 't-custom' }
  ];
  const { helpers } = loadSendEffect(manifests);

  assert.deepEqual({ ...helpers.resolveSendEffectPreset('t-ink', 'dark', '') }, {
    style: 'ink',
    mode: 'dark',
    variant: ''
  });
  assert.deepEqual({ ...helpers.resolveSendEffectPreset('t-seasons', 'dark', 'Spring') }, {
    style: 'seasons',
    mode: 'dark',
    variant: 'spring'
  });
  assert.deepEqual({ ...helpers.resolveSendEffectPreset('t-custom', 'light', '') }, {
    style: 'prism',
    mode: 'light',
    variant: ''
  });
  assert.deepEqual({ ...helpers.resolveSendEffectPreset('unknown', 'light', '') }, {
    style: 'prism',
    mode: 'light',
    variant: ''
  });
});

test('buildPaletteForPreset selects distinct particle kinds for themes, modes, and season variants', () => {
  const { helpers } = loadSendEffect();

  assert.equal(helpers.buildPaletteForPreset({ style: 'ink', mode: 'light', variant: '' }).kind, 'ink-drop');
  assert.equal(helpers.buildPaletteForPreset({ style: 'ink', mode: 'dark', variant: '' }).kind, 'gold-ink');
  assert.equal(helpers.buildPaletteForPreset({ style: 'corona', mode: 'dark', variant: '' }).kind, 'stardust');
  assert.equal(helpers.buildPaletteForPreset({ style: 'corona', mode: 'light', variant: '' }).kind, 'mirror-ripple');
  assert.equal(helpers.buildPaletteForPreset({ style: 'impasto', mode: 'light', variant: '' }).kind, 'dab');
  assert.equal(helpers.buildPaletteForPreset({ style: 'seasons', mode: 'dark', variant: 'spring' }).kind, 'petal');
  assert.equal(helpers.buildPaletteForPreset({ style: 'seasons', mode: 'dark', variant: 'summer' }).kind, 'firefly');
  assert.equal(helpers.buildPaletteForPreset({ style: 'seasons', mode: 'dark', variant: 'autumn' }).kind, 'leaf');
  assert.equal(helpers.buildPaletteForPreset({ style: 'seasons', mode: 'dark', variant: 'winter' }).kind, 'snow');
  assert.equal(helpers.buildPaletteForPreset({ style: 'seasons', mode: 'dark', variant: 'all' }).kind, 'seasons-all');
  assert.equal(helpers.buildPaletteForPreset({ style: 'prism', mode: 'dark', variant: '' }).kind, 'prism');

  // 每个主题与变体均提供独立的边缘流光渐变
  const inkLight = helpers.buildPaletteForPreset({ style: 'ink', mode: 'light', variant: '' }).edgeGradient;
  const inkDark = helpers.buildPaletteForPreset({ style: 'ink', mode: 'dark', variant: '' }).edgeGradient;
  const coronaDark = helpers.buildPaletteForPreset({ style: 'corona', mode: 'dark', variant: '' }).edgeGradient;
  const springGrad = helpers.buildPaletteForPreset({ style: 'seasons', mode: 'dark', variant: 'spring' }).edgeGradient;
  const winterGrad = helpers.buildPaletteForPreset({ style: 'seasons', mode: 'dark', variant: 'winter' }).edgeGradient;
  for (const g of [inkLight, inkDark, coronaDark, springGrad, winterGrad]) {
    assert.match(g, /^linear-gradient\(90deg,/);
  }
  assert.notEqual(inkLight, inkDark);
  assert.notEqual(springGrad, winterGrad);
});

test('isSendKeyEvent accepts plain Enter and ignores modifiers or IME composing', () => {
  const { helpers } = loadSendEffect();

  assert.equal(helpers.isSendKeyEvent({ key: 'Enter' }), true);
  assert.equal(helpers.isSendKeyEvent({ key: 'Enter', shiftKey: true }), false);
  assert.equal(helpers.isSendKeyEvent({ key: 'Enter', ctrlKey: true }), false);
  assert.equal(helpers.isSendKeyEvent({ key: 'Enter', altKey: true }), false);
  assert.equal(helpers.isSendKeyEvent({ key: 'Enter', metaKey: true }), false);
  assert.equal(helpers.isSendKeyEvent({ key: 'Enter', isComposing: true }), false);
  assert.equal(helpers.isSendKeyEvent({ key: 'Enter', keyCode: 229 }), false);
  assert.equal(helpers.isSendKeyEvent({ key: 'a' }), false);
});

test('cleanup removes all event listeners and resets globals', () => {
  const { win, listeners } = loadSendEffect();
  assert.equal(listeners.win.keydown, 1);
  assert.equal(listeners.win.pointermove, 1);
  assert.equal(listeners.win.blur, 1);
  assert.equal(listeners.win.resize, 1);
  assert.equal(listeners.doc.click, 1);
  assert.equal(listeners.doc.pointerleave, 1);
  assert.equal(listeners.doc.visibilitychange, 1);

  win.__ag_cleanup_send_effect();
  assert.equal(listeners.win.keydown, 0);
  assert.equal(listeners.win.pointermove, 0);
  assert.equal(listeners.win.blur, 0);
  assert.equal(listeners.win.resize, 0);
  assert.equal(listeners.doc.click, 0);
  assert.equal(listeners.doc.pointerleave, 0);
  assert.equal(listeners.doc.visibilitychange, 0);
  assert.equal(win.__ag_trigger_send_effect, null);
  assert.equal(win.__ag_sync_send_effect_state, null);
});
