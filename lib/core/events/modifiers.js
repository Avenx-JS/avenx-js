/**
 * Key definitions shared by both the compiled and string renderers.
 * @type {Array<Array<string>>}
 */
const keyDefinitions = [
  ['enter', 'Enter'],
  ['escape', 'Escape'],
  ['esc', 'Escape'],
  ['tab', 'Tab'],
  ['space', ' '],
  ['delete', 'Delete'],
  ['up', 'ArrowUp'],
  ['down', 'ArrowDown'],
  ['left', 'ArrowLeft'],
  ['right', 'ArrowRight'],
  ['backspace', 'Backspace'],
];

/**
 * Key names accepted by both event renderers.
 * @type {Map<string, string>}
 */
export const KEY_MODIFIERS = new Map(keyDefinitions);

/**
 * System modifiers and their event properties.
 * @type {object}
 */
export const SYSTEM_MODIFIERS = {
  ctrl: 'ctrlKey',
  alt: 'altKey',
  shift: 'shiftKey',
  meta: 'metaKey',
  cmd: 'metaKey',
};

/**
 * The accepted event modifier vocabulary across both renderers.
 * @type {Set<string>}
 */
export const EVENT_MODIFIERS = new Set([
  'prevent',
  'stop',
  'self',
  'outside',
  'window',
  'document',
  'middle',
  'once',
  'passive',
  'capture',
  'exact',
  'debounce',
  'throttle',
  ...KEY_MODIFIERS.keys(),
  ...Object.keys(SYSTEM_MODIFIERS),
]);

let activeEv = null;
const portalAnchors = new WeakMap();
const portalContentListeners = new WeakMap();

/**
 * Tracks the currently dispatching event synchronously so `.outside` listeners
 * attached during a handler ignore the opening event without scheduling timers.
 * @param {Event|object|null|undefined} event - Event being dispatched.
 * @param {function(): any} fn - Handler callback.
 * @returns {any} Return value.
 */
export function withActiveEvent(event, fn) {
  if (!event || typeof event !== 'object') return fn();
  const prev = activeEv;
  activeEv = event;
  try {
    return fn();
  } finally {
    activeEv = prev;
  }
}

/**
 * Links portalled nodes to their local placeholder anchor.
 * @param {Node[]} nodes - Portalled nodes.
 * @param {Node|null} anchor - Local anchor.
 */
export function linkPortalNodes(nodes, anchor) {
  if (!anchor || !Array.isArray(nodes)) return;
  for (const n of nodes) if (n && typeof n === 'object') portalAnchors.set(n, anchor);
}

/**
 * Unlinks portalled nodes on teardown.
 * @param {Node[]} nodes - Portalled nodes.
 */
export function unlinkPortalNodes(nodes) {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) if (n && typeof n === 'object') portalAnchors.delete(n);
}

/**
 * Returns the local owner anchor of a portalled node, if any.
 * @param {Node|null|undefined} node - Candidate node.
 * @returns {Node|null} Owner anchor or null.
 */
export function getPortalAnchor(node) {
  return node && typeof node === 'object' ? portalAnchors.get(node) || null : null;
}

/**
 * Registers a callback invoked when nested ranges mount or dispose inside a portal.
 * @param {Node|null|undefined} anchor - Portal owner anchor.
 * @param {function(): void|null} listener - Callback, or null to unregister.
 */
export function onPortalContentChange(anchor, listener) {
  if (!anchor || typeof anchor !== 'object') return;
  if (listener) portalContentListeners.set(anchor, listener);
  else portalContentListeners.delete(anchor);
}

/**
 * Notifies the owning portal that its live DOM content changed.
 * @param {Node|null|undefined} anchor - Portal owner anchor.
 */
export function notifyPortalContentChange(anchor) {
  if (!anchor || typeof anchor !== 'object') return;
  portalContentListeners.get(anchor)?.();
}

/**
 * Returns whether `target` lies inside `el` or any `<@portal>` it owns.
 * @param {Element} el - Host element.
 * @param {Node|EventTarget|null|undefined} target - Event target.
 * @returns {boolean} True when inside `el` or its portals.
 */
export function isInsideWithPortals(el, target) {
  if (!el || !target || typeof target !== 'object') return false;
  let cur = target;
  const seen = new Set();
  while (cur && !seen.has(cur)) {
    if (cur === el) return true;
    seen.add(cur);
    cur = portalAnchors.get(cur) || cur.parentNode || null;
  }
  return false;
}

/**
 * Returns the live document owning `el`, avoiding inert `<template>.content` documents.
 * @param {Element} el - Host element.
 * @returns {Document|null} Resolved document or null.
 */
function resolveDocument(el) {
  const owner = el?.ownerDocument;
  return (
    (owner && owner.defaultView !== null ? owner : null) ||
    (typeof document !== 'undefined' ? document : owner) ||
    null
  );
}

/**
 * Returns whether a modifier list registers its listener outside the element.
 * @param {string[]} mods - Modifier list.
 * @returns {boolean} True for `.outside`, `.window`, or `.document`.
 */
export function isExternalModifier(mods) {
  return mods.includes('outside') || mods.includes('window') || mods.includes('document');
}

