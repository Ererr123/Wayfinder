import * as THREE from 'three';
import { buildTwilightCurve, sunTransmittance } from '../astro/atmosphere.js';
import { azAltToWorld } from '../astro/frames.js';
import { drawnMagLimit, milkyWayGain, twilightLimitOffset } from '../astro/night-sky.js';
import { DEFAULT_SETTINGS } from '../state/settings.js';
import { createCameraController } from './camera-controller.js';
import { createCardinals } from './cardinals.js';
import { createHorizon } from './horizon.js';
import { createConstellationLines, createEquator } from './lines.js';
import { magLimit } from './mag-limit.js';
import { createMilkyWay, milkyWayStrength } from './milky-way.js';
import { pickStar } from './picking.js';
import { createFullscreen, createPost } from './post.js';
import { createSelectionMarker } from './selection-marker.js';
import { createSkyDome } from './sky-dome.js';
import { createSkyView } from './sky-view.js';
import { createStarLayer } from './stars.js';
import { sunLight } from './sun-light.js';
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

export function createSkyRenderer({ canvas, catalog, positionOf, lines, labelRoot, motion, onTap }) {
  // The canvas only receives the final full-screen pass; the scene target does the MSAA.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
  renderer.setClearColor(0x000000, 1);
  renderer.info.autoReset = false; // reset per frame so every pass adds up

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.01, 10);

  const fullscreen = createFullscreen(renderer);
  const post = createPost(renderer, fullscreen);
  const skyView = createSkyView(renderer, fullscreen);
  const curve = buildTwilightCurve();
  const milkyWay = createMilkyWay(renderer, fullscreen);
  canvas.addEventListener('webglcontextrestored', () => {
    skyView.invalidate();
    milkyWay.invalidate();
  });

  const gl = renderer.getContext();
  const dome = createSkyDome(skyView.texture, skyView.encoded);
  const stars = createStarLayer(catalog.tiers, gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1]);
  const figures = createConstellationLines(catalog, lines);
  const equator = createEquator();
  const sun = createSun();
  const horizon = createHorizon();
  const marker = createSelectionMarker(positionOf);
  const cardinals = createCardinals(labelRoot);

  // J2000 data rides eqjGroup; of-date data rides eqdGroup.
  const eqjGroup = new THREE.Object3D();
  const eqdGroup = new THREE.Object3D();
  eqjGroup.matrixAutoUpdate = false;
  eqdGroup.matrixAutoUpdate = false;
  eqjGroup.add(milkyWay.object, ...stars.objects, figures.object, marker.object);
  eqdGroup.add(equator.object, sun.object);
  scene.add(dome.object, eqjGroup, eqdGroup, horizon.object);

  let width = 1;
  let height = 1;
  let labelVersion = -1;
  let pointerType = 'mouse';

  const controller = createCameraController({
    canvas,
    camera,
    motion,
    onTap(x, y, type) {
      pointerType = type;
      onTap?.(x, y);
    },
  });

  const scratch = new THREE.Vector3();
  const eqjToClip = new THREE.Matrix4();
  const eqjToWorld = new Float64Array(9);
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

  let settings = DEFAULT_SETTINGS;
  let passes = 0;
  let showAnnotations = true;
  let dirty = true; // star limits and Sun size need recomputing
  let sunAlt = -90;
  let moonlight = 1; // M5: share of the Milky Way the Moon leaves
  let limit = 6.5;
  const sunWorld = [0, -1, 0];
  const transmitted = [1, 1, 1];
  const discColor = [0, 0, 0];
  const glareColor = [0, 0, 0];
  const halo = { hue: [0, 0, 0], glow: 0, dim: 0 };
  const limitInput = { fovLimit: 6.5, bortle: 3, sunAltDeg: -90, cap: null, atmosphere: true };

  function resize() {
    width = window.innerWidth || 1;
    height = window.innerHeight || 1;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height);
    post.resize(renderer.domElement.width, renderer.domElement.height, ratio);
    stars.setPixelRatio(ratio);
    marker.setPixelRatio(ratio);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    labelVersion = -1;
  }
  resize();

  // material.visible carries the user's choice; object.visible stays with the twilight fade.
  function updateVisibility() {
    const guides = settings.lines && showAnnotations;
    figures.object.material.visible = guides;
    equator.object.material.visible = guides;
    marker.object.material.visible = showAnnotations;
    labelRoot.style.visibility = showAnnotations ? '' : 'hidden';
    stars.setVisible(settings.stars);
    milkyWay.setVisible(settings.milkyWay);
  }

  // Everything that follows from the Sun's altitude and the settings.
  function updateLight() {
    const air = settings.atmosphere;
    dome.setSun(sunWorld, curve.gain(sunAlt), curve.fill(sunAlt));
    dome.setNight(settings.bortle, air, sunAlt);
    horizon.setLight(sunAlt, settings.bortle, air);
    milkyWay.setStrength(milkyWayStrength(milkyWayGain(settings.bortle), sunAlt, air, moonlight), air);
    if (air) sunTransmittance(sunAlt, transmitted);
    else transmitted[0] = transmitted[1] = transmitted[2] = 1;
    // Without air the Sun is a plain white disc wherever it stands.
    sunLight(transmitted, air ? sunAlt : 90, discColor, glareColor, halo);
    sun.setColor(discColor);
    dome.setSunLight(discColor, glareColor, halo);
    const fade = air ? THREE.MathUtils.clamp(1 + twilightLimitOffset(sunAlt) / 5, 0, 1) : 1;
    figures.setNightFade(fade);
    equator.setNightFade(fade);
    dirty = true;
  }

  // Labels and Sun size follow the view; star limits also follow the light, which changes
  // every frame while time runs, so labels are kept out of that path.
  function refresh() {
    const viewChanged = labelVersion !== controller.version;
    if (!viewChanged && !dirty) return;
    dirty = false;
    labelVersion = controller.version;
    if (viewChanged) cardinals.update(projectWorld);
    sun.setView(camera.fov, height, renderer.getPixelRatio());
    milkyWay.setFov(camera.fov);
    limitInput.fovLimit = magLimit(camera.fov);
    limitInput.bortle = settings.bortle;
    limitInput.sunAltDeg = sunAlt;
    limitInput.cap = settings.magnitudeLimit;
    limitInput.atmosphere = settings.atmosphere;
    limit = drawnMagLimit(limitInput);
    stars.setLimits(limit, limitInput.fovLimit);
  }

  function draw(target) {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    passes++;
  }

  let frames = 0;
  let milkyAt = null;

  function render(timestampMs) {
    if (timestampMs !== undefined) {
      controller.update(timestampMs);
      stars.setTime((timestampMs / 1000) % 1000);
    }
    renderer.info.reset();
    passes = 0;
    refresh();
    const still = motion?.reduced || motion?.frozen;
    stars.setAir(settings.atmosphere, settings.atmosphere && settings.twinkle && !still);
    if (settings.atmosphere && skyView.update(sunAlt)) passes++;
    // Tests need the finished picture at once. Otherwise the first frame goes out without the
    // Milky Way, which follows when its shader is ready.
    const immediate = Boolean(motion?.frozen);
    if (immediate || frames > 0) {
      const now = timestampMs ?? milkyAt;
      const dt = milkyAt === null || now === null ? 0 : Math.min(0.05, Math.max(0, (now - milkyAt) / 1000));
      milkyAt = now;
      if (milkyWay.update(motion?.reduced ? 1 : dt, immediate)) passes++; // reduced: no fade
    }
    frames++;
    draw(post.target);
    passes += post.present();
  }

  return {
    camera: controller,
    resize,
    render,

    applySky(sky) {
      setRotation(eqjGroup, sky.eqjToWorld);
      setRotation(eqdGroup, sky.eqdToWorld);
      eqjToWorld.set(sky.eqjToWorld);
      sun.setPosition(sky.sunEqd);
      sunWorld[0] = sky.sunWorld[0];
      sunWorld[1] = sky.sunWorld[1];
      sunWorld[2] = sky.sunWorld[2];
      sunAlt = sky.sunAltDeg;
      updateLight();
    },

    // 1 with no Moon in the sky, towards 0 as moonlight drowns the Milky Way.
    setMoonlight(gain) {
      moonlight = gain;
      updateLight();
    },

    starsMoved() {
      stars.moved();
      figures.moved();
      marker.moved();
    },

    addTier(tier) {
      eqjGroup.add(stars.addTier(tier));
    },

    applySettings(next) {
      settings = next;
      horizon.setLandscape(next.landscape);
      post.setNightVision(next.nightVision);
      post.setBloom(next.bloom);
      updateVisibility();
      updateLight();
    },

    // Lines, equator, marker and cardinals: everything that is not sky or ground.
    setAnnotations(visible) {
      showAnnotations = visible;
      updateVisibility();
    },

    setSelection(selection) {
      marker.set(selection);
    },

    // The selection under a point, or null.
    pick(clientX, clientY) {
      if (!settings.stars) return null;
      const rect = canvas.getBoundingClientRect();
      eqjToClip
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .multiply(eqjGroup.matrix);
      refresh(); // a tap can follow a zoom before the next frame has updated the limit
      const id = pickStar({
        tiers: catalog.tiers,
        eqjToClip: eqjToClip.elements,
        eqjToWorld,
        limit,
        fovLimit: limitInput.fovLimit,
        extinction: settings.atmosphere,
        profile: horizon.profile,
        width,
        height,
        x: clientX - rect.left,
        y: clientY - rect.top,
        radiusPx: pointerType === 'touch' ? PICK_RADIUS_TOUCH : PICK_RADIUS_MOUSE,
      });
      return id < 0 ? null : { kind: 'star', id };
    },

    project(azDeg, altDeg, out) {
      return projectWorld(azAltToWorld(azDeg, altDeg, world), out);
    },

    stats() {
      const { calls, triangles, points } = renderer.info.render;
      return { calls, triangles, points, passes };
    },

    // Test-only: displayed (encoded) values, 0..1, over a disc given in CSS px.
    sample(x, y, radiusCssPx) {
      render();
      const gl = renderer.getContext();
      const ratio = renderer.getPixelRatio();
      const cx = x * ratio;
      const cy = gl.drawingBufferHeight - y * ratio; // GL rows run bottom-up
      const radius = Math.max(radiusCssPx * ratio, Math.SQRT1_2); // at least the pixel under (x, y)
      const x0 = Math.max(0, Math.floor(cx - radius));
      const y0 = Math.max(0, Math.floor(cy - radius));
      const w = Math.min(gl.drawingBufferWidth, Math.ceil(cx + radius)) - x0;
      const h = Math.min(gl.drawingBufferHeight, Math.ceil(cy + radius)) - y0;
      const sum = { r: 0, g: 0, b: 0, lum: 0, peak: 0 };
      if (w <= 0 || h <= 0) return sum;
      const pixels = new Uint8Array(w * h * 4);
      gl.readPixels(x0, y0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let n = 0;
      for (let i = 0; i < w * h; i++) {
        const dx = x0 + (i % w) + 0.5 - cx;
        const dy = y0 + Math.floor(i / w) + 0.5 - cy;
        if (dx * dx + dy * dy > radius * radius) continue;
        const r = pixels[4 * i] / 255;
        const g = pixels[4 * i + 1] / 255;
        const b = pixels[4 * i + 2] / 255;
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        sum.r += r;
        sum.g += g;
        sum.b += b;
        sum.lum += lum;
        sum.peak = Math.max(sum.peak, lum);
        n++;
      }
      if (n) {
        sum.r /= n;
        sum.g /= n;
        sum.b /= n;
        sum.lum /= n;
      }
      return sum;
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
