/**
 * @file conditionalArms.js
 * @description Where each arm of an `<@if>` chain starts and ends in a template.
 *
 * The arms of one chain never render together, so a static id repeated in two
 * of them is not a duplicate (AVX_W30). The arms are found with the same rules
 * {@link parseHTML} applies, read from the same markup lexer, so the ranges
 * agree with the tree the compiler builds:
 *
 * - `<@elseif>`, `<@elif>` and `<@else>` end the arm open right before them
 *   and continue its chain, as `<li>` ends the previous `<li>`;
 * - `</@if>` ends the chain, whichever arm is open;
 * - an arm closed on its own (`</@if>`, `</@elseif>`, `</@else>`) is continued
 *   by an `<@elseif>` or `<@else>` that follows it with only whitespace in
 *   between, the way the IR builder groups sibling arms.
 * @module lib/compiler/parser/validate/conditionalArms
 */

import { tokenizeMarkup } from '../../../core/utils/markupLexer.js';
import { buildVoidTagsSet } from '../htmlTree.js';

const CHAIN_TAGS = new Set(['@if', '@elseif', '@elif', '@else']);
const CONTINUATION_TAGS = new Set(['@elseif', '@elif', '@else']);

/**
 * Collects the arms of every conditional chain in a template.
 * @param {string} template - The template markup.
 * @param {string[]} [customVoidTags] - Extra void tags configured for the project.
 * @returns {Array<{chain: number, arm: number, start: number, end: number}>}
 *   One entry per arm. Arms of the same chain share `chain`; `arm` counts from
 *   0 in source order. `start` is the offset of the arm's tag and `end` the
 *   offset where the arm ends (exclusive).
 */
export function collectConditionalArms(template, customVoidTags = []) {
  const arms = [];
  if (!template) return arms;

  const voidTags = buildVoidTagsSet(customVoidTags);
  const stack = [];
  // The arm a close tag just ended, while a continuation may still follow it.
  let closed = null;
  let nextChain = 0;

  for (const token of tokenizeMarkup(template)) {
    if (token.type === 'text' && !token.unterminated && template.slice(token.start, token.end).trim() === '') {
      continue;
    }

    if (token.type === 'open' && !token.unterminated) {
      const name = String(token.name || '').toLowerCase();
      let arm = null;
      if (CHAIN_TAGS.has(name)) {
        const top = stack[stack.length - 1];
        let chain = nextChain;
        let index = 0;
        if (CONTINUATION_TAGS.has(name) && top && top.arm) {
          top.arm.end = token.start;
          stack.pop();
          chain = top.arm.chain;
          index = top.arm.arm + 1;
        } else if (CONTINUATION_TAGS.has(name) && closed && closed.depth === stack.length) {
          chain = closed.arm.chain;
          index = closed.arm.arm + 1;
        } else {
          nextChain++;
        }
        arm = { chain, arm: index, start: token.start, end: template.length };
        arms.push(arm);
      }
      closed = null;
      if (!token.selfClosing && !voidTags.has(name)) {
        stack.push({ name, arm });
      } else if (arm) {
        arm.end = token.end;
      }
      continue;
    }

    if (token.type === 'close' && !token.unterminated) {
      const wanted = template
        .slice(token.start + 2, token.end - 1)
        .replace(/\s+/g, '')
        .toLowerCase();
      let found = -1;
      for (let j = stack.length - 1; j >= 0; j--) {
        if (stack[j].name === wanted || (wanted === '@if' && CHAIN_TAGS.has(stack[j].name))) {
          found = j;
          break;
        }
      }
      closed = null;
      if (found !== -1) {
        const target = stack[found];
        while (stack.length > found) {
          const entry = stack.pop();
          if (entry.arm) entry.arm.end = token.start;
        }
        if (target.arm) closed = { arm: target.arm, depth: found };
      }
      continue;
    }

    closed = null;
  }

  return arms;
}

/**
 * Returns the arms that contain an offset, outermost first.
 * @param {Array<{chain: number, arm: number, start: number, end: number}>} arms - From {@link collectConditionalArms}.
 * @param {number} offset - An offset into the same template.
 * @returns {Array<{chain: number, arm: number, start: number, end: number}>} The enclosing arms.
 */
export function armsAt(arms, offset) {
  return arms.filter((arm) => arm.start <= offset && offset < arm.end);
}

/**
 * Whether two places can never render at the same time because they sit in
 * different arms of the same conditional chain.
 * @param {Array<{chain: number, arm: number}>} a - Arms enclosing the first place.
 * @param {Array<{chain: number, arm: number}>} b - Arms enclosing the second place.
 * @returns {boolean} True when some chain encloses both, in different arms.
 */
export function inExclusiveArms(a, b) {
  return a.some((left) => b.some((right) => left.chain === right.chain && left.arm !== right.arm));
}
