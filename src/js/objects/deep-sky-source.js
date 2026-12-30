// Deep-sky objects as an object source. `load()` returns the parsed objects.json, or a promise of
// it; until then only search answers, by waiting. Ids are those of the file.
// Row units: 'size' is [major, minor] in arcmin, 'parsecs'.
import * as Astronomy from 'astronomy-engine';
import { eclipseFactorAt } from '../astro/eclipse.js';
import { extinctionMag } from '../astro/extinction.js';
import { moonLoss, moonSkyBrightness } from '../astro/moonlight.js';
import { nakedEyeLimit, nightLuminance } from '../astro/night-sky.js';
import { skyNanolamberts, visibility } from '../astro/surface-brightness.js';
import { normalize } from '../data/designation.js';
import { parseDso } from '../data/dso-designation.js';
import { fuzzyScore } from '../data/fuzzy.js';

const DEG = Math.PI / 180;
const J2000_MS = 946728000000;
const PICK_PRIORITY = 6;
const FAINTEST_PICK = 4;

const TYPE_NAMES = {
  spiral: 'Spiral galaxy', elliptical: 'Elliptical galaxy',
  lenticular: 'Lenticular galaxy', starcloud: 'Star cloud', globular: 'Globular cluster',
  open: 'Open cluster', nebula: 'Nebula', reflection: 'Reflection nebula',
  planetary: 'Planetary nebula', remnant: 'Supernova remnant', dark: 'Dark nebula', stars: 'Stars',
};

const unit = (o) => {
  const a = o.ra * 15 * DEG, d = o.dec * DEG;
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
};

// env = { utcMs, latDeg, lonDeg, sky, bortle, moon }, with moon = { altDeg, phaseAngleDeg,
// eclipseFactor } or absent. Altitude, extinction and moonlight are worked out here.
// The renderer's env brings the factor along; the inspector's does not.
const moonLight = (env) => env.moon.eclipseFactor
  ?? eclipseFactorAt(Astronomy.MakeTime((env.utcMs - J2000_MS) / 86400000));

function viewing(entry, env, bortle) {
  const m = env.sky.eqjToWorld;
  const v = entry.pos;
  const altDeg = Math.asin(Math.max(-1, Math.min(1, m[3] * v[0] + m[4] * v[1] + m[5] * v[2]))) / DEG;
  const night = nightLuminance(90, bortle);
  const moonNl = env.moon ? moonSkyBrightness(env.moon.altDeg, env.moon.phaseAngleDeg, moonLight(env)) : 0;
  return {
    altDeg,
    extinction: extinctionMag(Math.max(0, altDeg)),
    skyNl: skyNanolamberts(night, moonNl),
    nelm: nakedEyeLimit(bortle),
    moonDrop: moonLoss(nakedEyeLimit(bortle), night, moonNl),
    sunAltDeg: env.sky.sunAltDeg,
  };
}

