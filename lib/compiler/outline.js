/**
 * @file outline.js
 * @description Declarations, template structure and style blocks of one Avenx source, with ranges.
 *
 * This is what an editor needs for go to definition, references, rename,
 * document symbols, folding and hover. It reads the text it is given and
 * nothing else, and it never throws: half-typed source yields everything that
 * could be read, plus `problems` for what could not.
 *
 * Every offset is a 0-based UTF-16 offset into the source passed in, and every
 * range is half-open, `[start, end)`, so `source.slice(start, end)` is the
 * text the range describes.
 *
 * Nothing here is a second parser:
 * - declarations come from `scanTags`, the scan `parseDeclarations` uses for
 *   the compiler, so the outline and the build agree on what is declared;
 * - the template is the file with its declarations blanked out
 *   (`maskDeclarations`), which keeps every offset an offset into the file,
 *   read by `tokenizeMarkup`, the lexer every template pass shares.
 * @module lib/compiler/outline
 */

import { maskDeclarations } from './atlas/source.js';
import { DECLARATION_TAGS, readStateValue } from './parser/declarations.js';
import { scanTags } from './parser/tokenizer.js';
import { DEFAULT_VOID_TAGS } from './parser/htmlTree.js';
import { interpolationEnd, tokenizeMarkup } from '../core/utils/markupLexer.js';
import { isPropBinding } from './utils/propBindings.js';

const VOID_TAGS = new Set(DEFAULT_VOID_TAGS);
const IF_ARMS = new Set(['@elseif', '@elif', '@else']);
const HEADER_BLOCKS = new Set(['@if', '@elseif', '@elif', '@for']);
const NON_EXPRESSION_DIRECTIVES = new Set(['data-ax-link', 'data-ax-ref', 'data-ax-validate']);
const IDENTIFIER = /[A-Za-z_$][\w$]*/g;

/**
 * The kind of a file, from its name.
 * @param {string|undefined} filePath - The file path.
 * @returns {('component'|'page'|'componentCss'|'pageCss')} The kind.
 */
function kindOf(filePath) {
  const name = String(filePath || '').toLowerCase();
  if (name.endsWith('.page.css')) return 'pageCss';
  if (name.endsWith('.css')) return 'componentCss';
  if (name.endsWith('.page.js')) return 'page';
  return 'component';
}

/**
 * The range of `text` inside `[start, end)` with surrounding whitespace removed.
 * @param {string} source - The source.
 * @param {number} start - Range start.
 * @param {number} end - Range end.
 * @returns {{text: string, start: number, end: number}} The trimmed range.
 */
function trimmed(source, start, end) {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(source[s])) s++;
  while (e > s && /\s/.test(source[e - 1])) e--;
  return { text: source.slice(s, e), start: s, end: e };
}

/**
 * Where an attribute's value is, as the declaration scanner recorded it.
 * @param {string} source - The source.
 * @param {{start: number, end: number, valueStart: number}} offset - From `attrOffsets`.
 * @returns {{valueStart: number, valueEnd: number}|null} The value range, or null when valueless.
 */
function valueRange(source, offset) {
  if (!offset || offset.valueStart >= offset.end) return null;
  const quote = source[offset.valueStart - 1];
  const quoted = (quote === '"' || quote === "'") && source[offset.end - 1] === quote && offset.end - 1 >= offset.valueStart;
  return { valueStart: offset.valueStart, valueEnd: quoted ? offset.end - 1 : offset.end };
}

/**
 * A declaration attribute's own range and its name's.
 * @param {string} name - The attribute name as written.
 * @param {{start: number, end: number}} offset - From `attrOffsets`.
 * @returns {{start: number, end: number, nameStart: number, nameEnd: number}} The ranges.
 */
function attributeRanges(name, offset) {
  return { start: offset.start, end: offset.end, nameStart: offset.start, nameEnd: offset.start + name.length };
}

/**
 * Where a declaration ends: past its body, or past a `</state>`-style close
 * tag written right after an attribute-only declaration.
 * @param {string} source - The source.
 * @param {object} tag - A scanned tag.
 * @returns {number} The exclusive end.
 */
function declarationEnd(source, tag) {
  if (tag.unterminated) return source.length;
  if (tag.selfClosing || tag.body !== null) return tag.end;
  const close = new RegExp(`^[^<]*</${tag.name}\\s*>`, 'i').exec(source.slice(tag.end));
  return close ? tag.end + close[0].length : tag.end;
}

