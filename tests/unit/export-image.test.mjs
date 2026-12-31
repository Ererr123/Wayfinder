import test from 'node:test';
import assert from 'node:assert/strict';
import { captionParts, drawCaption, fileName } from '../../src/js/ui/export-image.js';
import { redOf, toPng } from '../../src/js/render/capture.js';

const facts = {
  fields: { year: 2026, month: 12, day: 29, hour: 21, min: 14 },
  lat: 40.7128,
  lon: -74.006,
  label: null,
  fov: 70,
};

test('fileName carries the LMT instant and rounded site coordinates', () => {
  assert.equal(fileName(facts), 'wayfinder-2026-12-29-2114-LMT-40.71N-74.01W.png');
  assert.equal(fileName({ ...facts, location: false }), 'wayfinder-2026-12-29-2114-LMT.png');
  assert.equal(
    fileName({ ...facts, lat: -33.8688, lon: 151.2093 }),
    'wayfinder-2026-12-29-2114-LMT-33.87S-151.21E.png',
  );
});

test('captionParts includes place, date, time, and field of view', () => {
  assert.deepEqual(
    captionParts(facts),
    ['40.71° N, 74.01° W', '29 December 2026, 21:14 LMT', 'Field of view 70°'],
  );
  assert.equal(captionParts({ ...facts, label: 'New York' })[0], 'New York (40.71° N, 74.01° W)');
  assert.deepEqual(
    captionParts({ ...facts, fov: 0.5, location: false }),
    ['29 December 2026, 21:14 LMT', "Field of view 30.0'"],
  );
});

test('drawCaption uses obsidian surface by default and pure red/black in nightVision', () => {
  const makeCtx = (textWidth = 100) => {
    const fills = [];
    const texts = [];
    return {
      fills,
      texts,
      fillStyle: '',
      font: '',
      textBaseline: '',
      save() {},
      restore() {},
      measureText: () => ({ width: textWidth }),
      fillRect(x, y, w, h) {
        fills.push({ style: this.fillStyle, x, y, w, h });
      },
      fillText(text, x, y) {
        texts.push({ style: this.fillStyle, text, x, y });
      },
    };
  };

  const dayCtx = makeCtx(120);
  drawCaption(dayCtx, { width: 800, height: 600, scale: 1 }, ['A', 'B'], false);
  assert.equal(dayCtx.fills[0].style, 'rgba(11, 13, 18, 0.88)');
  assert.equal(dayCtx.texts[0].style, '#e8eaed');
  assert.equal(dayCtx.texts.length, 1);

  const nightCtx = makeCtx(900);
  drawCaption(nightCtx, { width: 400, height: 600, scale: 2 }, ['Line 1', 'Line 2'], true);
  assert.equal(nightCtx.fills[0].style, '#000000');
  assert.equal(nightCtx.texts[0].style, '#ea0000');
  assert.equal(nightCtx.texts.length, 2);
});

test('redOf converts rgb, rgba, and hex colours into luminance-weighted red', () => {
  assert.equal(redOf('rgb(255, 255, 255)'), 'rgb(255, 0, 0)');
  assert.equal(redOf('rgba(0, 200, 0, 0.5)'), 'rgba(143, 0, 0, 0.5)');
  assert.equal(redOf('#e8eaed'), 'rgb(234, 0, 0)');
  assert.equal(redOf('#fff'), 'rgb(255, 0, 0)');
  assert.equal(redOf('invalid'), 'rgb(234, 0, 0)');
});

test('toPng releases canvas dimensions immediately on success and failure', async () => {
  const fakeBlob = { size: 123, type: 'image/png' };
  const okCanvas = {
    width: 640,
    height: 480,
    toBlob(cb, mime) {
      assert.equal(mime, 'image/png');
      cb(fakeBlob);
    },
  };
  const result = await toPng(okCanvas);
  assert.equal(result, fakeBlob);
  assert.equal(okCanvas.width, 0);
  assert.equal(okCanvas.height, 0);

  const failCanvas = {
    width: 320,
    height: 240,
    toBlob(cb) {
      cb(null);
    },
  };
  await assert.rejects(() => toPng(failCanvas), /could not be encoded/i);
  assert.equal(failCanvas.width, 0);
  assert.equal(failCanvas.height, 0);
});
