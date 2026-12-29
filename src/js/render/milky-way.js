// The Milky Way: baked once into a galactic (l, b) map from data/milky-way-model.js, then drawn
// on a sphere fixed to the stars. Noise lives on the unit sphere, so it has no seam or tile.
import * as THREE from 'three';
import { MILKY_WAY, MILKY_WAY_SCALE } from '../data/milky-way-model.js';
import { EQJ_TO_GAL } from '../astro/galactic.js';
import { EXTINCTION_GLSL, f, vec3 } from './glsl.js';
import { LAYERS, OVERLAY } from './layers.js';

const WIDTH = 2048;
const HEIGHT = 1024;
const TILE = 256; // one tile of the map is baked per frame, 32 in all
const FADE_IN_S = 1;
// Telescope fields magnify the soft map into grey smoke, so little of it remains there.
const NARROW_FOV = 8;
const WIDE_FOV = 25;
const NARROW_SHARE = 0.12;

// Artistic values, tuned by eye.
export const MILKY_WAY_LOOK = Object.freeze({
  luminance: 0.23, // scene luminance of the brightest star cloud at a perfect site
  gamma: 0.76, // below 1 lifts the faint outer band, as dark adaptation does
  bandGain: 1.45, // disc and bulge, over the model: the rift otherwise swallows the centre
  cloudGain: 1.9, // star clouds stand out from the band, as in a long look
  cool: Object.freeze([0.97, 1.00, 1.06]), // thin dust
  warm: Object.freeze([1.10, 1.00, 0.84]), // bulge and dust-reddened light
});

const smoothstep = (lo, hi, x) => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

// How strongly the map is shown, 0..1. `bortleGain` is BORTLE[].milkyWay; `moon` is M5's input.
export function milkyWayStrength(bortleGain, sunAltDeg, atmosphere, moon = 1) {
  if (!atmosphere) return 1; // no sky to drown it: neither light pollution, twilight nor Moon
  return bortleGain * (1 - smoothstep(-18, -10, sunAltDeg)) * moon;
}

// Share of the map shown at a vertical field of view, degrees.
export function milkyWayFovGain(fovDeg) {
  const t = smoothstep(Math.log(NARROW_FOV), Math.log(WIDE_FOV), Math.log(fovDeg));
  return NARROW_SHARE + (1 - NARROW_SHARE) * t;
}

// ---- Bake shader, generated from the model ----
const floats = (name, values) =>
  `const float ${name}[${values.length}] = float[${values.length}](${values.map(f).join(', ')});`;

// Each patch as (l, b, sx, sy) plus (rotation in radians, strength or optical depth).
const patches = (name, list, key) => `
  const vec4 ${name}_AT[${list.length}] = vec4[${list.length}](
    ${list.map((c) => `vec4(${[c.l, c.b, c.sx, c.sy].map(f).join(', ')})`).join(',\n    ')});
  const vec2 ${name}_AS[${list.length}] = vec2[${list.length}](
    ${list.map((c) => `vec2(${f((c.rot * Math.PI) / 180)}, ${f(c[key])})`).join(', ')});`;

const sumPatches = (name, count) =>
  `for (int i = 0; i < ${count}; i++) sum += ${name}_AS[i].y * patchAt(l, b, ${name}_AT[i], ${name}_AS[i].x);`;

