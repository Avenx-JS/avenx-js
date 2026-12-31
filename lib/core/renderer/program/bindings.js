/**
 * @file bindings.js
 * @description What each render-program op does to the DOM.
 *
 * One function per op kind, each writing to exactly one node. These are the
 * leaves of the new architecture: everything above them exists to arrange for
 * the right one of these to run with the right value, and nothing below them
 * touches the DOM.
 *
 * ## Matching the string renderer's semantics
 *
 * These replace a pipeline that escaped a value into HTML, parsed that HTML,
 * and diffed the result into the document. Anything the round trip did
 * incidentally is behaviour applications now depend on, so it is reproduced
 * here deliberately rather than rediscovered as a bug report:
 *
 * - **Escaping.** The old path escaped a value and the parser unescaped it, so
 *   the text that reached the document was the value verbatim. Writing
 *   `node.data` directly produces the same string and cannot be mis-escaped,
 *   because it never becomes markup at all.
 * - **`null` renders as nothing**, not as the string "null".
 * - **`SafeHtml` in a `{{ }}` interpolation is inserted as markup.** The old
 *   path skipped escaping for it; a text write would have shown the tags. Text
 *   ops therefore check for it and hand over to the raw path.
 * - **Boolean attributes.** `disabled="false"` removed the attribute and set
 *   the property; anything else set both.
 * - **URL attributes** were sanitised on every parsed tree, so they are
 *   sanitised on every write here.
 *
 * ## Where the security boundary sits
 *
 * Nowhere in this file is a value turned into markup unless the op is `raw`,
 * the value is a `SafeHtml`, or it has been through the sanitizer for
 * `data-ax-html` -- the same doors the string renderer has, and no new ones. Expressions are still evaluated by the AST evaluator through the
 * callback these functions are given; this module receives values, never source.
 * @module lib/core/renderer/program/bindings
 */

import { isBooleanAttribute } from '../constants.js';
import { VALUE_PROPERTY_TAGS, compiledWriteBack, isResetDefault, syncControlValue } from '../controlValue.js';
import { enter, keepTransitionClasses, leave, setAuthorClass } from '../transitions.js';
import { HtmlEscaper, SafeHtml } from '../../security/escapeHtml.js';
import { sanitizeUrlAttribute, isUrlAttribute } from '../../security/urlPolicy.js';
import { isEventHandlerAttribute } from '../../security/eventAttributes.js';
import { tracer } from '../../trace/tracer.js';
import { traceDomOp, clampDomValue } from '../../trace/dom.js';
import { logger } from '../../runtime/AvenxLogger.js';
import { AvenxErrorCodes, formatMessage } from '../../runtime/AvenxError.js';
import {
  attachOutsideListener,
  attachTargetListener,
  createHandlerTimer,
  matchesKeyAndSystemModifiers,
  withActiveEvent,
} from '../../events/modifiers.js';

/**
 * The escaper the string renderer used, reused rather than reimplemented.
 *
 * `srcdoc` escapes a plain value and only lets a `SafeHtml` through. A second
 * escaping implementation here could drift from that one, and the direction it
 * would drift in is "escapes less".
 * @type {HtmlEscaper}
 */
const escaper = new HtmlEscaper();

/**
 * Values that mean "this boolean attribute is off".
 *
 * Deliberately not JavaScript falsiness. The string renderer decided by looking
 * at the rendered attribute text, where the only off value was the literal
 * "false" -- so `0` was on. Matching that keeps `disabled="{{ count }}"` behaving
 * as it does today. Empty and null are added because they reached the old path
 * as an empty attribute value, which read as *on*: an attribute bound to
 * nothing being present is a bug rather than a semantic worth carrying forward.
 * @param {any} value - The evaluated value.
 * @returns {boolean} True when the attribute should be absent.
 */
function isBooleanOff(value) {
  return value === false || value === 'false' || value === null || value === undefined || value === '';
}

/**
 * Mirrors an attribute onto the DOM property where the two can diverge.
 *
 * For a form control the `value` attribute is the *default* value: once the
 * user has typed, the property and the attribute are independent, and setting
 * the attribute alone leaves what the user sees unchanged. Two-way binding
 * depends on this -- a state change made in code has to reach the control the
 * user has already touched. The string renderer does the same thing in its
 * attribute patch, through the same helper, so a multiple select is handled
 * identically on both paths.
 * @param {Element} element - The bound element.
 * @param {string} name - The attribute just written.
 * @param {string} value - The value written.
 */
