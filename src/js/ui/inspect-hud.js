// Minimal obsidian-hairline overlay HUD for 3D object inspection mode.
// All text enters the DOM via el() text nodes and setText() (no HTML path).
import { el, setText } from './dom.js';

const BADGE_TEXT = 'Illustrative 3D model · driven by catalog parameters';
const HINT_TEXT = 'Drag to orbit · Scroll to zoom · Esc to return';

function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value.trim();
}

function normalizeFacts(facts) {
  if (!Array.isArray(facts)) return [];
  const rows = [];
  for (const row of facts) {
    if (!row || typeof row !== 'object') continue;
    if (row.label === null || row.label === undefined) continue;
    if (row.value === null || row.value === undefined) continue;
    const label = String(row.label).trim();
    const value = String(row.value).trim();
    if (!label || !value) continue;
    rows.push({ label, value });
  }
  return rows;
}

export function createInspectHud({ root, onExit, onReset, onToggleRotate, onSwitchView, onClearFocus } = {}) {
  const exitBtn = el('button', {
    type: 'button',
    id: 'inspect-exit',
    class: 'inspect-exit',
    'aria-label': 'Back to sky',
    onclick: () => onExit?.(),
  }, '← Back to sky');
  exitBtn.style.pointerEvents = 'auto';

  const focusBackBtn = el('button', {
    type: 'button',
    id: 'inspect-focus-back',
    class: 'inspect-focus-back',
    onclick: () => {
      onClearFocus?.();
      if (baseParams) applyCardContent(baseParams);
    },
  }, '← Back to system');
  focusBackBtn.hidden = true;

  const title = el('h2', { id: 'inspect-title', class: 'inspect-title' });
  const subtitle = el('p', { id: 'inspect-subtitle', class: 'muted inspect-subtitle' });
  subtitle.hidden = true;

  const factsList = el('dl', { id: 'inspect-facts', class: 'inspect-facts' });
  factsList.hidden = true;

  const scaleNote = el('p', { id: 'inspect-scale', class: 'muted inspect-scale' });
  scaleNote.hidden = true;

  const catalogNote = el('p', { id: 'inspect-note', class: 'inspect-note' });
  catalogNote.hidden = true;

  const badge = el('p', { id: 'inspect-badge', class: 'muted inspect-badge' }, BADGE_TEXT);

  const card = el('aside', {
    id: 'inspect-card',
    class: 'surface inspect-card',
    'aria-label': 'Object parameters',
  }, focusBackBtn, title, subtitle, factsList, scaleNote, catalogNote, badge);
  card.style.pointerEvents = 'auto';

  const modeToggle = el('div', {
    id: 'inspect-mode-toggle',
    class: 'surface inspect-mode-toggle',
    role: 'group',
    'aria-label': '3D view mode',
  });
  modeToggle.style.pointerEvents = 'auto';
  modeToggle.hidden = true;

  const resetBtn = el('button', {
    type: 'button',
    id: 'inspect-reset',
    class: 'inspect-btn',
    onclick: () => onReset?.(),
  }, 'Reset view');

  const rotateBtn = el('button', {
    type: 'button',
    id: 'inspect-rotate',
    class: 'inspect-btn',
    'aria-pressed': 'true',
    onclick: () => onToggleRotate?.(),
  }, 'Pause rotation');

  const actions = el('div', { class: 'inspect-actions' }, resetBtn, rotateBtn);
  const hint = el('p', { class: 'muted inspect-hint' }, HINT_TEXT);

  const controls = el('div', {
    id: 'inspect-controls',
    class: 'surface inspect-controls',
    role: 'group',
    'aria-label': 'Inspection view controls',
  }, actions, hint);
  controls.style.pointerEvents = 'auto';

  const element = el('div', {
    id: 'inspect-hud',
    class: 'inspect-hud',
    role: 'region',
    'aria-label': '3D object inspection',
  }, exitBtn, modeToggle, card, controls);
  Object.assign(element.style, {
    position: 'fixed',
    inset: '0',
    pointerEvents: 'none',
    zIndex: '4',
  });
  element.hidden = true;
  root?.append(element);

  let factKeys = '';
  let factCells = [];
  let rotating = true;
  let baseParams = null;
  let activeViewId = null;

  function applyCardContent(safe, isFocused = false) {
    focusBackBtn.hidden = !isFocused;
    const nameText = normalizeText(safe.title) || normalizeText(safe.name);
    setText(title, nameText);

    const subText = normalizeText(safe.subtitle);
    setText(subtitle, subText);
    subtitle.hidden = !subText;

    setFacts(safe.facts);

    const scaleText = isFocused ? '' : (normalizeText(safe.scaleNote) || normalizeText(safe.scale));
    setText(scaleNote, scaleText);
    scaleNote.hidden = !scaleText;

    const noteText = isFocused ? '' : normalizeText(safe.catalogNote);
    setText(catalogNote, noteText);
    catalogNote.hidden = !noteText;
  }

  function renderModeToggle(views, currentId) {
    if (!Array.isArray(views) || views.length < 2) {
      modeToggle.hidden = true;
      modeToggle.replaceChildren();
      return;
    }
    modeToggle.hidden = false;
    modeToggle.replaceChildren(...views.map((v) => {
      const btn = el('button', {
        type: 'button',
        id: `inspect-view-${v.id}`,
        class: 'inspect-mode-btn',
        'aria-pressed': String(v.id === currentId),
        onclick: () => {
          if (v.id === activeViewId) return;
          activeViewId = v.id;
          renderModeToggle(views, activeViewId);
          applyCardContent(baseParams, false);
          onSwitchView?.(v);
        },
      }, v.label);
      return btn;
    }));
  }

  function setFacts(facts) {
    const rows = normalizeFacts(facts);
    const keys = rows.map((r) => r.label).join('\0');
    if (keys !== factKeys) {
      factKeys = keys;
      factCells = rows.map(() => el('dd', { class: 'num' }));
      factsList.replaceChildren(...rows.map((r, i) => el('div', {
        class: 'inspect-fact',
        'data-fact': r.label,
      }, el('dt', {}, r.label), factCells[i])));
    }
    for (let i = 0; i < rows.length; i += 1) {
      setText(factCells[i], rows[i].value);
    }
    factsList.hidden = rows.length === 0;
  }

  function setRotating(isAutoRotating) {
    rotating = Boolean(isAutoRotating);
    setText(rotateBtn, rotating ? 'Pause rotation' : 'Auto-rotate');
    rotateBtn.setAttribute('aria-pressed', String(rotating));
  }

  function show(params, isAutoRotating) {
    baseParams = params && typeof params === 'object' ? params : {};
    activeViewId = baseParams.defaultView ?? baseParams.views?.[0]?.id ?? null;
    applyCardContent(baseParams, false);
    renderModeToggle(baseParams.views, activeViewId);
    setRotating(isAutoRotating === undefined ? rotating : isAutoRotating);
    element.hidden = false;
  }

  function showFocusInfo(info) {
    if (!baseParams) return;
    if (!info) {
      applyCardContent(baseParams, false);
      return;
    }
    applyCardContent(info, true);
  }

  function hide() {
    element.hidden = true;
    modeToggle.hidden = true;
    focusBackBtn.hidden = true;
    baseParams = null;
    activeViewId = null;
  }

  function isVisible() {
    return !element.hidden;
  }

  return {
    element,
    show,
    showFocusInfo,
    hide,
    setRotating,
    isVisible,
  };
}
