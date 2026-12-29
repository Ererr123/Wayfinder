export function initInspector({ store, catalog, altitudeOf }) {
  const $ = id => document.getElementById(id);
  const panel = $('info-panel');
  const below = $('i-not-visible');

  const fixed = (value, digits, unit = '') =>
    value == null ? 'unknown' : `${value.toFixed(digits)}${unit}`;

  function selectedIndex() {
    const selection = store.get().selection;
    return selection?.kind === 'star' ? selection.index : null;
  }

  function updateHorizon() {
    const index = selectedIndex();
    if (index !== null) below.hidden = !(altitudeOf(index) < 0);
  }

  function show() {
    const index = selectedIndex();
    const star = index === null ? null : catalog.getStar(index);
    panel.hidden = !star;
    if (!star) return;
    $('star-name').textContent = star.name ?? star.designation ?? 'Unnamed star';
    $('i-mag').textContent = fixed(star.mag, 2);
    $('i-ra').textContent = fixed(star.raHours, 4, ' h');
    $('i-dec').textContent = fixed(star.decDeg, 2, '°');
    $('i-dist').textContent = fixed(star.distLy, 1, ' ly');
    $('i-spec').textContent = star.spect ?? 'unknown';
    updateHorizon();
  }

  $('info-close').addEventListener('click', () => store.set({ selection: null }));
  store.subscribe(['selection'], show);
  // The sky keeps turning while the panel is open.
  setInterval(updateHorizon, 1000);
  show();
}
