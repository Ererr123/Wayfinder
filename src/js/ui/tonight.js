// The "Tonight" popover. astro/tonight.js returns facts and codes; the words are written here,
// in pure functions at the top, and the panel below only places them.
import { nightOf } from '../astro/night.js';
import { tonightSteps } from '../astro/tonight.js';
import { CALENDAR_YEAR } from '../data/showers.js';
import { runSliced } from '../state/sliced.js';
import { el, setText } from './dom.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];
const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const TWILIGHT = [
  ['Sunset and sunrise', 'sunsetMs', 'sunriseMs'],
  ['Civil twilight', 'civilDuskMs', 'civilDawnMs'],
  ['Nautical twilight', 'nauticalDuskMs', 'nauticalDawnMs'],
  ['Astronomical twilight', 'astronomicalDuskMs', 'astronomicalDawnMs'],
];
const CACHE_SIZE = 8;
const FAST_RATE = 1000;
const SATELLITE_PASSES_LIMIT = 8;
const SATELLITE_PASS_OPTS = { minAltDeg: 20, hours: 24, stepSec: 30 };

// ── Words ───────────────────────────────────────────────────────────────────
// `time(ms)` gives "HH:MM" and `date(ms)` calendar fields, both in the reader's time mode.

export const dayMonth = (f) => `${f.day} ${MONTHS[f.month - 1]}`;
export const fullDate = (f) => `${dayMonth(f)} ${f.year}`;
export const compass = (azDeg) => COMPASS[((Math.round(azDeg / 45) % 8) + 8) % 8];
const percent = (fraction) => `${Math.round(fraction * 100)}%`;
const clockText = (f) => `${String(f.hour).padStart(2, '0')}:${String(f.min).padStart(2, '0')}`;

// The two dates of the night, as calendar fields.
export function nightHeading(from, to) {
  const first = from.month === to.month ? String(from.day) : dayMonth(from);
  return `Tonight, ${first} to ${dayMonth(to)}`;
}

export function nightSentence({ sun, darkest, midAltDeg }) {
  if (sun === 'up') return 'Does not get dark. The Sun stays up all night.';
  if (sun === 'down') return 'Sun does not rise.';
  if (darkest === 'dark') return null;
  const below = Math.round(-midAltDeg);
  return `Does not get fully dark. At its lowest the Sun is ${below < 1 ? 'less than 1' : below}° below the horizon.`;
}

// Only what happens: with the Sun up all night, nothing.
export function twilightRows(night, time) {
  if (night.sun === 'up') return [];
  const at = (ms) => (ms === null ? null : time(ms));
  return TWILIGHT
    .map(([label, dusk, dawn]) => ({ label, evening: at(night[dusk]), morning: at(night[dawn]) }))
    .filter((row) => row.evening !== null || row.morning !== null);
}

export function moonText({ phase, litFraction, riseMs, setMs, upAtFrom, upAtTo }, time) {
  let when;
  if (riseMs !== null && setMs !== null) {
    when = setMs < riseMs
      ? `Up until ${time(setMs)}, rises again ${time(riseMs)}.`
      : `Rises ${time(riseMs)}, sets ${time(setMs)}.`;
  } else if (setMs !== null) when = `Up until ${time(setMs)}.`;
  else if (riseMs !== null) when = `Rises ${time(riseMs)}.`;
  else if (upAtFrom && upAtTo) when = 'Up all night.';
  else if (upAtFrom) when = 'Up at dusk.';
  else if (upAtTo) when = 'Up before dawn.';
  else when = 'Below the horizon all night.';
  return `${phase}, ${percent(litFraction)} lit. ${when}`;
}

// A planet or deep-sky row, in columns; `spoken` is the whole of it as one sentence.
export function objectRow({ name, bestMs, altDeg, azDeg, aid }, time) {
  const row = {
    name,
    time: time(bestMs),
    height: `${Math.round(altDeg)}°`,
    direction: compass(azDeg),
    aid: aid === 'binoculars' ? 'binoculars' : null,
  };
  row.spoken = `${name}, ${row.time}, ${row.height} high, ${row.direction}${row.aid ? `, ${row.aid}` : ''}`;
  return row;
}