function syncValueProperty(element, name, value) {
  if (name !== 'value' || !VALUE_PROPERTY_TAGS.has(element.nodeName)) {
    return;
  }
  syncControlValue(element, value);
}

/**
 * Converts an evaluated value to the text it renders as.
 * @param {any} value - The evaluated value.
 * @returns {string} The text, with null and undefined rendering as nothing.
 */
function asText(value) {
  return value === null || value === undefined ? '' : String(value);
}

/**
 * Writes a value into a dynamic text node.
 * @param {Text} node - The text node the compiler reserved.
 * @param {any} value - The evaluated value.
 * @param {object} binding - Per-binding state, used to manage raw ranges.
 */
export function applyText(node, value, binding) {
  if (value instanceof SafeHtml) {
    applyRaw(node, value, binding);
    return;
  }

  // A binding that previously held raw markup and now holds text has to clear
  // the nodes it inserted, or the old markup would sit beside the new text.
  if (binding.rawNodes) {
    clearRawRange(binding);
  }

  const next = asText(value);
  if (node.data === next) {
    return;
  }
  const previous = node.data;
  node.data = next;

  if (tracer.on) {
    traceDomOp('text', node, { from: clampDomValue(previous), to: clampDomValue(next) });
  }
}

/**
 * Replaces the markup a raw binding owns.
 *
 * A raw binding owns a *range* rather than a node: one expression can produce
 * any number of elements. The compiler's text marker stays in the document as
 * an anchor, and the nodes the binding inserted are tracked so the next
 * evaluation can remove exactly those and nothing else. Clearing by emptying
 * the parent would take siblings that belong to other bindings.
 * @param {Text} anchor - The anchor node the compiler reserved.
 * @param {any} value - The evaluated value.
 * @param {object} binding - Per-binding state holding the current range.
 */
export function applyRaw(anchor, value, binding) {
  const markup = value === null || value === undefined ? '' : String(value);
  if (binding.rawHtml === markup) {
    return;
  }
  binding.rawHtml = markup;

  clearRawRange(binding);

  const parent = anchor.parentNode;
  if (!parent || markup === '') {
    return;
  }

  const host = document.createElement('template');
  let source;
  if (host && 'content' in host) {
    host.innerHTML = markup;
    source = host.content;
  } else {
    const holder = document.createElement('div');
    holder.innerHTML = markup;
    source = holder;
  }

  // Collected first, then inserted in order after the anchor. Inserting
  // straight from the fragment would work too, but reading `firstChild` while
  // mutating the same list is the shape that produces reversed output when the
  // insertion point is recomputed, and this is not the place to be clever.
  const inserted = [];
  while (source.firstChild) {
    inserted.push(source.removeChild(source.firstChild));
  }

  let cursor = anchor;
  for (const node of inserted) {
    parent.insertBefore(node, cursor.nextSibling);
    cursor = node;
  }

  binding.rawNodes = inserted;
  if (tracer.on) {
    traceDomOp('html', anchor, { to: clampDomValue(markup) });
  }
}

/**
 * Removes the nodes a raw binding previously inserted.
 * @param {object} binding - Per-binding state.
 */
function clearRawRange(binding) {
  if (!binding.rawNodes) return;
  for (const node of binding.rawNodes) {
    if (node.parentNode) {
      node.parentNode.removeChild(node);
    }
  }
  binding.rawNodes = null;
}

/**
 * Escapes a value destined for `srcdoc`, which is an HTML document.
 *
 * A plain value is escaped so it renders as text, and only a `SafeHtml` value
 * introduces markup. `srcdoc` used to be
 * treated as a URL, whose scheme check let `<img onerror=...>` through into a
 * same-origin iframe.
 * @param {any} value - The evaluated value.
 * @returns {string} The safe attribute value.
 */
function safeSrcdoc(value) {
  if (value instanceof SafeHtml) return String(value);
  if (value === null || value === undefined) return '';
  return escaper.escape(value);
}

