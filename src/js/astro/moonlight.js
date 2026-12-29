// Scattered moonlight after Krisciunas and Schaefer (1991), PASP 103, 1033:
//   https://articles.adsabs.harvard.edu/pdf/1991PASP..103.1033K   (equations 1, 3, 15, 20, 21)
// Limiting magnitude from sky brightness: http://unihedron.com/projects/darksky/NELM2BCalc.html
// Brightness B is in nanolamberts, V in magnitudes per square arcsecond.

const RAD = Math.PI / 180;

// Extinction coefficient, mag per air mass. A design choice; the paper's Mauna Kea value is 0.172.
export const EXTINCTION_K = 0.20;
// Artistic: without it a high full Moon outshines the scene's civil twilight.
export const DISPLAY_SCALE = 0.35;

// Scene luminance of a dark sky and its brightness in nL; the power fits the Bortle table of night-sky.js.
const SCENE_DARK = 0.0105;
const DARK_NL = 54;
const SCENE_POWER = 0.51;

// The zenith value scales the whole dome, so it must not peak when the Moon happens to pass
// overhead: the scattering angle is held at this or more, which leaves out the aureole.
const MIN_SEPARATION_DEG = 30;

const airMass = (zenithDeg) => 1 / Math.sqrt(1 - 0.96 * Math.sin(Math.min(90, zenithDeg) * RAD) ** 2);

// Equation 15. phaseAngleDeg is 0 at full Moon. Separations under MIN_SEPARATION_DEG are raised to
// it (the paper's function holds above 10 deg); the opposition surge near full is ignored.
export function lunarSkyBrightness({ phaseAngleDeg, sepDeg, moonZenithDeg, skyZenithDeg = 0, k = EXTINCTION_K }) {
  const a = Math.abs(phaseAngleDeg);
  const illuminance = 10 ** (-0.4 * (3.84 + 0.026 * a + 4e-9 * a ** 4));
  const rho = Math.max(MIN_SEPARATION_DEG, sepDeg);
  const scatter = 10 ** 5.36 * (1.06 + Math.cos(rho * RAD) ** 2) + 10 ** (6.15 - rho / 40);
  return scatter * illuminance
    * 10 ** (-0.4 * k * airMass(moonZenithDeg))
    * (1 - 10 ** (-0.4 * k * airMass(skyZenithDeg)));
}

const smoothstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Zenith sky brightness added by the Moon. Neither fade is in the paper: the one over the first
// 6 deg of altitude keeps the light from switching on at moonrise, and the one from phase angle
// 150 to 170 deg takes it to zero at new Moon, far outside the fitted phase curve.
export function moonSkyBrightness(moonAltDeg, phaseAngleDeg, eclipseFactor = 1) {
  if (!(moonAltDeg > 0)) return 0;
  const zenith = 90 - moonAltDeg;
  return lunarSkyBrightness({ phaseAngleDeg, sepDeg: zenith, moonZenithDeg: zenith })
    * smoothstep(0, 6, moonAltDeg) * (1 - smoothstep(150, 170, Math.abs(phaseAngleDeg))) * eclipseFactor;
}

export const nightBrightness = (luminance) => DARK_NL * (luminance / SCENE_DARK) ** (1 / SCENE_POWER);

// Scene luminance to add at the zenith over a night sky of luminance `night`.
export function moonZenithLuminance(night, moonNl) {
  if (!(moonNl > 0)) return 0;
  const total = SCENE_DARK * ((nightBrightness(night) + moonNl) / DARK_NL) ** SCENE_POWER;
  return DISPLAY_SCALE * (total - night);
}

export const skyMagnitude = (nl) => (20.7233 - Math.log(nl / 34.08)) / 0.92104;

export const limitFromSky = (v) => 7.93 - 5 * Math.log10(10 ** (4.316 - v / 5) + 1);

// Magnitudes of limit lost to the Moon, from true (unscaled) brightness.
export function moonDrop(night, moonNl) {
  if (!(moonNl > 0)) return 0;
  const dark = nightBrightness(night);
  return limitFromSky(skyMagnitude(dark)) - limitFromSky(skyMagnitude(dark + moonNl));
}

// Magnitudes a site with naked-eye limit nelm really loses. moonDrop alone, taken off the site's
// limit, leaves a dark site deeper under a bright Moon than a poorer one, though both skies are
// then almost the same. So the limit moves to that of the whole sky's brightness, and the site's
// own excess over the formula counts only for the share of the sky that is still its own.
export function moonLoss(nelm, night, moonNl) {
  if (!(moonNl > 0)) return 0;
  const dark = nightBrightness(night);
  const total = dark + moonNl;
  const excess = nelm - limitFromSky(skyMagnitude(dark));
  return nelm - limitFromSky(skyMagnitude(total)) - (excess * dark) / total;
}

// Contrast left to the Milky Way.
export function milkyWayFactor(night, moonNl) {
  const dark = nightBrightness(night);
  return dark / (dark + Math.max(0, moonNl));
}
