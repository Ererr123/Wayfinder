// Shared DOM label layer driven by label-layout.js.
// Lazily creates plain <div> elements (capped per frame), batches layout reads,
// and fades newly shown labels in while hiding culled ones immediately.

import { applyMat3, worldToAzAlt } from '../astro/frames.js';
import { sampleHorizon } from './horizon-profile.js';
import { ANCHORS, createLabelLayout } from './label-layout.js';

const MAX_NEW_PER_FRAME = 20; // cap lazy DOM creation + measurement to avoid frame stalls
const MAX_CACHE_ENTRIES = 500;
const FADE_MS = 120;
const HORIZON_MARGIN_DEG = 1;

function applyDataAttrs(el, attrs) {
  if (!attrs) return;
  for (const key in attrs) {
    el.dataset[key] = attrs[key];
  }
}

export function createLabelLayer(root) {
  const entries = [];
  const allSlots = []; // every slot that owns a live DOM element
  const activeSlots = []; // candidates for the current update pass
  const measureQueue = []; // uncached slots needing a batched bounding-box read
  const sizeCache = new Map();

  let layout = createLabelLayout(60);
  let nextSlotId = 0;
  let lastPixelRatio = -1;
  let frameStamp = 0;

  // Reusable scratch buffers keep steady-state update() free of allocations.
  const vecScratch = new Float64Array(3);
  const worldScratch = new Float64Array(3);
  const azAltScratch = new Float64Array(2);
  const screenScratch = { x: 0, y: 0, onScreen: false };

  function ensureLayoutCapacity(minCap) {
    if (minCap > layoutCap) {
      layoutCap = Math.max(60, minCap);
      layout = createLabelLayout(layoutCap);
    }
  }
  let layoutCap = 60;

  function makeSlot(entry, index) {
    return {
      id: nextSlotId++,
      entry,
      index,
      el: null,
      text: '',
      cacheKey: '',
      version: 0,
      hasVersion: false,
      visible: false,
      fade: 0,
      seenStamp: 0,
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      weight: 0,
      priority: 0,
      placedLeft: 0,
      placedTop: 0,
      lastX: NaN,
      lastY: NaN,
      lastOpacity: -1,
      lastDisplay: 'none',
      lastVisibility: '',
    };
  }

  function cacheSize(key, width, height) {
    if (sizeCache.size >= MAX_CACHE_ENTRIES && !sizeCache.has(key)) {
      // Map iterates in insertion order, giving O(1) FIFO eviction.
      sizeCache.delete(sizeCache.keys().next().value);
    }
    sizeCache.set(key, { width, height });
  }

  function hideSlot(slot) {
    slot.visible = false;
    slot.fade = 0;
    const el = slot.el;
    if (!el) return;
    if (slot.lastDisplay !== 'none') {
      el.style.display = 'none';
      slot.lastDisplay = 'none';
    }
    if (slot.lastVisibility !== '') {
      el.style.visibility = '';
      slot.lastVisibility = '';
    }
    if (slot.lastOpacity !== 0) {
      el.style.opacity = '0';
      slot.lastOpacity = 0;
    }
  }

  function ensureSlots(entry) {
    const needed = entry.set.count | 0;
    if (needed <= entry.slots.length) return;
    const start = entry.slots.length;
    for (let i = start; i < needed; i++) {
      entry.slots.push(makeSlot(entry, i));
    }
    ensureLayoutCapacity(nextSlotId);
  }

  return {
    addSet(set) {
      const entry = {
        set,
        kind: set.kind,
        frame: set.frame === 'world' ? 'world' : 'eqj',
        anchors: set.anchors === ANCHORS.BESIDE ? ANCHORS.BESIDE : ANCHORS.CENTRE,
        className: set.className || '',
        slots: [],
      };
      entries.push(entry);
      ensureSlots(entry);
    },

    update(projector, view, dtMs = 0) {
      const width = view?.width || 0;
      const height = view?.height || 0;
      const pixelRatio = view?.pixelRatio || 1;
      const profile = view?.profile || null;
      const reducedMotion = Boolean(view?.reducedMotion);
      const eqjToWorld = projector?.eqjToWorld || null;

      if (lastPixelRatio !== pixelRatio) {
        sizeCache.clear();
        lastPixelRatio = pixelRatio;
      }

      frameStamp++;
      activeSlots.length = 0;
      measureQueue.length = 0;
      let createdThisFrame = 0;
      let deferred = 0;

      // Pass 1: filter visible candidates and stage DOM writes before any layout reads.
      for (let e = 0; e < entries.length; e++) {
        const entry = entries[e];
        const set = entry.set;
        if (set.begin) set.begin(projector, view);
        ensureSlots(entry);

        const count = set.count | 0;
        const isWorld = entry.frame === 'world';
        const project = isWorld ? projector.world : projector.eqj;
        if (!project) continue;

        const fixedPriority = typeof set.priority === 'function' ? NaN : set.priority;
        const priorityFn = typeof set.priority === 'function' ? set.priority : null;

        for (let i = 0; i < count; i++) {
          const weight = set.weight(i, view);
          if (!(weight > 0)) continue;

          const pos = set.position(i, vecScratch);
          if (!pos) continue;

          // Sky sets (EQJ) stay clear of the horizon (or mathematical horizon when landscape is off).
          if (!isWorld && eqjToWorld) {
            applyMat3(eqjToWorld, pos, worldScratch);
            worldToAzAlt(worldScratch, azAltScratch);
            const floor = profile ? sampleHorizon(profile, azAltScratch[0]) : 0;
            if (azAltScratch[1] < floor + HORIZON_MARGIN_DEG) {
              continue;
            }
          }

          project(pos, screenScratch);
          if (!screenScratch.onScreen) continue;

          const slot = entry.slots[i];
          if (!slot.el) {
            if (createdThisFrame >= MAX_NEW_PER_FRAME) {
              deferred++;
              continue;
            }
            const text = String(set.text(i));
            const el = document.createElement('div');
            if (entry.className) el.className = entry.className;
            el.setAttribute('aria-hidden', 'true');
            el.style.position = 'absolute';
            el.style.left = '0px';
            el.style.top = '0px';
            el.style.pointerEvents = 'none';
            el.style.whiteSpace = 'nowrap';
            el.style.opacity = '0';
            el.style.display = 'none';
            el.textContent = text;
            if (set.dataAttr) applyDataAttrs(el, set.dataAttr(i));
            root.appendChild(el);

            slot.el = el;
            slot.text = text;
            slot.cacheKey = `${entry.className}\0${text}`;
            slot.hasVersion = typeof set.version === 'function';
            slot.version = slot.hasVersion ? set.version(i) : 0;
            slot.lastDisplay = 'none';
            slot.lastOpacity = 0;
            allSlots.push(slot);
            createdThisFrame++;
          } else if (slot.hasVersion) {
            const ver = set.version(i);
            if (ver !== slot.version) {
              const text = String(set.text(i));
              slot.version = ver;
              if (text !== slot.text) {
                slot.text = text;
                slot.cacheKey = `${entry.className}\0${text}`;
                slot.el.textContent = text;
              }
              if (set.dataAttr) applyDataAttrs(slot.el, set.dataAttr(i));
            }
          }

          slot.seenStamp = frameStamp;
          slot.x = screenScratch.x;
          slot.y = screenScratch.y;
          slot.weight = weight > 1 ? 1 : weight;
          slot.priority = priorityFn ? priorityFn(i) : fixedPriority;

          const cached = sizeCache.get(slot.cacheKey);
          if (cached) {
            slot.w = cached.width;
            slot.h = cached.height;
          } else {
            // Expose invisibly so Pass 2 can measure all uncached labels in one layout flush.
            const el = slot.el;
            if (slot.lastVisibility !== 'hidden') {
              el.style.visibility = 'hidden';
              slot.lastVisibility = 'hidden';
            }
            if (slot.lastDisplay !== '') {
              el.style.display = '';
              slot.lastDisplay = '';
            }
            slot.w = 0;
            slot.h = 0;
            measureQueue.push(slot);
          }

          activeSlots.push(slot);
        }
      }

      // Pass 2: batched DOM reads for newly created or uncached labels.
      for (let i = 0; i < measureQueue.length; i++) {
        const slot = measureQueue[i];
        const rect = slot.el.getBoundingClientRect();
        slot.w = rect.width;
        slot.h = rect.height;
        if (rect.width > 0 && rect.height > 0) {
          cacheSize(slot.cacheKey, rect.width, rect.height);
        }
      }

      // Pass 3: collision-free placement.
      layout.begin(width, height);
      for (let i = 0; i < activeSlots.length; i++) {
        const slot = activeSlots[i];
        if (slot.w <= 0 || slot.h <= 0) continue;
        layout.add(slot.id, slot.x, slot.y, slot.w, slot.h, slot.priority, slot.entry.anchors);
      }
      layout.solve();

      // Pass 4: hide stale/culled/colliding slots immediately and update placed ones.
      const fadeStep = dtMs > 0 ? dtMs / FADE_MS : 0;
      for (let i = 0; i < allSlots.length; i++) {
        const slot = allSlots[i];
        if (slot.seenStamp !== frameStamp || !layout.placed(slot.id)) {
          hideSlot(slot);
          continue;
        }

        const left = layout.left(slot.id);
        const top = layout.top(slot.id);
        slot.placedLeft = left;
        slot.placedTop = top;

        if (!slot.visible) {
          slot.visible = true;
          slot.fade = reducedMotion ? 1 : 0;
        }
        slot.fade = reducedMotion ? 1 : Math.min(1, slot.fade + fadeStep);
        const opacity = slot.fade * slot.weight;

        const el = slot.el;
        if (slot.lastVisibility !== '') {
          el.style.visibility = '';
          slot.lastVisibility = '';
        }
        if (slot.lastDisplay !== '') {
          el.style.display = '';
          slot.lastDisplay = '';
        }
        if (left !== slot.lastX || top !== slot.lastY) {
          el.style.transform = `translate(${left}px, ${top}px)`;
          slot.lastX = left;
          slot.lastY = top;
        }
        if (opacity !== slot.lastOpacity) {
          el.style.opacity = String(opacity);
          slot.lastOpacity = opacity;
        }
      }
      return deferred > 0;
    },

    boxes() {
      const out = [];
      for (let i = 0; i < allSlots.length; i++) {
        const slot = allSlots[i];
        if (!slot.visible) continue;
        out.push({
          kind: slot.entry.kind,
          text: slot.text,
          left: slot.placedLeft,
          top: slot.placedTop,
          width: slot.w,
          height: slot.h,
        });
      }
      return out;
    },

    clear() {
      for (let i = 0; i < allSlots.length; i++) {
        hideSlot(allSlots[i]);
      }
      // Reset layout hysteresis so the next visible frame treats all labels as fresh.
      layout.begin(0, 0);
      layout.solve();
    },

    dispose() {
      for (let i = 0; i < allSlots.length; i++) {
        const slot = allSlots[i];
        slot.el?.remove();
        slot.el = null;
      }
      allSlots.length = 0;
      sizeCache.clear();
      layout.begin(0, 0);
      layout.solve();
    },
  };
}
