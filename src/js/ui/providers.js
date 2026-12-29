// The palette's sources. M5 to M7 add to this list; the palette itself does not change.
import { normalize } from '../data/designation.js';
import { createConstellationProvider } from './constellation-provider.js';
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

export function createProviders({ objects, catalog, choose, aim, commands }) {
  return [
    createObjectProvider({ objects, choose }),
    createConstellationProvider({ catalog, aim }),
    createCommandProvider(commands),
  ];
}

// Merged by score, then provider order, then each provider's own order.
export async function searchProviders(providers, query, limit = 8) {
  const settled = await Promise.allSettled(providers.map(async (p) => p.search(query, limit)));
  const results = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  results.sort((a, b) => b.score - a.score);
  const seen = new Set();
  return results.filter((r) => !seen.has(r.key) && seen.add(r.key)).slice(0, limit);
}
