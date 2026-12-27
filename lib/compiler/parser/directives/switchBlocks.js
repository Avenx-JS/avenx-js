/**
 * @file switchBlocks.js
 * @description Desugars `<@switch>` / `<@case>` / `<@default>` into runtime
 * `<template>` markers for the string-renderer fallback path.
 *
 * Rewritten innermost first so nested `<@switch>` bodies have their markers
 * deepened one level per nesting layer via `escapeTemplateMarkers`.
 */
import { escapeTemplateMarkers } from '../../../core/utils/templateUtils.js';
import { splitSwitchCaseValues } from '../../ir/headers.js';
import { scanTagEnd } from '../htmlTree.js';

/**
 * Escapes a JSON string for use inside a double-quoted HTML attribute.
 * @param {string} value - Raw attribute value.
 * @returns {string} HTML-attribute-safe text.
 */
function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/**
 * Serializes the direct `<@case>` and `<@default>` children of a `<@switch>` body.
 * @param {string} body - Raw inner markup of the `<@switch>` block.
 * @returns {string} Rewritten `<template>` branches.
 */
function rewriteSwitchBody(body) {
  const branches = [];
  const tagRegex = /<(\/\s*)?@(case|default)\b/gi;
  let pos = 0;

  while (pos < body.length) {
    tagRegex.lastIndex = pos;
    const match = tagRegex.exec(body);
    if (!match) break;

    const isClose = Boolean(match[1]);
    const kind = match[2].toLowerCase();
    const openEnd = scanTagEnd(body, match.index);
    if (openEnd === -1) break;

    if (isClose) {
      pos = openEnd + 1;
      continue;
    }

    const header = body.slice(match.index + match[0].length, openEnd).trim();
    const closePattern = new RegExp(`</\\s*@${kind}\\s*>`, 'i');
    const rest = body.slice(openEnd + 1);
    const closeMatch = closePattern.exec(rest);
    if (!closeMatch) {
      pos = openEnd + 1;
      continue;
    }

    const inner = rest.slice(0, closeMatch.index);
    const escapedInner = escapeTemplateMarkers(inner);
    if (kind === 'case') {
      const values = splitSwitchCaseValues(header);
      branches.push(`<template data-ax-case="${escapeAttr(JSON.stringify(values))}">${escapedInner}</template>`);
    } else {
      branches.push(`<template data-ax-default>${escapedInner}</template>`);
    }

    pos = openEnd + 1 + closeMatch.index + closeMatch[0].length;
  }

  return branches.join('');
}

/**
 * Converts `<@switch>` blocks into `<template data-ax-switch="...">` markup
 * understood by `ListManager`.
 * @param {string} template - The HTML template string.
 * @returns {string} The processed template.
 */
export function processSwitchBlocks(template) {
  if (typeof template !== 'string' || !/@switch/i.test(template)) return template;

  let current = template;
  while (true) {
    const tagRegex = /(<@switch\b)|(<\/\s*@switch\s*>)/gi;
    const tags = [];
    let match;

    while ((match = tagRegex.exec(current)) !== null) {
      if (match[1]) {
        const end = scanTagEnd(current, match.index);
        if (end === -1) break;
        const subject = current.slice(match.index + '<@switch'.length, end).trim();
        tags.push({ type: 'start', index: match.index, length: end + 1 - match.index, subject });
        tagRegex.lastIndex = end + 1;
      } else {
        tags.push({ type: 'end', index: match.index, length: match[0].length });
      }
    }

    if (tags.length === 0) break;

    const stack = [];
    let innerPair = null;
    for (const tag of tags) {
      if (tag.type === 'start') {
        stack.push(tag);
      } else {
        const start = stack.pop();
        if (start) {
          innerPair = { start, end: tag };
          break;
        }
      }
    }

    if (!innerPair) break;

    const bodyStart = innerPair.start.index + innerPair.start.length;
    const bodyEnd = innerPair.end.index;
    const rawBody = current.slice(bodyStart, bodyEnd);
    const rewrittenBody = rewriteSwitchBody(rawBody);
    const replacement = `<template data-ax-switch="${escapeAttr(innerPair.start.subject)}">${rewrittenBody}</template>`;
    current = current.slice(0, innerPair.start.index) + replacement + current.slice(innerPair.end.index + innerPair.end.length);
  }

  return current;
}
