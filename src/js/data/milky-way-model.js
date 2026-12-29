// Noise-free Milky Way brightness model from design section 6.2.
// Coordinates and strengths are artistic; anchors are checked against J2000 positions in unit tests.
// Kept as plain data so a GLSL bake shader can be generated directly from MILKY_WAY.

const DEG2RAD = Math.PI / 180;

// Normaliser mapping the brightest Sagittarius cloud peak (~1.75) to 1.
// Applied by callers/shaders, never inside milkyWayDensity.
export const MILKY_WAY_SCALE = 1.75;

const disc = {
  bOffset: -0.5,
  hzBase: 4.2,
  hzAmp: 1.6,
  knots: [
    [0, 0.80],
    [15, 0.74],
    [30, 0.66],
    [45, 0.52],
    [60, 0.46],
    [80, 0.50],
    [100, 0.38],
    [120, 0.32],
    [140, 0.24],
    [160, 0.18],
    [180, 0.16],
    [200, 0.18],
    [220, 0.21],
    [240, 0.27],
    [260, 0.36],
    [280, 0.52],
    [300, 0.56],
    [320, 0.62],
    [340, 0.72],
  ],
};

const thick = {
  gain: 0.10,
  hz: 14,
};

const bulge = { l: 1, b: -1, sx: 11, sy: 6.5, rot: 0, strength: 0.90 };

const clouds = [
  { name: "Large Sagittarius cloud (Baade's Window)", l: 1.5, b: -4.0, sx: 3.5, sy: 2.2, rot: 0, strength: 0.55 },
  { name: 'Small Sagittarius cloud, M24', l: 12.6, b: -1.4, sx: 0.9, sy: 0.5, rot: 0, strength: 0.50 },
  { name: 'Scorpius tail, M6/M7 field', l: 355, b: -3.5, sx: 3.0, sy: 1.8, rot: 0, strength: 0.25 },
  { name: 'Scutum cloud, M11', l: 27, b: -2.8, sx: 3.0, sy: 1.9, rot: 0, strength: 0.42 },
  { name: 'Cygnus cloud, Albireo to Sadr', l: 71, b: 3.0, sx: 7.0, sy: 2.6, rot: 0, strength: 0.38 },
  { name: 'North America Nebula field', l: 85.5, b: -1.0, sx: 2.0, sy: 1.5, rot: 0, strength: 0.12 },
  { name: 'Cassiopeia', l: 118, b: -1.0, sx: 8.0, sy: 3.0, rot: 0, strength: 0.06 },
  { name: 'Perseus, Double Cluster', l: 134.6, b: -3.7, sx: 4.0, sy: 2.5, rot: 0, strength: 0.07 },
  { name: 'Puppis', l: 248, b: -1.0, sx: 10, sy: 4.0, rot: 0, strength: 0.08 },
  { name: 'Carina, Eta Carinae', l: 287.6, b: -0.7, sx: 3.5, sy: 1.8, rot: 0, strength: 0.38 },
  { name: 'Centaurus', l: 312, b: -1.0, sx: 6.0, sy: 2.5, rot: 0, strength: 0.12 },
  { name: 'Norma cloud', l: 329.5, b: -2.2, sx: 4.0, sy: 2.0, rot: 0, strength: 0.25 },
  { name: 'Ara', l: 340, b: -2.5, sx: 4.0, sy: 2.0, rot: 0, strength: 0.12 },
];

const magellanic = [
  { name: 'LMC body', l: 280.5, b: -32.9, sx: 2.0, sy: 1.7, rot: 0, strength: 0.45 },
  { name: 'LMC bar', l: 280.5, b: -32.9, sx: 1.5, sy: 0.4, rot: 20, strength: 0.35 },
  { name: 'SMC', l: 302.8, b: -44.3, sx: 1.3, sy: 0.8, rot: 45, strength: 0.30 },
];