/**
 * Sets an attribute from a whole-value expression.
 * @param {Element} element - The bound element.
 * @param {string} name - The attribute name.
 * @param {any} value - The evaluated value.
 */
export function applyAttribute(element, name, value) {
  // `null` becomes an empty attribute, not a removed one.
  //
  // Removing it would be the better behaviour -- `href="{{ maybe }}"` resolving
  // to `href=""` links to the current page, and every other framework removes
  // it -- and it is deliberately not done here. The string renderer produces
  // `title=""` for a null interpolation, because the interpolation contributes
  // nothing to the attribute value, and both renderers will be in service
  // together for as long as `<@for>` and `<slot>` fall back. Two renderers that
  // disagree about one attribute is a worse problem than one attribute with an
  // unfortunate value, and the parity test that found this divergence is the
  // reason it is written down rather than fixed quietly.
  //
  // Changing it is a behaviour change for both paths at once, not a property of
  // this one.
  // A bound on* handler is refused at build time (AVX_C28); this is the
  // defence-in-depth for the paths the build cannot see -- a dynamic name
  // resolving to one. Setting it would run the value as code.
  if (isEventHandlerAttribute(name)) {
    logger.warn(formatMessage(AvenxErrorCodes.SECURITY_BLOCKED_EVENT_ATTRIBUTE, name));
    return;
  }

  let next;
  if (name === 'srcdoc') {
    next = safeSrcdoc(value);
  } else {
    const raw = value === null || value === undefined ? '' : String(value);
    next = isUrlAttribute(name) ? sanitizeUrlAttribute(name, raw) : keepTransitionClasses(element, name, raw);
  }

  if (!isResetDefault(element, name) && element.getAttribute(name) !== next) {
    element.setAttribute(name, next);
    if (tracer.on) {
      traceDomOp('attr', element, { name, to: clampDomValue(next) });
    }
  }

  // Outside the attribute comparison: the attribute can already hold this value
  // while the property holds what the user typed, which is exactly the case
  // two-way binding has to correct.
  syncValueProperty(element, name, next);
}

/**
 * Sets an attribute assembled from literal and expression parts.
 * @param {Element} element - The bound element.
 * @param {string} name - The attribute name.
 * @param {string} value - The already-joined value.
 */
export function applyAttributeParts(element, name, value) {
  if (isEventHandlerAttribute(name)) {
    logger.warn(formatMessage(AvenxErrorCodes.SECURITY_BLOCKED_EVENT_ATTRIBUTE, name));
    return;
  }
  const next =
    name === 'srcdoc'
      ? safeSrcdoc(value)
      : isUrlAttribute(name)
        ? sanitizeUrlAttribute(name, value)
        : keepTransitionClasses(element, name, value);
  if (element.getAttribute(name) !== next) {
    element.setAttribute(name, next);
    if (tracer.on) {
      traceDomOp('attr', element, { name, to: clampDomValue(next) });
    }
  }
  syncValueProperty(element, name, next);
}

/**
 * Sets or removes a boolean attribute, and mirrors it onto the property.
 * @param {Element} element - The bound element.
 * @param {string} name - The attribute name.
 * @param {any} value - The evaluated value.
 */
export function applyBoolean(element, name, value) {
  const off = isBooleanOff(value);

  if (isResetDefault(element, name)) {
    element[name] = !off;
    return;
  }

  if (off) {
    if (element.hasAttribute(name)) {
      element.removeAttribute(name);
    }
  } else if (element.getAttribute(name) !== 'true') {
    element.setAttribute(name, 'true');
  }

  // The property is what the browser acts on; the attribute is what a test or
  // a stylesheet reads. The string renderer set both, so both are set here.
  if (isBooleanAttribute(name)) {
    element[name] = !off;
  }

  if (tracer.on) {
    traceDomOp('attr', element, { name, to: off ? null : 'true' });
  }
}

/**
 * Stores the resolved transition name on an element for show/block enter/leave hooks.
 * @param {Element} element - The bound element.
 * @param {string} name - The resolved transition class prefix.
 * @param {boolean} [appear] - Whether to run the enter transition on initial mount.
 */
export function applyTransition(element, name, appear = false) {
  if (!element) return;
  element._transitionName = name || 'ax';
  if (appear) element._transitionAppear = true;
}

