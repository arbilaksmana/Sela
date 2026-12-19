import assert from 'node:assert/strict';
import test from 'node:test';
import { createScreenSnapshots } from '../src/screen-snapshots.mjs';

test('screen snapshots refresh on a timer, expire stale frames, and stop with the meeting', async () => {
  let current = 1_000;
  let captures = 0;
  const timers = [];
  const snapshots = createScreenSnapshots({
    capture: async () => `data:image/jpeg;base64,${++captures}`,
    intervalMs: 100,
    now: () => current,
    setTimer: (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; },
    clearTimer: timer => { timer.cleared = true; },
  });
  snapshots.start(1);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(snapshots.latest(1), 'data:image/jpeg;base64,1');
  assert.equal(snapshots.latest(2), undefined);
  current = 1_050;
  timers[0].fn();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(snapshots.latest(1), 'data:image/jpeg;base64,2');
  current = 1_400;
  assert.equal(snapshots.latest(1), undefined);
  snapshots.stop(2);
  assert.equal(snapshots.active, 1);
  snapshots.stop(1);
  assert.equal(snapshots.active, undefined);
  assert.equal(timers[0].cleared, true);
  assert.equal(timers[0].ms, 100);
});
