import * as THREE from 'three';
import { boundarySegments } from '../data/boundary-geometry.js';
import { LAYERS, OVERLAY } from './layers.js';

const EQUATOR_SEGMENTS = 256;
// Linear scene luminance added over the sky; all guides stay far below the stars.
const FIGURE_LIGHT = 0.045;
const BOUNDARY_LIGHT = 0.022;
const EQUATOR_LIGHT = 0.02;
const LINE_WIDTH_PX = 1.1; // CSS px core width before 1 px soft edge
const NEAR_CLIP_W = 0.01;
const MAX_GAP_FRAC = 0.3; // never pull endpoints in past 30% of segment screen length
const SECONDARY_GAIN = 0.6;
const HIGHLIGHT_GAIN = 2.2;

// Instanced screen-space quad line shader shared by constellation figures and boundaries.
// Projects endpoints in clip space, clips segments crossing behind the camera (w < 0.01),
// pulls ends inward by pixel gaps capped at 30% of segment length, and extrudes a hairline quad.
const lineVertexShader = /* glsl */ `
  uniform vec2 uViewport;
  uniform float uPixelRatio;
  uniform float uHighlight;

  attribute vec3 aPos;
  attribute vec3 bPos;
  attribute vec2 aGap;
  attribute float aLevel;
  attribute float aFig;

  varying float vAcross;
  varying float vGain;
  varying float vAlongPx;

  void main() {
    mat4 mvp = projectionMatrix * modelViewMatrix;
    vec4 clipA = mvp * vec4(aPos, 1.0);
    vec4 clipB = mvp * vec4(bPos, 1.0);

    bool behindA = clipA.w < ${NEAR_CLIP_W};
    bool behindB = clipB.w < ${NEAR_CLIP_W};
    if (behindA && behindB) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    float gA = aGap.x;
    float gB = aGap.y;
    if (behindA) {
      float t = (${NEAR_CLIP_W} - clipA.w) / (clipB.w - clipA.w);
      clipA = mix(clipA, clipB, t);
      gA = 0.0; // clipped end leaves the viewport edge, so do not gap it
    } else if (behindB) {
      float t = (${NEAR_CLIP_W} - clipB.w) / (clipA.w - clipB.w);
      clipB = mix(clipB, clipA, t);
      gB = 0.0;
    }

    vec2 ndcA = clipA.xy / clipA.w;
    vec2 ndcB = clipB.xy / clipB.w;
    vec2 pxA = (ndcA * 0.5 + 0.5) * uViewport;
    vec2 pxB = (ndcB * 0.5 + 0.5) * uViewport;
    vec2 diff = pxB - pxA;
    float segLen = length(diff);
    if (segLen < 1e-4) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vec2 dir = diff / segLen;
    vec2 perp = vec2(-dir.y, dir.x);

    float maxGap = ${MAX_GAP_FRAC} * segLen;
    gA = min(gA, maxGap);
    gB = min(gB, maxGap);
    if (segLen - gA - gB <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vec2 pA = pxA + dir * gA;
    vec2 pB = pxB - dir * gB;

    float soft = 1.0 / max(uPixelRatio, 1.0);
    float halfExtent = ${(0.5 * LINE_WIDTH_PX).toFixed(4)} + soft;
    vec2 posPx = mix(pA, pB, position.x) + perp * (position.y * halfExtent);
    vec2 ndc = (posPx / uViewport) * 2.0 - 1.0;

    float hi = (uHighlight >= 0.0 && abs(aFig - uHighlight) < 0.5) ? ${HIGHLIGHT_GAIN.toFixed(2)} : 1.0;
    vAcross = position.y * halfExtent;
    vGain = aLevel * hi;
    vAlongPx = position.x * max(0.0, segLen - gA - gB);
    gl_Position = vec4(ndc, 0.0, 1.0);
  }
`;

const lineFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uPixelRatio;
  uniform float uDash;

  varying float vAcross;
  varying float vGain;
  varying float vAlongPx;

  void main() {
    float soft = 1.0 / max(uPixelRatio, 1.0);
    float halfCore = ${(0.5 * LINE_WIDTH_PX).toFixed(4)};
    float edge0 = max(0.0, halfCore - 0.5 * soft);
    float edge1 = halfCore + 0.5 * soft;
    float a = 1.0 - smoothstep(edge0, edge1, abs(vAcross));
    if (uDash > 0.0) {
      float phase = mod(vAlongPx, 10.0);
      a *= 1.0 - smoothstep(4.5, 5.5, phase);
    }
    if (a <= 0.0) discard;
    gl_FragColor = vec4(uColor * (vGain * uOpacity), a);
  }
