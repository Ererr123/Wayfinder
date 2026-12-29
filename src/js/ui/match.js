// Scores for short, fixed lists: command names and constellation names.
import { fuzzyScore } from '../data/fuzzy.js';

// Both arguments already normalised. Returns 0..1, or null for no match.
export function matchScore(query, candidate) {
  if (!query) return null;
  if (candidate === query) return 1;
  if (candidate.startsWith(query)) return 0.9;
  if (candidate.includes(` ${query}`)) return 0.8;
  if (query.length >= 3 && candidate.includes(query)) return 0.6;
  const close = fuzzyScore(query, candidate);
  return close === null ? null : 0.5 * close;
}
