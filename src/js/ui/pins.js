// Local pins dialog: save coordinates or notes on this device, with JSON export/import.
import { formatCoordLabel, parseCoordinates } from '../astro/coords.js';
import { IAU_NOTICE, MAX_NAME_LEN, MAX_NOTE_LEN, MAX_PINS } from '../objects/pin-source.js';
import { el, setText } from './dom.js';

const MAX_FILE_BYTES = 1024 * 1024;

function styleInline(node, styles) {
  Object.assign(node.style, styles);
  return node;
}

export function initPins({
  root, store, overlays, pinSource, choose,
  parseCoords = parseCoordinates,
  formatCoords = formatCoordLabel,
}) {
  let mode = 'list'; // 'list' | 'form'
  let editingId = null;
  let linkState = { refKind: null, refId: null, refLabel: null };

  const heading = el('h2', { id: 'pins-title' }, 'Local pins');
  const countBadge = el('span', { class: 'muted num', id: 'pins-count' });
  const status = el('p', { id: 'pins-status', class: 'status', role: 'status', 'aria-live': 'polite' });

  // ── List view ─────────────────────────────────────────────────────────────
  const fileInput = styleInline(el('input', {
    type: 'file',
    accept: '.json,application/json',
    'aria-label': 'Import pins JSON file',
    onchange: async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      if (file.size > MAX_FILE_BYTES) {
        setText(status, 'File is too large to import.');
        return;
      }
      try {
        const text = await file.text();
        const result = pinSource.importJson(text);
        if (result.error) {
          setText(status, result.error);
          return;
        }
        const parts = [`Imported ${result.added} ${result.added === 1 ? 'pin' : 'pins'}.`];
        if (result.skipped > 0) parts.push(`Skipped ${result.skipped}.`);
        setText(status, parts.join(' '));
      } catch {
        setText(status, 'Could not read the selected file.');
      }
    },
  }), { display: 'none' });

  const listActions = styleInline(el('div', { class: 'row' },
    el('button', { type: 'button', id: 'pins-add', onclick: () => showForm() }, 'New pin'),
    el('button', { type: 'button', id: 'pins-export', onclick: exportPins }, 'Export JSON'),
    el('button', { type: 'button', id: 'pins-import', onclick: () => fileInput.click() }, 'Import JSON'),
    fileInput), { flexWrap: 'wrap', marginTop: '10px' });

  const listEmpty = styleInline(el('p', { class: 'muted', id: 'pins-empty' },
    'No saved pins yet. Save coordinates or attach a personal note to a star.'),
  { marginTop: '12px', fontSize: '12px' });

  const listEl = styleInline(el('ul', { id: 'pins-list', 'aria-label': 'Saved pins' }),
    { marginTop: '10px' });

  const listView = el('div', { id: 'pins-list-view' }, listActions, listEmpty, listEl);

  // ── Form view ─────────────────────────────────────────────────────────────
  const nameInput = styleInline(el('input', {
    type: 'text',
    id: 'pin-name',
    maxlength: String(MAX_NAME_LEN),
    autocomplete: 'off',
    placeholder: 'For Maya',
  }), { width: '100%' });

  const coordInput = styleInline(el('input', {
    type: 'text',
    id: 'pin-coords',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: '18h 36m 56s, +38° 47\' 01"',
    oninput: () => coordInput.removeAttribute('aria-invalid'),
  }), { width: '100%' });

  const noteInput = styleInline(el('textarea', {
    id: 'pin-note',
    maxlength: String(MAX_NOTE_LEN),
    rows: '3',
    placeholder: 'Optional note or dedication (stored on this device)',
  }), {
    width: '100%',
    minHeight: '68px',
    padding: '6px 8px',
    background: 'var(--surface)',
    color: 'inherit',
    font: 'inherit',
    border: '1px solid var(--line)',
    borderRadius: 'var(--radius)',
    resize: 'vertical',
  });

  const linkText = el('span', { class: 'muted' });
  const unlinkBtn = styleInline(el('button', {
    type: 'button',
    onclick: () => {
      linkState = { refKind: null, refId: null, refLabel: null };
      syncLinkRow();
    },
  }, 'Unlink'), { minHeight: '28px', padding: '0 8px', fontSize: '12px' });
  const linkRow = styleInline(el('div', { id: 'pin-link-row' }, linkText, unlinkBtn), {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    marginTop: '8px',
    fontSize: '12px',
  });

  function field(labelText, control, forId) {
    return styleInline(el('div', {},
      styleInline(el('label', { for: forId, class: 'muted' }, labelText),
        { display: 'block', fontSize: '12px', marginBottom: '4px' }),
      control), { marginTop: '10px' });
  }

  const submitBtn = el('button', { type: 'submit', id: 'pin-save' }, 'Save pin');
  const cancelBtn = el('button', { type: 'button', id: 'pin-cancel', onclick: () => showList('') }, 'Cancel');

  const formEl = el('form', {
    id: 'pins-form',
    novalidate: true,
    onsubmit: handleSubmit,
  },
  field('Name', nameInput, 'pin-name'),
  field('RA / Dec (J2000)', coordInput, 'pin-coords'),
  field('Note or dedication', noteInput, 'pin-note'),
  linkRow,
  styleInline(el('div', { class: 'row' }, submitBtn, cancelBtn), { marginTop: '12px' }));

  const footnote = el('p', { class: 'muted footnote' }, IAU_NOTICE);

  const element = el('div', {
    id: 'pins-dialog',
    class: 'surface dialog',
    role: 'dialog',
    'aria-labelledby': 'pins-title',
  },
  el('button', {
    type: 'button', class: 'close', 'aria-label': 'Close', onclick: () => overlays.close(),
  }, '×'),
  styleInline(el('div', {}, heading, countBadge), {
    display: 'flex',
    alignItems: 'baseline',
    gap: '8px',
  }),
  listView,
  formEl,
  status,
  footnote);

  root.append(element);

  function syncLinkRow() {
    const hasLink = Boolean(linkState.refKind && linkState.refId !== null && linkState.refId !== undefined);
    linkRow.hidden = !hasLink;
    if (hasLink) {
      setText(linkText, `Linked to ${linkState.refLabel || `${linkState.refKind}:${linkState.refId}`}`);
    }
  }

  function exportPins() {
    try {
      const pins = pinSource.list();
      const blob = new Blob([pinSource.exportJson()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = el('a', { href: url, download: 'wayfinder-pins.json' });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setText(status, `Exported ${pins.length} ${pins.length === 1 ? 'pin' : 'pins'}.`);
    } catch {
      setText(status, 'Could not export pins.');
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    const name = nameInput.value.trim();
    if (!name) {
      nameInput.setAttribute('aria-invalid', 'true');
      setText(status, 'Enter a name for this pin.');
      nameInput.focus();
      return;
    }
    nameInput.removeAttribute('aria-invalid');

    const parsed = parseCoords(coordInput.value.trim());
    if (!parsed || !Number.isFinite(parsed.raHours) || !Number.isFinite(parsed.decDeg)) {
      coordInput.setAttribute('aria-invalid', 'true');
      setText(status, 'Enter valid J2000 RA / Dec coordinates (for example 18h 36m 56s, +38° 47\' 01").');
      coordInput.focus();
      return;
    }
    coordInput.removeAttribute('aria-invalid');

    const payload = {
      name,
      note: noteInput.value.trim(),
      raHours: parsed.raHours,
      decDeg: parsed.decDeg,
      refKind: linkState.refKind,
      refId: linkState.refId,
    };

    try {
      if (editingId) {
        const updated = pinSource.update(editingId, payload);
        if (!updated) {
          setText(status, 'Could not update pin.');
          return;
        }
        showList(`Updated "${updated.name}".`);
      } else {
        const created = pinSource.add(payload);
        showList(`Saved "${created.name}".`);
      }
    } catch (err) {
      setText(status, err instanceof Error ? err.message : 'Could not save pin.');
    }
  }

  function jumpToPin(pin) {
    const selection = { kind: 'pin', id: pin.id };
    if (choose) choose(selection);
    else store?.set({ selection });
    overlays.close();
  }

  function deletePin(pin) {
    const removed = pinSource.remove(pin.id);
    if (!removed) return;
    const sel = store?.get?.().selection;
    if (sel && sel.kind === 'pin' && sel.id === pin.id) {
      store.set({ selection: null });
    }
    setText(status, `Deleted "${pin.name}".`);
  }

  function renderList() {
    const pins = pinSource.list();
    setText(countBadge, `${pins.length} / ${MAX_PINS}`);
    listEmpty.hidden = pins.length > 0;
    listEl.hidden = pins.length === 0;
    listEl.replaceChildren(...pins.map((pin) => {
      const coordsText = formatCoords(pin.raHours, pin.decDeg);
      const smallBtn = (label, ariaLabel, onclick) => styleInline(el('button', {
        type: 'button',
        'aria-label': ariaLabel,
        onclick,
      }, label), { minHeight: '28px', minWidth: '0', padding: '0 8px', fontSize: '12px' });

      const meta = styleInline(el('div', {},
        styleInline(el('div', {}, pin.name), { fontWeight: '600', overflowWrap: 'anywhere' }),
        styleInline(el('div', { class: 'muted num' }, coordsText), { fontSize: '12px' }),
        pin.note
          ? styleInline(el('div', { class: 'muted' }, pin.note),
            { fontSize: '12px', marginTop: '2px', overflowWrap: 'anywhere' })
          : null), { minWidth: '0', flex: '1' });

      const actions = styleInline(el('div', {},
        smallBtn('Jump to', `Jump to ${pin.name}`, () => jumpToPin(pin)),
        smallBtn('Edit', `Edit ${pin.name}`, () => showForm({ editPin: pin })),
        smallBtn('Delete', `Delete ${pin.name}`, () => deletePin(pin))),
      { display: 'flex', gap: '4px', flexWrap: 'wrap', flexShrink: '0' });

      return styleInline(el('li', {}, meta, actions), {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        gap: '10px',
        padding: '8px 0',
        borderTop: '1px solid var(--line)',
      });
    }));
  }

  function showList(message) {
    mode = 'list';
    editingId = null;
    linkState = { refKind: null, refId: null, refLabel: null };
    setText(heading, 'Local pins');
    countBadge.hidden = false;
    listView.hidden = false;
    formEl.hidden = true;
    nameInput.removeAttribute('aria-invalid');
    coordInput.removeAttribute('aria-invalid');
    renderList();
    if (message !== undefined) setText(status, message);
  }

  function showForm({ prefill = null, editPin = null } = {}) {
    mode = 'form';
    editingId = editPin ? editPin.id : null;
    setText(heading, editPin ? 'Edit pin' : 'New pin');
    countBadge.hidden = true;
    listView.hidden = true;
    formEl.hidden = false;
    nameInput.removeAttribute('aria-invalid');
    coordInput.removeAttribute('aria-invalid');
    setText(submitBtn, editPin ? 'Save changes' : 'Save pin');
    setText(status, '');

    if (editPin) {
      nameInput.value = editPin.name;
      coordInput.value = formatCoords(editPin.raHours, editPin.decDeg);
      noteInput.value = editPin.note || '';
      linkState = {
        refKind: editPin.refKind ?? null,
        refId: editPin.refId ?? null,
        refLabel: editPin.refLabel ?? null,
      };
    } else {
      nameInput.value = prefill?.name ?? '';
      if (typeof prefill?.coords === 'string') {
        coordInput.value = prefill.coords;
      } else if (Number.isFinite(prefill?.raHours) && Number.isFinite(prefill?.decDeg)) {
        coordInput.value = formatCoords(prefill.raHours, prefill.decDeg);
      } else {
        coordInput.value = '';
      }
      noteInput.value = prefill?.note ?? '';
      linkState = {
        refKind: prefill?.refKind ?? null,
        refId: prefill?.refId ?? null,
        refLabel: prefill?.refLabel ?? null,
      };
    }
    syncLinkRow();
  }

  pinSource.onChange(() => {
    if (mode === 'list') renderList();
  });

  overlays.register('pins', {
    element,
    modal: true,
    onOpen() {
      if (mode === 'form') {
        const focusTarget = nameInput.value ? coordInput : nameInput;
        focusTarget.focus();
      } else {
        renderList();
      }
    },
    onClose() {
      setText(status, '');
    },
  });

  return {
    openNew(prefill = null) {
      showForm({ prefill });
      if (overlays.current() === 'pins') {
        (nameInput.value ? coordInput : nameInput).focus();
      } else {
        overlays.open('pins');
      }
    },
    openEdit(id) {
      const pin = pinSource.list().find((p) => p.id === id);
      if (!pin) {
        showList('Pin not found.');
        if (overlays.current() !== 'pins') overlays.open('pins');
        return;
      }
      showForm({ editPin: pin });
      if (overlays.current() === 'pins') nameInput.focus();
      else overlays.open('pins');
    },
    openList() {
      showList('');
      if (overlays.current() !== 'pins') overlays.open('pins');
    },
  };
}
