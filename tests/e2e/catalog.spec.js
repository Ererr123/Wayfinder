import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Astronomy from 'astronomy-engine';
import { horizonProfile, sampleHorizon } from '../../src/js/render/horizon-profile.js';
import { test, expect, open, state, star, horizontal, pinhole, peaks, hideOverlays, DEG, SITE, NIGHT } from './helpers.js';
import { rows } from './data.js';
import { search, openSearch, openTime, field, infoRow, infoValue } from './ui.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));
const core = rows('core');
const deep = rows('deep');
const fixedPm = (r) => !r.capped;

const info = (page) => page.evaluate(() => window.__wayfinder.catalog());
const dataRequests = (net) => net.requests.filter((u) => u.includes('/data/')).map((u) => u.split('/data/')[1]);
const deepRequests = (net) => dataRequests(net).filter((f) => f.endsWith('deep.bin')).length;
const frames = (page, n = 5) => page.evaluate((n) => new Promise((done) => {
  const step = () => (n-- ? requestAnimationFrame(step) : done());
  step();
}), n);
const zoom = async (page, dy) => {
  const { width, height } = page.viewportSize();
  await page.mouse.move(width / 2, height * 0.3); // clear of the phone's inspector sheet
  const before = (await state(page)).fov;
  await page.mouse.wheel(0, dy);
  await expect.poll(async () => (await state(page)).fov).not.toBe(before);
  await frames(page);
};
// ---- Loading ----
// Nothing is drawn before catalogReadyMs, so whatever is asked for earlier holds up the first frame.
test('the first frame waits for no more than stars, figures and orbits, within 2 s', async ({ page, net }) => {
  await page.addInitScript(() => {
    const get = window.fetch.bind(window);
    window.__asked = {};
    window.fetch = (input, init) => {
      window.__asked[String(input.url ?? input).split('/data/')[1]] ??= performance.now();
      return get(input, init);
    };
  });
  await open(page);
  const { asked, readyMs } = await page.evaluate(() => ({
    asked: window.__asked, readyMs: window.__wayfinder.timing().catalogReadyMs,
  }));
  expect(readyMs).toBeGreaterThan(0);
  expect(Object.keys(asked).filter((f) => asked[f] < readyMs).sort()).toEqual([
    'constellations/figures.json', 'small-bodies/elements.json',
    'stars/core-meta.json', 'stars/core.bin', 'stars/manifest.json',
  ]);
  expect(asked['systems/exoplanets.json'], 'control: later files are seen').toBeGreaterThan(readyMs);
  expect(dataRequests(net)).not.toContain('constellations/boundaries.json');
  expect(await info(page)).toMatchObject({ core: 8920, named: 106, deep: 0, deepState: 'idle' });
  expect((await page.evaluate(() => window.__wayfinder.timing())).catalogReadyMs).toBeLessThan(2000);
});

test('deep tier: not at 45 deg, once below it, never again', async ({ page, net }) => {
  await open(page, { fov: 45 });
  await frames(page);
  expect(deepRequests(net)).toBe(0);
  await zoom(page, -100); // 41 deg
  await expect.poll(async () => (await info(page)).deepState).toBe('ready');
  for (const dy of [600, -600, 600, -600]) await zoom(page, dy);
  await (await search(page, 'hip 999999')).count();
  expect(deepRequests(net)).toBe(1);
  expect(dataRequests(net).filter((f) => f.endsWith('deep-meta.json'))).toHaveLength(1);
  expect(await info(page)).toMatchObject({ deep: 52837 });
  expect((await state(page)).stars).toBe(61863);
  const stats = await page.evaluate(() => window.__wayfinder.stats());
  // Bloom adds one call per pass; the scene itself keeps its budget.
  expect(stats.calls - (stats.passes - 1), 'scene draw calls').toBeLessThanOrEqual(13);
  expect(stats.calls).toBeLessThanOrEqual(24);
});

for (const [label, fail] of [
  ['HTTP 500', (r) => r.fulfill({ status: 500, body: '' })],
  ['network abort', (r) => r.abort()],
  ['truncated file', (r) => r.fulfill({ body: Buffer.alloc(100) })],
]) {
  test(`a failed deep load (${label}) stays quiet and retries at the next zoom-in`, async ({ page, net }) => {
    let failing = true;
    await page.route('**/stars/deep.bin', (route) => {
      if (!failing) return route.continue();
      net.ignored.add(route.request().url());
      return fail(route);
    });
    await open(page);
    await zoom(page, -800);
    await expect.poll(async () => (await info(page)).deepState).toBe('failed');
    await zoom(page, -100); // still narrow: no hammering
    expect(deepRequests(net)).toBe(1);
    failing = false;
    await zoom(page, 2000); // out to 90 deg
    await zoom(page, -1500); // and back below the threshold
    await expect.poll(async () => (await info(page)).deepState).toBe('ready');
    expect(deepRequests(net)).toBe(2);
  });
}

