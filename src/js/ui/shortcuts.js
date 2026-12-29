// One registry for every key, so the help list cannot drift from what the keys do.

const COMBO = /^(ctrl|meta)\+(.)$/i;
const ARROW_WIDGETS = '[role=listbox], [role=radiogroup], [role=slider], input[type=range]';
const TEXT_FIELDS = 'textarea, [contenteditable], input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button])';
// Controls that Space or Enter already operate.
const PRESSABLE = 'button, a[href], summary, input[type=checkbox], input[type=radio], input[type=button]';

// Pure. event: { key, ctrlKey, metaKey, altKey, shiftKey, inField, onButton }.
// Shift is not compared: characters that need it, such as '?', arrive as their own key.
export function matchShortcut(event, entry) {
  const { key, ctrlKey, metaKey, altKey, inField, onButton } = event;
  return entry.keys.some((spec) => {
    const combo = COMBO.exec(spec);
    if (combo) {
      const ctrl = combo[1].toLowerCase() === 'ctrl';
      return key.toLowerCase() === combo[2].toLowerCase()
        && ctrlKey === ctrl && metaKey === !ctrl && !altKey
        && (!inField || entry.allowInField === true);
    }
    if (ctrlKey || metaKey || altKey) return false;
    if (inField && !entry.allowInField) return false;
    if (onButton && (spec === ' ' || spec === 'Enter')) return false;
    return key.length === 1 ? key.toLowerCase() === spec.toLowerCase() : key === spec;
  });
}

export function createShortcuts({ target }) {
  const entries = [];

  target.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    const node = typeof e.target?.closest === 'function' ? e.target : null;
    if (e.key.startsWith('Arrow') && node?.closest(ARROW_WIDGETS)) return;
    const event = {
      key: e.key,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      inField: node?.matches(TEXT_FIELDS) ?? false,
      onButton: node?.matches(PRESSABLE) ?? false,
    };
    const entry = entries.find((item) => matchShortcut(event, item) && (item.when?.(event) ?? true));
    if (!entry) return;
    e.preventDefault();
    // A held key repeats steps such as zoom, but must not flicker a toggle.
    if (!e.repeat || entry.repeats) entry.run(event);
  });

  return {
    add(entry) { entries.push(entry); },
    list: () => entries.slice(),
  };
}
