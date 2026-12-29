// Procedural horizon silhouette profile (altitude in degrees by compass azimuth).
// Pure ES module with no imports; wraps seamlessly across az = 0 / 360.

// Deterministic 32-bit PRNG so the same seed always reproduces the same skyline.
function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wrapDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

function circularDistDeg(a, b) {
  const d = Math.abs(a - b);
  return d > 180 ? 360 - d : d;
}

export function horizonProfile(n = 8192, seed = 1) {
  const profile = new Float32Array(n);
  const rand = mulberry32(seed);

  // Integer-frequency harmonics wrap identically at index 0 and index n,
  // avoiding any seam while producing an irregular rolling ridge.
  const harmonicSpecs = [
    [1, 0.30, 0.55],
    [2, 0.18, 0.38],
    [3, 0.12, 0.28],
    [5, 0.06, 0.16],
    [7, 0.04, 0.10],
    [11, 0.02, 0.05],
  ];
  const harmonics = harmonicSpecs.map(([freq, minAmp, maxAmp]) => ({
    freq,
    amp: minAmp + rand() * (maxAmp - minAmp),
    phase: rand() * Math.PI * 2,
  }));

  const ridgeBase = 0.85 + rand() * 0.25;
  const twoPiOverN = (Math.PI * 2) / n;

  for (let i = 0; i < n; i++) {
    const theta = i * twoPiOverN;
    let ridge = ridgeBase;
    for (let h = 0; h < harmonics.length; h++) {
      const { freq, amp, phase } = harmonics[h];
      ridge += amp * Math.sin(freq * theta + phase);
    }
    // Keep a gentle floor so the distant ground never drops below 0.2 deg.
    profile[i] = Math.max(0.2, ridge);
  }

  // Woodland is uneven: gentle stands that merge into soft canopies, thin edges, and open
  // rolling ground between. Softened crowns avoid jagged sawtooth spikes along the horizon.
  const trees = [];
  function plant(az, vigour) {
    const height = (0.24 + 0.85 * rand() * rand() + 0.30 * rand()) * vigour;
    const crownType = rand(); // blend of soft conifers and rounded broadleaf stands
    trees.push({
      az: wrapDeg(az),
      height,
      halfWidth: height * (0.26 + rand() * 0.16) + 0.10,
      exponent: crownType < 0.55 ? 0.85 : 0.62,
      wobble: 0.06 + rand() * 0.06,
      phase: rand() * Math.PI * 2,
    });
  }

  const standCount = 14 + Math.floor(rand() * 6);
  for (let c = 0; c < standCount; c++) {
    const center = rand() * 360;
    const spread = 6 + rand() * 16;
    const vigour = 0.55 + rand() * 0.55;
    const treeCount = Math.round(spread * (4 + rand() * 4));
    for (let t = 0; t < treeCount; t++) {
      // Averaging two uniforms thins the stand toward its edges.
      const offset = rand() + rand() - 1;
      plant(center + offset * spread, vigour * (1 - 0.45 * Math.abs(offset)));
    }
  }

  // A few strays break up the open ground.
  const strayCount = 16 + Math.floor(rand() * 12);
  for (let t = 0; t < strayCount; t++) plant(rand() * 360, 0.45 + rand() * 0.45);

  // Keep an unmodified copy of the ridge so every tree is rooted on the terrain
  // rather than stacking on top of an earlier overlapping tree's canopy.
  const ridge = Float32Array.from(profile);

  // Use the upper envelope of overlapping trees so silhouettes stay organic and bounded.
  const stepDeg = 360 / n;
  for (let t = 0; t < trees.length; t++) {
    const { az, halfWidth, height, exponent, wobble, phase } = trees[t];
    const minIdx = Math.floor((az - halfWidth) / stepDeg) - 1;
    const maxIdx = Math.ceil((az + halfWidth) / stepDeg) + 1;
    const baseAlt = sampleHorizon(ridge, az);

    for (let k = minIdx; k <= maxIdx; k++) {
      const idx = ((k % n) + n) % n;
      const sampleAz = idx * stepDeg;
      const dist = circularDistDeg(sampleAz, az);
      if (dist >= halfWidth) continue;

      const u = dist / halfWidth;
      // Soft cosine shoulder blended with gentle branch modulation gives rounded natural crowns.
      const dome = Math.cos(u * Math.PI * 0.5) ** exponent;
      const bough = 1 + wobble * Math.sin(u * Math.PI * 4.5 + phase) * (1 - u);
      const peakAlt = baseAlt + height * dome * bough;
      if (peakAlt > profile[idx]) {
        profile[idx] = peakAlt;
      }
    }
  }

  for (let i = 0; i < n; i++) {
    if (profile[i] < 0.2) profile[i] = 0.2;
    else if (profile[i] > 6.0) profile[i] = 6.0;
  }

  return profile;
}

export function sampleHorizon(profile, azDeg) {
  const n = profile.length;
  const wrapped = wrapDeg(azDeg);
  const pos = (wrapped / 360) * n;
  const base = Math.floor(pos);
  const i0 = base % n;
  const i1 = (i0 + 1) % n;
  const frac = pos - base;
  return profile[i0] + (profile[i1] - profile[i0]) * frac;
}
