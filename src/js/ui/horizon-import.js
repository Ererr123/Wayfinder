// Custom backyard horizon silhouette importer (JSON or CSV).
// Validates, normalizes, persists to localStorage, and renders an obsidian-hairline popover.
import { el, setText } from './dom.js';

export const HORIZON_STORAGE_KEY = 'wayfinder:custom-horizon:v1';
const SVG_NS = 'http://www.w3.org/2000/svg';
const MONO_FONT = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace";
const MIN_ALT = -10;
const MAX_ALT = 90;

function wrapDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

function normalizePoints(rawPoints) {
  if (!Array.isArray(rawPoints)) {
    return { ok: false, error: 'Horizon points must be an array of [azDeg, altDeg] pairs.' };
  }
  if (rawPoints.length < 2) {
    return { ok: false, error: 'Provide at least 2 horizon points.' };
  }

  const byAz = new Map();
  for (let i = 0; i < rawPoints.length; i++) {
    const pair = rawPoints[i];
    if (!Array.isArray(pair) || pair.length < 2) {
      return { ok: false, error: `Invalid point at index ${i}: expected [azDeg, altDeg].` };
    }
    const azRaw = Number(pair[0]);
    const altRaw = Number(pair[1]);
    if (!Number.isFinite(azRaw) || !Number.isFinite(altRaw)) {
      return { ok: false, error: `Non-numeric coordinate at point ${i + 1}.` };
    }
    if (altRaw < MIN_ALT || altRaw > MAX_ALT) {
      return { ok: false, error: `Altitude ${altRaw}° at point ${i + 1} must be between ${MIN_ALT}° and ${MAX_ALT}°.` };
    }
    // Wrap azimuth into [0, 360) and deduplicate identical azimuths by keeping the higher obstruction.
    const az = Number(wrapDeg(azRaw).toFixed(4));
    const alt = Number(altRaw.toFixed(4));
    const prev = byAz.get(az);
    if (prev === undefined || alt > prev) byAz.set(az, alt);
  }

  const points = [...byAz.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([az, alt]) => [az, alt]);

  if (points.length < 2) {
    return { ok: false, error: 'Provide at least 2 distinct azimuths.' };
  }
  return { ok: true, points };
}

export function validateHorizonProfile(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Horizon JSON must be an object with { name, points }.' };
  }
  const normalized = normalizePoints(raw.points);
  if (!normalized.ok) return normalized;
  const name = typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim().slice(0, 64)
    : 'Custom horizon';
  return {
    ok: true,
    profile: {
      name,
      points: normalized.points,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    },
  };
}

export function parseHorizonJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax.' };
  }
  return validateHorizonProfile(parsed);
}

export function parseHorizonCsv(text, { name = 'Custom horizon' } = {}) {
  const lines = String(text ?? '').split(/\r?\n/);
  const points = [];
  let detectedName = name;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const m = /^#\s*name\s*:\s*(.+)$/i.exec(line);
      if (m && m[1].trim()) detectedName = m[1].trim().slice(0, 64);
      continue;
    }
    const cols = line.split(/[,\t;]+/).map((s) => s.trim());
    if (cols.length < 2) {
      return { ok: false, error: `Line ${i + 1}: expected "az,alt" pair.` };
    }
    const az = Number(cols[0]);
    const alt = Number(cols[1]);
    // Skip a single header row such as "az,alt" or "azimuth,altitude".
    if (points.length === 0 && !Number.isFinite(az) && !Number.isFinite(alt) && /az/i.test(cols[0])) {
      continue;
    }
    if (!Number.isFinite(az) || !Number.isFinite(alt)) {
      return { ok: false, error: `Line ${i + 1}: values must be finite numbers.` };
    }
    points.push([az, alt]);
  }

  return validateHorizonProfile({ name: detectedName, points });
}

export function parseHorizonInput(text, { format = 'auto', name = 'Custom horizon' } = {}) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return { ok: false, error: 'Paste JSON or CSV horizon data first.' };
  if (format === 'json' || (format === 'auto' && trimmed.startsWith('{'))) {
    return parseHorizonJson(trimmed);
  }
  return parseHorizonCsv(trimmed, { name });
}

