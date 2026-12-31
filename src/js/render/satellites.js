// Live sky-dome satellite renderer:
//   - 1 LineSegments draw call for ±5 min orbital arc tracks (20 steps each side × 15 s)
//   - 1 Points draw call for crisp hairline diamond+dot satellite markers
// Rendered in eqjGroup before post.js so nightVision=1 automatically maps them to red.
import * as THREE from 'three';
import { propagateSatellite } from '../astro/satellites.js';
import { LAYERS, OVERLAY } from './layers.js';

const SIDE_STEPS = 20; // ±20 steps × 15 s = ±5 min
const SAMPLE_COUNT = SIDE_STEPS * 2 + 1;
const SEGS_PER_SAT = SIDE_STEPS * 2;
const VERTS_PER_SAT = SEGS_PER_SAT * 2;
const STEP_SEC = 15;
const STEP_MS = STEP_SEC * 1000;
const TRACK_REBUILD_MS = 5000;

const SUNLIT_RGB = [0.92, 0.96, 1.0];
const SHADOW_RGB = [0.42, 0.46, 0.54];

const markerVertexShader = /* glsl */ `
  attribute vec3 aColor;
  attribute float aAlpha;
  attribute float aSelected;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    gl_PointSize = (15.0 + aSelected * 4.0) * uPixelRatio;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Crisp observatory hairline diamond + pinpoint dot.
const markerFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    float manh = abs(p.x) + abs(p.y);
    float px = max(fwidth(manh), 0.035);
    float diamond = 1.0 - smoothstep(0.0, px * 1.4, abs(manh - 0.30));
    float dotC = 1.0 - smoothstep(0.035, 0.085, d);
    float shape = max(diamond * 0.80, dotC * 0.95);
    float alpha = shape * vAlpha;
    if (alpha <= 0.01) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

const trackVertexShader = /* glsl */ `
  attribute vec3 aColor;
  attribute float aAlpha;
  attribute float aTimeSec;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vTimeSec;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vTimeSec = aTimeSec;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Subtle hairline arc: faint continuous past trail, crisp dashed future track, smooth fade at ±5 min.
const trackFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vTimeSec;
  void main() {
    float fade = 1.0 - smoothstep(100.0, 300.0, abs(vTimeSec));
    if (fade <= 0.004) discard;
    float pattern = 0.38;
    if (vTimeSec >= 0.0) {
      float p = abs(fract(vTimeSec / 30.0) - 0.5);
      pattern = 0.62 * (1.0 - smoothstep(0.22, 0.30, p));
    }
    float alpha = vAlpha * fade * pattern;
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

function isAboveHorizon(posEqj, altDeg, eqjToWorld) {
  if (eqjToWorld) {
    const up = eqjToWorld[3] * posEqj[0] + eqjToWorld[4] * posEqj[1] + eqjToWorld[5] * posEqj[2];
    return up > 0;
  }
  return altDeg > 0;
}

export function createSatellitesRenderer(maxSats = 32) {
  const cap = Math.max(1, maxSats | 0);
  const maxTrackVerts = cap * VERTS_PER_SAT;

  // Preallocated marker buffers.
  const markerPos = new Float32Array(cap * 3);
  const markerCol = new Float32Array(cap * 3);
  const markerAlpha = new Float32Array(cap);
  const markerSel = new Float32Array(cap);

  const markerPosAttr = new THREE.BufferAttribute(markerPos, 3);
  const markerColAttr = new THREE.BufferAttribute(markerCol, 3);
  const markerAlphaAttr = new THREE.BufferAttribute(markerAlpha, 1);
  const markerSelAttr = new THREE.BufferAttribute(markerSel, 1);
  markerPosAttr.setUsage(THREE.DynamicDrawUsage);
  markerColAttr.setUsage(THREE.DynamicDrawUsage);
  markerAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  markerSelAttr.setUsage(THREE.DynamicDrawUsage);

  const markerGeo = new THREE.BufferGeometry();
  markerGeo.setAttribute('position', markerPosAttr);
  markerGeo.setAttribute('aColor', markerColAttr);
  markerGeo.setAttribute('aAlpha', markerAlphaAttr);
  markerGeo.setAttribute('aSelected', markerSelAttr);
  markerGeo.setDrawRange(0, 0);

  const markerUniforms = { uPixelRatio: { value: 1 } };
  const markerMat = new THREE.ShaderMaterial({
    ...OVERLAY,
    uniforms: markerUniforms,
    vertexShader: markerVertexShader,
    fragmentShader: markerFragmentShader,
  });

  const markers = new THREE.Points(markerGeo, markerMat);
  markers.renderOrder = LAYERS.SATELLITES;
  markers.frustumCulled = false;

  // Preallocated orbital track buffers.
  const trackPos = new Float32Array(maxTrackVerts * 3);
  const trackCol = new Float32Array(maxTrackVerts * 3);
  const trackAlpha = new Float32Array(maxTrackVerts);
  const trackTimeSec = new Float32Array(maxTrackVerts);

  const trackPosAttr = new THREE.BufferAttribute(trackPos, 3);
  const trackColAttr = new THREE.BufferAttribute(trackCol, 3);
  const trackAlphaAttr = new THREE.BufferAttribute(trackAlpha, 1);
  const trackTimeAttr = new THREE.BufferAttribute(trackTimeSec, 1);
  trackPosAttr.setUsage(THREE.DynamicDrawUsage);
  trackColAttr.setUsage(THREE.DynamicDrawUsage);
  trackAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  trackTimeAttr.setUsage(THREE.DynamicDrawUsage);

  const trackGeo = new THREE.BufferGeometry();
  trackGeo.setAttribute('position', trackPosAttr);
  trackGeo.setAttribute('aColor', trackColAttr);
  trackGeo.setAttribute('aAlpha', trackAlphaAttr);
  trackGeo.setAttribute('aTimeSec', trackTimeAttr);
  trackGeo.setDrawRange(0, 0);

  const trackMat = new THREE.ShaderMaterial({
    ...OVERLAY,
    vertexShader: trackVertexShader,
    fragmentShader: trackFragmentShader,
  });

  const trackLines = new THREE.LineSegments(trackGeo, trackMat);
  trackLines.renderOrder = LAYERS.SATELLITES;
  trackLines.frustumCulled = false;

  // Reused scratch buffers for track propagation (zero per-frame allocations).
  const samplePos = new Float32Array(SAMPLE_COUNT * 3);
  const sampleAlt = new Float32Array(SAMPLE_COUNT);
  const sampleSunlit = new Uint8Array(SAMPLE_COUNT);
  const sampleOk = new Uint8Array(SAMPLE_COUNT);
  const propagateOpts = { eqjToWorld: null };

  let lastTrackUtc = NaN;
  let lastTrackLat = NaN;
  let lastTrackLon = NaN;
  let lastTrackSel = null;
  let lastTrackCount = -1;

  function writeTrackVertex(vi, si, tSec, alpha) {
    const so = si * 3;
    const vo = vi * 3;
    const rgb = sampleSunlit[si] ? SUNLIT_RGB : SHADOW_RGB;
    trackPos[vo] = samplePos[so];
    trackPos[vo + 1] = samplePos[so + 1];
    trackPos[vo + 2] = samplePos[so + 2];
    trackCol[vo] = rgb[0];
    trackCol[vo + 1] = rgb[1];
    trackCol[vo + 2] = rgb[2];
    trackAlpha[vi] = alpha;
    trackTimeSec[vi] = tSec;
  }

  function rebuildTracks(sats, satelliteSource, utcMs, latDeg, lonDeg, eqjToWorld, selectedId) {
    let vertCount = 0;
    const n = Math.min(sats.length, cap);
    propagateOpts.eqjToWorld = eqjToWorld ?? null;

    for (let i = 0; i < n; i++) {
      const sat = sats[i];
      const st = satelliteSource.stateOf(sat.id);
      if (!st) continue;
      const isSelected = selectedId !== null && sat.id === selectedId;
      const aboveNow = isAboveHorizon(st.posEqj, st.altDeg, eqjToWorld);
      if (!aboveNow && !isSelected) continue;

      for (let k = 0; k < SAMPLE_COUNT; k++) {
        const t = utcMs + (k - SIDE_STEPS) * STEP_MS;
        let p = null;
        try {
          p = propagateSatellite(sat, t, latDeg, lonDeg, propagateOpts);
        } catch {
          p = null;
        }
        if (!p) {
          sampleOk[k] = 0;
          continue;
        }
        sampleOk[k] = 1;
        samplePos[k * 3] = p.posEqj[0];
        samplePos[k * 3 + 1] = p.posEqj[1];
        samplePos[k * 3 + 2] = p.posEqj[2];
        sampleAlt[k] = eqjToWorld
          ? Math.asin(Math.max(-1, Math.min(1,
            eqjToWorld[3] * p.posEqj[0] + eqjToWorld[4] * p.posEqj[1] + eqjToWorld[5] * p.posEqj[2],
          )))
          : p.altDeg;
        sampleSunlit[k] = p.sunlit ? 1 : 0;
      }

      const alpha = isSelected ? 0.90 : 0.62;
      for (let k = 0; k < SEGS_PER_SAT; k++) {
        if (!sampleOk[k] || !sampleOk[k + 1]) continue;
        // For unselected satellites, skip segments entirely below the mathematical horizon.
        if (!isSelected && sampleAlt[k] <= 0 && sampleAlt[k + 1] <= 0) continue;
        if (vertCount + 2 > maxTrackVerts) break;
        const tA = (k - SIDE_STEPS) * STEP_SEC;
        const tB = tA + STEP_SEC;
        writeTrackVertex(vertCount, k, tA, alpha);
        writeTrackVertex(vertCount + 1, k + 1, tB, alpha);
        vertCount += 2;
      }
    }

    trackGeo.setDrawRange(0, vertCount);
    if (vertCount > 0) {
      trackPosAttr.needsUpdate = true;
      trackColAttr.needsUpdate = true;
      trackAlphaAttr.needsUpdate = true;
      trackTimeAttr.needsUpdate = true;
    }

    lastTrackUtc = utcMs;
    lastTrackLat = latDeg;
    lastTrackLon = lonDeg;
    lastTrackSel = selectedId;
    lastTrackCount = sats.length;
  }

  function update(satelliteSource, utcMs, latDeg, lonDeg, eqjToWorld = null, selectedId = null) {
    const sats = satelliteSource?.satellites;
    if (!sats || sats.length === 0) {
      markerGeo.setDrawRange(0, 0);
      trackGeo.setDrawRange(0, 0);
      lastTrackCount = 0;
      return;
    }

    const sel = selectedId ?? null;
    const n = Math.min(sats.length, cap);
    let mCount = 0;

    for (let i = 0; i < n; i++) {
      const sat = sats[i];
      const st = satelliteSource.stateOf(sat.id);
      if (!st || !isAboveHorizon(st.posEqj, st.altDeg, eqjToWorld)) continue;

      const isSelected = sel !== null && sat.id === sel;
      const rgb = st.sunlit ? SUNLIT_RGB : SHADOW_RGB;
      const o = mCount * 3;
      markerPos[o] = st.posEqj[0];
      markerPos[o + 1] = st.posEqj[1];
      markerPos[o + 2] = st.posEqj[2];
      markerCol[o] = rgb[0];
      markerCol[o + 1] = rgb[1];
      markerCol[o + 2] = rgb[2];
      markerAlpha[mCount] = isSelected ? 0.96 : (st.sunlit ? 0.88 : 0.56);
      markerSel[mCount] = isSelected ? 1 : 0;
      mCount++;
    }

    markerGeo.setDrawRange(0, mCount);
    if (mCount > 0) {
      markerPosAttr.needsUpdate = true;
      markerColAttr.needsUpdate = true;
      markerAlphaAttr.needsUpdate = true;
      markerSelAttr.needsUpdate = true;
    }

    const trackDirty = !Number.isFinite(lastTrackUtc)
      || !Number.isFinite(utcMs)
      || Math.abs(utcMs - lastTrackUtc) >= TRACK_REBUILD_MS
      || sel !== lastTrackSel
      || latDeg !== lastTrackLat
      || lonDeg !== lastTrackLon
      || sats.length !== lastTrackCount;
    if (trackDirty && Number.isFinite(utcMs) && Number.isFinite(latDeg) && Number.isFinite(lonDeg)) {
      rebuildTracks(sats, satelliteSource, utcMs, latDeg, lonDeg, eqjToWorld, sel);
    }
  }

  return {
    objects: [trackLines, markers],
    update,
    setVisible(on) {
      const vis = Boolean(on);
      trackLines.visible = vis;
      markers.visible = vis;
    },
    setPixelRatio(r) {
      markerUniforms.uPixelRatio.value = r;
    },
    dispose() {
      markerGeo.dispose();
      markerMat.dispose();
      trackGeo.dispose();
      trackMat.dispose();
    },
  };
}
