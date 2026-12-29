import { applyMat3, raDecToVec, worldToAzAlt } from './astro/frames.js';

// Read-only window for end-to-end tests; installed only with ?test=1.
export function installTestHook({ store, clock, sky, view, catalog, ready, epochYears }) {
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
      const star = catalog.getStar(view.pickStar(x, y));
      return star && (star.name ?? star.designation);
    },
    luminance: () => view.luminance(),
    timing: () => timing && { ...timing },
  });
}
