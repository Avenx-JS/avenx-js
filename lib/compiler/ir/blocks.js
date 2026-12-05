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

import { parseDeferTriggers } from '../utils/deferTriggers.js';
import { assertHeaderNotTruncated, hasInterpolation, parseForHeader, splitInterpolations } from './headers.js';
import {
  IRRefusal,
  RefusalReason,
  conditional,
  deferred,
  errorBoundary,
  fragment,
  iteration,
  suspense,
} from './nodes.js';

/**
 * Directive tags the IR does not model yet, mapped to the reason reported.
 * @type {Map<string, string>}
 */
export const UNMODELLED_TAGS = new Map([
  // Inert template contents live in template.content, outside the node tree
  // used to resolve a render program's binding markers.
  ['template', RefusalReason.TEMPLATE],
  ['@deadlock', RefusalReason.DEADLOCK],
  ['resource', RefusalReason.RESOURCE],
  ['virtuallist', RefusalReason.VIRTUAL_LIST],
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
export function buildSuspense(node, buildChildren) {
  const { body, fallback } = splitBoundaryFallback(node, '@suspense', buildChildren);
  return suspense(body, fallback);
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
export function parseTransitionTag(node) {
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
export function parseTransitionAttr(raw) {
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