function bakeShader() {
  const { disc, thick, bulge, clouds, rift, dust, magellanic } = MILKY_WAY;
  // Disc knots closed at 360; rift longitudes unwrapped so they ascend through 0.
  const discL = [...disc.knots.map((k) => k[0]), 360];
  const discD = [...disc.knots.map((k) => k[1]), disc.knots[0][1]];
  const riftL = rift.knots.map((k) => (k.l < 180 ? k.l + 360 : k.l));
  const mp = dust.midplane;

  return /* glsl */ `
  ${floats('DISC_L', discL)}
  ${floats('DISC_D', discD)}
  ${floats('RIFT_L', riftL)}
  ${floats('RIFT_PATH', rift.knots.map((k) => k.path))}
  ${floats('RIFT_WIDTH', rift.knots.map((k) => k.width))}
  ${floats('RIFT_DEPTH', rift.knots.map((k) => k.depth))}
  ${patches('BULGE', [bulge], 'strength')}
  ${patches('CLOUD', clouds, 'strength')}
  ${patches('MAGELLAN', magellanic, 'strength')}
  ${patches('DARK', dust.clouds, 'tau')}

  // PCG-style integer hash, so every GPU grows the same sky.
  uvec3 pcg3(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
  }

  // 3-D gradient noise, about -1..1.
  float noise(vec3 p) {
    vec3 i = floor(p), t = p - i;
    vec3 s = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
    float v[8];
    for (int k = 0; k < 8; k++) {
      vec3 o = vec3(k & 1, (k >> 1) & 1, (k >> 2) & 1);
      uvec3 h = pcg3(uvec3(ivec3(i + o) + 4096));
      v[k] = dot(vec3(h >> 8u) / 8388607.5 - 1.0, t - o);
    }
    return 1.4 * mix(mix(mix(v[0], v[1], s.x), mix(v[2], v[3], s.x), s.y),
      mix(mix(v[4], v[5], s.x), mix(v[6], v[7], s.x), s.y), s.z);
  }

  float fbm(vec3 p, int octaves, float gain) {
    float sum = 0.0, amp = 1.0, norm = 0.0;
    for (int i = 0; i < octaves; i++) {
      sum += amp * noise(p);
      norm += amp;
      p = p * 2.03 + 17.7;
      amp *= gain;
    }
    return 1.8 * sum / norm;
  }

  float ridged(vec3 p) {
    float sum = 0.0, amp = 0.5;
    for (int i = 0; i < 5; i++) {
      float r = 1.0 - abs(noise(p));
      sum += amp * r * r * r * r;
      p = p * 2.11 + 9.3;
      amp *= 0.55;
    }
    return sum;
  }

  float wrap180(float a) { return mod(a + 180.0, 360.0) - 180.0; }

  float patchAt(float l, float b, vec4 c, float rot) {
    vec2 d = vec2(wrap180(l - c.x) * cos(radians(c.y)), b - c.y);
    float ca = cos(rot), sa = sin(rot);
    vec2 q = vec2(d.x * ca + d.y * sa, -d.x * sa + d.y * ca) / c.zw;
    return exp(-0.5 * dot(q, q));
  }

  float discProfile(float l) {
    l = mod(l, 360.0);
    for (int i = 0; i < ${discL.length - 1}; i++) {
      if (l <= DISC_L[i + 1]) return mix(DISC_D[i], DISC_D[i + 1], smoothstep(DISC_L[i], DISC_L[i + 1], l));
    }
    return DISC_D[0];
  }

  float riftTau(float l, float b) {
    float u = mod(l, 360.0);
    if (u < 180.0) u += 360.0;
    const int LAST = ${riftL.length - 1};
    float gain = smoothstep(RIFT_L[0] - ${f(rift.fadeDeg)}, RIFT_L[0], u)
      * (1.0 - smoothstep(RIFT_L[LAST], RIFT_L[LAST] + ${f(rift.fadeDeg)}, u));
    if (gain <= 0.0) return 0.0;
    u = clamp(u, RIFT_L[0], RIFT_L[LAST]);
    int i = 0;
    while (i < LAST - 1 && u > RIFT_L[i + 1]) i++;
    float t = smoothstep(RIFT_L[i], RIFT_L[i + 1], u);
    float db = b - mix(RIFT_PATH[i], RIFT_PATH[i + 1], t);
    float w = mix(RIFT_WIDTH[i], RIFT_WIDTH[i + 1], t);
    return gain * mix(RIFT_DEPTH[i], RIFT_DEPTH[i + 1], t) * exp(-db * db / (2.0 * w * w));
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / vec2(${f(WIDTH)}, ${f(HEIGHT)});
    float l = uv.x * 360.0, b = uv.y * 180.0 - 90.0;
    vec3 n = vec3(cos(radians(b)) * cos(radians(l)), cos(radians(b)) * sin(radians(l)), sin(radians(b)));

    // Bend the coordinates so that no Gaussian keeps an oval outline.
    vec2 bend = vec2(fbm(n * 9.0 + 3.1, 4, 0.55), fbm(n * 9.0 + 41.7, 4, 0.55));
    float grain = fbm(n * 7.2, 6, 0.68);       // star clouds, 8 deg down to 0.25 deg
    float speck = noise(n * 190.0) + 0.6 * noise(n * 330.0 + 5.0);
    float cloudy = fbm(n * 11.0 + 23.0, 5, 0.62); // dust
    vec2 rag = vec2(fbm(n * 34.0 + 5.3, 4, 0.6), fbm(n * 34.0 + 61.9, 4, 0.6)); // ragged edges

    float lc = l + 1.4 * bend.x, bc = b + 1.1 * bend.y;
    float cosL = cos(radians(l));
    float d = discProfile(lc);
    float hz = ${f(disc.hzBase)} + ${f(disc.hzAmp)} * (1.0 - cosL) / 2.0;
    float sum = d / cosh((bc - (${f(disc.bOffset)})) / hz) + ${f(thick.gain)} * d / cosh(b / ${f(thick.hz)});
    {
      float l = lc, b = bc;
      ${sumPatches('BULGE', 1)}
      sum *= ${f(MILKY_WAY_LOOK.bandGain)};
      float band = sum;
      ${sumPatches('CLOUD', clouds.length)}
      sum = band + (sum - band) * ${f(MILKY_WAY_LOOK.cloudGain)};
    }
    // Granularity belongs to the star clouds, so it grows with their brightness.
    float grainy = smoothstep(0.1, 0.8, sum);
    float light = sum * max(0.0, 1.0 + (0.22 + 0.22 * grainy) * grain + 0.28 * grainy * speck);

    float ld = l + 0.9 * bend.x + 0.9 * rag.x, bd = b + 0.8 * bend.y + 0.9 * rag.y;
    float midB = bd - (${f(mp.bOffset)});
    float tau = (${f(mp.base)} + ${f(mp.amp)} * (1.0 + cosL) / 2.0) * exp(-midB * midB / ${f(2 * mp.sigma ** 2)});
    tau += riftTau(ld, bd);
    {
      float l = ld, b = bd;
      float sum = 0.0;
      ${sumPatches('DARK', dust.clouds.length)}
      tau += sum;
    }
    tau *= clamp(0.85 + 0.9 * cloudy, 0.1, 2.0);
    // Filaments: the ragged threads that leave the plane towards the centre.
    float towards = (1.0 + cosL) / 2.0;
    tau += 1.1 * max(0.0, ridged(n * 16.0 + 0.6 * vec3(bend, bend.x)) - 0.3) * exp(-b * b / 50.0) * towards;

    float far = 0.0;
    {
      // The Clouds are lumpy: bend them and give them their own star clumps.
      float lm = l, bm = b;
      l = lm + 1.2 * rag.x + 0.8 * bend.x;
      b = bm + 1.0 * rag.y + 0.6 * bend.y;
      float sum = 0.0;
      ${sumPatches('MAGELLAN', magellanic.length)}
      far = sum * max(0.0, 1.0 + 0.7 * fbm(n * 45.0, 4, 0.7) + 0.4 * speck);
    }
    gl_FragColor = vec4((light * exp(-tau) + far) / ${f(MILKY_WAY_SCALE)}, 1.0 - exp(-tau), 0.0, 1.0);
  }
`;
}

