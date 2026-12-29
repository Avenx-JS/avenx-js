/**
 * @file index.js
 * @description Automatic corrections for `avenx check --fix`.
 *
 * A diagnostic is here only when its correction has exactly one right answer:
 * the edit removes text the compiler already ignores or refuses, and what is
 * left is what the author wrote. A code with a fixer carries a `fix` sentence
 * in the diagnostic catalogue, and a test keeps the two in step.
 *
 * Diagnostics are not used to find the text to edit. Several carry no
 * position and others an approximate one, so each fixer reads the file with
 * the compiler's own lexer and applies the check's own condition.
 * {@link fixSource} then checks the edited text and keeps an edit only when
 * the problem is gone and nothing new was reported.
 * @module lib/compiler/fixes
 */

import { applyEdits, interpolationEnd, leadingSpaceStart, tokenizeMarkup } from '../../core/utils/markupLexer.js';
import { checkSource } from '../checkSource.js';
import { parseDeclarations } from '../parser/declarations.js';
import { getLineAndColumn, parseHTML } from '../parser/htmlTree.js';
import { parseExpressionAt } from '../parser/js/parser.js';
import { isJavaScriptModule } from '../parser/validate/frontEnd.js';
import { normalizeDeferTrigger, splitDeferTriggers } from '../utils/deferTriggers.js';

/** @typedef {import('../../core/utils/markupLexer.js').MarkupToken} MarkupToken */

/**
 * The markup of one component file. Offsets into it are offsets into the file.
 * @typedef {object} TemplateView
 * @property {string} source - The file's text, declarations blanked out.
 * @property {MarkupToken[]} tags - Its complete open tags, in source order.
 * @property {Set<string>} contracts - Contracts the component declares.
 * @property {string[]} voidTags - Void tags the project adds.
 */

/**
 * One occurrence of a problem and the text to delete for it.
 * @typedef {object} FixSite
 * @property {number} offset - Where the problem is.
 * @property {Array<{start: number, end: number}>} remove - The ranges to delete.
 */

/**
 * @typedef {object} Fixer
 * @property {boolean} firstOnly - Whether the check stops at the first
 *   occurrence in a file, so one diagnostic can stand for several sites.
 * @property {function(TemplateView): FixSite[]} find - Finds what can be fixed.
 */

/** How often a file is gone over before giving up on reaching a fixed point. */
const MAX_ROUNDS = 10;

const CONTRACT_ATTRIBUTES = new Set(['static', 'pure', 'deterministic', 'isolated']);

/**
 * The braces to delete so that a slot holds the bare expression.
 * @param {string} text - The slot's text.
 * @param {number} offset - Where it starts in the file.
 * @returns {Array<{start: number, end: number}>|null} The two ranges, or null
 *   when the slot is anything but one `{{ expression }}`.
 */
function unbrace(text, offset) {
  const from = text.length - text.trimStart().length;
  const to = text.trimEnd().length;
  if (!text.startsWith('{{', from) || text[from + 2] === '{' || interpolationEnd(text, from) !== to) return null;
  const inner = text.slice(from + 2, to - 2);
  const expression = inner.trim();
  try {
    if (parseExpressionAt(expression).end !== expression.length) return null;
  } catch {
    return null;
  }
  const lead = inner.length - inner.trimStart().length;
  return [
    { start: offset + from, end: offset + from + 2 + lead },
    { start: offset + from + 2 + lead + expression.length, end: offset + to },
  ];
}

/**
 * AVX_C29: `:[name]="{{ value }}"` and `:[{{ name }}]="value"`.
 * @param {TemplateView} view - The template.
 * @returns {FixSite[]} The bindings whose braces can go.
 */
