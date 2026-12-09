/**
 * @file scan.js
 * @description Source-scanning and specifier helpers for compiler module emitters.
 * @module lib/compiler/modules/scan
 */

import path from 'path';

/**
 * Characters that can legally precede a regular-expression literal.
 * @type {Set<string>}
 */
const PUNCTUATORS_BEFORE_REGEX = new Set([
  '(',
  ',',
  '=',
  ':',
  '[',
  '!',
  '&',
  '|',
  '?',
  '{',
  '}',
  ';',
  '+',
  '-',
  '*',
  '%',
  '^',
  '~',
  '<',
  '>',
]);

/**
 * Keywords after which a `/` begins a regular-expression literal rather than division.
 * @type {Set<string>}
 */
const KEYWORDS_BEFORE_REGEX = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
]);

/**
 * Decides whether a `/` at `index` opens a regular-expression literal.
 * @param {string} source - The full source text.
 * @param {number} index - Offset of the `/`.
 * @returns {boolean} True when a regex literal starts here.
 */
function regexAllowedAfter(source, index) {
  let i = index - 1;
  while (i >= 0 && /\s/.test(source[i])) {
    i -= 1;
  }
  if (i < 0) return true;

  const ch = source[i];
  if (PUNCTUATORS_BEFORE_REGEX.has(ch)) return true;

  if (/[\w$]/.test(ch)) {
    let start = i;
    while (start >= 0 && /[\w$]/.test(source[start])) {
      start -= 1;
    }
    return KEYWORDS_BEFORE_REGEX.has(source.slice(start + 1, i + 1));
  }

  return false;
}

/**
 * Advances past a single- or double-quoted string literal starting at `start`.
 * @param {string} source - The source text.
 * @param {number} start - Index of the opening quote.
 * @param {string} quote - The quote character (`'` or `"`).
 * @returns {number} Index immediately after the closing quote, or -1 if unterminated.
 */
function skipQuotedString(source, start, quote) {
  let i = start + 1;
  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2;
      continue;
    }
    if (source[i] === quote) return i + 1;
    i += 1;
  }
  return -1;
}

/**
 * Advances past a regular-expression literal starting at `start`.
 * @param {string} source - The source text.
 * @param {number} start - Index of the opening `/`.
 * @returns {number} Index immediately after the closing `/` and flags.
 */
function skipRegexLiteral(source, start) {
  let i = start + 1;
  let inClass = false;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '\n' || ch === '\r') return start + 1;
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) {
      i += 1;
      while (i < source.length && /[a-z]/i.test(source[i])) {
        i += 1;
      }
      return i;
    }
    i += 1;
  }
  return start + 1;
}

/**
 * Advances past a template literal starting at `start`, including nested `${...}` holes.
 * @param {string} source - The source text.
 * @param {number} start - Index of the opening backtick.
 * @returns {number} Index immediately after the closing backtick, or -1 if unterminated.
 */
function skipTemplateLiteral(source, start) {
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') return i + 1;
    if (ch === '$' && source[i + 1] === '{') {
      const close = findClosingDelimiter(source, i + 1, '}');
      if (close === -1) return -1;
      i = close + 1;
      continue;
    }
    i += 1;
  }
  return -1;
}

/**
 * Skips a non-code token (comment, string, template literal, or regex literal) at `i`.
 * @param {string} source - The source text.
 * @param {number} i - Current offset.
 * @returns {number} Next offset to inspect, `i` if not non-code, or -1 if unterminated.
 */
function skipNonCode(source, i) {
  const ch = source[i];
  if (ch === '/' && source[i + 1] === '/') {
    const end = source.indexOf('\n', i + 2);
    return end === -1 ? -1 : end + 1;
  }
  if (ch === '/' && source[i + 1] === '*') {
    const end = source.indexOf('*/', i + 2);
    return end === -1 ? -1 : end + 2;
  }
  if (ch === '"' || ch === "'") {
    return skipQuotedString(source, i, ch);
  }
  if (ch === '`') {
    return skipTemplateLiteral(source, i);
  }
  if (ch === '/' && regexAllowedAfter(source, i)) {
    return skipRegexLiteral(source, i);
  }
  return i;
}

