import { bayerFlamsteed, normalize } from '../data/designation.js';

// Catalog-number queries can name a star that is only in the deep tier.
const CATALOG_NUMBER = /^(hip|hd) ?0*[1-9]\d*$/;

// Long enough that typing "hip 32349" does not fetch the deep tier at "hip 3".
const DEEP_SEARCH_DELAY_MS = 350;

export function initSearch({ catalog, onPick }) {
  const wrap = document.getElementById('search-wrap');
  const input = document.getElementById('search-input');
  const results = document.getElementById('search-results');
  const divider = document.getElementById('search-divider');
  let hits = [];
  let revision = 0; // bumps on every clear, so a late deep load cannot reopen the list

  function clear() {
    revision++;
    hits = [];
    results.replaceChildren();
    divider.hidden = true;
  }

  function pick(hit) {
    input.value = hit.label;
    clear();
    onPick(hit.index);
  }

  function row(hit) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'result-item';
    const label = document.createElement('span');
    label.textContent = hit.label;
    const star = catalog.getStar(hit.index);
    const alt = star.name && bayerFlamsteed(star);
    if (alt) {
      const second = document.createElement('span');
      second.className = 'result-alt';
      second.textContent = alt;
      label.append(second);
    }
    const mag = document.createElement('span');
    mag.className = 'result-mag';
    mag.textContent = hit.mag == null ? '' : `mag ${hit.mag.toFixed(2)}`;
    button.append(label, mag);
    button.addEventListener('click', () => pick(hit));
    return button;
  }

  function run() {
    const query = input.value.trim();
    clear();
    if (!query) return;
    hits = catalog.search(query, 8);
    results.append(...hits.map(row));
    divider.hidden = hits.length === 0;

    if (!hits.length && catalog.deepState !== 'ready' && CATALOG_NUMBER.test(normalize(query))) {
      const asked = revision;
      setTimeout(() => {
        if (asked !== revision) return;
        catalog.loadDeep().then(
          () => { if (asked === revision && input.value.trim() === query) run(); },
          () => {}, // stays quiet; the next keystroke retries
        );
      }, DEEP_SEARCH_DELAY_MS);
    }
  }

  input.addEventListener('input', run);

  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { clear(); input.blur(); }
    else if (e.key === 'Enter' && hits.length) { e.preventDefault(); pick(hits[0]); }
  });

  document.addEventListener('click', e => {
    if (!wrap.contains(e.target)) clear();
  });
}