function findBracedBindings({ tags }) {
  const sites = [];
  const braced = (text) => text.includes('{{') || text.includes('{%');
  for (const tag of tags) {
    if (tag.directive) continue;
    for (const attr of tag.attrs) {
      if (!attr.name.startsWith(':[') || !attr.name.endsWith(']')) continue;
      const nameExpr = attr.name.slice(2, -1);
      const value = attr.value || '';
      const remove = [];
      if (braced(nameExpr)) {
        const ranges = unbrace(nameExpr, attr.start + 2);
        // Without its braces the name has to stay one attribute name.
        if (!ranges || /[\s=>/"']/.test(nameExpr.trim().slice(2, -2).trim())) continue;
        remove.push(...ranges);
      }
      if (braced(value)) {
        const ranges = attr.quote ? unbrace(value, attr.valueStart) : null;
        if (!ranges) continue;
        remove.push(...ranges);
      }
      if (remove.length > 0) sites.push({ offset: attr.start, remove });
    }
  }
  return sites;
}

/**
 * AVX_C34: empty and repeated entries of a `<@defer when="a; b">` list.
 * @param {TemplateView} view - The template.
 * @returns {FixSite[]} The lists that are valid without those entries.
 */
function findRepeatedTriggers({ tags }) {
  const sites = [];
  for (const tag of tags) {
    if (tag.name.toLowerCase() !== '@defer') continue;
    const whens = tag.attrs.filter((attr) => attr.name.toLowerCase() === 'when');
    if (whens.length !== 1 || !whens[0].quote) continue;
    const { value, valueStart, start: offset } = whens[0];
    const seen = new Set();
    const entries = splitDeferTriggers(value).map((range) => {
      const text = value.slice(range.start, range.end).trim();
      const trigger = text && normalizeDeferTrigger(text);
      const keep = Boolean(text) && !seen.has(trigger);
      seen.add(trigger);
      return { ...range, trigger, keep };
    });
    // An entry that is not a literal trigger needs a decision from the author.
    if (entries.some((entry) => entry.trigger === null)) continue;
    const first = entries.findIndex((entry) => entry.keep);
    if (first === -1 || entries.every((entry) => entry.keep)) continue;

    const remove = [];
    if (first > 0) {
      const text = value.slice(entries[first].start);
      const lead = text.length - text.trimStart().length;
      remove.push({ start: valueStart, end: valueStart + entries[first].start + lead });
    }
    for (const entry of entries.slice(first + 1)) {
      // The separator before an entry goes with it.
      if (!entry.keep) remove.push({ start: valueStart + entry.start - 1, end: valueStart + entry.end });
    }
    sites.push({ offset, remove });
  }
  return sites;
}

/**
 * AVX_W34: a contract attribute on an element inside a `static` scope.
 *
 * Contract attributes on plain elements never reach the DOM. On a component
 * tag the same word is a prop, and inside a component or slot the compiler
 * treats markup differently, so neither is touched.
 * @param {TemplateView} view - The template.
 * @returns {FixSite[]} The attributes that repeat the scope's contract.
 */
function findRedundantContracts({ source, tags, contracts, voidTags }) {
  const sites = [];
  let next = 0;
  let aligned = true;
  const visit = (nodes, inStatic) => {
    for (const node of nodes) {
      if (node.type !== 'element') continue;
      // The tree has one element per open tag, in the same order.
      const tag = tags[next++];
      if (!tag || tag.name !== node.tagName) {
        aligned = false;
        return;
      }
      if (/^[A-Z]/.test(tag.name) || ['slot', 'component'].includes(tag.name.toLowerCase())) {
        next += countElements(node.children);
        continue;
      }
      if (inStatic && !tag.directive && node.attrs['data-ax-contract'] === undefined) {
        for (const attr of tag.attrs) {
          if (!CONTRACT_ATTRIBUTES.has(attr.name) || attr.value === 'false') continue;
          // `a="1"static b` has no space to give up on one of its sides.
          if (!/[\s/>]/.test(source[attr.end])) continue;
          const start = leadingSpaceStart(source, attr.start);
          sites.push({ offset: attr.start, remove: [{ start, end: attr.end }] });
        }
      }
      visit(node.children, inStatic || node.contracts.has('static'));
    }
  };
  visit(parseHTML(source, voidTags), contracts.has('static'));
  return aligned && next === tags.length ? sites : [];
}

/**
 * Counts the elements of a subtree.
 * @param {object[]} nodes - Sibling nodes.
 * @returns {number} How many elements they and their descendants are.
 */
function countElements(nodes) {
  return nodes.reduce((sum, node) => sum + (node.type === 'element' ? 1 + countElements(node.children) : 0), 0);
}

/**
 * AVX_W86: `delay="200ms"`. The attribute is a number of milliseconds, so the
 * unit is the only thing wrong with it. Any other bad value needs a decision.
 * @param {TemplateView} view - The template.
 * @returns {FixSite[]} The timings written with their unit.
 */
function findTimingUnits({ tags }) {
  const sites = [];
  for (const tag of tags) {
    if (tag.name.toLowerCase() !== '@suspense') continue;
    for (const attr of tag.attrs) {
      if (!['delay', 'min-duration'].includes(attr.name.toLowerCase())) continue;
      const match = /^(\s*(?:\d+(?:\.\d+)?|\.\d+))\s*ms\s*$/i.exec(attr.value || '');
      if (!match) continue;
      sites.push({ offset: attr.start, remove: [{ start: attr.valueStart + match[1].length, end: attr.valueEnd }] });
    }
  }
  return sites;
}

/**
 * The fixers by diagnostic code, in the order they run.
 * @type {ReadonlyMap<string, Fixer>}
 */
export const FIXERS = new Map([
  ['AVX_C29', { firstOnly: true, find: findBracedBindings }],
  ['AVX_C34', { firstOnly: true, find: findRepeatedTriggers }],
  ['AVX_W34', { firstOnly: false, find: findRedundantContracts }],
  ['AVX_W86', { firstOnly: false, find: findTimingUnits }],
]);

/**
 * Reads a component file's markup.
 *
 * Declarations are blanked rather than removed, which keeps every offset, so
 * markup quoted in an `<action>` body is not read as markup.
 * @param {string} text - The file's text.
 * @param {object} config - The project configuration.
 * @returns {TemplateView|null} The template, or null when the file is not
 *   markup as written and offsets into it would mean nothing.
 */
function readTemplate(text, config) {
  if (config.preprocessors && Object.keys(config.preprocessors).length > 0) return null;
  if (typeof config.preprocessors === 'function') return null;
  const declarations = parseDeclarations(text);
  if (declarations.unterminated.length > 0 || isJavaScriptModule(declarations.template)) return null;
  const blanks = declarations.ranges.map(({ start, end }) => ({
    start,
    end,
    text: text.slice(start, end).replace(/[^\r\n]/g, ' '),
  }));
  const source = applyEdits(text, blanks);
  return {
    source,
    tags: tokenizeMarkup(source).filter((token) => token.type === 'open' && !token.unterminated),
    contracts: declarations.contracts,
    voidTags: config.voidTags || [],
  };
}

/**
 * Counts diagnostics by code.
 * @param {object[]} records - Diagnostic records.
 * @returns {Map<string, number>} The count of each code present.
 */
function countCodes(records) {
  const counts = new Map();
  for (const { code } of records) counts.set(code, (counts.get(code) || 0) + 1);
  return counts;
}

/**
 * Decides whether an edited text may replace the one before it.
 * @param {string} code - The code that was fixed.
 * @param {Fixer} fixer - Its fixer.
 * @param {number} sites - How many occurrences were edited.
 * @param {Map<string, number>} before - Diagnostics before the edit.
 * @param {Map<string, number>} after - Diagnostics after it.
 * @returns {string|null} Why the edit is refused, or null to keep it.
 */
function refusal(code, fixer, sites, before, after) {
  const added = [...after.keys()].filter((other) => after.get(other) > (before.get(other) || 0));
  if (added.length > 0) return `with the fix applied, the file reports ${added.sort().join(', ')}`;
  const left = after.get(code) || 0;
  if (fixer.firstOnly) return left === 0 ? null : 'another occurrence in the file has to be corrected by hand first';
  return left === before.get(code) - sites ? null : 'the problem could not be located with certainty';
}

/**
 * Applies every certain fix to one component or page source, in memory.
 *
 * One code is fixed at a time and the result checked before the next, so two
 * fixes never edit the same text at once. Only codes the check reports are
 * fixed: one that `warnings` turns off is left alone.
 * @param {string} text - The file's text.
 * @param {object} options - Passed on to {@link checkSource}.
 * @param {string} options.filePath - Absolute path of the file.
 * @param {object} options.config - The project configuration.
 * @param {string} options.rootDir - The project root.
 * @param {Iterable<string>} [options.componentNames] - Registered component names.
 * @returns {{text: string, applied: Array<{code: string, line: number, column: number}>,
 *   refused: Array<{code: string, reason: string}>}} The fixed text, what was
 *   fixed (positions in the text passed in), and the fixes that were dropped.
 */
export function fixSource(text, options) {
  const applied = [];
  /** @type {Array<Array<{start: number, end: number, text: string}>>} */
  const history = [];
  /** @type {Map<string, string>} */
  let refused = new Map();
  let current = text;

  // Every edit deletes text, so an offset maps back by adding what went before it.
  const originalOffset = (offset) =>
    history.reduceRight(
      (at, edits) => edits.reduce((pos, edit) => (edit.start <= pos ? pos + edit.end - edit.start : pos), at),
      offset,
    );

  let counts = countCodes(checkSource(text, options));
  for (let round = 0; round < MAX_ROUNDS; round++) {
    let progressed = false;
    refused = new Map();
    for (const [code, fixer] of FIXERS) {
      if (!counts.has(code)) continue;
      const view = readTemplate(current, options.config);
      const sites = view ? fixer.find(view) : [];
      if (sites.length === 0) continue;
      const edits = sites
        .flatMap((site) => site.remove)
        .map((range) => ({ ...range, text: '' }))
        .sort((a, b) => a.start - b.start);
      const next = applyEdits(current, edits);
      const nextCounts = countCodes(checkSource(next, options));
      const reason = refusal(code, fixer, sites.length, counts, nextCounts);
      if (reason) {
        refused.set(code, reason);
        continue;
      }
      for (const site of sites) applied.push({ code, ...getLineAndColumn(text, originalOffset(site.offset)) });
      history.push(edits);
      current = next;
      counts = nextCounts;
      progressed = true;
    }
    if (!progressed) break;
  }

  applied.sort((a, b) => a.line - b.line || a.column - b.column);
  return { text: current, applied, refused: [...refused].map(([code, reason]) => ({ code, reason })) };
}
