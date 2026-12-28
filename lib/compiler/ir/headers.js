/**
 * @file headers.js
 * @description Pure parsers for directive headers and attribute values.
 *
 * Every function here takes the text a template author wrote and returns a
 * structure, or throws an {@link IRRefusal} naming why the text cannot be
 * read. None of them walks the parsed tree; the IR builder and the block
 * builders call them with the strings they have already pulled out.
 * @module lib/compiler/ir/headers
 */

import { createInterpolationRegex } from '../../core/utils/templateUtils.js';
import { IRRefusal, RefusalReason } from './nodes.js';

/**
 * Whether a string contains a template interpolation.
 * @param {string} value - The text to test.
 * @returns {boolean} True when it contains `{{ }}` or `{{{ }}}`.
 */
export function hasInterpolation(value) {
  return typeof value === 'string' && value.includes('{{');
}

/**
 * Splits text into literal and expression segments, in order.
 * @param {string} source - The source text.
 * @returns {Array<{expr: string|null, raw: boolean, value: string}>} The segments.
 */
export function splitInterpolations(source) {
  const segments = [];
  const regex = createInterpolationRegex();
  let last = 0;
  let match;

  while ((match = regex.exec(source)) !== null) {
    if (match.index > last) {
      segments.push({ expr: null, raw: false, value: source.slice(last, match.index) });
    }
    const raw = match[1] !== undefined;
    segments.push({ expr: (raw ? match[1] : match[2]).trim(), raw, value: '' });
    last = regex.lastIndex;
  }

  if (last < source.length) {
    segments.push({ expr: null, raw: false, value: source.slice(last) });
  }
  return segments;
}

/**
 * Finds the offset of a top-level occurrence of a keyword in an expression.
 *
 * "Top level" means outside quotes and outside every bracket pair, so the `in`
 * of `<@for k in Object.keys(map)>` is found and the `in` of an `x in y`
 * written inside a call's arguments is not.
 * @param {string} source - The text to scan.
 * @param {string} word - The keyword to find.
 * @returns {number} The offset, or -1.
 */
