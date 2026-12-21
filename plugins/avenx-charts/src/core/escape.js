/**
 * HTML escaping for values interpolated into chart markup
 * @module plugins/avenx-charts/src/core/escape
 */

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Escapes a value so it can be placed in SVG or HTML text or attribute values.
 * @param {unknown} value - The value to escape.
 * @returns {string} Escaped string.
 */
export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ENTITIES[ch]);
}
