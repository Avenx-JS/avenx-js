import { findTopLevelWord, parseForHeader, readForAttributes } from './ir/headers.js';
import { IRRefusal } from './ir/nodes.js';
import { outline } from './outline.js';
import { JsParseError, parse } from './parser/js/parser.js';
import { parseAttributeRegion } from './parser/tokenizer.js';

const PUBLIC_ENV_REFERENCE =
  /^process\.env(?:\.(AVX_PUBLIC_[a-zA-Z0-9_]+)|\[\s*(['"])(AVX_PUBLIC_[a-zA-Z0-9_]+)\2\s*\])$/;

const MODULE_OPTIONS = { sourceType: 'module', allowHashBang: true };
const BODY_OPTIONS = { allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true };

/**
 * Leaves syntax reporting to the compiler stage that owns this source.
 * @param {string} source
 * @param {object} options
 * @returns {object|null}
 */
function tryParse(source, options) {
  try {
    return parse(source, options);
  } catch (error) {
    if (!(error instanceof JsParseError)) throw error;
    return null;
  }
}

/**
 * Walks JavaScript expressions with the existing parser's source offsets.
 * A template substitution is a child expression. Text in a template, a
 * string or a regexp is a literal and has no reference nodes.
 * @param {string} source - The parsed source.
 * @param {object|null} program - The parsed JavaScript.
 * @param {number} offset - Start of this source within the full source.
 * @param {Array<{start: number, end: number, name: string}>} references
 */
function collectReads(source, program, offset, references) {
  if (!program) return;
  const pending = [program];
  while (pending.length > 0) {
    const node = pending.pop();
    if (
      node.type === 'MemberExpression' &&
      node.object.type === 'MemberExpression' &&
      node.object.object.type === 'Identifier' &&
      node.object.object.name === 'process'
    ) {
      const match = PUBLIC_ENV_REFERENCE.exec(source.slice(node.start, node.end));
      if (match) {
        references.push({ start: offset + node.start, end: offset + node.end, name: match[1] || match[3] });
      }
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const entry of child) {
          if (entry?.type) pending.push(entry);
        }
      } else if (child?.type) {
        pending.push(child);
      }
    }
  }
}

/**
 * Finds the expression ranges in a mixed Avenx component or page using the
 * same markup and declaration scanners as the component outline.
 * @param {string} source
 * @param {Array<{start: number, end: number, name: string}>} references
 */
function collectComponentReads(source, references) {
  const { declarations, template } = outline(source);

  /**
   * Parses a marked expression or JavaScript body without its markup delimiters.
   * @param {number} start
   * @param {number} end
   * @param {boolean} [body]
   */
  function collect(start, end, body = false) {
    if (!Number.isInteger(start) || !Number.isInteger(end)) return;
    const fragment = source.slice(start, end);
    if (!fragment.includes('process.env')) return;
    if (body) {
      const program = tryParse(fragment, BODY_OPTIONS);
      if (program) {
        collectReads(fragment, program, start, references);
        return;
      }
    }
    const expression = `(${fragment}\n)`;
    collectReads(expression, tryParse(expression, BODY_OPTIONS), start - 1, references);
  }

  for (const state of declarations.state) collect(state.valueStart, state.valueEnd);
  for (const computed of declarations.computed) collect(computed.expressionStart, computed.expressionEnd);
  for (const action of declarations.actions) collect(action.bodyStart, action.bodyEnd, true);
  for (const resource of declarations.resources) {
    if (resource.bodyStart !== undefined) {
      collect(resource.bodyStart, resource.bodyEnd, true);
    } else {
      const handler = resource.attributes.find(({ name }) => name === 'handler' || name === ':handler');
      if (handler) collect(handler.valueStart, handler.valueEnd, true);
    }
  }

  for (const { start, end, kind, block, text } of template.expressions) {
    if (kind === 'blockHeader' && block.toLowerCase() === '@for') {
      if (!text.includes('process.env')) continue;
      let parts;
      try {
        parts = parseForHeader(text);
      } catch (error) {
        if (!(error instanceof IRRefusal)) throw error;
        continue;
      }
      const attributes = readForAttributes(text) ? parseAttributeRegion(text, 0, text.length).offsets : null;
      const listStart = text.indexOf(parts.list, attributes?.in?.valueStart ?? findTopLevelWord(text, 'in') + 2);
      collect(start + listStart, start + listStart + parts.list.length);
      if (parts.key) {
        const keyStart = text.indexOf(parts.key, attributes?.key?.valueStart ?? listStart + parts.list.length);
        collect(start + keyStart, start + keyStart + parts.key.length);
      }
    } else {
      collect(start, end, kind === 'event');
    }
  }
}

/**
 * Finds supported public environment reads in a JS module or Avenx component.
 * @param {string} source
 * @returns {Array<{start: number, end: number, name: string}>}
 */
export function publicEnvReferences(source) {
  const references = [];
  const program = tryParse(source, MODULE_OPTIONS);
  if (program) {
    collectReads(source, program, 0, references);
  } else {
    collectComponentReads(source, references);
  }
  return references.sort((a, b) => a.start - b.start);
}
