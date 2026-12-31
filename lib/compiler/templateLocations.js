/**
 * @file templateLocations.js
 * @description Extracts precise original source line and column locations for all template expressions.
 * Used to emit expression location metadata (exprLocations) for runtime diagnostics (AVX_R08, AVX_W21-W23).
 */

import { maskDeclarations, lineIndex, positionAt } from './atlas/source.js';
import { bindTarget, isBindAttribute } from '../core/utils/templateUtils.js';
import { tokenizeMarkup } from '../core/utils/markupLexer.js';
import { parseForHeader } from './ir/build.js';
import { isPropBinding } from './utils/propBindings.js';

/**
 * Extracts expression locations from the original component source content.
 * Since declarations are masked character-for-character with newlines preserved,
 * offsets map directly to the developer's original source file.
 * @param {string} content - Full component source code (.component.js, .page.js, .html, etc.).
 * @param {string} [filePath] - The component's file path.
 * @returns {{ locations: object[], byExpr: object, byType: object, findLocation: function }}
 */
export function extractTemplateLocations(content, filePath = null) {
  if (!content || typeof content !== 'string') {
    return {
      locations: [],
      byExpr: {},
      byType: {},
      findLocation() {
        return null;
      },
    };
  }

  const masked = maskDeclarations(content);
  const starts = lineIndex(content);
  // The text of each source line, so a diagnostic can show a code frame for
  // an expression without carrying the whole template (a production bundle
  // does not ship it). One line per location, not the file.
  const lines = content.split(/\r?\n/);
  const locations = [];

  // 1. Interpolations {{{ ... }}} and {{ ... }}
  const interpRegex = /\{\{\{([\s\S]*?)\}\}\}|\{\{([\s\S]*?)\}\}/g;
  let match;
  while ((match = interpRegex.exec(masked)) !== null) {
    const raw = match[1] !== undefined;
    const rawBody = raw ? match[1] : match[2];
    const expr = rawBody.trim();
    if (!expr) continue;
    const leadingSpaces = rawBody.length - rawBody.trimStart().length;
    const exprOffset = match.index + (raw ? 3 : 2) + leadingSpaces;
    const pos = positionAt(starts, exprOffset);
    locations.push({
      type: 'interpolation',
      expr,
      raw,
      offset: exprOffset,
      line: pos.line,
      column: pos.column,
      file: filePath || null,
    });
  }

  // 2. Tokenized markup: directives, loops, conditionals, dynamic attributes
  const tokens = tokenizeMarkup(masked);
  for (const token of tokens) {
    if (token.type !== 'open') continue;
    const lowerName = String(token.name || '').toLowerCase();

    // Directive tags: <@for>, <@if>, <@elseif>, <@defer>
    if (lowerName === '@for') {
      const header = masked.slice(token.nameEnd, token.attrEnd).trim();
      try {
        const parts = parseForHeader(header);
        if (parts.list) {
          const listExpr = parts.list.trim();
          const listOffsetInHeader = header.indexOf(parts.list);
          const listOffset =
            token.nameEnd +
            (masked.slice(token.nameEnd, token.attrEnd).length - masked.slice(token.nameEnd, token.attrEnd).trimStart().length) +
            (listOffsetInHeader >= 0 ? listOffsetInHeader : 0);
          const pos = positionAt(starts, listOffset);
          locations.push({
            type: 'for',
            expr: listExpr,
            item: parts.item,
            offset: listOffset,
            line: pos.line,
            column: pos.column,
            file: filePath || null,
          });
        }
      } catch {
        /* ignore parse error */
      }
    } else if (lowerName === '@if' || lowerName === '@elseif' || lowerName === '@switch' || lowerName === '@case') {
      const header = masked.slice(token.nameEnd, token.attrEnd).trim();
      if (header) {
        const headerOffset =
          token.nameEnd +
          (masked.slice(token.nameEnd, token.attrEnd).length - masked.slice(token.nameEnd, token.attrEnd).trimStart().length);
        const pos = positionAt(starts, headerOffset);
        locations.push({
          type: lowerName === '@switch' || lowerName === '@case' ? 'switch' : 'if',
          expr: header,
          offset: headerOffset,
          line: pos.line,
          column: pos.column,
          file: filePath || null,
        });
      }
    }

    // Attributes on element
    for (const attr of token.attrs || []) {
      if (attr.value === null) continue;
      const attrName = attr.name;
      const trimmedVal = attr.value.trim();

      // Dynamic attribute name: :[attrName]="val"
      if (attrName.startsWith(':[') && attrName.endsWith(']')) {
        const nameExpr = attrName.slice(2, -1).trim();
        const nameOffset = attr.start + 2;
        const namePos = positionAt(starts, nameOffset);
        locations.push({
          type: 'attr_name',
          expr: nameExpr,
          offset: nameOffset,
          line: namePos.line,
          column: namePos.column,
          file: filePath || null,
        });

        // The value expression
        if (trimmedVal && !trimmedVal.includes('{{')) {
          const valOffset = attr.valueStart !== undefined ? attr.valueStart : attr.start + attrName.length + 1;
          const valPos = positionAt(starts, valOffset);
          locations.push({
            type: 'attr_value',
            expr: trimmedVal,
            offset: valOffset,
            line: valPos.line,
            column: valPos.column,
            file: filePath || null,
          });
        }
        continue;
      }

      // Bound attributes: :attr="expr" or data-ax-bind:attr="expr"
      if (
        (attrName.startsWith(':') && !attrName.startsWith(':[') && !attrName.startsWith('::')) ||
        attrName.startsWith('data-ax-bind:')
      ) {
        if (trimmedVal && !trimmedVal.includes('{{')) {
          const valOffset = attr.valueStart !== undefined ? attr.valueStart : attr.start + attrName.length + 1;
          const pos = positionAt(starts, valOffset);
          locations.push({
            type: 'attr',
            expr: trimmedVal,
            offset: valOffset,
            line: pos.line,
            column: pos.column,
            file: filePath || null,
          });
        }
        continue;
      }

      // Property bindings: .prop="expr"
      if (isPropBinding(attrName) && !token.directive) {
        const braced = /^\s*\{\{\{?\s*/.exec(attr.value);
        const valOffset = attr.valueStart + (braced ?? /^\s*/.exec(attr.value))[0].length;
        const pos = positionAt(starts, valOffset);
        locations.push({
          type: 'dom_prop',
          expr: braced ? trimmedVal.replace(/^\{\{\{?\s*|\s*\}?\}\}$/g, '') : trimmedVal,
          offset: valOffset,
          line: pos.line,
          column: pos.column,
          file: filePath || null,
        });
        continue;
      }

      // data-ax-show
      if (attrName === 'data-ax-show') {
        const valOffset = attr.valueStart !== undefined ? attr.valueStart : attr.start + attrName.length + 1;
        const pos = positionAt(starts, valOffset);
        locations.push({
          type: 'show',
          expr: trimmedVal,
          offset: valOffset,
          line: pos.line,
          column: pos.column,
          file: filePath || null,
        });
        continue;
      }

      // data-ax-class
      if (attrName === 'data-ax-class') {
        const valOffset = attr.valueStart !== undefined ? attr.valueStart : attr.start + attrName.length + 1;
        const pos = positionAt(starts, valOffset);
        locations.push({
          type: 'class',
          expr: trimmedVal,
          offset: valOffset,
          line: pos.line,
          column: pos.column,
          file: filePath || null,
        });
        continue;
      }

      // Bindings that own the element's content or a file input's selection.
      const ownsElement =
        isBindAttribute(attrName) &&
        (bindTarget(token) === 'editable' ||
          (lowerName === 'input' &&
            token.attrs.some(({ name, value }) => name.toLowerCase() === 'type' && /^file$/i.test(value ?? ''))));
      if (attrName === 'data-ax-html' || ownsElement) {
        const valOffset = attr.valueStart !== undefined ? attr.valueStart : attr.start + attrName.length + 1;
        const pos = positionAt(starts, valOffset);
        locations.push({
          type: attrName === 'data-ax-html' ? 'html' : 'editable',
          expr: trimmedVal,
          offset: valOffset,
          line: pos.line,
          column: pos.column,
          file: filePath || null,
        });
        continue;
      }

      // <@defer when="expr">
      if (lowerName === '@defer' && (attrName === 'when' || attrName === ':when')) {
        const valOffset = attr.valueStart !== undefined ? attr.valueStart : attr.start + attrName.length + 1;
        const pos = positionAt(starts, valOffset);
        locations.push({
          type: 'defer',
          expr: trimmedVal,
          offset: valOffset,
          line: pos.line,
          column: pos.column,
          file: filePath || null,
        });
        continue;
      }

      // <@portal :to="expr">
      if (lowerName === '@portal' && attrName === ':to') {
        const valOffset = attr.valueStart !== undefined ? attr.valueStart : attr.start + attrName.length + 1;
        const pos = positionAt(starts, valOffset);
        locations.push({
          type: 'portal',
          expr: trimmedVal,
          offset: valOffset,
          line: pos.line,
          column: pos.column,
          file: filePath || null,
        });
        continue;
      }
    }
  }

  // Sort locations by offset in document order
  locations.sort((a, b) => a.offset - b.offset);

  // One source line per location, for the code frame. A production bundle
  // does not ship the template, so the frame is built from this line.
  // Clip very long single-line templates around the expression so generated or
  // minified components with hundreds of bindings on one line do not duplicate
  // tens of kilobytes per location.
  const MAX_LINE_TEXT = 240;
  const CONTEXT_BEFORE = 60;
  const CONTEXT_AFTER = 120;
  for (const loc of locations) {
    const rawLine = lines[loc.line - 1] ?? '';
    if (rawLine.length <= MAX_LINE_TEXT) {
      loc.lineText = rawLine;
    } else {
      const col0 = Math.max(0, (loc.column || 1) - 1);
      const exprLen = Math.max(1, String(loc.expr || '').length);
      const start = Math.max(0, col0 - CONTEXT_BEFORE);
      const end = Math.min(rawLine.length, col0 + exprLen + CONTEXT_AFTER);
      const prefix = start > 0 ? '...' : '';
      const suffix = end < rawLine.length ? '...' : '';
      loc.lineText = `${prefix}${rawLine.slice(start, end)}${suffix}`;
      if (start > 0) {
        loc.lineOffset = start - prefix.length;
      }
    }
  }

  // Group by expression and by type
  const byExpr = {};
  const byType = {};
  for (const loc of locations) {
    if (!byExpr[loc.expr]) byExpr[loc.expr] = [];
    byExpr[loc.expr].push(loc);

    if (!byType[loc.type]) byType[loc.type] = [];
    byType[loc.type].push(loc);
  }

  return {
    locations,
    byExpr,
    byType,
    findLocation(expr, occurrence = 0, type = null) {
      if (type && byType[type]) {
        const matching = byType[type].filter((l) => l.expr === expr);
        if (matching.length > 0) {
          return matching[Math.min(occurrence, matching.length - 1)];
        }
      }
      if (byExpr[expr]) {
        return byExpr[expr][Math.min(occurrence, byExpr[expr].length - 1)];
      }
      return null;
    },
  };
}