`;

function createQuadBaseGeometry() {
  const geom = new THREE.InstancedBufferGeometry();
  // Unit quad: x in [0, 1] along segment, y in [-1, +1] across segment.
  const verts = new Float32Array([
    0, -1, 0,
    1, -1, 0,
    0, 1, 0,
    1, 1, 0,
  ]);
  geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geom.setIndex([0, 1, 2, 2, 1, 3]);
  return geom;
}

function createLineMaterial(light, dashed = false) {
  const uniforms = {
    uViewport: { value: new THREE.Vector2(1, 1) },
    uPixelRatio: { value: 1 },
    uHighlight: { value: -1 },
    uColor: { value: new THREE.Vector3(light * 0.97, light * 1.00, light * 1.04) },
    uOpacity: { value: 1 },
    uDash: { value: dashed ? 1 : 0 },
  };
  return new THREE.ShaderMaterial({
    ...OVERLAY,
    blending: THREE.AdditiveBlending,
    uniforms,
    vertexShader: lineVertexShader,
    fragmentShader: lineFragmentShader,
  });
}

function shaderFader(object, uniforms) {
  return (f) => {
    uniforms.uOpacity.value = f;
    object.visible = f > 0;
  };
}

// Guides fade with the stars they annotate; a fully faded one is skipped altogether.
function fader(object) {
  return (f) => {
    object.material.opacity = f;
    object.visible = f > 0;
  };
}

function guideMaterial(light) {
  const material = new THREE.LineBasicMaterial({ ...OVERLAY, blending: THREE.AdditiveBlending });
  material.color.setRGB(light * 0.92, light, light * 1.12);
  return material;
}

function gapForMag(mag) {
  return Math.max(4, Math.min(9, 9 - 1.2 * mag));
}

export function createFigures(catalog, figures) {
  const starA = [];
  const starB = [];
  const hipA = [];
  const hipB = [];
  const gaps = [];
  const levels = [];
  const figIds = [];
  const figIndexByCon = new Map();
  const figRanges = new Map();
  const coreMag = catalog.tiers[0].mag;

  const list = figures.figures;
  for (let fi = 0; fi < list.length; fi++) {
    const figure = list[fi];
    figIndexByCon.set(figure.con, fi);
    const start = starA.length;
    for (const chain of figure.chains) {
      const level = chain.secondary ? SECONDARY_GAIN : 1;
      const stars = chain.stars;
      for (let i = 0; i < stars.length - 1; i++) {
        const hA = stars[i];
        const hB = stars[i + 1];
        const idxA = catalog.indexOfHip(hA);
        const idxB = catalog.indexOfHip(hB);
        if (idxA < 0 || idxB < 0) continue;
        starA.push(idxA);
        starB.push(idxB);
        hipA.push(hA);
        hipB.push(hB);
        gaps.push(gapForMag(coreMag[idxA]), gapForMag(coreMag[idxB]));
        levels.push(level);
        figIds.push(fi);
      }
    }
    figRanges.set(figure.con, { start, count: starA.length - start });
  }

  const segCount = starA.length;
  const aArr = new Float32Array(segCount * 3);
  const bArr = new Float32Array(segCount * 3);
  const aAttr = new THREE.InstancedBufferAttribute(aArr, 3);
  const bAttr = new THREE.InstancedBufferAttribute(bArr, 3);

  const geometry = createQuadBaseGeometry();
  geometry.instanceCount = segCount;
  geometry.setAttribute('aPos', aAttr);
  geometry.setAttribute('bPos', bAttr);
  geometry.setAttribute('aGap', new THREE.InstancedBufferAttribute(new Float32Array(gaps), 2));
  geometry.setAttribute('aLevel', new THREE.InstancedBufferAttribute(new Float32Array(levels), 1));
  geometry.setAttribute('aFig', new THREE.InstancedBufferAttribute(new Float32Array(figIds), 1));

  const material = createLineMaterial(FIGURE_LIGHT);
  const uniforms = material.uniforms;
  const object = new THREE.Mesh(geometry, material);
  object.renderOrder = LAYERS.LINES;
  object.frustumCulled = false;

  const tmp = [0, 0, 0];
  function moved() {
    for (let i = 0; i < segCount; i++) {
      catalog.positionOf(starA[i], tmp);
      aArr[i * 3] = tmp[0];
      aArr[i * 3 + 1] = tmp[1];
      aArr[i * 3 + 2] = tmp[2];
      catalog.positionOf(starB[i], tmp);
      bArr[i * 3] = tmp[0];
      bArr[i * 3 + 1] = tmp[1];
      bArr[i * 3 + 2] = tmp[2];
    }
    aAttr.needsUpdate = true;
    bAttr.needsUpdate = true;
  }
  moved();

  return {
    object,
    moved,
    setNightFade: shaderFader(object, uniforms),
    setView(width, height, pixelRatio) {
      uniforms.uViewport.value.set(Math.max(1, width), Math.max(1, height));
      uniforms.uPixelRatio.value = Math.max(1, pixelRatio || 1);
    },
    highlight(con) {
      uniforms.uHighlight.value = con == null ? -1 : (figIndexByCon.get(con) ?? -1);
    },
    segmentsOf(con, out = []) {
      out.length = 0;
      const range = figRanges.get(con);
      if (!range) return out;
      const end = range.start + range.count;
      for (let i = range.start; i < end; i++) {
        const o = i * 3;
        out.push({
          ax: aArr[o],
          ay: aArr[o + 1],
          az: aArr[o + 2],
          bx: bArr[o],
          by: bArr[o + 1],
          bz: bArr[o + 2],
          gapA: gaps[i * 2],
          gapB: gaps[i * 2 + 1],
          secondary: levels[i] < 1,
          starA: hipA[i],
          starB: hipB[i],
        });
      }
      return out;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

// IAU constellation boundaries subdivided from B1875 arcs into J2000 EQJ great-circle chords.
export function createBoundaries(edges, b1875Matrix) {
  const segs = boundarySegments(edges, b1875Matrix, 0.01);
  const segCount = segs.length / 6;
  const aArr = new Float32Array(segCount * 3);
  const bArr = new Float32Array(segCount * 3);
  for (let i = 0; i < segCount; i++) {
    const s = i * 6;
    const d = i * 3;
    aArr[d] = segs[s];
    aArr[d + 1] = segs[s + 1];
    aArr[d + 2] = segs[s + 2];
    bArr[d] = segs[s + 3];
    bArr[d + 1] = segs[s + 4];
    bArr[d + 2] = segs[s + 5];
  }

  const levels = new Float32Array(segCount);
  levels.fill(1);
  const figIds = new Float32Array(segCount);
  figIds.fill(-1);

  const geometry = createQuadBaseGeometry();
  geometry.instanceCount = segCount;
  geometry.setAttribute('aPos', new THREE.InstancedBufferAttribute(aArr, 3));
  geometry.setAttribute('bPos', new THREE.InstancedBufferAttribute(bArr, 3));
  geometry.setAttribute('aGap', new THREE.InstancedBufferAttribute(new Float32Array(segCount * 2), 2));
  geometry.setAttribute('aLevel', new THREE.InstancedBufferAttribute(levels, 1));
  geometry.setAttribute('aFig', new THREE.InstancedBufferAttribute(figIds, 1));

  const material = createLineMaterial(BOUNDARY_LIGHT, true);
  const uniforms = material.uniforms;
  const object = new THREE.Mesh(geometry, material);
  object.renderOrder = LAYERS.BOUNDARIES;
  object.frustumCulled = false;

  return {
    object,
    setNightFade: shaderFader(object, uniforms),
    setView(width, height, pixelRatio) {
      uniforms.uViewport.value.set(Math.max(1, width), Math.max(1, height));
      uniforms.uPixelRatio.value = Math.max(1, pixelRatio || 1);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

// Celestial equator of date: the z = 0 circle of the EQD frame.
export function createEquator() {
  const positions = new Float32Array((EQUATOR_SEGMENTS + 1) * 3);
  for (let i = 0; i <= EQUATOR_SEGMENTS; i++) {
    const a = (i / EQUATOR_SEGMENTS) * Math.PI * 2;
    positions[i * 3] = Math.cos(a);
    positions[i * 3 + 1] = Math.sin(a);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const object = new THREE.Line(geometry, guideMaterial(EQUATOR_LIGHT));
  object.renderOrder = LAYERS.GRID;
  object.frustumCulled = false;
  return { object, setNightFade: fader(object) };
}
