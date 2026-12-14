/**
 * @file bindDirectives.js
 * @description Expands two-way `data-ax-bind` bindings on form controls and editable text.
 *
 * The rewrite itself lives in `core/utils/templateUtils.js`, because the
 * runtime's string renderer applies the same expansion to templates it renders
 * without the compiler. This module is the compiler's entry point to it, so the
 * pass sits beside the other desugaring passes and the pipeline index can name
 * it.
 */
import { processBindDirectives as expandBindDirectives } from '../../../core/utils/templateUtils.js';

/**
 * Converts data-ax-bind to a control or text binding and an event listener.
 * @param {string} template - The template string.
 * @returns {string} The processed template.
 */
export function processBindDirectives(template) {
  return expandBindDirectives(template);
}
