// Obsidian-hairline floating tour stepper card.
// Keyboard accessible (ArrowLeft / ArrowRight / Escape), mobile-clean at 390x844,
// all DOM text written strictly via el() / setText().
import { getTour, TOURS } from '../data/tours.js';
import { el, setText } from './dom.js';

const MONO_FONT = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace";

function applyBtnStyle(btn, { primary = false } = {}) {
  Object.assign(btn.style, {
    minHeight: '30px',
    padding: '0 10px',
    fontSize: '12px',
    color: 'var(--ink, #e8eaed)',
    background: primary ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
    border: `1px solid ${primary ? 'var(--line-strong, rgba(255, 255, 255, 0.28))' : 'var(--line, rgba(255, 255, 255, 0.12))'}`,
    borderRadius: '4px',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  });
}

export function createTourStepper({ root, onStop, onInspect, onExit } = {}) {
  let activeTour = null;
  let stepIndex = 0;

  const tourLabel = el('span', { class: 'muted' });
  Object.assign(tourLabel.style, {
    fontSize: '11px',
    letterSpacing: '0.02em',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  });

  const counter = el('span', { class: 'num muted' });
  Object.assign(counter.style, {
    fontFamily: MONO_FONT,
    fontVariantNumeric: 'tabular-nums',
    fontSize: '11px',
    flexShrink: '0',
  });

  const exitBtn = el('button', {
    type: 'button',
    id: 'tour-exit',
    'aria-label': 'Exit tour',
    onclick: () => exit(),
  }, '×');
  Object.assign(exitBtn.style, {
    width: '28px',
    height: '28px',
    fontSize: '16px',
    lineHeight: '1',
    color: 'var(--ink-muted, #9aa0a8)',
    background: 'transparent',
    border: '1px solid transparent',
    borderRadius: '4px',
    cursor: 'pointer',
    flexShrink: '0',
  });

  const header = el('div', { class: 'tour-header' }, tourLabel, counter, exitBtn);
  Object.assign(header.style, {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  });

  const progressFill = el('div', {});
  Object.assign(progressFill.style, {
    height: '100%',
    width: '0%',
    background: 'var(--ink, #e8eaed)',
    opacity: '0.82',
  });

  const progressBar = el('div', {
    role: 'progressbar',
    'aria-label': 'Tour progress',
    'aria-valuemin': '1',
    'aria-valuemax': '1',
    'aria-valuenow': '1',
  }, progressFill);
  Object.assign(progressBar.style, {
    height: '2px',
    width: '100%',
    background: 'var(--line, rgba(255, 255, 255, 0.12))',
    overflow: 'hidden',
  });

  const stopTitle = el('h3', { id: 'tour-stop-title' });
  Object.assign(stopTitle.style, {
    fontSize: '14px',
    fontWeight: '600',
    lineHeight: '1.25',
    color: 'var(--ink, #e8eaed)',
  });

  const stopFact = el('p', { id: 'tour-stop-fact', class: 'muted num' });
  Object.assign(stopFact.style, {
    fontFamily: MONO_FONT,
    fontVariantNumeric: 'tabular-nums',
    fontSize: '11px',
  });

  const stopSummary = el('p', { id: 'tour-stop-summary' });
  Object.assign(stopSummary.style, {
    fontSize: '12px',
    lineHeight: '1.45',
    color: 'var(--ink-muted, #9aa0a8)',
  });

  const prevBtn = el('button', {
    type: 'button',
    id: 'tour-prev',
    'aria-label': 'Previous stop',
    onclick: () => prev(),
  }, '← Prev');
  applyBtnStyle(prevBtn);

  const inspectBtn = el('button', {
    type: 'button',
    id: 'tour-inspect',
    'aria-label': 'Open 3D view',
    onclick: () => {
      const stop = currentStop();
      if (stop && activeTour) onInspect?.(stop, stepIndex, activeTour);
    },
  }, '3D view');
  applyBtnStyle(inspectBtn);
  inspectBtn.hidden = typeof onInspect !== 'function';

  const nextBtn = el('button', {
    type: 'button',
    id: 'tour-next',
    'aria-label': 'Next stop',
    onclick: () => next(),
  }, 'Next →');
  applyBtnStyle(nextBtn, { primary: true });

  const footer = el('div', { class: 'tour-actions' }, prevBtn, inspectBtn, nextBtn);
  Object.assign(footer.style, {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    marginTop: '4px',
  });

  const element = el(
    'aside',
    {
      id: 'tour-stepper',
      class: 'surface',
      role: 'region',
      'aria-label': 'Guided tour',
      'aria-live': 'polite',
    },
    header,
    progressBar,
    stopTitle,
    stopFact,
    stopSummary,
    footer,
  );
  Object.assign(element.style, {
    position: 'fixed',
    left: '50%',
    bottom: '64px',
    transform: 'translateX(-50%)',
    width: 'min(352px, calc(100vw - 24px))',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '12px 14px',
    background: 'var(--surface, #0b0d12)',
    border: '1px solid var(--line, rgba(255, 255, 255, 0.12))',
    borderRadius: 'var(--radius, 6px)',
    color: 'var(--ink, #e8eaed)',
    zIndex: '30',
  });
  element.hidden = true;
  element.addEventListener('keydown', (event) => handleKey(event));
  root?.append?.(element);

  function currentStop() {
    return activeTour ? (activeTour.stops[stepIndex] ?? null) : null;
  }

  function render() {
    if (!activeTour) {
      element.hidden = true;
      return;
    }
    const stop = currentStop();
    if (!stop) {
      element.hidden = true;
      return;
    }
    const total = activeTour.stops.length;
    const stepNum = stepIndex + 1;
    const pct = total > 0 ? Math.round((stepNum / total) * 100) : 0;

    element.hidden = false;
    setText(tourLabel, activeTour.title);
    setText(counter, `${stepNum} / ${total}`);
    progressBar.setAttribute('aria-valuemax', String(total));
    progressBar.setAttribute('aria-valuenow', String(stepNum));
    progressFill.style.width = `${pct}%`;

    setText(stopTitle, stop.title);
    setText(stopFact, stop.fact ?? '');
    stopFact.hidden = !stop.fact;
    setText(stopSummary, stop.summary ?? '');

    prevBtn.disabled = stepIndex <= 0;
    const isLast = stepIndex >= total - 1;
    setText(nextBtn, isLast ? 'Finish' : 'Next →');
    nextBtn.setAttribute('aria-label', isLast ? 'Finish tour' : 'Next stop');
    inspectBtn.hidden = typeof onInspect !== 'function' || !stop.mode3d;
  }

  function notifyStop() {
    const stop = currentStop();
    if (stop && activeTour) onStop?.(stop, stepIndex, activeTour);
  }

  function start(tourOrId, startIndex = 0) {
    const tour = typeof tourOrId === 'string' ? getTour(tourOrId) : tourOrId;
    if (!tour || !Array.isArray(tour.stops) || !tour.stops.length) return false;
    activeTour = tour;
    stepIndex = Math.max(0, Math.min(tour.stops.length - 1, Math.floor(startIndex || 0)));
    render();
    notifyStop();
    return true;
  }

  function goTo(index) {
    if (!activeTour || !Number.isInteger(index)) return false;
    if (index < 0 || index >= activeTour.stops.length) return false;
    stepIndex = index;
    render();
    notifyStop();
    return true;
  }

  function next() {
    if (!activeTour) return false;
    if (stepIndex >= activeTour.stops.length - 1) {
      exit();
      return false;
    }
    return goTo(stepIndex + 1);
  }

  function prev() {
    if (!activeTour || stepIndex <= 0) return false;
    return goTo(stepIndex - 1);
  }

  function exit() {
    if (!activeTour) return false;
    const ended = activeTour;
    activeTour = null;
    stepIndex = 0;
    element.hidden = true;
    onExit?.(ended);
    return true;
  }

  function handleKey(event) {
    if (!activeTour || !event) return false;
    if (event.key === 'ArrowRight') {
      event.preventDefault?.();
      next();
      return true;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault?.();
      prev();
      return true;
    }
    if (event.key === 'Escape') {
      event.preventDefault?.();
      exit();
      return true;
    }
    return false;
  }

  function getState() {
    return {
      active: Boolean(activeTour),
      tourId: activeTour?.id ?? null,
      tour: activeTour,
      index: activeTour ? stepIndex : -1,
      total: activeTour ? activeTour.stops.length : 0,
      stop: currentStop(),
    };
  }

  return {
    element,
    start,
    next,
    prev,
    goTo,
    exit,
    handleKey,
    getState,
    isActive: () => Boolean(activeTour),
  };
}