export function createDeepSkySource(load) {
  let entries = new Map();
  let byKey = new Map();
  let pickSet = null;
  let pickStamp = null;
  let loading = null;

  function index(file) {
    entries = new Map(file.objects.map((o) => [o.id, {
      o,
      pos: unit(o),
      names: [o.name, ...o.aliases].filter(Boolean).map(normalize),
    }]));
    byKey = new Map();
    const add = (text, id) => {
      const key = parseDso(text);
      if (!key) return;
      if (!byKey.has(key)) byKey.set(key, []);
      if (!byKey.get(key).includes(id)) byKey.get(key).push(id);
    };
    // An object's own id comes before anything that only mentions the number.
    for (const o of file.objects) add(o.id, o.id);
    for (const o of file.objects) for (const alias of o.aliases) add(alias, o.id);
  }

  // A failed load is forgotten, so that a later search tries again.
  function ready() {
    loading ??= Promise.resolve().then(load).then(index).catch((error) => {
      loading = null;
      throw error;
    });
    return loading;
  }

  const labelOf = (o) => o.name ?? (o.id.replace(/^(NGC|IC|M|C|B)(\d)/, '$1 $2'));
  const hit = (o, score) => ({
    kind: 'dso', id: o.id, label: labelOf(o), detail: `${o.id} · ${TYPE_NAMES[o.type]}`, score,
  });

  function find(query, limit) {
    const key = parseDso(query);
    if (key) return (byKey.get(key) ?? []).slice(0, limit).map((id) => hit(entries.get(id).o, 1));
    const q = normalize(query);
    if (!q) return [];
    const hits = [];
    for (const { o, names } of entries.values()) {
      let best = null;
      for (const name of names) {
        let score = null;
        if (name === q) score = 1;
        else if (name.startsWith(q)) score = 0.95;
        else {
          const close = fuzzyScore(q, name);
          if (close !== null) score = 0.7 * close;
        }
        if (score !== null && (best === null || score > best)) best = score;
      }
      if (best !== null) hits.push(hit(o, best));
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  function buildPickSet() {
    const list = [...entries.values()];
    const set = {
      ids: list.map((e) => e.o.id),
      offset: 0,
      count: list.length,
      pos: new Float32Array(3 * list.length),
      mag: new Float32Array(list.length),
      radius: new Float32Array(list.length),
      priority: PICK_PRIORITY,
      extinction: true,
    };
    list.forEach(({ o, pos }, i) => {
      set.pos.set(pos, 3 * i);
      set.radius[i] = o.min === null ? 0 : (o.min / 2 / 60) * DEG;
    });
    return set;
  }

  return {
    kind: 'dso',
    // Choosing a result also zooms in on it.
    frameOnChoice: true,
    ready,

    has: (id) => entries.has(id),

    resolveToken: (token) => ready().then(() => (entries.has(token) ? token : null)),

    // For the list of what is up tonight. Empty until ready() has resolved.
    all: () => [...entries.values()].map(({ o, pos }) => ({ id: o.id, name: labelOf(o), type: o.type, pos, obj: o })),

    entry: (id) => entries.get(id)?.o ?? null,

    search: (query, limit = 8) => ready().then(() => find(query, limit)),

    title(id) {
      const entry = entries.get(id);
      if (!entry) return null;
      const { o } = entry;
      const name = labelOf(o);
      return { name, also: [o.id, ...o.aliases].filter((a) => a !== o.name) };
    },

    position(id, out) {
      const entry = entries.get(id);
      if (!entry) return null;
      out[0] = entry.pos[0];
      out[1] = entry.pos[1];
      out[2] = entry.pos[2];
      return out;
    },

    magnitude: (id) => entries.get(id)?.o.mag ?? null,

    constellation: (id) => entries.get(id)?.o.con ?? null,

    rows(id, env) {
      const entry = entries.get(id);
      if (!entry) return [];
      const { o } = entry;
      // As for stars: a null value hides the row unless a note says why it is empty.
      const row = (label, type, value, note = null) => ({ label, type, value, note });
      let sizeNote = null;
      if (o.maj === null) sizeNote = 'not listed';
      else if (o.pa === null && o.maj !== o.min) sizeNote = 'orientation not listed';
      const rows = [
        row('Type', 'text', TYPE_NAMES[o.type]),
        row('Magnitude', 'magnitude', o.mag, o.band === 'B' ? 'B, blue light' : (o.band ?? 'not listed')),
        row('Size', 'size', o.maj === null ? null : [o.maj, o.min], sizeNote),
        row('Distance', 'parsecs', o.distPc, { parallax: 'from parallax', approximate: 'approximate' }[o.distFrom] ?? null),
      ];
      const seen = env?.sky ? visibility(o, viewing(entry, env, env.bortle ?? 4)) : null;
      if (seen) rows.push(row('Visibility', 'text', seen.verdict, 'estimate'));
      return rows;
    },

    framingFov(id) {
      const o = entries.get(id)?.o;
      if (!o || o.maj === null) return 2;
      return Math.max(0.015, Math.min(18, (2.6 * o.maj) / 60));
    },

    notice: (id) => (id === 'M101' ? 'M102 is taken to be M101.' : null),

    // pickables(env, outlined): the magnitudes are refilled when `env` is a new object, which the
    // caller makes when the light or the observer changes.
    pickables(env, outlined = false) {
      if (!entries.size) return [];
      pickSet ??= buildPickSet();
      const stamp = outlined ? 'outlined' : env;
      if (stamp !== pickStamp) {
        pickStamp = stamp;
        let i = 0;
        for (const entry of entries.values()) {
          const viewed = !outlined && env?.sky ? viewing(entry, env, env.bortle ?? 4) : null;
          const seen = viewed ? visibility(entry.o, viewed) : null;
          // Without an estimate the object is treated as faint.
          let mag = FAINTEST_PICK;
          // picking.js adds the extinction itself, as the sky turns.
          if (!outlined) mag = seen ? Math.max(FAINTEST_PICK, seen.effMag - viewed.extinction) : 6;
          pickSet.mag[i++] = mag;
        }
      }
      return [pickSet];
    },
  };
}