/**
 * Toggles an element's visibility, preserving its authored display value,
 * and triggers enter/leave transitions when a transition name is attached.
 * @param {Element} element - The bound element.
 * @param {any} value - The evaluated value; truthiness decides.
 * @param {object} binding - Per-binding state, holding the authored display.
 */
export function applyShow(element, value, binding) {
  const visible = !!value;

  if (binding.originalDisplay === undefined) {
    // Read once, before the first hide, so a later show restores what the
    // author wrote rather than the empty string a hidden element reports.
    binding.originalDisplay = (element.style && element.style.display) || '';
    element.__originalDisplay = binding.originalDisplay;
  }

  if (!binding.showInitialized) {
    binding.showInitialized = true;
    element.axShowInitialized = true;
    const next = visible ? binding.originalDisplay : 'none';
    if (element.style && element.style.display !== next) {
      element.style.display = next;
    }
    return;
  }

  const isCurrentlyVisible = element.style ? element.style.display !== 'none' && !element._isLeaving : visible;
  if (visible === isCurrentlyVisible) {
    return;
  }

  const transitionName = element._transitionName;
  if (transitionName) {
    if (visible) {
      // After `enter`, which finishes a leave that is still running and so hides the element.
      enter(element, transitionName);
      if (element.style) element.style.display = binding.originalDisplay;
    } else {
      leave(element, transitionName, () => {
        if (element.style) element.style.display = 'none';
      });
    }
    return;
  }

  const next = visible ? binding.originalDisplay : 'none';
  if (element.style && element.style.display !== next) {
    element.style.display = next;
  }
}

/**
 * Applies a class binding, removing only the classes it previously added.
 * @param {Element} element - The bound element.
 * @param {any} value - A string of class names, or an object of name to flag.
 * @param {object} binding - Per-binding state, holding the previous class list.
 */
export function applyClass(element, value, binding) {
  const next = [];
  if (typeof value === 'string') {
    for (const name of value.split(/\s+/)) {
      if (name) next.push(name);
    }
  } else if (value && typeof value === 'object') {
    for (const [name, enabled] of Object.entries(value)) {
      if (enabled) next.push(name);
    }
  }

  const previous = binding.classes || [];

  // Remove only what this binding added. The element's authored classes and the
  // component's scoped class share the same attribute and must survive.
  for (const name of previous) {
    if (!next.includes(name)) {
      setAuthorClass(element, name, false);
    }
  }
  for (const name of next) {
    if (!previous.includes(name)) {
      setAuthorClass(element, name, true);
    }
  }

  binding.classes = next;
  element.__lastAxClasses = next;
}

/**
 * Replaces an element's inner HTML from an expression.
 *
 * Shared with the string renderer: a `SafeHtml` value is written as is, any
 * other value is sanitized first.
 */
export { applyHtmlDirective as applyHtml } from '../htmlDirective.js';

/**
 * Stores an evaluated prop for a child component mounted at this element.
 *
 * The value is held on the element rather than pushed straight into the child,
 * because at the moment a prop op first runs the child does not exist yet --
 * the parent's tree is still detached. The owner reads these when it mounts or
 * refreshes its children.
 *
 * Values are kept as values. The string path carried props through
 * `data-props-*` attributes and re-evaluated them from source on every render
 * of the parent, which meant every prop of every child was re-evaluated
 * whenever anything in the parent changed.
 * @param {Element} element - The child's mount point.
 * @param {string} name - The prop name.
 * @param {any} value - The evaluated value.
 * @returns {boolean} True when the stored value changed.
 */
export function applyProp(element, name, value) {
  let store = element.__axProps;
  if (!store) {
    store = {};
    element.__axProps = store;
  }
  if (Object.prototype.hasOwnProperty.call(store, name) && store[name] === value) {
    return false;
  }
  store[name] = value;
  return true;
}

/**
 * Reports a binding that threw, without taking the rest of the update with it.
 * @param {object} op - The op that failed.
 * @param {Error} error - What went wrong.
 * @param {object|null} [host] - Host context holding component and describeExpression.
 */
