/**
 * @file computed.js
 * @description Extracts computed property declarations from component sources.
 * @module lib/compiler/parser/extract/computed
 */

import ExpressionParser from '../../expressionParser.js';

/**
 * Extracts computed properties from the component's `<computed />` tags.
 * @param {string} content - The content of the component file.
 * @param {object} [options] - Extraction options.
 * @param {ExpressionParser|null} [options.expressionParser] - Expression parser instance.
 * @returns {object} A map of property names to their expression strings.
 */
export function extractComputed(content, { expressionParser = null } = {}) {
  return (expressionParser || new ExpressionParser()).parseComputed(content);
}
