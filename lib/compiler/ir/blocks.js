/**
 * @file blocks.js
 * @description Builders for the IR's control-flow and wrapper constructs.
 *
 * `<@if>` chains, `<@for>`, `<@defer>`, `<@suspense>`, `<@errorBoundary>` and
 * the `<transition>` / `data-ax-transition` descriptors are read here, along
 * with the table of directive tags the IR refuses. The builders that own a
 * body take a `buildChildren` callback from the walk in build.js rather than
 * importing it, so the walk's ordering stays in one place.
 * @module lib/compiler/ir/blocks
 */

import { DEFER_LOAD_ATTR, parseDeferTriggers } from '../utils/deferTriggers.js';
import { UNMODELLED_ATTRS, buildAttributes, buildProps } from './attributes.js';
import {
  assertHeaderNotTruncated,
  hasInterpolation,
  parseForHeader,
  splitInterpolations,
  splitSwitchCaseValues,
} from './headers.js';
import {
  BindingKind,
  IRKind,
  IRRefusal,
  RefusalReason,
  conditional,
  deadlock,
  deferred,
  element,
  errorBoundary,
  fragment,
  iteration,
  portal,
  suspense,
  switchBlock,
  virtualList,
} from './nodes.js';

/**
 * Directive tags the IR does not model yet, mapped to the reason reported.
 * @type {Map<string, string>}
 */
export const UNMODELLED_TAGS = new Map([
  // Inert template contents live in template.content, outside the node tree
  // used to resolve a render program's binding markers.
  ['template', RefusalReason.TEMPLATE],
  ['resource', RefusalReason.RESOURCE],
  ['routerview', RefusalReason.ROUTER_VIEW],
]);

/**
 * Collects an `<@if>` chain starting at `index`, consuming its continuations.
 * @param {object[]} siblings - The sibling list being walked.
 * @param {number} index - Index of the `<@if>` node.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @param {Function|null} [getLoc] - Location resolver.
 * @returns {{node: object, next: number}} The conditional node and the index to resume at.
 */
export function buildConditional(siblings, index, buildChildren, getLoc = null) {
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
 * Builds a switch node from a `<@switch>` element containing `<@case>` and `<@default>` children.
 * @param {object} node - The parsed `<@switch>` node.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @param {Function|null} [getLoc] - Location resolver.
 * @returns {object} The switch IR node.
 */
export function buildSwitch(node, buildChildren, getLoc = null) {
  const subject = (node.rawAttrs || '').trim();
  if (subject === '') {
    throw new IRRefusal(RefusalReason.MALFORMED, '<@switch> has no subject expression');
  }
  assertHeaderNotTruncated(node, subject);

  const cases = [];
  let defaultBody = null;
  let sawDefault = false;

  for (const child of node.children || []) {
    if (!child) continue;
    if (child.type === 'comment') continue;
    if (child.type === 'text' && child.content.trim() === '') continue;
    if (child.type !== 'element') {
      throw new IRRefusal(RefusalReason.MALFORMED, '<@switch> may only contain <@case> and <@default> branches');
    }

    const tag = (child.tagName || '').toLowerCase();
    if (tag === '@case') {
      if (sawDefault) {
        throw new IRRefusal(RefusalReason.MALFORMED, '<@case> follows <@default> in <@switch>');
      }
      const rawValues = (child.rawAttrs || '').trim();
      assertHeaderNotTruncated(child, rawValues);
      const values = splitSwitchCaseValues(rawValues);
      if (values.length === 0) {
        throw new IRRefusal(RefusalReason.MALFORMED, '<@case> has no match expression');
      }
      const entry = { values, body: fragment(buildChildren(child.children || [])) };
      if (getLoc) {
        const loc = getLoc(values[0], 'switch');
        if (loc) entry.loc = loc;
      }
      cases.push(entry);
      continue;
    }

    if (tag === '@default') {
      if (sawDefault) {
        throw new IRRefusal(RefusalReason.MALFORMED, 'two <@default> branches in one <@switch>');
      }
      sawDefault = true;
      defaultBody = fragment(buildChildren(child.children || []));
      continue;
    }

    throw new IRRefusal(RefusalReason.MALFORMED, `<${child.tagName}> is not allowed directly inside <@switch>`);
  }

  const loc = getLoc ? getLoc(subject, 'switch') : null;
  return switchBlock(subject, cases, defaultBody, loc);
}

/**
 * Builds an iteration node from a `<@for>` element.
 * @param {object} node - The parsed `<@for>` node.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @param {Function|null} [getLoc] - Location resolver.
 * @returns {object} The iteration node.
 */
export function buildIteration(node, buildChildren, getLoc = null) {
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
  // Only a stable key can identify a row across inserts, removes and reorders.
  if (parts.transition && parts.key && parts.key !== 'index') {
    iterParts.transition = parts.transition;
  }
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
export function buildDefer(node, when, buildChildren, getLoc = null) {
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

  const attrs = node.attrs || {};
  let name = null;
  let onLoad = null;
  for (const [key, value] of Object.entries(attrs)) {
    const lower = key.toLowerCase();
    if (lower === 'name' && typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) name = trimmed;
    } else if (lower === DEFER_LOAD_ATTR && typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) onLoad = trimmed;
    }
  }

  return deferred(
    triggers && triggers.length > 1 ? triggers : when,
    fragment(buildChildren(body)),
    placeholder,
    loc,
    { name, onLoad },
  );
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
export function buildSuspense(node, buildChildren) {
  const { body, fallback } = splitBoundaryFallback(node, '@suspense', buildChildren);
  const attrs = node.attrs || {};
  let delay = 0;
  let minDuration = 0;
  for (const [attrName, attrVal] of Object.entries(attrs)) {
    const lower = attrName.toLowerCase();
    if (lower !== 'delay' && lower !== 'min-duration') continue;
    const raw = attrVal === null || attrVal === undefined ? '' : String(attrVal).trim();
    const parsed = Number(raw);
    if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw) && Number.isFinite(parsed) && parsed >= 0) {
      if (lower === 'delay') delay = parsed;
      else minDuration = parsed;
    }
  }
  return suspense(body, fallback, { delay, minDuration });
}