export function reportBindingError(op, error, host = null) {
  const comp = host?.component || host;
  const context = comp?.$logContext || comp?.options?.logContext || comp || {};

  if (error && error.code === AvenxErrorCodes.BRIDGE_SETUP_FAILED) {
    logger.error(error.message, context);
    return;
  }

  let exprStr = null;
  if (typeof op.x === 'number' && typeof host?.describeExpression === 'function') {
    exprStr = host.describeExpression(op.x);
  }
  // A compiled op carries its own location (#1757): the expression source
  // lives on it, so a production bundle -- which has no dev-only table to
  // resolve the index through -- still names the source, not the number.
  if (!exprStr && op.loc && typeof op.loc.expr === 'string' && op.loc.expr !== '') {
    exprStr = op.loc.expr;
  }
  if (!exprStr) {
    exprStr = op.x ?? op.a ?? op.k ?? '';
  }

  const compName =
    context?.componentName ||
    (comp && comp.constructor && comp.constructor.name !== 'AvenxComponent' && comp.constructor.name !== 'Object'
      ? comp.constructor.name
      : null) ||
    'AnonymousComponent';

  const loc = op.loc || null;
  let locStr = '';
  if (loc && loc.line && loc.column) {
    locStr = loc.file ? ` at ${loc.file}:${loc.line}:${loc.column}` : ` at line ${loc.line}:${loc.column}`;
  }

  let formatted = formatMessage(AvenxErrorCodes.TEMPLATE_RENDER_ERROR, exprStr, error, compName, locStr);

  const source = context?.source || context?.template || comp?.__source || null;
  // The frame is built from the template when it is available (development,
  // or a fallback component). A compiled production bundle does not ship the
  // template, so the location carries its own source line instead.
  let lineContent = null;
  let lineOffset = 0;
  if (source && loc && loc.line && loc.column) {
    const lines = source.split(/\r?\n/);
    if (loc.line <= lines.length) {
      lineContent = lines[loc.line - 1];
    }
  }
  if (lineContent === null && loc && loc.line && loc.column && typeof loc.lineText === 'string') {
    lineContent = loc.lineText;
    lineOffset = typeof loc.lineOffset === 'number' ? loc.lineOffset : 0;
  }
  if (lineContent !== null && loc && loc.line && loc.column) {
    const pad = ' '.repeat(Math.max(0, loc.column - 1 - lineOffset));
    const carets = '^'.repeat(Math.max(1, String(exprStr).length));
    formatted += `\n\n ${loc.line} | ${lineContent}\n   | ${pad}${carets}`;
  }

  logger.warn(formatted, context);
}

/**
 * Applies an inline style binding, removing only the properties it set.
 *
 * `data-ax-style` has been documented public API for as long as the directive
 * has existed, and applied nothing: the string renderer never implemented it,
 * so the E2E suite pinned it as a known gap. It is implemented here because the
 * compiled path is where a directive's behaviour now lives, and leaving it
 * unimplemented would have carried a documented no-op into the new
 * architecture.
 *
 * Only the properties this binding wrote are cleared on change, so a style the
 * author wrote in the template's own `style` attribute survives.
 * @param {Element} element - The bound element.
 * @param {any} value - A CSS text string, or an object of property to value.
 * @param {object} binding - Per-binding state, holding the previous properties.
 */
export function applyStyle(element, value, binding) {
  if (!element || !element.style) return;

  /** @type {Object<string, string>} */
  const next = {};

  if (typeof value === 'string') {
    for (const declaration of value.split(';')) {
      const at = declaration.indexOf(':');
      if (at === -1) continue;
      const property = declaration.slice(0, at).trim();
      if (property) next[property] = declaration.slice(at + 1).trim();
    }
  } else if (value && typeof value === 'object') {
    for (const [property, entry] of Object.entries(value)) {
      if (entry === null || entry === undefined || entry === false) continue;
      next[property] = String(entry);
    }
  }

  const previous = binding.styleProperties || {};
  for (const property of Object.keys(previous)) {
    if (next[property] === undefined) {
      element.style.removeProperty(toCssProperty(property));
    }
  }

  for (const [property, entry] of Object.entries(next)) {
    if (previous[property] === entry) continue;
    // `setProperty` takes hyphenated names; assigning through `style` takes
    // camelCase. Normalising to the former means an author can write either.
    element.style.setProperty(toCssProperty(property), entry);
  }

  binding.styleProperties = next;
}

