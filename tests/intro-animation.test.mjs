import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const introPath = path.resolve('core/runtime/61-intro-animation.js');
const introSrc = fs.readFileSync(introPath, 'utf8');

function createMockCanvas() {
  const ctx2d = {
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    fillRect() {},
    beginPath() {},
    arc() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    stroke() {},
    fill() {},
    clip() {},
    translate() {},
    scale() {},
    rotate() {},
    setLineDash() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} })
  };
  return {
    tagName: 'CANVAS',
    width: 0,
    height: 0,
    style: {},
    getContext: () => ctx2d
  };
}

function createMockElement(tag) {
  const children = [];
  const attrs = new Map();
  const el = {
    tagName: String(tag || 'DIV').toUpperCase(),
    id: '',
    textContent: '',
    style: {},
    parentNode: null,
    children,
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : ''; },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
  };
  return el;
}

function loadIntro(opts = {}) {
  const listeners = { win: {}, doc: {} };
  const handlers = { win: {}, doc: {} };
  const storage = new Map();
  let rafSeq = 1;
  const rafQueue = new Map();
  const body = createMockElement('body');
  const docEl = createMockElement('html');
  docEl.setAttribute('data-ag-theme', opts.theme || 'classic');
  docEl.setAttribute('data-ag-theme-mode', opts.mode || 'dark');
  docEl.setAttribute('data-ag-theme-variant', opts.variant || '');

  const win = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 2,
    __ag_cleanup_fns: [],
    sessionStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); }
    },
    addEventListener(ev, fn) {
      listeners.win[ev] = (listeners.win[ev] || 0) + 1;
      handlers.win[ev] = fn;
    },
    removeEventListener(ev, fn) {
      listeners.win[ev] = Math.max(0, (listeners.win[ev] || 0) - 1);
      if (handlers.win[ev] === fn) delete handlers.win[ev];
    },
    matchMedia: () => ({ matches: Boolean(opts.reducedMotion) })
  };

  const doc = {
    hidden: Boolean(opts.hidden),
    documentElement: docEl,
    body,
    createElement: (tag) => (tag === 'canvas' ? createMockCanvas() : createMockElement(tag)),
    addEventListener(ev, fn) {
      listeners.doc[ev] = (listeners.doc[ev] || 0) + 1;
      handlers.doc[ev] = fn;
    },
    removeEventListener(ev, fn) {
      listeners.doc[ev] = Math.max(0, (listeners.doc[ev] || 0) - 1);
      if (handlers.doc[ev] === fn) delete handlers.doc[ev];
    }
  };

  let fakeNow = 1000;
  const ctx = {
    window: win,
    document: doc,
    boot: Object.assign({ introAnimation: true, theme: opts.theme || 'classic', preset: opts.mode || 'dark' }, opts.boot || {}),
    THEMES: opts.themes || [],
    IS_SWARM_PLUGIN_FRAME: Boolean(opts.isSwarm),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    performance: { now: () => fakeNow },
    requestAnimationFrame(fn) {
      const id = rafSeq++;
      rafQueue.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      rafQueue.delete(id);
    },
    setTimeout,
    clearTimeout
  };
  vm.createContext(ctx);
  vm.runInContext(introSrc, ctx);

  function stepFrame(dtMs) {
    fakeNow += dtMs;
    const entries = Array.from(rafQueue.entries());
    rafQueue.clear();
    for (const [, fn] of entries) fn(fakeNow);
  }

  return { win, doc, body, listeners, handlers, rafQueue, stepFrame, helpers: win.__ag_intro_animation_helpers };
}

