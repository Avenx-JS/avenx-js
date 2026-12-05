import crypto from 'crypto';
import { leadingSpaceStart } from '../../core/utils/markupLexer.js';

/**
 * Generates a unique hash for a CSS block.
 * @param {string} cssContent - The CSS content.
 * @param {string} componentName - The name of the component.
 * @returns {string} The generated hash.
 */
export function getHash(cssContent, componentName) {
  return (
    'avenx-' +
    crypto
      .createHash('md5')
      .update(cssContent + componentName)
      .digest('hex')
      .substring(0, 8)
  );
}

/**
 * Builds the edits that remove style directives from one tag and merge the
 * resulting classes into its `class` attribute.
 *
 * New classes are prepended to an existing quoted `class` value, and a tag
 * without one gains `class="…"` as its last attribute -- the same output the
 * previous implementation produced for the forms it handled.
 * @param {string} html - The template.
 * @param {object} token - The open-tag token.
 * @param {{removals: Array<{start: number, end: number}>, hashes: string[]}} entry - What to change.
 * @returns {Array<{start: number, end: number, text: string}>} The edits.
 */
export function buildClassEdits(html, token, entry) {
  const edits = entry.removals.map((range) => ({ start: range.start, end: range.end, text: '' }));
  const removed = (attr) => entry.removals.some((range) => attr.start >= range.start && attr.end <= range.end);
  const classAttr = token.attrs.find((attr) => attr.name.toLowerCase() === 'class' && !removed(attr));
  const existing = classAttr && classAttr.value !== null ? classAttr.value : '';
  const hashes = [...new Set(entry.hashes)].filter((hash) => !existing.split(/\s+/).includes(hash));

  if (hashes.length === 0) {
    return edits;
  }
  const merged = `${hashes.join(' ')} ${existing}`;

  if (classAttr && classAttr.quote) {
    edits.push({ start: classAttr.valueStart, end: classAttr.valueEnd, text: merged });
  } else if (classAttr) {
    edits.push({ start: classAttr.start, end: classAttr.end, text: `class="${merged.trim()}"` });
  } else if (token.selfClosing) {
    edits.push({
      start: leadingSpaceStart(html, token.attrEnd),
      end: token.attrEnd,
      text: ` class="${hashes.join(' ')}" `,
    });
  } else {
    const gt = token.end - 1;
    edits.push({
      start: Math.max(leadingSpaceStart(html, gt), token.nameEnd),
      end: gt,
      text: ` class="${hashes.join(' ')}"`,
    });
  }
  return edits;
}

/**
 * Merges a CSS class hash into an existing tag string, handling existing class attributes.
 * @param {string} tagContent - The content of the tag (e.g., "div id='foo'").
 * @param {string} hash - The CSS class hash to merge.
 * @returns {string} The updated tag content.
 */
export function mergeClassIntoTag(tagContent, hash) {
  const classRegex = /(?<=^|\s)class="([^"]*)"|(?<=^|\s)class='([^']*)'/;
  const match = tagContent.match(classRegex);

  if (match) {
    const isSingleQuote = match[2] !== undefined;
    const existingClasses = isSingleQuote ? match[2] : match[1];
    const quote = isSingleQuote ? "'" : '"';

    if (existingClasses.includes(hash)) return tagContent;

    const newClassAttr = `class=${quote}${hash} ${existingClasses}${quote}`;
    return tagContent.replace(match[0], newClassAttr);
  }
  // Check if it's a self-closing tag or has other attributes
  if (tagContent.trim().endsWith('/')) {
    return tagContent.replace(/\s*\/$/, ` class="${hash}" /`);
  }
  return tagContent.trimEnd() + ` class="${hash}"`;
}