// ---- Drawing ----
const vertexShader = /* glsl */ `
  varying vec3 vEqj;
  varying vec3 vWorld;
  void main() {
    vEqj = position;
    vWorld = mat3(modelMatrix) * position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const G = EQJ_TO_GAL;
const galRows = [0, 3, 6].map((i) => vec3([G[i], G[i + 1], G[i + 2]]));

const fragmentShader = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uStrength;
  uniform float uExtinction;
  uniform vec3 uMoonDir;     // EQJ unit vector
  uniform float uMoonChord;  // 2 * sin(r / 2); <= 0 disables occultation
  varying vec3 vEqj;
  varying vec3 vWorld;

  ${EXTINCTION_GLSL}

  void main() {
    vec3 eq = normalize(vEqj);
    // Chord comparison avoids float32 dot-product collapse at quarter-degree radii.
    if (uMoonChord > 0.0 && length(eq - uMoonDir) < uMoonChord) discard;
    vec3 g = vec3(dot(${galRows[0]}, eq), dot(${galRows[1]}, eq), dot(${galRows[2]}, eq));
    // No mipmaps and a repeating map, so the jump of atan at 180 deg leaves no seam.
    vec2 uv = vec2(fract(atan(g.y, g.x) / 6.283185307), asin(clamp(g.z, -1.0, 1.0)) / 3.141592654 + 0.5);
    vec2 map = texture2D(uMap, uv).rg;

    // Warm in the bulge and where dust has reddened the light, neutral to cool elsewhere.
    float bulge = smoothstep(0.82, 1.0, g.x) * (1.0 - smoothstep(0.05, 0.3, abs(g.z)));
    vec3 tint = mix(${vec3(MILKY_WAY_LOOK.cool)}, ${vec3(MILKY_WAY_LOOK.warm)}, max(bulge, map.g * 0.8));

    vec3 world = normalize(vWorld);
    float x = mix(1.0, airmass(degrees(asin(clamp(world.y, -1.0, 1.0)))), uExtinction);
    vec3 through = pow(vec3(10.0), -0.4 * K_RGB * (x - 1.0));

    float light = ${f(MILKY_WAY_LOOK.luminance)} * pow(map.r, ${f(MILKY_WAY_LOOK.gamma)});
    gl_FragColor = vec4(light * uStrength * tint * through, 1.0);
  }
`;