// Linear angular interpolation wrapping seamlessly across az = 360° -> 0°.
export function sampleCustomHorizon(profile, azDeg) {
  const pts = profile?.points;
  if (!Array.isArray(pts) || pts.length === 0) return 0;
  if (pts.length === 1) return pts[0][1];
  const az = wrapDeg(Number(azDeg) || 0);
  const lastIdx = pts.length - 1;

  if (az < pts[0][0] || az >= pts[lastIdx][0]) {
    const [a0, y0] = pts[lastIdx];
    const [a1, y1] = pts[0];
    const span = (360 - a0) + a1;
    if (!(span > 0)) return y0;
    const dist = az >= a0 ? (az - a0) : (360 - a0 + az);
    return y0 + (y1 - y0) * (dist / span);
  }

  for (let i = 0; i < lastIdx; i++) {
    const [a0, y0] = pts[i];
    const [a1, y1] = pts[i + 1];
    if (az >= a0 && az <= a1) {
      const span = a1 - a0;
      return span > 0 ? y0 + (y1 - y0) * ((az - a0) / span) : y0;
    }
  }
  return pts[0][1];
}

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function saveCustomHorizon(profile, storage = defaultStorage()) {
  const check = validateHorizonProfile(profile);
  if (!check.ok) return check;
  if (!storage || typeof storage.setItem !== 'function') {
    return { ok: false, error: 'Storage is unavailable.' };
  }
  try {
    storage.setItem(HORIZON_STORAGE_KEY, JSON.stringify(check.profile));
    return { ok: true, profile: check.profile };
  } catch {
    return { ok: false, error: 'Could not save horizon to local storage.' };
  }
}

export function loadCustomHorizon(storage = defaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const raw = storage.getItem(HORIZON_STORAGE_KEY);
    if (!raw) return null;
    const res = parseHorizonJson(raw);
    return res.ok ? res.profile : null;
  } catch {
    return null;
  }
}

