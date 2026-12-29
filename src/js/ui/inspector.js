// Parallax rarely supports more than three figures from 100 ly up.
function distance({ distLy, distPc }) {
  if (distLy == null) return 'unknown';
  const format = distLy < 100 ? v => v.toFixed(2) : v => String(Number(v.toPrecision(3)));
  return `${format(distLy)} ly (${format(distPc)} pc)`;
}

export function initInspector({ store, catalog, altitudeOf }) {
  const $ = id => document.getElementById(id);
  const panel = $('info-panel');
  const below = $('i-not-visible');

  // A missing value removes its row instead of showing a placeholder.
  function setRow(id, text) {
    const el = $(id);
    el.textContent = text ?? '';
    el.closest('.info-row').hidden = text == null;
  }

  const fixed = (value, digits, unit = '') =>
    value == null ? null : `${value.toFixed(digits)}${unit}`;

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
    $('star-name').textContent = star.name ?? star.designation;
    $('i-desig').textContent = star.designation;
    $('i-desig').hidden = !star.name;
    setRow('i-con', star.con);
    setRow('i-mag', fixed(star.mag, 2));
    setRow('i-ci', fixed(star.ci, 2));
    setRow('i-spec', star.spect);
    setRow('i-dist', distance(star));
    setRow('i-ra', fixed(star.raHours, 4, ' h'));
    setRow('i-dec', fixed(star.decDeg, 2, '°'));
    updateHorizon();
  }

  $('info-close').addEventListener('click', () => store.set({ selection: null }));
  store.subscribe(['selection'], show);
  // The sky keeps turning while the panel is open.
  setInterval(updateHorizon, 1000);
  show();
}