export const PLANETS_EMPTY = 'No planets are above 10° tonight.';
export const DEEP_SKY_ORDER = 'Easiest first: how much brighter each object looks at its best tonight than the faintest you could see, allowing for its height, the darkness, the Moon and your light pollution.';
const NO_DEEP_SKY = {
  moon: 'The Moon is too bright tonight.',
  twilight: 'The sky does not get dark enough for these tonight.',
};
export const deepSkyEmpty = (reason) => NO_DEEP_SKY[reason]
  ?? 'Nothing in the list is bright enough above 20° under this sky.';

export const SHOWERS_EMPTY = 'No major shower is active.';
export const SHOWERS_SOURCE = `International Meteor Organization calendar, ${CALENDAR_YEAR}`;
export const SATELLITES_EMPTY = 'No sunlit passes above 20° in the next 24 hours.';

export function satellitePassText({ riseMs, setMs, maxAltDeg, maxAzDeg }, time) {
  return `${time(riseMs)} → ${time(setMs)} · max ${Math.round(maxAltDeg)}° ${compass(maxAzDeg)}`;
}

function collectSatellitePasses(satSource, utcMs, latDeg, lonDeg) {
  if (!satSource || !Array.isArray(satSource.satellites) || !satSource.satellites.length) {
    return null;
  }
  const all = [];
  for (const sat of satSource.satellites) {
    const list = satSource.passes?.(sat.id, utcMs, latDeg, lonDeg, SATELLITE_PASS_OPTS) ?? [];
    for (const p of list) {
      if (p && p.sunlit) all.push({ id: sat.id, name: sat.name, ...p });
    }
  }
  all.sort((a, b) => a.riseMs - b.riseMs);
  return all.slice(0, SATELLITE_PASSES_LIMIT);
}

export function showerText({ altDeg, bestMs, peakMs, perHour, moonLit, moonUp }, time, date) {
  const rate = perHour < 1 ? 'Less than 1' : `About ${Math.round(perHour)}`;
  const moon = moonUp ? `Moon ${percent(moonLit)} lit and up.` : 'Moon below the horizon.';
  return `Radiant ${Math.round(altDeg)}° high at ${time(bestMs)}. Peak ${dayMonth(date(peakMs))}. `
    + `${rate} per hour at best, estimate. ${moon}`;
}

const KINDS = { penumbral: 'Penumbral', partial: 'Partial', annular: 'Annular', total: 'Total' };
export const SOLAR_WARNING = 'Never look at the Sun without a certified solar filter.';

// body is what a chosen row selects; bestMs is null when there is nothing to choose.
export function eclipseText(sort, eclipse, time, date) {
  const solar = sort === 'solar';
  const title = `${KINDS[eclipse.kind]} ${sort} eclipse, ${fullDate(date(eclipse.peakMs))}`;
  const span = `From ${time(eclipse.beginMs)} to ${time(eclipse.endMs)}, peak ${time(eclipse.peakMs)}.`;
  const lines = [];
  if (!eclipse.visible) {
    lines.push('Not visible from here.');
  } else {
    // What is to be seen from here, which the peak may promise too much of.
    lines.push(solar ? `From here: ${percent(eclipse.bestObscuration)} of the Sun covered. ${span}` : span);
    if (eclipse.bestAt !== 'peak') {
      const body = solar ? 'Sun' : 'Moon';
      const rising = solar ? 'sunrise, ' : 'moonrise, ';
      const setting = solar ? 'sunset, ' : 'moonset, ';
      const event = { rise: rising, set: setting }[eclipse.bestAt] ?? '';
      const amount = solar
        ? `At the peak ${percent(eclipse.obscuration)} is covered.`
        : `${eclipse.kind === 'penumbral' ? 'Penumbral' : 'Umbral'} magnitude ${eclipse.bestMagnitude.toFixed(2)} then, ${eclipse.magnitude.toFixed(2)} at the peak.`;
      lines.push(`The ${body} is below the horizon at the peak; most is seen at ${event}${time(eclipse.bestMs)}. ${amount}`);
    }
  }
  return {
    title,
    lines,
    warning: solar ? SOLAR_WARNING : null,
    body: solar ? 'sun' : 'moon',
    bestMs: eclipse.bestMs,
  };
}