/**
 * Attaches a listener to `window` or `document` for `@event.window` / `@event.document`.
 * @param {Element} el - Host element.
 * @param {string} name - Base event name.
 * @param {string[]} mods - Modifier list.
 * @param {function(Event, function(): void): void} onMatch - Event callback.
 * @returns {function(): void|null} Cleanup callback or null.
 */
export function attachTargetListener(el, name, mods, onMatch) {
  const isWindow = mods.includes('window');
  const doc = resolveDocument(el);
  const target = isWindow
    ? doc?.defaultView || (typeof window !== 'undefined' ? window : null)
    : doc;
  if (!target || typeof target.addEventListener !== 'function') return null;
  const opts = {};
  if (mods.includes('capture')) opts.capture = true;
  if (mods.includes('passive')) opts.passive = true;
  const hasOpts = Object.keys(opts).length > 0;
  const listenerOpts = hasOpts ? opts : undefined;
  const off = () => target.removeEventListener?.(name, fn, listenerOpts);
  const fn = (ev) => onMatch(ev, off);
  target.addEventListener(name, fn, listenerOpts);
  return off;
}

/**
 * Attaches a capture-phase document listener for `@event.outside`.
 * @param {Element} el - Host element.
 * @param {string} name - Base event name.
 * @param {string[]} mods - Modifier list.
 * @param {function(Event, function(): void): void} onMatch - Outside callback.
 * @returns {function(): void|null} Cleanup callback or null.
 */
export function attachOutsideListener(el, name, mods, onMatch) {
  const doc = resolveDocument(el);
  if (!doc || typeof doc.addEventListener !== 'function') return null;
  const opts = mods.includes('passive') ? { capture: true, passive: true } : { capture: true };
  const opening = activeEv || (typeof window !== 'undefined' && window.event) || null;
  const off = () => doc.removeEventListener?.(name, fn, opts);
  const fn = (ev) => {
    if ((opening && ev === opening) || el.isConnected === false || isInsideWithPortals(el, ev?.target)) return;
    onMatch(ev, off);
  };
  doc.addEventListener(name, fn, opts);
  return off;
}

/**
 * Creates the timer behind `.debounce(ms)` or `.throttle(ms)`.
 *
 * Only the handler is delayed. The caller has already filtered the event and
 * applied `.prevent` and `.stop`, which have no effect once dispatch is over.
 *
 * - Debounce runs the latest call `ms` after the last one.
 * - Throttle runs the first call at once. If more arrive within `ms`, the
 *   latest of them runs when that time is up and starts the next wait.
 *
 * The build refuses an argument that is not a whole number of milliseconds
 * (AVX_C40), so anything else here means the binding has no timing modifier.
 * @param {string[]} modifiers - Modifier names on the binding.
 * @param {function(): void} [onIdle] - Called when no timer is left running.
 * @returns {{call: function(function(): void): void, cancel: function(): void}|null}
 *   The timer, or null when the binding has no timing modifier. `cancel` is final.
 */
export function createHandlerTimer(modifiers, onIdle) {
  const match = modifiers.map((name) => /^(debounce|throttle)\((\d+)\)$/.exec(name)).find(Boolean);
  if (!match) return null;

  const throttled = match[1] === 'throttle';
  const wait = Number(match[2]);
  let timer = null;
  let pending = null;
  let cancelled = false;

  const start = () => {
    timer = setTimeout(expire, wait);
  };
  const expire = () => {
    const run = pending;
    timer = null;
    pending = null;
    if (run && throttled) start();
    else onIdle?.();
    run?.();
  };

  return {
    call(run) {
      if (cancelled) return;
      if (throttled && timer === null) {
        start();
        run();
        return;
      }
      pending = run;
      if (!throttled) {
        clearTimeout(timer);
        start();
      }
    },
    cancel() {
      cancelled = true;
      clearTimeout(timer);
      pending = null;
    },
  };
}

/**
 * Returns whether an event satisfies all system-key modifiers and at least one
 * key modifier (when any key modifiers are present).
 * @param {string[]} modifiers - Modifier names on the binding.
 * @param {Event|object|null|undefined} event - The DOM event.
 * @returns {boolean} True when the event passes all modifier filters.
 */
export function matchesKeyAndSystemModifiers(modifiers, event) {
  if (modifiers.includes('middle') && (!event || event.button !== 1)) {
    return false;
  }

  if (event && modifiers.includes('exact')) {
    // Compare event properties so .cmd and .meta count as the same key.
    const allowed = new Set(modifiers.map((name) => SYSTEM_MODIFIERS[name]));
    for (const property of Object.values(SYSTEM_MODIFIERS)) {
      if (event[property] && !allowed.has(property)) {
        return false;
      }
    }
  }

  let hasKeyModifier = false;
  let keyMatched = false;

  for (const modifier of modifiers) {
    if (Object.hasOwn(SYSTEM_MODIFIERS, modifier)) {
      if (!event || event[SYSTEM_MODIFIERS[modifier]] !== true) {
        return false;
      }
      continue;
    }

    const expectedKey = KEY_MODIFIERS.get(modifier);
    if (expectedKey !== undefined) {
      hasKeyModifier = true;
      if (event && typeof event.key === 'string' && event.key === expectedKey) {
        keyMatched = true;
      }
    }
  }

  return !hasKeyModifier || keyMatched;
}
