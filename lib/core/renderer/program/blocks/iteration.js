/**
 * @file iteration.js
 * @description Keyed list reconciliation and `<@empty>` block manager for `<@for>`.
 * @module lib/core/renderer/program/blocks/iteration
 */

import { logger } from '../../../runtime/AvenxLogger.js';
import { AvenxErrorCodes, formatMessage } from '../../../runtime/AvenxError.js';
import { RangeBinding, applyLocals, mergeLocals } from './range.js';

/**
 * Coerces whatever a list expression returned into an array of elements.
 *
 * Arrays pass through. A `Set` iterates its values. A `Map` and a plain object
 * iterate their entries, each element a `[key, value]` pair, which is what the
 * templates documentation promises and what `<@for [key, value] in source>`
 * destructures; the fallback renderer's list manager produces the same pairs.
 * A positive integer is a numeric range, iterating `0` through `N-1`, the same
 * source the list manager accepts.
 * Anything else -- null, a non-integer number, a string that was not meant to
 * be iterated -- renders nothing rather than throwing, because a list that has
 * not loaded yet is the normal state of a list, not an error.
 * @param {any} value - The evaluated list expression.
 * @returns {any[]} The elements to render.
 */
export function normaliseList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'number') {
    if (Number.isInteger(value) && value > 0) return Array.from({ length: value }, (_, i) => i);
    return [];
  }
  if (value instanceof Map) return Array.from(value.entries());
  if (value instanceof Set) return Array.from(value);
  if (value && typeof value === 'object') return Object.entries(value);
  return [];
}

/**
 * Renders one copy of a block per list element, reconciled by key.
 */
export class ForBinding extends RangeBinding {
  /**
   * @param {Text} anchor - The op's anchor.
   * @param {function(object, (object|null), (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted) {
    super(anchor, createInstance, blocks, locals, onBlockMounted);
    /** @type {Array<{key: any, range: import('./range.js').BlockRange}>} */
    this.entries = [];
    /** @type {import('./range.js').BlockRange|null} */
    this.emptyRange = null;
  }

  /**
   * Renders the list.
   * @param {object} op - The `for` op.
   * @param {function(number, (object|null)): any} evaluate - Evaluates an
   *   expression index against optional local bindings.
   * @param {function(number): (string|undefined)} [describe] - The source text
   *   of an expression index, when a development build supplies it.
   * @param {boolean} [refreshChildren] - Whether to refresh unchanged reused rows.
   */
  update(op, evaluate, describe, refreshChildren = false) {
    const parent = this.parent;
    if (!parent) return;

    const raw = evaluate(op.x, this.locals);
    const items = normaliseList(raw);

    if (items.length === 0) {
      this.#clearEntries();
      const hadEmpty = Boolean(this.emptyRange);
      this.#showEmpty(op, parent);
      if (hadEmpty && refreshChildren && this.emptyRange) {
        this.emptyRange.instance.refresh();
      }
      return;
    }

    this.#hideEmpty();

    /** @type {Map<any, {key: any, range: import('./range.js').BlockRange}>} */
    const previous = new Map();
    for (const entry of this.entries) {
      // A duplicate key means two rows claim one identity. The first wins and
      // the second is rebuilt, which is what keeps the DOM consistent with the
      // list; the compiler reports duplicate keys separately.
      //
      // The loser is torn down here rather than dropped. The map holds one
      // entry per key, so a row left out of it is a row nothing can reach
      // again: the reuse lookup will not find it and the teardown below walks
      // the map, so its nodes stayed in the document while a replacement was
      // built beside them. Every update added another, and emptying the list
      // left the whole accumulation behind.
      if (previous.has(entry.key)) entry.range.dispose();
      else previous.set(entry.key, entry);
    }

    /** @type {Array<{key: any, range: import('./range.js').BlockRange}>} */
    const next = [];
    let cursor = this.anchor;
    const seenKeys = new Set();
    const warnedKeys = new Set();

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      // `index` is bound for every loop, named or not, because that is how the
      // loop index has always been reached and applications depend on it.
      const locals = { index: i };
      if (op.ds) {
        // `[a, b] in pairs` destructures the element itself. An element that is
        // not indexable binds undefined rather than throwing: a list that has
        // not loaded its shape yet is a normal state of a list.
        for (let slot = 0; slot < op.ds.length; slot++) {
          locals[op.ds[slot]] = item ? item[slot] : undefined;
        }
      } else {
        locals[op.as] = item;
      }

      const key = op.key === undefined ? i : evaluate(op.key, mergeLocals(this.locals, locals));

      // The second row with a key claims an identity the first already holds.
      // It still renders, as a row of its own, so warn once per key per update
      // rather than once per row, matching the string path's throttling.
      if (op.key !== undefined && seenKeys.has(key)) {
        if (!warnedKeys.has(key)) {
          const listExpr = describe?.(op.x) ?? `#${op.x}`;
          logger.warn(formatMessage(AvenxErrorCodes.RENDER_LIST_DUPLICATE_KEY, key, listExpr));
          warnedKeys.add(key);
        }
      } else {
        seenKeys.add(key);
      }

      const reused = previous.get(key);
      if (reused) {
        previous.delete(key);
        // The row kept its identity but may have a new value or a new position,
        // so the locals are written before the nodes move and the instance is
        // refreshed only when something it reads actually changed.
        const changed = applyLocals(reused.range.instance, locals);
        cursor = reused.range.moveAfter(parent, cursor);
        if (changed || refreshChildren) reused.range.instance.refresh();
        next.push(reused);
        continue;
      }

      const range = this.createRange(op.b, locals);
      if (!range) continue;
      cursor = this.mountRange(range, parent, cursor);
      next.push({ key, range });
    }

    for (const stale of previous.values()) {
      stale.range.dispose();
    }
    this.entries = next;
  }

  /**
   * Renders the `<@empty>` block, if the loop declared one.
   * @param {object} op - The `for` op.
   * @param {Node} parent - The anchor's parent.
   * @private
   */
  #showEmpty(op, parent) {
    if (op.emp === undefined || this.emptyRange) return;
    this.emptyRange = this.createRange(op.emp);
    if (this.emptyRange) {
      this.mountRange(this.emptyRange, parent, this.anchor);
    }
  }

  /**
   * Removes the `<@empty>` block.
   * @private
   */
  #hideEmpty() {
    if (!this.emptyRange) return;
    this.emptyRange.dispose();
    this.emptyRange = null;
  }

  /**
   * Removes every rendered row.
   * @private
   */
  #clearEntries() {
    for (const entry of this.entries) {
      entry.range.dispose();
    }
    this.entries = [];
  }

  /**
   * Releases every row and the empty block.
   */
  dispose() {
    this.#clearEntries();
    this.#hideEmpty();
  }
}
