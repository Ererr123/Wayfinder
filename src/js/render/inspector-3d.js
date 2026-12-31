// Dedicated lazy 3D object inspection ("Orbit") scene rendered into the existing HDR post target.
// Zero GPU/CPU overhead while closed; full geometry/material/texture disposal on exit or switch.
import * as THREE from 'three';
import { getRealBackdropStars } from '../data/neighborhood.js';
import { createBodyModel } from './models/body-model.js';
import { createDsoModel } from './models/dso-model.js';
import { createExoticModel } from './models/exotic-model.js';
import { createDetailWorldModel } from './models/moon-detail-model.js';
import { createNeighborhoodModel } from './models/neighborhood-model.js';
import { createSmallBodyModel } from './models/small-body-model.js';
import { createStarModel } from './models/star-model.js';
import { createSystemModel } from './models/system-model.js';
import { createOrbitCamera } from './orbit-camera.js';

const STARFIELD_COUNT = 1200;
const STARFIELD_RADIUS = 180;
const INTRO_DURATION_S = 0.28;

function seededRand(seed) {
  let s = (Math.floor(seed * 4294967295) >>> 0) || 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Real bright HYG catalog sky sphere backdrop (replaces fake random dots).
function createBackdropStars(catalog) {
  const real = catalog ? getRealBackdropStars(catalog, 3200) : null;
  let count;
  let pos;
  let col;
  let alpha;

  if (real && real.count > 100) {
    count = real.count;
    pos = new Float32Array(count * 3);
    col = real.col;
    alpha = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = real.pos[i * 3] * STARFIELD_RADIUS;
      pos[i * 3 + 1] = real.pos[i * 3 + 1] * STARFIELD_RADIUS;
      pos[i * 3 + 2] = real.pos[i * 3 + 2] * STARFIELD_RADIUS;
      const m = real.mag[i];
      alpha[i] = Math.max(0.08, Math.min(0.95, 1.0 - (m + 0.5) / 7.2)) ** 1.35;
    }
  } else {
    const rand = seededRand(0.314159);
    count = STARFIELD_COUNT;
    pos = new Float32Array(count * 3);
    col = new Float32Array(count * 3);
    alpha = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const u = rand() * 2 - 1;
      const phi = rand() * Math.PI * 2;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      pos[i * 3] = STARFIELD_RADIUS * s * Math.cos(phi);
      pos[i * 3 + 1] = STARFIELD_RADIUS * u;
      pos[i * 3 + 2] = STARFIELD_RADIUS * s * Math.sin(phi);
      const tint = rand();
      alpha[i] = 0.08 + 0.34 * rand() ** 3.2;
      col[i * 3] = tint < 0.25 ? 0.85 : (tint > 0.78 ? 1.08 : 0.96);
      col[i * 3 + 1] = tint < 0.25 ? 0.92 : (tint > 0.78 ? 0.96 : 0.98);
      col[i * 3 + 2] = tint < 0.25 ? 1.12 : (tint > 0.78 ? 0.82 : 1.02);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    uniforms: { uPixelRatio: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aAlpha;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vColor = aColor;
        vAlpha = aAlpha;
        gl_PointSize = (1.1 + 2.1 * aAlpha) * uPixelRatio;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r2 = dot(c, c);
        if (r2 > 0.25) discard;
        float falloff = exp(-r2 * 18.0);
        gl_FragColor = vec4(vColor * (vAlpha * falloff), 1.0);
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return {
    object: points,
    setPixelRatio(r) { material.uniforms.uPixelRatio.value = r; },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

function cameraConfigFor(model, built = null) {
  if (!model) return { defaultDist: 4.2, minDist: 1.5, maxDist: 14, yaw: 0.45, pitch: 0.22 };
  switch (model.type) {
    case 'star':
      return { defaultDist: 3.9, minDist: 1.65, maxDist: 11, yaw: 0.35, pitch: 0.14 };
    case 'body': {
      // Frame a dramatic 3/4 sunlit face instead of landing on the dark night side.
      const ts = model.toSun;
      const sunYaw = ts && Math.hypot(ts[0], ts[2]) > 1e-4 ? Math.atan2(ts[0], ts[2]) + 0.52 : 0.45;
      if (model.hasRings) return { defaultDist: 5.5, minDist: 1.8, maxDist: 16, yaw: sunYaw, pitch: 0.38 };
      if (model.moons?.length) return { defaultDist: 5.4, minDist: 1.7, maxDist: 18, yaw: sunYaw, pitch: 0.22 };
      return { defaultDist: 3.4, minDist: 1.45, maxDist: 10, yaw: sunYaw, pitch: 0.18 };
    }
    case 'smallbody':
      if (model.isComet) return { defaultDist: 6.4, minDist: 1.35, maxDist: 18, yaw: 0.92, pitch: 0.28 };
      return { defaultDist: 2.55, minDist: 1.15, maxDist: 8, yaw: 0.55, pitch: 0.24 };
    case 'dso':
      if (model.dsoType === 'spiral' || model.dsoType === 'lenticular') {
        return { defaultDist: 6.8, minDist: 1.4, maxDist: 18, yaw: 0.45, pitch: 0.42 };
      }
      if (model.dsoType === 'planetary' || model.dsoType === 'remnant') {
        return { defaultDist: 4.5, minDist: 1.2, maxDist: 14, yaw: 0.40, pitch: 0.24 };
      }
      return { defaultDist: 5.8, minDist: 1.35, maxDist: 18, yaw: 0.45, pitch: 0.24 };
    case 'exotic':
      if (model.exoticType === 'quasar') return { defaultDist: 8.2, minDist: 2.2, maxDist: 24, yaw: 0.55, pitch: 0.28 };
      if (model.exoticType === 'blackhole') return { defaultDist: 6.2, minDist: 1.85, maxDist: 18, yaw: 0.48, pitch: 0.22 };
      if (model.exoticType === 'pulsar' || model.exoticType === 'magnetar') {
        return { defaultDist: 5.8, minDist: 1.6, maxDist: 18, yaw: 0.52, pitch: 0.26 };
      }
      return { defaultDist: 3.2, minDist: 1.35, maxDist: 10, yaw: 0.35, pitch: 0.16 };
    case 'system': {
      const r = built?.maxRadius ?? (model.mode === 'planet-moons' ? 5.2 : 11.5);
      const dist = model.mode === 'planet-moons' ? Math.max(7.2, r * 2.05) : Math.max(12.5, r * 1.95);
      const ts = model.mode === 'planet-moons' ? model.bodyModel?.toSun : null;
      const yaw = ts && Math.hypot(ts[0], ts[2]) > 1e-4 ? Math.atan2(ts[0], ts[2]) + 0.52 : 0.48;
      return { defaultDist: dist, minDist: 2.2, maxDist: dist * 2.4, yaw, pitch: model.mode === 'planet-moons' ? 0.36 : 0.62 };
    }
    case 'neighborhood': {
      const r = built?.maxRadius ?? 10.5;
      const isCluster = model.mode === 'cluster';
      return {
        defaultDist: isCluster ? Math.max(13.0, r * 1.65) : Math.max(16.0, r * 1.55),
        minDist: 1.6,
        maxDist: r * 3.2,
        yaw: isCluster ? 0.0 : 0.48,
        pitch: isCluster ? 0.14 : 0.40,
      };
    }
    case 'detail-world':
      return { defaultDist: 3.1, minDist: 1.45, maxDist: 9, yaw: 0.55, pitch: 0.22 };
    default:
      return { defaultDist: 4.2, minDist: 1.5, maxDist: 14, yaw: 0.45, pitch: 0.22 };
  }
}

function buildModel(model, moonTexture) {
  switch (model?.type) {
    case 'star': return createStarModel(model);
    case 'body': return createBodyModel(moonTexture ? { ...model, moonTexture } : model);
    case 'smallbody': return createSmallBodyModel(model);
    case 'dso': return createDsoModel(model);
    case 'exotic': return createExoticModel(model);
    case 'system': return createSystemModel(model);
    case 'neighborhood': return createNeighborhoodModel(model);
    case 'detail-world': return createDetailWorldModel(model);
    default: return null;
  }
}

export function createInspector3d({ motion, moonTexture = null, catalog = null } = {}) {
  const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 500);
  const orbit = createOrbitCamera({ camera, motion });
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const projTmp = new THREE.Vector3();

  let scene = null;
  let backdrop = null;
  let activeModel = null;
  let activeParams = null;
  let width = 1;
  let height = 1;
  let pixelRatio = 1;
  let detachEvents = null;
  let detachPick = null;
  let detachKeys = null;
  let focusCallback = null;
  let labelsCallback = null;
  let drillCallback = null;
  let focusedTarget = null;
  let drillCooldown = false;
  let introElapsed = INTRO_DURATION_S;
  const keysDown = new Set();

  function clearModel() {
    if (activeModel) {
      scene?.remove(activeModel.group);
      activeModel.dispose();
      activeModel = null;
    }
    activeParams = null;
  }

  function ensureScene() {
    if (scene) return;
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    backdrop = createBackdropStars(catalog);
    backdrop.setPixelRatio(pixelRatio);
    scene.add(backdrop.object);
  }

  function open(params) {
    if (!params?.model) return false;
    const built = buildModel(params.model, moonTexture);
    if (!built) return false;

    ensureScene();
    clearModel();

    activeModel = built;
    activeParams = params;
    focusedTarget = null;
    drillCooldown = false;
    scene.add(built.group);

    const cfg = cameraConfigFor(params.model, built);
    orbit.configure({
      ...cfg,
      autoRotate: !motion?.reduced,
    });
    orbit.update(0);
    const instant = Boolean(motion?.reduced || motion?.frozen);
    introElapsed = instant ? INTRO_DURATION_S : 0;
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
    return true;
  }

  function switchModel(model) {
    if (!activeParams || !model) return false;
    const built = buildModel(model, moonTexture);
    if (!built) return false;
    ensureScene();
    if (activeModel) {
      scene.remove(activeModel.group);
      activeModel.dispose();
    }
    activeModel = built;
    activeParams = { ...activeParams, model };
    focusedTarget = null;
    drillCooldown = false;
    scene.add(built.group);
    const cfg = cameraConfigFor(model, built);
    orbit.configure({ ...cfg, autoRotate: !motion?.reduced });
    orbit.update(0);
    const instant = Boolean(motion?.reduced || motion?.frozen);
    introElapsed = instant ? INTRO_DURATION_S : 0;
    focusCallback?.(null);
    return true;
  }

  function pickAtClient(clientX, clientY, canvas) {
    if (!activeModel?.pickTargets?.length || !canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    const meshes = Array.from(new Set(
      activeModel.pickTargets
        .filter((t) => t.visible !== false && t.mesh?.visible !== false)
        .map((t) => t.mesh),
    ));
    const hits = raycaster.intersectObjects(meshes, false);
    let target = null;
    for (let h = 0; h < hits.length; h++) {
      const hit = hits[h];
      const match = activeModel.pickTargets.find((t) => (
        t.visible !== false
        && t.mesh === hit.object
        && (t.instanceId === undefined || t.instanceId === hit.instanceId)
      ));
      if (match) { target = match; break; }
    }
    if (!target) {
      focusedTarget = null;
      activeModel.highlightTarget?.(null);
      orbit.setTarget(0, 0, 0);
      focusCallback?.(null);
      return null;
    }
    focusedTarget = target;
    drillCooldown = false;
    activeModel.highlightTarget?.(target);
    if (target.pos) {
      orbit.setTarget(target.pos.x, target.pos.y, target.pos.z, Math.min(orbit.getState().distance, 4.4));
    }
    focusCallback?.(target.info);
    return target.info;
  }

  function close() {
    detachEvents?.();
    detachEvents = null;
    detachPick?.();
    detachPick = null;
    detachKeys?.();
    detachKeys = null;
    keysDown.clear();
    focusedTarget = null;
    clearModel();
    introElapsed = INTRO_DURATION_S;
  }

  return {
    get isOpen() { return activeModel !== null; },
    get params() { return activeParams; },

    open,
    switchModel,
    close,
    setFocusCallback(fn) { focusCallback = fn; },
    setLabelsCallback(fn) { labelsCallback = fn; },
    setDrillCallback(fn) { drillCallback = fn; },
    clearFocus() {
      focusedTarget = null;
      activeModel?.highlightTarget?.(null);
      orbit.setTarget(0, 0, 0);
      focusCallback?.(null);
    },
    getPickTargets() {
      return activeModel?.pickTargets?.map((t) => t.info) ?? [];
    },
    focusTargetByIndex(idx) {
      const target = activeModel?.pickTargets?.[idx];
      if (!target) return null;
      focusedTarget = target;
      drillCooldown = false;
      activeModel.highlightTarget?.(target);
      if (target.pos) {
        orbit.setTarget(target.pos.x, target.pos.y, target.pos.z, Math.min(orbit.getState().distance, 4.8));
      }
      focusCallback?.(target.info);
      return target.info;
    },
    focusTargetByName(name) {
      const want = String(name ?? '').trim().toLowerCase();
      if (!want || !activeModel?.pickTargets?.length) return null;
      const idx = activeModel.pickTargets.findIndex((t) => String(t.info?.name ?? '').toLowerCase() === want);
      if (idx < 0) return null;
      const target = activeModel.pickTargets[idx];
      focusedTarget = target;
      drillCooldown = false;
      activeModel.highlightTarget?.(target);
      if (target.pos) {
        orbit.setTarget(target.pos.x, target.pos.y, target.pos.z, Math.min(orbit.getState().distance, 4.8));
      }
      focusCallback?.(target.info);
      return target.info;
    },
    setMoonFilter(mode, query = '') {
      if (!activeModel?.setMoonFilter) return null;
      return activeModel.setMoonFilter(mode, query);
    },
    setSmallBodyOrbitsVisible(on) {
      activeModel?.setSmallBodyOrbitsVisible?.(Boolean(on));
    },
    getSmallBodyOrbitCount() {
      return activeModel?.smallBodyOrbitCount ?? 0;
    },

    attachEvents(canvas) {
      detachEvents?.();
      detachPick?.();
      detachKeys?.();
      detachEvents = canvas ? orbit.attachEvents(canvas) : null;
      if (canvas) {
        let downX = 0;
        let downY = 0;
        const onDown = (e) => { downX = e.clientX; downY = e.clientY; };
        const onUp = (e) => {
          if (Math.hypot(e.clientX - downX, e.clientY - downY) <= 6) {
            pickAtClient(e.clientX, e.clientY, canvas);
          }
        };
        canvas.addEventListener('pointerdown', onDown);
        canvas.addEventListener('pointerup', onUp);
        detachPick = () => {
          canvas.removeEventListener('pointerdown', onDown);
          canvas.removeEventListener('pointerup', onUp);
        };
      }
      const onKeyDown = (e) => {
        if (!activeModel) return;
        const k = e.key.toLowerCase();
        if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
          keysDown.add(k);
        }
      };
      const onKeyUp = (e) => keysDown.delete(e.key.toLowerCase());
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      detachKeys = () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        keysDown.clear();
      };
      return detachEvents;
    },

    resize(w, h, dpr = 1) {
      width = Math.max(1, w || 1);
      height = Math.max(1, h || 1);
      pixelRatio = dpr || 1;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      backdrop?.setPixelRatio(pixelRatio);
    },

    reset() {
      orbit.reset();
    },

    setAutoRotate(on) {
      orbit.setAutoRotate(Boolean(on));
    },

    isAutoRotating() {
      return orbit.getState().autoRotate;
    },

    orbitBy(dYaw, dPitch) {
      orbit.orbitBy(dYaw, dPitch);
      orbit.update(0);
    },

    panBy(dx, dy) {
      focusedTarget = null;
      orbit.panBy(dx, dy);
      orbit.update(0);
    },

    zoomBy(factor) {
      orbit.zoomBy(factor);
      orbit.update(0);
    },

    getCameraState() {
      return orbit.getState();
    },

    render(dtMs, renderer, postTarget) {
      if (!scene || !activeModel) return false;
      const animDt = motion?.frozen ? 0 : Math.min(0.05, Math.max(0, (dtMs || 0) / 1000));
      const orbitDt = motion?.frozen ? 0 : animDt;
      if (keysDown.size > 0 && animDt > 0) {
        const panAmt = animDt * 240;
        let rx = 0;
        let fz = 0;
        if (keysDown.has('a') || keysDown.has('arrowleft')) rx += panAmt;
        if (keysDown.has('d') || keysDown.has('arrowright')) rx -= panAmt;
        if (keysDown.has('w') || keysDown.has('arrowup')) fz += panAmt;
        if (keysDown.has('s') || keysDown.has('arrowdown')) fz -= panAmt;
        if (rx !== 0 || fz !== 0) {
          focusedTarget = null;
          orbit.panBy(rx, fz);
        }
      }
      activeModel.update(animDt);
      if (focusedTarget?.pos) {
        orbit.setTarget(focusedTarget.pos.x, focusedTarget.pos.y, focusedTarget.pos.z);
        // Auto-drill straight into the focused object's 3D space when zoomed very tightly!
        if (!drillCooldown && drillCallback && (focusedTarget.info?.canOpenDetail || focusedTarget.info?.canOpenStar)) {
          if (orbit.getState().distance <= orbit.getMinDistance() * 1.18) {
            drillCooldown = true;
            drillCallback(focusedTarget.info);
            return true;
          }
        }
      }
      orbit.update(orbitDt);
      if (introElapsed < INTRO_DURATION_S) {
        introElapsed = Math.min(INTRO_DURATION_S, introElapsed + animDt);
        const t = introElapsed / INTRO_DURATION_S;
        const ease = 1 - (1 - t) * (1 - t) * (1 - t);
        const pull = 1 + 0.72 * (1 - ease);
        camera.position.multiplyScalar(pull);
        const st = orbit.getState();
        camera.lookAt(st.target[0], st.target[1], st.target[2]);
        activeModel.group.scale.setScalar(0.68 + 0.32 * ease);
      } else {
        activeModel.group.scale.setScalar(1);
      }
      renderer.setRenderTarget(postTarget);
      renderer.render(scene, camera);
      if (labelsCallback) {
        const entries = activeModel.labelEntries;
        if (entries?.length) {
          camera.updateMatrixWorld();
          const projected = [];
          for (let i = 0; i < entries.length; i++) {
            const e = entries[i];
            if (e.visible === false) continue;
            projTmp.copy(e.pos).applyMatrix4(activeModel.group.matrixWorld).project(camera);
            if (projTmp.z < -1 || projTmp.z > 1) continue;
            const x = (projTmp.x + 1) * 0.5 * width;
            const y = (1 - projTmp.y) * 0.5 * height;
            if (x < 16 || x > width - 16 || y < 16 || y > height - 16) continue;
            projected.push({ text: e.text, x, y, priority: e.priority ?? 0, isNamed: Boolean(e.isNamed), isRing: Boolean(e.isRing), isCenter: Boolean(e.isCenter) });
          }
          labelsCallback(projected);
        } else {
          labelsCallback(null);
        }
      }
      return true;
    },
  };
}
