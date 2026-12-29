// Location popover: place search, coordinates, device position and preset sites.
import { el, setText } from './dom.js';
import { createGeocoder, parseLatLon } from './geocoder.js';
import { createLocator } from './locate.js';
import { PRESETS } from './presets.js';

const MESSAGES = {
  empty: 'No place found for that name.',
  offline: 'Can\'t reach the location service. Enter coordinates instead.',
  timeout: 'The location service took too long. Try again.',
  'rate-limited': 'The location service is busy. Wait a minute and try again.',
  error: 'The location service returned an error.',
};
const SOURCES = {
  default: 'No location set. Showing a default sky.',
  url: 'From the page address',
  gps: 'From this device',
  ip: 'Approximate, from your network address',
  search: 'From your search',
  manual: 'Set by you',
};

const coordinates = (lat, lon) => `${lat.toFixed(2)}, ${lon.toFixed(2)}`;

export function initLocation({ root, opener, store, overlays, prefs, autoDetect }) {
  const input = el('input', {
    id: 'loc-query', type: 'text', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search',
    'aria-label': 'Place name, or latitude and longitude', placeholder: 'Place, or latitude, longitude',
  });
  const status = el('p', { id: 'loc-status', class: 'status', 'aria-live': 'polite' });
  const results = el('ul', { id: 'loc-results', 'aria-label': 'Places found' });
  const credit = el('p', { class: 'muted footnote' }, '© OpenStreetMap contributors');
  const current = el('p', { id: 'loc-current', class: 'num' });
  const source = el('p', { class: 'muted' });

  const geocoder = createGeocoder({
    fetchFn: (url, options) => fetch(url, options),
    now: () => Date.now(),
    delay: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
  });
  const locator = createLocator({
    store,
    fetchFn: (url, options) => fetch(url, options),
    geolocation: navigator.geolocation,
    isTyping: () => input.value.trim() !== '',
    save: (location) => prefs.update({ location }),
    onStatus: (text) => setText(status, text),
  });

  let revision = 0; // results belong to the text that asked for them

  function clearResults() {
    revision++;
    results.replaceChildren();
    credit.hidden = true;
    setText(status, '');
  }

  function done(lat, lon, origin, label) {
    input.value = '';
    clearResults();
    locator.choose(lat, lon, origin, label);
    overlays.close();
  }

  async function search(event) {
    event.preventDefault();
    const text = input.value.trim();
    clearResults();
    if (!text) return;
    const typed = parseLatLon(text);
    if (typed) { done(typed.lat, typed.lon, 'manual', null); return; }
    const asked = revision;
    setText(status, 'Searching…');
    const answer = await geocoder.search(text);
    if (asked !== revision || answer.status === 'superseded') return;
    setText(status, MESSAGES[answer.status] ?? '');
    results.replaceChildren(...answer.results.map((place) => el('li', {}, el('button', {
      type: 'button',
      // ", Foo" has nothing before its comma; the coordinates then stand in.
      onclick: () => done(place.lat, place.lon, 'search', place.label.split(',')[0].trim() || null),
    }, place.label))));
    credit.hidden = answer.results.length === 0;
  }

  input.addEventListener('input', clearResults);

  const element = el('div', {
    id: 'location', class: 'surface popover', role: 'dialog', 'aria-label': 'Location',
  },
  current, source,
  el('form', { class: 'row', onsubmit: search }, input, el('button', { type: 'submit' }, 'Search')),
  status, results, credit,
  el('button', { type: 'button', id: 'loc-device', onclick: () => locator.useDevice() }, 'Use my location'),
  el('h3', {}, 'Observing sites'),
  el('ul', { class: 'presets' }, PRESETS.map((site) => el('li', {}, el('button', {
    type: 'button', onclick: () => done(site.lat, site.lon, 'manual', site.name),
  }, site.name)))),
  el('button', { type: 'button', id: 'loc-reset', onclick: () => locator.reset() }, 'Reset to default'));
  root.append(element);

  function refresh() {
    const { lat, lon, locationSource, placeLabel } = store.get();
    let name = placeLabel || coordinates(lat, lon);
    if (locationSource === 'default') name = 'Set location';
    setText(opener, name);
    opener.setAttribute('aria-label', `Location: ${name}`);
    setText(current, `${coordinates(lat, lon)}${placeLabel ? `, ${placeLabel}` : ''}`);
    setText(source, SOURCES[locationSource] ?? '');
  }

  store.subscribe(['lat', 'lon', 'locationSource', 'placeLabel'], refresh);
  refresh();
  clearResults();
  overlays.register('location', { element, opener, onClose: () => { input.value = ''; clearResults(); } });
  if (autoDetect) locator.detect();
}
