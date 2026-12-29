// The palette's sources. M5 to M7 add to this list; the palette itself does not change.
import { normalize } from '../data/designation.js';
import { matchScore } from './match.js';

// choose(selection) selects an object and turns the view to it.
function createObjectProvider({ objects, choose }) {
  return {
    id: 'objects',
    async search(query, limit) {
      const hits = await objects.search(query, limit);
      return hits.map((hit) => {
        const magnitude = objects.get(hit.kind).magnitude?.(hit.id);
        return {
          key: `${hit.kind}:${hit.id}`,
          label: hit.label,
          detail: hit.detail,
          value: Number.isFinite(magnitude) ? `mag ${magnitude.toFixed(2)}` : '',
          score: hit.score,
          run: () => { choose({ kind: hit.kind, id: hit.id }); },
        };
      });
    },
  };
}

// commands() lists what can be done now, as { id, label, run }.
function createCommandProvider(commands) {
  return {
    id: 'commands',
    search(query, limit) {
      const q = normalize(query);
      return commands()
        .map((command) => ({ command, score: matchScore(q, normalize(command.label)) }))
        .filter((hit) => hit.score !== null)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map(({ command, score }) => ({
          key: `command:${command.id}`,
          label: command.label,
          detail: 'Command',
          score,
          run: () => { command.run(); },
        }));
    },
  };
}

function createCoordProvider({ parseCoords, formatCoords, aim, openPinNew }) {
  if (!parseCoords) return null;
  return {
    id: 'coords',
    search(query) {
      const parsed = parseCoords(query);
      if (!parsed) return [];
      const label = formatCoords
        ? formatCoords(parsed.raHours, parsed.decDeg)
        : `${parsed.raHours.toFixed(3)}h ${parsed.decDeg.toFixed(2)}°`;
      const hits = [{
        key: `coord:go:${label}`,
        label: `Go to ${label}`,
        detail: 'J2000 coordinates',
        value: 'Jump',
        score: 0.98,
        run: () => { aim?.(parsed.vec); },
      }];
      if (openPinNew) {
        hits.push({
          key: `coord:pin:${label}`,
          label: `Pin custom name at ${label}`,
          detail: 'Save local marker / gift-star coordinates',
          value: 'Pin',
          score: 0.97,
          run: () => { openPinNew({ raHours: parsed.raHours, decDeg: parsed.decDeg }); },
        });
      }
      return hits;
    },
  };
}

export function createProviders({ objects, choose, commands, aim, parseCoords, formatCoords, openPinNew }) {
  const list = [
    createObjectProvider({ objects, choose }),
    createCommandProvider(commands),
  ];
  const coords = createCoordProvider({ parseCoords, formatCoords, aim, openPinNew });
  if (coords) list.push(coords);
  return list;
}

// Merged by score, then provider order, then each provider's own order.
export async function searchProviders(providers, query, limit = 8) {
  const settled = await Promise.allSettled(providers.map(async (p) => p.search(query, limit)));
  const results = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  results.sort((a, b) => b.score - a.score);
  const seen = new Set();
  return results.filter((r) => !seen.has(r.key) && seen.add(r.key)).slice(0, limit);
}
