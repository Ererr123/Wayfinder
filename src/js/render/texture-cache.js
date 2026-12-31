// Lazy singleton loader & cache for offline CC BY 4.0 2K equirectangular Solar System maps.
// Zero network requests beyond local public/textures/ assets; cached textures are never disposed on close.
// Only filenames listed in AVAILABLE_SPACECRAFT_MAPS are requested so missing optional maps never 404.
import * as THREE from 'three';

const loader = new THREE.TextureLoader();
const cache = new Map();

// Confirmed files present on disk in public/textures/. Adding a new spacecraft map is a 1-line entry here.
export const AVAILABLE_SPACECRAFT_MAPS = new Set([
  'ceres.jpg',
  'earth_clouds.jpg',
  'earth_day.jpg',
  'earth_night.jpg',
  'earth_normal.jpg',
  'earth_specular.jpg',
  'enceladus.jpg',
  'mimas.jpg',
  'charon.jpg',
  'jupiter.jpg',
  'mars.jpg',
  'mercury.jpg',
  'moon.jpg',
  'neptune.jpg',
  'pluto.jpg',
  'saturn.jpg',
  'saturn_ring.png',
  'titan.jpg',
  'uranus.jpg',
  'venus_clouds.jpg',
  'venus_surface.jpg',
]);

export function isTextureAvailable(filename) {
  return Boolean(filename && AVAILABLE_SPACECRAFT_MAPS.has(filename));
}

export function getTexture(filename, { srgb = true, repeat = false, onError = null } = {}) {
  if (!isTextureAvailable(filename)) return null;
  const key = `${filename}:${srgb ? 's' : 'l'}:${repeat ? 'r' : 'c'}`;
  if (cache.has(key)) return cache.get(key);

  const base = import.meta.env?.BASE_URL ?? '/';
  const url = `${base}textures/${filename}`;
  const tex = loader.load(
    url,
    undefined,
    undefined,
    (err) => {
      cache.delete(key);
      if (typeof onError === 'function') onError(err);
    },
  );
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  cache.set(key, tex);
  return tex;
}

export function tryGetTexture(filename, opts = {}) {
  if (!isTextureAvailable(filename)) return null;
  return getTexture(filename, opts);
}

export const BODY_TEXTURE_FILES = Object.freeze({
  mercury: { map: 'mercury.jpg' },
  venus: { map: 'venus_surface.jpg', clouds: 'venus_clouds.jpg' },
  earth: {
    map: 'earth_day.jpg',
    clouds: 'earth_clouds.jpg',
    night: 'earth_night.jpg',
    normal: 'earth_normal.jpg',
    specular: 'earth_specular.jpg',
  },
  mars: { map: 'mars.jpg' },
  jupiter: { map: 'jupiter.jpg' },
  saturn: { map: 'saturn.jpg', ring: 'saturn_ring.png' },
  uranus: { map: 'uranus.jpg' },
  neptune: { map: 'neptune.jpg' },
  moon: { map: 'moon.jpg', lro: 'moon_lro.jpg' },
  pluto: { map: 'pluto.jpg' },
  charon: { map: 'charon.jpg' },
  io: { map: 'io.jpg' },
  europa: { map: 'europa.jpg' },
  ganymede: { map: 'ganymede.jpg' },
  callisto: { map: 'callisto.jpg' },
  titan: { map: 'titan.jpg' },
  enceladus: { map: 'enceladus.jpg' },
  iapetus: { map: 'iapetus.jpg' },
  mimas: { map: 'mimas.jpg' },
  ceres: { map: 'ceres.jpg' },
});

export function resolveBodyMapFile(bodyId) {
  const entry = BODY_TEXTURE_FILES[String(bodyId ?? '').toLowerCase()];
  if (!entry) return null;
  if (entry.lro && isTextureAvailable(entry.lro)) return entry.lro;
  if (entry.map && isTextureAvailable(entry.map)) return entry.map;
  return null;
}

export function hasBodyTexture(bodyId) {
  return Boolean(resolveBodyMapFile(bodyId));
}
