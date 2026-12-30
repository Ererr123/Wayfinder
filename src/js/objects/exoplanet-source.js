// Searchable ObjectSource for all confirmed NASA Exoplanet Archive host systems.
// Zero sky-dome clutter (marker: false); positions are real J2000 coordinates.
// Allows searching and inspecting famous non-HYG hosts like TRAPPIST-1 & Kepler-186 in 3D!
import { raDecToVec } from '../astro/frames.js';
import { normalize } from '../data/designation.js';
import { fuzzyScore } from '../data/fuzzy.js';
import { getExoplanetHosts, isExoplanetCatalogLoaded, loadExoplanetCatalog } from '../data/systems.js';

const CATALOG_NUMBER = /^(hip|hd) ?0*[1-9]\d*$/;

export function createExoplanetSource(baseUrl = '/') {
  const byName = new Map();
  const vecCache = new Map();

  function ensureIndex() {
    if (byName.size > 0 || !isExoplanetCatalogLoaded()) return;
    for (const h of getExoplanetHosts()) {
      const key = normalize(h.name);
      if (key && !byName.has(key)) byName.set(key, h);
    }
  }

  function hostOf(id) {
    ensureIndex();
    return byName.get(normalize(id)) ?? null;
  }

  function vecOf(h, out) {
    if (!Number.isFinite(h.ra) || !Number.isFinite(h.dec)) return null;
    let cached = vecCache.get(h.name);
    if (!cached) {
      cached = raDecToVec(h.ra / 15, h.dec, [0, 0, 0]);
      vecCache.set(h.name, cached);
    }
    out[0] = cached[0];
    out[1] = cached[1];
    out[2] = cached[2];
    return out;
  }

  return {
    kind: 'exosystem',
    marker: true,
    ready: () => loadExoplanetCatalog(baseUrl).then((data) => {
      ensureIndex();
      return data;
    }),
    has: (id) => Boolean(hostOf(id)),
    entry: (id) => hostOf(id),
    framingFov: () => 0.35,
    pickables: () => [],

    search(query, limit = 6) {
      ensureIndex();
      if (byName.size === 0) return [];
      const q = normalize(query);
      if (!q || q.length < 2) return [];
      const hits = [];
      for (const h of getExoplanetHosts()) {
        const c = normalize(h.name);
        let s = null;
        if (c === q) s = 1;
        else if (c.startsWith(q)) s = 0.90;
        else if (c.includes(q) && q.length >= 4) s = 0.78;
        else if (q.length >= 5 && !CATALOG_NUMBER.test(q)) { // a similar number is another star
          const fz = fuzzyScore(q, c);
          if (fz !== null && fz >= 0.72) s = 0.65 * fz;
        }
        if (s !== null) {
          const cnt = h.planets.length;
          hits.push({
            kind: 'exosystem',
            id: h.name,
            label: h.name,
            detail: `${cnt} confirmed exoplanet${cnt === 1 ? '' : 's'}`,
            score: s,
          });
        }
      }
      return hits.sort((a, b) => b.score - a.score).slice(0, limit);
    },

    title(id) {
      const h = hostOf(id);
      if (!h) return null;
      const also = [];
      if (h.hip) also.push(`HIP ${h.hip}`);
      if (h.hd) also.push(`HD ${h.hd}`);
      return { name: h.name, also };
    },

    position(id, out) {
      const h = hostOf(id);
      return h ? vecOf(h, out) : null;
    },

    magnitude: () => null,
    constellation: () => null,

    rows(id) {
      const h = hostOf(id);
      if (!h) return [];
      const row = (label, type, value) => ({ label, type, value, note: null });
      const rows = [
        row('Confirmed planets', 'text', String(h.planets.length)),
      ];
      if (Number.isFinite(h.teff)) rows.push(row('Star temp.', 'text', `${Math.round(h.teff).toLocaleString('en-US')} K`));
      if (Number.isFinite(h.radSolar)) rows.push(row('Star radius', 'text', `${h.radSolar.toFixed(2)} R☉`));
      if (Number.isFinite(h.massSolar)) rows.push(row('Star mass', 'text', `${h.massSolar.toFixed(2)} M☉`));
      rows.push(row('Source', 'text', h.source));
      return rows;
    },

    notice: (id) => {
      const h = hostOf(id);
      return h ? `Host star with ${h.planets.length} confirmed exoplanet${h.planets.length === 1 ? '' : 's'} (NASA Exoplanet Archive).` : null;
    },
  };
}