/**
 * The identifiers written in `[start, end)`, with their offsets.
 * @param {string} source - The source.
 * @param {number} start - Range start.
 * @param {number} end - Range end.
 * @returns {Array<{name: string, start: number, end: number}>} The identifiers.
 */
function identifiersIn(source, start, end) {
  const text = source.slice(start, end).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|<!--[\s\S]*?-->/g, (c) => ' '.repeat(c.length));
  const found = [];
  for (const match of text.matchAll(IDENTIFIER)) {
    found.push({ name: match[0], start: start + match.index, end: start + match.index + match[0].length });
  }
  return found;
}

/**
 * Reads the declarations.
 * @param {string} source - The component source.
 * @param {object[]} problems - Collects what could not be read.
 * @returns {{declarations: object, tags: object[]}} The declarations, and the scanned tags.
 */
function readDeclarations(source, problems) {
  const declarations = { state: [], computed: [], actions: [], resources: [], contract: null, provide: [], inject: [] };
  const tags = scanTags(source, DECLARATION_TAGS);
  let stateTags = 0;

  const named = (tag, attr = 'name') => {
    const key = tag.attrs[attr] !== undefined ? attr : tag.attrs[`:${attr}`] !== undefined ? `:${attr}` : null;
    const value = key ? valueRange(source, tag.attrOffsets[key]) : null;
    const name = key ? String(tag.attrs[key]).trim() : '';
    if (!value || !name) {
      problems.push({ message: `<${tag.name}> has no ${attr}`, start: tag.start, end: tag.openEnd });
      return null;
    }
    const lead = tag.attrs[key].length - tag.attrs[key].trimStart().length;
    return { name, nameStart: value.valueStart + lead, nameEnd: value.valueStart + lead + name.length };
  };

  for (const tag of tags) {
    const start = tag.start;
    const end = declarationEnd(source, tag);
    if (tag.unterminated) {
      problems.push({ message: `<${tag.name}> is never closed with </${tag.name}>`, start, end: tag.openEnd });
    }

    switch (tag.lowerName) {
      case 'state': {
        stateTags += 1;
        if (stateTags > 1) {
          // Only the first <state> declares keys (AVX_W28), as in the compiler.
          problems.push({ message: 'Only the first <state> tag declares state', start, end: tag.openEnd });
          break;
        }
        for (const [name, offset] of Object.entries(tag.attrOffsets)) {
          const value = valueRange(source, offset);
          declarations.state.push({
            name,
            value: readStateValue(tag.attrs[name]).value,
            valueText: value ? source.slice(value.valueStart, value.valueEnd) : null,
            ...attributeRanges(name, offset),
            ...(value || {}),
          });
        }
        break;
      }
      case 'computed': {
        const id = named(tag);
        if (!id) break;
        const value = valueRange(source, tag.attrOffsets.value);
        const expression = value ? trimmed(source, value.valueStart, value.valueEnd) : null;
        declarations.computed.push({
          name: id.name,
          expression: expression ? expression.text : null,
          expressionStart: expression ? expression.start : null,
          expressionEnd: expression ? expression.end : null,
          start,
          end,
          nameStart: id.nameStart,
          nameEnd: id.nameEnd,
        });
        break;
      }
      case 'action': {
        const id = named(tag);
        if (!id) break;
        const atomic =
          tag.attrs.atomic !== undefined &&
          (tag.valueless.has('atomic') || tag.attrs.atomic === '' || tag.attrs.atomic === 'true');
        const bodyStart = tag.bodyStart >= 0 ? tag.bodyStart : tag.openEnd;
        declarations.actions.push({
          name: id.name,
          modifiers: { atomic, ...(tag.attrs.onConflict !== undefined ? { onConflict: tag.attrs.onConflict } : {}) },
          params: [],
          bodyStart,
          bodyEnd: tag.body !== null ? bodyStart + tag.body.length : tag.unterminated ? source.length : bodyStart,
          start,
          end,
          nameStart: id.nameStart,
          nameEnd: id.nameEnd,
        });
        break;
      }
      case 'resource': {
        const id = named(tag);
        if (!id) break;
        const attributes = Object.entries(tag.attrOffsets).map(([name, offset]) => ({
          name,
          value: tag.valueless.has(name) ? null : tag.attrs[name],
          ...attributeRanges(name, offset),
          ...(valueRange(source, offset) || {}),
        }));
        const resource = { name: id.name, attributes, start, end, nameStart: id.nameStart, nameEnd: id.nameEnd };
        if (tag.body !== null) {
          resource.bodyStart = tag.bodyStart;
          resource.bodyEnd = tag.bodyStart + tag.body.length;
        }
        declarations.resources.push(resource);
        break;
      }
      case 'contract':
      case '@contract': {
        const contracts = Object.entries(tag.attrOffsets).map(([name, offset]) => ({ name, ...attributeRanges(name, offset) }));
        if (declarations.contract) {
          declarations.contract.contracts.push(...contracts);
        } else {
          declarations.contract = { start, end, contracts };
        }
        break;
      }
      case 'provide':
      case 'inject': {
        const list = declarations[tag.lowerName];
        const seen = new Set(list.map((entry) => entry.name));
        const add = (entry) => {
          if (entry.name === 'keys' || seen.has(entry.name)) return;
          seen.add(entry.name);
          list.push(entry);
        };
        for (const [name, offset] of Object.entries(tag.attrOffsets)) {
          const value = valueRange(source, offset);
          if (name === 'keys' || name === ':keys') {
            if (value) identifiersIn(source, value.valueStart, value.valueEnd).forEach(add);
          } else if (tag.lowerName === 'inject' && value && !tag.valueless.has(name)) {
            add({ name, from: String(tag.attrs[name]).replace(/['"]/g, '').trim(), ...attributeRanges(name, offset) });
          } else {
            add({ name, start: offset.start, end: offset.start + name.length });
          }
        }
        if (tag.body !== null) identifiersIn(source, tag.bodyStart, tag.bodyStart + tag.body.length).forEach(add);
        break;
      }
      default:
        break;
    }
  }
  return { declarations, tags };
}

/**
 * Collects the expressions inside a template attribute value.
 * @param {string} source - The source.
 * @param {object} attr - A lexer attribute.
 * @param {object[]} expressions - Collects expressions.
 */
function interpolationsIn(source, attr, expressions) {
  for (let i = attr.valueStart; i < attr.valueEnd; i++) {
    if (source[i] !== '{') continue;
    const end = interpolationEnd(source, i);
    if (end === -1 || end > attr.valueEnd) continue;
    pushInterpolation(source, i, end, expressions);
    i = end - 1;
  }
}

/**
 * Records one `{{ }}`, `{{{ }}}` or `{% %}` expression.
 * @param {string} source - The source.
 * @param {number} start - Offset of the opening brace.
 * @param {number} end - Offset just past the closing brace.
 * @param {object[]} expressions - Collects expressions.
 */
function pushInterpolation(source, start, end, expressions) {
  let open = 2;
  let kind = 'interpolation';
  if (source[start + 1] === '%') {
    kind = 'percentInterpolation';
    while (source[start + open] === '%') open++;
  } else if (source[start + 2] === '{') {
    kind = 'rawInterpolation';
    open = 3;
  }
  // The closing delimiter is as long as the opening one: `}}`, `}}}`, `%%}`.
  const inner = trimmed(source, start + open, end - open);
  expressions.push({ kind, text: inner.text, start: inner.start, end: inner.end, outerStart: start, outerEnd: end });
}

/**
 * The expression kind of a template attribute, or null when its value is not an expression.
 * @param {string} tagName - The tag the attribute is on.
 * @param {string} name - The attribute name.
 * @returns {string|null} The kind.
 */
function attributeExpressionKind(tagName, name) {
  const lower = name.toLowerCase();
  if (lower === '@css') return null;
  if (name.startsWith('@')) return 'event';
  if (tagName.toLowerCase() === '@defer' && (lower === 'when' || lower === ':when')) return 'deferTrigger';
  if (name.startsWith(':') || isPropBinding(name) || lower.startsWith('data-props-')) return 'binding';
  if (lower.startsWith('data-ax-') && !NON_EXPRESSION_DIRECTIVES.has(lower)) return 'directive';
  return null;
}

/**
 * Reads the template: elements, component tags and `<@…>` blocks as a tree,
 * and every expression in it.
 * @param {string} masked - The source with declarations blanked (same length); its structure is read.
 * @param {string} source - The source itself; text (values, expressions) is read from it.
 * @param {object[]} problems - Collects what could not be read.
 * @returns {object} The template outline.
 */
function readTemplate(masked, source, problems) {
  const first = masked.search(/\S/);
  if (first === -1) return { start: 0, end: 0, nodes: [], expressions: [] };
  let last = masked.length;
  while (last > first && /\s/.test(masked[last - 1])) last--;

  const nodes = [];
  const expressions = [];
  /** @type {object[]} */
  const stack = [];
  const childrenOf = () => (stack.length > 0 ? stack[stack.length - 1].children : nodes);
  const unclosed = (node, at) => {
    node.end = Math.max(node.openEnd, at);
    problems.push({ message: `<${node.name}> is never closed`, start: node.start, end: node.openEnd });
  };

  for (const token of tokenizeMarkup(masked)) {
    if (token.type === 'interpolation') {
      pushInterpolation(source, token.start, token.end, expressions);
      continue;
    }
    if (token.type === 'comment' && token.unterminated) {
      problems.push({ message: 'Comment is never closed with -->', start: token.start, end: token.start + 4 });
      continue;
    }

    if (token.type === 'close') {
      if (token.unterminated) {
        problems.push({ message: `</${token.name}> is never closed with ">"`, start: token.start, end: token.end });
      }
      const lower = token.name.toLowerCase();
      // `</@if>` closes the whole chain, arms included.
      if (lower === '@if' && stack.length > 0 && IF_ARMS.has(stack[stack.length - 1].name.toLowerCase())) {
        const arm = stack.pop();
        arm.end = token.start;
      }
      let match = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name.toLowerCase() === lower) {
          match = i;
          break;
        }
      }
      if (match === -1) {
        problems.push({ message: `</${token.name}> has no matching open tag`, start: token.start, end: token.end });
        continue;
      }
      while (stack.length - 1 > match) unclosed(stack.pop(), token.start);
      const node = stack.pop();
      node.end = token.end;
      node.closeStart = token.start;
      node.closeEnd = token.end;
      continue;
    }

    if (token.type !== 'open') continue;

    const lower = token.name.toLowerCase();
    const kind = token.directive ? 'block' : /^[A-Z]/.test(token.name) ? 'component' : 'element';
    const node = {
      kind,
      name: token.name,
      start: token.start,
      end: token.end,
      nameStart: token.start + 1,
      nameEnd: token.nameEnd,
      openEnd: token.end,
      selfClosing: Boolean(token.selfClosing),
      attributes: [],
      children: [],
    };

    if (HEADER_BLOCKS.has(lower)) {
      const header = trimmed(source, token.nameEnd, token.attrEnd);
      if (header.text) {
        node.header = header;
        expressions.push({ kind: 'blockHeader', text: header.text, start: header.start, end: header.end, block: token.name });
      }
    } else {
      for (const attr of token.attrs || []) {
        const entry = { name: attr.name, start: attr.start, end: attr.end, nameStart: attr.start, nameEnd: attr.nameEnd };
        if (attr.value !== null && attr.valueStart !== undefined) {
          entry.value = source.slice(attr.valueStart, attr.valueEnd);
          entry.valueStart = attr.valueStart;
          entry.valueEnd = attr.valueEnd;
          const exprKind = attributeExpressionKind(token.name, attr.name);
          if (attr.name.startsWith(':[') && attr.name.endsWith(']')) {
            const nameExpr = trimmed(source, attr.start + 2, attr.nameEnd - 1);
            expressions.push({ kind: 'dynamicAttributeName', text: nameExpr.text, start: nameExpr.start, end: nameExpr.end });
            const value = trimmed(source, attr.valueStart, attr.valueEnd);
            if (value.text) expressions.push({ kind: 'dynamicAttributeValue', text: value.text, start: value.start, end: value.end });
          } else if (exprKind && !entry.value.includes('{{')) {
            const value = trimmed(source, attr.valueStart, attr.valueEnd);
            if (value.text) expressions.push({ kind: exprKind, text: value.text, start: value.start, end: value.end, attribute: attr.name });
          } else {
            interpolationsIn(source, attr, expressions);
          }
        } else if (interpolationEnd(source, attr.start) === attr.end) {
          // The lexer represents `<div {{ attributeName }}>` as a valueless
          // attribute whose exact range is the interpolation.
          pushInterpolation(source, attr.start, attr.end, expressions);
        }
        node.attributes.push(entry);
      }
    }

    if (token.unterminated) {
      problems.push({ message: `<${token.name}> is never closed with ">"`, start: token.start, end: token.nameEnd });
    }

    // An <@elseif>/<@else> ends the arm before it and belongs to the <@if>.
    if (IF_ARMS.has(lower)) {
      if (stack.length > 0 && IF_ARMS.has(stack[stack.length - 1].name.toLowerCase())) {
        stack.pop().end = token.start;
      }
      if (stack.length === 0 || stack[stack.length - 1].name.toLowerCase() !== '@if') {
        problems.push({ message: `<${token.name}> outside an <@if>`, start: token.start, end: token.nameEnd });
      }
    }

    childrenOf().push(node);
    const isVoid = kind === 'element' && VOID_TAGS.has(lower);
    if (!token.selfClosing && !token.unterminated && !isVoid) stack.push(node);
  }

  while (stack.length > 0) unclosed(stack.pop(), last);

  expressions.sort((a, b) => a.start - b.start);
  return { start: first, end: last, nodes, expressions };
}

/**
 * Finds the end of a CSS rule body, skipping strings and comments.
 * @param {string} source - The source.
 * @param {number} open - Offset of the `{`.
 * @param {number} limit - Do not look past this offset.
 * @returns {number} Offset of the matching `}`, or -1.
 */
function closingBrace(source, open, limit) {
  let depth = 0;
  for (let i = open; i < limit; i++) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end === -1 || end >= limit) return -1;
      i = end + 1;
    } else if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < limit && source[j] !== ch) j += source[j] === '\\' ? 2 : 1;
      i = j;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Reads `<@css>` and `<@global>` blocks, and the named style blocks inside `<@css>`.
 * @param {string} source - A stylesheet's source.
 * @param {object[]} problems - Collects what could not be read.
 * @returns {object[]} The style blocks.
 */
