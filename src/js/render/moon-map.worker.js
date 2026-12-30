import { bakeMoonMap } from './moon-map.js';

const map = bakeMoonMap();
self.postMessage(map, [map.data.buffer]);
