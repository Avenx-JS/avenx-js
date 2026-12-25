/**
 * Key names accepted by both event renderers.
 * @type {Map<string, string>}
 */
export const KEY_MODIFIERS = new Map([
  ['enter', 'Enter'], ['escape', 'Escape'], ['esc', 'Escape'], ['tab', 'Tab'],
  ['space', ' '], ['delete', 'Delete'], ['up', 'ArrowUp'], ['down', 'ArrowDown'],
  ['left', 'ArrowLeft'], ['right', 'ArrowRight'], ['backspace', 'Backspace'],
]);

/**
 * System modifiers and their event properties.
 * @type {object}
 */
export const SYSTEM_MODIFIERS = { ctrl: 'ctrlKey', alt: 'altKey', shift: 'shiftKey', meta: 'metaKey', cmd: 'metaKey' };

/**
 * The accepted event modifier vocabulary across both renderers.
 * @type {Set<string>}
 */
export const EVENT_MODIFIERS = new Set([
  ...'prevent stop self outside once passive capture exact'.split(' '),
  ...KEY_MODIFIERS.keys(),
  ...Object.keys(SYSTEM_MODIFIERS),
]);

let activeEv;

/**
 * Records the active DOM event so `.outside` ignores the opening turn.
 * @param {Event|object|null|undefined} ev
 * @param {function(): any} fn
 * @returns {any}
 */
export function withActiveEvent(ev, fn) {
  if (!ev || typeof ev !== 'object') return fn();
  const prev = activeEv;
  activeEv = ev;
  globalThis.setTimeout?.(() => activeEv === ev && (activeEv = null), 0)?.unref?.();
  try {
    return fn();
  } finally {
    if (prev && prev !== ev) activeEv = prev;
  }
}

/**
 * Attaches a capture-phase document listener for `@event.outside`.
 * @param {Element} el
 * @param {string} name
 * @param {string[]} mods
 * @param {function(Event, function(): void): void} onMatch
 * @returns {function(): void|null}
 */
export function attachOutsideListener(el, name, mods, onMatch) {
  const own = el.ownerDocument;
  const doc = (own?.defaultView !== null ? own : null) || globalThis.document || own;
  if (!doc?.addEventListener) return null;
  const opts = mods.includes('passive') ? { capture: true, passive: true } : { capture: true };
  const open = activeEv || globalThis.event;
  const off = () => doc.removeEventListener?.(name, fn, opts);
  const fn = (ev) => {
    if ((open && ev === open) || el.isConnected === false) return;
    for (let c = ev?.target, s = new Set(); c && typeof c === 'object' && !s.has(c); c = c.__axPortalAnchor || c.parentNode) {
      if (c === el) return;
      s.add(c);
    }
    onMatch(ev, off);
  };
  doc.addEventListener(name, fn, opts);
  return off;
}

/**
 * Returns whether an event satisfies all system-key modifiers and at least one
 * key modifier (when any key modifiers are present).
 * @param {string[]} modifiers - Modifier names on the binding.
 * @param {Event|object|null|undefined} event - The DOM event.
 * @returns {boolean} True when the event passes the system and key filters.
 */
export function matchesKeyAndSystemModifiers(modifiers, event) {
  if (event && modifiers.includes('exact')) {
    const allowed = new Set(modifiers.map((n) => SYSTEM_MODIFIERS[n]));
    for (const prop of Object.values(SYSTEM_MODIFIERS)) {
      if (event[prop] && !allowed.has(prop)) return false;
    }
  }
  let hasKey = false;
  let matched = false;
  for (const mod of modifiers) {
    if (Object.hasOwn(SYSTEM_MODIFIERS, mod)) {
      if (!event || event[SYSTEM_MODIFIERS[mod]] !== true) return false;
      continue;
    }
    const key = KEY_MODIFIERS.get(mod);
    if (key !== undefined) {
      hasKey = true;
      if (event && typeof event.key === 'string' && event.key === key) matched = true;
    }
  }
  return !hasKey || matched;
}
