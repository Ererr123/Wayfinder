// Date, time, mode and playback. The instant is always clock.utcMs(); a mode only
// changes how it is shown and typed.
import { formatOffset, validateFields } from '../astro/time-modes.js';
import { clampUtcMs } from '../astro/time.js';
import { el, icon, setText } from './dom.js';
import { shortDate } from './format.js';
import { TIME_MODES } from './prefs.js';

export const RATES = [-10000, -1000, -100, -10, -1, 1, 10, 100, 1000, 10000];
const REFRESH_MS = 250;
const ERROR_LINGER_MS = 4000;
const FIELDS = [
  ['year', 'Year', 4], ['month', 'Month', 2], ['day', 'Day', 2], ['hour', 'Hour', 2], ['min', 'Minute', 2],
];
const ICONS = {
  slower: 'M7.5 3v10L1 8zM15 3v10L8.5 8z',
  faster: 'M1 3l6.5 5L1 13zM8.500 3L15 8l-6.5 5z',
  play: 'M4 2.5L13.5 8 4 13.5z',
  pause: 'M3.5 3h3v10h-3zM9.500 3h3v10h-3z',
};
const pad = (n) => String(n).padStart(2, '0');

const formatRate = (rate) => `${rate < 0 ? '−' : ''}${Math.abs(rate).toLocaleString('en-US')}×`;

