// The palette's sources. M5 to M7 add to this list; the palette itself does not change.
import { normalize } from '../data/designation.js';
import { getAllLoadedMoons, getExoplanetHosts } from '../data/systems.js';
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

function createMoonSearchProvider({ openMoon }) {
  if (!openMoon) return null;
  const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
  return {
    id: 'moons',
    search(query, limit = 6) {
      const q = normalize(query);
      if (!q || q.length < 2) return [];
      const hits = [];
      for (const { parentId, moon } of getAllLoadedMoons()) {
        // Native sky ephemeris bodies (Moon, Io, Europa, Ganymede, Callisto) already appear in Objects.
        if (['moon', 'io', 'europa', 'ganymede', 'callisto'].includes(moon.id)) continue;
        const c = normalize(moon.name);
        if (!c) continue;
        let score = null;
        if (c === q) score = 0.99;
        else if (c.startsWith(q)) score = 0.88;
        else if (c.includes(q) && q.length >= 4) score = 0.72;
        if (score !== null) {
          const diamKm = (moon.radiusKm ?? 0) * 2;
          const diam = diamKm >= 20 ? `${Math.round(diamKm).toLocaleString('en-US')} km` : `${diamKm.toFixed(1)} km`;
          hits.push({
            key: `moon:${parentId}:${moon.id}`,
            label: moon.name,
            detail: `${moon.isMajor === false ? 'Irregular moon' : 'Moon'} of ${cap(parentId)} · ${diam}`,
            value: '3D',
            score,
            run: () => openMoon(parentId, moon),
          });
        }
      }
      hits.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
      return hits.slice(0, limit);
    },
  };
}

function createExoplanetSearchProvider({ openExoplanet }) {
  if (!openExoplanet) return null;
  return {
    id: 'exoplanets',
    search(query, limit = 6) {
      const q = normalize(query);
      if (!q || q.length < 4) return [];
      const hosts = getExoplanetHosts();
      if (!hosts.length) return [];
      const hits = [];
      for (let i = 0; i < hosts.length; i++) {
        const h = hosts[i];
        const hn = normalize(h.name);
        if (!q.startsWith(hn) && !hn.startsWith(q.slice(0, Math.min(q.length, 4)))) continue;
        for (let j = 0; j < h.planets.length; j++) {
          const p = h.planets[j];
          const pn = normalize(p.name);
          let score = null;
          if (pn === q) score = 0.995;
          else if (pn.startsWith(q) && q.length >= hn.length + 1) score = 0.89;
          if (score !== null) {
            const bits = [];
            if (Number.isFinite(p.radEarth)) bits.push(`${p.radEarth.toFixed(2)} R⊕`);
            if (Number.isFinite(p.eqTempK)) bits.push(`~${Math.round(p.eqTempK)} K`);
            hits.push({
              key: `exoplanet:${p.name}`,
              label: p.name,
              detail: `Confirmed exoplanet · ${h.name}${bits.length ? ` (${bits.join(', ')})` : ''}`,
              value: '3D',
              score,
              run: () => openExoplanet(h.name, p.name),
            });
          }
        }
      }
      hits.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
      return hits.slice(0, limit);
    },
  };
}

export function createProviders({
  objects, choose, commands, aim, parseCoords, formatCoords, openPinNew, openMoon, openExoplanet,
}) {
  const list = [
    createObjectProvider({ objects, choose }),
    createCommandProvider(commands),
  ];
  const moons = createMoonSearchProvider({ openMoon });
  if (moons) list.push(moons);
  const exoplanets = createExoplanetSearchProvider({ openExoplanet });
  if (exoplanets) list.push(exoplanets);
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
