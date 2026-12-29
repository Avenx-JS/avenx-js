/**
 * @file focusTrap.js
 * @description Shared focus-trap stack for `<@portal trap-focus>` on both renderers.
 * @module lib/core/renderer/focusTrap
 */

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]',
  'audio[controls]',
  'video[controls]',
  'summary',
].join(',');

/** @type {Array<object>} */
const trapStack = [];
/** @type {Map<Document, function(KeyboardEvent): void>} */
const keydownListeners = new Map();

/**
 * Resolves the live document for a trap entry.
 * @param {object} entry - Trap entry.
 * @returns {Document|null} Document or null.
 */
function resolveDoc(entry) {
  const doc = entry.getDocument?.() || entry.doc;
  if (doc && typeof doc.addEventListener === 'function') return doc;
  return typeof document !== 'undefined' && typeof document.addEventListener === 'function' ? document : null;
}

/**
 * Checks whether `target` sits inside any element in `roots`.
 * @param {Element[]} roots - Portal root elements.
 * @param {Node|EventTarget|null|undefined} target - Event target or active element.
 * @returns {boolean} True when contained in one of `roots`.
 */
function isContainedInAny(roots, target) {
  if (!target || typeof target !== 'object') return false;
  for (const root of roots) {
    if (!root) continue;
    if (root === target || root.contains?.(target)) return true;
    for (let cur = target.parentNode; cur; cur = cur.parentNode) {
      if (cur === root) return true;
    }
  }
  return false;
}

/**
 * Returns whether `el` is disabled by an ancestor `<fieldset disabled>` outside its first `<legend>`.
 * @param {Element} el - Candidate element.
 * @param {Element} fieldset - Ancestor fieldset.
 * @returns {boolean} True when disabled by the fieldset.
 */
function isDisabledByFieldset(el, fieldset) {
  if (!fieldset.disabled && !fieldset.hasAttribute?.('disabled')) return false;
  const firstLegend = Array.from(fieldset.children || []).find(
    (child) => child && child.nodeType === 1 && String(child.tagName || '').toLowerCase() === 'legend',
  );
  if (!firstLegend) return true;
  return firstLegend !== el && !firstLegend.contains?.(el);
}

/**
 * Returns whether `el` is hidden by a closed `<details>`, whose own `<summary>` stays reachable.
 * @param {Element} el - Candidate element.
 * @param {Element} details - Ancestor details element.
 * @returns {boolean} True when hidden by the closed details.
 */
function isHiddenByDetails(el, details) {
  if (details.hasAttribute?.('open')) return false;
  const summary = Array.from(details.children || []).find((child) => /^summary$/i.test(child.tagName));
  return !summary?.contains(el);
}

/**
 * Reduces each radio group to its single tab stop, as browsers do: the focused radio,
 * otherwise the checked one, otherwise the first.
 * @param {Element[]} elements - Eligible elements in DOM order.
 * @returns {Element[]} Elements with one radio per group.
 */
function collapseRadioGroups(elements) {
  const isRadio = (el) => el.type === 'radio' && el.name;
  return elements.filter((el) => {
    if (!isRadio(el)) return true;
    const group = elements.filter((other) => isRadio(other) && other.name === el.name && other.form === el.form);
    const active = el.ownerDocument.activeElement;
    return el === (group.find((radio) => radio === active) || group.find((radio) => radio.checked) || group[0]);
  });
}

/**
 * Checks whether `el` is connected, enabled, visible, and not inert.
 * @param {Element} el - Candidate element.
 * @param {Element[]|null} boundaryRoots - Optional roots bounding the visibility walk.
 * @param {boolean} requireTabbable - When true, excludes negative `tabindex`.
 * @returns {boolean} True when eligible for focus.
 */
function isElementEligible(el, boundaryRoots, requireTabbable) {
  if (!el || el.nodeType !== 1 || el.isConnected === false) return false;
  if (el.disabled === true || el.hasAttribute?.('disabled')) return false;
  if (
    String(el.tagName || '').toLowerCase() === 'input' &&
    String(el.getAttribute?.('type') || el.type || '').toLowerCase() === 'hidden'
  ) {
    return false;
  }
  if (
    el.hasAttribute?.('contenteditable') &&
    String(el.getAttribute('contenteditable') || '').toLowerCase() === 'false'
  ) {
    return false;
  }
  if (requireTabbable && el.hasAttribute?.('tabindex')) {
    const parsed = Number.parseInt(String(el.getAttribute('tabindex') ?? '').trim(), 10);
    if (!Number.isNaN(parsed) && parsed < 0) return false;
  }

  const win = el.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null);
  for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentNode) {
    if (cur.hidden === true || cur.hasAttribute?.('hidden')) return false;
    if (cur.inert === true || cur.hasAttribute?.('inert')) return false;
    if (cur.style?.display === 'none' || cur.style?.visibility === 'hidden') return false;
    if (typeof win?.getComputedStyle === 'function') {
      try {
        const computed = win.getComputedStyle(cur);
        if (computed && (computed.display === 'none' || computed.visibility === 'hidden')) return false;
      } catch {
        // Ignore nodes that getComputedStyle cannot inspect.
      }
    }
    if (cur !== el && String(cur.tagName || '').toLowerCase() === 'fieldset' && isDisabledByFieldset(el, cur)) {
      return false;
    }
    if (cur !== el && String(cur.tagName || '').toLowerCase() === 'details' && isHiddenByDetails(el, cur)) {
      return false;
    }
    if (boundaryRoots && boundaryRoots.includes(cur)) break;
  }
  return true;
}

