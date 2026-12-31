// The camera sits at the centre of a unit sphere, so depth carries no information:
// renderOrder alone decides what covers what.
export const LAYERS = Object.freeze({
  SKY: 0,
  MILKY_WAY: 10,
  GRID: 20,
  BOUNDARIES: 25,
  LINES: 30,
  STARS: 40,
  DEEP_SKY: 50,
  EXOTICS: 55,
  BODIES: 60,
  SATELLITES: 65,
  HORIZON: 100,
  RULER: 108,
  MARKER: 110,
});

// transparent must stay true even for opaque surfaces: three.js draws its opaque list first,
// which would put the horizon underneath the stars.
export const OVERLAY = Object.freeze({ transparent: true, depthTest: false, depthWrite: false });
