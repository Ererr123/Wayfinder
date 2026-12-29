// One front door for everything that can be searched and selected (M5 design, section 2).
// Sources register by kind; the interface never branches on what a selection is.
import * as Astronomy from 'astronomy-engine';
import { applyMat3, vecToRaDec } from '../astro/frames.js';
import { riseTransitSet } from '../astro/rise-set.js';

// IAU constellation abbreviation of the object's J2000 position.
function defaultConstellation(id) {
  const v = this.position(id, [0, 0, 0]);
  if (!v) return null;
  const [raHours, decDeg] = vecToRaDec(v, [0, 0]);
  return Astronomy.Constellation(raHours, decDeg).symbol;
}

// env = { utcMs, latDeg, lonDeg, sky }, with sky the sky-model state.
function defaultEvents(id, env) {
  const v = this.position(id, [0, 0, 0]);
  if (!v) return null;
  const [raHours, decDeg] = vecToRaDec(applyMat3(env.sky.eqjToEqd, v, v), [0, 0]);
  return riseTransitSet({
    raHours, decDeg, latDeg: env.latDeg, lstHours: env.sky.lstHours, utcMs: env.utcMs,
  });
}

// Fills the optional methods a source leaves out, without copying or changing the source.
function withDefaults(source) {
  const filled = Object.create(source);
  if (!source.constellation) Object.defineProperty(filled, 'constellation', { value: defaultConstellation });
  if (!source.events) Object.defineProperty(filled, 'events', { value: defaultEvents });
  return filled;
}

// Longer than any real token; links are untrusted.
const MAX_TOKEN_LENGTH = 128;

export function createObjectRegistry(sources = []) {
  const byKind = new Map(); // insertion order is the search tie-break

  function add(source) {
    if (byKind.has(source.kind)) throw new Error(`Object source already registered: ${source.kind}`);
    byKind.set(source.kind, withDefaults(source));
  }
  sources.forEach(add);

  const get = (kind) => byKind.get(kind) ?? null;

  return {
    add,
    get,

    // Always a Promise. A source that fails contributes nothing; the rest still answer.
    async search(query, limit = 8) {
      const settled = await Promise.allSettled(
        [...byKind.values()].map(async (source) => source.search(query, limit)),
      );
      const hits = settled.flatMap((r) => (r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : []));
      // The sort is stable: equal scores keep source order, then each source's own order.
      hits.sort((a, b) => b.score - a.score);
      const seen = new Set();
      return hits.filter((hit) => {
        const key = `${hit.kind}:${hit.id}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).slice(0, limit);
    },

    // 'kind:token' naming the object in a link, or null. A token holds no array position, so it
    // stays valid when the catalogs are rebuilt. A source whose ids are positions gives its own
    // token(id) and resolveToken(token); for the others the id is the token.
    token(selection) {
      const source = selection ? byKind.get(selection.kind) : undefined;
      if (!source || !source.has(selection.id)) return null;
      const token = source.token ? source.token(selection.id) : String(selection.id);
      return token === null ? null : `${selection.kind}:${token}`;
    },

    // Promise of the selection a token names, or of null. Never rejects.
    async resolve(text) {
      if (typeof text !== 'string' || text.length > 2 * MAX_TOKEN_LENGTH) return null;
      const colon = text.indexOf(':');
      const token = text.slice(colon + 1);
      const source = byKind.get(text.slice(0, colon));
      if (colon < 0 || !source || !token || token.length > MAX_TOKEN_LENGTH) return null;
      try {
        let id;
        if (source.resolveToken) id = await source.resolveToken(token);
        else id = source.has(token) ? token : null;
        return id === null ? null : { kind: source.kind, id };
      } catch {
        return null;
      }
    },

    same(a, b) {
      if (!a || !b) return !a && !b;
      return a.kind === b.kind && a.id === b.id;
    },

    // Called every frame, so it must not allocate.
    position(selection, out) {
      const source = selection ? byKind.get(selection.kind) : undefined;
      return source ? source.position(selection.id, out) : null;
    },

    describe(selection, env) {
      const source = selection ? byKind.get(selection.kind) : undefined;
      if (!source || !source.has(selection.id)) return null;
      const { id } = selection;
      return {
        title: source.title(id),
        notice: source.notice?.(id, env) ?? null,
        rows: source.rows(id, env),
        // null tells the inspector to leave out the rows that need a position.
        events: source.position(id, [0, 0, 0]) ? source.events(id, env) : null,
      };
    },
  };
}
