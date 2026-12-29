import test from 'node:test';
import assert from 'node:assert/strict';
import { runSliced } from '../../src/js/state/sliced.js';

// Each step costs `cost` ms of a clock that only the steps move; frames run when asked.
function rig(cost = 3, count = 10) {
  let t = 0;
  const queue = [];
  const log = { steps: 0, closed: false };
  function* steps() {
    try {
      for (let i = 0; i < count; i++) {
        t += cost;
        log.steps++;
        yield i % 4 === 0 ? { section: 's', value: i } : undefined;
      }
    } finally {
      log.closed = true;
    }
  }
  const values = [];
  const options = {
    now: () => t,
    later: (fn) => queue.push(fn),
    onValue: (v) => values.push(v.value),
  };
  const frame = () => queue.shift()?.();
  const drain = () => { while (queue.length) frame(); };
  return { steps: steps(), options, queue, log, values, frame, drain };
}

test('nothing runs before the first frame, and each frame keeps to the budget', async () => {
  const r = rig();
  const run = runSliced(r.steps, r.options);
  assert.equal(r.log.steps, 0);
  r.frame();
  assert.equal(r.log.steps, 3); // 9 ms: stops at the first step past 8
  r.drain();
  assert.deepEqual(await run.done, { totalMs: 30, maxSliceMs: 9 });
  assert.deepEqual(r.values, [0, 4, 8]);
});

test('cancel closes the generator, settles with null and leaves no frame work', async () => {
  const r = rig();
  const run = runSliced(r.steps, r.options);
  r.frame();
  run.cancel();
  assert.equal(await run.done, null);
  assert.equal(r.log.closed, true);
  r.drain();
  assert.equal(r.log.steps, 3);
  run.cancel();
});

test('cancel from inside onValue stops at once', async () => {
  const r = rig();
  let run = null;
  run = runSliced(r.steps, { ...r.options, onValue: () => run.cancel() });
  r.drain();
  assert.equal(await run.done, null);
  assert.equal(r.log.steps, 1);
  assert.equal(r.log.closed, true);
});

test('an error rejects, from a step or from onValue', async () => {
  const r = rig();
  function* broken() {
    yield;
    throw new Error('bad step');
  }
  const one = runSliced(broken(), r.options);
  r.drain();
  await assert.rejects(one.done, /bad step/);

  const two = rig();
  const run = runSliced(two.steps, { ...two.options, onValue: () => { throw new Error('bad view'); } });
  two.drain();
  await assert.rejects(run.done, /bad view/);
  assert.equal(two.log.closed, true);
  assert.equal(two.queue.length, 0);
});