// ── Panel ───────────────────────────────────────────────────────────────────

// Returns { report() }: { key, totalMs, maxSliceMs, sections }, or null before a job has finished.
export function initTonight({
  root, opener, store, clock, objects, overlays, modes, mobile, aim, sync,
  now = () => performance.now(), later = (fn) => requestAnimationFrame(fn),
}) {
  const cache = new Map();
  let job = null; // the record being computed
  let shown = null; // the record on screen
  let last = null; // the last one that finished, for tests
  let timer = null;
  let chosen = false;

  const heading = el('h2', {});
  const modeLabel = el('p', { class: 'muted tn-mode' });
  const sentence = el('p', { class: 'tn-sentence' });
  const section = (id, title) => {
    const body = el('div', {});
    const node = el('section', { id: `tonight-${id}`, hidden: true }, el('h3', {}, title), body);
    return { node, body };
  };
  const sections = {
    night: section('night', 'Night and twilight'),
    moon: section('moon', 'Moon'),
    planets: section('planets', 'Planets'),
    deepSky: section('deep', 'Deep sky'),
    showers: section('showers', 'Meteor showers'),
    satellites: section('satellites', 'Satellite passes'),
    eclipses: section('eclipses', 'Next eclipses'),
  };
  const status = el('p', { class: 'status', role: 'status' });
  const choice = el('p', { class: 'footnote tn-choice', role: 'status' });
  const foot = el('p', { class: 'footnote muted' },
    'Visibility is an estimate for a level horizon. Weather is not considered.');
  const element = el('div', {
    id: 'tonight', class: 'surface popover', role: 'dialog', 'aria-label': 'Tonight',
  },
  el('button', { type: 'button', class: 'close', 'aria-label': 'Close', onclick: () => overlays.close() }, '×'),
  heading, modeLabel, sentence,
  Object.values(sections).map((s) => s.node),
  status, foot, choice);
  root.append(element);

  const mode = () => store.get().timeMode;
  const date = (ms) => modes.fields(mode(), ms, shown.lon);
  const time = (ms) => clockText(date(ms));

  function choose(selection, utcMs, leave) {
    clock.setUtc(utcMs, 0);
    // The object's direction must be worked out from the new sky, not the last frame's.
    sync();
    store.set({ selection });
    chosen = true;
    if (leave || mobile.matches) overlays.close();
    const vector = objects.position(selection, [0, 0, 0]);
    if (vector) aim(vector);
    noteChoice();
  }

  function noteChoice() {
    if (clock.isLive()) chosen = false;
    const { time: clockTime, lon, timeMode } = store.get();
    let text = '';
    // Only while it really is stopped: the reader may have pressed play since.
    if (chosen && clockTime.rate === 0) {
      const f = modes.fields(timeMode, clock.utcMs(), lon);
      text = `Clock stopped at ${clockText(f)}. Press N or Now to return to the present.`;
    }
    setText(choice, text);
  }

  // Column heads for the eye; each row's own label says the same in words.
  const columns = () => el('div', { class: 'tn-row tn-head', 'aria-hidden': 'true' },
    el('span', {}), el('span', {}, 'Best'), el('span', { class: 'tn-height' }, 'Alt.'), el('span', {}, 'Toward'));

  const objectList = (rows, kind) => [columns(), el('ul', {}, rows.map((data) => {
    const row = objectRow(data, time);
    return el('li', {}, el('button', {
      type: 'button', class: 'tn-row', 'aria-label': row.spoken,
      onclick: () => choose({ kind, id: data.id }, data.bestMs),
    },
    el('span', { class: 'tn-name' }, row.name, row.aid && el('span', { class: 'muted tn-aid' }, row.aid)),
    el('span', { class: 'num' }, row.time),
    el('span', { class: 'num tn-height' }, row.height),
    el('span', { class: 'muted' }, row.direction)));
  }))];

  const note = (text) => el('p', {}, text);
  const footnote = (text) => el('p', { class: 'footnote muted' }, text);

  const WRITE = {
    night(night) {
      const rows = twilightRows(night, time);
      if (!rows.length) return null;
      const cell = (value) => el('td', { class: 'num' }, value ?? el('span', { class: 'muted' }, 'none'));
      return el('table', { class: 'tn-twilight', 'aria-label': 'Night and twilight' },
        el('thead', {}, el('tr', {}, el('td', {}), el('th', { scope: 'col' }, 'Evening'), el('th', { scope: 'col' }, 'Morning'))),
        el('tbody', {}, rows.map((row) => el('tr', {},
          el('th', { scope: 'row' }, row.label), cell(row.evening), cell(row.morning)))));
    },
    moon: (moon) => note(moonText(moon, time)),
    planets: ({ rows }) => (rows.length ? objectList(rows, 'body') : note(PLANETS_EMPTY)),
    deepSky: ({ rows, reason }) => (rows.length
      ? [...objectList(rows, 'dso'), footnote(DEEP_SKY_ORDER)]
      : note(deepSkyEmpty(reason))),
    showers({ rows }) {
      if (!rows.length) return note(SHOWERS_EMPTY);
      return [el('ul', {}, rows.map((row) => el('li', {}, el('button', {
        type: 'button', class: 'tn-entry',
        onclick: () => choose({ kind: 'shower', id: row.code }, row.bestMs),
      },
      el('span', { class: 'tn-name' }, row.name),
      el('span', { class: 'muted tn-detail' }, showerText(row, time, date)))))),
      footnote(SHOWERS_SOURCE)];
    },
    satellites(rows) {
      if (!rows.length) return note(SATELLITES_EMPTY);
      return el('ul', {}, rows.map((pass) => el('li', {}, el('button', {
        type: 'button',
        class: 'tn-entry',
        'aria-label': `${pass.name}, ${satellitePassText(pass, time)}`,
        onclick: () => choose({ kind: 'satellite', id: pass.id }, pass.maxMs),
      },
      el('span', { class: 'tn-name' }, pass.name),
      el('span', { class: 'muted tn-detail' },
        el('span', { class: 'num' }, `${time(pass.riseMs)} → ${time(pass.setMs)}`),
        ' · max ',
        el('span', { class: 'num' }, `${Math.round(pass.maxAltDeg)}°`),
        ` ${compass(pass.maxAzDeg)}`)))));
    },
    eclipses(value) {
      const entries = ['lunar', 'solar'].filter((sort) => value[sort]).map((sort) => {
        const text = eclipseText(sort, value[sort], time, date);
        const content = [
          el('span', { class: 'tn-name' }, text.title),
          ...text.lines.map((line) => el('span', { class: 'muted tn-detail' }, line)),
          text.warning && el('span', { class: 'tn-detail' }, text.warning),
        ];
        if (text.bestMs === null) return el('li', {}, el('p', { class: 'tn-entry' }, content));
        return el('li', {}, el('button', {
          type: 'button', class: 'tn-entry',
          onclick: () => choose({ kind: 'body', id: text.body }, text.bestMs, true),
        }, content));
      });
      return entries.length ? el('ul', {}, entries) : note('None before the year 3000.');
    },
  };

  function writeSection(name) {
    const value = shown.sections[name];
    const content = value === undefined ? null : WRITE[name](value);
    sections[name].body.replaceChildren(...[content].flat().filter(Boolean));
    sections[name].node.hidden = content === null;
    if (name === 'night') {
      const text = value && nightSentence(value);
      setText(sentence, text || '');
      sentence.hidden = !text;
    }
  }

  function writeStatus() {
    let text = '';
    if (!shown) text = '';
    else if (shown.failed) text = 'Tonight’s list could not be worked out. Close and reopen to try again.';
    else if (!shown.done) text = 'Calculating…';
    setText(status, text);
  }

  // Everything on screen, again: a new night, or a new time mode.
  function paint() {
    const { startMs, endMs } = shown.window;
    const lmt = (ms) => modes.fields('lmt', ms, shown.lon);
    setText(heading, nightHeading(lmt(startMs), lmt(endMs)));
    setText(modeLabel, `Times in ${modes.label(mode(), startMs)}`);
    for (const name of Object.keys(sections)) writeSection(name);
    writeStatus();
    foot.hidden = false;
  }

  function blank(message) {
    shown = null;
    setText(heading, 'Tonight');
    setText(modeLabel, '');
    setText(sentence, '');
    sentence.hidden = true;
    for (const { node, body } of Object.values(sections)) {
      body.replaceChildren();
      node.hidden = true;
    }
    setText(status, message);
    foot.hidden = true;
  }

  function show(record) {
    if (shown === record) return;
    shown = record;
    paint();
  }

  function abandon() {
    if (!job) return;
    job.run?.cancel();
    job = null;
  }

  async function start(record) {
    job = record;
    show(record);
    const { key, window: night, lat, lon, bortle } = record;
    // A kind that nothing has registered cannot be chosen, so it is not listed.
    const bodies = objects.get('body') !== null;
    const source = objects.get('dso');
    let deepSky = null;
    let partial = false;
    if (source) {
      try {
        await source.ready();
        deepSky = source.all();
      } catch (error) {
        console.warn('Deep-sky list unavailable', error);
        partial = true;
      }
    }
    if (job !== record) return; // abandoned while the catalog loaded

    record.run = runSliced(tonightSteps({
      window: night, latDeg: lat, lonDeg: lon, bortle, deepSky,
      include: { bodies, deepSky: deepSky !== null, showers: objects.get('shower') !== null, eclipses: bodies },
    }), {
      now,
      later,
      onValue({ section: name, value }) {
        record.sections[name] = value;
        if (shown === record) writeSection(name);
      },
    });
    const satSource = objects.get('satellite');
    if (satSource) {
      try {
        const list = collectSatellitePasses(satSource, record.utcMs, lat, lon);
        if (list !== null) {
          record.sections.satellites = list;
          if (shown === record) writeSection('satellites');
        }
      } catch (error) {
        console.warn('Satellite passes unavailable', error);
      }
    }
    const settle = () => {
      record.done = true;
      if (job === record) job = null;
      if (shown === record) writeStatus();
    };
    record.run.done.then((stats) => {
      if (!stats) return;
      record.stats = stats;
      last = record;
      // A list missing its deep sky is worked out again next time.
      if (!partial) {
        cache.set(key, record);
        if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
      }
      settle();
    }, (error) => {
      console.error(error);
      record.failed = true;
      settle();
    });
  }

  function refresh() {
    if (overlays.current() !== 'tonight') return;
    noteChoice();
    const { lat, lon, settings, time: clockTime } = store.get();
    if (Math.abs(clockTime.rate) > FAST_RATE) {
      abandon();
      blank('Pause time to list tonight.');
      return;
    }
    const utcMs = clock.utcMs();
    const night = nightOf(utcMs, lat, lon);
    const key = [night.key, lat.toFixed(3), lon.toFixed(3), settings.bortle].join('|');
    // Already on screen, whether finished, running or failed.
    if (shown?.key === key && (shown.done || shown === job)) return;
    if (job?.key === key) { show(job); return; }
    abandon();
    const hit = cache.get(key);
    if (hit) { show(hit); return; }
    start({ key, window: night, utcMs, lat, lon, bortle: settings.bortle, sections: {}, done: false });
  }

  store.subscribe(['time', 'lat', 'lon', 'settings'], refresh);
  store.subscribe(['timeMode'], () => { if (overlays.current() === 'tonight' && shown) paint(); });

  overlays.register('tonight', {
    element,
    opener,
    onOpen() {
      shown = null; // the time mode may have changed, and a failure is worth another try
      refresh();
      timer = setInterval(refresh, 1000);
    },
    // A running job is left to finish, so that reopening finds it.
    onClose() {
      clearInterval(timer);
    },
  });

  return {
    report: () => last && { key: last.key, ...last.stats, sections: Object.keys(last.sections) },
  };
}
