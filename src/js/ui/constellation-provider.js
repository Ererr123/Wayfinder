// Constellations in the palette. M7 replaces this module with an object source.
import { CONSTELLATIONS } from '../data/constellations.js';
import { normalize } from '../data/designation.js';
import { matchScore } from './match.js';

// aim(vector) turns the view there and returns false if that point is below the horizon.
export function createConstellationProvider({ catalog, aim }) {
  const entries = CONSTELLATIONS.map((c) => ({ ...c, key: normalize(c.name), code: normalize(c.abbr) }));
  return {
    id: 'constellations',
    search(query, limit) {
      const q = normalize(query);
      return entries
        .map((c) => ({ c, score: c.code === q ? 1 : matchScore(q, c.key) }))
        .filter((hit) => hit.score !== null)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map(({ c, score }) => ({
          key: `constellation:${c.abbr}`,
          label: c.name,
          detail: 'Constellation',
          score,
          run() {
            const centre = catalog.constellationCentre(c.abbr, [0, 0, 0]);
            if (!centre) return `${c.name} has no stars in this catalog`;
            return aim(centre) ? null : `${c.name} is below the horizon`;
          },
        }));
    },
  };
}
