import { calcLST } from './sidereal.js';
import { julianDate } from './astro.js';

// ── Local Mean Time helpers ────────────────────────────────────────────────
// All user-visible times are Local Mean Time (LMT) at the observation longitude.
// LMT = UTC + longitude_deg / 15  (ignores civil timezone/DST; matches the sky).

function lmtOf(utcDate, lon_deg) {
  const ms  = utcDate.getTime() + Math.round(lon_deg * 4) * 60000;
  const tmp = new Date(ms);
  return {
    year:  tmp.getUTCFullYear(),
    month: tmp.getUTCMonth() + 1,
    day:   tmp.getUTCDate(),
    hour:  tmp.getUTCHours(),
    min:   tmp.getUTCMinutes(),
    sec:   tmp.getUTCSeconds(),
  };
}

// Build a UTC Date from a displayed LMT date+time at the given longitude.
// Handles day roll-over when LMT offset pushes past midnight.
function lmtToUTCDate(y, mo, dy, lmt_h, lmt_m, lon_deg) {
  const lon_offset_min = Math.round(lon_deg * 4); // lon/15 * 60
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo, dy);
  dt.setUTCHours(0, lmt_h * 60 + lmt_m - lon_offset_min, 0, 0);
  return dt;
}

function fmt12h(h, m, s) {
  const ap = h >= 12 ? 'PM' : 'AM';
  const hh = h % 12 || 12;
  return `${hh}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')} ${ap}`;
}