/**
 * Computes live tabbable elements inside `roots` in tab order at call time.
 * @param {Element[]} roots - Top-level portal element nodes.
 * @returns {Element[]} Ordered focusable elements.
 */
export function getFocusableElements(roots) {
  if (!Array.isArray(roots) || roots.length === 0) return [];
  const seen = new Set();
  const eligible = [];
  const add = (el) => {
    if (!el || el.nodeType !== 1 || seen.has(el)) return;
    seen.add(el);
    if (isElementEligible(el, roots, true)) eligible.push(el);
  };

  for (const root of roots) {
    if (!root || root.nodeType !== 1) continue;
    try {
      if (root.matches?.(FOCUSABLE_SELECTOR)) add(root);
    } catch {
      // Ignore mock elements without selector matching.
    }
    if (typeof root.querySelectorAll === 'function') {
      for (const node of root.querySelectorAll(FOCUSABLE_SELECTOR)) add(node);
    }
  }

  const candidates = collapseRadioGroups(eligible);
  const positives = [];
  const normals = [];
  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    const idx = el.hasAttribute?.('tabindex') ? Number.parseInt(String(el.getAttribute('tabindex') ?? '').trim(), 10) : 0;
    if (!Number.isNaN(idx) && idx > 0) positives.push({ el, idx, order: i });
    else normals.push(el);
  }
  if (positives.length === 0) return normals;
  positives.sort((a, b) => a.idx - b.idx || a.order - b.order);
  return [...positives.map((item) => item.el), ...normals];
}

/**
 * Returns the first eligible `[autofocus]` element within `roots`.
 * @param {Element[]} roots - Top-level portal element nodes.
 * @returns {Element|null} Autofocus target or null.
 */
function findAutofocusElement(roots) {
  for (const root of roots) {
    if (!root || root.nodeType !== 1) continue;
    if ((root.hasAttribute?.('autofocus') || root.hasAttribute?.('autoFocus')) && isElementEligible(root, roots, false)) {
      return root;
    }
    if (typeof root.querySelectorAll === 'function') {
      for (const el of root.querySelectorAll('[autofocus]')) {
        if (isElementEligible(el, roots, false)) return el;
      }
    }
  }
  return null;
}

/**
 * Focuses a container fallback, adding temporary `tabindex="-1"` if needed.
 * @param {object} entry - Trap entry.
 * @param {Element} el - Container element.
 */
function focusContainerFallback(entry, el) {
  if (!el || typeof el.focus !== 'function') return;
  if (!el.hasAttribute?.('tabindex') && typeof el.setAttribute === 'function') {
    el.setAttribute('tabindex', '-1');
    entry.tempTabIndexEl = el;
  }
  el.focus();
}

/**
 * Moves initial focus into the portal: `[autofocus]`, first tabbable, or container root.
 * @param {object} entry - Trap entry.
 */
function focusInitial(entry) {
  const roots = entry.getRoots();
  if (roots.length === 0) return;
  const target = findAutofocusElement(roots) || getFocusableElements(roots)[0];
  if (target && typeof target.focus === 'function') target.focus();
  else focusContainerFallback(entry, roots[0]);
}

/**
 * Returns whether `el` is an element other than `body` or `html`.
 * @param {Element|null|undefined} el - Candidate element.
 * @param {Document|null} doc - Active document.
 * @returns {boolean} True when non-body element.
 */
function isNonBodyElement(el, doc) {
  if (!el || el.nodeType !== 1) return false;
  if (doc && (el === doc.body || el === doc.documentElement)) return false;
  const tag = String(el.tagName || '').toLowerCase();
  return tag !== 'body' && tag !== 'html';
}

/**
 * Restores focus to the trigger element, parent trap, anchor ancestor, or `<main>`.
 * @param {object} entry - Closing trap entry.
 */