// ---- Search ----
for (const [q, first] of [
  ['sirius', 'Sirius'], ['betelgeuse', 'Betelgeuse'], ['alpha ori', 'Betelgeuse'], ['α ori', 'Betelgeuse'],
  ['58 ori', 'Betelgeuse'], ['hip 32349', 'Sirius'], ['hd 48915', 'Sirius'], ['monch', 'Mönch'],
  ['proxima', 'Proxima Centauri'], ['bet sco', 'Acrab'], ['graffias', 'Graffias'],
]) {
  test(`search "${q}" finds ${first} first without the deep tier`, async ({ page, net }) => {
    await open(page);
    const hits = await search(page, q);
    await expect(hits.first()).toContainText(first);
    expect(await hits.count()).toBeLessThanOrEqual(8);
    expect(deepRequests(net)).toBe(0);
  });
}

test('search stays under 50 ms and returns at most 8', async ({ page }) => {
  await open(page);
  // "hip 1" lives in the deep tier: fetch it first, so that searching is timed and not the download.
  await search(page, 'hip 1');
  await expect(page.locator('#palette')).toContainText(/No match|HIP 1/);
  for (const q of ['a', 'al', 'alpha', 'ori', 'hip 1', '1', 'zzzz']) {
    const t = await page.evaluate((q) => new Promise((done) => {
      const input = document.getElementById('palette-input');
      const list = document.getElementById('palette-list');
      const status = document.querySelector('#palette .status');
      const answered = () => list.children.length > 0 || status.textContent === 'No match';
      let most = 0;
      let start = performance.now();
      // Numbers wait 350 ms on purpose before searching: start the clock when that ends.
      const timer = window.setTimeout;
      window.setTimeout = (fn, ms, ...rest) => timer(ms === 350 ? () => { start = performance.now(); fn(); } : fn, ms, ...rest);
      const watch = new MutationObserver(() => {
        most = Math.max(most, list.children.length);
        if (!answered()) return;
        watch.disconnect();
        window.setTimeout = timer;
        done({ ms: performance.now() - start, n: most });
      });
      input.value = '';
      input.dispatchEvent(new Event('input'));
      watch.observe(list.parentNode, { childList: true, subtree: true, characterData: true });
      input.value = q;
      input.dispatchEvent(new Event('input'));
    }), q);
    expect(t.ms, q).toBeLessThan(50);
    expect(t.n, q).toBeLessThanOrEqual(8);
  }
});

const deepHip = deep.find((r) => r.hip);
const deepHd = deep.find((r) => r.hd && r.hd !== deepHip.hd);

for (const [kind, value] of [['hip', deepHip.hip], ['hd', deepHd.hd]]) {
  test(`a missed ${kind.toUpperCase()} search loads the deep tier and answers`, async ({ page, net }) => {
    await open(page);
    const hits = await search(page, `${kind} ${value}`);
    await expect(hits).toHaveCount(1);
    expect(deepRequests(net)).toBe(1);
    await hits.first().click();
    await expect(page.locator('#info-panel')).toBeVisible();
    await expect(page.locator('#info-panel')).not.toContainText(/NaN|undefined|null/);
    await expect(infoValue(page, 'Magnitude')).toContainText((kind === 'hip' ? deepHip : deepHd).mag.toFixed(2));
    await zoom(page, -800);
    expect(deepRequests(net)).toBe(1);
  });
}

test('a name search that misses does not load the deep tier', async ({ page, net }) => {
  await open(page);
  for (const q of ['zzzz', 'hip 0', 'hip', 'hd x']) {
    await search(page, q);
    await page.waitForTimeout(500); // past the 350 ms search delay
  }
  expect(deepRequests(net)).toBe(0);
});

test('a slow deep load does not reopen a list for abandoned input', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  await page.route('**/stars/deep.bin', async (r) => { await gate; await r.continue(); });
  await open(page);
  const asked = page.waitForRequest('**/stars/deep.bin');
  await search(page, `hip ${deepHip.hip}`);
  await asked;
  await search(page, 'zzzz');
  release();
  await expect.poll(async () => (await info(page)).deepState).toBe('ready');
  await frames(page);
  await expect(page.locator('#palette-list [role=option]')).toHaveCount(0);
});