/**
 * Finds the delimiter that closes the opening bracket at `openIndex`.
 * @param {string} source - The source text.
 * @param {number} openIndex - Index of the opening bracket.
 * @param {string} closeChar - Expected closing delimiter (`)` or `}`).
 * @returns {number} Index of the matching closing delimiter, or -1.
 */
function findClosingDelimiter(source, openIndex, closeChar) {
  if (openIndex < 0) return -1;
  let depth = 0;
  let i = openIndex;
  while (i < source.length) {
    const next = skipNonCode(source, i);
    if (next === -1) return -1;
    if (next !== i) {
      i = next;
      continue;
    }
    const ch = source[i];
    if (ch === '(' || ch === '{' || ch === '[') {
      depth += 1;
    } else if (ch === ')' || ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 0) return ch === closeChar ? i : -1;
    }
    i += 1;
  }
  return -1;
}

/**
 * Turns an absolute path into a specifier a generated module can carry.
 *
 * Absolute POSIX-style paths, because the resolver treats them as paths rather
 * than package names and Windows separators would read as escape sequences
 * inside the generated string literal.
 * @param {string} target - Absolute path to the module.
 * @returns {string} A specifier safe to embed.
 */
export function pathSpecifier(target) {
  return JSON.stringify(target.split(path.sep).join('/'));
}

/**
 * Extracts the import declarations from a source file, in order.
 *
 * Used to carry a component's own imports into its generated module. The
 * scanner-based module reader is not used here because this runs on Avenx
 * template source, which is not JavaScript: an `import` line is the one
 * JavaScript-shaped construct allowed at the top of a `.component.js`, and it
 * is read as such.
 * @param {string} source - The component or page source.
 * @returns {string[]} The import statements, as written.
 */
export function collectImportStatements(source) {
  const statements = [];
  const pattern = /^[ \t]*import\s+(?:[\s\S]*?\s+from\s+)?['"][^'"]*['"];?[ \t]*$/gm;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    statements.push(match[0].trim());
  }
  return statements;
}

/**
 * Finds the parenthesis that closes the one at `openIndex`, skipping over
 * string literals, template literals, comments, and regex literals. Returns -1 when it is not closed.
 * @param {string} source - The source text.
 * @param {number} openIndex - Index of the opening `(`.
 * @returns {number} Index of the matching `)`, or -1.
 */
export function findClosingParen(source, openIndex) {
  return findClosingDelimiter(source, openIndex, ')');
}

/**
 * Finds the brace that closes the `{` at `openIndex`, skipping over string
 * literals, template literals, comments, and regex literals. Returns -1 when it is not closed.
 * @param {string} source - The source text.
 * @param {number} openIndex - Index of the opening `{`.
 * @returns {number} Index of the matching `}`, or -1.
 */
export function findClosingBrace(source, openIndex) {
  return findClosingDelimiter(source, openIndex, '}');
}

/**
 * Splits text on top-level commas, skipping commas inside strings, template
 * literals, comments, regex literals, and nested brackets.
 * @param {string} text - The text to split.
 * @returns {string[]} The entries, in order.
 */
export function splitTopLevelEntries(text) {
  const entries = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const next = skipNonCode(text, i);
    if (next === -1) break;
    if (next !== i) {
      i = next;
      continue;
    }
    const ch = text[i];
    if (ch === '(' || ch === '{' || ch === '[') {
      depth += 1;
    } else if (ch === ')' || ch === '}' || ch === ']') {
      depth -= 1;
    } else if (ch === ',' && depth === 0) {
      entries.push(text.slice(start, i));
      start = i + 1;
    }
    i += 1;
  }
  entries.push(text.slice(start));
  return entries;
}
