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
 * or custom directive attribute, a binding (`:class`, `use:x`), a data-ax
 * attribute, a transition, a key or a ref, a component or custom-element tag,
 * or an interpolation inside an attribute value. Each of those can add or change
 * classes at runtime or move content from outside the template.
 * @param {string} html - The template.
 * @returns {boolean} `true` when the template is static.
 */
function templateIsStatic(html) {
  if (/<@(?!css\b)/.test(html)) return false;
  if (/<\/?slot\b|@slot\b|\sslot=/.test(html)) return false;
  if (/\s@(?!css\b)[\w-]/.test(html)) return false;
  if (/\s:[A-Za-z_][\w-]*\s*=|\s[\w-]+:[\w-]+\s*=/.test(html)) return false;
  if (/\sdata-ax-|\s(transition|key|ref|is)\s*=/.test(html)) return false;
  if (/<\/?([A-Z]\w*|[a-z][\w]*-[\w-]*)[\s/>]/.test(html)) return false;
  if (/="[^"]*\{\{/.test(html)) return false;
  return true;
}

/**
 * Reads the static class tokens of every target, or `null` when any target is
 * not decidable: a component or non-plain tag, a target at the template's top
 * level (it can receive classes from a parent), several `class` attributes, or
 * an attribute that could carry a runtime class.
 * @param {string} html - The template.
 * @param {object[]} targets - The open-tag tokens carrying the block's `@css`.
 * @returns {Set<string>|null} Every class token present on a target, or `null`.
 */
function staticTargetClasses(html, targets) {
  const depths = new Map();
  let depth = 0;
  for (const token of tokenizeMarkup(html)) {
    if (token.type === 'open') {
      depths.set(token.start, depth);
      if (!token.selfClosing && !VOID_TAGS.has(token.name.toLowerCase())) depth++;
    } else if (token.type === 'close') {
      depth = Math.max(0, depth - 1);
    }
  }

  const classes = new Set();
  for (const target of targets) {
    if (!PLAIN_TAG.test(target.name) || depths.get(target.start) === 0 || depths.get(target.start) === undefined) {
      return null;
    }
    const attrs = target.attrs || [];
    const cssIndex = attrs.findIndex((attr) => attr.name === '@css');
    let seenClass = 0;
    for (let i = 0; i < attrs.length; i++) {
      // The `@css` attribute and its block name are not the element's own attributes.
      // The tag form has no `@css` attribute, so there is nothing to skip.
      if (cssIndex >= 0 && (i === cssIndex || i === cssIndex + 1)) continue;
      const { name, value } = attrs[i];
      const lower = name.toLowerCase();
      if (/^[:@]|:|^(data-ax-|v-|x-|slot$|key$|transition$|ref$|is$)/.test(lower)) return null;
      if (value !== null && /[{}$]/.test(value)) return null;
      if (lower === 'class') {
        seenClass++;
        if (seenClass > 1) return null;
        for (const token of (value || '').split(/\s+/)) if (token) classes.add(token);
      }
    }
  }
  return classes;
}

/**
 * Finds the simple nested class rules of used blocks that no target can match.
 *
 * Reports `.name` in block `B` only when the template is static, every target of
 * `B` is a plain element that the analysis can read, and no target carries the
 * class `name`. A block is skipped entirely when any of its targets is not
 * decidable, so one unknown target prevents a report for the whole block.
 * @param {object} args - The arguments.
 * @param {string} args.html - The template.
 * @param {Object<string, string>} args.blocks - Style block bodies by name.
 * @param {Map<string, object[]>} args.targetsByBlock - Open-tag targets per used block.
 * @param {boolean} args.plain - Whether the stylesheet is plain CSS (no preprocessor).
 * @param {boolean} args.staticRuntime - Whether the component source has no actions, script or imports.
 * @returns {Array<{blockName: string, className: string}>} Unmatched simple class rules.
 */
export function unusedNestedClasses({ html, blocks, targetsByBlock, plain, staticRuntime }) {
  if (!plain || !staticRuntime || !templateIsStatic(html)) return [];

  const found = [];
  for (const [blockName, targets] of targetsByBlock) {
    if (targets.length === 0 || typeof blocks[blockName] !== 'string') continue;
    const names = simpleNestedClasses(blocks[blockName]);
    if (!names || names.length === 0) continue;
    const present = staticTargetClasses(html, targets);
    if (!present) continue;
    for (const className of new Set(names)) {
      if (!present.has(className)) found.push({ blockName, className });
    }
  }
  return found;
}
