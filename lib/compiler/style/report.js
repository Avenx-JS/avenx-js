import path from 'path';
import { AvenxErrorCodes } from '../../core/runtime/AvenxError.js';

/**
 * Builds the `AVX_W49` diagnostic for a `@css` directive naming an unknown block.
 * @param {string} componentName - The component name, for the message.
 * @param {string} blockName - The missing block name.
 * @param {string} desPath - The stylesheet path.
 * @param {object} token - The directive token in the template.
 * @param {string} snippet - Source slice for the token.
 * @returns {{severity: string, code: string, args: string[], offset: number, snippet: string}}
 *   The diagnostic record.
 */
export function unknownStyleBlockDiagnostic(componentName, blockName, desPath, token, snippet) {
  const where = desPath ? ` (${path.basename(desPath)})` : '';
  return {
    severity: 'warning',
    code: AvenxErrorCodes.COMPILER_UNKNOWN_STYLE_BLOCK,
    args: [componentName, blockName, where],
    offset: token.start,
    snippet,
  };
}

/**
 * Builds the `AVX_W55` diagnostic for style blocks the template never names,
 * or `null` when every declared block was referenced.
 *
 * Reported once per component with every unused name, rather than once per
 * block, with a negative offset since the location is in the stylesheet.
 * @param {object} blocks - Declared style blocks by name.
 * @param {Set<string>} used - Block names the template referenced.
 * @param {string} componentName - The component name, for the message.
 * @param {string} desPath - The stylesheet path.
 * @returns {{severity: string, code: string, args: string[], offset: number, snippet: string}|null}
 *   The diagnostic record, or `null` when none are unused.
 */
export function unusedStyleBlocksDiagnostic(blocks, used, componentName, desPath) {
  if (!blocks || typeof blocks !== 'object') return null;

  const unused = Object.keys(blocks).filter((name) => !name.startsWith('_') && !used.has(name) && blocks[name]);
  if (unused.length === 0) return null;

  const where = desPath ? path.basename(desPath) : 'the component stylesheet';
  return {
    severity: 'warning',
    code: AvenxErrorCodes.COMPILER_UNUSED_STYLE_BLOCK,
    args: [componentName || 'this component', unused.map((name) => `"${name}"`).join(', '), where],
    offset: -1,
    snippet: '',
  };
}

/**
 * Builds the `AVX_W92` diagnostic for a scoped selector in a used style block
 * that no element carrying that block can match.
 * @param {string} componentName - The component name, for the message.
 * @param {string} blockName - The style block the rule is nested in.
 * @param {string} selector - The selector named by the rule.
 * @param {string} desPath - The stylesheet path.
 * @param {number} [line] - One-based line of the selector in the stylesheet.
 * @returns {{severity: string, code: string, args: string[], offset: number, snippet: string}}
 *   The diagnostic record, located at the stylesheet, so there is no offset.
 */
export function unmatchedNestedClassDiagnostic(componentName, blockName, selector, desPath, line = 1) {
  const where = desPath ? path.basename(desPath) : 'the component stylesheet';
  return {
    severity: 'warning',
    code: AvenxErrorCodes.COMPILER_UNMATCHED_NESTED_CLASS,
    args: [componentName || 'this component', selector, blockName, where, String(line)],
    offset: -1,
    snippet: '',
  };
}

/**
 * Filters compiled CSS rules to keep only those targeting the placeholder class.
 * @param {string} compiledCss - The compiled CSS.
 * @param {string} placeholder - The placeholder class name.
 * @returns {string} The filtered rules with placeholder replaced by parent selector `&`.
 */
export function filterScopedRules(compiledCss, placeholder) {
  const rules = [];
  let current = '';
  let depth = 0;
  for (let i = 0; i < compiledCss.length; i++) {
    const char = compiledCss[i];
    current += char;
    if (char === '{') {
      depth++;
    } else if (char === '}') {
      depth--;
      if (depth === 0) {
        rules.push(current.trim());
        current = '';
      }
    }
  }
  return rules
    .filter((rule) => rule.includes(placeholder))
    .map((rule) => rule.replaceAll(`.${placeholder}`, '&'))
    .join('\n');
}
