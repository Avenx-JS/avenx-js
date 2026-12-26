/**
 * @file cssBlocks.js
 * @description Scans and scopes `<@css>` blocks and top-level at-rules.
 * @module lib/compiler/parser/extract/cssBlocks
 */

import { collectKeyframes, scopeKeyframes } from '../../StyleProcessor.js';
import { NESTING_AT_RULES } from '../../style/atRules.js';

/**
 * The at-rule token at the start of a selector, or '' when it is a block name.
 * @param {string} selector - Text before a `{`.
 * @returns {string} Lowercase `@media`-style name.
 */
function atRuleName(selector) {
  const match = String(selector).match(/^@[A-Za-z-]+/);
  return match ? match[0].toLowerCase() : '';
}

/**
 * Index of the first `;` that is not inside a string, or -1.
 * @param {string} text - A possible at-rule statement.
 * @returns {number} The semicolon index.
 */
function statementSemicolon(text) {
  let quote = null;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quote) {
      if (char === '\\') {
        index++;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === ';') return index;
  }
  return -1;
}

/**
 * Splits `@import "x"; box` into the statement and the real block name.
 * A prelude such as `@media (max-width: 600px)` has no semicolon, so it stays whole.
 * @param {string} namePart - Text between the previous block and `{`.
 * @returns {{statements: string[], name: string}} Peeled statements and the block name.
 */
function peelBracelessAtRules(namePart) {
  const statements = [];
  let rest = namePart.trim();
  while (rest.startsWith('@')) {
    const end = statementSemicolon(rest);
    if (end === -1) break;
    const after = rest.slice(end + 1).trim();
    if (!after) break;
    statements.push(rest.slice(0, end + 1).trim());
    rest = after;
  }
  return { statements, name: rest };
}

/**
 * Joins two CSS bodies and inserts `;` when the first declaration would touch the next rule.
 * @param {string} previous - The body already stored for this block.
 * @param {string} next - The body to append.
 * @returns {string} The combined body.
 */
function joinCssBodies(previous, next) {
  const trimmed = previous.trimEnd();
  const needsSemicolon = trimmed && !trimmed.endsWith(';') && !trimmed.endsWith('}');
  const head = needsSemicolon ? `${trimmed};` : previous;
  return `${head}\n${next}`;
}

/**
 * Nests `body` inside each prelude, innermost last.
 * @param {string} body - CSS to wrap.
 * @param {string[]} preludes - At-rule headers, outer first.
 * @returns {string} The wrapped CSS.
 */
function wrapWithAtRules(body, preludes) {
  let wrapped = body.trim();
  for (let index = preludes.length - 1; index >= 0; index--) {
    wrapped = `${preludes[index]} {\n${wrapped}\n}`;
  }
  return wrapped;
}

/**
 * Splits a `<@css>` body into `{ name, body, lineOffset }` blocks.
 *
 * The name is whatever sits before `{`. A top-level `@media` therefore arrives
 * here with that whole prelude as its name; the caller decides it is an
 * at-rule rather than a style block.
 * @param {string} inner - Stylesheet text inside `<@css>`.
 * @returns {Array<{name: string, body: string, lineOffset: number, braceless: (boolean|undefined)}>} The blocks.
 */
export function scanCssBlocks(inner) {
  const blocks = [];
  let depth = 0;
  let currentName = '';
  let currentBody = '';
  let inBlock = false;
  let inString = null;
  let inComment = false;
  let blockStartLineOffset = 0;
  let bodyStartLineOffset = null;
  let currentLineOffset = 0;
  let lastTopLevelEnd = 0;

  for (let i = 0; i < inner.length; i++) {
    const char = inner[i];
    if (char === '\n') {
      currentLineOffset++;
    }

    if (inComment) {
      if (char === '*' && inner[i + 1] === '/') {
        inComment = false;
        i++;
      }
      continue;
    }

    if (char === '/' && inner[i + 1] === '*') {
      inComment = true;
      i++;
      continue;
    }

    if (inString) {
      const toAppend = char;
      let nextToAppend = '';
      if (char === '\\') {
        if (i + 1 < inner.length) {
          nextToAppend = inner[i + 1];
          if (inner[i + 1] === '\n') currentLineOffset++;
          i++;
        }
      } else if (char === inString) {
        inString = null;
      }
      if (inBlock) {
        if (bodyStartLineOffset === null && !/\s/.test(toAppend)) bodyStartLineOffset = currentLineOffset;
        currentBody += toAppend + nextToAppend;
      }
    } else if (char === '"' || char === "'") {
      inString = char;
      if (inBlock) currentBody += char;
    } else if (char === '{' && depth === 0) {
      const namePart = inner
        .slice(lastTopLevelEnd, i)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .trim();
      const peeled = peelBracelessAtRules(namePart);
      for (const statement of peeled.statements) {
        blocks.push({ name: statement, body: '', braceless: true, lineOffset: currentLineOffset });
      }
      currentName = peeled.name;
      blockStartLineOffset = currentLineOffset;
      bodyStartLineOffset = null;
      inBlock = true;
      depth++;
    } else if (char === '{') {
      depth++;
      if (inBlock && bodyStartLineOffset === null && !/\s/.test(char)) bodyStartLineOffset = currentLineOffset;
      currentBody += char;
    } else if (char === '}') {
      depth--;
      if (depth === 0) {
        if (currentName) {
          blocks.push({
            name: currentName,
            body: currentBody.trim(),
            lineOffset: blockStartLineOffset,
            bodyLineOffset: bodyStartLineOffset ?? blockStartLineOffset,
          });
        }
        currentBody = '';
        currentName = '';
        inBlock = false;
        lastTopLevelEnd = i + 1;
      } else {
        currentBody += char;
      }
    } else if (inBlock) {
      if (bodyStartLineOffset === null && !/\s/.test(char)) bodyStartLineOffset = currentLineOffset;
      currentBody += char;
    }
  }

  const tail = inner
    .slice(lastTopLevelEnd)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim();
  if (tail.startsWith('@')) {
    const tailLine = inner.slice(0, lastTopLevelEnd).split('\n').length - 1;
    blocks.push({ name: tail, body: '', braceless: true, lineOffset: tailLine });
  }

  return blocks;
}

