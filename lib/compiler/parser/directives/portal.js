/**
 * @file portal.js
 * @description Desugars `<@portal to="...">` blocks into `<template data-ax-portal>`
 * placeholders for the string-renderer path.
 *
 * Nested `<@portal>` blocks are rewritten innermost first so inner interpolations
 * keep the exact escaping depth required by {@link escapeTemplateMarkers}.
 */
import { escapeTemplateMarkers } from '../../../core/utils/templateUtils.js';
import { splitInterpolations } from '../../ir/build.js';
import { tokenizeMarkup } from '../../../core/utils/markupLexer.js';

/**
 * Escapes an HTML attribute value for double-quoted serialization.
 * @param {string} value - Raw attribute value.
 * @returns {string} Escaped attribute value.
 */
function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Rewrites `<@portal>` tags into `<template data-ax-portal="true" ...>` elements.
 * @param {string} template - The template string after event delegation.
 * @returns {string} The processed template.
 */
export function processPortal(template) {
  if (typeof template !== 'string' || !/@portal\b/i.test(template)) {
    return template;
  }

  let current = template;
  while (true) {
    const tokens = tokenizeMarkup(current);
    const stack = [];
    let targetPair = null;

    for (const token of tokens) {
      if (token.unterminated) continue;
      const lower = String(token.name || '').toLowerCase();
      if (lower !== '@portal') continue;

      if (token.type === 'open') {
        if (token.selfClosing) {
          targetPair = { open: token, close: null };
          break;
        }
        stack.push(token);
      } else if (token.type === 'close' && stack.length > 0) {
        const open = stack.pop();
        targetPair = { open, close: token };
        break;
      }
    }

    if (!targetPair) break;

    const { open, close } = targetPair;
    const attrs = open.attrs || [];
    const boundTo = attrs.find((attr) => attr.name === ':to');
    const staticOrInterpTo = attrs.find((attr) => attr.name.toLowerCase() === 'to');

    const emittedAttrs = ['data-ax-portal="true"'];
    if (boundTo && boundTo.value !== null) {
      emittedAttrs.push(`data-ax-portal-to-expr="${escapeAttr(boundTo.value.trim())}"`);
    } else if (staticOrInterpTo && staticOrInterpTo.value !== null) {
      const rawTo = String(staticOrInterpTo.value);
      const segments = splitInterpolations(rawTo);
      const hasExpr = segments.some((seg) => seg.expr !== null);
      if (hasExpr) {
        if (segments.length === 1 && segments[0].expr !== null) {
          emittedAttrs.push(`data-ax-portal-to-expr="${escapeAttr(segments[0].expr)}"`);
        } else {
          emittedAttrs.push(`data-ax-portal-to-parts="${escapeAttr(escapeTemplateMarkers(rawTo))}"`);
        }
      } else {
        emittedAttrs.push(`data-ax-portal-to="${escapeAttr(rawTo.trim() || 'body')}"`);
      }
    } else {
      emittedAttrs.push('data-ax-portal-to="body"');
    }

    const trapFocusAttr = attrs.find((attr) => attr.name.toLowerCase() === 'trap-focus');
    if (trapFocusAttr && String(trapFocusAttr.value ?? '').trim().toLowerCase() !== 'false') {
      emittedAttrs.push('data-ax-portal-trap-focus="true"');
    }

    const innerRaw = close ? current.slice(open.end, close.start) : '';
    const escapedBody = escapeTemplateMarkers(innerRaw).trim();
    const replacement = `<template ${emittedAttrs.join(' ')}>${escapedBody}</template>`;
    const endIdx = close ? close.end : open.end;
    current = current.slice(0, open.start) + replacement + current.slice(endIdx);
  }

  return current;
}
