import * as THREE from 'three';
import { DEG, azAltToWorld } from '../astro/frames.js';
import { createCameraController } from './camera-controller.js';
import { createCardinals } from './cardinals.js';
import { createHorizon } from './horizon.js';
import { createConstellationLines, createEquator } from './lines.js';
import { magLimit } from './mag-limit.js';
import { pickStar } from './picking.js';
import { createSelectionMarker } from './selection-marker.js';
import { createSkyDome } from './sky-dome.js';
import { createStarLayer } from './stars.js';
import { createSun } from './sun.js';

const PICK_RADIUS_MOUSE = 14;
const PICK_RADIUS_TOUCH = 24;

// Matrices from astro/ are row-major, which is also Matrix4.set's argument order.
function setRotation(object, m) {
  object.matrix.set(
    m[0], m[1], m[2], 0,
    m[3], m[4], m[5], 0,
    m[6], m[7], m[8], 0,
    0, 0, 0, 1,
  );
  object.matrixWorldNeedsUpdate = true;
}

export function createSkyRenderer({ canvas, catalog, lines, labelRoot, onTap }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setClearColor(0x05060a, 1);
  renderer.info.autoReset = false; // reset per frame so later post-processing passes still add up

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.01, 10);

  const dome = createSkyDome();
  const stars = createStarLayer(catalog.tiers);
  const figures = createConstellationLines(catalog, lines);
  const equator = createEquator();
  const sun = createSun();
  const horizon = createHorizon();
  const marker = createSelectionMarker(catalog);
  const cardinals = createCardinals(labelRoot);

  // J2000 data rides eqjGroup; of-date data rides eqdGroup.
  const eqjGroup = new THREE.Object3D();
  const eqdGroup = new THREE.Object3D();
  eqjGroup.matrixAutoUpdate = false;
  eqdGroup.matrixAutoUpdate = false;
  eqjGroup.add(...stars.objects, figures.object, marker.object);
  eqdGroup.add(equator.object, sun.object);
  scene.add(dome.object, eqjGroup, eqdGroup, horizon.object);

  let width = 1;
  let height = 1;
  let labelVersion = -1;
  let pointerType = 'mouse';

  const controller = createCameraController({
    canvas,
    camera,
    onTap(x, y, type) {
      pointerType = type;
      onTap?.(x, y);
    },
  });

  const scratch = new THREE.Vector3();
  const eqjToClip = new THREE.Matrix4();
  const up = [0, 0, 0];
  const east = [0, 0, 0];
  const south = [0, 0, 0];
  const world = [0, 0, 0];

  function projectWorld(v, out) {
    scratch.set(v[0], v[1], v[2]).applyMatrix4(camera.matrixWorldInverse);
    const inFront = scratch.z < 0;
    scratch.applyMatrix4(camera.projectionMatrix);
    out.x = (scratch.x + 1) * 0.5 * width;
    out.y = (1 - scratch.y) * 0.5 * height;
    out.onScreen = inFront && Math.abs(scratch.x) <= 1 && Math.abs(scratch.y) <= 1;
    return out;
  }

  function resize() {
    width = window.innerWidth || 1;
    height = window.innerHeight || 1;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height);
    stars.setPixelRatio(ratio);
    sun.setPixelRatio(ratio);
    marker.setPixelRatio(ratio);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    labelVersion = -1;
  }
  resize();

  let nightFade = 1;

  function render() {
    renderer.info.reset();
    if (labelVersion !== controller.version) {
      labelVersion = controller.version;
      cardinals.update(projectWorld);
      stars.setMagLimit(magLimit(camera.fov));
    }
    renderer.render(scene, camera);
  }

  return {
    camera: controller,
    resize,
    render,

    applySky(sky) {
      setRotation(eqjGroup, sky.eqjToWorld);
      setRotation(eqdGroup, sky.eqdToWorld);
      sun.setPosition(sky.sunEqd);
      const sunAlt = sky.sunAltDeg * DEG;
      dome.setSunAlt(sunAlt);
      horizon.setSunAlt(sky.sunAltDeg);
      nightFade = 1 - THREE.MathUtils.clamp((sunAlt + 0.07) / 0.22, 0, 1);
      stars.setNightFade(nightFade);
      figures.setNightFade(nightFade);
      equator.setNightFade(nightFade);
    },

    starsMoved() {
      stars.moved();
      figures.moved();
      marker.moved();
    },

    addTier(tier) {
      eqjGroup.add(stars.addTier(tier));
    },

    setSelection(selection) {
      marker.set(selection);
    },

    pickStar(clientX, clientY) {
      if (nightFade === 0) return -1; // nothing visible to pick by day
      const rect = canvas.getBoundingClientRect();
      eqjToClip
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .multiply(eqjGroup.matrix);
      const e = eqjGroup.matrix.elements;
      for (let i = 0; i < 3; i++) { // matrix elements are column-major
        east[i] = e[4 * i];
        up[i] = e[4 * i + 1];
        south[i] = e[4 * i + 2];
      }
      return pickStar({
        tiers: catalog.tiers,
        eqjToClip: eqjToClip.elements,
        up,
        east,
        south,
        horizon: horizon.profile,
        width,
        height,
        x: clientX - rect.left,
        y: clientY - rect.top,
        radiusPx: pointerType === 'touch' ? PICK_RADIUS_TOUCH : PICK_RADIUS_MOUSE,
        magLimit: magLimit(camera.fov), // never select a star that is not drawn
      });
    },

    project(azDeg, altDeg, out) {
      return projectWorld(azAltToWorld(azDeg, altDeg, world), out);
    },

    stats() {
      const { calls, triangles, points } = renderer.info.render;
      return { calls, triangles, points };
    },

    // Test-only: reads the frame in the same task as the draw, before the buffer is discarded.
    luminance() {
      render();
      const gl = renderer.getContext();
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const pixels = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let sum = 0;
      let sumSq = 0;
      let max = 0;
      let lit = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const l = (0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) / 255;
        sum += l;
        sumSq += l * l;
        if (l > max) max = l;
        if (l > 0.3) lit++;
      }
      const n = w * h;
      const mean = sum / n;
      return { mean, variance: sumSq / n - mean * mean, max, litFraction: lit / n };
    },
  };
}
