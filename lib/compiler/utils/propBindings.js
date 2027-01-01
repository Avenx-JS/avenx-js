/**
 * @file propBindings.js
 * @description Reads the `.prop="expr"` attribute syntax.
 *
 * Everything in the compiler and the tooling that has to recognise a property
 * binding, or to know which property and which expression it names, asks here.
 * @module lib/compiler/utils/propBindings
 */

import { decodeEntities } from '../codegen/collect.js';

/**
 * Whether an attribute is a property binding.
 *
 * A dot in front of a letter has no other meaning on an element: a modifier's dot
 * follows a name (`@click.stop`), and `.5` belongs to an expression in a block header.
 * @param {string} name - The attribute name as written.
 * @returns {boolean} True for `.rows`, `.rowData` and `.row-data`.
 */
export function isPropBinding(name) {
  return /^\.[A-Za-z_$]/.test(name);
}

/**
 * The DOM property a binding names.
 *
 * The template keeps the case of an attribute name, so `.rowData` is `rowData`.
 * No DOM property has a hyphen, so `.row-data` is read as the kebab-case spelling
 * of the same name.
 * @param {string} name - The attribute name as written.
 * @returns {string} The property name.
 */
export function propertyName(name) {
  return name.slice(1).replace(/-([a-z0-9])/g, (match, letter) => letter.toUpperCase());
}

/**
 * The attribute the string renderer reads an element's property bindings from.
 *
 * An HTML parser lower-cases attribute names, so the property names travel in the value.
 * @type {string}
 */
export const DOM_PROPS_ATTRIBUTE = 'data-ax-dom-props';

/**
 * Moves an element's property bindings into {@link DOM_PROPS_ATTRIBUTE}.
 * @param {Object<string, string>} attrs - The element's attributes, changed in place.
 */
export function foldPropBindings(attrs) {
  const bindings = {};
  for (const name of Object.keys(attrs)) {
    if (!isPropBinding(name)) continue;
    // In a `<@for>` body `}}` is already escaped for the row's own render.
    const source = attrs[name].replace(/\{%+/g, '{{').replace(/%+\}/g, '}}');
    bindings[propertyName(name)] = decodeEntities(source).trim();
    delete attrs[name];
  }
  const entries = Object.entries(bindings);
  if (entries.length === 0) return;
  // Braces are written as escapes, so the end of a nested object literal is never
  // taken for an interpolation. The JSON is markup once more, so `&` is one too.
  const text = (value) => JSON.stringify(value).replace(/[{}&]/g, (char) => `\\u00${char.charCodeAt(0).toString(16)}`);
  attrs[DOM_PROPS_ATTRIBUTE] = `{${entries.map(([name, expr]) => `${text(name)}:${text(expr)}`).join(',')}}`;
}
