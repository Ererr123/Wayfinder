// Sky display settings. Pure; store.settings is replaced on change, never mutated.
import { EYEPIECE_IDS } from '../ui/eyepiece.js';

export const DEFAULT_SETTINGS = Object.freeze({
  bortle: 3,
  atmosphere: true,
  stars: true,
  milkyWay: true,
  bloom: true,
  landscape: true,
  lines: true,
  constellationNames: true,
  boundaries: false,
  equator: false,
  ecliptic: false,
  meridian: false,
  gridEquatorial: false,
  gridHorizontal: false,
  gridGalactic: false,
  objectNames: true,
  twinkle: true,
  deepSky: true,
  deepSkyOutlines: false,
  compactObjects: false,
  meteors: true,
  satellites: true,
  magnitudeLimit: null, // null = automatic, else 1..8.5, an extra cap
  nightVision: false,
  enlargeBodies: false,
  eyepiece: 'off',
});

const isBoolean = (v) => typeof v === 'boolean';
const VALID = {
  bortle: (v) => Number.isInteger(v) && v >= 1 && v <= 9,
  magnitudeLimit: (v) => v === null || (Number.isFinite(v) && v >= 1 && v <= 8.5),
  eyepiece: (v) => typeof v === 'string' && EYEPIECE_IDS.has(v),
};

export function sanitizeSettings(partial) {
  const out = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (!partial || !Object.hasOwn(partial, key)) continue;
    if ((VALID[key] ?? isBoolean)(partial[key])) out[key] = partial[key];
  }
  return out;
}

export function updateSettings(store, patch) {
  const current = store.get().settings ?? DEFAULT_SETTINGS;
  const next = sanitizeSettings(patch);
  // No notification for a no-op, so subscribers that write back cannot loop.
  if (Object.keys(next).every((key) => Object.is(current[key], next[key]))) return;
  store.set({ settings: { ...current, ...next } });
}
