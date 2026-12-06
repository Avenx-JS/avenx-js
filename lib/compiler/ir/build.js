/**
 * @file build.js
 * @description Builds the template IR from template source.
 *
 * This runs on the template as the developer wrote it -- after declarations and
 * imports are removed and scoped-CSS classes are applied, but *before* any
 * directive rewriting. That ordering is the whole point: reading `<@for item in
 * items>` directly is what lets the compiler record that it is a loop over
 * `items` binding `item`, instead of rewriting it into a `<template>` element
 * and asking the runtime to work that out again.
 *
 * ## What it refuses
 *
 * A construct the IR does not model yet aborts the build of that template with
 * a {@link IRRefusal} naming the construct. The caller keeps the legacy path
 * for that component and the build reports it. There is no partial IR, for the
 * same reason there is no partial render program: two descriptions of one
 * template disagree eventually, and the disagreement is unattributable.
 * @module lib/compiler/ir/build
 */

import { parseHTML } from '../parser/htmlTree.js';
import { parseDeferTriggers } from '../utils/deferTriggers.js';
import { createInterpolationRegex } from '../../core/utils/templateUtils.js';
import { isBooleanAttribute, RESERVED_DIRECTIVE_NAMES } from '../../core/renderer/constants.js';
import {
  BindingKind,
  IRKind,
  IRRefusal,
  RefusalReason,
  comment,
  component,
  conditional,
  element,
  errorBoundary,
  fragment,
  deferred,
  interpolation,
  iteration,
  slot,
  suspense,
  text,
  virtualList,
} from './nodes.js';

/**
 * Directive tags the IR does not model yet, mapped to the reason reported.
 * @type {Map<string, string>}
 */
const UNMODELLED_TAGS = new Map([
  // Inert template contents live in template.content, outside the node tree
  // used to resolve a render program's binding markers.
  ['template', RefusalReason.TEMPLATE],
  ['@deadlock', RefusalReason.DEADLOCK],
  ['resource', RefusalReason.RESOURCE],
  ['routerview', RefusalReason.ROUTER_VIEW],
]);

/**
 * Attributes whose presence means the element needs machinery the IR does not
 * model, mapped to the reason reported.
 * @type {Array<string[]>}
 */
const UNMODELLED_ATTRS = [
  ['data-ax-validate', RefusalReason.VALIDATION],
  ['data-ax-router-view', RefusalReason.ROUTER_VIEW],
  ['data-ax-dyn-attrs', RefusalReason.DYNAMIC_ATTR],
  ['data-avenx-comp-dynamic', RefusalReason.DYNAMIC_COMPONENT],
];

/**
 * Directive attributes that become bindings rather than markup.
 * @type {Map<string, string>}
 */
const DIRECTIVE_BINDINGS = new Map([
  ['data-ax-show', BindingKind.SHOW],
  ['data-ax-class', BindingKind.CLASS],
  ['data-ax-html', BindingKind.HTML],
  ['data-ax-style', BindingKind.STYLE],
]);

/**
 * Whether a string contains a template interpolation.
 * @param {string} value - The text to test.
 * @returns {boolean} True when it contains `{{ }}` or `{{{ }}}`.
 */
