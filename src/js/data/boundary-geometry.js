// Constellation boundaries, pure. An edge is [ra1, dec1, ra2, dec2, conA, conB] in B1875 hours and
// degrees: a meridian (ra1 = ra2) or a parallel running towards increasing right ascension.

const RAD = Math.PI / 180;
// The only constellation that contains the north celestial pole.
const NORTH_POLE_CON = 'UMi';

const eastward = (from, to) => (((to - from) % 24) + 24) % 24;

// Number of chords for an edge. A meridian is a great circle and needs one. A chord of a parallel
// spanning `a` radians leaves it by about a^2 / 8 * tan(dec).
function chords([ra1, dec1, ra2, dec2], maxErrorDeg) {
  if (dec1 !== dec2) return 1;
  const span = eastward(ra1, ra2) * 15 * RAD;
  const t = Math.abs(Math.tan(dec1 * RAD));
  return Math.max(1, Math.ceil(span / Math.sqrt((8 * maxErrorDeg * RAD) / Math.max(t, 1e-9))));
}

function put(out, at, m, raHours, decDeg) {
  const a = raHours * 15 * RAD, d = decDeg * RAD;
  const x = Math.cos(d) * Math.cos(a), y = Math.cos(d) * Math.sin(a), z = Math.sin(d);
  out[at] = m[0] * x + m[1] * y + m[2] * z;
  out[at + 1] = m[3] * x + m[4] * y + m[5] * z;
  out[at + 2] = m[6] * x + m[7] * y + m[8] * z;
}

// Line segments as EQJ unit vectors, six numbers each.
export function boundarySegments(edges, b1875ToJ2000, maxErrorDeg = 0.01) {
  const counts = edges.map((e) => chords(e, maxErrorDeg));
  const out = new Float32Array(6 * counts.reduce((sum, n) => sum + n, 0));
  let at = 0;
  edges.forEach((edge, i) => {
    const [ra1, dec1, ra2, dec2] = edge;
    const span = dec1 === dec2 ? eastward(ra1, ra2) : 0;
    const n = counts[i];
    for (let k = 0; k < n; k++, at += 6) {
      put(out, at, b1875ToJ2000, ra1 + (span * k) / n, dec1 + ((dec2 - dec1) * k) / n);
      put(out, at + 3, b1875ToJ2000, ra1 + (span * (k + 1)) / n, dec1 + ((dec2 - dec1) * (k + 1)) / n);
    }
  });
  return out;
}

// Parity of the boundary crossings along the meridian from the point to the north pole.
export function constellationAt(edges, raHours1875, decDeg1875) {
  const inside = new Set([NORTH_POLE_CON]);
  const flip = (con) => {
    if (!inside.delete(con)) inside.add(con);
  };
  for (const [ra1, dec1, ra2, dec2, conA, conB] of edges) {
    if (dec1 !== dec2 || dec1 <= decDeg1875) continue;
    // Half open, so a corner is counted once.
    if (eastward(ra1, raHours1875) >= eastward(ra1, ra2)) continue;
    flip(conA);
    flip(conB);
  }
  return inside.size === 1 ? inside.values().next().value : null;
}
