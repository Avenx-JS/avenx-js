/**
 * @file portal.js
 * @description Compiled `<@portal>` range binding that renders into an external DOM target.
 * @module lib/core/renderer/program/blocks/portal
 */

import { linkPortalNodes, unlinkPortalNodes } from '../../../events/modifiers.js';
import { reportMissingPortalTarget, resolvePortalTarget, unmountPortalDescendants } from '../../portalTarget.js';
import { RangeBinding } from './range.js';

/**
 * Renders a `<@portal>` block into an external DOM target while preserving
 * component reactivity, actions, scoped CSS, child component ownership, and
 * teardown on unmount or surrounding block removal.
 *
 * Multiple portals targeting the same container each append their own comment
 * anchor on first mount, so their nodes stay in FIFO mount order even across
 * dynamic updates inside each portal.
 */
export class PortalBinding extends RangeBinding {
  /**
   * @param {Text} anchor - The op's local anchor inside the component tree.
   * @param {function(object, (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   * @param {object|null} [host] - Template host hooks carrying owning `component`.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted, host = null) {
    super(anchor, createInstance, blocks, locals, onBlockMounted);
    /** @type {object|null} */
    this.host = host;
    /** @type {BlockRange|null} */
    this.range = null;
    /** @type {Element|null} */
    this.target = null;
    /** @type {Comment|null} */
    this.portalAnchor = null;
    /** @type {string|null} */
    this.currentSelector = null;
    /** @type {string|null} */
    this.reportedMissing = null;
    /** @type {boolean} */
    this.disposed = false;
  }

  /**
   * Reconciles the portal target and ensures its block is mounted there.
   * @param {object} op - The `portal` op.
   * @param {function(number, (object|null)): any} evaluate - Evaluates an expression index.
   */
  update(op, evaluate) {
    if (this.disposed) return;

    let rawSelector = op.to;
    if (rawSelector === undefined) {
      const value = evaluate(op.x);
      rawSelector = value === null || value === undefined ? '' : String(value);
    }

    const { selector, target } = resolvePortalTarget(rawSelector);
    if (!target) {
      this.#unmountRange();
      if (this.reportedMissing !== selector) {
        this.reportedMissing = selector;
        reportMissingPortalTarget(
          selector,
          this.host?.componentName || this.host?.component?.constructor?.name,
          this.host?.component?.$logContext,
        );
      }
      this.currentSelector = selector;
      return;
    }

    this.reportedMissing = null;

    if (this.range && this.target === target) {
      this.currentSelector = selector;
      return;
    }

    if (this.range && this.target !== target) {
      if (this.portalAnchor && this.portalAnchor.parentNode) {
        this.portalAnchor.parentNode.removeChild(this.portalAnchor);
      }
      this.portalAnchor = document.createComment('ax-portal');
      target.appendChild(this.portalAnchor);
      this.range.moveAfter(target, this.portalAnchor);
      this.target = target;
      this.currentSelector = selector;
      return;
    }

    const range = this.createRange(op.b);
    if (!range) return;

    this.portalAnchor = document.createComment('ax-portal');
    target.appendChild(this.portalAnchor);
    this.target = target;
    this.currentSelector = selector;
    this.range = range;
    range.mount(target, this.portalAnchor);
    linkPortalNodes(range.nodes, this.anchor);
    this.host?.component?.__registerPortalNodes?.(range.nodes);
    if (this.onBlockMounted) this.onBlockMounted();
  }

  /**
   * Unmounts the active portal range and detaches its external anchor.
   */
  #unmountRange() {
    if (this.range) {
      const nodes = [...this.range.nodes];
      unlinkPortalNodes(nodes);
      unmountPortalDescendants(nodes);
      this.host?.component?.__unregisterPortalNodes?.(nodes);
      this.range.dispose();
      this.range = null;
    }
    if (this.portalAnchor && this.portalAnchor.parentNode) {
      this.portalAnchor.parentNode.removeChild(this.portalAnchor);
    }
    this.portalAnchor = null;
    this.target = null;
  }

  /**
   * Releases the portalled block, its DOM nodes, and its target anchor.
   */
  dispose() {
    this.disposed = true;
    this.#unmountRange();
  }
}
