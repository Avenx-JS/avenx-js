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
    /** @type {BlockRange|null} */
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
      if (arms[i].x === null || evaluate(arms[i].x)) {
        selected = i;
        break;
      }
    }
    this.#applyArm(selected, selected === -1 ? -1 : arms[selected].b, refreshChildren);
  }

  /**
   * Selects and renders the matching `<@switch>` case (strict `===`, no fall-through)
   * or `<@default>`, evaluating the subject once per update.
   * @param {object} op - Switch op (`{ x, c: [{ xs, b }], d? }`).
   * @param {function(number): any} evaluate - Evaluates an expression index.
   * @param {boolean} [refreshChildren] - Whether to refresh an unchanged active arm.
   */
  updateSwitch(op, evaluate, refreshChildren = false) {
    const val = evaluate(op.x);
    let selected = op.c.findIndex((c) => c.xs.some((idx) => val === evaluate(idx)));
    let block = selected === -1 ? -1 : op.c[selected].b;
    if (selected === -1 && op.d !== undefined) {
      selected = op.c.length;
      block = op.d;
    }
    this.#applyArm(selected, block, refreshChildren);
  }

  /**
   * Swaps the mounted range only when the selected arm index changes.
   * @param {number} selected - Winning arm index, or -1 for none.
   * @param {number} block - Block index to mount when `selected !== -1`.
   * @param {boolean} refreshChildren - Whether to refresh an unchanged active arm.
   */
  #applyArm(selected, block, refreshChildren) {
    if (selected === this.activeArm) {
      if (refreshChildren && this.range) this.range.instance.refresh();
      return;
    }
    this.activeArm = selected;
    if (this.range) {
      this.range.dispose();
      this.range = null;
    }
    if (selected === -1 || !this.parent) return;
    this.range = this.createRange(block);
    if (this.range) this.mountRange(this.range, this.parent, this.anchor);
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
