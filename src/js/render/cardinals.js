import { azAltToWorld } from '../astro/frames.js';

const POINTS = [['N', 0], ['E', 90], ['S', 180], ['W', 270]];

export function createCardinals(labelRoot) {
  const labels = POINTS.map(([dir, az]) => {
    const el = document.createElement('div');
    el.className = 'cardinal';
    el.dataset.dir = dir;
    el.textContent = dir;
    labelRoot.appendChild(el);
    return { el, world: azAltToWorld(az, 0, [0, 0, 0]) };
  });
  const screen = { x: 0, y: 0, onScreen: false };

  return {
    // Called only when the view or viewport changes, so idle frames never touch the DOM.
    update(projectWorld) {
      for (let i = 0; i < labels.length; i++) {
        const { el, world } = labels[i];
        projectWorld(world, screen);
        el.style.display = screen.onScreen ? '' : 'none';
        if (!screen.onScreen) continue;
        el.style.left = `${screen.x}px`;
        el.style.top = `${screen.y}px`;
      }
    },
  };
}
