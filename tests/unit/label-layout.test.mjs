import assert from 'node:assert/strict';
import test from 'node:test';
import { ANCHORS, createLabelLayout } from '../../src/js/render/label-layout.js';

// Deterministic PRNG so randomized stress runs reproduce identically.
function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function boxesOverlap(a, b, pad = 0) {
  return (
    a.left < b.left + b.w + pad &&
    a.left + a.w + pad > b.left &&
    a.top < b.top + b.h + pad &&
    a.top + a.h + pad > b.top
  );
}

test('200 random labels across 1000 seeds: non-overlapping, inside view, highest priority placed', () => {
  const N = 200;
  const W = 1280;
  const H = 720;
  const layout = createLabelLayout(N);

  for (let seed = 1; seed <= 1000; seed++) {
    const rand = mulberry32(seed);
    layout.begin(W, H);

    const items = [];
    let bestId = 0;
    let bestPrio = -Infinity;

    for (let id = 0; id < N; id++) {
      const w = 16 + rand() * 84;
      const h = 10 + rand() * 14;
      // Keep coordinates comfortably inside so the highest-priority label always has a valid box.
      const x = w + 16 + rand() * (W - 2 * w - 32);
      const y = h + 22 + rand() * (H - 2 * h - 44);
      const priority = rand() * 100;
      const anchors = rand() < 0.5 ? ANCHORS.CENTRE : ANCHORS.BESIDE;

      items.push({ id, x, y, w, h, priority, anchors });
      if (priority > bestPrio || (priority === bestPrio && id < bestId)) {
        bestPrio = priority;
        bestId = id;
      }
      layout.add(id, x, y, w, h, priority, anchors);
    }

    const count = layout.solve();
    const placed = [];
    for (let id = 0; id < N; id++) {
      if (!layout.placed(id)) continue;
      const left = layout.left(id);
      const top = layout.top(id);
      const { w, h } = items[id];
      assert.ok(left >= 0 && top >= 0, `seed ${seed} id ${id} negative origin (${left}, ${top})`);
      assert.ok(
        Math.fround(left + w) <= W && Math.fround(top + h) <= H,
        `seed ${seed} id ${id} exceeded viewport (${left + w}, ${top + h})`,
      );
      placed.push({ id, left, top, w, h });
    }

    assert.equal(count, placed.length, `seed ${seed} solve() count mismatch`);
    assert.ok(layout.placed(bestId), `seed ${seed} highest priority label ${bestId} not placed`);

    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        assert.ok(
          !boxesOverlap(placed[i], placed[j], 0),
          `seed ${seed} boxes ${placed[i].id} and ${placed[j].id} overlap`,
        );
      }
    }
  }
});

test('identical inputs produce identical results across fresh instances', () => {
  const N = 80;
  const W = 800;
  const H = 600;
  const a = createLabelLayout(N);
  const b = createLabelLayout(N);
  const rand = mulberry32(4242);

  a.begin(W, H);
  b.begin(W, H);
  for (let id = 0; id < N; id++) {
    const x = rand() * W;
    const y = rand() * H;
    const w = 20 + rand() * 60;
    const h = 12 + rand() * 10;
    const priority = Math.floor(rand() * 10);
    const anchors = rand() < 0.5 ? ANCHORS.CENTRE : ANCHORS.BESIDE;
    a.add(id, x, y, w, h, priority, anchors);
    b.add(id, x, y, w, h, priority, anchors);
  }

  assert.equal(a.solve(), b.solve());
  for (let id = 0; id < N; id++) {
    assert.equal(a.placed(id), b.placed(id));
    if (a.placed(id)) {
      assert.equal(a.left(id), b.left(id));
      assert.equal(a.top(id), b.top(id));
    }
  }
});