// Great Rift knots ordered ascending in unwrapped longitude from 303 through 0 to 84.
const rift = {
  fadeDeg: 6,
  knots: [
    { l: 303, path: -0.1, width: 1.2, depth: 0.7 },
    { l: 316, path: 0.0, width: 1.3, depth: 0.8 },
    { l: 330, path: 0.2, width: 1.4, depth: 1.0 },
    { l: 342, path: 0.6, width: 1.6, depth: 1.2 },
    { l: 352, path: 1.2, width: 2.0, depth: 1.6 },
    { l: 0, path: 2.0, width: 2.3, depth: 1.9 },
    { l: 8, path: 2.6, width: 2.6, depth: 1.9 },
    { l: 18, path: 3.2, width: 2.7, depth: 1.9 },
    { l: 28, path: 3.0, width: 2.8, depth: 2.0 },
    { l: 38, path: 2.2, width: 2.4, depth: 1.6 },
    { l: 48, path: 1.4, width: 2.0, depth: 1.3 },
    { l: 58, path: 0.8, width: 1.7, depth: 1.1 },
    { l: 68, path: 0.4, width: 1.5, depth: 1.0 },
    { l: 76, path: 0.8, width: 1.5, depth: 1.0 },
    { l: 84, path: 0.2, width: 1.6, depth: 1.1 },
  ],
};

const dust = {
  midplane: {
    base: 0.3,
    amp: 0.8,
    bOffset: -0.5,
    sigma: 1.6,
  },
  clouds: [
    { name: 'Coalsack', l: 302.8, b: 0.0, sx: 2.2, sy: 1.7, rot: 0, tau: 2.0 },
    { name: 'Northern Coalsack', l: 82, b: 0.3, sx: 2.5, sy: 1.8, rot: 0, tau: 1.0 },
    { name: 'Cygnus-Cepheus lanes', l: 93, b: 3.0, sx: 3.5, sy: 1.5, rot: 0, tau: 0.7 },
    { name: 'Aquila Rift core, W40', l: 28.8, b: 3.8, sx: 3.5, sy: 2.2, rot: 0, tau: 1.2 },
    { name: 'Serpens', l: 31.6, b: 5.3, sx: 1.5, sy: 1.0, rot: 0, tau: 0.8 },
    { name: 'Pipe Nebula, bowl', l: 1.0, b: 4.0, sx: 1.3, sy: 1.1, rot: 0, tau: 1.6 },
    { name: 'Pipe Nebula, stem', l: 358.7, b: 5.5, sx: 2.4, sy: 0.5, rot: -40, tau: 1.6 },
    { name: 'Rho Ophiuchi', l: 353.2, b: 16.8, sx: 2.2, sy: 1.6, rot: 0, tau: 1.2 },
    { name: 'Rho Ophiuchi streamers', l: 357, b: 13, sx: 5.0, sy: 0.8, rot: -35, tau: 0.7 },
    { name: 'Norma-Ara lane', l: 337, b: -0.3, sx: 4.0, sy: 1.3, rot: 0, tau: 0.6 },
    { name: 'Vela ridge', l: 265, b: 0.5, sx: 5.0, sy: 1.6, rot: 0, tau: 0.6 },
    { name: 'Taurus', l: 172, b: -15, sx: 5.0, sy: 3.5, rot: 0, tau: 0.9 },
  ],
};

export const MILKY_WAY = { disc, thick, bulge, clouds, rift, dust, magellanic };

function wrap360(deg) {
  return ((deg % 360) + 360) % 360;
}

