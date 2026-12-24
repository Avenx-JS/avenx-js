/**
 * @file Finds simple nested class rules in a style block that no statically known host matches (AVX_W92).
 */

import { tokenizeMarkup } from '../../core/utils/markupLexer.js';
import { stripCssComments } from './comments.js';

const SIMPLE_CLASS = /^\.([A-Za-z_][\w-]*)$/;
const PLAIN_TAG = /^[a-z][a-z0-9]*$/;
const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);
// Elements whose content the lexer does not read as markup, so the structure cannot be trusted.
const RAW_TEXT_TAGS = new Set(['iframe', 'noscript', 'script', 'style', 'template', 'textarea', 'title']);

/**
 * Lists the classes of the simple nested rules of a named block body.
 *
 * A rule directly inside a named block is compiled as `.avenx-<hash>` followed
 * by its selector, so `.badge { }` becomes `.avenx-<hash>.badge`: it applies only
 * to an element that carries the block's class and `badge`. Only top-level rules
 * whose whole selector is one class name are returned. Any other rule is ignored,
 * since it cannot make a simple rule match and cannot be decided here either way.
 *
 * The body is not analysed at all, and `null` is returned, when it contains an
 * at-rule, a string, an escape, or unbalanced braces.
 * @param {string} body - The block body as written in `<@css>`, before any preprocessing.
 * @returns {string[]|null} The class names of the simple rules, or `null` when unanalysable.
 */
