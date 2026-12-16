import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const statusMachinePath = path.resolve('core/runtime/40-status-machine.js');
const statusMachineSrc = fs.readFileSync(statusMachinePath, 'utf8');

function loadStatusMachine() {
  const ctx = {
    RUN_STATUS: { IDLE: 0, RUNNING: 1, CANCELING: 2 },
    isRunStatusBusy: (s) => s === 1 || s === 2
  };
  vm.createContext(ctx);
  vm.runInContext(
    statusMachineSrc + '\nthis.__exports = { advanceTaskNotifyTracker };',
    ctx
  );
  return ctx.__exports;
}

test('advanceTaskNotifyTracker triggers done notice after unfocused long task', () => {
  const { advanceTaskNotifyTracker } = loadStatusMachine();
  const t0 = 1_000_000;
  let tr = advanceTaskNotifyTracker(null, {
    now: t0,
    cid: 'c1',
    isExecuting: true,
    windowFocused: false
  });
  assert.equal(tr.event, null);

  tr = advanceTaskNotifyTracker(tr, {
    now: t0 + 25_000,
    cid: 'c1',
    isExecuting: false,
    visualState: 'ready',
    windowFocused: false
  });
  assert.ok(tr.event);
  assert.equal(tr.event.kind, 'done');
  assert.equal(tr.event.durationSec, 25);
});

test('advanceTaskNotifyTracker triggers approval notice once when unfocused >= 5s', () => {
  const { advanceTaskNotifyTracker } = loadStatusMachine();
  const t0 = 2_000_000;
  let tr = advanceTaskNotifyTracker(null, {
    now: t0,
    cid: 'c2',
    isWaitingUser: true,
    waitingFor: 'run_command',
    windowFocused: false
  });
  assert.equal(tr.event, null);

  tr = advanceTaskNotifyTracker(tr, {
    now: t0 + 6_000,
    cid: 'c2',
    isWaitingUser: true,
    waitingFor: 'run_command',
    windowFocused: false
  });
  assert.ok(tr.event);
  assert.equal(tr.event.kind, 'approval');
  assert.match(tr.event.body, /run_command/);

  // 同一等待状态不重复通知
  tr = advanceTaskNotifyTracker(tr, {
    now: t0 + 20_000,
    cid: 'c2',
    isWaitingUser: true,
    waitingFor: 'run_command',
    windowFocused: false
  });
  assert.equal(tr.event, null);
});

test('advanceTaskNotifyTracker stays silent when window is focused', () => {
  const { advanceTaskNotifyTracker } = loadStatusMachine();
  const t0 = 3_000_000;
  let tr = advanceTaskNotifyTracker(null, {
    now: t0,
    cid: 'c3',
    isExecuting: true,
    windowFocused: true
  });
  tr = advanceTaskNotifyTracker(tr, {
    now: t0 + 40_000,
    cid: 'c3',
    isExecuting: false,
    windowFocused: true
  });
  assert.equal(tr.event, null);
});
