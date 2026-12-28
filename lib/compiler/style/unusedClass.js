/**
 * @file Finds scoped selector rules in a style block that no statically known host can match (AVX_W92).
 */

import { stripCssComments } from './comments.js';
import { parseStyleSelectors, readTemplate, selectorVerdict } from './scopedSelectors.js';

const SIMPLE_CLASS = /^\.([A-Za-z_][\w-]*)$/;

/**
 * Lists the classes of the simple nested rules of a named block body.
 *
 * A rule directly inside a named block is compiled as `.avenx-<hash>` followed
 * by its selector, so `.badge { }` becomes `.avenx-<hash>.badge`: it applies only
 * to an element that carries the block's class and `badge`. Only top-level rules
 * whose whole selector is one class name are returned.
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
 * Finds scoped selectors of used blocks that no statically known host can match.
 *
 * A block's scoped class is its hash, and `.avenx-<hash>.name` matches every
 * element carrying that hash. Blocks with the same hash (identical bodies) are
 * therefore one group whose hosts are the union of their targets. A selector is
 * reported only when the template is static, the structure is known, and every
 * host of the group is a plain element that can be read. One unknown host skips
 * the whole group. Pseudo-classes, pseudo-elements, media queries and compound
 * selectors are matched on their base selector; `:deep()`, `::v-deep`,
 * `:global()` and unreadable dynamic classes are never reported.
 * @param {object} args - The arguments.
 * @param {string} args.html - The template.
 * @param {Object<string, string>} args.blocks - Style block bodies by name.
 * @param {Map<string, {hash: string, targets: object[]}>} args.usedBlocks - Hash and open-tag targets per used block.
 * @param {boolean} args.staticRuntime - Whether the component source has no actions, script or imports.
 * @returns {Array<{blockName: string, selector: string, className: string, line: number}>}
 *   Unmatched scoped selectors.
 */
export function unusedNestedClasses({ html, blocks, usedBlocks, staticRuntime }) {
  if (!staticRuntime) return [];
  const template = readTemplate(html);
  if (!template) return [];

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
    const hosts = [];
    let decidable = true;
    for (const target of targets) {
      const node = template.byStart.get(target.start);
      if (!node || node.parent === null) {
        decidable = false;
        break;
      }
      hosts.push(node);
    }
    if (!decidable || hosts.length === 0) continue;

    const reported = new Set();
    for (const blockName of blockNames) {
      const metadata = blocks._sourceMapInfo && blocks._sourceMapInfo[blockName];
      const startLine = metadata
        ? metadata.bodyStartLine || metadata.startLine || 1
        : 1;
      for (const { selector, line } of parseStyleSelectors(blocks[blockName], startLine)) {
        const key = `${selector}\u0000${line}`;
        if (reported.has(key)) continue;
        if (selectorVerdict(selector, hosts, template) !== 'no') continue;
        reported.add(key);
        const classMatch = selector.match(/\.([A-Za-z_][\w-]*)/);
        found.push({
          blockName,
          selector,
          className: classMatch ? classMatch[1] : selector,
          line,
        });
      }
    }
  }
  return found;
}