test('CENTRE anchor order: centred, then 14 px above, then 14 px below', () => {
  const x = 200;
  const y = 200;
  const w = 40;
  const h = 12;

  // Unblocked: centred at (x - w/2, y - h/2) = (180, 194).
  const layout = createLabelLayout(10);
  layout.begin(400, 400);
  layout.add(0, x, y, w, h, 10, ANCHORS.CENTRE);
  assert.equal(layout.solve(), 1);
  assert.equal(layout.left(0), 180);
  assert.equal(layout.top(0), 194);

  // Thin 2 px blocker at y=200 leaves >= 7 px gap to both 14 px above (bottom 192) and below (top 208).
  const layout2 = createLabelLayout(10);
  layout2.begin(400, 400);
  layout2.add(1, x, y, 4, 2, 100, ANCHORS.CENTRE);
  layout2.add(0, x, y, w, h, 10, ANCHORS.CENTRE);
  assert.equal(layout2.solve(), 2);
  assert.equal(layout2.left(0), 180);
  assert.equal(layout2.top(0), 180);

  // Block centred and above slots -> falls back to 14 px below: (180, 208).
  const layout3 = createLabelLayout(10);
  layout3.begin(400, 400);
  layout3.add(1, x, y, 4, 2, 100, ANCHORS.CENTRE);
  layout3.add(2, x, y - 14, 4, 2, 100, ANCHORS.CENTRE);
  layout3.add(0, x, y, w, h, 10, ANCHORS.CENTRE);
  assert.equal(layout3.solve(), 3);
  assert.equal(layout3.left(0), 180);
  assert.equal(layout3.top(0), 208);

  // Block all three -> rejected.
  const layout4 = createLabelLayout(10);
  layout4.begin(400, 400);
  layout4.add(1, x, y, 4, 2, 100, ANCHORS.CENTRE);
  layout4.add(2, x, y - 14, 4, 2, 100, ANCHORS.CENTRE);
  layout4.add(3, x, y + 14, 4, 2, 100, ANCHORS.CENTRE);
  layout4.add(0, x, y, w, h, 10, ANCHORS.CENTRE);
  assert.equal(layout4.solve(), 3);
  assert.equal(layout4.placed(0), false);
});

test('BESIDE anchor order: right, left, above, below, 8 px from point', () => {
  const x = 200;
  const y = 200;
  const w = 40;
  const h = 12;

  // Expected top-left corners for each anchor:
  // right: (208, 194), left: (152, 194), above: (180, 180), below: (180, 208).
  const expected = [
    { left: 208, top: 194, bx: 246, by: 200 },
    { left: 152, top: 194, bx: 154, by: 200 },
    { left: 180, top: 180, bx: 200, by: 182 },
    { left: 180, top: 208, bx: 200, by: 218 },
  ];

  for (let blockCount = 0; blockCount <= 4; blockCount++) {
    const layout = createLabelLayout(10);
    layout.begin(400, 400);
    for (let b = 0; b < blockCount; b++) {
      // Small 4x4 blocker at the outer edge of candidate b so it leaves > 6 px clearance to other candidates.
      layout.add(b + 1, expected[b].bx, expected[b].by, 4, 4, 100, ANCHORS.CENTRE);
    }
    layout.add(0, x, y, w, h, 10, ANCHORS.BESIDE);
    layout.solve();

    if (blockCount < 4) {
      assert.equal(layout.placed(0), true, `expected placement at blockCount=${blockCount}`);
      assert.equal(layout.left(0), expected[blockCount].left);
      assert.equal(layout.top(0), expected[blockCount].top);
    } else {
      assert.equal(layout.placed(0), false, 'expected rejection when all 4 anchors are blocked');
    }
  }
});

test('clearance is 6 px for new labels and 0 px for labels shown last frame', () => {
  const strict = createLabelLayout(10);
  strict.begin(400, 400);
  // Tall blocker covers vertical fallback candidates so only horizontal clearance decides.
  strict.add(0, 120, 110, 40, 100, 100, ANCHORS.CENTRE); // [100,140] x [60,160]
  strict.add(1, 164, 110, 40, 20, 50, ANCHORS.CENTRE);   // 4 px gap -> rejected
  strict.add(2, 166, 110, 40, 20, 50, ANCHORS.CENTRE);   // 6 px gap -> accepted
  strict.solve();
  assert.equal(strict.placed(0), true);
  assert.equal(strict.placed(1), false);
  assert.equal(strict.placed(2), true);

  // Frame 2: id 1 moves to 0 px touching edge? Already hidden so still needs 6 px.
  // First show id 3 cleanly with 6 px gap, then move id 3 to touch id 0 with 0 px gap.
  const h = createLabelLayout(10);
  h.begin(400, 400);
  h.add(0, 120, 110, 40, 100, 100, ANCHORS.CENTRE); // [100,140] x [60,160]
  h.add(3, 166, 110, 40, 20, 50, ANCHORS.CENTRE);   // [146,186] (6 px gap)
  h.solve();
  assert.equal(h.placed(3), true);

  // Now id 3 slides left to [140,180] (0 px gap): still accepted because it was shown last frame.
  h.begin(400, 400);
  h.add(0, 120, 110, 40, 100, 100, ANCHORS.CENTRE);
  h.add(3, 160, 110, 40, 20, 50, ANCHORS.CENTRE);
  h.solve();
  assert.equal(h.placed(3), true);
  assert.equal(h.left(3), 140);
});