test('resolveIntroPreset and buildIntroPalette map themes, modes, and season variants', () => {
  const { helpers } = loadIntro({
    themes: [
      { id: 'washi', name: '宣墨', sendEffect: 'ink' },
      { id: 'eclipse', name: '日蚀', sendEffect: 'corona' },
      { id: 'monolith', name: '厚涂', sendEffect: 'impasto' },
      { id: 'seasons', name: '四季', sendEffect: 'seasons' }
    ]
  });

  const washiDark = helpers.resolveIntroPreset('washi', 'dark', '');
  assert.equal(washiDark.style, 'ink');
  assert.equal(washiDark.themeName, '宣墨');
  assert.equal(helpers.buildIntroPalette(washiDark).kind, 'gold-ink');

  const eclipseLight = helpers.resolveIntroPreset('eclipse', 'light', '');
  assert.equal(eclipseLight.style, 'corona');
  assert.equal(helpers.buildIntroPalette(eclipseLight).kind, 'corona');

  const spring = helpers.buildIntroPalette({ style: 'seasons', mode: 'dark', variant: 'spring' });
  const winter = helpers.buildIntroPalette({ style: 'seasons', mode: 'dark', variant: 'winter' });
  assert.notEqual(spring.primary, winter.primary);

  const fallback = helpers.resolveIntroPreset('custom-theme', 'dark', '');
  assert.equal(fallback.style, 'prism');
  assert.equal(helpers.buildIntroPalette(fallback).kind, 'prism');
});

test('intro animation plays once per session, allows forced replay, and tears down cleanly', () => {
  const { win, body, listeners, rafQueue, stepFrame } = loadIntro({ theme: 'classic', mode: 'dark' });

  // First entry plays and mounts transient overlay
  assert.equal(win.__ag_maybe_play_intro(), true);
  assert.equal(body.children.length, 1);
  assert.equal(body.children[0].id, 'ag-intro-overlay');
  assert.equal(listeners.win.keydown, 1);
  assert.equal(listeners.win.pointerdown, 1);
  assert.equal(listeners.win.resize, 1);
  assert.equal(listeners.doc.visibilitychange, 1);

  // Step through start, mid-ignition, reveal, and completion (~2900ms)
  stepFrame(0);
  stepFrame(950);
  stepFrame(1100);
  stepFrame(950);

  // Overlay, canvas, rAF, and all listeners must be completely released after completion
  assert.equal(body.children.length, 0);
  assert.equal(rafQueue.size, 0);
  assert.equal(listeners.win.keydown, 0);
  assert.equal(listeners.win.pointerdown, 0);
  assert.equal(listeners.win.resize, 0);
  assert.equal(listeners.doc.visibilitychange, 0);

  // Second non-forced entry in same session is skipped
  assert.equal(win.__ag_maybe_play_intro(), false);
  assert.equal(body.children.length, 0);

  // Forced replay works immediately
  assert.equal(win.__ag_play_intro_animation({ force: true }), true);
  assert.equal(body.children.length, 1);

  // Full cleanup tears down active animation & resets globals
  win.__ag_cleanup_intro_animation();
  assert.equal(body.children.length, 0);
  assert.equal(listeners.win.keydown, 0);
  assert.equal(win.__ag_play_intro_animation, null);
});

test('skip on Escape key fades out and releases resources early', () => {
  const { win, body, handlers, listeners, stepFrame } = loadIntro();
  assert.equal(win.__ag_maybe_play_intro(), true);
  stepFrame(0);
  stepFrame(120);

  // Press Escape to skip
  handlers.win.keydown({ key: 'Escape' });
  stepFrame(260);

  assert.equal(body.children.length, 0);
  assert.equal(listeners.win.keydown, 0);
  assert.equal(listeners.win.pointerdown, 0);
});

test('respects disabled config, hidden tab, and swarm plugin frame', () => {
  const disabled = loadIntro({ boot: { introAnimation: false } });
  assert.equal(disabled.win.__ag_maybe_play_intro(), false);
  assert.equal(disabled.body.children.length, 0);

  const hidden = loadIntro({ hidden: true });
  assert.equal(hidden.win.__ag_maybe_play_intro(), false);
  assert.equal(hidden.body.children.length, 0);

  const swarm = loadIntro({ isSwarm: true });
  assert.equal(swarm.win.__ag_maybe_play_intro, undefined);
});
