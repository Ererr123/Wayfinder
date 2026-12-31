// Comets and asteroids as an object source. Ids are those of elements.json.
// Row units: 'au', 'angle' in degrees, 'instant' in ms since 1970.
import { normalize } from '../data/designation.js';
import { fuzzyScore } from '../data/fuzzy.js';

const PICK_PRIORITY = -5;
const UNSEEN = 99;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];
// Julian day (TDB) to Unix ms; the minute between TDB and UTC does not show in a date.
const msOfJd = (jd) => Math.round((jd - 2440587.5) * 86400000);

// 'C/1995 O1 (Hale-Bopp)', '1P/Halley', '1 Ceres (A801 AA)' -> the name and the designation.
export function splitName(full) {
  let match = /^(\d+) (.+?)(?: \(.*\))?$/.exec(full);
  if (match) return { name: match[2], designation: match[1] };
  match = /^([CPADXI]\/\d{4} [A-Z]+\d*) \((.+)\)$/.exec(full);
  if (match) return { name: match[2], designation: match[1] };
  match = /^(\d+[PDI])\/(.+)$/.exec(full);
  if (match) return { name: match[2], designation: match[1] };
  return { name: full, designation: null };
}

export function createSmallBodySource(smallBodiesInitial, dataInitial) {
  let smallBodies = smallBodiesInitial;
  let sources = new Map();
  let pickSet = {
    ids: [],
    offset: 0,
    count: 0,
    pos: new Float32Array(0),
    mag: new Float32Array(0),
    radius: new Float32Array(0),
    priority: PICK_PRIORITY,
    extinction: true,
  };
  let pickSets = [pickSet];

  function bind(nextSmallBodies, nextData) {
    smallBodies = nextSmallBodies;
    sources = new Map((nextData?.bodies ?? []).map((b) => [b.id, { ...splitName(b.name), body: b }]));
    const { bodies } = smallBodies;
    const n = bodies.length;
    pickSet = {
      ids: bodies.map((b) => b.id),
      offset: 0,
      count: n,
      pos: new Float32Array(3 * n),
      mag: new Float32Array(n),
      radius: new Float32Array(n),
      priority: PICK_PRIORITY,
      extinction: true,
    };
    pickSets = [pickSet];
  }
  bind(smallBodiesInitial, dataInitial);

  function magnitudeNote(b, body) {
    if (b.mag === null) return 'not listed';
    if (b.uncertain) return 'brightness uncertain';
    return body.type === 'comet' ? 'fit to observations' : 'prediction';
  }

  const computed = (b) => b !== null && b.distAu > 0;
  const shown = (b) => computed(b) && b.validity !== 'none';

  function scoreOf(query, { name, designation }) {
    const names = [name, designation].filter(Boolean).map(normalize);
    let best = null;
    for (const candidate of names) {
      let score = null;
      if (candidate === query) score = 1;
      else if (candidate.startsWith(query)) score = 0.95;
      else {
        const close = fuzzyScore(query, candidate);
        if (close !== null) score = 0.7 * close;
      }
      if (score !== null && (best === null || score > best)) best = score;
    }
    return best;
  }

  return {
    kind: 'smallbody',
    replace: bind,

    has: (id) => sources.has(id),

    search(query, limit = 8) {
      const q = normalize(query);
      if (!q) return [];
      const hits = [];
      for (const [id, entry] of sources) {
        const score = scoreOf(q, entry);
        const kind = entry.body.type === 'comet' ? 'Comet' : 'Asteroid';
        const detail = entry.designation ? `${kind} · ${entry.designation}` : kind;
        if (score !== null) hits.push({ kind: 'smallbody', id, label: entry.name, detail, score });
      }
      return hits.sort((a, b) => b.score - a.score).slice(0, limit);
    },

    title(id) {
      const entry = sources.get(id);
      return entry ? { name: entry.name, also: entry.designation ? [entry.designation] : [] } : null;
    },

    position(id, out) {
      const b = smallBodies.byId(id);
      if (!shown(b)) return null;
      out[0] = b.pos[0];
      out[1] = b.pos[1];
      out[2] = b.pos[2];
      return out;
    },

    magnitude(id) {
      const b = smallBodies.byId(id);
      return shown(b) ? b.mag : null;
    },

    framingFov(id) {
      const entry = sources.get(id);
      if (!entry) return 1.5;
      return entry.body.type === 'comet' ? 1.5 : 0.3;
    },

    rows(id) {
      const b = smallBodies.byId(id);
      if (!computed(b)) return [];
      const { body } = sources.get(id);
      const row = (label, type, value, note = null) => ({ label, type, value, note });
      const rows = [];
      if (shown(b)) {
        rows.push(
          row('Magnitude', 'magnitude', b.mag, magnitudeNote(b, body)),
          row('Distance', 'au', b.distAu),
          row('Distance from Sun', 'au', b.sunDistAu),
          row('Elongation', 'angle', b.elongationDeg),
        );
        if (body.type === 'comet') rows.push(row('Coma size', 'text', 'illustrative'));
      }
      if (body.type === 'comet') rows.push(row('Perihelion', 'instant', msOfJd(b.set.tpJd)));
      rows.push(row('Element epoch', 'instant', msOfJd(b.set.epochJd)), row('Source', 'text', body.source));
      return rows;
    },

    notice(id) {
      const b = smallBodies.byId(id);
      if (!computed(b)) return null;
      if (b.validity === 'none') return 'No reliable orbit for this date.';
      if (b.validity === 'approximate') {
        const date = new Date(msOfJd(b.set.epochJd));
        return `Approximate: orbit data are for ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}.`;
      }
      return b.type === 'comet' ? 'Tail length is illustrative.' : null;
    },

    framingFov: () => 2,

    pickables() {
      const { bodies } = smallBodies;
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        pickSet.pos.set(b.pos, 3 * i);
        pickSet.mag[i] = shown(b) && b.mag !== null ? b.mag : UNSEEN;
      }
      return pickSets;
    },
  };
}
