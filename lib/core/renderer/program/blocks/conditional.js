/**
 * @file conditional.js
 * @description Conditional control-flow block manager for `<@if>` / `<@else if>` / `<@else>`.
 * @module lib/core/renderer/program/blocks/conditional
 */

import { RangeBinding } from './range.js';

/**
 * Renders the first arm whose test is truthy.
 */
export class IfBinding extends RangeBinding {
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
    /** @type {number} */
    this.activeArm = -1;
    /** @type {import('./range.js').BlockRange|null} */
    this.range = null;
  }

  /**
   * Selects and renders the matching arm.
   * @param {Array<{x: number|null, b: number}>} arms - The op's arms, in order.
   * @param {function(number): any} evaluate - Evaluates an expression index.
   * @param {boolean} [refreshChildren] - Whether to refresh an unchanged active arm.
   */
  update(arms, evaluate, refreshChildren = false) {
    let selected = -1;
    for (let i = 0; i < arms.length; i++) {
      // A null test is the `<@else>`, which the compiler guarantees is last.
      if (arms[i].x === null || evaluate(arms[i].x)) {
        selected = i;
        break;
      }
    }

    // Re-rendering an arm that is already showing would tear down live DOM --
    // losing focus, selection and scroll position -- for a condition that did
    // not change. The arm index is the whole comparison: within an arm the
    // block's own bindings keep themselves current.
    if (selected === this.activeArm) {
      if (refreshChildren && this.range) {
        this.range.instance.refresh();
      }
      return;
    }

    this.activeArm = selected;
    if (this.range) {
      this.range.dispose();
      this.range = null;
    }
    if (selected === -1) return;

    const parent = this.parent;
    if (!parent) return;

    this.range = this.createRange(arms[selected].b);
    if (this.range) {
      this.mountRange(this.range, parent, this.anchor);
    }
  }

  /**
   * Releases the rendered arm.
   */
  dispose() {
    if (this.range) {
      this.range.dispose();
      this.range = null;
    }
    this.activeArm = -1;
  }
}