/**
 * Builds an error boundary from an `<@errorBoundary>` element.
 * @param {object} node - The parsed `<@errorBoundary>` node.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @returns {object} The error boundary IR node.
 */
export function buildErrorBoundary(node, buildChildren) {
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
 * Builds a deadlock boundary from a `<@deadlock>` element.
 * @param {object} node - The parsed `<@deadlock>` node.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @returns {object} The deadlock IR node.
 */
export function buildDeadlock(node, buildChildren) {
  const { body, fallback, fallbackNode } = splitBoundaryFallback(node, '@deadlock', buildChildren);
  let errorAs = 'error';
  const rawAs =
    fallbackNode && fallbackNode.attrs && typeof fallbackNode.attrs.as === 'string' ? fallbackNode.attrs.as.trim() : '';
  if (rawAs) {
    if (!/^[A-Za-z_$][\w$]*$/.test(rawAs)) {
      throw new IRRefusal(RefusalReason.MALFORMED, `<@fallback as="${rawAs}"> is not a valid identifier`);
    }
    errorAs = rawAs;
  }

  const attrs = node.attrs || {};
  const rawName = typeof attrs.name === 'string' ? attrs.name.trim() : '';
  const name = rawName || 'anonymous';

  let maxDepth = null;
  if (typeof attrs.maxDepth === 'string' || typeof attrs.maxdepth === 'string') {
    const rawDepth = (attrs.maxDepth ?? attrs.maxdepth).trim();
    const parsedDepth = Number(rawDepth);
    if (/^\d+$/.test(rawDepth) && Number.isInteger(parsedDepth) && parsedDepth > 0) {
      maxDepth = parsedDepth;
    }
  }

  let action = null;
  if (typeof attrs.action === 'string') {
    const rawAction = attrs.action.trim().toLowerCase();
    if (rawAction === 'abort' || rawAction === 'fallback' || rawAction === 'throw') {
      action = rawAction;
    }
  }

  let isolated = null;
  if (typeof attrs.isolated === 'string') {
    const rawIsolated = attrs.isolated.trim().toLowerCase();
    if (rawIsolated === 'true' || rawIsolated === 'false') {
      isolated = rawIsolated;
    }
  }

  const wrappedFallback = fallback
    ? fragment([element('div', { attrs: { class: 'ax-deadlock-fallback' }, children: fallback.children })])
    : null;

  return deadlock({
    name,
    maxDepth,
    action,
    isolated,
    body,
    fallback: wrappedFallback,
    errorAs,
  });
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
export function buildVirtualList(node, transition, buildChildren, getLoc = null) {
  const source = node.attrs || {};
  const hostAttrs = {};
  const propAttrs = {};

  for (const [name, value] of Object.entries(source)) {
    if (name === 'data-ax-static' || name === 'data-ax-transition' || name === 'data-ax-transition-appear') continue;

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
 * Parses a `<transition>` wrapper's `name`, `:name`, and `appear` attributes into a transition descriptor.
 * @param {object} node - The parsed `<transition>` HTML node.
 * @returns {{name: (string|undefined), expr: (string|undefined), appear: (boolean|undefined)}} The transition descriptor.
 */
export function parseTransitionTag(node) {
  const attrs = node.attrs || {};
  const appear = attrs.appear !== undefined && attrs.appear !== 'false';
  let descriptor;
  if (attrs[':name'] !== undefined) {
    const expr = String(attrs[':name']).trim();
    descriptor = expr ? { expr } : { name: 'ax' };
  } else if (attrs['name'] !== undefined) {
    const raw = String(attrs['name']);
    if (!raw.trim()) {
      descriptor = { name: 'ax' };
    } else if (hasInterpolation(raw)) {
      const segments = splitInterpolations(raw);
      descriptor = segments.length === 1 && segments[0].expr !== null ? { expr: segments[0].expr } : { name: raw };
    } else {
      descriptor = { name: raw };
    }
  } else {
    descriptor = { name: 'ax' };
  }
  if (appear) descriptor.appear = true;
  return descriptor;
}

/**
 * Parses a `data-ax-transition` attribute value into a transition descriptor.
 * @param {string} raw - The attribute value.
 * @param {string} [appearRaw] - Optional `data-ax-transition-appear` attribute value.
 * @returns {{name: (string|undefined), expr: (string|undefined), fallback: (string|undefined), appear: (boolean|undefined)}} The transition descriptor.
 */
export function parseTransitionAttr(raw, appearRaw) {
  const appear = appearRaw !== undefined && appearRaw !== 'false';
  let descriptor;
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    descriptor = { name: 'ax' };
  } else {
    const value = String(raw).trim();
    if (hasInterpolation(value)) {
      const segments = splitInterpolations(value);
      descriptor =
        segments.length === 1 && segments[0].expr !== null
          ? { expr: segments[0].expr }
          : { expr: value, fallback: value };
    } else {
      descriptor = { expr: value, fallback: value };
    }
  }
  if (appear) descriptor.appear = true;
  return descriptor;
}

/**
 * Builds a portal block from a `<@portal>` element.
 * @param {object} node - The parsed `<@portal>` node.
 * @param {function(object[]): object[]} buildChildren - Recursive child builder.
 * @param {Function|null} [getLoc] - Location resolver.
 * @returns {object} The portal node.
 */
export function buildPortal(node, buildChildren, getLoc = null) {
  const attrs = node.attrs || {};
  let to = null;
  let toExpr = null;
  let toParts = null;
  let loc = null;

  if (attrs[':to'] !== undefined) {
    const expr = String(attrs[':to']).trim();
    if (!expr) {
      throw new IRRefusal(RefusalReason.MALFORMED, '<@portal :to=""> requires an expression');
    }
    toExpr = expr;
    loc = getLoc ? getLoc(expr, 'attribute') || getLoc(expr, 'portal') : null;
  } else if (attrs.to !== undefined) {
    const raw = String(attrs.to);
    if (hasInterpolation(raw)) {
      const segments = splitInterpolations(raw);
      if (segments.length === 1 && segments[0].expr !== null) {
        toExpr = segments[0].expr;
        loc = getLoc ? getLoc(toExpr, 'interpolation') || getLoc(toExpr, 'portal') : null;
      } else {
        toParts = segments.map((seg) => (seg.expr === null ? seg.value : { expr: seg.expr }));
        const firstExpr = segments.find((seg) => seg.expr !== null)?.expr;
        if (firstExpr && getLoc) {
          loc = getLoc(firstExpr, 'interpolation') || getLoc(firstExpr, 'portal');
        }
      }
    } else {
      to = raw.trim();
    }
  } else {
    to = 'body';
  }

  const trapFocusKey = Object.keys(attrs).find((key) => key.toLowerCase() === 'trap-focus');
  const trapFocus =
    trapFocusKey !== undefined && String(attrs[trapFocusKey] ?? '').trim().toLowerCase() !== 'false';

  return portal({
    to,
    toExpr,
    toParts,
    trapFocus,
    body: fragment(buildChildren(node.children || [])),
    loc,
  });
}
