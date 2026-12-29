/**
 * @file portal.js
 * @description Compiled `<@portal>` range binding that renders into an external DOM target.
 * @module lib/core/renderer/program/blocks/portal
 */

import { linkPortalNodes, onPortalContentChange, unlinkPortalNodes } from '../../../events/modifiers.js';
import { createFocusTrap } from '../../focusTrap.js';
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
    /** @type {Comment|null} */
    this.endAnchor = null;
    /** @type {object|null} */
    this.focusTrap = null;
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
      const liveNodes = this.endAnchor ? this.#collectLiveNodes() : null;
      if (this.portalAnchor && this.portalAnchor.parentNode) {
        this.portalAnchor.parentNode.removeChild(this.portalAnchor);
      }
      this.portalAnchor = document.createComment('ax-portal');
      target.appendChild(this.portalAnchor);
      if (liveNodes) {
        for (const node of liveNodes) target.appendChild(node);
        if (this.endAnchor.parentNode) this.endAnchor.parentNode.removeChild(this.endAnchor);
        target.appendChild(this.endAnchor);
      } else {
        this.range.moveAfter(target, this.portalAnchor);
      }
      this.target = target;
      this.currentSelector = selector;
      this.focusTrap?.sync();
      return;
    }

    const range = this.createRange(op.b);
    if (!range) return;

    const trapFocus = Boolean(op.tf);
    this.portalAnchor = document.createComment('ax-portal');
    target.appendChild(this.portalAnchor);
    if (trapFocus) {
      this.endAnchor = document.createComment('ax-portal-end');
      target.appendChild(this.endAnchor);
    }
    this.target = target;
    this.currentSelector = selector;
    this.range = range;
    range.mount(target, this.portalAnchor);
    linkPortalNodes(range.nodes, this.anchor);
    this.host?.component?.__registerPortalNodes?.(range.nodes);
    if (trapFocus) {
      this.focusTrap = createFocusTrap({
        getRoots: () => this.#collectElementRoots(),
        getOwnerAnchor: () => this.anchor,
        getDocument: () => this.target?.ownerDocument || (typeof document !== 'undefined' ? document : null),
      });
      onPortalContentChange(this.anchor, () => {
        if (!this.disposed) this.focusTrap?.sync();
      });
      this.focusTrap.sync();
    }
    if (this.onBlockMounted) this.onBlockMounted();
  }

  /**
   * Collects all live DOM nodes strictly between `portalAnchor` and `endAnchor`.
   * @returns {Node[]} Live portal nodes in DOM order.
   */
  #collectLiveNodes() {
    if (!this.portalAnchor || !this.endAnchor) return [];
    const nodes = [];
    for (let cur = this.portalAnchor.nextSibling; cur && cur !== this.endAnchor; cur = cur.nextSibling) {
      nodes.push(cur);
    }
    return nodes;
  }

  /**
   * Collects live top-level element nodes rendered by this portal.
   * @returns {Element[]} Live element roots.
   */
  #collectElementRoots() {
    if (this.endAnchor) {
      return this.#collectLiveNodes().filter((node) => node.nodeType === 1);
    }
    return this.range ? this.range.nodes.filter((node) => node && node.nodeType === 1) : [];
  }

  /**
   * Unmounts the active portal range and detaches its external anchor.
   */
  #unmountRange() {
    onPortalContentChange(this.anchor, null);
    if (this.range) {
      const nodes = [...this.range.nodes];
      unlinkPortalNodes(nodes);
      unmountPortalDescendants(nodes);
      this.host?.component?.__unregisterPortalNodes?.(nodes);
      this.range.dispose();
      this.range = null;
    }
    if (this.focusTrap) {
      this.focusTrap.deactivate();
      this.focusTrap = null;
    }
    if (this.portalAnchor && this.portalAnchor.parentNode) {
      this.portalAnchor.parentNode.removeChild(this.portalAnchor);
    }
    if (this.endAnchor && this.endAnchor.parentNode) {
      this.endAnchor.parentNode.removeChild(this.endAnchor);
    }
    this.portalAnchor = null;
    this.endAnchor = null;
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
