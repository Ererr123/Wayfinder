// All user-visible times are Local Mean Time (UTC + longitude / 15) at the
// observation longitude: it ignores civil zones and DST and matches the sky.
import {
  lmtFields, lmtToUtcMs, daysInMonth, stepLmtField,
  minuteCarryDelta, clampUtcMs, formatLmtTime,
} from '../astro/time.js';
import { defaultObserver } from '../state/default-observer.js';

const GEOCODER = 'https://nominatim.openstreetmap.org/search?format=json&limit=5&q=';
const IP_LOCATOR = 'https://ipapi.co/json/';

const pad = n => String(n).padStart(2, '0');
const inRange = (value, limit) => Number.isFinite(value) && Math.abs(value) <= limit;

export function initLocationPanel({ store, clock, autoDetect }) {
  const $ = id => document.getElementById(id);
  const addrEl = $('loc-address');
  const gpsBtn = $('loc-gps');
  const latEl = $('loc-lat');
  const lonEl = $('loc-lon');
  const yearEl = $('loc-year');
  const monthEl = $('loc-month');
  const dayEl = $('loc-day');
  const timeEl = $('loc-time');
  const lmtEl = $('loc-lst');
  const header = $('loc-header');
  const body = $('loc-body');
  const toggle = $('loc-toggle');
  const dateTimeInputs = [yearEl, monthEl, dayEl, timeEl];

  let prevTime = '';
  let coordsDirty = false; // typed but not yet applied
  let choices = 0; // bumped by every choice the user makes, so a slow GPS fix can tell it is stale

  function setCollapsed(collapsed) {
    body.hidden = collapsed;
    toggle.textContent = collapsed ? '▸' : '▾';
    toggle.setAttribute('aria-expanded', String(!collapsed));
  }
  header.addEventListener('click', () => setCollapsed(!body.hidden));
  setCollapsed(window.matchMedia('(max-width: 599px)').matches);

  // ── Store -> fields ───────────────────────────────────────────────────────
  function writeFields(utcMs) {
    const f = lmtFields(utcMs, store.get().lon);
    yearEl.value = f.year;
    monthEl.value = pad(f.month);
    dayEl.value = pad(f.day);
    const time = `${pad(f.hour)}:${pad(f.min)}`;
    // Rewriting an identical value would reset a half-typed segment.
    if (timeEl.value !== time) timeEl.value = time;
    prevTime = time;
    for (const el of dateTimeInputs) el.classList.remove('input-error');
  }

  function refreshTime() {
    const utcMs = clock.utcMs();
    lmtEl.textContent = formatLmtTime(lmtFields(utcMs, store.get().lon));
    // A field being edited must never be overwritten by the running clock.
    if (!dateTimeInputs.includes(document.activeElement)) writeFields(utcMs);
  }

  function refreshCoords() {
    if (coordsDirty) return;
    const { lat, lon, locationSource } = store.get();
    const isDefault = locationSource === 'default';
    for (const [el, value] of [[latEl, lat], [lonEl, lon]]) {
      el.placeholder = value.toFixed(4);
      el.value = isDefault ? '' : value.toFixed(4);
      el.classList.remove('input-error');
    }
  }

  store.subscribe(['lat', 'lon', 'locationSource'], refreshCoords);
  store.subscribe(['lon', 'time'], refreshTime);
  setInterval(refreshTime, 1000);

  // ── Location ──────────────────────────────────────────────────────────────
  function setLocation(lat, lon, locationSource) {
    choices++;
    place(lat, lon, locationSource);
  }

  // Automatic fixes come straight here: they must not outrank a GPS request in flight.
  function place(lat, lon, locationSource) {
    coordsDirty = false;
    store.set({ lat, lon, locationSource });
    refreshCoords(); // the store stays silent when nothing changed
  }

  function validateCoords() {
    const lat = parseFloat(latEl.value);
    const lon = parseFloat(lonEl.value);
    latEl.classList.toggle('input-error', latEl.value !== '' && !inRange(lat, 90));
    lonEl.classList.toggle('input-error', lonEl.value !== '' && !inRange(lon, 180));
    return inRange(lat, 90) && inRange(lon, 180);
  }

  for (const el of [latEl, lonEl]) {
    el.addEventListener('input', () => {
      coordsDirty = latEl.value !== '' || lonEl.value !== '';
      choices++;
      validateCoords();
    });
  }

  $('loc-apply').addEventListener('click', () => {
    // Empty fields mean the default observer: only the clock needs resetting.
    if (latEl.value !== '' || lonEl.value !== '') {
      if (!validateCoords()) {
        for (const el of [latEl, lonEl]) if (el.value === '') el.classList.add('input-error');
        return;
      }
      setLocation(parseFloat(latEl.value), parseFloat(lonEl.value), 'manual');
    }
    clock.goLive();
  });

  function gpsIdle(label = 'Use current location') {
    gpsBtn.textContent = label;
    gpsBtn.disabled = false;
  }

  function locate(onPosition, onFail) {
    if (!navigator.geolocation) { gpsIdle('Not supported'); onFail(); return; }
    gpsBtn.textContent = 'Detecting…';
    gpsBtn.disabled = true;
    const asked = choices;
    navigator.geolocation.getCurrentPosition(
      pos => {
        gpsIdle();
        if (choices === asked) onPosition(pos.coords.latitude, pos.coords.longitude);
      },
      () => { gpsIdle('GPS failed'); onFail(); },
      { timeout: 8000, maximumAge: 300000 },
    );
  }

  gpsBtn.addEventListener('click', () => {
    locate((lat, lon) => setLocation(lat, lon, 'gps'), () => {});
  });

  // A late automatic fix must not replace a position the user chose or is typing.
  function applyDetected(lat, lon, source) {
    if (coordsDirty) return;
    if (store.get().locationSource === 'default' && inRange(lat, 90) && inRange(lon, 180)) {
      place(lat, lon, source);
    }
  }

  async function locateByIp() {
    gpsIdle();
    try {
      const response = await fetch(IP_LOCATOR, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) return;
      const data = await response.json();
      applyDetected(Number(data.latitude ?? NaN), Number(data.longitude ?? NaN), 'ip');
    } catch {
      // Offline or blocked: the default sky stays.
    }
  }

  const detect = () => locate((lat, lon) => applyDetected(lat, lon, 'gps'), locateByIp);

  $('loc-reset').addEventListener('click', () => {
    const { lat, lon } = defaultObserver();
    setLocation(lat, lon, 'default');
    clock.goLive();
    detect();
  });

  // ── Geocoder ──────────────────────────────────────────────────────────────
  const drop = document.createElement('div');
  drop.id = 'loc-dropdown';
  document.body.appendChild(drop);

  let debounce = null;
  let request = null;
  let suggestions = [];

  function cancelSearch() {
    clearTimeout(debounce);
    request?.abort();
    request = null;
  }

  function hideDrop() {
    cancelSearch();
    suggestions = [];
    drop.style.display = 'none';
  }

  function positionDrop() {
    const r = addrEl.getBoundingClientRect();
    Object.assign(drop.style, { top: `${r.bottom + 2}px`, left: `${r.left}px`, width: `${r.width}px` });
  }

  function showDrop(rows) {
    drop.replaceChildren(...rows);
    positionDrop();
    drop.style.display = rows.length ? 'block' : 'none';
  }

  function textRow(className, text) {
    const row = document.createElement('div');
    row.className = className;
    row.textContent = text;
    return row;
  }

  function pickSuggestion(item) {
    if (!item) return;
    addrEl.value = '';
    hideDrop();
    setLocation(item.lat, item.lon, 'search');
    clock.goLive();
  }

  async function geocode(query) {
    const controller = new AbortController();
    request = controller;
    try {
      const response = await fetch(GEOCODER + encodeURIComponent(query), {
        headers: { 'Accept-Language': 'en' },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('geocoder');
      const data = await response.json();
      if (controller.signal.aborted) return;
      suggestions = data
        .map(r => ({ label: r.display_name, lat: parseFloat(r.lat), lon: parseFloat(r.lon) }))
        .filter(s => inRange(s.lat, 90) && inRange(s.lon, 180));
      showDrop(suggestions.map(item => {
        const row = textRow('loc-suggestion', item.label);
        // mousedown fires before the field's blur closes the list
        row.addEventListener('mousedown', e => { e.preventDefault(); pickSuggestion(item); });
        return row;
      }));
    } catch {
      if (!controller.signal.aborted) showDrop([textRow('loc-message', 'Search unavailable')]);
    }
  }

  addrEl.addEventListener('input', () => {
    hideDrop(); // also stops Enter from picking a result for older text
    const query = addrEl.value.trim();
    if (query.length >= 2) debounce = setTimeout(() => geocode(query), 350);
  });
  addrEl.addEventListener('keydown', e => {
    if (e.key === 'Escape') hideDrop();
    else if (e.key === 'Enter') { e.preventDefault(); pickSuggestion(suggestions[0]); }
  });
  addrEl.addEventListener('blur', hideDrop);
  window.addEventListener('resize', () => { if (drop.style.display === 'block') positionDrop(); });

  // ── Date and time editing ─────────────────────────────────────────────────
  function clampDateFields() {
    const clamp = (el, min, max) => {
      const value = parseInt(el.value, 10);
      const next = Number.isNaN(value) ? min : Math.min(max, Math.max(min, value));
      if (next !== value) el.value = el === yearEl ? next : pad(next);
      return next;
    };
    const year = clamp(yearEl, 1, 3000);
    const month = clamp(monthEl, 1, 12);
    const day = clamp(dayEl, 1, daysInMonth(year, month));
    return [year, month, day];
  }

  // The instant shown by the date fields plus an HH:MM string.
  function fieldsUtcMs(time) {
    const [hour, min] = (time || '00:00').split(':').map(Number);
    return lmtToUtcMs(...clampDateFields(), hour, min, store.get().lon);
  }

  // Editing freezes the clock at the chosen instant.
  function commit(utcMs) {
    const clamped = clampUtcMs(utcMs, store.get().lon);
    writeFields(clamped);
    clock.setUtc(clamped, 0);
  }

  for (const [el, field] of [[yearEl, 'year'], [monthEl, 'month'], [dayEl, 'day']]) {
    el.addEventListener('keydown', e => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      if (el.value === '') writeFields(clock.utcMs());
      const dir = e.key === 'ArrowUp' ? 1 : -1;
      commit(stepLmtField(fieldsUtcMs(timeEl.value), store.get().lon, field, dir));
    });
    el.addEventListener('change', () => {
      // An emptied field means "never mind", not year 1.
      if (el.value === '') writeFields(clock.utcMs());
      else commit(fieldsUtcMs(timeEl.value));
    });
  }

  // Only an arrow step carries. A typed or picked time means exactly what it says.
  let arrowStep = false;
  timeEl.addEventListener('keydown', e => {
    // Alt+Down opens the browser's picker instead of stepping.
    arrowStep = !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown');
  });

  timeEl.addEventListener('input', () => {
    const carry = arrowStep && prevTime;
    arrowStep = false;
    const next = timeEl.value;
    if (!next) return; // a segment is still blank
    // Carry from the previous value so 10:59 -> 10:00 by arrow reads as 11:00.
    commit(carry
      ? fieldsUtcMs(prevTime) + minuteCarryDelta(prevTime, next) * 60000
      : fieldsUtcMs(next));
  });

  refreshCoords();
  refreshTime();
  if (autoDetect) detect();
}
