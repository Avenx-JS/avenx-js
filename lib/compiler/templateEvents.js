/**
 * @file templateEvents.js
 * @description One walk over a template, shared by everything that needs it.
 * @module lib/compiler/templateEvents
 */

import { scanTagEnd } from './parser/htmlTree.js';
import { parseForHeader } from './ir/build.js';
import { splitSwitchCaseValues } from './ir/headers.js';
import { decodeEntities, isDeferSubscriptionTrigger } from './codegen/collect.js';
import { tokenizeMarkup } from '../core/utils/markupLexer.js';
import { isBindAttribute } from '../core/utils/templateUtils.js';
import { isPropBinding } from './utils/propBindings.js';
import { DEFER_LOAD_ATTR } from './utils/deferTriggers.js';
import { IDREF_ATTRIBUTES } from './rules/ariaVocabulary.js';

/**
 * Built-in directive attributes whose values are literal names, routes or rule
 * strings rather than component-scope expressions.
 * @type {Set<string>}
 */
const NON_EXPRESSION_DIRECTIVES = new Set(['data-ax-link', 'data-ax-ref', 'data-ax-validate', 'data-ax-for-transition', 'data-ax-defer-name']);

/**
 * Reads a bound value that is only a string literal, such as `:id="'title'"`.
 * @param {string} value - The bound expression as written.
 * @returns {string|null} The string, or null when the value is not a constant
 *   string (a template literal with `${…}` is not).
 */
function constantString(value) {
  const match = /^\s*(?:'([^'\\]*)'|"([^"\\]*)"|`([^`\\$]*)`)\s*$/.exec(decodeEntities(value));
  return match ? (match[1] ?? match[2] ?? match[3]) : null;
}

/**
 * Collects every expression-bearing construct in a template, with its offset.
 *
 * Two callers need exactly this walk and must not drift apart:
 * `validateTemplate` runs it over the processed template to report undeclared
 * references, and Atlas runs it over the original source — where the offsets
 * still point at what the developer wrote — to record the relationships each
 * construct creates.
 *
 * Offsets are relative to whatever string is passed in. Nothing here assumes
 * the template has been transformed, so it is safe on raw source.
 * @param {string} template - The template text to walk.
 * @returns {Array<object>} Events ordered by offset. Each carries `type`,
 *   `index` and `length`; expression-bearing types also carry `expr`.
 */
