/**
 * @file relocate.js
 * @description Moves a diagnostic located in a derived template onto the component file.
 *
 * Template checks run on the template the compiler derived from the file:
 * declarations, imports and comments removed, the rest trimmed and
 * preprocessed. An offset into it is not an offset into the file, so a
 * diagnostic located there pointed at the wrong line whenever a declaration
 * preceded the template -- that is, in almost every component.
 *
 * The diagnosed text is looked up in the file near where the template offset
 * maps to, the same technique `frontEndLocation` uses. When the text cannot be
 * found the location is left as it was rather than guessed.
 * @module lib/compiler/parser/validate/relocate
 */

import { templateOffsetToContentOffset } from './locations.js';

/**
 * Converts a 1-based line and column into an offset.
 * @param {string} source - The text.
 * @param {number} line - 1-based line.
 * @param {number} column - 1-based column.
 * @returns {number} The offset, or -1 when out of range.
 */
function offsetOf(source, line, column) {
  let offset = 0;
  for (let current = 1; current < line; current++) {
    const newline = source.indexOf('\n', offset);
    if (newline === -1) return -1;
    offset = newline + 1;
  }
  const at = offset + column - 1;
  return at <= source.length ? at : -1;
}

/**
 * Creates a resolver for one unit.
 * @param {string} content - The component file's text.
 * @param {Array<{start: number, end: number}>} ranges - Its declaration ranges.
 * @param {string} filePath - The component path.
 * @returns {(error: Error) => void} Relocates an error in place.
 */
export function createLocationResolver(content, ranges, filePath) {
  const inDeclaration = (offset) => ranges.some((range) => offset >= range.start && offset < range.end);

  return (error) => {
    if (!error || typeof error.setLocation !== 'function') return;
    const source = error.source;
    if (typeof source !== 'string' || source === content || typeof content !== 'string') return;
    if (!Number.isInteger(error.line) || !Number.isInteger(error.column)) return;

    const index = offsetOf(source, error.line, error.column);
    if (index < 0) return;
    const hasEnd = Number.isInteger(error.endLine) && Number.isInteger(error.endColumn);
    const end = hasEnd ? offsetOf(source, error.endLine, error.endColumn) : -1;
    // The diagnosed text: the span when known, else the rest of the token.
    let token = end > index ? source.slice(index, end) : (/^[^\s>]+/.exec(source.slice(index)) || [''])[0];
    if (token.includes('\n')) token = token.slice(0, token.indexOf('\n'));
    if (!token.trim()) return;

    const expected = templateOffsetToContentOffset(index, content, ranges);
    const nearest = (text) => {
      let found = -1;
      for (let at = content.indexOf(text); at !== -1; at = content.indexOf(text, at + 1)) {
        if (inDeclaration(at)) continue;
        if (found === -1 || Math.abs(at - expected) < Math.abs(found - expected)) found = at;
      }
      return found;
    };
    // A bare tag name (`<p`) occurs many times in a file, and the offset the
    // template gives is only approximate once a rewrite has changed its length.
    // Rewrites change attributes, not how many tags there are, so the nth `<p`
    // of the template is the nth `<p` of the file whenever both have as many.
    let best = -1;
    if (/^<[A-Za-z][\w:.-]*$/.test(token)) {
      const tag = new RegExp(`${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w:.-])`, 'g');
      const inTemplate = [...source.matchAll(tag)].map((m) => m.index);
      const inFile = [...content.matchAll(tag)].map((m) => m.index).filter((at) => !inDeclaration(at));
      const nth = inTemplate.indexOf(index);
      if (nth !== -1 && inTemplate.length === inFile.length) best = inFile[nth];
    }
    if (best === -1) best = nearest(token);
    if (best === -1) return;

    const oldFrame = error.frame;
    if (oldFrame && typeof error.message === 'string') {
      error.message = error.message.replace(`\n\n${oldFrame}`, '');
    }
    // The frame keeps the caret width the check chose.
    const carets = oldFrame ? (/\^+/.exec(oldFrame) || [''])[0].length : 0;
    const spanLength = end > index ? Math.min(end - index, token.length) : 0;
    error.setLocation({
      source: content,
      index: best,
      endIndex: spanLength > 0 ? best + spanLength : undefined,
      length: carets > 1 ? carets : undefined,
      filename: error.filename || filePath,
    });
  };
}
