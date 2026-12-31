// Minimal obsidian-hairline overlay HUD for 3D object inspection mode.
// All text enters the DOM via el() text nodes and setText() (no HTML path).
import { el, setText } from './dom.js';

const BADGE_TEXT = 'Illustrative 3D model · only the listed values are data';
const HINT_TEXT = 'Drag orbit · Shift-drag/WASD pan · Scroll zoom in · Esc back';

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

export function createInspectHud({
  root, onExit, onReset, onToggleRotate, onSwitchView, onClearFocus, onOpenNeighborStar, onDrillDown, onMoonFilter, onToggleSmallBodyOrbits,
} = {}) {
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

  const openStarBtn = el('button', {
    type: 'button',
    id: 'inspect-open-star',
    class: 'inspect-open-star',
    onclick: () => {
      if (focusedInfo?.canOpenStar && Number.isInteger(focusedInfo.starIndex)) {
        onOpenNeighborStar?.(focusedInfo.starIndex);
      } else if (focusedInfo?.canOpenDetail && focusedInfo?.drillTarget) {
        onDrillDown?.(focusedInfo);
      }
    },
  }, 'Open 3D view →');
  openStarBtn.hidden = true;

  const badge = el('p', { id: 'inspect-badge', class: 'muted inspect-badge' }, BADGE_TEXT);

  const card = el('aside', {
    id: 'inspect-card',
    class: 'surface inspect-card',
    'aria-label': 'Object parameters',
  }, focusBackBtn, title, subtitle, factsList, openStarBtn, scaleNote, catalogNote, badge);
  card.style.pointerEvents = 'auto';

  const labelsLayer = el('div', {
    id: 'inspect-labels',
    class: 'inspect-labels',
    'aria-hidden': 'true',
  });

  const modeToggle = el('div', {
    id: 'inspect-mode-toggle',
    class: 'surface inspect-mode-toggle',
    role: 'group',
    'aria-label': '3D view mode',
  });
  modeToggle.style.pointerEvents = 'auto';
  modeToggle.hidden = true;

  let moonFilterMode = 'all';
  const moonFilterCount = el('span', { id: 'inspect-moon-count', class: 'inspect-moon-count num' });
  const moonFilterSearch = el('input', {
    id: 'inspect-moon-search',
    type: 'text',
    class: 'inspect-moon-search',
    placeholder: 'Filter…',
    'aria-label': 'Filter moons by name',
    oninput: () => applyMoonFilter(),
  });
  const MOON_MODES = [
    ['all', 'All'],
    ['major', 'Major'],
    ['prograde', 'Prograde'],
    ['retrograde', 'Retrograde'],
  ];
  const moonModeBtns = MOON_MODES.map(([id, label]) => el('button', {
    type: 'button',
    id: `inspect-moon-${id}`,
    class: 'inspect-moon-btn',
    'aria-pressed': String(id === 'all'),
    onclick: () => {
      moonFilterMode = id;
      syncMoonFilterBtns();
      applyMoonFilter();
    },
  }, label));
  const moonFilterBar = el('div', {
    id: 'inspect-moon-filter',
    class: 'surface inspect-moon-filter',
    role: 'group',
    'aria-label': 'Moon filter',
  }, ...moonModeBtns, moonFilterSearch, moonFilterCount);
  moonFilterBar.style.pointerEvents = 'auto';
  moonFilterBar.hidden = true;

  function syncMoonFilterBtns() {
    for (let i = 0; i < MOON_MODES.length; i++) {
      moonModeBtns[i].setAttribute('aria-pressed', String(MOON_MODES[i][0] === moonFilterMode));
    }
  }

  function applyMoonFilter() {
    const res = onMoonFilter?.(moonFilterMode, moonFilterSearch.value);
    if (res && Number.isFinite(res.shown) && Number.isFinite(res.total)) {
      setText(moonFilterCount, res.shown === res.total ? `${res.total}` : `${res.shown}/${res.total}`);
    }
  }

  function syncSmallBodyToggle(model) {
    const hasSb = Boolean(model?.type === 'system' && model?.isSolarSystem && model.smallBodies?.length > 0);
    smallBodyBtn.hidden = !hasSb;
    if (hasSb) {
      smallBodyOrbitsOn = true;
      setText(smallBodyBtn, 'Hide comets/asteroids');
      smallBodyBtn.setAttribute('aria-pressed', 'true');
    }
  }

  function syncMoonFilterVisibility(model) {
    syncSmallBodyToggle(model);
    const isMoons = Boolean(model?.type === 'system' && model?.mode === 'planet-moons' && (model.moons?.length ?? 0) > 6);
    moonFilterBar.hidden = !isMoons;
    if (isMoons) {
      moonFilterMode = 'all';
      moonFilterSearch.value = '';
      syncMoonFilterBtns();
      setText(moonFilterCount, String(model.moons.length));
    }
  }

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

  let smallBodyOrbitsOn = true;
  const smallBodyBtn = el('button', {
    type: 'button',
    id: 'inspect-small-bodies',
    class: 'inspect-btn',
    'aria-pressed': 'true',
    onclick: () => {
      smallBodyOrbitsOn = !smallBodyOrbitsOn;
      setText(smallBodyBtn, smallBodyOrbitsOn ? 'Hide comets/asteroids' : 'Show comets/asteroids');
      smallBodyBtn.setAttribute('aria-pressed', String(smallBodyOrbitsOn));
      onToggleSmallBodyOrbits?.(smallBodyOrbitsOn);
    },
  }, 'Hide comets/asteroids');
  smallBodyBtn.hidden = true;

  const actions = el('div', { class: 'inspect-actions' }, smallBodyBtn, resetBtn, rotateBtn);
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
  }, labelsLayer, exitBtn, modeToggle, moonFilterBar, card, controls);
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
  let focusedInfo = null;
  let labelNodes = [];

  function applyCardContent(safe, isFocused = false) {
    focusedInfo = isFocused ? safe : null;
    focusBackBtn.hidden = !isFocused;
    const canStar = Boolean(isFocused && safe?.canOpenStar && Number.isInteger(safe?.starIndex));
    const canDetail = Boolean(isFocused && safe?.canOpenDetail && safe?.drillTarget);
    openStarBtn.hidden = !(canStar || canDetail);
    if (!openStarBtn.hidden) {
      setText(openStarBtn, canStar ? 'Inspect star in 3D →' : `Open ${safe.name} in 3D →`);
    }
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
          syncMoonFilterVisibility(v.model);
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

  function updateLabels(items) {
    if (!Array.isArray(items) || !items.length || element.hidden) {
      if (labelNodes.length) {
        labelsLayer.replaceChildren();
        labelNodes = [];
      }
      return;
    }
    // Simple greedy screen-space collision avoidance sorted by priority
    const sorted = items.slice().sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    const placed = [];
    const kept = [];
    for (const item of sorted) {
      if (!item.text) continue;
      const w = Math.max(28, item.text.length * 6.4 + 10);
      const h = 15;
      const x0 = item.isRing ? item.x - w * 0.5 : item.x + 6;
      const y0 = item.y - h * 0.5;
      let hit = false;
      for (const b of placed) {
        if (x0 < b.x1 && x0 + w > b.x0 && y0 < b.y1 && y0 + h > b.y0) {
          hit = true;
          break;
        }
      }
      if (hit && !item.isCenter) continue;
      placed.push({ x0, y0, x1: x0 + w, y1: y0 + h });
      kept.push(item);
      if (kept.length >= 26) break;
    }
    while (labelNodes.length < kept.length) {
      const node = el('span', { class: 'inspect-star-label' });
      labelNodes.push(node);
      labelsLayer.append(node);
    }
    for (let i = 0; i < labelNodes.length; i++) {
      const node = labelNodes[i];
      if (i >= kept.length) {
        node.style.display = 'none';
        continue;
      }
      const item = kept[i];
      node.style.display = '';
      node.style.left = `${Math.round(item.x)}px`;
      node.style.top = `${Math.round(item.y)}px`;
      node.className = `inspect-star-label${item.isCenter ? ' is-center' : ''}${item.isRing ? ' is-ring' : ''}`;
      setText(node, item.text);
    }
  }

  function show(params, isAutoRotating, backLabel = null) {
    baseParams = params && typeof params === 'object' ? params : {};
    activeViewId = baseParams.defaultView ?? baseParams.views?.[0]?.id ?? null;
    setText(exitBtn, backLabel ? `← Back to ${backLabel}` : '← Back to sky');
    applyCardContent(baseParams, false);
    renderModeToggle(baseParams.views, activeViewId);
    const activeView = baseParams.views?.find((v) => v.id === activeViewId);
    syncMoonFilterVisibility(activeView?.model ?? baseParams.model);
    setRotating(isAutoRotating === undefined ? rotating : isAutoRotating);
    updateLabels(null);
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
    moonFilterBar.hidden = true;
    smallBodyBtn.hidden = true;
    focusBackBtn.hidden = true;
    openStarBtn.hidden = true;
    updateLabels(null);
    baseParams = null;
    activeViewId = null;
    focusedInfo = null;
  }

  function isVisible() {
    return !element.hidden;
  }

  return {
    element,
    show,
    showFocusInfo,
    updateLabels,
    hide,
    setRotating,
    isVisible,
  };
}