export function initLocationPanel(onOrient) {

  const addrEl  = document.getElementById('loc-address');
  const gpsBtn  = document.getElementById('loc-gps');
  const latEl   = document.getElementById('loc-lat');
  const lonEl   = document.getElementById('loc-lon');
  const yearEl  = document.getElementById('loc-year');
  const monthEl = document.getElementById('loc-month');
  const dayEl   = document.getElementById('loc-day');
  const timeEl  = document.getElementById('loc-time');
  const applyEl = document.getElementById('loc-apply');
  const lstEl   = document.getElementById('loc-lst');
  const lstRow  = document.getElementById('loc-lst-row');
  const header  = document.getElementById('loc-header');
  const body    = document.getElementById('loc-body');

  let clockInterval = null;
  let debounceTimer = null;
  let suggestions   = [];
  let collapsed     = false;
  let savedLat      = null;
  let savedLon      = null;
  let _prevTime     = '';

  // ── Date/time display helpers ─────────────────────────────────────────────
  // All display/input uses LMT at savedLon. Falls back to UTC if no location.

  function effectiveLon() { return savedLon !== null ? savedLon : 0; }

  function writeDate(utcDate) {
    const lmt = lmtOf(utcDate, effectiveLon());
    yearEl.value  = lmt.year;
    monthEl.value = String(lmt.month).padStart(2, '0');
    dayEl.value   = String(lmt.day).padStart(2, '0');
  }

  function writeTime(utcDate) {
    const lmt = lmtOf(utcDate, effectiveLon());
    const val = `${String(lmt.hour).padStart(2,'0')}:${String(lmt.min).padStart(2,'0')}`;
    timeEl.value = val;
    _prevTime = val;
  }

  // Read displayed fields as LMT → return a UTC Date.
  function selectedDate() {
    const y  = parseInt(yearEl.value)  || new Date().getUTCFullYear();
    const mo = (parseInt(monthEl.value) || 1) - 1;
    const dy = parseInt(dayEl.value)   || 1;
    const [th, tm] = (timeEl.value || '00:00').split(':').map(Number);
    return lmtToUTCDate(y, mo, dy, th, tm, effectiveLon());
  }

  // ── Collapse ──────────────────────────────────────────────────────────────
  header.addEventListener('click', () => {
    collapsed = !collapsed;
    body.style.display = collapsed ? 'none' : 'flex';
    document.getElementById('loc-toggle').textContent = collapsed ? '▸' : '▾';
  });

  // ── Dropdown ──────────────────────────────────────────────────────────────
  const drop = document.createElement('div');
  drop.id    = 'loc-dropdown';
  document.body.appendChild(drop);

  function positionDrop() {
    const r = addrEl.getBoundingClientRect();
    Object.assign(drop.style, { position:'fixed', top: r.bottom+2+'px', left: r.left+'px', width: r.width+'px' });
  }
  function renderDrop() {
    drop.innerHTML = '';
    if (!suggestions.length) { drop.style.display = 'none'; return; }
    suggestions.forEach((s, i) => {
      const row = document.createElement('div');
      row.className   = 'loc-suggestion';
      row.textContent = s.label;
      row.addEventListener('mousedown', e => { e.preventDefault(); pickSuggestion(i); });
      drop.appendChild(row);
    });
    positionDrop();
    drop.style.display = 'block';
  }
  function hideDrop() { drop.style.display = 'none'; suggestions = []; }
  function pickSuggestion(i) {
    const item = suggestions[i];
    if (!item) return;
    addrEl.value = '';
    hideDrop();
    applyLatLon(item.lat, item.lon);
  }

  async function search(q) {
    try {
      const url  = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`;
      const data = await (await fetch(url, { headers: { 'Accept-Language': 'en' } })).json();
      suggestions = data.map(r => ({
        label : r.display_name,
        lat   : parseFloat(r.lat),
        lon   : parseFloat(r.lon),
      }));
    } catch { suggestions = []; }
    renderDrop();
  }

  addrEl.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    const q = addrEl.value.trim();
    if (q.length < 2) { hideDrop(); return; }
    debounceTimer = setTimeout(() => search(q), 350);
  });
  addrEl.addEventListener('keydown', e => {
    if (e.key === 'Escape') { hideDrop(); return; }
    if (e.key === 'Enter')  { e.preventDefault(); pickSuggestion(0); }
  });
  addrEl.addEventListener('blur', () => setTimeout(hideDrop, 200));
  window.addEventListener('resize', () => { if (drop.style.display === 'block') positionDrop(); });

  // ── Date arrow-key handlers ───────────────────────────────────────────────
  yearEl.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const dir = e.key === 'ArrowUp' ? 1 : -1;
    const dt  = selectedDate();
    const lmt = lmtOf(dt, effectiveLon());
    const origMo = lmt.month - 1, origDay = lmt.day;
    const newYear = lmt.year + dir;
    const newDay  = Math.min(origDay, new Date(newYear, origMo + 1, 0).getDate());
    const newDt = lmtToUTCDate(newYear, origMo, newDay, lmt.hour, lmt.min, effectiveLon());
    writeDate(newDt);
    onDateTimeChange();
  });

  monthEl.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const dir = e.key === 'ArrowUp' ? 1 : -1;
    const dt  = selectedDate();
    const lmt = lmtOf(dt, effectiveLon());
    let newMo = lmt.month - 1 + dir;
    let newYear = lmt.year;
    if (newMo < 0)  { newMo = 11; newYear--; }
    if (newMo > 11) { newMo = 0;  newYear++; }
    const newDay = Math.min(lmt.day, new Date(newYear, newMo + 1, 0).getDate());
    const newDt = lmtToUTCDate(newYear, newMo, newDay, lmt.hour, lmt.min, effectiveLon());
    writeDate(newDt);
    onDateTimeChange();
  });

  dayEl.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const dir = e.key === 'ArrowUp' ? 1 : -1;
    const dt  = selectedDate();
    const newDt = new Date(dt.getTime() + dir * 86400000);
    writeDate(newDt);
    onDateTimeChange();
  });

  // ── Validation ────────────────────────────────────────────────────────────
  function setError(el, bad) { el.classList.toggle('input-error', bad); }

  function validateLatLon() {
    const lat = parseFloat(latEl.value), lon = parseFloat(lonEl.value);
    const latOk = !isNaN(lat) && lat >= -90  && lat <= 90;
    const lonOk = !isNaN(lon) && lon >= -180 && lon <= 180;
    setError(latEl, latEl.value !== '' && !latOk);
    setError(lonEl, lonEl.value !== '' && !lonOk);
    return latOk && lonOk;
  }

  function clampDate() {
    let y = parseInt(yearEl.value),  m = parseInt(monthEl.value),
        d = parseInt(dayEl.value);
    if (isNaN(y) || y < 1)   { y = 1;    yearEl.value = y; }
    if (y > 3000)             { y = 3000; yearEl.value = y; }
    if (isNaN(m) || m < 1)   { m = 1;    monthEl.value = '01'; }
    if (m > 12)               { m = 12;   monthEl.value = '12'; }
    const last = new Date(y, m, 0).getDate();
    if (isNaN(d) || d < 1)  { d = 1;    dayEl.value = '01'; }
    if (d > last)            { d = last; dayEl.value = String(last).padStart(2,'0'); }
    const yOk = y >= 1 && y <= 3000;
    const mOk = m >= 1 && m <= 12;
    const dOk = d >= 1 && d <= last;
    setError(yearEl,  !yOk);
    setError(monthEl, !mOk);
    setError(dayEl,   !dOk);
    return yOk && mOk && dOk;
  }

  latEl.addEventListener('input',  validateLatLon);
  lonEl.addEventListener('input',  validateLatLon);
  [yearEl, monthEl, dayEl].forEach(el => el.addEventListener('change', () => {
    if (clampDate()) onDateTimeChange();
  }));

  // ── Time input — keyboard/spinner with minute carry ───────────────────────
  timeEl.addEventListener('mousedown', () => { _prevTime = timeEl.value; });
  timeEl.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    _prevTime = timeEl.value;
  });

  timeEl.addEventListener('input', () => {
    const prev = _prevTime;
    _prevTime = timeEl.value;

    const [nH, nM] = timeEl.value.split(':').map(Number);
    const [pH, pM] = (prev || '').split(':').map(Number);
    if (!prev || isNaN(nH) || isNaN(nM) || isNaN(pH) || isNaN(pM)) {
      onDateTimeChange();
      return;
    }

    let delta = (nH * 60 + nM) - (pH * 60 + pM);
    if (delta >  720) delta -= 1440;
    if (delta < -720) delta += 1440;
    if (delta === -59) delta = 1;
    if (delta ===  59) delta = -1;

    // Build a UTC Date from the PREVIOUS displayed LMT time, then shift by delta.
    const y  = parseInt(yearEl.value) || new Date().getUTCFullYear();
    const mo = (parseInt(monthEl.value) || 1) - 1;
    const dy = parseInt(dayEl.value) || 1;
    const baseDt = lmtToUTCDate(y, mo, dy, pH, pM, effectiveLon());
    const newDt  = new Date(baseDt.getTime() + delta * 60_000);
    writeDate(newDt);
    writeTime(newDt);
    onDateTimeChange();
  });

  // ── Orient sky when date/time changes ────────────────────────────────────
  function onDateTimeChange() {
    if (savedLat === null) return;
    if (clockInterval) { clearInterval(clockInterval); clockInterval = null; }
    const dt  = selectedDate();
    const lmt = lmtOf(dt, effectiveLon());
    lstEl.textContent = fmt12h(lmt.hour, lmt.min, lmt.sec);
    onOrient(savedLat, savedLon, calcLST(dt, savedLon), julianDate(dt), false);
  }

  // ── GPS ───────────────────────────────────────────────────────────────────
  gpsBtn.addEventListener('click', () => {
    if (!navigator.geolocation) { gpsBtn.textContent = 'Not supported'; return; }
    gpsBtn.textContent = 'Detecting…'; gpsBtn.disabled = true;
    navigator.geolocation.getCurrentPosition(
      pos => { gpsBtn.textContent = 'Use GPS'; gpsBtn.disabled = false; applyLatLon(pos.coords.latitude, pos.coords.longitude); },
      ()  => { gpsBtn.textContent = 'GPS failed'; gpsBtn.disabled = false; },
      { timeout: 8000 }
    );
  });

  applyEl.addEventListener('click', () => {
    if (!validateLatLon()) return;
    if (!clampDate())      return;
    applyLatLon(parseFloat(latEl.value), parseFloat(lonEl.value));
  });

  // ── Core ──────────────────────────────────────────────────────────────────
  function applyLatLon(lat, lon) {
    savedLat = lat; savedLon = lon;
    latEl.value = lat.toFixed(4);
    lonEl.value = lon.toFixed(4);
    const now = new Date();
    writeDate(now);
    writeTime(now);
    const lmt = lmtOf(now, lon);
    lstEl.textContent = fmt12h(lmt.hour, lmt.min, lmt.sec);
    onOrient(lat, lon, calcLST(now, lon), julianDate(now));
    lstRow.style.display = 'flex';
    if (clockInterval) clearInterval(clockInterval);
    clockInterval = setInterval(() => {
      const n   = new Date();
      const lmt = lmtOf(n, savedLon);
      lstEl.textContent = fmt12h(lmt.hour, lmt.min, lmt.sec);
      writeDate(n);
      writeTime(n);
      onOrient(savedLat, savedLon, calcLST(n, savedLon), julianDate(n), false);
    }, 1000);
  }

  // ── Auto-detect ───────────────────────────────────────────────────────────
  function autoDetect() {
    gpsBtn.textContent = 'Detecting…'; gpsBtn.disabled = true;
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        pos => { gpsBtn.textContent = 'Use GPS'; gpsBtn.disabled = false; applyLatLon(pos.coords.latitude, pos.coords.longitude); },
        async () => {
          gpsBtn.textContent = 'Use GPS'; gpsBtn.disabled = false;
          try {
            const d = await (await fetch('https://ipapi.co/json/')).json();
            if (d.latitude) applyLatLon(+d.latitude, +d.longitude);
          } catch {}
        },
        { timeout: 8000, maximumAge: 300000 }
      );
    } else {
      gpsBtn.textContent = 'Use GPS'; gpsBtn.disabled = false;
    }
  }

  document.getElementById('loc-reset').addEventListener('click', autoDetect);
  autoDetect();
}
