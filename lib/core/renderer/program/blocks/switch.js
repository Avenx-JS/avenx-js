/**
 * @file switch.js
 * @description Multi-branch control-flow block manager for `<@switch>` / `<@case>` / `<@default>`.
 * @module lib/core/renderer/program/blocks/switch
 */

import { RangeBinding } from './range.js';

/**
 * Evaluates a switch subject once per update, matches `<@case>` values using
 * strict equality (`===`) with no fall-through, and falls back to `<@default>`.
 */
export class SwitchBinding extends RangeBinding {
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
   * Selects and renders the matching `<@case>` or `<@default>` block.
   * @param {object} op - Switch op (`{ x, c: [{ xs, b }], d? }`).
   * @param {function(number): any} evaluate - Evaluates an expression index.
   * @param {boolean} [refreshChildren] - Whether to refresh an unchanged active arm.
   */
  update(op, evaluate, refreshChildren = false) {
    const subject = evaluate(op.x);
    let selected = -1;
    let blockIndex = -1;

    for (let i = 0; i < op.c.length; i++) {
      const values = op.c[i].xs;
      for (let j = 0; j < values.length; j++) {
        if (subject === evaluate(values[j])) {
          selected = i;
          blockIndex = op.c[i].b;
          break;
        }
      }
      if (selected !== -1) break;
    }

    if (selected === -1 && op.d !== undefined) {
      selected = op.c.length;
      blockIndex = op.d;
    }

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

    this.range = this.createRange(blockIndex);
    if (this.range) {
      this.mountRange(this.range, parent, this.anchor);
    }
  }

  /** Releases the rendered branch. */
  dispose() {
    if (this.range) {
      this.range.dispose();
      this.range = null;
    }
    this.activeArm = -1;
  }
}