export function clearCustomHorizon(storage = defaultStorage()) {
  if (!storage || typeof storage.removeItem !== 'function') return;
  try {
    storage.removeItem(HORIZON_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function buildSparklinePath(profile, width, height) {
  if (!profile?.points?.length) return '';
  let maxAlt = 10;
  for (const [, alt] of profile.points) {
    if (alt > maxAlt) maxAlt = alt;
  }
  maxAlt = Math.min(90, Math.max(10, Math.ceil(maxAlt / 5) * 5));
  const steps = 72;
  const cmds = [`M0,${height}`];
  for (let i = 0; i <= steps; i++) {
    const az = (i / steps) * 360;
    const alt = Math.max(0, Math.min(maxAlt, sampleCustomHorizon(profile, az)));
    const x = (i / steps) * width;
    const y = height - (alt / maxAlt) * (height - 4);
    cmds.push(`L${x.toFixed(1)},${y.toFixed(1)}`);
  }
  cmds.push(`L${width},${height}Z`);
  return cmds.join(' ');
}

function profileSummary(profile) {
  if (!profile) return 'Procedural default skyline active.';
  let minAlt = Infinity;
  let maxAlt = -Infinity;
  for (const [, alt] of profile.points) {
    if (alt < minAlt) minAlt = alt;
    if (alt > maxAlt) maxAlt = alt;
  }
  return `${profile.name} · ${profile.points.length} pts · ${minAlt.toFixed(1)}°–${maxAlt.toFixed(1)}°`;
}

export function createHorizonImportPopover({
  root,
  storage = defaultStorage(),
  onChange,
  onClose,
} = {}) {
  let activeProfile = loadCustomHorizon(storage);

  const title = el('h2', { id: 'horizon-import-title' }, 'Custom horizon');
  Object.assign(title.style, {
    fontSize: '14px',
    fontWeight: '600',
    color: 'var(--ink, #e8eaed)',
  });

  const closeBtn = el('button', {
    type: 'button',
    'aria-label': 'Close',
    onclick: () => close(),
  }, '×');
  Object.assign(closeBtn.style, {
    width: '28px',
    height: '28px',
    fontSize: '16px',
    color: 'var(--ink-muted, #9aa0a8)',
    background: 'transparent',
    border: '1px solid transparent',
    borderRadius: '4px',
    cursor: 'pointer',
  });

  const head = el('div', {}, title, closeBtn);
  Object.assign(head.style, {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  });

  const summary = el('p', { id: 'horizon-import-summary', class: 'muted num' });
  Object.assign(summary.style, {
    fontFamily: MONO_FONT,
    fontVariantNumeric: 'tabular-nums',
    fontSize: '11px',
  });

  const previewSvg = document.createElementNS(SVG_NS, 'svg');
  previewSvg.setAttribute('viewBox', '0 0 280 48');
  previewSvg.setAttribute('aria-hidden', 'true');
  Object.assign(previewSvg.style, {
    width: '100%',
    height: '48px',
    display: 'block',
    border: '1px solid var(--line, rgba(255, 255, 255, 0.12))',
    borderRadius: '4px',
    background: '#07090d',
  });
  const previewPath = document.createElementNS(SVG_NS, 'path');
  previewPath.setAttribute('fill', 'rgba(232, 234, 237, 0.12)');
  previewPath.setAttribute('stroke', '#e8eaed');
  previewPath.setAttribute('stroke-opacity', '0.68');
  previewPath.setAttribute('stroke-width', '1');
  previewSvg.append(previewPath);

  const nameInput = el('input', {
    type: 'text',
    id: 'horizon-name',
    placeholder: 'Backyard name (for CSV)',
    'aria-label': 'Horizon name',
  });
  Object.assign(nameInput.style, {
    width: '100%',
    minHeight: '30px',
    padding: '0 8px',
    fontSize: '12px',
    color: 'var(--ink, #e8eaed)',
    background: '#07090d',
    border: '1px solid var(--line, rgba(255, 255, 255, 0.12))',
    borderRadius: '4px',
  });

  const fileInput = el('input', {
    type: 'file',
    id: 'horizon-file',
    accept: '.json,.csv,.txt',
    'aria-label': 'Upload horizon JSON or CSV file',
    onchange: () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      file.text().then((text) => {
        textarea.value = text;
        if (!nameInput.value.trim()) {
          nameInput.value = file.name.replace(/\.(json|csv|txt)$/i, '');
        }
        applyText(text);
      }).catch(() => {
        setText(status, 'Could not read file.');
      });
    },
  });
  fileInput.style.fontSize = '11px';

  const textarea = el('textarea', {
    id: 'horizon-data',
    rows: '5',
    placeholder: '{"name":"Backyard","points":[[0,5],[90,12],[180,3],[270,8]]}\n\nor CSV:\n0,5\n90,12\n180,3\n270,8',
    'aria-label': 'Horizon JSON or CSV data',
  });
  Object.assign(textarea.style, {
    width: '100%',
    padding: '8px',
    fontSize: '11px',
    fontFamily: MONO_FONT,
    color: 'var(--ink, #e8eaed)',
    background: '#07090d',
    border: '1px solid var(--line, rgba(255, 255, 255, 0.12))',
    borderRadius: '4px',
    resize: 'vertical',
  });

  const status = el('p', { id: 'horizon-status', role: 'status', class: 'muted' });
  status.style.fontSize = '11px';
  status.style.minHeight = '14px';

  const applyBtn = el('button', {
    type: 'button',
    id: 'horizon-apply',
    onclick: () => applyText(textarea.value),
  }, 'Apply horizon');
  const clearBtn = el('button', {
    type: 'button',
    id: 'horizon-clear',
    onclick: () => {
      clearCustomHorizon(storage);
      activeProfile = null;
      sync();
      setText(status, 'Cleared custom horizon.');
      onChange?.(null);
    },
  }, 'Clear');
  for (const btn of [applyBtn, clearBtn]) {
    Object.assign(btn.style, {
      minHeight: '30px',
      padding: '0 10px',
      fontSize: '12px',
      color: 'var(--ink, #e8eaed)',
      background: btn === applyBtn ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
      border: `1px solid ${btn === applyBtn ? 'var(--line-strong, rgba(255, 255, 255, 0.28))' : 'var(--line, rgba(255, 255, 255, 0.12))'}`,
      borderRadius: '4px',
      cursor: 'pointer',
    });
  }

  const actions = el('div', {}, applyBtn, clearBtn);
  Object.assign(actions.style, {
    display: 'flex',
    gap: '8px',
  });

  const element = el(
    'div',
    {
      id: 'horizon-import',
      class: 'surface',
      role: 'dialog',
      'aria-label': 'Custom horizon import',
    },
    head,
    summary,
    previewSvg,
    nameInput,
    fileInput,
    textarea,
    actions,
    status,
  );
  Object.assign(element.style, {
    position: 'fixed',
    left: '12px',
    top: 'var(--top, 60px)',
    width: 'min(340px, calc(100vw - 24px))',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '12px 14px',
    background: 'var(--surface, #0b0d12)',
    border: '1px solid var(--line, rgba(255, 255, 255, 0.12))',
    borderRadius: 'var(--radius, 6px)',
    color: 'var(--ink, #e8eaed)',
    zIndex: '40',
  });
  element.hidden = true;
  root?.append?.(element);

  function sync() {
    setText(summary, profileSummary(activeProfile));
    clearBtn.disabled = !activeProfile;
    previewPath.setAttribute('d', activeProfile ? buildSparklinePath(activeProfile, 280, 48) : '');
    previewSvg.hidden = !activeProfile;
  }

  function applyText(text) {
    const res = parseHorizonInput(text, { name: nameInput.value.trim() || 'Custom horizon' });
    if (!res.ok) {
      setText(status, res.error);
      return false;
    }
    const saved = saveCustomHorizon(res.profile, storage);
    if (!saved.ok) {
      setText(status, saved.error);
      return false;
    }
    activeProfile = saved.profile;
    sync();
    setText(status, `Saved "${activeProfile.name}" (${activeProfile.points.length} points).`);
    onChange?.(activeProfile);
    return true;
  }

  function open() {
    sync();
    element.hidden = false;
  }

  function close() {
    element.hidden = true;
    onClose?.();
  }

  sync();
  return {
    element,
    open,
    close,
    getProfile: () => activeProfile,
    setProfile(profile) {
      if (!profile) {
        activeProfile = null;
        clearCustomHorizon(storage);
      } else {
        const res = saveCustomHorizon(profile, storage);
        if (!res.ok) return res;
        activeProfile = res.profile;
      }
      sync();
      return { ok: true, profile: activeProfile };
    },
    destroy: () => element.remove?.(),
  };
}
