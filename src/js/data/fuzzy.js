// Bounded Damerau-Levenshtein (optimal string alignment) distance.
// Stops early once every cell in a row already exceeds maxDist.
function boundedDistance(a, b, maxDist) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;

  let prev2 = null;
  let prev = new Int32Array(n + 1);
  let curr = new Int32Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;
      let d = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      if (ins < d) d = ins;
      if (sub < d) d = sub;
      // Adjacent transposition counts as a single edit.
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) {
        const trans = prev2[j - 2] + 1;
        if (trans < d) d = trans;
      }
      curr[j] = d;
      if (d < rowMin) rowMin = d;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev2;
    prev2 = prev;
    prev = curr;
    curr = tmp || new Int32Array(n + 1);
  }
  return prev[n];
}

// Both query and candidate are expected to be pre-normalised with M2's normalize().
// Returns a score in (0, 1] or null when outside the edit budget.
export function fuzzyScore(query, candidate) {
  if (typeof query !== 'string' || typeof candidate !== 'string') return null;
  const len = query.length;
  if (len < 4 || candidate.length === 0) return null;

  const maxDist = len <= 5 ? 1 : 2;
  let dist = boundedDistance(query, candidate, maxDist);
  if (candidate.length > len) {
    const prefixDist = boundedDistance(query, candidate.slice(0, len), maxDist);
    if (prefixDist < dist) dist = prefixDist;
  }
  if (dist > maxDist) return null;
  return 1 - dist / len;
}
