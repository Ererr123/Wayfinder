import { normalize } from './designation.js';

// Lower is better; NONE means no match.
const EXACT = 0, PREFIX = 1, WORD = 2, SUBSTRING = 3, NONE = 4;

function rank(key, q) {
  if (key === q) return EXACT;
  if (key.startsWith(q)) return PREFIX;
  if (key.includes(` ${q}`)) return WORD;
  return key.includes(q) ? SUBSTRING : NONE;
}

// entries: [{ index, mag, keys }] with keys already normalised. query returns matching entries.
export function createStarSearch(entries) {
  // Brightest first, so each rank bucket comes out in magnitude order.
  const sorted = [...entries].sort((a, b) => a.mag - b.mag || a.index - b.index);

  return {
    query(text, limit = 8) {
      const q = normalize(text);
      if (!q) return [];
      const buckets = [[], [], [], []];
      for (const entry of sorted) {
        let best = NONE;
        for (const key of entry.keys) best = Math.min(best, rank(key, q));
        if (best !== NONE) buckets[best].push({ ...entry, matchRank: best });
      }
      return buckets.flat().slice(0, limit);
    },
  };
}