export function simpleNestedClasses(body) {
  const css = stripCssComments(String(body));
  if (/[@\\"'`]/.test(css)) return null;

  const names = [];
  let depth = 0;
  let prelude = '';
  for (const char of css) {
    if (char === '{') {
      if (depth === 0) {
        const match = SIMPLE_CLASS.exec(prelude.trim());
        if (match) names.push(match[1]);
      }
      prelude = '';
      depth++;
    } else if (char === '}') {
      if (depth === 0) return null;
      depth--;
      prelude = '';
    } else if (depth === 0) {
      if (char === ';') prelude = '';
      else prelude += char;
    }
  }
  return depth === 0 ? names : null;
}

/**
 * Whether the template as a whole is static enough to decide a class by reading it.
 *
 * It is not when it has a directive tag (`<@for>`, `<@if>`, ...), a slot, an event
 * handler (`@click`, or an inline `onclick="..."`), a custom directive attribute,
 * a binding (`:class`, `use:x`), a data-ax attribute, a transition, a key or a
 * ref, a component or custom-element tag, or an interpolation inside an attribute
 * value. Each of those can add or change classes at runtime or move content from
 * outside the template.
 * @param {string} html - The template.
 * @returns {boolean} `true` when the template is static.
 */
function templateIsStatic(html) {
  if (/<@(?!css\b)/.test(html)) return false;
  if (/<\/?slot\b|@slot\b|\sslot=/.test(html)) return false;
  if (/\s@(?!css\b)[\w-]/.test(html)) return false;
  if (/\son[a-z]+\s*=/i.test(html)) return false;
  if (/\s:[A-Za-z_][\w-]*\s*=|\s[\w-]+:[\w-]+\s*=/.test(html)) return false;
  if (/\sdata-ax-|\s(transition|key|ref|is)\s*=/.test(html)) return false;
  if (/<\/?([A-Z]\w*|[a-z][\w]*-[\w-]*)[\s/>]/.test(html)) return false;
  if (/="[^"]*\{\{/.test(html)) return false;
  return true;
}

/**
 * Reads the element structure with the markup lexer, and returns the nesting
 * depth of every open tag. Returns `null`, so nothing is decided, when the
 * structure is not one the analysis can trust: a mismatched or unclosed element
 * (including one a browser would close implicitly), a stray close tag, a raw
 * text element, or a directive other than the `@css` tag.
 * @param {string} html - The template.
 * @returns {Map<number, number>|null} Depth by open-tag start offset, or `null`.
 */
function scanStructure(html) {
  const depths = new Map();
  const stack = [];
  for (const token of tokenizeMarkup(html)) {
    if (token.type === 'open') {
      const name = token.name.toLowerCase();
      if ((name.startsWith('@') && name !== '@css') || RAW_TEXT_TAGS.has(name)) return null;
      depths.set(token.start, stack.length);
      if (!token.selfClosing && !VOID_TAGS.has(name)) stack.push(name);
    } else if (token.type === 'close') {
      if (stack.pop() !== token.name.toLowerCase()) return null;
    }
  }
  return stack.length === 0 ? depths : null;
}

/**
 * Reads the static class tokens of every target, or `null` when any target is
 * not decidable: a component or non-plain tag, a target at the template's top
 * level (it can receive classes from a parent), several `class` attributes, a
 * `class` value with an entity (the browser decodes it, the source does not
 * show the result), or an attribute that could carry a runtime class.
 * @param {object[]} targets - The open-tag tokens carrying the block's scoped hash.
 * @param {Map<number, number>} depths - Depth by open-tag start offset.
 * @returns {Set<string>|null} Every class token present on a target, or `null`.
 */
function staticTargetClasses(targets, depths) {
  const classes = new Set();
  for (const target of targets) {
    const depth = depths.get(target.start);
    if (!PLAIN_TAG.test(target.name) || depth === undefined || depth === 0) return null;
    const attrs = target.attrs || [];
    const cssIndex = attrs.findIndex((attr) => attr.name === '@css');
    let seenClass = 0;
    for (let i = 0; i < attrs.length; i++) {
      // The `@css` attribute and its block name are not the element's own attributes.
      // The tag form has no `@css` attribute, so there is nothing to skip.
      if (cssIndex >= 0 && (i === cssIndex || i === cssIndex + 1)) continue;
      const { name, value } = attrs[i];
      const lower = name.toLowerCase();
      if (/^[:@]|:|^(on|data-ax-|v-|x-|slot$|key$|transition$|ref$|is$)/.test(lower)) return null;
      if (value !== null && /[{}$]/.test(value)) return null;
      if (lower === 'class') {
        seenClass++;
        if (seenClass > 1 || (value !== null && value.includes('&'))) return null;
        for (const token of (value || '').split(/\s+/)) if (token) classes.add(token);
      }
    }
  }
  return classes;
}

/**
 * Finds the simple nested class rules of used blocks that no statically known host matches.
 *
 * A block's scoped class is its hash, and `.avenx-<hash>.name` matches every
 * element carrying that hash. Blocks with the same hash (identical bodies) are
 * therefore one group whose hosts are the union of their targets. A rule is
 * reported only when the template is static, the structure is known, every host
 * of the group is a plain element that can be read, and no host carries `name`.
 * One unknown host skips the whole group. Each class name is reported once per group.
 * @param {object} args - The arguments.
 * @param {string} args.html - The template.
 * @param {Object<string, string>} args.blocks - Style block bodies by name.
 * @param {Map<string, {hash: string, targets: object[]}>} args.usedBlocks - Hash and open-tag targets per used block.
 * @param {boolean} args.plain - Whether the stylesheet is plain CSS (no preprocessor).
 * @param {boolean} args.staticRuntime - Whether the component source has no actions, script or imports.
 * @returns {Array<{blockName: string, className: string}>} Unmatched simple class rules.
 */
export function unusedNestedClasses({ html, blocks, usedBlocks, plain, staticRuntime }) {
  if (!plain || !staticRuntime || !templateIsStatic(html)) return [];
  const depths = scanStructure(html);
  if (!depths) return [];

  const groups = new Map();
  for (const [blockName, { hash, targets }] of usedBlocks) {
    if (typeof blocks[blockName] !== 'string' || targets.length === 0) continue;
    if (!groups.has(hash)) groups.set(hash, { blockNames: [], targets: [] });
    const group = groups.get(hash);
    group.blockNames.push(blockName);
    group.targets.push(...targets);
  }

  const found = [];
  for (const { blockNames, targets } of groups.values()) {
    const present = staticTargetClasses(targets, depths);
    if (!present) continue;
    const reported = new Set();
    for (const blockName of blockNames) {
      const names = simpleNestedClasses(blocks[blockName]);
      if (!names) continue;
      for (const className of new Set(names)) {
        if (present.has(className) || reported.has(className)) continue;
        reported.add(className);
        found.push({ blockName, className });
      }
    }
  }
  return found;
}
