// Real compact objects, quasars, pulsars, magnetars, and white dwarfs as an ObjectSource.
import { EXOTIC_OBJECTS, EXOTIC_TYPE_LABELS } from '../data/exotics.js';
import { normalize } from '../data/designation.js';
import { fuzzyScore } from '../data/fuzzy.js';

const TYPE_KEYWORDS = Object.freeze({
  blackhole: ['black hole', 'bh', 'smbh', 'event horizon', 'singularity'],
  quasar: ['quasar', 'qso', 'blazar', 'agn', 'active galaxy'],
  pulsar: ['pulsar', 'neutron star', 'psr'],
  magnetar: ['magnetar', 'neutron star', 'sgr'],
  whitedwarf: ['white dwarf', 'wd', 'degenerate'],
});

function formatMass(m) {
  if (!Number.isFinite(m) || m <= 0) return null;
  if (m >= 1e9) return `${(m / 1e9).toFixed(2)}B M☉`;
  if (m >= 1e6) return `${(m / 1e6).toFixed(2)}M M☉`;
  if (m >= 100) return `${Math.round(m).toLocaleString('en-US')} M☉`;
  return `${m.toFixed(m >= 10 ? 1 : 2)} M☉`;
}

function formatDistLy(ly) {
  if (!Number.isFinite(ly) || ly <= 0) return null;
  if (ly >= 1e9) return `${(ly / 1e9).toFixed(2)}B ly`;
  if (ly >= 1e6) return `${(ly / 1e6).toFixed(1)}M ly`;
  if (ly >= 1000) return `${Math.round(ly).toLocaleString('en-US')} ly`;
  return `${ly.toFixed(1)} ly`;
}

export function createExoticSource() {
  const byId = new Map(EXOTIC_OBJECTS.map((o) => [o.id, o]));
  const pickPos = new Float32Array(EXOTIC_OBJECTS.length * 3);
  const pickMag = new Float32Array(EXOTIC_OBJECTS.length);
  const pickRad = new Float32Array(EXOTIC_OBJECTS.length);
  const pickIds = EXOTIC_OBJECTS.map((o) => o.id);
  for (let i = 0; i < EXOTIC_OBJECTS.length; i++) {
    const o = EXOTIC_OBJECTS[i];
    pickPos[i * 3] = o.vec[0];
    pickPos[i * 3 + 1] = o.vec[1];
    pickPos[i * 3 + 2] = o.vec[2];
    pickMag[i] = Number.isFinite(o.mag) ? Math.min(o.mag, 6) : 5.5;
    pickRad[i] = 0;
  }
  const pickSet = {
    kind: 'exotic',
    ids: pickIds,
    offset: 0,
    count: EXOTIC_OBJECTS.length,
    pos: pickPos,
    mag: pickMag,
    radius: pickRad,
    priority: 4,
    extinction: false,
  };

  function scoreOf(q, o) {
    const candidates = [o.name, ...o.aliases].map(normalize);
    let best = null;
    for (const c of candidates) {
      let s = null;
      if (c === q) s = 1;
      else if (c.startsWith(q)) s = 0.94;
      else if (c.includes(` ${q}`)) s = 0.82;
      else {
        const fz = fuzzyScore(q, c);
        if (fz !== null) s = 0.70 * fz;
      }
      if (s !== null && (best === null || s > best)) best = s;
    }
    const label = normalize(EXOTIC_TYPE_LABELS[o.type] ?? o.type);
    const kws = TYPE_KEYWORDS[o.type] ?? [];
    if (q === label || kws.some((k) => normalize(k) === q)) best = Math.max(best ?? 0, 0.86);
    else if (label.startsWith(q) || kws.some((k) => normalize(k).startsWith(q))) best = Math.max(best ?? 0, 0.76);
    return best;
  }

  return {
    kind: 'exotic',
    marker: true,
    has: (id) => byId.has(id),
    entry: (id) => byId.get(id) ?? null,
    all: () => EXOTIC_OBJECTS,
    framingFov: () => 0.35,
    pickables: () => [pickSet],

    search(query, limit = 8) {
      const q = normalize(query);
      if (!q) return [];
      const hits = [];
      for (const o of EXOTIC_OBJECTS) {
        const score = scoreOf(q, o);
        if (score !== null) {
          hits.push({
            kind: 'exotic',
            id: o.id,
            label: o.name,
            detail: EXOTIC_TYPE_LABELS[o.type] ?? o.type,
            score,
          });
        }
      }
      return hits.sort((a, b) => b.score - a.score).slice(0, limit);
    },

    title(id) {
      const o = byId.get(id);
      if (!o) return null;
      return { name: o.name, also: o.aliases.slice() };
    },

    position(id, out) {
      const o = byId.get(id);
      if (!o) return null;
      out[0] = o.vec[0];
      out[1] = o.vec[1];
      out[2] = o.vec[2];
      return out;
    },

    magnitude: (id) => {
      const m = byId.get(id)?.mag;
      return Number.isFinite(m) ? m : null;
    },

    constellation: (id) => byId.get(id)?.con ?? null,

    rows(id) {
      const o = byId.get(id);
      if (!o) return [];
      const row = (label, type, value, note = null) => ({ label, type, value, note });
      const rows = [row('Type', 'text', EXOTIC_TYPE_LABELS[o.type] ?? o.type)];
      if (Number.isFinite(o.massSolar)) rows.push(row('Mass', 'text', formatMass(o.massSolar)));
      if (Number.isFinite(o.redshift)) rows.push(row('Redshift', 'text', `z = ${o.redshift.toFixed(3)}`));
      if (Number.isFinite(o.periodMs)) {
        const p = o.periodMs >= 1000 ? `${(o.periodMs / 1000).toFixed(2)} s` : `${o.periodMs.toFixed(1)} ms`;
        rows.push(row('Spin period', 'text', p));
      }
      if (Number.isFinite(o.tempK)) rows.push(row('Temperature', 'text', `${Math.round(o.tempK).toLocaleString('en-US')} K`));
      if (Number.isFinite(o.distLy)) rows.push(row('Distance', 'text', formatDistLy(o.distLy)));
      if (Number.isFinite(o.mag)) rows.push(row('Magnitude', 'magnitude', o.mag, 'optical'));
      rows.push(row('Source', 'text', o.source));
      return rows;
    },

    notice: () => 'Position is real (J2000). Too faint or compact for the naked eye.',
  };
}