export function createMilkyWay(renderer, fullscreen) {
  const halfFloat = renderer.extensions.has('EXT_color_buffer_float')
    || renderer.extensions.has('EXT_color_buffer_half_float');
  const target = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, {
    type: halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    format: THREE.RGFormat,
    wrapS: THREE.RepeatWrapping,
    depthBuffer: false,
    stencilBuffer: false,
  });
  const uniforms = {
    uMap: { value: target.texture },
    uStrength: { value: 0 },
    uExtinction: { value: 1 },
    uMoonDir: { value: new THREE.Vector3(1, 0, 0) },
    uMoonChord: { value: -1 },
  };
  const object = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 24),
    new THREE.ShaderMaterial({
      ...OVERLAY, side: THREE.BackSide, blending: THREE.AdditiveBlending,
      uniforms, vertexShader, fragmentShader,
    }),
  );
  object.renderOrder = LAYERS.MILKY_WAY;
  object.frustumCulled = false;

  let bake = null; // the bake material, until the map is complete
  let linked = false;
  let tile = 0;
  let baked = false;
  let fade = 0;
  let strength = 0;
  let fovGain = 1;
  let wanted = true;
  let generation = 0;
  const show = () => {
    uniforms.uStrength.value = strength * fovGain * fade;
    object.visible = wanted && baked && uniforms.uStrength.value > 0;
  };
  show();

  const columns = WIDTH / TILE;
  const tiles = columns * (HEIGHT / TILE);

  // Draws up to `count` tiles of the map.
  function drawTiles(count) {
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    target.scissorTest = true;
    for (; count > 0 && tile < tiles; count--, tile++) {
      target.scissor.set((tile % columns) * TILE, Math.floor(tile / columns) * TILE, TILE, TILE);
      fullscreen.render(bake, target);
    }
    target.scissorTest = false;
    renderer.autoClear = autoClear;
    if (tile < tiles) return;
    baked = true;
    bake.dispose();
    bake = null;
  }

  return {
    object,
    invalidate() {
      generation++;
      bake?.dispose();
      bake = null;
      linked = false;
      baked = false;
      tile = 0;
      fade = 0;
      show();
    },
    // Compiles without blocking, then bakes a tile a frame, by day as well, so that the map is
    // ready before dusk. `immediate` does it all at once, for tests. Returns true if it drew.
    update(dtSeconds, immediate) {
      if (baked) {
        if (fade < 1) {
          fade = immediate ? 1 : Math.min(1, fade + dtSeconds / FADE_IN_S);
          show();
        }
        return false;
      }
      if (!bake) {
        bake = fullscreen.material(bakeShader(), {});
        linked = false;
        tile = 0;
        if (!immediate) {
          const mine = generation;
          fullscreen.compile(bake, target).then(() => { linked = mine === generation; });
        }
      }
      if (!immediate && !linked) return false;
      drawTiles(immediate ? tiles : 1);
      if (immediate) fade = 1;
      show();
      return true;
    },
    setStrength(value, extinction) {
      strength = value;
      uniforms.uExtinction.value = extinction ? 1 : 0;
      show();
    },
    setFov(fovDeg) {
      fovGain = milkyWayFovGain(fovDeg);
      show();
    },
    setVisible(v) {
      wanted = v;
      show();
    },
    setMoon(dir, chord) {
      uniforms.uMoonDir.value.set(dir[0], dir[1], dir[2]);
      uniforms.uMoonChord.value = chord;
    },
  };
}
