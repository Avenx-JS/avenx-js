/**
 * @file state.js
 * @description Extracts initial state declarations from component sources.
 * @module lib/compiler/parser/extract/state
 */

import path from 'path';
import ExpressionParser from '../../expressionParser.js';
import { loadAvenxConfig } from '../projectConfig.js';

/**
 * The component class name a file compiles to: `user-profile.component.js`
 * becomes `UserProfile`.
 * @param {string} filePath - The component or page path.
 * @returns {string} The class name.
 */
export function classNameFromPath(filePath) {
  return path
    .basename(filePath)
    .replace(/\.(component|page)?\.(js|html|avx)$/i, '')
    .split(/[-_]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

/**
 * Extracts the initial state from the component's `<state />` tags.
 * @param {string} content - The content of the component file.
 * @param {string} [filePath] - The component file path.
 * @param {object|null} [config] - Explicit per-call project configuration override.
 * @param {object} [options] - Parser configuration and collaborators.
 * @param {object|null} [options.config] - Parser-level project configuration fallback.
 * @param {ExpressionParser|null} [options.expressionParser] - Expression parser instance.
 * @returns {object} The extracted state object.
 */
export function extractState(
  content,
  filePath = '',
  config = null,
  { config: parserConfig = null, expressionParser = null } = {},
) {
  const activeConfig = config || parserConfig || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null);
  const parser = expressionParser || new ExpressionParser(activeConfig);
  return parser.parseState(content, activeConfig, {
    name: filePath ? classNameFromPath(filePath) : undefined,
    filePath,
  });
}
