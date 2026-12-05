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
import { isBooleanAttribute, RESERVED_DIRECTIVE_NAMES } from '../../core/renderer/constants.js';
import {
  assertHeaderNotTruncated,
  hasInterpolation,
  parseEventName,
  parseForHeader,
  splitInterpolations,
  unwrapDirectiveValue,
} from './headers.js';
import {
  BindingKind,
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
} from './nodes.js';

// Existing importers read these two from this module; they live in headers.js.
export { parseForHeader, splitInterpolations } from './headers.js';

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
  ['virtuallist', RefusalReason.VIRTUAL_LIST],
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
    fallbackNode && fallbackNode.attrs && typeof fallbackNode.attrs.as === 'string'
      ? fallbackNode.attrs.as.trim()
      : '';
  if (rawAs) {
    if (!/^[A-Za-z_$][\w$]*$/.test(rawAs)) {
      throw new IRRefusal(RefusalReason.MALFORMED, `<@fallback as="${rawAs}"> is not a valid identifier`);
    }
    errorAs = rawAs;
  }
  return errorBoundary(body, fallback, errorAs);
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
    return { ir: null, refusal: { reason: RefusalReason.MALFORMED, detail: `template did not parse: ${error.message}` } };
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
        throw new IRRefusal(
          RefusalReason.DYNAMIC_COMPONENT,
          `<Component :is="${node.attrs[':is'] ?? node.attrs.is}">`,
        );
      }
      
      const transition =
        node._transition ||
        (node.attrs && node.attrs['data-ax-transition'] !== undefined
          ? parseTransitionAttr(node.attrs['data-ax-transition'])
          : null);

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
