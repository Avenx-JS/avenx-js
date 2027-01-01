/**
 * @file refusedProperties.js
 * @description The DOM properties a `.prop` binding may not assign.
 *
 * The compiler refuses them, so a compiled template cannot contain one. The string
 * renderer asks as well, because its bindings are read from an attribute. The list is
 * kept out of the modules every application loads.
 * @module lib/core/security/refusedProperties
 */

import { EVENT_HANDLER_ATTRIBUTES } from './eventAttributes.js';

/**
 * Whether `.prop` may not bind a DOM property.
 *
 * Refused are the native handler properties, those that parse markup or replace
 * the element's content, and the names that would rewire the object itself.
 * Property names are case-sensitive: `onSelect` is a callback an element defines
 * for itself, `onselect` is the browser's handler.
 * @param {string} name - The property name.
 * @returns {boolean} True when the binding is refused.
 */
export function isRefusedProperty(name) {
  return (
    EVENT_HANDLER_ATTRIBUTES.has(name) ||
    /^(?:(?:inner|outer)(?:HTML|Text)|srcdoc|textContent|nodeValue|__proto__|constructor|prototype)$/.test(name)
  );
}