test('a failed search-triggered load is quiet and the next keystroke retries', async ({ page, net }) => {
  let failing = true;
  await page.route('**/stars/deep.bin', (r) => {
    if (!failing) return r.continue();
    net.ignored.add(r.request().url());
    return r.fulfill({ status: 500, body: '' });
  });
  await open(page);
  await search(page, `hip ${deepHip.hip}`);
  await expect.poll(async () => (await info(page)).deepState).toBe('failed');
  failing = false;
  await expect(await search(page, `hip  ${deepHip.hip}`)).toHaveCount(1);
});

// The deep tier waits 350 ms, so half-typed numbers do not fetch it.
test('typing "hip 32349" never fetches the deep tier', async ({ page, net }) => {
  await open(page);
  await openSearch(page);
  const input = page.locator('#palette-input');
  await input.pressSequentially('hip 32349', { delay: 80 });
  await expect(page.locator('#palette-list [role=option]').first()).toContainText('Sirius');
  await page.waitForTimeout(600);
  expect(deepRequests(net)).toBe(0);
});

test('typing a deep-only number fetches the deep tier once', async ({ page, net }) => {
  await open(page);
  await openSearch(page);
  await page.locator('#palette-input').pressSequentially(`hip ${deepHip.hip}`, { delay: 80 });
  await expect(page.locator('#palette-list [role=option]')).toHaveCount(1);
  expect(deepRequests(net)).toBe(1);
});

test('a missed number abandoned within the delay fetches nothing', async ({ page, net }) => {
  await open(page);
  await search(page, `hip ${deepHip.hip}`);
  await search(page, '');
  await page.waitForTimeout(600);
  expect(deepRequests(net)).toBe(0);
});

test('the keyboard micro sign finds μ Cep', async ({ page }) => {
  await open(page);
  await expect((await search(page, '\u00b5 cep')).first()).toContainText(/μ Cep|Garnet/);
});

// ---- Inspector ----
const pickFirst = async (page, q) => {
  await (await search(page, q)).first().click();
  await expect(page.locator('#info-panel')).toBeVisible();
};

test('inspector shows designation, constellation, colour and J2000 data', async ({ page }) => {
  await open(page);
  await pickFirst(page, 'sirius');
  await expect(infoValue(page, 'Distance')).toHaveText('8.60 ly (2.64 pc)');
  await expect(page.locator('#info-also')).toHaveText(/^α CMa · /);
  await expect(infoValue(page, 'Constellation')).toHaveText('Canis Major');
  await expect(infoValue(page, 'B-V')).toHaveText('0.01');
  await expect(infoRow(page, 'RA (J2000)')).toContainText(/RA \(J2000\)\s*06h 45m/);
  await expect(infoRow(page, 'Dec (J2000)')).toContainText(/Dec \(J2000\)\s*-16° 4/);
  expect(await infoValue(page, 'Distance').evaluate((e) => getComputedStyle(e).fontVariantNumeric)).toBe('tabular-nums');
});

for (const [name, text] of [['vega', /^25\.04 ly \(7\.68 pc\)$/], ['polaris', /^43[23] ly \(13[23] pc\)$/], ['betelgeuse', /^498 ly \(153 pc\)$/]]) {
  test(`distance of ${name}`, async ({ page }) => {
    await open(page);
    await pickFirst(page, name);
    await expect(infoValue(page, 'Distance')).toHaveText(text);
  });
}

test('unknown distance reads "Distance unknown"', async ({ page }) => {
  const r = core.find((s) => s.dist === 0xffffffff && s.hip);
  await open(page);
  await pickFirst(page, `hip ${r.hip}`);
  await expect(infoRow(page, 'Distance')).toHaveText(/Distance\s*unknown/i);
  await expect(page.locator('#info-panel')).not.toContainText(/NaN|undefined|null|100000|326156/);
});

test('rows with no data are hidden', async ({ page }) => {
  const r = core.find((s) => s.ci === -32768 && s.hip);
  await open(page);
  await pickFirst(page, `hip ${r.hip}`);
  await expect(infoRow(page, 'Magnitude')).toBeVisible();
  await expect(infoRow(page, 'B-V')).toBeHidden();
});

