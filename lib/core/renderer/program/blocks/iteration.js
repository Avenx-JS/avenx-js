/**
 * @file iteration.js
 * @description Keyed list reconciliation and `<@empty>` block manager for `<@for>`.
 * @module lib/core/renderer/program/blocks/iteration
 */

import { logger } from '../../../runtime/AvenxLogger.js';
import { AvenxErrorCodes, formatMessage } from '../../../runtime/AvenxError.js';
import { enter, leave, move } from '../../transitions.js';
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
    /** @type {Array<{key: any, range: BlockRange}>} */
    this.entries = [];
    /** @type {Map<any, {range: BlockRange, nodes: Node[], cancel: function(): void}>|null} */
    this.leaving = null;
    /** @type {BlockRange|null} */
    this.emptyRange = null;
    /** @type {boolean} */
    this.hasMounted = false;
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

    const tx = op.tr && op.key !== undefined ? op.tr : null;
    const raw = evaluate(op.x, this.locals);
    const items = normaliseList(raw);

    if (items.length === 0) {
      if (tx) {
        for (const entry of this.entries) this.#leaveEntry(entry, tx);
        this.entries = [];
      } else {
        this.#clearEntries();
      }
      const hadEmpty = Boolean(this.emptyRange);
      this.#showEmpty(op, parent);
      if (hadEmpty && refreshChildren && this.emptyRange) {
        this.emptyRange.instance.refresh();
      }
      this.hasMounted = true;
      return;
    }

    this.#hideEmpty();

    /** @type {Map<Element, DOMRect>|null} */
    let beforeRects = null;
    if (tx) {
      beforeRects = new Map();
      for (const entry of this.entries) {
        for (const node of entry.range.nodes) {
          if (node.nodeType === 1 && typeof node.getBoundingClientRect === 'function') {
            beforeRects.set(node, node.getBoundingClientRect());
          }
        }
      }
    }

    /** @type {Map<any, {key: any, range: BlockRange}>} */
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

    /** @type {Array<{key: any, range: BlockRange}>} */
    const next = [];
    /** @type {Array<{range: BlockRange, moved: boolean}>|null} */
    const reusedForMove = tx ? [] : null;
    let cursor = this.anchor;
    const seenKeys = new Set();
    const warnedKeys = new Set();
    const hasLeaving = Boolean(tx && this.leaving && this.leaving.size > 0);
    /** @type {Set<any>|null} */
    let removedKeys = null;
    if (tx) {
      removedKeys = new Set(previous.keys());
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const locals = { index: i };
        if (op.ds) {
          for (let slot = 0; slot < op.ds.length; slot++) {
            locals[op.ds[slot]] = item ? item[slot] : undefined;
          }
        } else {
          locals[op.as] = item;
        }
        removedKeys.delete(evaluate(op.key, mergeLocals(this.locals, locals)));
      }
    }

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
        let movedDom = false;
        if (tx) {
          const first = reused.range.nodes[0];
          const staysInPlace =
            first &&
            (first.previousSibling === cursor ||
              ((hasLeaving || (removedKeys && removedKeys.size > 0)) &&
                this.#onlyLeavingBetween(cursor, first, previous, removedKeys)));
          if (staysInPlace) {
            const nodes = reused.range.nodes;
            cursor = nodes.length > 0 ? nodes[nodes.length - 1] : cursor;
          } else {
            movedDom = true;
            cursor = reused.range.moveAfter(parent, cursor);
          }
          reusedForMove.push({ range: reused.range, moved: movedDom });
        } else {
          cursor = reused.range.moveAfter(parent, cursor);
        }
        if (changed || refreshChildren) reused.range.instance.refresh();
        next.push(reused);
        continue;
      }

      // If this key is currently animating out, cancel its leave so we do not
      // leave two DOM copies of the same keyed row alive at once.
      if (tx && this.leaving && this.leaving.has(key)) {
        this.#cancelLeaving(key);
      }

      const range = this.createRange(op.b, locals);
      if (!range) continue;
      cursor = this.mountRange(range, parent, cursor);
      if (tx && this.hasMounted) {
        for (const node of range.nodes) {
          if (node.nodeType === 1 && !node._transitionName) {
            enter(node, tx);
          }
        }
      }
      next.push({ key, range });
    }

    if (tx) {
      for (const stale of previous.values()) {
        this.#leaveEntry(stale, tx);
      }
      if (reusedForMove) {
        for (const { range, moved } of reusedForMove) {
          for (const node of range.nodes) {
            if (node.nodeType !== 1) continue;
            const before = beforeRects ? beforeRects.get(node) : null;
            const after =
              before && typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null;
            const dx = before && after ? before.left - after.left : 0;
            const dy = before && after ? before.top - after.top : 0;
            if (dx !== 0 || dy !== 0) {
              move(node, tx, { dx, dy });
            } else if (moved) {
              move(node, tx);
            }
          }
        }
      }
    } else {
      for (const stale of previous.values()) {
        stale.range.dispose();
      }
    }
    this.entries = next;
    this.hasMounted = true;
  }

  /**
   * Checks whether every sibling between `after` and `target` belongs to a
   * row that is leaving (either already animating out or about to leave), so
   * a stationary row does not jump past leaving rows during their exit.
   * @param {Node} after - The current cursor node.
   * @param {Node} target - The reused row's first node.
   * @param {Map<any, {key: any, range: BlockRange}>} pendingRemovals - Unclaimed prior entries.
   * @param {Set<any>|null} removedKeys - Keys confirmed removed in this update.
   * @returns {boolean} True when only leaving nodes sit between `after` and `target`.
   * @private
   */
  #onlyLeavingBetween(after, target, pendingRemovals, removedKeys) {
    let cur = after ? after.nextSibling : null;
    while (cur && cur !== target) {
      if (cur.nodeType === 1 && cur._isLeaving) {
        cur = cur.nextSibling;
        continue;
      }
      let isLeaving = false;
      if (this.leaving) {
        for (const entry of this.leaving.values()) {
          if (entry.nodes.includes(cur)) {
            isLeaving = true;
            break;
          }
        }
      }
      if (!isLeaving && removedKeys && removedKeys.size > 0) {
        for (const key of removedKeys) {
          const stale = pendingRemovals.get(key);
          if (stale && stale.range.nodes.includes(cur)) {
            isLeaving = true;
            break;
          }
        }
      }
      if (!isLeaving) return false;
      cur = cur.nextSibling;
    }
    return cur === target;
  }

  /**
   * Starts the leave transition for a removed row while keeping its DOM nodes
   * in place until the animation finishes.
   * @param {{key: any, range: BlockRange}} entry - The removed entry.
   * @param {string} tx - The transition name.
   * @private
   */
  #leaveEntry(entry, tx) {
    const nodes = entry.range.nodes.slice();
    const elements = nodes.filter((node) => node.nodeType === 1 && node.parentNode);

    entry.range.nodes = [];
    entry.range.instance.dispose();

    if (elements.length === 0) {
      for (const node of nodes) {
        if (node.parentNode) node.parentNode.removeChild(node);
      }
      return;
    }

    if (!this.leaving) this.leaving = new Map();
    if (this.leaving.has(entry.key)) this.#cancelLeaving(entry.key);

    let remaining = elements.length;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      for (const node of nodes) {
        if (node.parentNode) node.parentNode.removeChild(node);
        entry.range.announceRemoval(node);
      }
      if (this.leaving && this.leaving.get(entry.key)?.nodes === nodes) {
        this.leaving.delete(entry.key);
      }
    };

    const record = {
      range: entry.range,
      nodes,
      cancel: () => {
        for (const el of elements) {
          if (el._cleanupTransition) el._cleanupTransition();
        }
        finish();
      },
    };
    this.leaving.set(entry.key, record);

    for (const el of elements) {
      leave(el, el._transitionName || tx, () => {
        if (el.parentNode) el.parentNode.removeChild(el);
        remaining--;
        if (remaining <= 0) finish();
      });
    }
  }

  /**
   * Immediately terminates an in-progress leave animation for `key`.
   * @param {any} key - The row key.
   * @private
   */
  #cancelLeaving(key) {
    const record = this.leaving?.get(key);
    if (!record) return;
    this.leaving.delete(key);
    record.cancel();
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
   * Releases every row, any leaving rows, and the empty block.
   */
  dispose() {
    if (this.leaving) {
      for (const record of [...this.leaving.values()]) {
        record.cancel();
      }
      this.leaving.clear();
    }
    this.#clearEntries();
    this.#hideEmpty();
  }
}
