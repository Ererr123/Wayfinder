// At most one overlay at a time, with one place that handles focus and inertness.
const FOCUSABLE = 'button, input, select, textarea, [href], [tabindex]:not([tabindex="-1"])';

export function createOverlays({ root, isMobile }) {
  const entries = new Map();
  let current = null; // { name, entry, returnTo }
  let inerted = [];

  const isModal = (entry) => isMobile() || entry.modal === true;
  const visible = (node) => node.isConnected && node !== document.body && node.getClientRects().length > 0;

  function focusables(element) {
    return [...element.querySelectorAll(FOCUSABLE)]
      .filter((node) => !node.disabled && node.tabIndex >= 0 && visible(node));
  }

  function release() {
    for (const node of inerted) node.inert = false;
    inerted = [];
  }

  function close({ restore = true } = {}) {
    if (!current) return false;
    const { name, entry, returnTo } = current;
    current = null;
    const held = entry.element.contains(document.activeElement);
    try {
      entry.onClose?.();
    } finally {
      // Released even if onClose throws, or the whole interface would stay dead.
      release();
      entry.element.hidden = true;
      entry.opener?.setAttribute('aria-expanded', 'false');
      delete root.dataset.overlay;
    }
    if (restore && (held || document.activeElement === document.body)) {
      if (returnTo && visible(returnTo)) returnTo.focus();
      else if (returnTo !== document.body && entry.opener && visible(entry.opener)) entry.opener.focus();
      else document.activeElement?.blur();
    }
    return name;
  }

  function open(name) {
    const entry = entries.get(name);
    if (!entry || current?.name === name) return;
    let returnTo = document.activeElement;
    // Switching overlays returns to wherever the first one was opened from.
    if (current?.entry.element.contains(returnTo)) returnTo = current.returnTo;
    close({ restore: false });
    current = { name, entry, returnTo };
    entry.element.hidden = false;
    entry.opener?.setAttribute('aria-expanded', 'true');
    root.dataset.overlay = name;
    const modal = isModal(entry);
    if (modal) entry.element.setAttribute('aria-modal', 'true');
    else entry.element.removeAttribute('aria-modal');
    if (modal) {
      inerted = [...root.children].filter((node) => node !== entry.element && !node.inert);
      for (const node of inerted) node.inert = true;
    }
    entry.onOpen?.();
    if (!entry.element.contains(document.activeElement)) {
      (focusables(entry.element)[0] ?? entry.element).focus();
    }
  }

  return {
    register(name, entry) {
      entries.set(name, entry);
      entry.element.hidden = true;
      entry.element.tabIndex = -1;
      entry.opener?.setAttribute('aria-expanded', 'false');
      entry.opener?.setAttribute('aria-haspopup', 'dialog');
      entry.element.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab' || !isModal(entry)) return;
        const items = focusables(entry.element);
        if (!items.length) { e.preventDefault(); return; }
        const first = items[0];
        const last = items[items.length - 1];
        const at = document.activeElement;
        if (e.shiftKey && (at === first || at === entry.element)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
      });
    },
    open,
    close,
    toggle: (name) => (current?.name === name ? close() : open(name)),
    current: () => current?.name ?? null,
    element: () => current?.entry.element ?? null,
    opener: () => current?.entry.opener ?? null,
    isModal: () => (current ? isModal(current.entry) : false),
  };
}