test('a faint named star below the horizon still fills the inspector', async ({ page }) => {
  await open(page);
  await pickFirst(page, 'proxima');
  await expect(page.locator('#star-name')).toHaveText('Proxima Centauri');
  await expect(infoValue(page, 'Distance')).toHaveText(/^4\.2\d ly/);
  await expect(page.locator('#info-notice')).toContainText('Below the horizon');
});

// Faded daytime stars cannot be picked, so every picking case needs a dark sky.
function dark(iso) {
  const time = Astronomy.MakeTime(new Date(iso));
  const obs = new Astronomy.Observer(SITE.lat, SITE.lon, 0);
  const sun = Astronomy.Equator(Astronomy.Body.Sun, time, obs, true, true);
  return Astronomy.Horizon(time, obs, sun.ra, sun.dec).altitude < -18;
}

// ---- Picking: treeline and magnitude limit ----
const profile = horizonProfile();

// An instant at which a bright star is above altitude 0 but `margin` deg inside (or clear of) the trees.
function findAtTreeline(hidden) {
  const bright = core.filter((r) => r.name && r.mag < 2);
  for (const r of bright) {
    for (let minute = 0; minute < 1440; minute++) {
      const iso = new Date(Date.parse(NIGHT) - 43200000 + minute * 60000).toISOString();
      const o = horizontal([r.ra, r.dec], iso);
      if (o.alt < 0.15 || o.alt > 6 || !dark(iso)) continue;
      const depth = sampleHorizon(profile, o.az) - o.alt;
      if (hidden ? depth > 0.15 : depth < -0.6 && depth > -1.5) return { r, iso, ...o };
    }
  }
  throw new Error('no case found');
}

for (const hidden of [true, false]) {
  test(`a star ${hidden ? 'behind the treeline is not' : 'just above the treeline is'} pickable`, async ({ page }) => {
    const c = findAtTreeline(hidden);
    await open(page, { t: c.iso, az: c.az, alt: c.alt, fov: 12 });
    const { width, height } = page.viewportSize();
    const label = await page.evaluate(([x, y]) => window.__wayfinder.pickAt(x, y), [width / 2, height / 2]);
    await page.mouse.click(width / 2, height / 2);
    if (hidden) {
      expect(label).not.toBe(c.r.name);
      await expect(page.locator('#star-name')).not.toHaveText(c.r.name);
      await hideOverlays(page);
      expect((await peaks(page, [{ x: width / 2, y: height / 2 }], 2))[0]).toBeLessThan(30);
    } else {
      expect(label).toBe(c.r.name);
      await expect(page.locator('#star-name')).toHaveText(c.r.name);
    }
  });
}

test('a deep star is pickable only once the zoom reaches its magnitude', async ({ page }) => {
  // Faint, and alone enough that nothing brighter wins the pick.
  const all = [...core, ...deep];
  const far = (a, b) => Math.abs(a.dec - b.dec) > 0.5 || Math.abs(a.ra - b.ra) * 15 > 0.8;
  const r = deep.find((s) => s.hip && s.mag > 7.8 && Math.abs(s.dec) < 5 && s.ra > 5 && s.ra < 6
    && all.every((o) => o.hip === s.hip || far(o, s)));
  const o = horizontal([r.ra, r.dec]);
  await open(page, { az: o.az, alt: o.alt, fov: 12 });
  await expect.poll(async () => (await info(page)).deepState).toBe('ready');
  await frames(page);
  const { width, height } = page.viewportSize();
  const at = () => page.evaluate(([x, y]) => window.__wayfinder.pickAt(x, y), [width / 2, height / 2]);
  expect(await at()).toBe(`HIP ${r.hip}`);
  await hideOverlays(page);
  expect((await peaks(page, [{ x: width / 2, y: height / 2 }], 2))[0]).toBeGreaterThan(25);
  await zoom(page, 800); // 44 deg: limit 6.5 again
  expect(await at()).not.toBe(`HIP ${r.hip}`);
});

// ---- Proper motion plus precession ----
// Own calculation: move along the great circle, then astronomy-engine precession and horizon.
function moved({ ra, dec, pmRa, pmDec }, iso) {
  const years = (Date.parse(iso) - Date.parse('2000-01-01T12:00:00Z')) / 31557600000;
  const a = ra * 15 * DEG, d = dec * DEG;
  const p = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  const e = [-Math.sin(a), Math.cos(a), 0];
  const n = [-Math.sin(d) * Math.cos(a), -Math.sin(d) * Math.sin(a), Math.cos(d)];
  const mu = Math.hypot(pmRa, pmDec);
  const angle = (mu / 3600000) * DEG * years;
  const q = p.map((v, i) => v * Math.cos(angle) + ((pmRa * e[i] + pmDec * n[i]) / mu) * Math.sin(angle));
  return [(Math.atan2(q[1], q[0]) / DEG / 15 + 24) % 24, Math.asin(q[2]) / DEG];
}
const sep = (a, b) => Math.acos(Math.min(1, Math.sin(a.alt * DEG) * Math.sin(b.alt * DEG)
  + Math.cos(a.alt * DEG) * Math.cos(b.alt * DEG) * Math.cos((a.az - b.az) * DEG))) / DEG;