export function initTimeBar({ root, store, clock, modes, overlays, mobile }) {
  const inputs = {};
  let dirty = false; // typed but not yet committed
  let invalid = false; // a rejected entry stays on screen until the user moves on
  let storedRate = 1; // what Play goes back to
  let errorTimer = null;

  const mode = () => store.get().timeMode;
  const lon = () => store.get().lon;
  const inFields = () => Object.values(inputs).includes(document.activeElement);

  const message = el('p', { id: 'time-message', class: 'status', 'aria-live': 'polite' });
  const button = (label, content, onclick, props = {}) => el('button', {
    type: 'button', 'aria-label': label, onclick, ...props,
  }, content);

  for (const [key, label, size] of FIELDS) {
    inputs[key] = el('input', {
      id: `time-${key}`, type: 'text', inputmode: 'numeric', autocomplete: 'off', class: 'num',
      'aria-label': label, 'aria-describedby': 'time-message', maxlength: size, size,
      oninput: () => { dirty = true; },
      onblur: () => { if (dirty) commit(); },
      onfocus: (e) => e.target.select(),
      onkeydown: (e) => fieldKey(e, key),
    });
  }
  const sep = (text) => el('span', { class: 'sep', 'aria-hidden': 'true' }, text);
  const fields = el('div', { class: 'time-fields', role: 'group', 'aria-label': 'Date and time' },
    inputs.year, sep('-'), inputs.month, sep('-'), inputs.day, sep(' '),
    inputs.hour, sep(':'), inputs.min);

  const modeButton = button('Time mode', '', cycleMode, { id: 'time-mode', class: 'mode' });
  const slower = button('Slower', icon(ICONS.slower), () => shift(-1), { id: 'time-slower' });
  const playIcons = [icon(ICONS.play), icon(ICONS.pause)];
  const play = button('Pause', playIcons, togglePlay, { id: 'time-play' });
  const faster = button('Faster', icon(ICONS.faster), () => shift(1), { id: 'time-faster' });
  const rateText = el('span', { id: 'time-rate', class: 'num' });
  const now = button('Now', 'Now', goNow, { id: 'time-now' });
  const rates = el('div', { class: 'time-rates' }, slower, faster, rateText, now);

  const clockText = el('span', { class: 'num' });
  const dateText = el('span', { class: 'num date' });
  const clockButton = button('Change date and time', [clockText, dateText],
    () => overlays.toggle('time'), { class: 'clock' });

  const bar = el('div', { id: 'timebar', class: 'surface', role: 'group', 'aria-label': 'Time' });
  const sheet = el('div', { id: 'time-sheet', class: 'surface sheet', role: 'dialog', 'aria-label': 'Date and time' });
  root.append(bar, sheet);
  function clearErrorTimer() {
    if (errorTimer === null) return;
    clearTimeout(errorTimer);
    errorTimer = null;
    if (mobile.matches && message.parentNode !== sheet) {
      message.inert = false;
      sheet.insertBefore(message, sheet.lastChild);
    }
  }

  overlays.register('time', {
    element: sheet, opener: clockButton, modal: true,
    // Play travels into the sheet, since the bar behind it is inert. Focus goes to the
    // sheet rather than a field, so opening it does not raise the on-screen keyboard.
    onOpen: () => {
      if (errorTimer !== null) {
        clearErrorTimer();
        refreshNote();
      }
      rates.insertBefore(play, faster);
      sheet.focus();
    },
    // Closing by a tap outside must not lose a typed date; an invalid one is dropped
    // without changing the clock, and its message lingers briefly above the phone bar.
    onClose: () => {
      if (dirty) commit();
      const dropped = invalid && mobile.matches ? message.textContent : '';
      dirty = invalid = false;
      bar.append(play);
      if (dropped) {
        for (const [, input] of Object.entries(inputs)) input.removeAttribute('aria-invalid');
        clearErrorTimer();
        root.append(message);
        setText(message, dropped);
        errorTimer = setTimeout(() => { clearErrorTimer(); refreshNote(); }, ERROR_LINGER_MS);
      } else {
        setError('');
      }
    },
  });

  // The phone bar holds only the clock, mode and play; the rest moves into a sheet.
  function layout() {
    clearErrorTimer();
    if (mobile.matches) {
      bar.replaceChildren(clockButton, modeButton, play);
      rates.replaceChildren(slower, faster, rateText, now);
      // The message travels with the fields, or the modal sheet would make it inert.
      sheet.replaceChildren(fields, rates, message,
        button('Close', 'Close', () => overlays.close()));
    } else {
      if (overlays.current() === 'time') overlays.close();
      bar.replaceChildren(fields, modeButton, slower, play, faster, rateText, now);
      root.append(message);
    }
  }

  function setError(text, names = []) {
    clearErrorTimer();
    setText(message, text);
    for (const [key, input] of Object.entries(inputs)) {
      if (names.includes(key)) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
    refreshNote();
  }

  // Civil time falls back to LMT before 1900; the line above the bar says so.
  function refreshNote() {
    if (invalid || errorTimer !== null) return;
    const label = modes.label(mode(), clock.utcMs());
    setText(message, mode() === 'civil' && label.startsWith('LMT') ? label : '');
  }

  function write(utcMs) {
    const f = modes.fields(mode(), utcMs, lon());
    for (const [key] of FIELDS) {
      const text = key === 'year' ? String(f[key]) : pad(f[key]);
      if (inputs[key].value !== text) inputs[key].value = text;
    }
  }

  function read() {
    return Object.fromEntries(FIELDS.map(([key]) => {
      const text = inputs[key].value.trim();
      return [key, /^\d+$/.test(text) ? Number(text) : NaN];
    }));
  }

  // Returns the typed instant, or null after marking what is wrong.
  function parse() {
    const values = read();
    const wrong = validateFields(values);
    if (!wrong.length) return modes.toUtcMs(mode(), values, lon());
    invalid = true;
    const ranges = {
      year: 'Year must be 1 to 3000', month: 'Month must be 1 to 12', day: 'That day is not in the month',
      hour: 'Hour must be 0 to 23', min: 'Minute must be 0 to 59',
    };
    setError(ranges[wrong[0]], wrong);
    return null;
  }

  function accept(utcMs) {
    dirty = invalid = false;
    setError('');
    clock.setUtc(utcMs, 0); // editing freezes the clock at the chosen instant
  }

  function commit() {
    const utcMs = parse();
    if (utcMs !== null) accept(utcMs);
  }

  function revert() {
    dirty = invalid = false;
    setError('');
    write(clock.utcMs());
  }

  function fieldKey(e, key) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (dirty) commit();
    } else if (e.key === 'Escape' && (dirty || invalid)) {
      e.preventDefault(); // Escape reverts first, and only then closes anything
      e.stopPropagation();
      revert();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      // Step from what is shown. Where that is the clock's own reading, use the clock's
      // instant: a repeated civil hour cannot be told apart from the fields alone.
      const shown = read();
      const actual = modes.fields(mode(), clock.utcMs(), lon());
      const same = FIELDS.every(([k]) => shown[k] === actual[k]);
      const base = same ? clock.utcMs() : parse();
      if (base === null) return;
      const dir = e.key === 'ArrowUp' ? 1 : -1;
      const next = key === 'hour' || key === 'min'
        ? clampUtcMs(base + dir * (key === 'hour' ? 3600000 : 60000), lon())
        : modes.step(mode(), base, lon(), key, dir);
      accept(next);
      write(clock.utcMs());
      e.target.select();
    }
  }

  function cycleMode() {
    revert();
    store.set({ timeMode: TIME_MODES[(TIME_MODES.indexOf(mode()) + 1) % TIME_MODES.length] });
  }

  // True when playing has run into the first or last instant of the range.
  function atLimit(rate) {
    return rate !== 0 && clock.utcMs() === clampUtcMs(rate > 0 ? Infinity : -Infinity, lon());
  }

  function togglePlay() {
    const { rate } = store.get().time;
    if (rate !== 0 && !atLimit(rate)) clock.setRate(0);
    else clock.setRate(storedRate);
  }

  function shift(dir) {
    const { rate } = store.get().time;
    const from = rate || storedRate;
    const next = dir > 0
      ? RATES.find((r) => r > from) ?? RATES[RATES.length - 1]
      : [...RATES].reverse().find((r) => r < from) ?? RATES[0];
    storedRate = next;
    clock.setRate(next);
  }

  function goNow() {
    revert();
    storedRate = 1;
    clock.goLive();
  }

  function refresh() {
    const utcMs = clock.utcMs();
    const { rate } = store.get().time;
    if (rate !== 0) storedRate = rate;
    // A field being edited, or holding a rejected entry, is never overwritten.
    if (!inFields() && !invalid && !dirty) write(utcMs);
    const f = modes.fields(mode(), utcMs, lon());
    setText(clockText, `${pad(f.hour)}:${pad(f.min)}`);
    setText(dateText, shortDate(f));
    const clockName = `${clockText.textContent} ${dateText.textContent}. Change date and time`;
    if (clockButton.getAttribute('aria-label') !== clockName) clockButton.setAttribute('aria-label', clockName);

    const limit = atLimit(rate);
    const playing = rate !== 0 && !limit;
    const playDisplay = playing ? 'none' : '';
    const pauseDisplay = playing ? '' : 'none';
    if (playIcons[0].style.display !== playDisplay) playIcons[0].style.display = playDisplay;
    if (playIcons[1].style.display !== pauseDisplay) playIcons[1].style.display = pauseDisplay;
    const playLabel = playing ? 'Pause' : 'Play';
    if (play.getAttribute('aria-label') !== playLabel) play.setAttribute('aria-label', playLabel);
    let text = 'Paused';
    if (limit) text = 'At limit';
    else if (rate !== 0) text = formatRate(rate);
    setText(rateText, text);

    const label = modes.label(mode(), utcMs);
    const shownLabel = mode() === 'civil' && label.startsWith('LMT') ? 'LMT' : label;
    setText(modeButton, shownLabel);
    const offset = formatOffset(modes.offsetMinutes(mode(), utcMs, lon()));
    const modeLabel = `Time mode: ${label}, ${offset}. Change mode`;
    if (modeButton.getAttribute('aria-label') !== modeLabel) modeButton.setAttribute('aria-label', modeLabel);
    refreshNote();
  }

  // Nothing here discards typed fields: a late location answer must not undo typing.
  // They are read at the longitude in force when committed.
  store.subscribe(['time', 'lon', 'timeMode'], refresh);
  mobile.addEventListener('change', () => { layout(); refresh(); });
  layout();
  refresh();
  setInterval(refresh, REFRESH_MS);

  return { togglePlay, goNow };
}
