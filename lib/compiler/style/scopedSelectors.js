/**
 * @file Parses scoped style selectors and conservatively checks them against
 * the component template (AVX_W92).
 */

import { tokenizeMarkup } from '../../core/utils/markupLexer.js';
import { stripCssComments } from './comments.js';
import { isNestingAtRuleHeader } from './atRules.js';

const PLAIN_TAG = /^[a-z][a-z0-9]*$/;
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);
const RAW_TEXT_TAGS = new Set(['iframe', 'noscript', 'script', 'style', 'template', 'textarea', 'title']);

/**
 * Splits a CSS value list at top-level commas.
 * @param {string} text - The text to split.
 * @returns {string[]} The items, trimmed.
 */
function splitTopLevel(text) {
  const items = [];
  let current = '';
  let quote = null;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      current += char;
      if (char === '\\' && i + 1 < text.length) current += text[++i];
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
    } else if (char === '(') {
      paren++;
      current += char;
    } else if (char === ')') {
      paren = Math.max(0, paren - 1);
      current += char;
    } else if (char === '[') {
      bracket++;
      current += char;
    } else if (char === ']') {
      bracket = Math.max(0, bracket - 1);
      current += char;
    } else if (char === '{') {
      brace++;
      current += char;
    } else if (char === '}') {
      brace = Math.max(0, brace - 1);
      current += char;
    } else if (char === ',' && paren === 0 && bracket === 0 && brace === 0) {
      items.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  if (current.trim()) items.push(current.trim());
  return items;
}

/**
 * Removes one quoted literal and returns its content, or null.
 * @param {string} text - A quoted CSS/JS string.
 * @returns {string|null} The unquoted value.
 */
function unquote(text) {
  if (text.length < 2) return null;
  const quote = text[0];
  if ((quote !== '"' && quote !== "'") || text[text.length - 1] !== quote) return null;
  return text.slice(1, -1);
}

/**
 * Reads literal class names from a `:class` expression. Returns wildcard when
 * the expression can produce a class the compiler cannot name.
 * @param {string|null} value - The expression as written.
 * @returns {{classes: Set<string>, wildcard: boolean}} Literal classes or wildcard.
 */
