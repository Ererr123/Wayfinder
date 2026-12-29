export function initSearch({ catalog, onPick }) {
  const wrap = document.getElementById('search-wrap');
  const input = document.getElementById('search-input');
  const results = document.getElementById('search-results');
  const divider = document.getElementById('search-divider');
  let hits = [];

  function clear() {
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
    const mag = document.createElement('span');
    mag.className = 'result-mag';
    mag.textContent = hit.mag == null ? '' : `mag ${hit.mag.toFixed(2)}`;
    button.append(label, mag);
    button.addEventListener('click', () => pick(hit));
    return button;
  }

  input.addEventListener('input', () => {
    const query = input.value.trim();
    clear();
    if (!query) return;
    hits = catalog.search(query, 8);
    results.append(...hits.map(row));
    divider.hidden = hits.length === 0;
  });

  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { clear(); input.blur(); }
    else if (e.key === 'Enter' && hits.length) { e.preventDefault(); pick(hits[0]); }
  });

  document.addEventListener('click', e => {
    if (!wrap.contains(e.target)) clear();
  });
}
