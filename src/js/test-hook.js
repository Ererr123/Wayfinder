import { earthShadow, eclipseFactor } from './astro/eclipse.js';
import { applyMat3, raDecToVec, worldToAzAlt } from './astro/frames.js';

const DEG = 180 / Math.PI;

// Position angle of EQJ vector v at tangent point pos, measured east from north (0..360 deg).
function positionAngleDeg(pos, v) {
  let ex = -pos[1], ey = pos[0], ez = 0;
  let len = Math.hypot(ex, ey);
  if (len < 1e-6) {
    ex = 1; ey = 0; len = 1;
  }
  ex /= len; ey /= len;
  const nx = pos[1] * ez - pos[2] * ey;
  const ny = pos[2] * ex - pos[0] * ez;
  const nz = pos[0] * ey - pos[1] * ex;
  const ve = v[0] * ex + v[1] * ey + v[2] * ez;
  const vn = v[0] * nx + v[1] * ny + v[2] * nz;
  return (Math.atan2(ve, vn) * DEG + 360) % 360;
}

// Read-only window for end-to-end tests; installed only with ?test=1.
export function installTestHook({
  store, clock, sky, view, catalog, objects, ephemeris, ready, epochYears,
  enterInspect3d, exitInspect3d,
}) {
  let timing = null;
  ready.then((t) => { timing = t; });

  const project = (az, alt) => view.project(az, alt, { x: 0, y: 0, onScreen: false });

  // Screen position and horizontal coordinates of a J2000 unit vector.
  function locate(eqj) {
    const [az, alt] = worldToAzAlt(applyMat3(sky.state.eqjToWorld, eqj, [0, 0, 0]), [0, 0]);
    return { ...project(az, alt), az, alt };
  }

  window.__wayfinder = Object.freeze({
    version: 1,
    ready,
    // Every store key is cloned through, so keys added later appear by themselves.
    state() {
      const s = store.get();
      return {
        ...structuredClone(s),
        utcMs: clock.utcMs(),
        rate: s.time.rate,
        ...view.camera.getView(),
        lstHours: sky.state.lstHours,
        sunAltDeg: sky.state.sunAltDeg,
        stars: catalog.total,
      };
    },
    stats: () => view.stats(),
    star(name) {
      const index = catalog.indexOfName(name);
      return index < 0 ? null : locate(catalog.positionOf(index, [0, 0, 0]));
    },
    object(kind, id) {
      const src = objects.get(kind);
      if (!src || !src.has(id)) return null;
      const pos = src.position(id, [0, 0, 0]);
      if (!pos) return null;
      const mag = src.magnitude ? src.magnitude(id) : null;
      return { ...locate(pos), mag };
    },
    body(id) {
      const b = ephemeris?.byId(id);
      if (!b || b.distAu <= 0) return null;
      const info = { radiusPx: 0, pointWeight: 0, pos: null };
      view.bodyInfo(id, info);
      const loc = locate(info.pos ?? b.pos);
      const m = b.bodyToEqj;
      const pole = [m[2], m[5], m[8]];
      // Sub-observer vector is -pos transformed into body-fixed coords (columns ex, ey, ez).
      const p = b.pos;
      const bx = -(m[0] * p[0] + m[3] * p[1] + m[6] * p[2]);
      const by = -(m[1] * p[0] + m[4] * p[1] + m[7] * p[2]);
      const bz = -(m[2] * p[0] + m[5] * p[1] + m[8] * p[2]);
      return {
        x: loc.x,
        y: loc.y,
        radiusPx: info.radiusPx,
        distAu: b.distAu,
        mag: b.id === 'moon' ? b.mag - 2.5 * Math.log10(eclipseFactor(earthShadow(ephemeris.sunGeoKm, ephemeris.moonGeoKm))) : b.mag,
        litFraction: b.litFraction,
        brightLimbPaDeg: positionAngleDeg(b.pos, b.toSun),
        northPaDeg: positionAngleDeg(b.pos, pole),
        subLon: Math.atan2(by, bx) * DEG,
        subLat: Math.asin(Math.max(-1, Math.min(1, bz))) * DEG,
        pointWeight: info.pointWeight,
      };
    },
    light: () => ({ ...view.lightState() }),
    dso: (id) => view.dso(id),
    smallBody: (id) => view.smallBody(id),
    meteors: () => view.meteors(),
    radec: (raHours, decDeg) => locate(raDecToVec(raHours, decDeg, [0, 0, 0])),
    sample: (x, y, radius) => view.sample(x, y, radius),
    project,
    catalog() {
      const [first, deep] = catalog.tiers;
      // The startup tier holds everything to mag 6.5, then the fainter named stars.
      let core = 0;
      while (core < first.count && first.mag[core] <= 6.5) core++;
      return {
        core,
        named: first.count - core,
        deep: deep?.count ?? 0,
        deepState: catalog.deepState,
        epochYears: epochYears(),
      };
    },
    pickAt(x, y) {
      const hit = view.pick(x, y);
      return hit && objects.get(hit.kind).title(hit.id).name;
    },
    luminance: () => view.luminance(),
    labels: () => view.labels(),
    figure: (con) => view.figure(con),
    inspect3d: {
      open: (kind, id) => {
        const sel = { kind, id };
        store.set({ selection: sel });
        return enterInspect3d?.(sel) ?? false;
      },
      close: () => exitInspect3d?.() ?? false,
      isOpen: () => view.isInspect3dOpen?.() ?? false,
      state: () => view.getInspect3dState?.() ?? null,
      orbit: (dYaw, dPitch) => view.orbitInspect3d?.(dYaw, dPitch),
      targets: () => view.getInspect3dTargets?.() ?? [],
      focus: (idx) => view.focusInspect3dTarget?.(idx) ?? null,
      focusByName: (name) => view.focusInspect3dTargetByName?.(name) ?? null,
      setMoonFilter: (mode, query = '') => view.setInspect3dMoonFilter?.(mode, query) ?? null,
      pan: (dx, dy) => view.panInspect3d?.(dx, dy),
    },
    timing: () => timing && { ...timing },
  });
}
