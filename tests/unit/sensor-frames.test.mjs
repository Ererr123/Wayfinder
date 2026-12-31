import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOCAL_LENGTHS,
  SENSORS,
  angularToPx,
  computeSensorFov,
  formatFovAngle,
  formatSensorReadout,
} from '../../src/js/ui/sensor-frames.js';

test('sensor presets and focal lengths match required astrophotography specs', () => {
  const ids = SENSORS.map((s) => s.id);
  assert.deepEqual(ids, ['ff35', 'apsc', 'mft', 'imx571', 'imx585']);
  assert.deepEqual([...FOCAL_LENGTHS], [135, 200, 400, 600, 800, 1000, 1500, 2000]);
});

test('computeSensorFov matches rectilinear optics formula and handles rotation', () => {
  const ff200 = computeSensorFov('ff35', 200);
  assert.ok(ff200);
  assert.ok(Math.abs(ff200.widthDeg - 10.2856) < 0.01);
  assert.ok(Math.abs(ff200.heightDeg - 6.8673) < 0.01);
  assert.ok(ff200.diagonalDeg > ff200.widthDeg);
  assert.ok(Math.abs(ff200.aspectRatio - 1.5) < 1e-6);

  const rotated = computeSensorFov('ff35', 200, { rotated: true });
  assert.ok(Math.abs(rotated.widthDeg - ff200.heightDeg) < 1e-9);
  assert.ok(Math.abs(rotated.heightDeg - ff200.widthDeg) < 1e-9);

  const imx585Long = computeSensorFov('imx585', 2000);
  assert.ok(imx585Long);
  assert.ok(imx585Long.widthDeg < 0.35);
  assert.ok(imx585Long.heightDeg < 0.20);

  assert.equal(computeSensorFov('unknown', 400), null);
  assert.equal(computeSensorFov('apsc', 0), null);
  assert.equal(computeSensorFov('apsc', -100), null);
});

test('formatFovAngle picks deg, arcmin, or arcsec cleanly across unit boundaries', () => {
  assert.equal(formatFovAngle(10.2856), '10.3°');
  assert.equal(formatFovAngle(3.437), '3.44°');
  assert.equal(formatFovAngle(0.5), "30.0'");
  assert.equal(formatFovAngle(59.96 / 3600), "1.0'");
  assert.equal(formatFovAngle(59.96 / 60), '1.00°');
  assert.equal(formatFovAngle(15 / 3600), '15.0"');

  const readout = formatSensorReadout(computeSensorFov('ff35', 200));
  assert.equal(readout, '10.3° × 6.87°');
});

test('angularToPx matches camera vertical FOV and scales symmetrically', () => {
  const full = angularToPx(60, 60, 800);
  assert.ok(Math.abs(full - 800) < 1e-6);
  const half = angularToPx(30, 60, 800);
  assert.ok(half > 0 && half < 420);
  assert.ok(Number.isNaN(angularToPx(10, 0, 800)));
});