// First dark hour of that day with the object well above the trees.
function upAt(position, day) {
  for (let h = 0; h < 24; h++) {
    const iso = `${day}T${String(h).padStart(2, '0')}:00:00Z`;
    const o = horizontal(position(iso), iso);
    if (o.alt > 25 && o.alt < 70 && dark(iso)) return { iso, ...o };
  }
  throw new Error('never up');
}
// Hipparcos values, typed here.
const ARCTURUS = { ra: 14.261020, dec: 19.182410, pmRa: -1093.45, pmDec: -1999.40 };

for (const day of ['0001-03-15', '3000-03-15']) {
  test(`Arcturus in ${day}: proper motion and precession agree with an independent calculation`, async ({ page }) => {
    const c = upAt((iso) => moved(ARCTURUS, iso), day);
    expect(sep(c, horizontal([ARCTURUS.ra, ARCTURUS.dec], c.iso))).toBeGreaterThan(0.5); // motion matters
    await open(page, { t: c.iso, az: c.az, alt: c.alt, fov: 20 });
    const got = await star(page, 'Arcturus');
    expect(sep(got, c)).toBeLessThan(0.05);
    const { width, height } = page.viewportSize();
    await hideOverlays(page);
    expect((await peaks(page, [{ x: width / 2, y: height / 2 }], 3))[0]).toBeGreaterThan(100);
    expect(await page.evaluate(([x, y]) => window.__wayfinder.pickAt(x, y), [width / 2, height / 2])).toBe('Arcturus');
  });
}

test('changing the year in the panel moves the drawn stars', async ({ page }) => {
  // Same calendar date and clock time as the starting instant, a thousand years on.
  const iso = '3000-03-15T09:00:00Z';
  const want = horizontal(moved(ARCTURUS, iso), iso, { ...SITE, lon: 0 });
  await open(page, { t: '2026-03-15T09:00:00Z', lon: 0, az: want.az, alt: want.alt, fov: 20 });
  await openTime(page);
  await field(page, 'year').fill('3000');
  await field(page, 'year').press('Enter');
  await expect.poll(async () => Math.round((await info(page)).epochYears)).toBe(1000);
  await frames(page);
  expect(sep(await star(page, 'Arcturus'), want)).toBeLessThan(0.05);
  const { width, height } = page.viewportSize();
  await hideOverlays(page);
  expect((await peaks(page, [{ x: width / 2, y: height / 2 }], 3))[0]).toBeGreaterThan(100);
});

test('the deep tier arrives already moved to the current epoch', async ({ page }) => {
  const r = deep.filter((s) => s.hip && s.mag < 8.2 && fixedPm(s))
    .sort((a, b) => Math.hypot(b.pmRa, b.pmDec) - Math.hypot(a.pmRa, a.pmDec))[0];
  const c = upAt((iso) => moved(r, iso), '3000-03-15');
  expect(sep(c, horizontal([r.ra, r.dec], c.iso))).toBeGreaterThan(0.5);
  await open(page, { t: c.iso, az: c.az, alt: c.alt, fov: 12 });
  await expect.poll(async () => (await info(page)).deepState).toBe('ready');
  await frames(page);
  const { width, height } = page.viewportSize();
  expect(await page.evaluate(([x, y]) => window.__wayfinder.pickAt(x, y), [width / 2, height / 2])).toBe(`HIP ${r.hip}`);
  await hideOverlays(page);
  expect((await peaks(page, [{ x: width / 2, y: height / 2 }], 2))[0]).toBeGreaterThan(25);
});

test('screenshot: Orion belt at fov 10 with the deep tier', async ({ page }, testInfo) => {
  const o = horizontal([5.603559, -1.201920]); // Alnilam
  await open(page, { az: o.az, alt: o.alt, fov: 10 });
  await expect.poll(async () => (await info(page)).deepState).toBe('ready');
  await frames(page);
  await page.screenshot({ path: join(shots, `${testInfo.project.name}-orion-belt-fov10.png`) });
});
