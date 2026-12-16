import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../core/studio/15-theme-sync.js', import.meta.url), 'utf8');

function studio() {
  const hooks = Object.create(null);
  const keys = Object.create(null);
  const released = [];
  const warnings = [];
  let reply;
  let request;
  const context = vm.createContext({
    studioHookKeys: keys,
    THEME_HOOKS: hooks,
    mcpConnected: true,
    mcpApp: { callServerTool(req) { request = req; return reply; } },
    st: { settingsSaveSeq: 0 },
    StudioSceneEngine: { invalidate(id) { released.push(id); } },
    showToast(msg) { warnings.push(msg); },
    applySettingsData(data) { sync.reconcile(data); },
    document: {
      createElement() { return { remove() {} }; },
      head: { appendChild(script) {
        context.document.currentScript = script;
        vm.runInContext(script.textContent, context);
      } }
    },
    clearInterval() {}
  });
  const sync = vm.runInContext(source + '\nstudioSync', context);
  return {
    hooks, keys, warnings, released, sync, context,
    request: () => request.arguments,
    poll(data) { reply = data; return sync.refresh(); }
  };
}

function update(revision, body, allowed = true, source = 'user') {
  const themes = revision ? [{ id: 'ink', name: 'Ink', source, hookRevision: revision, hasScene: true }] : [];
  return { structuredContent: {
    cursor: revision || 'empty',
    settings: { themes, config: { modules: { customJs: allowed } } },
    hooks: { ink: body }
  } };
}

test('a new factory replaces the old one, failed registration retries and deletion releases it', async () => {
  const s = studio();
  await s.poll(update('a', 'return 1'));
  assert.equal(s.hooks.ink(), 1);
  await s.poll(update('b', 'return ('));
  assert.equal(s.request().known.ink, 'user:a');
  assert.equal(s.hooks.ink(), 1);
  assert.equal(s.warnings.length, 1);
  await s.poll(update('c', 'return 2'));
  assert.equal(s.request().cursor, '');
  assert.equal(s.hooks.ink(), 2);
  await s.poll(update(null));
  assert.equal(s.hooks.ink, undefined);
  assert.equal(s.keys.ink, undefined);
  assert.equal(s.released.at(-1), 'ink');
});

test('a delayed reply cannot restore a revoked factory or outlive teardown', async () => {
  const s = studio();
  await s.poll(update('a', 'return 1'));
  let resolve;
  const pending = s.poll(new Promise(ok => { resolve = ok; }));
  s.sync.reconcile(update('a', null, false).structuredContent.settings);
  resolve(update('b', 'return 2'));
  await pending;
  assert.equal(s.hooks.ink, undefined);
  await s.poll(update('c', 'return 3', false));
  assert.equal(s.hooks.ink, undefined);
  const last = s.poll(update('c', 'return 3'));
  s.sync.stop();
  await last;
  assert.equal(s.hooks.ink, undefined);
});

test('switching sources invalidates even a matching script digest', async () => {
  const s = studio();
  await s.poll(update('a', 'return 1'));
  s.sync.reconcile(update('a', null, true, 'builtin').structuredContent.settings);
  assert.equal(s.hooks.ink, undefined);
  await s.poll(update('a', 'return 2', false, 'builtin'));
  assert.equal(s.request().known.ink, undefined);
  assert.equal(s.hooks.ink(), 2);
  assert.equal(s.keys.ink, 'builtin:a');
});

test('a settings cursor cannot suppress a missing or changed scene factory', async () => {
  const s = studio();
  for (const revision of ['a', 'b']) {
    const data = update(revision, 'return "' + revision + '"');
    s.sync.reconcile({ ...data.structuredContent.settings, cursor: revision });
    await s.poll(data);
    assert.equal(s.request().cursor, '');
    assert.equal(s.hooks.ink(), revision);
    s.sync.reconcile({ ...data.structuredContent.settings, cursor: revision });
    await s.poll({ structuredContent: { cursor: revision } });
    assert.equal(s.request().cursor, revision);
  }
});

test('hidden Studio pauses polling and a settings save reuses its snapshot cursor', async () => {
  const s = studio();
  s.context.document.hidden = true;
  await s.poll(update('a', 'return 1'));
  assert.equal(s.keys.ink, undefined);
  s.context.document.hidden = false;
  await s.poll(update('a', 'return 1'));
  s.sync.reconcile({ ...update('a').structuredContent.settings, cursor: 'saved' });
  await s.poll({ structuredContent: { cursor: 'saved' } });
  assert.equal(s.request().cursor, 'saved');
  assert.equal(s.hooks.ink(), 1);
});

