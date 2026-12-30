// Stars as an object source. Ids are the catalog's global indices; link tokens are 'hipN' or
// 'hygN', which survive a rebuild of the catalog.
import { bayerFlamsteed, normalize } from '../data/designation.js';
import { fuzzyScore } from '../data/fuzzy.js';

const CATALOG_NUMBER = /^(hip|hd) ?0*[1-9]\d*$/;
const TOKEN = /^(hip|hyg)(0|[1-9]\d{0,8})$/;
const MATCH_BASE = [1.0, 0.9, 0.78, 0.6]; // exact, prefix, word, substring — keeps exact codes like "Ori" above "β Ori"
const RANK_STEP = 0.005;
const FUZZY_CAP = 0.7;

export function createStarSource(catalog) {
  // Plain loops, no closures: position() runs every frame.
  function tierOf(id) {
    const { tiers } = catalog;
    if (!Number.isInteger(id)) return null;
    for (let i = 0; i < tiers.length; i++) {
      if (id >= tiers[i].offset && id < tiers[i].offset + tiers[i].count) return tiers[i];
    }
    return null;
  }

  const toHit = (index, label, score) => {
    const star = catalog.getStar(index);
    return { kind: 'star', id: index, label, detail: (star.name && bayerFlamsteed(star)) || '', score };
  };

  function find(query, limit) {
    const hits = catalog.search(query, limit).map((h, rank) => {
      const base = MATCH_BASE[h.matchRank] ?? 1.0;
      return toHit(h.index, h.label, base - rank * RANK_STEP);
    });
    const q = normalize(query);
    if (hits.length >= limit || CATALOG_NUMBER.test(q)) return hits;

    // Typo tolerance over proper names, always ranked below a real match.
    const taken = new Set(hits.map((h) => h.id));
    const close = [];
    for (const { index, name, key, mag } of catalog.properNames()) {
      const score = taken.has(index) ? null : fuzzyScore(q, key);
      if (score !== null) close.push({ index, name, mag, score: FUZZY_CAP * score });
    }
    close.sort((a, b) => b.score - a.score || a.mag - b.mag);
    for (const c of close.slice(0, limit - hits.length)) hits.push(toHit(c.index, c.name, c.score));
    return hits;
  }

  return {
    kind: 'star',

    has: (id) => tierOf(id) !== null,

    // Loading is owned here: a HIP or HD miss fetches the deep tier and asks again.
    // Timing is the interface's: it debounces typing (so "hip 3" fetches nothing on the way
    // to "hip 32349") and drops answers to text that has since changed.
    search(query, limit = 8) {
      const hits = find(query, limit);
      if (hits.length || catalog.deepState === 'ready' || !CATALOG_NUMBER.test(normalize(query))) return hits;
      return catalog.loadDeep().then(() => find(query, limit));
    },

    // HIP where it names this very star (components can share one), else the HYG id.
    token(id) {
      const star = catalog.getStar(id);
      if (!star) return null;
      return star.hip && catalog.hipOwner(star.hip) === id ? `hip${star.hip}` : `hyg${star.id}`;
    },

    // Loads the deep tier if the startup stars do not have it.
    resolveToken(token) {
      const match = TOKEN.exec(token);
      if (!match) return null;
      const number = Number(match[2]);
      if (match[1] === 'hip' && !number) return null;
      const find = () => {
        const index = match[1] === 'hip' ? catalog.hipOwner(number) : catalog.indexOfId(number);
        return index < 0 ? null : index;
      };
      const index = find();
      if (index !== null || catalog.deepState === 'ready') return index;
      return catalog.loadDeep().then(find);
    },

    title(id) {
      const star = catalog.getStar(id);
      if (!star) return null;
      const name = star.name ?? star.designation;
      const also = [
        bayerFlamsteed(star),
        star.hip && `HIP ${star.hip}`,
        star.hd && `HD ${star.hd}`,
        star.hr && `HR ${star.hr}`,
        star.gl,
      ].filter((label) => label && label !== name);
      return { name, also };
    },

    position(id, out) {
      const tier = tierOf(id);
      if (!tier) return null;
      const i = (id - tier.offset) * 3;
      out[0] = tier.pos[i];
      out[1] = tier.pos[i + 1];
      out[2] = tier.pos[i + 2];
      return out;
    },

    magnitude(id) {
      const tier = tierOf(id);
      return tier ? tier.mag[id - tier.offset] : null;
    },

    framingFov: () => 0.15,

    // The catalog's own assignment, which matches the Bayer and Flamsteed labels.
    constellation: (id) => catalog.getStar(id)?.con ?? null,

    rows(id) {
      const star = catalog.getStar(id);
      if (!star) return [];
      const row = (label, type, value, note = null) => ({ label, type, value, note });
      let temperatureNote = null;
      if (star.tempK !== null) temperatureNote = star.ci === null ? 'from spectral type' : 'derived from B-V';
      return [
        row('Magnitude', 'magnitude', star.mag),
        row('B-V', 'number', star.ci),
        row('Temperature', 'kelvin', star.tempK, temperatureNote),
        row('Spectral type', 'text', star.spect),
        // value null hides a row, EXCEPT when note is set: then the note is shown in its place.
        row('Distance', 'parsecs', star.distPc, star.distPc === null ? 'unknown' : null),
      ];
    },
  };
}
