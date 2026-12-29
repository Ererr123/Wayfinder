// Single boundary between the composition root and the interface.
import { initInspector } from './inspector.js';
import { initLocationPanel } from './location-panel.js';
import { initSearch } from './search.js';

// ctx: { store, clock, catalog, objects, view, url, sky, motion, horizontal, ofDate, autoDetect }
// Returns { onTap(x, y) }; true means the tap was consumed and must not pick a star.
export function initUi({ store, clock, catalog, view, horizontal, autoDetect }) {
  const pos = [0, 0, 0];
  const azAlt = [0, 0];
  const horizontalOf = (index) => horizontal(catalog.positionOf(index, pos), azAlt);

  initInspector({ store, catalog, altitudeOf: (index) => horizontalOf(index)[1] });
  initSearch({
    catalog,
    onPick(index) {
      store.set({ selection: { kind: 'star', id: index } });
      const [az, alt] = horizontalOf(index);
      if (alt > 0) view.camera.setView({ az, alt });
    },
  });
  initLocationPanel({ store, clock, autoDetect });

  return { onTap: () => false };
}
