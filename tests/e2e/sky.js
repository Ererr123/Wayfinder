// Instants and predictions from the app's own pure modules (design section 10).
import { createSkyModel } from '../../src/js/astro/sky-model.js';
import { worldToAzAlt } from '../../src/js/astro/frames.js';
import { buildTwilightCurve, skyRadiance } from '../../src/js/astro/atmosphere.js';
import { nightColor, nightLift, nightLuminance } from '../../src/js/astro/night-sky.js';
import { toDisplay } from '../../src/js/render/tone-map.js';
import { SITE } from './helpers.js';

const model = createSkyModel();

export function sun(iso) {
  model.update(Date.parse(iso), SITE.lat, SITE.lon);
  const [az, alt] = worldToAzAlt(model.state.sunWorld, [0, 0]);
  return { az, alt };
}
export const sunAzimuth = (iso) => sun(iso).az;

// First whole minute of the evening of `day` (LMT) at which the Sun has sunk to `alt`.
export function sunAt(alt, day = '2026-12-15') {
  let t = Date.parse(`${day}T19:00:00Z`);
  while (sun(new Date(t).toISOString()).alt > alt) t += 60000;
  return new Date(t).toISOString().replace('.000', '');
}

// Displayed sRGB (0..1) the clear sky should show: scattering plus night glow, no glare.
const curve = buildTwilightCurve();
export function predictedSky(alt, az, iso, bortle = 3) {
  const s = sun(iso);
  const relAz = Math.abs(((az - s.az + 540) % 360) - 180);
  const c = skyRadiance(alt, relAz, s.alt, curve, [0, 0, 0]);
  const night = nightLuminance(alt, bortle) * nightLift(s.alt, bortle);
  const tint = nightColor(bortle, [0, 0, 0]);
  return toDisplay(c.map((v, i) => v + night * tint[i]), [0, 0, 0]);
}