test('duplicate boot hydration preserves the first hook reply, even after focus', async () => {
  const s = studio();
  const first = update('a', 'return 42');
  const boot = { ...first.structuredContent.settings, cursor: 'a' };
  s.sync.reconcile(boot);
  let resolve;
  const pending = s.poll(new Promise(ok => { resolve = ok; }));
  const request = s.request();
  s.sync.reconcile(JSON.parse(JSON.stringify(boot)));
  await s.sync.refresh();
  assert.equal(s.request(), request);
  resolve(first);
  await pending;
  assert.equal(s.hooks.ink(), 42);
  s.sync.reconcile({ ...update(null, null, false).structuredContent.settings, cursor: 'disabled' });
  await s.poll({ structuredContent: { cursor: 'disabled' } });
  assert.equal(s.request().cursor, 'disabled');
  assert.equal(s.hooks.ink, undefined);
});

test('unchanged sync resets warning suppression after a transport error', async () => {
  const s = studio();
  await s.poll(null);
  await s.poll(null);
  assert.equal(s.warnings.length, 1);
  await s.poll({ structuredContent: { cursor: 'ok' } });
  await s.poll(null);
  assert.equal(s.warnings.length, 2);
});

test('revoking permission before a first hook is installed rejects its delayed reply', async () => {
  const s = studio();
  const first = update('a', 'return 1');
  s.sync.reconcile(first.structuredContent.settings);
  const pending = s.poll(first);
  s.sync.reconcile(update('a', null, false).structuredContent.settings);
  await pending;
  assert.equal(s.hooks.ink, undefined);
});

function dock() {
  const pane = readFileSync(new URL('../core/pane/pane.js', import.meta.url), 'utf8');
  const parent = { postMessage() {} };
  const style = {};
  const requests = [];
  const attrs = new Map();
  let timer, message, cleanup;
  const context = vm.createContext({
    window: {
      parent, location: { search: '' },
      addEventListener(type, fn) {
        if (type === 'message') message = fn;
        if (type === 'pagehide') cleanup = fn;
      }
    },
    document: {
      documentElement: {
        getAttribute: (k) => attrs.get(k),
        setAttribute: (k, v) => attrs.set(k, v),
        removeAttribute: (k) => attrs.delete(k),
        style: {}
      },
      getElementById: (id) => id === 'ag-theme-pack' ? style : null,
      addEventListener() {}
    },
    URLSearchParams,
    setTimeout(fn) { timer = fn; return 1; },
    clearTimeout() { timer = null; },
    fetch: () => new Promise(resolve => requests.push(resolve))
  });
  // Keep the real boot timer, message handler and stylesheet cache. Skip chart rendering.
  vm.runInContext(pane + '\nfunction buildDom() {} function render() {} function repaintChartsForTheme() {}', context);
  function notify(revision) {
    message({ source: parent, origin: 'app://host', data: { type: 'agyprism:theme', theme: 'ink', revision } });
  }
  async function respond(index, revision, theme = "ink") {
    requests[index]({
      ok: true,
      headers: new Map([['X-AgyPrism-Theme', theme], ['X-AgyPrism-Revision', revision]]),
      text: async () => revision ? '/* ' + revision + ' */' : ''
    });
    await new Promise(setImmediate);
  }
  timer();
  return { requests, notify, respond, style, attrs, retry: () => timer, cleanup, state: vm.runInContext('st', context) };
}

test('Dock reuses the cold response and rejects an out-of-order stylesheet', async () => {
  const { requests, notify, respond, style } = dock();
  await respond(0, 'first');
  notify('first');
  assert.equal(requests.length, 1);
  notify('second');
  notify('third');
  await respond(2, 'third');
  await respond(1, 'second');
  notify('third');
  assert.equal(style.textContent, '/* third */');
  assert.equal(requests.length, 3);
});

test('Dock keeps committed state across empty, failed and mismatched replies, then accepts a published fallback', async () => {
  const d = dock();
  await d.respond(0, 'first');
  d.notify('second');
  d.requests[1]({ ok: false, status: 503 });
  await new Promise(setImmediate);
  d.retry()();
  await d.respond(2, 'stale');
  d.retry()();
  await d.respond(3, '', '');
  assert.equal(d.style.textContent, '/* first */');
  assert.equal(d.state.revisions.ink, 'first');
  assert.equal(d.state.themeCssCache.ink, '/* first */');
  d.retry()();
  await d.respond(4, 'second');
  assert.equal(d.state.revisions.ink, 'second');
  d.notify('third');
  await d.respond(5, 'builtin', 'classic');
  assert.equal(d.attrs.get('data-ag-theme'), 'classic');
  assert.equal(d.state.revisions.classic, 'builtin');
  assert.equal(d.state.revisions.ink, 'second');
  assert.equal(d.style.textContent, '/* builtin */');
});

test('a superseding theme or pane teardown cancels a scheduled retry', async () => {
  const d = dock();
  await d.respond(0, 'first');
  d.notify('second');
  await d.respond(1, 'stale');
  const obsolete = d.retry();
  d.notify('third');
  obsolete();
  assert.equal(d.requests.length, 3);
  await d.respond(2, 'stale');
  const pending = d.retry();
  d.cleanup();
  pending();
  assert.equal(d.requests.length, 3);
});