function hasInterpolation(value) {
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
function findTopLevelWord(source, word) {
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
function splitListAndKey(header) {
  const match = header.match(/\skey\s*=\s*("([^"]*)"|'([^']*)')\s*$/);
  if (!match) {
    return { list: header.trim(), key: null };
  }
  const key = match[2] !== undefined ? match[2] : match[3];
  return { list: header.slice(0, match.index).trim(), key: key.trim() || null };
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
  const { list, key } = splitListAndKey(source.slice(inAt + 2));

  if (list === '') {
    throw new IRRefusal(RefusalReason.MALFORMED, `<@for ${source}> iterates nothing`);
  }

  const destructured = binding.match(/^\[\s*([A-Za-z_$][\w$]*)\s*(?:,\s*([A-Za-z_$][\w$]*)\s*)?\]$/);
  if (destructured) {
    return {
      item: null,
      destructure: destructured[2] ? [destructured[1], destructured[2]] : [destructured[1]],
      list,
      key,
    };
  }

  if (!/^[A-Za-z_$][\w$]*$/.test(binding)) {
    throw new IRRefusal(RefusalReason.MALFORMED, `<@for ${source}> does not bind a name`);
  }
  return { item: binding, destructure: null, list, key };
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
 */
function readForAttributes(source) {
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

  return { item, destructure: null, list, key: read('key') };
}

/**
 * Parses an event attribute name into its event and modifiers.
 * @param {string} name - The attribute name, including the leading `@`.
 * @returns {{event: string, modifiers: string[]}} The parsed parts.
 */
function parseEventName(name) {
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
function unwrapDirectiveValue(value) {
  const segments = splitInterpolations(value);
  if (segments.length === 1 && segments[0].expr !== null) {
    return segments[0].expr;
  }
  return value;
}

/**
 * Builds an element's bindings and events from its attribute map.
 * @param {object} node - The parsed HTML node.
 * @param {Function|null} [getLoc] - Location resolver.
 * @returns {{attrs: object, bindings: object[], events: object[]}} The element parts.
 * @throws {IRRefusal} When an attribute needs machinery the IR does not model.
 */
function buildAttributes(node, getLoc = null) {
  const source = node.attrs || {};
  const attrs = {};
  const bindings = [];
  const events = [];

  for (const [name, reason] of UNMODELLED_ATTRS) {
    if (source[name] !== undefined) {
      throw new IRRefusal(reason, `<${node.tagName} ${name}>`);
    }
  }

  for (const [name, value] of Object.entries(source)) {
    if (name === 'data-ax-static' || name === 'data-ax-transition') continue;

    if (name.startsWith('@')) {
      const { event, modifiers } = parseEventName(name);
      events.push({ event, modifiers, expr: value });
      continue;
    }

    // `:prop="expr"` binds a value; `:[expr]="v"` binds an attribute *name*,
    // which has no fixed attribute for a program to address.
    if (name.startsWith(':')) {
      if (name.includes('[')) {
        throw new IRRefusal(RefusalReason.DYNAMIC_ATTR, `<${node.tagName} ${name}>`);
      }
      const binding = { type: BindingKind.ATTR, name: name.slice(1), expr: value };
      if (getLoc) binding.loc = getLoc(value, 'attr');
      bindings.push(binding);
      continue;
    }

    if (hasInterpolation(name)) {
      throw new IRRefusal(RefusalReason.DYNAMIC_ATTR, `<${node.tagName}> interpolated attribute name`);
    }

    const directive = DIRECTIVE_BINDINGS.get(name);
    if (directive) {
      const expr = unwrapDirectiveValue(value);
      const binding = { type: directive, name, expr };
      if (getLoc) binding.loc = getLoc(expr, directive);
      bindings.push(binding);
      continue;
    }

    if (name.startsWith('data-ax-')) {
      const [directiveName, ...modifiers] = name.slice(8).split('.');
      if (directiveName && !RESERVED_DIRECTIVE_NAMES.has(directiveName)) {
        const expr = unwrapDirectiveValue(value);
        const binding = { type: BindingKind.CUSTOM, name: directiveName, modifiers, expr };
        if (getLoc) binding.loc = getLoc(expr, 'directive');
        // Which directives exist is only known at runtime, so an attribute no
        // directive claims has to reach the DOM as the string renderer leaves
        // it: a plain value in the skeleton, an interpolated one written by the
        // op. The op removes or skips it when a registered directive claims it.
        if (hasInterpolation(value)) binding.attr = name;
        else attrs[name] = value;
        bindings.push(binding);
        continue;
      }
    }

    if (!hasInterpolation(value)) {
      attrs[name] = value;
      continue;
    }

    const segments = splitInterpolations(value);
    if (segments.length === 1 && segments[0].expr !== null) {
      // One whole expression, so the value keeps its type: a boolean attribute
      // can be toggled and null can remove the attribute, neither of which
      // survives concatenation into a string.
      const binding = {
        type: isBooleanAttribute(name) ? BindingKind.BOOL : BindingKind.ATTR,
        name,
        expr: segments[0].expr,
      };
      if (getLoc) binding.loc = getLoc(segments[0].expr, 'interpolation');
      bindings.push(binding);
    } else {
      bindings.push({
        type: BindingKind.ATTR_PARTS,
        name,
        parts: segments.map((segment) => {
          if (segment.expr === null) return segment.value;
          const loc = getLoc ? getLoc(segment.expr, 'interpolation') : null;
          return loc ? { expr: segment.expr, loc } : { expr: segment.expr };
        }),
      });
    }
  }

  return { attrs, bindings, events };
}

/**
 * The attribute prefix that names a prop on a child component.
 * @type {string}
 */
const DATA_PROPS_PREFIX = 'data-props-';

/**
 * Builds the props of a child component from its attribute map.
 * @param {object} node - The parsed HTML node.
 * @returns {object[]} Prop descriptors.
 */
function buildProps(node) {
  const props = [];
  for (const [name, value] of Object.entries(node.attrs || {})) {
    if (name === 'data-ax-transition') continue;
    if (name.startsWith('@')) {
      props.push({ name, kind: 'event', expr: value });
      continue;
    }

    // `data-props-<name>="<expression>"` is the prop form the templates guide
    // and both migration guides document, and the one the string renderer has
    // always implemented (see AvenxPage#mountChildComponents, which strips the
    // prefix and evaluates the value). The compiled path never learned it, so
    // the attribute fell through to the static branch below: the prop arrived
    // named `data-props-user` instead of `user`, carrying the *source text*
    // instead of the value. Both halves were wrong, silently -- the child read
    // `props.user` and got undefined, with a clean build and an empty console.
    const dataProp = name.startsWith(DATA_PROPS_PREFIX) ? name.slice(DATA_PROPS_PREFIX.length) : null;
    if (dataProp) {
      if (value === null || String(value).trim() === '') {
        // An empty attribute has no expression to evaluate. Passing the empty
        // string is what the attribute says, and is better than compiling a
        // syntax error.
        props.push({ name: dataProp, kind: 'static', value: '' });
      } else if (hasInterpolation(value)) {
        // Mixing the two prop forms -- `data-props-x="{{ y }}"` -- is an easy
        // mistake and the intent is unambiguous, so it is read the way the
        // plain attribute form reads it rather than refused.
        pushInterpolated(props, dataProp, value);
      } else {
        props.push({ name: dataProp, kind: 'bound', expr: value });
      }
      continue;
    }

    const bound = name.startsWith(':');
    const propName = bound ? name.slice(1) : name;
    if (bound) {
      props.push({ name: propName, kind: 'bound', expr: value });
    } else if (hasInterpolation(value)) {
      pushInterpolated(props, propName, value);
    } else {
      props.push({ name: propName, kind: 'static', value });
    }
  }
  return props;
}

/**
 * Records a prop whose attribute value contains interpolations.
 *
 * One interpolation and nothing else is a bound expression; anything mixed with
 * surrounding text is assembled from parts.
 * @param {object[]} props - The prop list being built.
 * @param {string} propName - The prop's name on the child.
 * @param {string} value - The attribute value as written.
 * @returns {void}
 */
function pushInterpolated(props, propName, value) {
  const segments = splitInterpolations(value);
  if (segments.length === 1 && segments[0].expr !== null) {
    props.push({ name: propName, kind: 'bound', expr: segments[0].expr });
    return;
  }
  props.push({
    name: propName,
    kind: 'parts',
    parts: segments.map((s) => (s.expr === null ? s.value : { expr: s.expr })),
  });
}

/**
 * Whether a tag name refers to a child component rather than an element.
 * @param {string} tag - The tag name as written.
 * @returns {boolean} True for a PascalCase reference.
 */
function isComponentTag(tag) {
  return /^[A-Z][A-Za-z0-9_]*$/.test(tag);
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
 * @throws {IRRefusal} When the header was cut at a comparison.
 */
function assertHeaderNotTruncated(node, test) {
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

/**
 * Collects an `<@if>` chain starting at `index`, consuming its continuations.
 * @param {object[]} siblings - The sibling list being walked.
 * @param {number} index - Index of the `<@if>` node.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @param {Function|null} [getLoc] - Location resolver.
 * @returns {{node: object, next: number}} The conditional node and the index to resume at.
 */
function buildConditional(siblings, index, buildChildren, getLoc = null) {
  const branches = [];
  let i = index;
  let sawElse = false;

  while (i < siblings.length) {
    const node = siblings[i];

    // Whitespace between `</@if>` and `<@elseif>` is formatting, not content.
    // Breaking the chain on it would make an author's indentation decide
    // whether their `<@else>` belongs to the `<@if>` above it.
    if (node && node.type === 'text' && node.content.trim() === '' && branches.length > 0) {
      const following = siblings[i + 1];
      const followingTag = following && following.type === 'element' ? (following.tagName || '').toLowerCase() : '';
      if (followingTag === '@elseif' || followingTag === '@elif' || followingTag === '@else') {
        i++;
        continue;
      }
      break;
    }

    if (!node || node.type !== 'element') break;
    const tag = (node.tagName || '').toLowerCase();

    if (tag === '@if' && i !== index) break;

    if (tag === '@if' || tag === '@elseif' || tag === '@elif') {
      if (sawElse) {
        throw new IRRefusal(RefusalReason.MALFORMED, `<${node.tagName}> follows <@else>`);
      }
      const test = (node.rawAttrs || '').trim();
      if (test === '') {
        throw new IRRefusal(RefusalReason.MALFORMED, `<${node.tagName}> has no condition`);
      }
      assertHeaderNotTruncated(node, test);
      const branch = { test, body: fragment(buildChildren(node.children || [])) };
      if (getLoc) {
        const loc = getLoc(test, 'if');
        if (loc) branch.loc = loc;
      }
      branches.push(branch);
      i++;
      continue;
    }

    if (tag === '@else') {
      if (sawElse) {
        throw new IRRefusal(RefusalReason.MALFORMED, 'two <@else> branches in one chain');
      }
      sawElse = true;
      branches.push({ test: null, body: fragment(buildChildren(node.children || [])) });
      i++;
      continue;
    }

    break;
  }

  return { node: conditional(branches), next: i };
}

/**
 * Builds an iteration node from a `<@for>` element.
 * @param {object} node - The parsed `<@for>` node.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @param {Function|null} [getLoc] - Location resolver.
 * @returns {object} The iteration node.
 */
function buildIteration(node, buildChildren, getLoc = null) {
  const parts = parseForHeader(node.rawAttrs);

  const body = [];
  let empty = null;
  for (const child of node.children || []) {
    if (child.type === 'element' && (child.tagName || '').toLowerCase() === '@empty') {
      if (empty) {
        throw new IRRefusal(RefusalReason.MALFORMED, 'two <@empty> blocks in one <@for>');
      }
      empty = fragment(buildChildren(child.children || []));
      continue;
    }
    body.push(child);
  }

  const iterParts = {
    list: parts.list,
    item: parts.item,
    destructure: parts.destructure,
    key: parts.key,
    body: fragment(buildChildren(body)),
    empty,
  };
  if (getLoc && parts.list) {
    const loc = getLoc(parts.list, 'for');
    if (loc) iterParts.loc = loc;
  }

  return iteration(iterParts);
}

/**
 * Builds a deferred block from a `<@defer>` element.
 *
 * `<@placeholder>` is a sibling of the deferred content rather than a wrapper
 * around it, so it is separated out here the same way `<@empty>` is separated
 * from a loop body.
 * @param {object} node - The parsed `<@defer>` node.
 * @param {string} when - The resolved trigger.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @param {Function|null} [getLoc] - Location resolver.
 * @returns {object} The defer node.
 */
function buildDefer(node, when, buildChildren, getLoc = null) {
  const triggers = parseDeferTriggers(when);
  const body = [];
  let placeholder = null;

  for (const child of node.children || []) {
    const tag = child.type === 'element' ? (child.tagName || '').toLowerCase() : '';
    // `<@loading>` is the spelling core-concepts/defer.md documents; the string
    // renderer has always accepted both, and the IR refusing one sent every
    // template written that way to the fallback renderer. `<@placeholder>`
    // wins when a template somehow carries both, which is the order the
    // previous implementation resolved them in.
    if (tag === '@placeholder' || tag === '@loading') {
      const block = fragment(buildChildren(child.children || []));
      if (placeholder && tag === '@placeholder') {
        throw new IRRefusal(RefusalReason.MALFORMED, 'two <@placeholder> blocks in one <@defer>');
      }
      if (!placeholder || tag === '@placeholder') {
        placeholder = block;
      }
      continue;
    }
    body.push(child);
  }

  let loc = null;
  if (getLoc && when && when !== 'idle') {
    loc = getLoc(when, 'defer');
  }

  return deferred(triggers && triggers.length > 1 ? triggers : when, fragment(buildChildren(body)), placeholder, loc);
}

/**
 * Separates a boundary directive's direct `<@fallback>` child from its body.
 * @param {object} node - The parsed `<@suspense>` or `<@errorBoundary>` node.
 * @param {string} directiveName - Directive tag label for error messages.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @returns {{body: object, fallback: object|null, fallbackNode: object|null}}
 */
function splitBoundaryFallback(node, directiveName, buildChildren) {
  const body = [];
  let fallback = null;
  let fallbackNode = null;

  for (const child of node.children || []) {
    const tag = child.type === 'element' ? (child.tagName || '').toLowerCase() : '';
    if (tag === '@fallback') {
      if (fallback) {
        throw new IRRefusal(RefusalReason.MALFORMED, `two <@fallback> blocks in one <${directiveName}>`);
      }
      fallbackNode = child;
      fallback = fragment(buildChildren(child.children || []));
      continue;
    }
    body.push(child);
  }

  return { body: fragment(buildChildren(body)), fallback, fallbackNode };
}

/**
 * Builds a suspense boundary from a `<@suspense>` element.
 * @param {object} node - The parsed `<@suspense>` node.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @returns {object} The suspense IR node.
 */
function buildSuspense(node, buildChildren) {
  const { body, fallback } = splitBoundaryFallback(node, '@suspense', buildChildren);
  return suspense(body, fallback);
}

/**
 * Builds an error boundary from an `<@errorBoundary>` element.
 * @param {object} node - The parsed `<@errorBoundary>` node.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @returns {object} The error boundary IR node.
 */
function buildErrorBoundary(node, buildChildren) {
  const { body, fallback, fallbackNode } = splitBoundaryFallback(node, '@errorBoundary', buildChildren);
  let errorAs = 'error';
  const rawAs =
    fallbackNode && fallbackNode.attrs && typeof fallbackNode.attrs.as === 'string' ? fallbackNode.attrs.as.trim() : '';
  if (rawAs) {
    if (!/^[A-Za-z_$][\w$]*$/.test(rawAs)) {
      throw new IRRefusal(RefusalReason.MALFORMED, `<@fallback as="${rawAs}"> is not a valid identifier`);
    }
    errorAs = rawAs;
  }
  return errorBoundary(body, fallback, errorAs);
}

/**
 * Removes leading and trailing whitespace-only HTML text nodes.
 * @param {object[]} nodes - Parsed HTML sibling nodes.
 * @returns {object[]} Trimmed sibling list.
 */
function trimEdgeWhitespaceHtml(nodes) {
  let start = 0;
  let end = nodes.length;
  while (start < end && nodes[start] && nodes[start].type === 'text' && nodes[start].content.trim() === '') {
    start++;
  }
  while (end > start && nodes[end - 1] && nodes[end - 1].type === 'text' && nodes[end - 1].content.trim() === '') {
    end--;
  }
  return nodes.slice(start, end);
}

/**
 * Removes leading and trailing whitespace-only IR text nodes.
 * @param {object[]} nodes - Built IR sibling nodes.
 * @returns {object[]} Trimmed IR node list.
 */
function trimEdgeWhitespaceIR(nodes) {
  let start = 0;
  let end = nodes.length;
  while (start < end && nodes[start] && nodes[start].kind === IRKind.TEXT && nodes[start].value.trim() === '') {
    start++;
  }
  while (end > start && nodes[end - 1] && nodes[end - 1].kind === IRKind.TEXT && nodes[end - 1].value.trim() === '') {
    end--;
  }
  return nodes.slice(start, end);
}

/**
 * Builds a `<VirtualList>` node, separating host attributes, props, events, and row block.
 * @param {object} node - The parsed `<VirtualList>` HTML node.
 * @param {object|null} transition - Optional transition descriptor.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @param {Function|null} [getLoc] - Location resolver.
 * @returns {object} The virtual list IR node.
 */
function buildVirtualList(node, transition, buildChildren, getLoc = null) {
  const source = node.attrs || {};
  const hostAttrs = {};
  const propAttrs = {};

  for (const [name, value] of Object.entries(source)) {
    if (name === 'data-ax-static' || name === 'data-ax-transition') continue;

    if (UNMODELLED_ATTRS.some(([unmodelled]) => unmodelled === name)) {
      hostAttrs[name] = value;
      continue;
    }

    if (name.startsWith(':') && name.includes('[')) {
      throw new IRRefusal(RefusalReason.DYNAMIC_ATTR, `<${node.tagName} ${name}>`);
    }
    if (hasInterpolation(name)) {
      throw new IRRefusal(RefusalReason.DYNAMIC_ATTR, `<${node.tagName}> interpolated attribute name`);
    }

    const isHostAttr =
      name === 'class' ||
      name === 'id' ||
      name === 'style' ||
      name.startsWith('@') ||
      name.startsWith('data-ax-') ||
      (name.startsWith('data-') && !name.startsWith('data-props-'));

    if (isHostAttr) {
      hostAttrs[name] = value;
    } else {
      propAttrs[name] = value;
    }
  }

  const { attrs, bindings, events } = buildAttributes({ ...node, attrs: hostAttrs }, getLoc);
  const hasDynamicStyle =
    source[':style'] !== undefined ||
    bindings.some(
      (b) =>
        b.type === BindingKind.STYLE ||
        ((b.type === BindingKind.ATTR || b.type === BindingKind.ATTR_PARTS) && b.name === 'style'),
    );

  if (attrs.style !== undefined) {
    if (!/\bheight\s*:/i.test(attrs.style)) {
      const trimmed = attrs.style.trim();
      attrs.style =
        trimmed === ''
          ? 'height: 100%;'
          : trimmed.endsWith(';')
            ? `${attrs.style} height: 100%;`
            : `${attrs.style}; height: 100%;`;
    }
  } else if (!hasDynamicStyle) {
    attrs.style = 'height: 100%;';
  }

  const props = buildProps({ ...node, attrs: propAttrs });

  const rawChildren = node.children || [];
  const templateChild = rawChildren.find(
    (child) =>
      child.type === 'element' &&
      (child.tagName || '').toLowerCase() === 'template' &&
      (!child.attrs || child.attrs['data-slot-props'] === undefined),
  );

  let itemVar = 'item';
  let rawRowNodes;
  if (templateChild) {
    const rawAs =
      templateChild.attrs && typeof templateChild.attrs['data-ax-as'] === 'string'
        ? templateChild.attrs['data-ax-as'].trim()
        : '';
    if (rawAs) {
      if (!/^[A-Za-z_$][\w$]*$/.test(rawAs)) {
        throw new IRRefusal(RefusalReason.MALFORMED, `<template data-ax-as="${rawAs}"> is not a valid identifier`);
      }
      itemVar = rawAs;
    }
    rawRowNodes = trimEdgeWhitespaceHtml(templateChild.children || []);
  } else {
    rawRowNodes = trimEdgeWhitespaceHtml(rawChildren);
  }

  const builtRowNodes = trimEdgeWhitespaceIR(buildChildren(rawRowNodes));
  let body = null;
  if (builtRowNodes.length === 1 && builtRowNodes[0].kind === IRKind.ELEMENT) {
    body = fragment(builtRowNodes);
  } else if (builtRowNodes.length > 0) {
    body = fragment([element('div', { children: builtRowNodes })]);
  }

  return virtualList({
    props,
    attrs,
    bindings,
    events,
    transition,
    itemVar,
    body,
  });
}

/**
 * Parses a `<transition>` wrapper's `name` or `:name` attribute into a transition descriptor.
 * @param {object} node - The parsed `<transition>` HTML node.
 * @returns {{name?: string, expr?: string}} The transition descriptor.
 */
function parseTransitionTag(node) {
  const attrs = node.attrs || {};
  if (attrs[':name'] !== undefined) {
    const expr = String(attrs[':name']).trim();
    return expr ? { expr } : { name: 'ax' };
  }
  if (attrs['name'] !== undefined) {
    const raw = String(attrs['name']);
    if (!raw.trim()) return { name: 'ax' };
    if (hasInterpolation(raw)) {
      const segments = splitInterpolations(raw);
      if (segments.length === 1 && segments[0].expr !== null) {
        return { expr: segments[0].expr };
      }
    }
    return { name: raw };
  }
  return { name: 'ax' };
}

/**
 * Parses a `data-ax-transition` attribute value into a transition descriptor.
 * @param {string} raw - The attribute value.
 * @returns {{name?: string, expr?: string, fallback?: string}} The transition descriptor.
 */
function parseTransitionAttr(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { name: 'ax' };
  }
  const value = String(raw).trim();
  if (hasInterpolation(value)) {
    const segments = splitInterpolations(value);
    if (segments.length === 1 && segments[0].expr !== null) {
      return { expr: segments[0].expr };
    }
  }
  return { expr: value, fallback: value };
}

/**
 * Builds the IR for a template.
 * @param {string} template - The template source, before directive rewriting.
 * @param {object} [options] - Build options.
 * @param {string[]} [options.voidTags] - Project-specific void tag names.
 * @param {object} [options.exprLocations] - Source location metadata for expressions.
 * @returns {{ir: object|null, refusal: {reason: string, detail: string}|null}}
 *   The root fragment, or the reason the template could not be represented.
 */
export function buildTemplateIR(template, options = {}) {
  if (typeof template !== 'string' || template.trim() === '') {
    return { ir: null, refusal: { reason: RefusalReason.MALFORMED, detail: 'empty template' } };
  }

  const voidTags = options.voidTags || [];
  const exprLocations = options.exprLocations || null;
  const occurrences = Object.create(null);

  /**
   * Resolves the source location for an expression by type and occurrence.
   * @param {string} expr - Expression string.
   * @param {string} type - Location type.
   * @returns {object|null}
   */
  function getLoc(expr, type) {
    if (!exprLocations || typeof expr !== 'string') return null;
    const trimmed = expr.trim();
    if (!trimmed) return null;
    const key = `${type}:${trimmed}`;
    const occ = (occurrences[key] = (occurrences[key] || 0) + 1) - 1;
    return exprLocations.findLocation ? exprLocations.findLocation(trimmed, occ, type) : null;
  }

  let parsed;
  try {
    parsed = parseHTML(template, voidTags);
  } catch (error) {
    return {
      ir: null,
      refusal: { reason: RefusalReason.MALFORMED, detail: `template did not parse: ${error.message}` },
    };
  }

  /**
   * Builds IR for a sibling list.
   * @param {object[]} siblings - Parsed sibling nodes.
   * @returns {object[]} IR nodes.
   */
  function buildChildren(siblings) {
    const out = [];

    for (let i = 0; i < siblings.length; i++) {
      const node = siblings[i];

      if (node.type === 'text') {
        for (const segment of splitInterpolations(node.content)) {
          if (segment.expr === null) {
            if (segment.value !== '') out.push(text(segment.value));
          } else {
            const loc = getLoc(segment.expr, 'interpolation');
            out.push(interpolation(segment.expr, segment.raw, loc));
          }
        }
        continue;
      }

      if (node.type === 'comment') {
        if (hasInterpolation(node.content)) {
          throw new IRRefusal(RefusalReason.UNKNOWN_DIRECTIVE, 'an interpolation inside an HTML comment');
        }
        out.push(comment(node.content));
        continue;
      }

      const tag = (node.tagName || '').toLowerCase();

      // `<template slot="name">` is the Vue-style spelling of the documented
      // `<element slot="name">` slot assignment (the form the Vue and Svelte
      // migration guides steer readers from): the wrapper itself carries the
      // target slot, and its children are the slot's content. Unwrap it in
      // place -- stamping the slot name on each element child -- so the
      // children reach the component exactly as if they had been written with
      // the slot attribute themselves, and the runtime's transclusion (which
      // assigns children by their own `slot` attribute) fills the right
      // outlet. Bare inert <template> stays refused, and
      // <template data-slot-props> keeps its own scoped-slot handling.
      if (
        tag === 'template' &&
        node.attrs &&
        node.attrs.slot !== undefined &&
        node.attrs['data-slot-props'] === undefined
      ) {
        const slotName = node.attrs.slot;
        const inner = (node.children || []).map((child) => {
          if (child.type === 'element' && (child.attrs || {}).slot === undefined) {
            child.attrs = { ...(child.attrs || {}), slot: slotName };
          }
          return child;
        });
        siblings.splice(i, 1, ...inner);
        i -= 1;
        continue;
      }

      if (tag === 'transition') {
        const trans = parseTransitionTag(node);
        const inner = (node.children || []).map((child) => {
          if (child.type === 'element' && !child._transition) {
            child._transition = trans;
          }
          return child;
        });
        siblings.splice(i, 1, ...inner);
        i -= 1;
        continue;
      }

      const unmodelled = UNMODELLED_TAGS.get(tag);
      if (unmodelled) {
        throw new IRRefusal(unmodelled, `<${node.tagName}>`);
      }

      if (tag === '@if') {
        const built = buildConditional(siblings, i, buildChildren, getLoc);
        out.push(built.node);
        i = built.next - 1;
        continue;
      }

      if (tag === '@elseif' || tag === '@elif' || tag === '@else') {
        throw new IRRefusal(RefusalReason.MALFORMED, `<${node.tagName}> without a preceding <@if>`);
      }

      if (tag === '@for') {
        out.push(buildIteration(node, buildChildren, getLoc));
        continue;
      }

      if (tag === '@defer') {
        // `when` is the documented spelling; a bare header is accepted too so
        // `<@defer visible>` reads the way the other directives do.
        const when = ((node.attrs && node.attrs.when) || (node.rawAttrs || '').trim() || 'idle').trim();
        out.push(buildDefer(node, when, buildChildren, getLoc));
        continue;
      }

      if (tag === '@suspense') {
        out.push(buildSuspense(node, buildChildren));
        continue;
      }

      if (tag === '@errorboundary') {
        out.push(buildErrorBoundary(node, buildChildren));
        continue;
      }

      if (tag === '@empty') {
        throw new IRRefusal(RefusalReason.MALFORMED, '<@empty> outside a <@for>');
      }

      if (tag === '@placeholder' || tag === '@loading') {
        throw new IRRefusal(RefusalReason.MALFORMED, `<${tag}> outside a <@defer>`);
      }

      if (tag === '@fallback') {
        throw new IRRefusal(RefusalReason.MALFORMED, '<@fallback> outside a <@suspense> or <@errorBoundary>');
      }

      if (tag.startsWith('@')) {
        throw new IRRefusal(RefusalReason.UNKNOWN_DIRECTIVE, `<${node.tagName}>`);
      }

      if (tag === 'slot') {
        // The scoped-slot renderer evaluates these in the child's scope; the
        // current slot IR cannot preserve their attributes and expressions.
        if (Object.keys(node.attrs || {}).some((name) => name.startsWith(':') || name.startsWith('data-props-'))) {
          throw new IRRefusal(RefusalReason.SCOPED_SLOT, `<slot ${node.rawAttrs || ''}>`);
        }
        const name = (node.attrs && node.attrs.name) || 'default';
        const fallbackChildren = buildChildren(node.children || []);
        out.push(slot(name, fallbackChildren.length > 0 ? fragment(fallbackChildren) : null));
        continue;
      }
      // Dynamic component tags require the string renderer.
      // Refuse IR compilation so the compiler can use the supported fallback.
      if (
        node.tagName === 'Component' &&
        node.attrs &&
        (node.attrs.is !== undefined || node.attrs[':is'] !== undefined)
      ) {
        throw new IRRefusal(RefusalReason.DYNAMIC_COMPONENT, `<Component :is="${node.attrs[':is'] ?? node.attrs.is}">`);
      }

      const transition =
        node._transition ||
        (node.attrs && node.attrs['data-ax-transition'] !== undefined
          ? parseTransitionAttr(node.attrs['data-ax-transition'])
          : null);

      if (node.tagName === 'VirtualList') {
        out.push(buildVirtualList(node, transition, buildChildren, getLoc));
        continue;
      }

      if (isComponentTag(node.tagName)) {
        out.push(
          component(node.tagName, {
            props: buildProps(node),
            children: buildChildren(node.children || []),
            transition,
          }),
        );
        continue;
      }

      const { attrs, bindings, events } = buildAttributes(node, getLoc);
      out.push(
        element(node.tagName, {
          attrs,
          bindings,
          events,
          children: buildChildren(node.children || []),
          selfClosing: node.isSelfClosing === true,
          isStatic: node.attrs && node.attrs['data-ax-static'] !== undefined,
          transition,
        }),
      );
    }

    return out;
  }

  try {
    return { ir: fragment(buildChildren(parsed)), refusal: null };
  } catch (error) {
    if (error instanceof IRRefusal) {
      return { ir: null, refusal: { reason: error.reason, detail: error.detail } };
    }
    throw error;
  }
}