test('tie-breaking favours shown-last-frame over lower id at equal priority', () => {
  const layout = createLabelLayout(10);

  // Frame 1: only id 5 is added and shown.
  layout.begin(400, 400);
  layout.add(5, 200, 200, 60, 40, 50, ANCHORS.CENTRE);
  assert.equal(layout.solve(), 1);
  assert.equal(layout.placed(5), true);

  // Frame 2: id 1 (lower id, not shown last frame) competes at equal priority at same spot.
  // Id 5 must win because it was shown last frame.
  layout.begin(400, 400);
  layout.add(1, 200, 200, 60, 40, 50, ANCHORS.CENTRE);
  layout.add(5, 200, 200, 60, 40, 50, ANCHORS.CENTRE);
  assert.equal(layout.solve(), 1);
  assert.equal(layout.placed(5), true);
  assert.equal(layout.placed(1), false);
});

test('hysteresis: label moving 0.5 px/step does not flicker shown/hidden', () => {
  const layout = createLabelLayout(10);

  // A tall fixed label occupies [100, 140] x [50, 250].
  // A moving label approaches from the right at 0.5 px/step until it touches at x=160,
  // then slides back away. Shown state must transition monotonically (never oscillate).
  const states = [];
  for (let step = 0; step <= 40; step++) {
    const x = 175 - step * 0.5; // 175 -> 155 (left edge 155 -> 135)
    layout.begin(400, 400);
    layout.add(0, 120, 150, 40, 200, 100, ANCHORS.CENTRE);
    layout.add(1, x, 150, 40, 20, 50, ANCHORS.CENTRE);
    layout.solve();
    states.push(layout.placed(1));
  }
  for (let step = 1; step <= 40; step++) {
    const x = 155 + step * 0.5; // 155.5 -> 175.5
    layout.begin(400, 400);
    layout.add(0, 120, 150, 40, 200, 100, ANCHORS.CENTRE);
    layout.add(1, x, 150, 40, 20, 50, ANCHORS.CENTRE);
    layout.solve();
    states.push(layout.placed(1));
  }

  let transitions = 0;
  for (let i = 1; i < states.length; i++) {
    if (states[i] !== states[i - 1]) transitions++;
  }
  // Expected: shown -> hidden once as it enters overlap, hidden -> shown once after clearing 6 px.
  assert.equal(transitions, 2, `expected at most 2 transitions (hide, reshow), got ${transitions}`);
});

test('anchor stickiness keeps last-used anchor on subsequent frames', () => {
  const layout = createLabelLayout(10);

  // Frame 1: blocker forces id 0 onto BESIDE anchor 1 (left: 152, 194).
  layout.begin(400, 400);
  layout.add(1, 228, 200, 40, 20, 100, ANCHORS.CENTRE); // blocks right anchor [208,248]
  layout.add(0, 200, 200, 40, 12, 10, ANCHORS.BESIDE);
  layout.solve();
  assert.equal(layout.placed(0), true);
  assert.equal(layout.left(0), 152);
  assert.equal(layout.top(0), 194);

  // Frame 2: blocker disappears; id 0 should remain on its last-used left anchor.
  layout.begin(400, 400);
  layout.add(0, 200, 200, 40, 12, 10, ANCHORS.BESIDE);
  layout.solve();
  assert.equal(layout.placed(0), true);
  assert.equal(layout.left(0), 152);
  assert.equal(layout.top(0), 194);
});

test('handles invalid inputs and oversized labels safely', () => {
  const layout = createLabelLayout(4);
  layout.begin(100, 50);
  layout.add(-1, 10, 10, 20, 10, 10, ANCHORS.CENTRE);
  layout.add(4, 10, 10, 20, 10, 10, ANCHORS.CENTRE);
  layout.add(0, NaN, 10, 20, 10, 10, ANCHORS.CENTRE);
  layout.add(1, 50, 25, 0, 10, 10, ANCHORS.CENTRE);
  layout.add(2, 50, 25, 120, 10, 10, ANCHORS.CENTRE); // wider than viewport
  layout.add(3, 50, 25, 20, 10, 10, ANCHORS.CENTRE);
  assert.equal(layout.solve(), 1);
  assert.equal(layout.placed(3), true);
  assert.equal(layout.placed(2), false);
  assert.equal(layout.placed(-1), false);
  assert.equal(layout.placed(4), false);
});