export function collectTemplateEvents(template) {
  const events = [];
  if (!template) return events;

  // 1. Loop starts and ends. The item binding is in scope for everything
  //    between them, which is why the ends are events rather than being
  //    ignored.
  //    The header is scanned and parsed by the same code the IR uses. This
  //    module used to carry a third copy of the pattern, and like the others it
  //    ended the header at the first `>` -- so `<@for r in rows.filter(x =>
  //    x.n > 2)>` reached the validator as `rows.filter(x =` and was reported
  //    as an undeclared reference to `x`. Atlas reads these events too, so the
  //    disagreement reached its edges as well.
  const forStartRegex = /<@for\b/gi;
  let match;
  while ((match = forStartRegex.exec(template)) !== null) {
    const end = scanTagEnd(template, match.index);
    if (end === -1) break;

    try {
      const parts = parseForHeader(template.slice(match.index + '<@for'.length, end).trim());
      events.push({
        type: 'loop_start',
        index: match.index,
        length: end + 1 - match.index,
        item: parts.item || (parts.destructure || []).join(', '),
        bindings: parts.item ? [parts.item] : parts.destructure || [],
        list: parts.list,
        key: parts.key,
      });
    } catch {
      // A malformed header is reported by the IR builder, with a location and
      // a reason. A second, vaguer complaint from here would not help.
    }
    forStartRegex.lastIndex = end + 1;
  }

  // The <@empty> branch renders only when the list is empty, so a static id
  // inside it is never repeated by the loop. The validator needs to know
  // where the branch starts and ends.
  const emptyStartRegex = /<@empty>/gi;
  while ((match = emptyStartRegex.exec(template)) !== null) {
    events.push({ type: 'empty_start', index: match.index, length: match[0].length });
  }

  const emptyEndRegex = /<\/ ?@empty>/gi;
  while ((match = emptyEndRegex.exec(template)) !== null) {
    events.push({ type: 'empty_end', index: match.index, length: match[0].length });
  }

  const forEndRegex = /<\/ ?@for>/gi;
  while ((match = forEndRegex.exec(template)) !== null) {
    events.push({
      type: 'loop_end',
      index: match.index,
      length: match[0].length,
    });
  }

  // 2. Interpolations.
  const interpRegex = /\{\{([\s\S]*?)\}\}/g;
  while ((match = interpRegex.exec(template)) !== null) {
    events.push({
      type: 'interpolation',
      index: match.index,
      length: match[0].length,
      expr: match[1],
    });
  }

  // 3. Conditions, attributes carrying expressions, static ids for the
  //    duplicate-id check, and id references for the dangling-reference
  //    check -- all read from the shared markup lexer.
  //
  //    This used to be `/<([a-zA-Z0-9@/!-][^>]*?)>/g` plus three attribute
  //    regexes run over whatever that matched, which is the pattern the lexer
  //    exists to replace: it ends a tag at the first `>` wherever it appears.
  //    `<div title="a > b" @click="go()">` was cut after `a >`, so the handler
  //    was invisible to both consumers of this walk -- the validator never
  //    checked its identifiers, and Atlas recorded no invocation, which made
  //    AVX_W41 claim the action it calls is never invoked.
  for (const token of tokenizeMarkup(template)) {
    if (token.type !== 'open') continue;

    // `<@if …>` and `<@elseif …>` carry an expression header rather than
    // attributes, and that header was never collected at all. Nothing read the
    // condition, so a typo in it was never reported (AVX_W03 fires for an
    // interpolation but not for a condition), and state read only by a
    // condition was reported as read nowhere (AVX_W40) -- the false absence
    // claim that Atlas's own diagnostics module forbids.
    const lowerName = String(token.name || '').toLowerCase();
    if (lowerName === '@if' || lowerName === '@elseif' || lowerName === '@switch') {
      const header = template.slice(token.nameEnd, token.attrEnd);
      if (header.trim()) {
        events.push({
          type: 'condition',
          index: token.start,
          length: token.end - token.start,
          name: lowerName.slice(1),
          expr: header,
        });
      }
      continue;
    }

    if (lowerName === '@case') {
      const header = template.slice(token.nameEnd, token.attrEnd);
      for (const expr of splitSwitchCaseValues(header)) {
        events.push({
          type: 'condition',
          index: token.start,
          length: token.end - token.start,
          name: 'case',
          expr,
        });
      }
      continue;
    }

    if (lowerName === '@defer') {
      const whenAttr = (token.attrs || []).find((attr) => {
        const attrName = String(attr.name || '').toLowerCase();
        return attrName === 'when' || attrName === ':when';
      });
      if (whenAttr && whenAttr.value !== null) {
        const decoded = decodeEntities(whenAttr.value).trim();
        if (decoded && !isDeferSubscriptionTrigger(decoded)) {
          events.push({
            type: 'condition',
            index: whenAttr.start,
            length: whenAttr.end - whenAttr.start,
            name: 'defer',
            expr: decoded,
          });
        }
      }
      const loadAttr = (token.attrs || []).find((attr) => String(attr.name || '').toLowerCase() === DEFER_LOAD_ATTR);
      if (loadAttr && loadAttr.value !== null && loadAttr.value.trim()) {
        events.push({
          type: 'event',
          index: loadAttr.start,
          length: loadAttr.end - loadAttr.start,
          name: loadAttr.name.slice(1),
          expr: loadAttr.value,
        });
      }
      continue;
    }

    if (lowerName === '@portal') {
      const toExprAttr = (token.attrs || []).find((attr) => attr.name === ':to');
      if (toExprAttr && toExprAttr.value !== null && toExprAttr.value.trim()) {
        events.push({
          type: 'directive',
          index: toExprAttr.start,
          length: toExprAttr.end - toExprAttr.start,
          name: ':to',
          expr: decodeEntities(toExprAttr.value).trim(),
        });
      }
      continue;
    }

    for (const attr of token.attrs || []) {
      if (attr.value === null) continue;

      // The dangling id reference check (AVX_W89) needs the references and
      // the ids no static value names. Static ids are the duplicate-id
      // check's events further down, so both checks read the same set.
      // Recorded without `continue`: a bound `:id` is still a directive.
      const lowerAttrName = attr.name.toLowerCase();
      const constantId = lowerAttrName === ':id' ? constantString(attr.value) : null;
      if (constantId !== null) {
        // `:id="'title'"` is a static id written as an expression: it is the
        // same on every render, so both id checks treat it as `id="title"`.
        events.push({
          type: 'id_attribute',
          index: attr.start,
          length: attr.end - attr.start,
          idValue: constantId,
        });
      } else if (lowerAttrName === ':id' || (lowerAttrName === 'id' && attr.value.includes('{{'))) {
        events.push({
          type: 'dynamic_id',
          index: attr.start,
          length: attr.end - attr.start,
          idValue: lowerAttrName === 'id' ? attr.value : null,
        });
      } else if (IDREF_ATTRIBUTES.has(lowerAttrName) && !attr.value.includes('{{')) {
        events.push({
          type: 'id_reference',
          index: attr.start,
          length: attr.end - attr.start,
          name: lowerAttrName,
          tag: token.name,
          value: attr.value,
          valueStart: attr.valueStart,
        });
      }

      if (attr.name.startsWith(':[') && attr.name.endsWith(']')) {
        // Both halves of :[name]="value" read the surrounding scope. Keep
        // their source positions distinct so Atlas retains both bindings.
        events.push({
          type: 'directive',
          index: attr.start + 2,
          length: attr.name.length - 3,
          name: 'dynamic-attribute-name',
          expr: attr.name.slice(2, -1),
        });
        events.push({
          type: 'directive',
          index: attr.valueStart,
          length: attr.value.length,
          name: 'dynamic-attribute-value',
          expr: attr.value,
        });
        continue;
      }

      if (attr.name.startsWith('@')) {
        events.push({
          type: 'event',
          index: attr.start,
          length: attr.end - attr.start,
          name: attr.name.slice(1),
          expr: attr.value,
        });
        continue;
      }

      if (attr.name.startsWith('data-ax-') && !NON_EXPRESSION_DIRECTIVES.has(attr.name.toLowerCase())) {
        if (attr.name.toLowerCase() === 'data-ax-defer-when') {
          const decoded = decodeEntities(attr.value).trim();
          if (!decoded || isDeferSubscriptionTrigger(decoded)) continue;
          events.push({
            type: 'directive',
            index: attr.start,
            length: attr.end - attr.start,
            name: attr.name,
            expr: decoded,
          });
          continue;
        }
        events.push({
          type: 'directive',
          index: attr.start,
          length: attr.end - attr.start,
          // Modifiers change what a binding writes, not that it reads and writes.
          name: isBindAttribute(attr.name) ? 'data-ax-bind' : attr.name,
          expr: attr.value,
        });
        continue;
      }

      // Unlike the plain forms below, braces around the whole value are optional
      // here, and an interpolation already has its own event.
      if (isPropBinding(attr.name)) {
        if (attr.value.trim() && !attr.value.includes('{{')) {
          events.push({
            type: 'directive',
            index: attr.start,
            length: attr.end - attr.start,
            name: attr.name,
            expr: decodeEntities(attr.value),
          });
        }
        continue;
      }

      const isDynamicComponentAttr =
        attr.name === 'data-avenx-comp-dynamic' ||
        (token.name === 'Component' && (attr.name === ':is' || attr.name === 'is'));
      if (isDynamicComponentAttr && attr.value.trim() && !attr.value.includes('{{')) {
        events.push({
          type: 'directive',
          index: attr.start,
          length: attr.end - attr.start,
          name: 'data-avenx-comp-dynamic',
          expr: decodeEntities(attr.value),
        });
        continue;
      }

      // Bound props read from the parent scope. Interpolated values already
      // have their own event, so only collect plain expressions here.
      const isBoundAttr = /^:[\w.-]+$/.test(attr.name);
      if ((attr.name.startsWith('data-props-') || isBoundAttr) && attr.value.trim() && !attr.value.includes('{{')) {
        events.push({
          type: 'directive',
          index: attr.start,
          length: attr.end - attr.start,
          name: attr.name,
          expr: attr.value,
        });
        continue;
      }

      if (attr.name.toLowerCase() === 'id' && !attr.value.includes('{{')) {
        events.push({
          type: 'id_attribute',
          index: attr.start,
          length: attr.end - attr.start,
          idValue: attr.value,
        });
      }
    }
  }

  events.sort((a, b) => a.index - b.index);
  return events;
}

export default collectTemplateEvents;
