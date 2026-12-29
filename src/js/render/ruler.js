import * as THREE from 'three';
import { positionAngleDeg, separationDeg } from '../astro/separation.js';
import { LAYERS, OVERLAY } from './layers.js';

const DEG = Math.PI / 180;
const SEGMENTS = 64;
const VERTEX_COUNT = SEGMENTS + 1;
const MID_INDEX = SEGMENTS >> 1;

const vertexShader = /* glsl */ `
  attribute float aT;
  varying float vT;
  void main() {
    vT = aT;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Smooth dashed great-circle arc in arc-progress space.
// Centered on integer cycles so both endpoints (vT = 0 and 1) anchor cleanly on a dash.
const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uDashLen;
  varying float vT;
  void main() {
    float period = max(uDashLen * 2.0, 1e-4);
    float p = abs(fract(vT / period + 0.5) - 0.5);
    float dash = 1.0 - smoothstep(0.22, 0.28, p);
    float a = dash * uOpacity;
    if (a <= 0.004) discard;
    gl_FragColor = vec4(uColor, a);
  }
`;

// Single draw-call geodesic angular ruler mounted in eqjGroup.
export function createRuler() {
  const uniforms = {
    uColor: { value: new THREE.Vector3(0.76, 0.80, 0.86) }, // linear hairline
    uOpacity: { value: 0.85 },
    uDashLen: { value: 0.025 }, // dash length in arc progress (20 cycles with equal gap)
  };

  const positions = new Float32Array(VERTEX_COUNT * 3);
  const progress = new Float32Array(VERTEX_COUNT);
  for (let i = 0; i < VERTEX_COUNT; i++) progress[i] = i / SEGMENTS;

  const positionAttr = new THREE.BufferAttribute(positions, 3);
  positionAttr.setUsage(THREE.DynamicDrawUsage);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positionAttr);
  geometry.setAttribute('aT', new THREE.BufferAttribute(progress, 1));

  const object = new THREE.Line(
    geometry,
    new THREE.ShaderMaterial({ ...OVERLAY, uniforms, vertexShader, fragmentShader }),
  );
  object.renderOrder = LAYERS.RULER;
  object.frustumCulled = false;
  object.visible = false;

  // Scratch buffers to keep setEndpoints allocation-free.
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  const u = [0, 0, 0];
  const mid = [0, 0, 0];
  const result = { sepDeg: 0, paDeg: null, midEqj: mid };

  let hasEndpoints = false;
  let userVisible = true;
  let pixelRatio = 1;

  function syncVisibility() {
    object.visible = hasEndpoints && userVisible;
  }

  function clear() {
    hasEndpoints = false;
    syncVisibility();
  }

  function setEndpoints(aEqj, bEqj) {
    if (!aEqj || !bEqj) {
      clear();
      return null;
    }

    const la = Math.hypot(aEqj[0], aEqj[1], aEqj[2]);
    const lb = Math.hypot(bEqj[0], bEqj[1], bEqj[2]);
    if (!Number.isFinite(la) || !Number.isFinite(lb) || la < 1e-12 || lb < 1e-12) {
      clear();
      return null;
    }

    const ax0 = aEqj[0] / la;
    const ay0 = aEqj[1] / la;
    const az0 = aEqj[2] / la;
    const bx0 = bEqj[0] / lb;
    const by0 = bEqj[1] / lb;
    const bz0 = bEqj[2] / lb;
    // Skip GPU upload and trig rebuild when both endpoints are unchanged.
    if (
      hasEndpoints
      && Math.abs(ax0 - a[0]) < 1e-9 && Math.abs(ay0 - a[1]) < 1e-9 && Math.abs(az0 - a[2]) < 1e-9
      && Math.abs(bx0 - b[0]) < 1e-9 && Math.abs(by0 - b[1]) < 1e-9 && Math.abs(bz0 - b[2]) < 1e-9
    ) {
      return result;
    }

    a[0] = ax0;
    a[1] = ay0;
    a[2] = az0;
    b[0] = bx0;
    b[1] = by0;
    b[2] = bz0;

    const sepDeg = separationDeg(a, b);
    const paDeg = positionAngleDeg(a, b);
    const theta = sepDeg * DEG;

    const cx = a[1] * b[2] - a[2] * b[1];
    const cy = a[2] * b[0] - a[0] * b[2];
    const cz = a[0] * b[1] - a[1] * b[0];
    const sinT = Math.hypot(cx, cy, cz);

    if (sinT >= 1e-6) {
      const invSin = 1 / sinT;
      const ax = cx * invSin;
      const ay = cy * invSin;
      const az = cz * invSin;
      // Unit tangent at a pointing toward b along the short great circle.
      u[0] = ay * a[2] - az * a[1];
      u[1] = az * a[0] - ax * a[2];
      u[2] = ax * a[1] - ay * a[0];
    } else {
      // Near 0° or 180°: build a well-conditioned orthogonal great-circle tangent.
      let rx = 0;
      let ry = 0;
      let rz = 0;
      if (Math.abs(a[0]) < Math.abs(a[1]) && Math.abs(a[0]) < Math.abs(a[2])) rx = 1;
      else if (Math.abs(a[1]) < Math.abs(a[2])) ry = 1;
      else rz = 1;
      const ux = ry * a[2] - rz * a[1];
      const uy = rz * a[0] - rx * a[2];
      const uz = rx * a[1] - ry * a[0];
      const ul = Math.hypot(ux, uy, uz);
      u[0] = ux / ul;
      u[1] = uy / ul;
      u[2] = uz / ul;
    }

    for (let i = 0; i < VERTEX_COUNT; i++) {
      const angle = (i / SEGMENTS) * theta;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const x = c * a[0] + s * u[0];
      const y = c * a[1] + s * u[1];
      const z = c * a[2] + s * u[2];
      const o = i * 3;
      positions[o] = x;
      positions[o + 1] = y;
      positions[o + 2] = z;
      if (i === MID_INDEX) {
        mid[0] = x;
        mid[1] = y;
        mid[2] = z;
      }
    }

    positionAttr.needsUpdate = true;
    hasEndpoints = true;
    syncVisibility();

    result.sepDeg = sepDeg;
    result.paDeg = paDeg;
    return result;
  }

  return {
    object,
    setEndpoints,
    clear,
    setVisible(visible) {
      userVisible = Boolean(visible);
      syncVisibility();
    },
    setPixelRatio(r) {
      pixelRatio = r;
    },
    midpoint(out) {
      if (!object.visible) return null;
      out[0] = mid[0];
      out[1] = mid[1];
      out[2] = mid[2];
      return out;
    },
  };
}
