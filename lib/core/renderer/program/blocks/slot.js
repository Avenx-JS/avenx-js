/**
 * @file slot.js
 * @description Slot fallback block manager for `<slot>`.
 * @module lib/core/renderer/program/blocks/slot
 */

import { RangeBinding } from './range.js';

/**
 * Renders transcluded content, or the slot's fallback block.
 *
 * Transclusion itself is still owned by the component mounter, which knows what
 * the parent passed down. This binding owns the position and the fallback, and
 * reports the anchor so the mounter can place content at it.
 */
export class SlotBinding extends RangeBinding {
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
    /** @type {import('./range.js').BlockRange|null} */
    this.fallbackRange = null;
    /** @type {boolean} */
    this.filled = false;
  }

  /**
   * Renders the fallback when nothing has been transcluded into this slot.
   * @param {object} op - The `slot` op.
   * @param {boolean} [refreshChildren] - Whether to refresh an active fallback.
   */
  update(op, refreshChildren = false) {
    const parent = this.parent;
    if (!parent) return;

    if (this.filled || op.b === undefined) {
      if (this.fallbackRange) {
        this.fallbackRange.dispose();
        this.fallbackRange = null;
      }
      return;
    }

    if (this.fallbackRange) {
      if (refreshChildren) this.fallbackRange.instance.refresh();
      return;
    }
    this.fallbackRange = this.createRange(op.b);
    if (this.fallbackRange) {
      this.mountRange(this.fallbackRange, parent, this.anchor);
    }
  }

  /**
   * Releases the fallback.
   */
  dispose() {
    if (this.fallbackRange) {
      this.fallbackRange.dispose();
      this.fallbackRange = null;
    }
  }
}