function readStyles(source, problems) {
  const styles = [];
  const uncommented = source.replace(/\/\*[\s\S]*?\*\//g, (c) => ' '.repeat(c.length));
  const opener = /<@(css|global)\s*>/gi;
  let match;
  while ((match = opener.exec(source)) !== null) {
    const kind = match[1].toLowerCase() === 'css' ? 'css' : 'global';
    const bodyStart = match.index + match[0].length;
    const close = new RegExp(`<\\/\\s?@${match[1]}\\s*>`, 'i').exec(source.slice(bodyStart));
    const bodyEnd = close ? bodyStart + close.index : source.length;
    const end = close ? bodyEnd + close[0].length : source.length;
    if (!close) {
      problems.push({ message: `<@${kind}> is never closed with </@${kind}>`, start: match.index, end: bodyStart });
    }
    styles.push({ kind, name: null, start: match.index, end, bodyStart, bodyEnd });

    if (kind === 'css') {
      // Named blocks: `card { … }` at the top level of the <@css> body.
      let cursor = bodyStart;
      while (cursor < bodyEnd) {
        // Searched in the comment-free copy (same offsets), so a brace in a
        // comment is not a block.
        const brace = uncommented.indexOf('{', cursor);
        if (brace === -1 || brace >= bodyEnd) break;
        const head = trimmed(uncommented, cursor, brace);
        const closeAt = closingBrace(uncommented, brace, bodyEnd);
        if (/^[A-Za-z_][\w-]*$/.test(head.text)) {
          styles.push({
            kind: 'block',
            name: head.text,
            start: head.start,
            end: closeAt === -1 ? bodyEnd : closeAt + 1,
            nameStart: head.start,
            nameEnd: head.end,
            bodyStart: brace + 1,
            bodyEnd: closeAt === -1 ? bodyEnd : closeAt,
          });
        }
        if (closeAt === -1) {
          problems.push({ message: `Style block "${head.text}" is never closed with }`, start: head.start, end: brace + 1 });
          break;
        }
        cursor = closeAt + 1;
      }
    }
    opener.lastIndex = end;
  }
  return styles;
}

/**
 * Reads what a component offers its callers -- the props it reads, the events
 * it emits and the slots it renders -- and attaches it to the contract.
 *
 * The `<contract>` tag holds compiler contracts (`static`, `pure`, …); the
 * interface is read from the code, because Avenx has no prop or event
 * declaration: `props.name` in an expression or action body is a prop,
 * `$emit('name')` is an event, and `<slot>` / `<slot name="…">` is a slot.
 * Each name is reported once, at its first occurrence.
 * @param {string} source - The component source.
 * @param {object} declarations - The declarations read so far.
 * @param {object} template - The template outline.
 * @returns {object|null} The contract, or null when there is nothing to report.
 */
function readInterface(source, declarations, template) {
  const regions = [
    ...template.expressions.map((e) => [e.start, e.end]),
    ...declarations.actions.map((a) => [a.bodyStart, a.bodyEnd]),
    ...declarations.computed.filter((c) => c.expressionStart !== null).map((c) => [c.expressionStart, c.expressionEnd]),
  ];
  const props = new Map();
  const events = new Map();
  for (const [start, end] of regions) {
    const text = source.slice(start, end);
    for (const match of text.matchAll(/(?<![\w$.])props\s*\.\s*([A-Za-z_$][\w$]*)/g)) {
      const at = start + match.index + match[0].length - match[1].length;
      if (!props.has(match[1])) props.set(match[1], { name: match[1], start: at, end: at + match[1].length });
    }
    for (const match of text.matchAll(/\$emit\s*\(\s*(['"`])([^'"`]+)\1/g)) {
      const at = start + match.index + match[0].length - match[2].length - 1;
      if (!events.has(match[2])) events.set(match[2], { name: match[2], start: at, end: at + match[2].length });
    }
  }

  const slots = [];
  const walk = (nodes) => {
    for (const node of nodes) {
      if (node.kind === 'element' && node.name.toLowerCase() === 'slot') {
        const nameAttr = node.attributes.find((attr) => attr.name === 'name' && attr.value !== undefined);
        slots.push({ name: nameAttr ? nameAttr.value : 'default', start: node.start, end: node.end });
      }
      walk(node.children);
    }
  };
  walk(template.nodes);

  const tag = declarations.contract;
  if (!tag && props.size === 0 && events.size === 0 && slots.length === 0) return null;
  return {
    start: tag ? tag.start : null,
    end: tag ? tag.end : null,
    contracts: tag ? tag.contracts : [],
    props: [...props.values()],
    events: [...events.values()],
    slots,
  };
}

/**
 * Reads only the declarations of a component, with ranges: the cheap part of
 * {@link outline}, for callers that do not need the template.
 * @param {string} source - The component source.
 * @returns {{declarations: object, problems: object[]}} The declarations.
 */
export function outlineDeclarations(source) {
  const problems = [];
  if (typeof source !== 'string') return { declarations: readDeclarations('', problems).declarations, problems };
  try {
    return { declarations: readDeclarations(source, problems).declarations, problems };
  } catch (error) {
    problems.push({ message: `Declarations could not be read: ${error.message}`, start: 0, end: 0 });
    return { declarations: readDeclarations('', []).declarations, problems };
  }
}

/**
 * Reads the declarations, template structure and style blocks of one Avenx
 * source, with ranges. Reads nothing from disk and never throws.
 * @param {string} source - The text, as the editor has it.
 * @param {object} [options] - Options.
 * @param {string} [options.filePath] - The file's path; only its name is used, to tell the kind.
 * @param {('component'|'page'|'componentCss'|'pageCss')} [options.kind] - The kind; overrides the file name.
 * @returns {object} The outline. See `lib/core/tooling/index.d.ts`.
 */
export function outline(source, options = {}) {
  const text = typeof source === 'string' ? source : '';
  const kind = (options && options.kind) || kindOf(options && options.filePath);
  const problems = [];
  const result = {
    kind,
    declarations: { state: [], computed: [], actions: [], resources: [], contract: null, provide: [], inject: [] },
    template: { start: 0, end: 0, nodes: [], expressions: [] },
    styles: [],
    problems,
  };
  if (typeof source !== 'string') {
    problems.push({ message: 'The source is not a string', start: 0, end: 0 });
    return result;
  }

  if (kind === 'componentCss' || kind === 'pageCss') {
    try {
      result.styles = readStyles(text, problems);
    } catch (error) {
      problems.push({ message: `Style blocks could not be read: ${error.message}`, start: 0, end: 0 });
    }
    return result;
  }

  let tags = [];
  try {
    const read = readDeclarations(text, problems);
    result.declarations = read.declarations;
    tags = read.tags;
  } catch (error) {
    problems.push({ message: `Declarations could not be read: ${error.message}`, start: 0, end: 0 });
  }

  try {
    let masked = maskDeclarations(text);
    // Blank exactly what the compiler lifts out, too: maskDeclarations works
    // from patterns, and an unclosed <action> swallows the rest of the file.
    for (const tag of tags) {
      const end = declarationEnd(text, tag);
      masked = masked.slice(0, tag.start) + masked.slice(tag.start, end).replace(/[^\n]/g, ' ') + masked.slice(end);
    }
    result.template = readTemplate(masked, text, problems);
  } catch (error) {
    problems.push({ message: `The template could not be read: ${error.message}`, start: 0, end: 0 });
  }

  try {
    result.declarations.contract = readInterface(text, result.declarations, result.template);
  } catch (error) {
    problems.push({ message: `The component interface could not be read: ${error.message}`, start: 0, end: 0 });
  }

  return result;
}

export default outline;
