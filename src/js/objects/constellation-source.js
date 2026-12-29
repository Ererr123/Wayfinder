// The 88 constellations as an object source. Ids are IAU codes. `figures` is the parsed
// public/data/constellations/figures.json; star positions come from the catalog, so a figure
// follows proper motion without extra work.
import { CONSTELLATIONS } from '../data/constellations.js';
import { normalize } from '../data/designation.js';
import { fuzzyScore } from '../data/fuzzy.js';

const FAR_FROM_FIGURE_COS = Math.cos((6 * Math.PI) / 180);

export function createConstellationSource(catalog, figures) {
  const names = new Map(CONSTELLATIONS.map((c) => [c.abbr, c]));
  const entries = new Map(figures.figures.map((figure) => {
    const { name, genitive } = names.get(figure.con);
    const indices = (chains) => Int32Array.from(new Set(chains.flatMap((c) => c.stars)), (hip) => {
      const index = catalog.indexOfHip(hip);
      if (index < 0) throw new Error(`${figure.con}: HIP ${hip} is not loaded`);
      return index;
    });
    // One labelled point per part; only Serpens has two.
    const parts = figure.parts
      ? figure.parts.map((p) => ({ name: p.name, stars: indices(p.chains.map((i) => figure.chains[i])) }))
      : [{ name, stars: indices(figure.chains) }];
    return [figure.con, {
      con: figure.con,
      name,
      genitive,
      english: figure.english,
      stars: indices(figure.chains),
      parts,
      keys: [name, genitive, figure.english].map(normalize),
      code: normalize(figure.con),
    }];
  }));

  const v = [0, 0, 0];

  // Mean direction of the stars, or the nearest of them when the mean falls in empty sky
  // (long, bent figures such as Eridanus). Allocates nothing: it may run every frame.
  function meanPoint(stars, out) {
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < stars.length; i++) {
      catalog.positionOf(stars[i], v);
      x += v[0];
      y += v[1];
      z += v[2];
    }
    const r = Math.hypot(x, y, z);
    x /= r;
    y /= r;
    z /= r;
    let best = -2, nearest = stars[0];
    for (let i = 0; i < stars.length; i++) {
      catalog.positionOf(stars[i], v);
      const cos = (v[0] * x + v[1] * y + v[2] * z) / Math.hypot(v[0], v[1], v[2]);
      if (cos > best) {
        best = cos;
        nearest = stars[i];
      }
    }
    if (best >= FAR_FROM_FIGURE_COS) {
      out[0] = x;
      out[1] = y;
      out[2] = z;
      return out;
    }
    return catalog.positionOf(nearest, out);
  }

  let brightest = null;
  // The startup stars are ordered by magnitude, so the first of each constellation is its brightest.
  function brightestOf(con) {
    if (!brightest) {
      brightest = new Map();
      const { count } = catalog.tiers[0];
      for (let i = 0; i < count && brightest.size < names.size; i++) {
        const star = catalog.getStar(i);
        if (!brightest.has(star.con)) brightest.set(star.con, star.name ?? star.designation);
      }
    }
    return brightest.get(con) ?? null;
  }

  function scoreOf(query, entry) {
    if (entry.code === query) return 1;
    let best = null;
    for (const key of entry.keys) {
      let score = null;
      if (key === query) score = 1;
      else if (key.startsWith(query)) score = 0.95;
      else {
        const close = fuzzyScore(query, key);
        if (close !== null) score = 0.7 * close;
      }
      if (score !== null && (best === null || score > best)) best = score;
    }
    return best;
  }

  return {
    kind: 'constellation',
    // Selecting one lights up its figure and draws no ring.
    marker: false,
    highlight: true,

    has: (id) => entries.has(id),

    search(query, limit = 8) {
      const q = normalize(query);
      if (!q) return [];
      const hits = [];
      for (const entry of entries.values()) {
        const score = scoreOf(q, entry);
        if (score !== null) {
          hits.push({ kind: 'constellation', id: entry.con, label: entry.name, detail: entry.english, score });
        }
      }
      return hits.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)).slice(0, limit);
    },

    title(id) {
      const entry = entries.get(id);
      return entry ? { name: entry.name, also: [entry.english, entry.con] } : null;
    },

    // Names of the labelled points of a figure.
    partNames: (id) => entries.get(id)?.parts.map((p) => p.name) ?? [],

    labelPoint(id, part, out) {
      const entry = entries.get(id);
      return entry?.parts[part] ? meanPoint(entry.parts[part].stars, out) : null;
    },

    // The first label point: Serpens Caput for Serpens.
    position(id, out) {
      const entry = entries.get(id);
      return entry ? meanPoint(entry.parts[0].stars, out) : null;
    },

    constellation: (id) => (entries.has(id) ? id : null),

    rows(id) {
      const entry = entries.get(id);
      if (!entry) return [];
      const row = (label, value) => ({ label, type: 'text', value, note: null });
      return [
        row('English name', entry.english),
        row('Abbreviation', entry.con),
        row('Genitive', entry.genitive),
        row('Brightest star', brightestOf(id)),
      ];
    },

    // A constellation has no single position, so no coordinates, rise or set.
    events: () => null,

    // Judged on the figure's stars against the mathematical horizon.
    notice(id, env) {
      const entry = entries.get(id);
      if (!entry) return null;
      const m = env.sky.eqjToWorld;
      let below = 0;
      for (let i = 0; i < entry.stars.length; i++) {
        catalog.positionOf(entry.stars[i], v);
        if (m[3] * v[0] + m[4] * v[1] + m[5] * v[2] < 0) below++;
      }
      if (below === 0) return null;
      return below === entry.stars.length ? 'Below the horizon' : 'Partly below the horizon';
    },
  };
}