function dynamicClasses(value) {
  if (value === null || typeof value !== 'string') return { classes: new Set(), wildcard: true };
  const text = value.trim();
  const classes = new Set();
  if (!text) return { classes, wildcard: false };
  if (text.includes('+') || text.includes('${') || text.includes('`')) return { classes, wildcard: true };

  if (text.startsWith('{') && text.endsWith('}')) {
    const inner = text.slice(1, -1);
    if (inner.includes('...')) return { classes, wildcard: true };
    for (const part of splitTopLevel(inner)) {
      if (!part) continue;
      let colon = -1;
      let quote = null;
      let depth = 0;
      for (let i = 0; i < part.length; i++) {
        const char = part[i];
        if (quote) {
          if (char === '\\') i++;
          else if (char === quote) quote = null;
          continue;
        }
        if (char === '"' || char === "'") quote = char;
        else if (char === '(' || char === '[' || char === '{') depth++;
        else if (char === ')' || char === ']' || char === '}') depth--;
        else if (char === ':' && depth === 0) {
          colon = i;
          break;
        }
      }
      if (colon === -1) return { classes, wildcard: true };
      const rawKey = part.slice(0, colon).trim();
      const key = unquote(rawKey) ?? (/^[A-Za-z_$][\w$-]*$/.test(rawKey) ? rawKey : null);
      if (key === null || !key) return { classes, wildcard: true };
      classes.add(key);
    }
    return { classes, wildcard: false };
  }

  if (text.startsWith('[') && text.endsWith(']')) {
    const inner = text.slice(1, -1);
    for (const part of splitTopLevel(inner)) {
      if (!part) continue;
      const strings = part.match(/(["'])(?:\\.|(?!\1)[^\\])*\1/g) || [];
      for (const literal of strings) {
        const unquoted = unquote(literal);
        if (unquoted) for (const token of unquoted.split(/\s+/)) if (token) classes.add(token);
      }
      const rest = part.replace(/(["'])(?:\\.|(?!\1)[^\\])*\1/g, '').replace(/\b(?:true|false|null)\b/g, '');
      if (/[A-Za-z_$]/.test(rest)) return { classes, wildcard: true };
    }
    return { classes, wildcard: false };
  }

  return { classes, wildcard: true };
}

/**
 * Reads one template element's classes and rejects attributes the analysis
 * cannot trust.
 * @param {object} token - The open-tag token.
 * @returns {{classes: Set<string>, wildcard: boolean}|null} Class facts, or null.
 */
function elementClasses(token) {
  const classes = new Set();
  let wildcard = false;
  const attrs = token.attrs || [];
  const cssIndex = attrs.findIndex((attr) => attr.name === '@css');
  let seenClass = 0;
  for (let i = 0; i < attrs.length; i++) {
    if (cssIndex >= 0 && (i === cssIndex || i === cssIndex + 1)) continue;
    const attr = attrs[i];
    const raw = attr.name;
    const lower = raw.toLowerCase();
    const value = attr.value;
    if (/^@|^on[a-z]+$/i.test(raw)) return null;
    if (lower === 'data-ax-class') {
      wildcard = true;
      continue;
    }
    if (lower.startsWith('data-ax-') || /^(transition|key|ref|is|slot)$/.test(lower)) return null;
    if (/^(v-|x-)/.test(lower)) return null;
    if (raw.includes(':') && lower !== ':class') return null;
    if (lower === ':class') {
      const parsed = dynamicClasses(value);
      if (parsed.wildcard) wildcard = true;
      for (const name of parsed.classes) classes.add(name);
      continue;
    }
    if (value !== null && value.includes('{{')) {
      if (lower === 'class') {
        wildcard = true;
        for (const part of value.split(/\s+/)) if (part && !part.includes('{{')) classes.add(part);
        continue;
      }
      return null;
    }
    if (lower === 'class') {
      seenClass++;
      if (seenClass > 1 || (value !== null && value.includes('&'))) return null;
      for (const name of (value || '').split(/\s+/)) if (name) classes.add(name);
    }
  }
  return { classes, wildcard };
}

/**
 * Reads the template into element nodes with parent/child links, rejecting any
 * structure or attribute the static analysis cannot trust.
 * @param {string} html - The template markup.
 * @returns {{byStart: Map<number, object>, roots: object[], dynamicWildcard: boolean}|null}
 *   The parsed template, or null when it must be skipped.
 */
export function readTemplate(html) {
  const byStart = new Map();
  const roots = [];
  const stack = [];
  let dynamicWildcard = false;
  for (const token of tokenizeMarkup(html)) {
    if (token.type === 'open') {
      const name = token.name.toLowerCase();
      if (name === '@css') continue;
      if (name === 'slot' || name.startsWith('@') || RAW_TEXT_TAGS.has(name) || token.unterminated) return null;
      if (!PLAIN_TAG.test(token.name)) return null;
      const facts = elementClasses(token);
      if (!facts) return null;
      const parent = stack[stack.length - 1] || null;
      const node = { name, classes: facts.classes, start: token.start, parent, children: [], siblings: [] };
      if (facts.wildcard) dynamicWildcard = true;
      if (parent) parent.children.push(node);
      else roots.push(node);
      byStart.set(token.start, node);
      if (!token.selfClosing && !VOID_TAGS.has(name)) stack.push(node);
    } else if (token.type === 'close') {
      const name = token.name.toLowerCase();
      if (name === '@css') continue;
      const top = stack.pop();
      if (!top || top.name !== name) return null;
    }
  }
  if (stack.length > 0) return null;
  for (const root of roots) {
    const link = (node, siblings) => {
      node.siblings = siblings;
      for (const child of node.children) link(child, node.children);
    };
    link(root, roots);
  }
  return { byStart, roots, dynamicWildcard };
}

/**
 * Splits a selector into compound selectors and combinators.
 * @param {string} selector - One CSS selector.
 * @returns {Array<{type: 'compound'|'comb', value: string}>|null} Tokens, or null.
 */
function selectorTokens(selector) {
  const tokens = [];
  let current = '';
  let pendingSpace = false;
  let quote = null;
  let paren = 0;
  let bracket = 0;
  const flush = () => {
    if (current) {
      tokens.push({ type: 'compound', value: current });
      current = '';
    }
  };
  for (let i = 0; i < selector.length; i++) {
    const char = selector[i];
    if (quote) {
      current += char;
      if (char === '\\' && i + 1 < selector.length) current += selector[++i];
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
    } else if (char === '(') {
      paren++;
      current += char;
    } else if (char === ')') {
      paren = Math.max(0, paren - 1);
      current += char;
    } else if (char === '[') {
      bracket++;
      current += char;
    } else if (char === ']') {
      bracket = Math.max(0, bracket - 1);
      current += char;
    } else if (paren === 0 && bracket === 0 && /\s/.test(char)) {
      flush();
      if (tokens.length > 0 && tokens[tokens.length - 1].type === 'compound') pendingSpace = true;
    } else if (paren === 0 && bracket === 0 && '>+~'.includes(char)) {
      flush();
      pendingSpace = false;
      if (tokens.length === 0 || tokens[tokens.length - 1].type === 'comb') return null;
      tokens.push({ type: 'comb', value: char });
    } else {
      if (current === '' && pendingSpace) {
        if (tokens.length > 0 && tokens[tokens.length - 1].type === 'compound') {
          tokens.push({ type: 'comb', value: ' ' });
        }
        pendingSpace = false;
      }
      current += char;
    }
  }
  flush();
  if (tokens.length === 0 || tokens[tokens.length - 1].type === 'comb') return null;
  if (tokens[0].type === 'comb') return null;
  for (let i = 0; i < tokens.length; i++) {
    if (i % 2 === 0 && tokens[i].type !== 'compound') return null;
    if (i % 2 === 1 && tokens[i].type !== 'comb') return null;
  }
  return tokens;
}

/**
 * Parses one compound selector into base tag/class requirements.
 * @param {string} text - The compound selector.
 * @returns {{host: boolean, tag: string|null, classes: string[]}|null} The base selector.
 */
function parseCompound(text) {
  const compound = { host: false, tag: null, classes: [] };
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '&') {
      if (compound.host) return null;
      compound.host = true;
      i++;
      continue;
    }
    if (char === ':') {
      i++;
      if (text[i] === ':') i++;
      let name = '';
      while (i < text.length && /[\w-]/.test(text[i])) name += text[i++];
      if (!name) return null;
      if (text[i] === '(') {
        let depth = 1;
        i++;
        let quote = null;
        while (i < text.length && depth > 0) {
          const c = text[i++];
          if (quote) {
            if (c === '\\') i++;
            else if (c === quote) quote = null;
          } else if (c === '"' || c === "'") quote = c;
          else if (c === '(') depth++;
          else if (c === ')') depth--;
        }
        if (depth !== 0) return null;
      }
      continue;
    }
    if (char === '.') {
      i++;
      let name = '';
      while (i < text.length && /[\w-]/.test(text[i])) name += text[i++];
      if (!name) return null;
      compound.classes.push(name);
      continue;
    }
    if (/[A-Za-z]/.test(char) && i === 0 && !compound.host && !compound.tag) {
      let name = '';
      while (i < text.length && /[\w-]/.test(text[i])) name += text[i++];
      if (!PLAIN_TAG.test(name)) return null;
      compound.tag = name.toLowerCase();
      continue;
    }
    return null;
  }
  return compound;
}

/**
 * Parses a selector list and normalises each selector into a scoped chain.
 * @param {string} selectorList - The selector prelude.
 * @returns {Array<Array<{compound: object, comb: string|null}>>} Chains; a
 *   selector that cannot be decided is omitted.
 */
function parseSelectorChains(selectorList) {
  const chains = [];
  for (const selector of splitTopLevel(selectorList)) {
    if (!selector) continue;
    if (/(?:::v-deep|:deep|:global|::global)(?=[\s(>+~.,#:]|$)/.test(selector)) continue;
    if (selector.includes('\\')) continue;
    const tokens = selectorTokens(selector);
    if (!tokens) continue;
    const compounds = tokens.filter((t) => t.type === 'compound').map((t) => parseCompound(t.value));
    if (compounds.some((c) => c === null)) continue;
    const ampIndex = compounds.findIndex((c) => c.host);
    if (ampIndex !== -1) {
      if (ampIndex !== 0 || compounds.slice(1).some((c) => c.host)) continue;
    } else {
      const first = compounds[0];
      if (first.tag !== null) continue;
      first.host = true;
    }
    const chain = [];
    let compoundIndex = 0;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type === 'comb') {
        chain[chain.length - 1].comb = tokens[i].value;
      } else {
        chain.push({ compound: compounds[compoundIndex++], comb: null });
      }
    }
    if (chain.length === 0 || chain[0].compound.host !== true) continue;
    chains.push(chain);
  }
  return chains;
}

/**
 * Checks a single compound against a template node.
 * @param {object} node - The template element.
 * @param {object} compound - The parsed compound.
 * @param {object} template - The parsed template.
 * @returns {'match'|'no'|'unknown'} The verdict.
 */
function matchCompound(node, compound, template) {
  if (compound.tag && node.name !== compound.tag) return 'no';
  if (compound.classes.length > 0) {
    if (template.dynamicWildcard) return 'unknown';
    for (const name of compound.classes) {
      if (!node.classes.has(name)) return 'no';
    }
  }
  return 'match';
}

/**
 * Lists descendants of a node.
 * @param {object} node - The ancestor.
 * @returns {object[]} Descendants in document order.
 */
function descendants(node) {
  const out = [];
  const visit = (current) => {
    for (const child of current.children) {
      out.push(child);
      visit(child);
    }
  };
  visit(node);
  return out;
}

/**
 * Applies a combinator to one node.
 * @param {object} node - The current node.
 * @param {string} comb - The combinator.
 * @returns {object[]} Candidate nodes.
 */
function candidatesFor(node, comb) {
  if (comb === ' ') return descendants(node);
  if (comb === '>') return node.children;
  const siblings = node.siblings || [];
  const index = siblings.indexOf(node);
  if (index === -1) return [];
  if (comb === '+') return index + 1 < siblings.length ? [siblings[index + 1]] : [];
  if (comb === '~') return siblings.slice(index + 1);
  return [];
}

/**
 * Decides whether a scoped selector can match any host element.
 * @param {string} selector - One CSS selector.
 * @param {object[]} hosts - Template nodes carrying the block scope.
 * @param {object} template - The parsed template.
 * @returns {'match'|'no'|'unknown'} The verdict.
 */
export function selectorVerdict(selector, hosts, template) {
  const chains = parseSelectorChains(selector);
  if (chains.length === 0) return 'unknown';
  for (const chain of chains) {
    for (const host of hosts) {
      const first = matchCompound(host, chain[0].compound, template);
      if (first === 'unknown') return 'unknown';
      if (first === 'no') continue;
      let current = [host];
      let failed = false;
      for (let i = 1; i < chain.length; i++) {
        const next = [];
        let unknown = false;
        for (const node of current) {
          for (const candidate of candidatesFor(node, chain[i - 1].comb)) {
            const verdict = matchCompound(candidate, chain[i].compound, template);
            if (verdict === 'unknown') unknown = true;
            else if (verdict === 'match') next.push(candidate);
          }
        }
        if (unknown) return 'unknown';
        if (next.length === 0) {
          failed = true;
          break;
        }
        current = next;
      }
      if (!failed) return 'match';
    }
  }
  return 'no';
}

/**
 * Counts newlines before an offset.
 * @param {string} text - The text.
 * @param {number} offset - The character offset.
 * @returns {number} Newline count.
 */
function newlinesBefore(text, offset) {
  let count = 0;
  for (let i = 0; i < offset && i < text.length; i++) if (text[i] === '\n') count++;
  return count;
}

/**
 * Finds the matching closing brace for an opening brace.
 * @param {string} css - CSS text.
 * @param {number} openIndex - Index of `{`.
 * @returns {number} Index of `}`, or -1.
 */
function matchingBrace(css, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < css.length; i++) {
    const char = css[i];
    if (quote) {
      if (char === '\\') i++;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '{') depth++;
    else if (char === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Walks rules in a CSS body and records every element selector with its line.
 * Declarations, keyframes and non-nesting at-rules are not selectors.
 * @param {string} css - CSS text.
 * @param {number} baseLine - One-based line of the first character.
 * @param {Array<{selector: string, line: number}>} out - Results sink.
 * @returns {void}
 */
function collectRules(css, baseLine, out) {
  let segmentStart = 0;
  let quote = null;
  for (let i = 0; i < css.length; i++) {
    const char = css[i];
    if (quote) {
      if (char === '\\') i++;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '{') {
      const rawPrelude = css.slice(segmentStart, i);
      const prelude = rawPrelude.trim();
      const leading = rawPrelude.length - rawPrelude.trimStart().length;
      const line = baseLine + newlinesBefore(css, segmentStart + leading);
      const close = matchingBrace(css, i);
      if (close === -1) return;
      if (prelude.startsWith('@')) {
        if (isNestingAtRuleHeader(prelude)) {
          collectRules(css.slice(i + 1, close), baseLine + newlinesBefore(css, i + 1), out);
        }
      } else if (prelude) {
        for (const selector of splitTopLevel(prelude)) {
          if (selector) out.push({ selector, line });
        }
      }
      i = close;
      segmentStart = i + 1;
      continue;
    }
    if (char === ';' || char === '}') segmentStart = i + 1;
  }
}

/**
 * Extracts element selectors from a preprocessed style block body.
 * @param {string} body - The block body (already preprocessed).
 * @param {number} [startLine] - One-based line of the first body character.
 * @returns {Array<{selector: string, line: number}>} Selectors and their lines.
 */
export function parseStyleSelectors(body, startLine = 1) {
  const css = stripCssComments(String(body || ''));
  const out = [];
  collectRules(css, startLine, out);
  return out;
}
