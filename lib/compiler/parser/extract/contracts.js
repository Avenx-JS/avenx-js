/**
 * @file contracts.js
 * @description Extracts declared compiler contracts from component sources.
 * @module lib/compiler/parser/extract/contracts
 */

import ExpressionParser from '../../expressionParser.js';

/**
 * Extracts compiler contracts from the component's `<contract />` tags.
 * @param {string} content - The content of the component file.
 * @param {object} [options] - Extraction options.
 * @param {ExpressionParser|null} [options.expressionParser] - Expression parser instance.
 * @returns {Set<string>} The set of declared contracts.
 */
export function extractContracts(content, { expressionParser = null } = {}) {
  return (expressionParser || new ExpressionParser()).parseContracts(content);
}
