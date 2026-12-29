// Saved preferences. Storage can be missing, full, blocked or edited by hand: none of
// that may break the app, so every access is guarded and every value is checked.
import { sanitizeSettings } from '../state/settings.js';

export const PREFS_KEY = 'wayfinder.prefs';
export const TIME_MODES = ['lmt', 'utc', 'civil'];
const SOURCES = ['gps', 'ip', 'search', 'manual'];
const SAVE_DELAY_MS = 300;

function location(value) {
  if (!value || !Number.isFinite(value.lat) || !Number.isFinite(value.lon)) return null;
  if (Math.abs(value.lat) > 90 || Math.abs(value.lon) > 180 || !SOURCES.includes(value.source)) return null;
  const label = typeof value.label === 'string' ? value.label.slice(0, 200) : null;
  return { lat: value.lat, lon: value.lon, source: value.source, label };
}

export function parsePrefs(text) {
  let raw = null;
  try {
    raw = JSON.parse(text);
  } catch {
    // Not JSON: treated as nothing saved.
  }
  if (!raw || raw.v !== 1) return { timeMode: null, settings: {}, location: null };
  return {
    timeMode: TIME_MODES.includes(raw.timeMode) ? raw.timeMode : null,
    settings: sanitizeSettings(raw.settings),
    location: location(raw.location),
  };
}

// getStorage is a function because merely reading window.localStorage can throw.
export function createPrefs({ getStorage, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let data;
  try {
    data = parsePrefs(getStorage().getItem(PREFS_KEY));
  } catch {
    data = parsePrefs(null);
  }
  let timer = null;

  function save() {
    timer = null;
    try {
      getStorage().setItem(PREFS_KEY, JSON.stringify({ v: 1, ...data }));
    } catch {
      // Private mode or quota: preferences last for this visit only.
    }
  }

  return {
    load: () => data,
    // Only what the user changed is passed in, so URL and default values are never saved.
    update(patch) {
      data = { ...data, ...patch, settings: { ...data.settings, ...patch.settings } };
      if (timer !== null) clearTimer(timer);
      timer = setTimer(save, SAVE_DELAY_MS);
    },
  };
}
