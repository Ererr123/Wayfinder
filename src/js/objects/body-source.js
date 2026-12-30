// The Sun, Moon, planets and Galilean moons as an object source. Ids are the ephemeris ids.
// Row units: 'angle' in degrees, 'percent' 0 to 100, 'au', 'km', 'days'.
import { bodyEvents } from '../astro/body-events.js';
import { earthShadow, eclipseFactor } from '../astro/eclipse.js';
import { moonPhase } from '../astro/moon-phase.js';
import { normalize } from '../data/designation.js';
import { fuzzyScore } from '../data/fuzzy.js';
import { KM_PER_AU } from '../data/bodies.js';

const DEG = 180 / Math.PI;
const PICK_PRIORITY = -6;
const FRAMING = { sun: 1, moon: 1 };

function framingFovOf(ephemeris, id) {
  if (FRAMING[id] !== undefined) return FRAMING[id];
  const b = ephemeris.byId(id);
  if (!b || !(b.angRadius > 0)) return 0.1;
  // Frame Saturn's full ring span (~2.3 R each side); frame all other discs at ~4.8 R (~42% height).
  const mult = id === 'saturn' ? 9.5 : 4.8;
  const maxFov = id === 'saturn' ? 0.18 : 0.12;
  const minFov = id === 'saturn' ? 0.008 : 0.002;
  return Math.max(minFov, Math.min(maxFov, mult * b.angRadius * DEG));
}

function detailOf(body) {
  if (body.parent) return 'Moon of Jupiter';
  if (body.id === 'sun') return 'Star';
  if (body.id === 'moon') return 'Moon of Earth';
  return body.id === 'pluto' ? 'Dwarf planet' : 'Planet';
}

export function createBodySource(ephemeris) {
  const { bodies } = ephemeris;
  const n = bodies.length;
  const pickSet = {
    ids: bodies.map((b) => b.id),
    offset: 0,
    count: n,
    pos: new Float32Array(3 * n),
    mag: new Float32Array(n),
    radius: new Float32Array(n),
    priority: PICK_PRIORITY,
    extinction: true,
  };
  const pickSets = [pickSet];

  const computed = (b) => b !== null && b.distAu > 0;

  // Direct sunlight left on the Moon, 1 outside an eclipse.
  const eclipsed = () => eclipseFactor(earthShadow(ephemeris.sunGeoKm, ephemeris.moonGeoKm));

  function magnitude(id) {
    const b = ephemeris.byId(id);
    if (!computed(b)) return null;
    return id === 'moon' ? b.mag - 2.5 * Math.log10(eclipsed()) : b.mag;
  }

  function scoreOf(query, body) {
    const name = normalize(body.name);
    if (name === query) return 1;
    if (name.startsWith(query)) return 0.95;
    const close = fuzzyScore(query, name);
    return close === null ? null : 0.7 * close;
  }

  return {
    kind: 'body',

    has: (id) => ephemeris.byId(id) !== null,

    search(query, limit = 8) {
      const q = normalize(query);
      if (!q) return [];
      const hits = [];
      for (const b of bodies) {
        const score = scoreOf(q, b);
        if (score !== null) hits.push({ kind: 'body', id: b.id, label: b.name, detail: detailOf(b), score });
      }
      return hits.sort((a, b) => b.score - a.score).slice(0, limit);
    },

    title(id) {
      const b = ephemeris.byId(id);
      return b ? { name: b.name, also: [] } : null;
    },

    // Null until the ephemeris has been updated once.
    position(id, out) {
      const b = ephemeris.byId(id);
      if (!computed(b)) return null;
      out[0] = b.pos[0];
      out[1] = b.pos[1];
      out[2] = b.pos[2];
      return out;
    },

    magnitude,

    rows(id, env) {
      const b = ephemeris.byId(id);
      if (!computed(b)) return [];
      const row = (label, type, value, note = null) => ({ label, type, value, note });
      let note = b.parent ? 'approximate' : null;
      if (id === 'moon' && eclipsed() < 0.99) note = 'in eclipse, approximate';
      const rows = [
        // Unlit in Jupiter's shadow: neither a brightness nor a phase would be true then.
        ...(b.eclipsed ? [] : [row('Magnitude', 'magnitude', magnitude(id), note)]),
        id === 'moon'
          ? row('Distance', 'km', b.distAu * KM_PER_AU)
          : row('Distance', 'au', b.distAu),
        row('Apparent size', 'angle', 2 * b.angRadius * DEG),
      ];
      if (id === 'sun') return rows;
      if (!b.eclipsed) rows.push(row('Illuminated', 'percent', 100 * b.litFraction));
      if (id === 'moon') {
        const phase = moonPhase(env.utcMs);
        rows.push(row('Phase', 'text', phase.name), row('Age', 'days', phase.ageDays));
      }
      rows.push(row('Elongation', 'angle', b.elongationDeg));
      if (b.ringTiltDeg !== null) {
        rows.push(row('Ring opening', 'angle', Math.abs(b.ringTiltDeg),
          b.ringTiltDeg < 0 ? 'south face' : 'north face'));
      }
      return rows;
    },

    events(id, env) {
      const b = ephemeris.byId(id);
      if (!b) return null;
      const lead = b.parent ? ephemeris.byId(b.parent) : b;
      return bodyEvents(lead.name, env);
    },

    framingFov: (id) => framingFovOf(ephemeris, id),

    notice(id) {
      const b = ephemeris.byId(id);
      if (b?.hidden) return 'Hidden behind Jupiter.';
      return b?.eclipsed ? "In Jupiter's shadow." : null;
    },

    // Refilled in place; a hidden or eclipsed moon is given a magnitude no limit reaches.
    pickables() {
      for (let i = 0; i < n; i++) {
        const b = bodies[i];
        pickSet.pos.set(b.pos, 3 * i);
        pickSet.mag[i] = b.hidden || b.eclipsed || !computed(b) ? 99 : b.mag;
        pickSet.radius[i] = b.angRadius;
      }
      return pickSets;
    },
  };
}