export function findTopLevelWord(source, word) {
  let quote = null;
  let depth = 0;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];

    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      if (depth > 0) depth--;
      continue;
    }
    if (depth !== 0) continue;

    if (source.startsWith(word, i)) {
      const before = i === 0 ? ' ' : source[i - 1];
      const after = source[i + word.length] === undefined ? ' ' : source[i + word.length];
      if (/\s/.test(before) && /\s/.test(after)) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * Strips a trailing `key="..."` clause from a `<@for>` header.
 * @param {string} header - The header text after the list expression.
 * @returns {{list: string, key: string|null}} The list source and the key source.
 */
export function splitListAndKey(header) {
  const match = header.match(/\skey\s*=\s*("([^"]*)"|'([^']*)')\s*$/);
  if (!match) {
    return { list: header.trim(), key: null };
  }
  const key = match[2] !== undefined ? match[2] : match[3];
  return { list: header.slice(0, match.index).trim(), key: key.trim() || null };
}

/**
 * Strips trailing `key="..."` and `transition="..."` clauses from a `<@for>` header in any order.
 * @param {string} header - The header text after the list expression.
 * @returns {{list: string, key: string|null, transition: string|null}} The list source and options.
 */
export function splitListOptions(header) {
  let rest = header;
  let key = null;
  let transition = null;
  while (true) {
    const match = rest.match(/\s(key|transition)\s*=\s*("([^"]*)"|'([^']*)')\s*$/);
    if (!match) break;
    const value = (match[3] !== undefined ? match[3] : match[4]).trim() || null;
    if (match[1] === 'key' && key === null) key = value;
    else if (match[1] === 'transition' && transition === null) transition = value;
    rest = rest.slice(0, match.index);
  }
  return { list: rest.trim(), key, transition };
}

/**
 * Parses a `<@for>` header into its parts.
 *
 * Two binding forms, both pre-existing and both preserved exactly:
 *
 * - `item in list` binds each element to `item`.
 * - `[a, b] in pairs` destructures each *element* -- which is an array -- into
 *   `a` and `b`. It does not mean `(item, index)`, however much it looks like
 *   the JavaScript it resembles.
 *
 * Either form also binds `index` implicitly, which is how the loop index has
 * always been reached. Both facts are load-bearing for existing applications,
 * so they are read out of the previous implementation rather than redesigned
 * here; changing either belongs in its own change, with its own migration.
 * @param {string} header - The raw header text.
 * @returns {{item: string|null, destructure: string[]|null, list: string, key: string|null}} The parts.
 * @throws {IRRefusal} When the header is not a loop header.
 */
export function parseForHeader(header) {
  const source = (header || '').trim();

  // The attribute spelling, `<@for item="user" in="users" key="user.id">`,
  // which api-reference/component.md and troubleshooting/errors.md both use.
  // It is the same loop as the header spelling and lowers identically; the IR
  // refused it as malformed, so every component written that way fell back to
  // the string renderer.
  const attributeForm = readForAttributes(source);
  if (attributeForm) {
    return attributeForm;
  }

  const inAt = findTopLevelWord(source, 'in');
  if (inAt === -1) {
    throw new IRRefusal(RefusalReason.MALFORMED, `<@for ${source}> has no "in" clause`);
  }

  const binding = source.slice(0, inAt).trim();
  const { list, key, transition } = splitListOptions(source.slice(inAt + 2));

  if (list === '') {
    throw new IRRefusal(RefusalReason.MALFORMED, `<@for ${source}> iterates nothing`);
  }

  const destructured = binding.match(/^\[\s*([A-Za-z_$][\w$]*)\s*(?:,\s*([A-Za-z_$][\w$]*)\s*)?\]$/);
  if (destructured) {
    const result = {
      item: null,
      destructure: destructured[2] ? [destructured[1], destructured[2]] : [destructured[1]],
      list,
      key,
    };
    if (transition) result.transition = transition;
    return result;
  }

  if (!/^[A-Za-z_$][\w$]*$/.test(binding)) {
    throw new IRRefusal(RefusalReason.MALFORMED, `<@for ${source}> does not bind a name`);
  }
  const result = { item: binding, destructure: null, list, key };
  if (transition) result.transition = transition;
  return result;
}

/**
 * Reads the attribute spelling of a loop header.
 *
 * `item="user" in="users" key="user.id"` means exactly what
 * `user in users key="user.id"` means. Only the fully-quoted form is accepted,
 * so a header that merely contains the word `in` is still read by the header
 * parser.
 * @param {string} source - The raw header text.
 * @returns {{item: string, destructure: null, list: string, key: string|null}|null}
 *   The parts, or null when this is not the attribute spelling.
 * @throws {IRRefusal} When the `item` attribute is not an identifier.
 */
export function readForAttributes(source) {
  const read = (name) => {
    const match = source.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`));
    if (!match) return null;
    return (match[2] !== undefined ? match[2] : match[3]).trim();
  };

  const item = read('item');
  const list = read('in');
  if (!item || !list) {
    return null;
  }
  if (!/^[A-Za-z_$][\w$]*$/.test(item)) {
    throw new IRRefusal(RefusalReason.MALFORMED, `<@for ${source}> does not bind a name`);
  }

  const result = { item, destructure: null, list, key: read('key') };
  const transition = read('transition');
  if (transition) result.transition = transition;
  return result;
}

/**
 * Parses an event attribute name into its event and modifiers.
 * @param {string} name - The attribute name, including the leading `@`.
 * @returns {{event: string, modifiers: string[]}} The parsed parts.
 */
export function parseEventName(name) {
  const [event, ...modifiers] = name.slice(1).split('.');
  return { event, modifiers };
}

/**
 * Reads a directive attribute's expression, with or without `{{ }}` around it.
 *
 * Both spellings are documented and both appear in the wild:
 *
 * ```html
 * <p data-ax-show="isOpen">
 * <p data-ax-style="{{ { fontWeight: bold ? '700' : '400' } }}">
 * ```
 *
 * The braces are how an author writes an object literal without it looking
 * like an attribute value, so they are stripped here rather than handed to the
 * expression parser, which would read `{{` as the start of a block.
 * @param {string} value - The attribute value as written.
 * @returns {string} The expression source.
 */
export function unwrapDirectiveValue(value) {
  const segments = splitInterpolations(value);
  if (segments.length === 1 && segments[0].expr !== null) {
    return segments[0].expr;
  }
  return value;
}

/**
 * Splits a `<@case ...>` header into top-level comma-separated expressions,
 * preserving quotes, escapes, and nested brackets.
 * @param {string} raw - Raw `<@case>` header text.
 * @returns {string[]} Trimmed non-empty case expressions.
 */
export function splitSwitchCaseValues(raw) {
  const input = String(raw ?? '').trim();
  if (!input) return [];
  const parts = [];
  let start = 0;
  let quote = null;
  let depth = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\') {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    } else if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ',' && depth === 0) {
      const part = input.slice(start, i).trim();
      if (part) parts.push(part);
      start = i + 1;
    }
  }

  const tail = input.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

/**
 * Normalizes a `<@case>` expression for duplicate detection.
 * Quotes on plain string literals are unified so `'done'` and `"done"` match.
 * @param {string} expr - Trimmed case expression.
 * @returns {string} Canonical comparison key.
 */
export function normalizeSwitchCaseKey(expr) {
  const trimmed = String(expr ?? '').trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === "'" || first === '"') && last === first) {
      const inner = trimmed.slice(1, -1).replace(/\\(.)/g, '$1');
      return `str:${inner}`;
    }
  }
  return `expr:${trimmed.replace(/\s+/g, ' ')}`;
}

/**
 * Rejects a conditional header that the tag scan cut in half.
 *
 * `<@if count > 3>` cannot be read unambiguously: the `>` that means "greater
 * than" and the `>` that means "end of tag" are the same character, and nothing
 * in the surrounding text distinguishes them. Bracket depth rescues
 * `<@for x in xs.filter(a => a.n > 1)>` because the comparison is inside a call;
 * a bare comparison has nothing to hide behind.
 *
 * So the compiler does not guess. A header that was truncated leaves the rest
 * of the expression as the first text node of the branch body -- `" 3>"` above
 * -- and that shape is what this detects. The author gets the parenthesised
 * form, which the scanner reads correctly, rather than a condition that
 * silently tests the wrong thing.
 * @param {object} node - The parsed directive node.
 * @param {string} test - The header text as scanned.
 * @returns {void}
 * @throws {IRRefusal} When the header was cut at a comparison.
 */
export function assertHeaderNotTruncated(node, test) {
  const first = (node.children || [])[0];
  if (!first || first.type !== 'text') return;

  // A leftover fragment reaches the next `>` without opening an element first.
  const leftover = first.content.match(/^([^<]*?)>/);
  if (!leftover) return;

  const tail = leftover[1].trim();
  if (tail === '') return;

  throw new IRRefusal(
    RefusalReason.MALFORMED,
    `<${node.tagName} ${test}> was cut at a ">" -- write it as ` +
      `<${node.tagName} (${test} > ${tail})> so the comparison is inside brackets`,
  );
}
