// Local custom pins as an object source. Backed by localStorage with an in-memory fallback.
import { raDecToVec } from '../astro/frames.js';
import { normalize } from '../data/designation.js';
import { fuzzyScore } from '../data/fuzzy.js';

export const PIN_STORAGE_KEY = 'wayfinder.pins.v1';
export const MAX_PINS = 200;
export const MAX_NAME_LEN = 60;
export const MAX_NOTE_LEN = 280;
export const IAU_NOTICE = 'Official star names are assigned only by the IAU. Custom and commercial registry names are stored locally on this device.';

const MAX_IMPORT_BYTES = 1024 * 1024;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_KIND = /^[A-Za-z0-9_-]{1,32}$/;
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

let idCounter = 0;

function defaultId() {
  idCounter = (idCounter + 1) % 46656;
  const rand = Math.floor(Math.random() * 1679616).toString(36);
  return `p-${Date.now().toString(36)}-${idCounter.toString(36)}${rand}`;
}

function cleanText(value, maxLen) {
  return value.replace(CONTROL_CHARS, '').trim().slice(0, maxLen);
}

function sanitizePin(raw, { generateId, now, allowNewId = false }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  if (typeof raw.name !== 'string') return null;
  const name = cleanText(raw.name, MAX_NAME_LEN);
  if (!name) return null;

  let note = '';
  if (raw.note !== null && raw.note !== undefined) {
    if (typeof raw.note !== 'string') return null;
    note = cleanText(raw.note, MAX_NOTE_LEN);
  }

  if (typeof raw.raHours !== 'number' || !Number.isFinite(raw.raHours)) return null;
  if (typeof raw.decDeg !== 'number' || !Number.isFinite(raw.decDeg)) return null;
  const raHours = raw.raHours === 0 ? 0 : raw.raHours;
  const decDeg = raw.decDeg === 0 ? 0 : raw.decDeg;
  if (raHours < 0 || raHours >= 24) return null;
  if (decDeg < -90 || decDeg > 90) return null;

  let id = null;
  if (raw.id !== null && raw.id !== undefined && raw.id !== '') {
    if (typeof raw.id !== 'string') return null;
    const trimmed = raw.id.trim();
    if (!SAFE_ID.test(trimmed)) return null;
    id = trimmed;
  } else if (allowNewId) {
    id = generateId();
  } else {
    return null;
  }

  let refKind = null;
  let refId = null;
  if (raw.refKind !== null && raw.refKind !== undefined && raw.refKind !== '') {
    if (typeof raw.refKind !== 'string') return null;
    const trimmedKind = raw.refKind.trim();
    if (!SAFE_KIND.test(trimmedKind) || trimmedKind === 'pin') return null;
    refKind = trimmedKind;
    if (typeof raw.refId === 'string') {
      const trimmedRef = cleanText(raw.refId, 128);
      refId = trimmedRef || null;
    } else if (typeof raw.refId === 'number' && Number.isFinite(raw.refId)) {
      refId = raw.refId;
    } else if (raw.refId !== null && raw.refId !== undefined) {
      return null;
    }
    if (refId === null) refKind = null;
  }

  const createdAt = (typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) && raw.createdAt >= 0)
    ? Math.floor(raw.createdAt)
    : now();

  const vec = raDecToVec(raHours, decDeg, [0, 0, 0]);
  return { id, name, note, raHours, decDeg, vec, refKind, refId, createdAt };
}

function clonePin(pin) {
  return { ...pin, vec: [pin.vec[0], pin.vec[1], pin.vec[2]] };
}

function scoreField(query, text) {
  if (!text) return null;
  if (text === query) return 1;
  if (text.startsWith(query)) return 0.95;
  if (text.includes(` ${query}`)) return 0.84;
  if (text.includes(query)) return 0.74;
  const close = fuzzyScore(query, text);
  if (close !== null) return 0.7 * close;
  if (query.length >= 4 && text.includes(' ')) {
    let best = null;
    for (const word of text.split(' ')) {
      const w = fuzzyScore(query, word);
      if (w !== null) {
        const s = 0.65 * w;
        if (best === null || s > best) best = s;
      }
    }
    return best;
  }
  return null;
}