function restoreFocus(entry) {
  const doc = resolveDoc(entry);
  const prev = entry.previousFocus;
  entry.previousFocus = null;

  if (prev && prev.isConnected !== false && isElementEligible(prev, null, false) && typeof prev.focus === 'function') {
    prev.focus();
    return;
  }
  if (trapStack.length > 0) {
    focusInitial(trapStack[trapStack.length - 1]);
    return;
  }

  const anchor = entry.getOwnerAnchor?.() || null;
  for (let cur = anchor ? (anchor.nodeType === 1 ? anchor : anchor.parentNode) : null; cur; cur = cur.parentNode) {
    if (isNonBodyElement(cur, doc) && cur.isConnected !== false) {
      const candidate = getFocusableElements([cur])[0];
      if (candidate && typeof candidate.focus === 'function') {
        candidate.focus();
        return;
      }
    }
  }

  if (typeof doc?.querySelector === 'function') {
    const main = doc.querySelector('main') || doc.querySelector('[role="main"]');
    if (main && main.isConnected !== false) {
      const mainCandidate = getFocusableElements([main])[0];
      if (mainCandidate && typeof mainCandidate.focus === 'function') {
        mainCandidate.focus();
        return;
      }
      if (typeof main.focus === 'function') {
        if (!main.hasAttribute?.('tabindex') && typeof main.setAttribute === 'function') main.setAttribute('tabindex', '-1');
        main.focus();
      }
    }
  }
}

/**
 * Capture-phase `keydown` handler cycling `Tab` / `Shift+Tab` inside the top trap.
 * Deliberately ignores `Escape` so applications own dismissal policy.
 * @param {KeyboardEvent} event - Keydown event.
 */
function onTrapKeydown(event) {
  if (!event || event.key !== 'Tab' || trapStack.length === 0) return;
  const entry = trapStack[trapStack.length - 1];
  const roots = entry.getRoots();
  if (roots.length === 0) return;

  const doc = resolveDoc(entry);
  const active = doc ? doc.activeElement : null;
  const focusables = getFocusableElements(roots);
  if (focusables.length === 0) {
    event.preventDefault?.();
    focusContainerFallback(entry, roots[0]);
    return;
  }

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const inCycle = isContainedInAny(roots, active) && focusables.includes(active);
  if (event.shiftKey) {
    if (!inCycle || active === first) {
      event.preventDefault?.();
      last.focus?.();
    }
  } else if (!inCycle || active === last) {
    event.preventDefault?.();
    first.focus?.();
  }
}

/**
 * Attaches the shared capture-phase `keydown` listener once per document.
 * @param {Document|null} doc - Target document.
 */
function ensureListener(doc) {
  if (!doc || keydownListeners.has(doc)) return;
  doc.addEventListener('keydown', onTrapKeydown, true);
  keydownListeners.set(doc, onTrapKeydown);
}

/**
 * Removes the shared `keydown` listener once no active trap uses `doc`.
 * @param {Document|null} doc - Target document.
 */
function releaseUnusedListener(doc) {
  if (!doc || !keydownListeners.has(doc) || trapStack.some((item) => resolveDoc(item) === doc)) return;
  doc.removeEventListener?.('keydown', keydownListeners.get(doc), true);
  keydownListeners.delete(doc);
}

/**
 * Creates a focus-trap controller for one `<@portal trap-focus>` instance.
 * @param {object} options - Trap callbacks.
 * @param {function(): Element[]} options.getRoots - Live top-level element nodes.
 * @param {function(): Node|null} [options.getOwnerAnchor] - Local portal anchor.
 * @param {function(): Document|null} [options.getDocument] - Target document.
 * @returns {{ activate: function(): void, deactivate: function(): void, sync: function(): void, isActive: function(): boolean }}
 */
export function createFocusTrap({ getRoots, getOwnerAnchor = () => null, getDocument = () => null }) {
  const entry = {
    getRoots,
    getOwnerAnchor,
    getDocument,
    doc: null,
    previousFocus: null,
    tempTabIndexEl: null,
    active: false,
  };

  const activate = () => {
    if (entry.active || entry.getRoots().length === 0) return;
    const doc = resolveDoc(entry);
    entry.doc = doc;
    entry.previousFocus = doc ? doc.activeElement : null;
    entry.active = true;
    trapStack.push(entry);
    ensureListener(doc);
    focusInitial(entry);
  };

  const deactivate = () => {
    if (!entry.active) return;
    entry.active = false;
    const idx = trapStack.indexOf(entry);
    const wasTop = idx === trapStack.length - 1;
    if (idx !== -1) trapStack.splice(idx, 1);

    const doc = entry.doc;
    entry.doc = null;
    if (entry.tempTabIndexEl) {
      entry.tempTabIndexEl.removeAttribute?.('tabindex');
      entry.tempTabIndexEl = null;
    }
    releaseUnusedListener(doc);
    if (wasTop) restoreFocus(entry);
    else entry.previousFocus = null;
  };

  return {
    activate,
    deactivate,
    sync: () => (entry.getRoots().length > 0 ? activate() : deactivate()),
    isActive: () => entry.active,
  };
}