export function createTourList({ tours = TOURS, onSelect } = {}) {
  const list = el('div', { class: 'tour-list', role: 'list' });
  Object.assign(list.style, {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  });

  for (const tour of tours) {
    const title = el('span', {}, tour.title);
    title.style.fontWeight = '600';
    title.style.fontSize = '13px';
    const meta = el('span', { class: 'muted num' }, `${tour.stops.length} stops · ~${tour.durationMin} min`);
    meta.style.fontFamily = MONO_FONT;
    meta.style.fontVariantNumeric = 'tabular-nums';
    meta.style.fontSize = '11px';
    const desc = el('span', { class: 'muted' }, tour.description);
    desc.style.fontSize = '12px';
    const head = el('div', {}, title, meta);
    Object.assign(head.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      gap: '8px',
    });

    const btn = el(
      'button',
      {
        type: 'button',
        role: 'listitem',
        onclick: () => onSelect?.(tour),
      },
      head,
      desc,
    );
    Object.assign(btn.style, {
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'stretch',
      gap: '4px',
      width: '100%',
      padding: '10px 12px',
      textAlign: 'left',
      color: 'var(--ink, #e8eaed)',
      background: 'transparent',
      border: '1px solid var(--line, rgba(255, 255, 255, 0.12))',
      borderRadius: '4px',
      cursor: 'pointer',
    });
    list.append(btn);
  }
  return list;
}
