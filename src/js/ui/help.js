// Keyboard and pointer help, generated from the shortcut registry, with data credits.
import { CREDITS } from '../data/credits.js';
import { el } from './dom.js';

// Only what the app uses today. A milestone that ships a source adds its `use` here.
const SHOWN = [
  'Stars',
  'Deep-sky objects',
  'Globular cluster magnitudes',
  'Galaxy magnitudes and sizes',
  'Deep-sky sizes and magnitudes',
  'Some deep-sky object names',
  'A deep-sky object name and type',
  'Constellation figures and boundaries',
  'Meteor showers, Meteor Shower Calendar 2027',
  'Sun, Moon and planet positions',
  'Comet and asteroid orbits, moon magnitudes',
  'Brightness of three great comets',
  'Moon feature positions',
  'Planet surfaces in the 3D view',
  'Lunar surface map',
  'Pluto, Titan and Enceladus global maps',
  'Moons of the planets',
  'Exoplanets',
  'Satellite tracking (SGP4)',
  '3D rendering',
  'Place search',
];
const KEY_NAMES = {
  ' ': 'Space', 'ctrl+k': 'Ctrl+K', 'meta+k': 'Cmd+K', Escape: 'Esc',
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
};
const GESTURES = [['Drag', 'Look around'], ['Scroll', 'Zoom'], ['Click or tap', 'Select an object']];

const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

export function initHelp({ root, overlays, shortcuts }) {
  const list = el('dl');
  const heading = el('h3', {}, 'Credits');
  const element = el('div', {
    id: 'help', class: 'surface dialog', role: 'dialog', 'aria-label': 'Keyboard shortcuts',
  },
  el('button', { type: 'button', class: 'close', 'aria-label': 'Close', onclick: () => overlays.close() }, '×'),
  el('h2', {}, 'Keyboard shortcuts'),
  list,
  heading,
  el('ul', { class: 'credits' }, CREDITS.filter((c) => SHOWN.includes(c.use)).map((c) => el('li', {},
    link(c.url, c.name), `. ${c.use}. `, c.licenceUrl ? link(c.licenceUrl, c.licence) : c.licence))));
  root.append(element);

  const row = (keys, label) => el('div', {}, el('dt', {}, keys), el('dd', {}, label));

  overlays.register('help', {
    element,
    modal: true,
    // Built on opening, so every module has had its chance to add keys.
    onOpen() {
      const keys = new Map();
      for (const entry of shortcuts.list()) {
        const names = entry.keys.map((k) => KEY_NAMES[k] ?? k.toUpperCase());
        keys.set(entry.label, [...(keys.get(entry.label) ?? []), ...names]);
      }
      list.replaceChildren(
        ...[...keys].map(([label, names]) => row(names.map((n) => el('kbd', {}, n)), label)),
        ...GESTURES.map(([gesture, label]) => row(gesture, label)),
      );
    },
  });

  return {
    showCredits() {
      overlays.open('help');
      heading.scrollIntoView({ block: 'start' });
      element.querySelector('.credits a')?.focus({ preventScroll: true });
    },
  };
}
