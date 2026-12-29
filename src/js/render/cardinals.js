import { azAltToWorld } from '../astro/frames.js';
import { ANCHORS } from './label-layout.js';

const POINTS = [['N', 0], ['E', 90], ['S', 180], ['W', 270]];
const DATA_ATTRS = POINTS.map(([dir]) => ({ dir }));
const WORLD_VECTORS = POINTS.map(([, az]) => azAltToWorld(az, 0, new Float64Array(3)));

// Label-set descriptor for N, E, S, W on the horizon, compatible with createLabelLayer.
export function createCardinals() {
  return {
    kind: 'cardinal',
    frame: 'world',
    priority: 100,
    anchors: ANCHORS.CENTRE,
    count: POINTS.length,
    className: 'cardinal',
    text: (i) => POINTS[i][0],
    dataAttr: (i) => DATA_ATTRS[i],
    position(i, out) {
      const v = WORLD_VECTORS[i];
      out[0] = v[0];
      out[1] = v[1];
      out[2] = v[2];
      return out;
    },
    weight: () => 1,
  };
}
