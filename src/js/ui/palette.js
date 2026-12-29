// Search palette: a combobox over the providers. Focus stays in the input.
import { el, setText } from './dom.js';
import { searchProviders } from './providers.js';

// Numbers are typed a digit at a time. Waiting keeps "hip 3" from fetching the deep
// catalog on the way to "hip 32349".
const NUMBER_DELAY_MS = 350;

export function initPalette({ root, opener, overlays, providers }) {
  const input = el('input', {
    id: 'palette-input', type: 'text', role: 'combobox', autocomplete: 'off', spellcheck: 'false',
    'aria-label': 'Search objects and commands', 'aria-expanded': 'false',
    'aria-controls': 'palette-list', 'aria-autocomplete': 'list', placeholder: 'Search',
    enterkeyhint: 'go',
  });
  const list = el('ul', { id: 'palette-list', role: 'listbox', 'aria-label': 'Results' });
  const status = el('p', { class: 'status', 'aria-live': 'polite' });
  const element = el('div', {
    id: 'palette', class: 'surface', role: 'dialog', 'aria-label': 'Search',
  }, input, list, status);
  root.append(element);

  let results = [];
  let shownFor = null; // the query the rows answer
  let active = 0;
  let token = 0;
  let timer = null;

  function highlight(index) {
    active = index;
    [...list.children].forEach((row, i) => row.setAttribute('aria-selected', String(i === index)));
    const row = list.children[index];
    if (row) {
      input.setAttribute('aria-activedescendant', row.id);
      row.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function render(next, query) {
    results = next;
    shownFor = query;
    list.replaceChildren(...next.map((result, i) => el('li', {
      id: `palette-row-${i}`,
      role: 'option',
      onclick: () => choose(result),
      onpointerdown: (e) => e.preventDefault(), // the input keeps focus
      onpointermove: () => { if (active !== i) highlight(i); },
    },
    el('span', { class: 'label' }, result.label),
    el('span', { class: 'detail' }, result.detail ?? ''),
    el('span', { class: 'value num' }, result.value ?? ''))));
    input.setAttribute('aria-expanded', String(next.length > 0));
    highlight(0);
  }

  function reset() {
    token++;
    clearTimeout(timer);
    render([], null);
    setText(status, '');
  }

  function choose(result) {
    if (!result) return;
    // Run first, then close only if still on the palette so an overlay it opens stays open.
    const message = result.run();
    if (message) setText(status, message);
    else if (overlays.current() === 'palette') overlays.close();
  }

  async function search(query) {
    const asked = ++token;
    const waiting = setTimeout(() => { if (asked === token) setText(status, 'Searching…'); }, 500);
    const next = await searchProviders(providers, query);
    clearTimeout(waiting);
    if (asked !== token) return false; // the text moved on
    render(next, query);
    setText(status, next.length ? '' : 'No match');
    return true;
  }

  input.addEventListener('input', () => {
    token++;
    clearTimeout(timer);
    setText(status, '');
    const query = input.value.trim();
    if (!query) { reset(); return; }
    if (/\d/.test(query)) {
      render([], null);
      timer = setTimeout(() => search(query), NUMBER_DELAY_MS);
    } else {
      search(query);
    }
  });

  input.addEventListener('keydown', async (e) => {
    if (e.isComposing) return;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && results.length) {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      highlight((active + step + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const query = input.value.trim();
      if (!query) return;
      if (shownFor !== query) {
        clearTimeout(timer);
        if (!(await search(query))) return;
      }
      choose(results[active]);
    }
  });

  overlays.register('palette', {
    element,
    opener,
    modal: true,
    onOpen() { input.value = ''; reset(); input.focus(); },
    onClose: reset,
  });

  // The on-screen keyboard shrinks the visual viewport, not the layout one.
  const viewport = window.visualViewport;
  const fit = () => element.style.setProperty('--visible-height', `${viewport.height}px`);
  if (viewport) {
    viewport.addEventListener('resize', fit);
    fit();
  }
}
