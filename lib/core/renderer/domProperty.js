/**
 * @file domProperty.js
 * @description What `.prop="expr"` does to an element, shared by the string
 * renderer and the render-program runtime so the two cannot drift.
 *
 * The element receives the value of the expression itself: an object keeps its
 * identity, and state arrives as the reactive proxy, as it does in a child
 * component's props and in an action.
 *
 * ## When a value counts as changed
 *
 * The string renderer evaluates every binding on every render, so comparing the
 * value is what keeps an element from being told about nothing. Two cases need
 * more than `===`, and {@link describe} writes down what is compared:
 *
 * - **State changed in place.** `rows.push(row)` leaves the reference alone.
 *   Each reactive object that is bound carries a version that a write to it, or
 *   to anything inside it, increases, and the same reference is assigned again
 *   when the version moved.
 * - **A literal or a filtered array.** `[a, b]` is a new object on each
 *   evaluation. It is the same value while its contents are the same.
 *
 * ## Elements that are not upgraded yet
 *
 * A property assigned before the definition runs becomes an own property that
 * hides the class's accessor. Both renderers build an element before it is in
 * the document, so that is the normal case and not only that of a late script.
 * The value is assigned at once, so an element that adopts early properties in
 * its constructor or `connectedCallback` finds it, and once the element is
 * upgraded a leftover own property is removed and the latest value assigned
 * through the accessor.
 * @module lib/core/renderer/domProperty
 */

import { ANY_KEY, depMap, popWatcher, pushWatcher, track } from '../reactive/watcher.js';
import { isReactive, toRaw } from '../reactive/proxy/identity.js';
import { AvenxErrorCodes, formatMessage } from '../runtime/AvenxError.js';
import { logger } from '../runtime/AvenxLogger.js';
import { isUrlAttribute, sanitizeUrlAttribute } from '../security/urlPolicy.js';
import { VALUE_PROPERTY_TAGS, syncControlValue } from './controlValue.js';

/**
 * Elements waiting for their definition, by tag name. An element leaves when it is
 * defined or unmounted. Exported for the tests.
 * @type {Map<string, Set<Element>>}
 */
export const waiting = new Map();

/**
 * Lists what identifies a value: its parts for a literal, and for state the object with
 * its version. Two values with equal lists are the same value. The binding is made to
 * depend on the state it finds.
 * @param {any} value - The value.
 * @param {number} [depth] - Levels of literals still looked into. The options in
 *   `[{ key: 'a' }]` are at 2, and the limit ends an object that contains itself.
 * @returns {any[]} The list.
 */
function describe(value, depth = 3) {
  if (isReactive(value)) {
    const raw = toRaw(value);
    track(raw, ANY_KEY);
    let keys = depMap.get(raw);
    if (!keys) depMap.set(raw, (keys = new Map()));
    return [value, (keys.version ??= 1)];
  }
  const kind = Array.isArray(value) ? Array : value?.constructor;
  if (!depth || (kind !== Array && kind !== Object)) return [value];
  return [kind, ...Object.keys(value).flatMap((key) => [key, ...describe(value[key], depth - 1)])];
}

/**
 * @param {Element} element - The element.
 * @returns {string} The name its definition is registered under.
 */
const definitionName = (element) => element.getAttribute('is') || element.localName;

/**
 * Assigns one property, under the policy that applies to the attribute of that name.
 * @param {Element} element - The element.
 * @param {string} name - The property name.
 * @param {any} value - The evaluated value.
 */
function assign(element, name, value) {
  // A native property converts what it is given, so it is judged as a string. A
  // custom element may well take an object as its `data` or `src`.
  const native = !element.localName.includes('-');
  if (isUrlAttribute(name) && (native || typeof value === 'string' || value instanceof URL)) {
    value = sanitizeUrlAttribute(name, String(value ?? ''));
  } else if (native && value == null && typeof element[name] === 'string') {
    value = '';
  }
  // A setter may render, and what it reads is not a dependency of this binding.
  pushWatcher(null);
  try {
    if (native && name === 'value' && VALUE_PROPERTY_TAGS.has(element.nodeName)) {
      const sync = () => syncControlValue(element, Array.isArray(value) ? value : String(value));
      sync();
      // The options of a select are rendered after it, so choose again once they exist.
      if (element.nodeName === 'SELECT') queueMicrotask(sync);
    } else {
      element[name] = value;
    }
  } finally {
    popWatcher();
  }
}

/**
 * Assigns a `.prop` binding's value when it changed.
 *
 * `undefined` leaves the element's own default alone until the binding has had a
 * value. After that it is assigned like any other value.
 * @param {Element} element - The bound element.
 * @param {string} name - The property name.
 * @param {any} value - The evaluated value.
 */
export function applyProperty(element, name, value) {
  const records = (element.__axProperties ??= new Map());
  const last = records.get(name);
  const parts = describe(value);
  const changed = (part, i) => !Object.is(part, last.parts[i]);
  if (last ? last.parts.length !== parts.length || parts.some(changed) : value !== undefined) {
    // Recorded first: a value the setter refuses is not tried again on every render.
    records.set(name, { parts, value });
    assign(element, name, value);
  }

  const tag = definitionName(element);
  const registry = globalThis.customElements;
  if (!records.size || !registry || !tag.includes('-')) return;
  const definition = registry.get(tag);
  if (definition && element instanceof definition) return;
  let elements = waiting.get(tag);
  if (!elements) {
    waiting.set(tag, (elements = new Set()));
    // Rejected for a name such as `font-face`, which can never be defined.
    registry.whenDefined(tag).then(
      () => {
        waiting.delete(tag);
        elements.forEach(settle);
      },
      () => {},
    );
  }
  elements.add(element);
}

/**
 * Assigns what the element did not adopt by itself, once more and without the own
 * properties, which would hide the class's accessors.
 * @param {Element} element - An element whose definition has run.
 */
function settle(element) {
  // Only an element in the document is upgraded by itself.
  globalThis.customElements.upgrade(element);
  for (const [name, { value }] of element.__axProperties) {
    try {
      if (Object.hasOwn(element, name) || element[name] !== value) {
        delete element[name];
        assign(element, name, value);
      }
    } catch (error) {
      logger.warn(formatMessage(AvenxErrorCodes.TEMPLATE_RENDER_ERROR, `.${name}`, error, element.localName, ''));
    }
  }
}

/**
 * Forgets an element that is being unmounted, so a later definition does not touch it.
 * @param {Element} element - The element.
 */
export function releaseProperties(element) {
  if (element.__axProperties) waiting.get(definitionName(element))?.delete(element);
}
