// Pure screen-space label placement with hysteresis and zero per-frame allocations.
// Uses only preallocated typed arrays so update/solve never creates GC pressure.

export const ANCHORS = Object.freeze({ CENTRE: 0, BESIDE: 1 });

const CLEARANCE_PX = 6; // new labels need breathing room so they do not flicker at edges
const CENTRE_OFFSET_PX = 14;
const BESIDE_GAP_PX = 8;

export function createLabelLayout(capacity = 60) {
  const cap = Math.max(1, capacity | 0);

  // Per-id input buffers.
  const inX = new Float32Array(cap);
  const inY = new Float32Array(cap);
  const inW = new Float32Array(cap);
  const inH = new Float32Array(cap);
  const prio = new Float32Array(cap); // fractional priorities (e.g. 30 - mag)
  const inAnchors = new Uint8Array(cap);
  const added = new Uint8Array(cap);

  // Cross-frame hysteresis buffers keyed by id.
  const prevShown = new Uint8Array(cap);
  const currShown = new Uint8Array(cap);
  const prevAnchor = new Uint8Array(cap);
  const currAnchor = new Uint8Array(cap);
  const prevAnchorMode = new Uint8Array(cap);
  const currAnchorMode = new Uint8Array(cap);

  // Per-id output coordinates (top-left corner in CSS px).
  const outLeft = new Float32Array(cap);
  const outTop = new Float32Array(cap);

  // Active id list sorted in-place each solve, and accepted AABBs for overlap checks.
  const order = new Int32Array(cap);
  const accLeft = new Float32Array(cap);
  const accTop = new Float32Array(cap);
  const accRight = new Float32Array(cap);
  const accBottom = new Float32Array(cap);

  let viewW = 0;
  let viewH = 0;
  let itemCount = 0;
  let placedCount = 0;

  // Priority descending; equal priority favours labels shown last frame, then lower id.
  function comesBefore(a, b) {
    const pa = prio[a];
    const pb = prio[b];
    if (pa !== pb) return pa > pb;
    const sa = prevShown[a];
    const sb = prevShown[b];
    if (sa !== sb) return sa > sb;
    return a < b;
  }

  return {
    begin(width, height) {
      prevShown.set(currShown);
      prevAnchor.set(currAnchor);
      prevAnchorMode.set(currAnchorMode);
      currShown.fill(0);
      added.fill(0);
      viewW = Number.isFinite(width) && width > 0 ? width : 0;
      viewH = Number.isFinite(height) && height > 0 ? height : 0;
      itemCount = 0;
      placedCount = 0;
    },

    add(id, x, y, w, h, priority, anchors) {
      if (id < 0 || id >= cap || added[id] === 1) return;
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(w) ||
        !Number.isFinite(h) ||
        !Number.isFinite(priority) ||
        w <= 0 ||
        h <= 0
      ) {
        return;
      }
      added[id] = 1;
      inX[id] = x;
      inY[id] = y;
      inW[id] = w;
      inH[id] = h;
      prio[id] = priority;
      inAnchors[id] = anchors === ANCHORS.BESIDE ? ANCHORS.BESIDE : ANCHORS.CENTRE;
      order[itemCount++] = id;
    },

    solve() {
      placedCount = 0;
      if (itemCount === 0 || viewW <= 0 || viewH <= 0) return 0;

      // In-place Shell sort (Knuth sequence) avoids typed-array subarray/closure allocations.
      let gap = 1;
      while (gap < itemCount / 3) gap = gap * 3 + 1;
      while (gap >= 1) {
        for (let i = gap; i < itemCount; i++) {
          const id = order[i];
          let j = i;
          while (j >= gap && comesBefore(id, order[j - gap])) {
            order[j] = order[j - gap];
            j -= gap;
          }
          order[j] = id;
        }
        gap = (gap - 1) / 3;
      }

      for (let i = 0; i < itemCount; i++) {
        const id = order[i];
        const x = inX[id];
        const y = inY[id];
        const w = inW[id];
        const h = inH[id];
        const mode = inAnchors[id];
        const anchorCount = mode === ANCHORS.BESIDE ? 4 : 3;
        const wasShown = prevShown[id] === 1;
        // Try the previously accepted anchor first so boxes do not jump across the point.
        const startAnchor = wasShown && prevAnchorMode[id] === mode
          ? prevAnchor[id] % anchorCount
          : 0;
        const pad = wasShown ? 0 : CLEARANCE_PX;

        for (let k = 0; k < anchorCount; k++) {
          const a = (startAnchor + k) % anchorCount;
          let bl;
          let bt;
          if (mode === ANCHORS.BESIDE) {
            if (a === 0) {
              bl = x + BESIDE_GAP_PX;
              bt = y - h * 0.5;
            } else if (a === 1) {
              bl = x - BESIDE_GAP_PX - w;
              bt = y - h * 0.5;
            } else if (a === 2) {
              bl = x - w * 0.5;
              bt = y - BESIDE_GAP_PX - h;
            } else {
              bl = x - w * 0.5;
              bt = y + BESIDE_GAP_PX;
            }
          } else {
            bl = x - w * 0.5;
            if (a === 0) {
              bt = y - h * 0.5;
            } else if (a === 1) {
              bt = y - CENTRE_OFFSET_PX - h * 0.5;
            } else {
              bt = y + CENTRE_OFFSET_PX - h * 0.5;
            }
          }

          // Round to float32 before testing so returned left/top match the validated box exactly.
          const sl = Math.fround(bl);
          const st = Math.fround(bt);
          const sr = Math.fround(sl + w);
          const sb = Math.fround(st + h);

          if (sl < 0 || st < 0 || sr > viewW || sb > viewH) continue;

          let overlaps = false;
          for (let j = 0; j < placedCount; j++) {
            if (
              sl < accRight[j] + pad &&
              sr + pad > accLeft[j] &&
              st < accBottom[j] + pad &&
              sb + pad > accTop[j]
            ) {
              overlaps = true;
              break;
            }
          }
          if (overlaps) continue;

          outLeft[id] = sl;
          outTop[id] = st;
          currShown[id] = 1;
          currAnchor[id] = a;
          currAnchorMode[id] = mode;
          accLeft[placedCount] = sl;
          accTop[placedCount] = st;
          accRight[placedCount] = sr;
          accBottom[placedCount] = sb;
          placedCount++;
          break;
        }
      }

      return placedCount;
    },

    placed(id) {
      return id >= 0 && id < cap && currShown[id] === 1;
    },

    left(id) {
      return id >= 0 && id < cap ? outLeft[id] : 0;
    },

    top(id) {
      return id >= 0 && id < cap ? outTop[id] : 0;
    },
  };
}