/**
 * Converts a camelCase style property name to its CSS spelling.
 * @param {string} name - The property name as written.
 * @returns {string} The hyphenated name.
 */
function toCssProperty(name) {
  return name.includes('-') ? name : name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/**
 * Attaches a declared event handler to an element.
 *
 * The string renderer re-read `data-ax-event` off the DOM and re-bound every
 * handler on every update, because a diff could have replaced the node the
 * listener was on. A compiled element is created once and never replaced, so
 * one `addEventListener` at mount is both correct and the whole cost.
 *
 * Modifiers are applied here rather than inside the handler body so the
 * compiled statement stays exactly what the author wrote. They run in the
 * documented order, the same one the string renderer's EventBinder uses: the
 * filters (`.self`, the system keys, the key) decide first, and only an
 * event that passes them is prevented, stopped and handled. Preventing before
 * the key check made `@keydown.enter.prevent` cancel every keystroke, so the
 * input could not be typed into.
 * @param {Element} element - The element carrying the handler.
 * @param {object} op - The event op, with its name and modifiers.
 * @param {function(Event): any} run - Runs the compiled handler.
 * @param {function(Element, string, Event): void|null} [onValidate] - Runs declarative validation before the handler when the component uses `data-ax-validate`.
 * @returns {function(): void|null} Cleanup for a document-level listener or a waiting handler, if the binding has either.
 */
export function attachEvent(element, op, run, onValidate = null) {
  if (!element || typeof element.addEventListener !== 'function') return null;
  const modifiers = op.m || [];
  // The whole name, because the author can listen for the same event too.
  if (element.getAttribute?.('data-avenx-bound') === [op.n, ...modifiers].join('.')) {
    compiledWriteBack.set(element, run);
  }

  const passive = modifiers.includes('passive');
  const once = modifiers.includes('once');
  const timer = createHandlerTimer(modifiers);
  let fired = false;

  // `.once` counts handler runs, so a delayed handler uses it up when it runs
  // and not when the first event arrives.
  const runTimed = (event, removeListener) => {
    timer.call(() => {
      if (once) {
        fired = true;
        removeListener();
        timer.cancel();
      }
      withActiveEvent(event, () => run(event));
    });
  };

  if (modifiers.includes('outside') || modifiers.includes('window') || modifiers.includes('document')) {
    const attach = modifiers.includes('outside') ? attachOutsideListener : attachTargetListener;
    const off = attach(element, op.n, modifiers, (event, dispose) => {
      if ((once && fired) || !matchesKeyAndSystemModifiers(modifiers, event)) return;
      if (once && !timer) {
        fired = true;
        dispose();
      }
      if (modifiers.includes('prevent') && !passive) event.preventDefault();
      if (modifiers.includes('stop')) event.stopPropagation();
      if (timer) runTimed(event, dispose);
      else withActiveEvent(event, () => run(event));
    });
    if (!timer) return off;
    return () => {
      off?.();
      timer.cancel();
    };
  }

  // Lets a child component find out what its parent listens for: a compiled
  // host keeps no `@event` attribute, and listeners cannot be read back.
  if (element.hasAttribute?.('data-avenx-comp')) (element.__axEvents ??= new Set()).add(op.n);

  const removeListener = () => element.removeEventListener?.(op.n, listener);

  const listener = (event) => {
    if (once && fired) return;

    if (modifiers.includes('self') && event.target !== event.currentTarget) return;

    if (!matchesKeyAndSystemModifiers(modifiers, event)) return;

    if (once && !timer) {
      fired = true;
      removeListener();
    }

    // Run declarative validation before `.stop` or user handlers, matching the
    // string renderer's EventBinder ordering so handlers see fresh `$validation`
    // and `.stop` does not suppress validation.
    if (onValidate && !passive) {
      onValidate(element, op.n, event);
    }

    // A passive listener may not cancel the event; calling preventDefault on
    // one is a console warning in every engine and cancels nothing.
    if (modifiers.includes('prevent') && !passive) event.preventDefault();
    if (modifiers.includes('stop')) event.stopPropagation();

    if (timer) runTimed(event, removeListener);
    else withActiveEvent(event, () => run(event));
  };

  element.addEventListener(op.n, listener, { passive });
  return timer ? timer.cancel : null;
}
