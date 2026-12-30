// Lazy singleton loader & cache for offline CC BY 4.0 2K equirectangular Solar System maps.
// Zero network requests beyond local public/textures/ assets; cached textures are never disposed on close.
import * as THREE from 'three';

const loader = new THREE.TextureLoader();
const cache = new Map();

export function getTexture(filename, { srgb = true, repeat = false } = {}) {
  const key = `${filename}:${srgb ? 's' : 'l'}:${repeat ? 'r' : 'c'}`;
  if (cache.has(key)) return cache.get(key);

  const base = import.meta.env?.BASE_URL ?? '/';
  const url = `${base}textures/${filename}`;
  const tex = loader.load(url);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  cache.set(key, tex);
  return tex;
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
  moon: { map: 'moon.jpg' },
  ceres: { map: 'ceres.jpg' },
});

export function hasBodyTexture(bodyId) {
  return Boolean(BODY_TEXTURE_FILES[bodyId]?.map);
}