function wrap180(deg) {
  return ((deg + 180) % 360 + 360) % 360 - 180;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function sech(x) {
  return 1 / Math.cosh(x);
}

function evalGaussian(lDeg, bDeg, c) {
  const dx = wrap180(lDeg - c.l) * Math.cos(c.b * DEG2RAD);
  const dy = bDeg - c.b;
  const a = c.rot * DEG2RAD;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  // Rotate offset into the component's local frame (component rotated CCW from +l toward +b).
  const x = dx * ca + dy * sa;
  const y = -dx * sa + dy * ca;
  return Math.exp(-0.5 * ((x * x) / (c.sx * c.sx) + (y * y) / (c.sy * c.sy)));
}

function sampleDiscProfile(lDeg) {
  const l = wrap360(lDeg);
  const knots = MILKY_WAY.disc.knots;
  const n = knots.length;
  for (let i = 0; i < n; i++) {
    const k0 = knots[i];
    const k1 = knots[(i + 1) % n];
    const l0 = k0[0];
    const l1 = i + 1 < n ? k1[0] : 360;
    if (l >= l0 && l <= l1) {
      const t = smoothstep(l0, l1, l);
      return k0[1] + (k1[1] - k0[1]) * t;
    }
  }
  return knots[0][1];
}

function sampleRiftTau(lDeg, bDeg) {
  const l = wrap360(lDeg);
  const u = l < 180 ? l + 360 : l;
  const knots = MILKY_WAY.rift.knots;
  const fade = MILKY_WAY.rift.fadeDeg;
  const uStart = knots[0].l;
  const uEnd = knots[knots.length - 1].l + 360;

  if (u <= uStart - fade || u >= uEnd + fade) return 0;

  let path;
  let width;
  let depth;
  let fadeGain = 1;

  if (u < uStart) {
    const k = knots[0];
    path = k.path;
    width = k.width;
    depth = k.depth;
    fadeGain = smoothstep(uStart - fade, uStart, u);
  } else if (u > uEnd) {
    const k = knots[knots.length - 1];
    path = k.path;
    width = k.width;
    depth = k.depth;
    fadeGain = 1 - smoothstep(uEnd, uEnd + fade, u);
  } else {
    for (let i = 0; i < knots.length - 1; i++) {
      const k0 = knots[i];
      const k1 = knots[i + 1];
      const l0 = k0.l < 180 ? k0.l + 360 : k0.l;
      const l1 = k1.l < 180 ? k1.l + 360 : k1.l;
      if (u >= l0 && u <= l1) {
        const t = smoothstep(l0, l1, u);
        path = k0.path + (k1.path - k0.path) * t;
        width = k0.width + (k1.width - k0.width) * t;
        depth = k0.depth + (k1.depth - k0.depth) * t;
        break;
      }
    }
  }

  const db = bDeg - path;
  return fadeGain * depth * Math.exp(-(db * db) / (2 * width * width));
}

export function milkyWayDensity(lDeg, bDeg) {
  const lRad = wrap360(lDeg) * DEG2RAD;
  const cosL = Math.cos(lRad);
  const d = sampleDiscProfile(lDeg);

  const hz = MILKY_WAY.disc.hzBase + MILKY_WAY.disc.hzAmp * (1 - cosL) / 2;
  let light = d * sech((bDeg - MILKY_WAY.disc.bOffset) / hz);
  light += MILKY_WAY.thick.gain * d * sech(bDeg / MILKY_WAY.thick.hz);
  light += MILKY_WAY.bulge.strength * evalGaussian(lDeg, bDeg, MILKY_WAY.bulge);

  for (const c of MILKY_WAY.clouds) {
    light += c.strength * evalGaussian(lDeg, bDeg, c);
  }

  const mp = MILKY_WAY.dust.midplane;
  const dmp = bDeg - mp.bOffset;
  let tau = (mp.base + mp.amp * (1 + cosL) / 2) * Math.exp(-(dmp * dmp) / (2 * mp.sigma * mp.sigma));
  tau += sampleRiftTau(lDeg, bDeg);

  for (const dc of MILKY_WAY.dust.clouds) {
    tau += dc.tau * evalGaussian(lDeg, bDeg, dc);
  }

  let magellanicLight = 0;
  for (const m of MILKY_WAY.magellanic) {
    magellanicLight += m.strength * evalGaussian(lDeg, bDeg, m);
  }

  return light * Math.exp(-tau) + magellanicLight;
}