export function createPinSource({
  getStorage = () => window.localStorage,
  resolveConstellation = null,
  resolvePosition = null,
  resolveRefLabel = null,
  now = () => Date.now(),
  makeId = defaultId,
} = {}) {
  let memoryFallback = false;
  let pins = [];
  const byId = new Map();
  const listeners = new Set();

  function safeGetStorage() {
    if (memoryFallback) return null;
    try {
      const storage = getStorage();
      if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
        memoryFallback = true;
        return null;
      }
      return storage;
    } catch {
      memoryFallback = true;
      return null;
    }
  }

  function load() {
    const storage = safeGetStorage();
    if (!storage) return;
    let raw = null;
    try {
      raw = storage.getItem(PIN_STORAGE_KEY);
    } catch {
      memoryFallback = true;
      return;
    }
    if (!raw) return;
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.pins) ? parsed.pins : []);
    for (const item of items) {
      if (pins.length >= MAX_PINS) break;
      const pin = sanitizePin(item, { generateId: makeId, now, allowNewId: false });
      if (!pin || byId.has(pin.id)) continue;
      pins.push(pin);
      byId.set(pin.id, pin);
    }
  }

  function save() {
    const storage = safeGetStorage();
    if (!storage) return;
    try {
      storage.setItem(PIN_STORAGE_KEY, JSON.stringify({ version: 1, pins }));
    } catch {
      // Transient quota error: skip persistence for this write without locking out future saves.
    }
  }

  function emit() {
    const snapshot = pins.map(clonePin);
    for (const fn of listeners) {
      try { fn(snapshot); } catch { /* listener errors must not break state updates */ }
    }
  }

  function refLabelOf(pin) {
    if (!pin.refKind || pin.refId === null || pin.refId === undefined) return null;
    const resolved = resolveRefLabel?.(pin.refKind, pin.refId);
    return resolved || `${pin.refKind}:${pin.refId}`;
  }

  load();

  return {
    kind: 'pin',
    marker: true,

    has: (id) => byId.has(id),

    // Called every frame when a pin is selected; allocates nothing.
    position(id, out) {
      const pin = byId.get(id);
      if (!pin) return null;
      if (resolvePosition && pin.refKind && pin.refId !== null && pin.refId !== undefined) {
        const resolved = resolvePosition(pin.refKind, pin.refId, out);
        if (resolved) return resolved;
      }
      out[0] = pin.vec[0];
      out[1] = pin.vec[1];
      out[2] = pin.vec[2];
      return out;
    },

    title(id) {
      const pin = byId.get(id);
      if (!pin) return null;
      const subtitle = pin.note || 'Local pin';
      return { name: pin.name, subtitle, also: [subtitle] };
    },

    constellation(id) {
      const pin = byId.get(id);
      if (!pin || !resolveConstellation) return null;
      return resolveConstellation(pin) ?? null;
    },

    framingFov: () => 4,

    notice(id) {
      return byId.has(id) ? IAU_NOTICE : null;
    },

    rows(id) {
      const pin = byId.get(id);
      if (!pin) return [];
      const row = (label, value) => ({ label, type: 'text', value, note: null });
      return [
        row('Saved as', pin.name),
        row('Note', pin.note || null),
        row('Linked target', refLabelOf(pin)),
      ];
    },

    describe(id) {
      const pin = byId.get(id);
      if (!pin) return null;
      return {
        object: [
          ['Saved as', pin.name],
          ['Note', pin.note || null],
          ['Linked target', refLabelOf(pin)],
        ],
        notice: IAU_NOTICE,
      };
    },

    search(query, limit = 8) {
      const q = normalize(query);
      if (!q) return [];
      const hits = [];
      for (const pin of pins) {
        const nameScore = scoreField(q, normalize(pin.name));
        const noteRaw = pin.note ? scoreField(q, normalize(pin.note)) : null;
        const noteScore = noteRaw === null ? null : 0.72 * noteRaw;
        const score = nameScore === null
          ? noteScore
          : (noteScore === null ? nameScore : Math.max(nameScore, noteScore));
        if (score !== null) {
          hits.push({
            kind: 'pin',
            id: pin.id,
            label: pin.name,
            detail: pin.note || 'Local pin',
            score,
          });
        }
      }
      return hits.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)).slice(0, limit);
    },

    list: () => pins.map(clonePin),

    add(input) {
      if (pins.length >= MAX_PINS) throw new Error(`Maximum of ${MAX_PINS} local pins reached.`);
      const pin = sanitizePin(input, { generateId: makeId, now, allowNewId: true });
      if (!pin) throw new Error('Invalid pin data.');
      if (byId.has(pin.id)) throw new Error('A pin with this ID already exists.');
      pins.push(pin);
      byId.set(pin.id, pin);
      save();
      emit();
      return clonePin(pin);
    },

    update(id, patch) {
      const existing = byId.get(id);
      if (!existing || !patch || typeof patch !== 'object') return null;
      const merged = {
        ...existing,
        ...patch,
        id: existing.id,
        createdAt: existing.createdAt,
      };
      const updated = sanitizePin(merged, { generateId: makeId, now, allowNewId: false });
      if (!updated) return null;
      const idx = pins.findIndex((p) => p.id === id);
      if (idx < 0) return null;
      pins[idx] = updated;
      byId.set(id, updated);
      save();
      emit();
      return clonePin(updated);
    },

    remove(id) {
      if (!byId.has(id)) return false;
      byId.delete(id);
      pins = pins.filter((p) => p.id !== id);
      save();
      emit();
      return true;
    },

    exportJson() {
      return JSON.stringify({
        version: 1,
        exportedAt: new Date(now()).toISOString(),
        pins: pins.map(clonePin),
      }, null, 2);
    },

    importJson(jsonText) {
      if (typeof jsonText !== 'string' || jsonText.length > MAX_IMPORT_BYTES) {
        return { added: 0, skipped: 0, error: 'File is not a valid pin export.' };
      }
      let parsed = null;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        return { added: 0, skipped: 0, error: 'Could not parse JSON file.' };
      }
      let items = null;
      if (Array.isArray(parsed)) items = parsed;
      else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.pins)) items = parsed.pins;
      if (!items) {
        return { added: 0, skipped: 0, error: 'Expected a JSON list of pins.' };
      }

      let added = 0;
      let skipped = 0;
      for (const item of items) {
        if (pins.length >= MAX_PINS) {
          skipped++;
          continue;
        }
        const pin = sanitizePin(item, { generateId: makeId, now, allowNewId: true });
        if (!pin || byId.has(pin.id)) {
          skipped++;
          continue;
        }
        pins.push(pin);
        byId.set(pin.id, pin);
        added++;
      }

      if (added > 0) {
        save();
        emit();
      }
      return { added, skipped };
    },

    onChange(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
