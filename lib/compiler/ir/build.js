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
import { buildAttributes, buildProps, isComponentTag } from './attributes.js';
import {
  UNMODELLED_TAGS,
  buildConditional,
  buildDeadlock,
  buildDefer,
  buildErrorBoundary,
  buildIteration,
  buildPortal,
  buildSuspense,
  buildSwitch,
  buildVirtualList,
  parseTransitionAttr,
  parseTransitionTag,
} from './blocks.js';
import { DEFER_LOAD_ATTR } from '../utils/deferTriggers.js';
import { hasInterpolation, splitInterpolations } from './headers.js';
import { IRRefusal, RefusalReason, comment, component, element, fragment, interpolation, slot, text } from './nodes.js';

// Existing importers read these two from this module; they live in headers.js.
export { parseForHeader, splitInterpolations } from './headers.js';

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

      if (tag === '@switch') {
        out.push(buildSwitch(node, buildChildren, getLoc));
        continue;
      }

      if (tag === '@case' || tag === '@default') {
        throw new IRRefusal(RefusalReason.MALFORMED, `<${node.tagName}> outside a <@switch>`);
      }

      if (tag === '@for') {
        out.push(buildIteration(node, buildChildren, getLoc));
        continue;
      }

      if (tag === '@defer') {
        // `when` is the documented spelling; a bare header is accepted too so
        // `<@defer visible>` reads the way the other directives do. Named
        // options such as `name`, `@load`, `root-margin` and `threshold` must
        // not fall through as the trigger when `when` is omitted.
        const attrs = node.attrs || {};
        const attrKeys = Object.keys(attrs);
        const hasOnlyDeferOptions =
          attrKeys.length > 0 &&
          attrKeys.every((key) => {
            const lower = key.toLowerCase();
            return lower === 'name' || lower === DEFER_LOAD_ATTR || lower === 'root-margin' || lower === 'threshold';
          });
        const when = (attrs.when || (hasOnlyDeferOptions ? '' : (node.rawAttrs || '').trim()) || 'idle').trim();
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

      if (tag === '@deadlock') {
        out.push(buildDeadlock(node, buildChildren));
        continue;
      }

      if (tag === '@portal') {
        out.push(buildPortal(node, buildChildren, getLoc));
        continue;
      }

      if (tag === '@empty') {
        throw new IRRefusal(RefusalReason.MALFORMED, '<@empty> outside a <@for>');
      }

      if (tag === '@placeholder' || tag === '@loading') {
        throw new IRRefusal(RefusalReason.MALFORMED, `<${tag}> outside a <@defer>`);
      }

      if (tag === '@fallback') {
        throw new IRRefusal(
          RefusalReason.MALFORMED,
          '<@fallback> outside a <@suspense>, <@errorBoundary>, or <@deadlock>',
        );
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
          ? parseTransitionAttr(node.attrs['data-ax-transition'], node.attrs['data-ax-transition-appear'])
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
          // The browser may replace every child while editing. Bind the host
          // alone so an authored {{ value }} cannot compete for the caret.
          children: node.attrs?.['data-avenx-editable'] !== undefined ? [] : buildChildren(node.children || []),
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
