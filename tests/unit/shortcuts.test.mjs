import test from 'node:test';
import assert from 'node:assert/strict';
import { createShortcuts, matchShortcut } from '../../src/js/ui/shortcuts.js';

const press = (key, extra = {}) => ({
  key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, inField: false, onButton: false, ...extra,
});

test('single keys match either case and ignore Shift', () => {
  assert.ok(matchShortcut(press('R', { shiftKey: true }), { keys: ['r'] }));
  assert.ok(matchShortcut(press('?', { shiftKey: true }), { keys: ['?'] }));
});

test('single keys do nothing in a field or with a modifier', () => {
  for (const extra of [{ inField: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    assert.equal(matchShortcut(press('h', extra), { keys: ['h'] }), false);
  }
});

test('Space and Enter are left to a focused button, other keys are not', () => {
  assert.equal(matchShortcut(press(' ', { onButton: true }), { keys: [' '] }), false);
  assert.equal(matchShortcut(press('Enter', { onButton: true }), { keys: ['Enter'] }), false);
  assert.ok(matchShortcut(press('n', { onButton: true }), { keys: ['n'] }));
});

test('combinations need exactly their modifier', () => {
  const entry = { keys: ['ctrl+k', 'meta+k'], allowInField: true };
  assert.ok(matchShortcut(press('k', { ctrlKey: true, inField: true }), entry));
  assert.ok(matchShortcut(press('k', { metaKey: true }), entry));
  assert.equal(matchShortcut(press('k'), entry), false);
  assert.equal(matchShortcut(press('k', { ctrlKey: true, altKey: true }), entry), false);
});

test('an entry allowed in fields works there', () => {
  assert.ok(matchShortcut(press('Escape', { inField: true }), { keys: ['Escape'], allowInField: true }));
});

test('a held key repeats steps but not toggles, and is claimed either way', () => {
  let listener;
  const shortcuts = createShortcuts({ target: { addEventListener: (type, fn) => { listener = fn; } } });
  const ran = [];
  shortcuts.add({ keys: ['l'], label: 'Layers', run: () => ran.push('l') });
  shortcuts.add({ keys: ['-'], label: 'Zoom out', repeats: true, run: () => ran.push('-') });
  let prevented = 0;
  const send = (key, repeat) => listener({
    key, repeat, target: null, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
    preventDefault: () => { prevented++; },
  });
  send('l', false);
  send('l', true);
  send('-', false);
  send('-', true);
  assert.deepEqual(ran, ['l', '-', '-']);
  assert.equal(prevented, 4);
});
