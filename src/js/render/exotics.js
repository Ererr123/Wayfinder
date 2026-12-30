// Subtle single-draw-call sky-dome markers for real compact objects & AGN.
// Off by default; controlled by settings.compactObjects. Rendered in eqjGroup before post.js
// so nightVision=1 automatically maps them to red.
import * as THREE from 'three';
import { EXOTIC_OBJECTS } from '../data/exotics.js';
import { LAYERS, OVERLAY } from './layers.js';

const TYPE_STYLE = Object.freeze({
  blackhole: { code: 0, rgb: [1.0, 0.68, 0.28] },
  quasar: { code: 1, rgb: [0.58, 0.80, 1.0] },
  pulsar: { code: 2, rgb: [0.52, 0.94, 0.98] },
  magnetar: { code: 2, rgb: [0.78, 0.62, 1.0] },
  whitedwarf: { code: 3, rgb: [0.88, 0.91, 0.96] },
});

const vertexShader = /* glsl */ `
  attribute vec3 aColor;
  attribute float aKind;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vKind;
  void main() {
    vColor = aColor;
    vKind = aKind;
    gl_PointSize = 18.0 * uPixelRatio;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Crisp observatory hairline glyphs:
// 0 = circle + dot (black hole), 1 = diamond + dot (quasar),
// 2 = hairline cross + dot (pulsar/magnetar), 3 = subtle open ring (white dwarf).
const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vKind;
  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    float px = max(fwidth(d), 0.025);
    float alpha = 0.0;

    if (vKind < 0.5) {
      // Black hole: delicate outer ring + tiny dark-centered inner ring
      float ring = 1.0 - smoothstep(0.0, px * 1.4, abs(d - 0.30));
      float inner = 1.0 - smoothstep(0.0, px * 1.3, abs(d - 0.13));
      alpha = max(ring * 0.78, inner * 0.55);
    } else if (vKind < 1.5) {
      // Quasar: crisp rotated square diamond + pinpoint center
      float manh = abs(p.x) + abs(p.y);
      float dm = 1.0 - smoothstep(0.0, px * 1.5, abs(manh - 0.33));
      float dotC = 1.0 - smoothstep(0.04, 0.10, d);
      alpha = max(dm * 0.80, dotC * 0.85);
    } else if (vKind < 2.5) {
      // Pulsar / Magnetar: fine open crosshair + center pinpoint
      float crossH = (1.0 - smoothstep(0.0, px * 1.2, abs(p.y)))
        * smoothstep(0.10, 0.14, abs(p.x))
        * (1.0 - smoothstep(0.32, 0.38, abs(p.x)));
      float crossV = (1.0 - smoothstep(0.0, px * 1.2, abs(p.x)))
        * smoothstep(0.10, 0.14, abs(p.y))
        * (1.0 - smoothstep(0.32, 0.38, abs(p.y)));
      float dotC = 1.0 - smoothstep(0.03, 0.09, d);
      alpha = max(max(crossH, crossV) * 0.78, dotC * 0.82);
    } else {
      // White dwarf: compact subtle ring + center dot
      float ring = 1.0 - smoothstep(0.0, px * 1.3, abs(d - 0.22));
      float dotC = 1.0 - smoothstep(0.02, 0.07, d);
      alpha = max(ring * 0.58, dotC * 0.65);
    }

    if (alpha <= 0.01) discard;
    gl_FragColor = vec4(vColor * alpha, alpha);
  }
`;

export function createExotics(objects = EXOTIC_OBJECTS) {
  const n = objects.length;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const kind = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const o = objects[i];
    const st = TYPE_STYLE[o.type] ?? TYPE_STYLE.whitedwarf;
    pos[i * 3] = o.vec[0];
    pos[i * 3 + 1] = o.vec[1];
    pos[i * 3 + 2] = o.vec[2];
    col[i * 3] = st.rgb[0];
    col[i * 3 + 1] = st.rgb[1];
    col[i * 3 + 2] = st.rgb[2];
    kind[i] = st.code;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geometry.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));

  const uniforms = { uPixelRatio: { value: 1 } };
  const material = new THREE.ShaderMaterial({
    ...OVERLAY,
    blending: THREE.AdditiveBlending,
    uniforms,
    vertexShader,
    fragmentShader,
  });

  const object = new THREE.Points(geometry, material);
  object.renderOrder = LAYERS.EXOTICS;
  object.frustumCulled = false;
  object.visible = false;

  return {
    object,
    setVisible(visible) {
      object.visible = Boolean(visible);
    },
    setPixelRatio(r) {
      uniforms.uPixelRatio.value = r;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
