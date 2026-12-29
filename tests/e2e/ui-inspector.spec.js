// AC 6-7: what the inspector says.
import * as Astronomy from 'astronomy-engine';
import { test, expect, open, state, NIGHT, STARS } from './helpers.js';
import { choose, infoRow, infoValue } from './ui.js';

test('all fields of a star, with the derived one marked and refraction stated', async ({ page }) => {
  await open(page);
  await choose(page, 'Sirius');
  for (const label of ['Constellation', 'Magnitude', 'B-V', 'Temperature', 'Spectral type', 'Distance',
    'RA (J2000)', 'Dec (J2000)', 'RA (of date)', 'Dec (of date)', 'Altitude', 'Azimuth', 'Rises', 'Transits', 'Sets']) {
    await expect(infoRow(page, label), label).toBeVisible();
  }
  await expect(infoValue(page, 'Temperature')).toHaveText(/^[\d,]+ K, derived from B-V$/);
  await expect(infoRow(page, 'Visibility')).toHaveCount(0);
  await expect(page.locator('#info-panel')).toContainText("34' of refraction");
  await expect(page.locator('#info-panel h3').last()).toHaveText('Rise and set, LMT');
  await expect(page.locator('#info-panel')).not.toContainText(/NaN|undefined|null/);
});

test('Sirius rises, transits and sets within 2 minutes of astronomy-engine', async ({ page }) => {
  await open(page);
  await page.locator('#time-mode').click(); // UTC, so the printed times need no offset
  await choose(page, 'Sirius');
  const [ra, dec] = STARS.Sirius;
  Astronomy.DefineStar(Astronomy.Body.Star1, ra, dec, 1000);
  const obs = new Astronomy.Observer(40, -105, 0);
  const now = new Date(NIGHT);
  const want = {
    Rises: Astronomy.SearchRiseSet(Astronomy.Body.Star1, obs, +1, now, 2).date,
    Sets: Astronomy.SearchRiseSet(Astronomy.Body.Star1, obs, -1, now, 2).date,
    Transits: Astronomy.SearchHourAngle(Astronomy.Body.Star1, obs, 0, now).time.date,
  };
  for (const [label, date] of Object.entries(want)) {
    const text = await infoValue(page, label).textContent();
    const [, h, m] = text.match(/^(\d\d):(\d\d)/);
    const minutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
    const off = Math.abs(((Number(h) * 60 + Number(m) - minutes + 720) % 1440 + 1440) % 1440 - 720);
    expect(off, `${label} shows ${text}, expected ${date.toISOString()}`).toBeLessThanOrEqual(2);
  }
});

test('circumpolar and never-rising stars say so', async ({ page }) => {
  await open(page);
  await choose(page, 'Polaris');
  await expect(infoValue(page, 'Visibility')).toHaveText('Circumpolar');
  await expect(infoRow(page, 'Rises')).toHaveCount(0);
  await expect(infoRow(page, 'Sets')).toHaveCount(0);
  await open(page, { lat: 60 });
  await choose(page, 'Canopus');
  await expect(infoValue(page, 'Visibility')).toHaveText('Never rises');
  await expect(infoRow(page, 'Transits')).toHaveCount(0);
});

test('altitude and azimuth follow a running clock', async ({ page }) => {
  await open(page, { rate: 1000 });
  await choose(page, 'Sirius');
  const first = await infoValue(page, 'Azimuth').textContent();
  await expect(infoValue(page, 'Azimuth')).not.toHaveText(first, { timeout: 3000 });
});

test('Close and Esc clear the selection', async ({ page }) => {
  await open(page);
  await choose(page, 'Sirius');
  await page.locator('#info-close').click();
  await expect(page.locator('#info-panel')).toBeHidden();
  expect((await state(page)).selection).toBeNull();
  await choose(page, 'Sirius');
  await page.keyboard.press('Escape');
  await expect(page.locator('#info-panel')).toBeHidden();
});