/**
 * Scopes a `@keyframes` declared at the top level of `<@css>`, recording it on
 * `desBlocks` so every block in the stylesheet rewrites references to the scoped name.
 * @param {object} styleProcessor - The stylesheet builder.
 * @param {{name: string, body: string}} block - The at-rule block.
 * @param {object} desBlocks - Named style blocks for the component.
 * @param {string} componentName - The component name, part of the hash.
 * @returns {string} The at-rule with its header scoped and its body unchanged.
 */
export function scopeTopLevelKeyframes(styleProcessor, block, desBlocks, componentName) {
  const text = `${block.name} {\n${block.body}\n}`;
  const hash = styleProcessor.getHash(text, componentName);
  if (!desBlocks._topLevelKeyframes) {
    Object.defineProperty(desBlocks, '_topLevelKeyframes', {
      value: new Map(),
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  const shared = desBlocks._topLevelKeyframes;
  for (const [name, scopedName] of collectKeyframes(text, hash)) {
    if (!shared.has(name)) shared.set(name, scopedName);
  }
  return scopeKeyframes(text, hash, shared);
}

/**
 * Stores named blocks and keeps at-rules out of the block map.
 * @param {object} styleProcessor - The stylesheet builder.
 * @param {Array<{name: string, body: string, lineOffset: number, braceless: (boolean|undefined)}>} blocks - Blocks from {@link scanCssBlocks}.
 * @param {object} desBlocks - Named style blocks for the component.
 * @param {string} desPath - Stylesheet path.
 * @param {number} baseLine - Line where `blocks` begin.
 * @param {string} rawGlobalCss - `<@global>` text a preprocessor may need.
 * @param {string[]} preludes - At-rule headers already wrapped around `blocks`.
 * @param {string} [componentName] - The component name, part of the keyframe hash.
 * @returns {void}
 */
export function absorbCssBlocks(
  styleProcessor,
  blocks,
  desBlocks,
  desPath,
  baseLine,
  rawGlobalCss,
  preludes,
  componentName = '',
) {
  for (const block of blocks) {
    if (block.braceless) {
      const rule = preludes.length > 0 ? wrapWithAtRules(block.name, preludes) : block.name;
      styleProcessor.addGlobalCSS(rule, desPath, baseLine + block.lineOffset);
      continue;
    }

    const head = atRuleName(block.name);
    if (head && NESTING_AT_RULES.has(head)) {
      const inner = scanCssBlocks(block.body);
      const next = preludes.concat(block.name);
      if (inner.length === 0) {
        styleProcessor.addGlobalCSS(wrapWithAtRules(block.body, next), desPath, baseLine + block.lineOffset);
      } else {
        absorbCssBlocks(
          styleProcessor,
          inner,
          desBlocks,
          desPath,
          baseLine + block.lineOffset,
          rawGlobalCss,
          next,
          componentName,
        );
      }
      continue;
    }

    if (head) {
      const isKeyframes = head === '@keyframes' || head === '@-webkit-keyframes';
      const text = isKeyframes
        ? scopeTopLevelKeyframes(styleProcessor, block, desBlocks, componentName)
        : `${block.name} {\n${block.body}\n}`;
      const rule = wrapWithAtRules(text, preludes);
      styleProcessor.addGlobalCSS(rule, desPath, baseLine + block.lineOffset);
      continue;
    }

    let finalBody = block.body;
    if (styleProcessor.options && styleProcessor.options.preprocessor) {
      finalBody = styleProcessor.preprocessBlock(rawGlobalCss, finalBody, styleProcessor.options.preprocessor);
    }
    if (preludes.length > 0) {
      finalBody = wrapWithAtRules(finalBody, preludes);
    }

    if (desBlocks[block.name]) {
      desBlocks[block.name] = joinCssBodies(desBlocks[block.name], finalBody);
      continue;
    }

    desBlocks[block.name] = finalBody;
    if (!desBlocks._sourceMapInfo) {
      Object.defineProperty(desBlocks, '_sourceMapInfo', {
        value: {},
        writable: true,
        enumerable: false,
        configurable: true,
      });
    }
    desBlocks._sourceMapInfo[block.name] = {
      startLine: baseLine + block.lineOffset,
      bodyStartLine: baseLine + (block.bodyLineOffset ?? block.lineOffset),
      sourceFile: desPath,
    };
  }
}
