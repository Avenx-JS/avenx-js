/**
 * @file range.js
 * @description Shared range primitive and local-binding helpers for compiled control-flow blocks.
 * @module lib/core/renderer/program/blocks/range
 */

import {
  getPortalAnchor,
  linkPortalNodes,
  notifyPortalContentChange,
  unlinkPortalNodes,
} from '../../../events/modifiers.js';
import { enter, leave } from '../../transitions.js';

/**
 * Merges a parent block's local bindings with a child's.
 *
 * A loop inside a loop reads both bindings, so locals chain rather than
 * replace. The merge is a copy because a reused entry's values are written in
 * place, and sharing one object between entries would make every row show the
 * last row's values.
 * @param {object|null} parent - The enclosing block's locals.
 * @param {object|null} own - This block's own bindings.
 * @returns {object|null} The merged locals.
 */
export function mergeLocals(parent, own) {
  if (!own) return parent;
  if (!parent) return own;
  return { ...parent, ...own };
}

/**
 * Collects the top-level nodes of a fragment before it is inserted.
 *
 * Read before insertion because a fragment is emptied by `insertBefore`, and
 * the binding needs the list to remove exactly these nodes later.
 * @param {DocumentFragment} fragment - The fragment about to be inserted.
 * @returns {Node[]} Its top-level nodes, in order.
 */
export function fragmentNodes(fragment) {
  const nodes = [];
  for (let child = fragment.firstChild; child; child = child.nextSibling) {
    nodes.push(child);
  }
  return nodes;
}

/**
 * Writes new local bindings into a mounted instance.
 * @param {object} instance - The instance to update.
 * @param {object} locals - The new bindings.
 * @returns {boolean} True when any bound value changed.
 */
export function applyLocals(instance, locals) {
  const target = instance.locals;
  if (!target) return false;

  let changed = false;
  for (const [name, value] of Object.entries(locals)) {
    if (target[name] !== value) {
      target[name] = value;
      changed = true;
    }
  }
  return changed;
}

/**
 * One rendered block: its instance and the nodes it put in the document.
 */
export class BlockRange {
  /**
   * @param {object} block - The block program.
   * @param {function(object, (object|null), (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object|null} locals - Local bindings for this block's expressions.
   * @param {object|null} [hostOverride] - Optional host override for boundary interception.
   */
  constructor(block, createInstance, locals, hostOverride = null) {
    /** @type {object} */
    this.instance = createInstance(block, locals, hostOverride);
    /** @type {Node[]} */
    this.nodes = [];
    /** @type {object|null} */
    this.locals = locals;
  }

  /**
   * Whether the block could be prepared in this host environment.
   * @returns {boolean} True when it can be mounted.
   */
  get usable() {
    return this.instance.usable;
  }

  /**
   * Builds this block's detached DOM fragment and runs its initial bindings.
   * @returns {DocumentFragment|null} The fragment, or null if unusable or disposed mid-create.
   */
  prepare() {
    const fragment = this.instance.create();
    if (!fragment || this.instance.disposed) return null;
    return fragment;
  }

  /**
   * Inserts a prepared fragment after `after` and starts enter transitions.
   * @param {Node} parent - The parent node.
   * @param {Node} after - The node to insert after.
   * @param {DocumentFragment} fragment - The prepared fragment.
   * @returns {Node} The last node inserted, for chaining.
   */
  insert(parent, after, fragment) {
    this.nodes = fragmentNodes(fragment);
    // All that a block renders goes to its slot, white space and comments too, see slots.js.
    if (after.__axSlot) for (const node of this.nodes) node.__axSlot = after.__axSlot;
    const inheritedPortalAnchor = getPortalAnchor(after);
    if (inheritedPortalAnchor) linkPortalNodes(this.nodes, inheritedPortalAnchor);
    parent.insertBefore(fragment, after.nextSibling);
    for (const node of this.nodes) {
      if (node.nodeType === 1 && node._transitionName && !node.axShowInitialized) {
        enter(node, node._transitionName);
      }
    }
    if (inheritedPortalAnchor) notifyPortalContentChange(inheritedPortalAnchor);
    return this.nodes.length > 0 ? this.nodes[this.nodes.length - 1] : after;
  }

  /**
   * Creates the block's DOM and inserts it after `after`.
   * @param {Node} parent - The parent node.
   * @param {Node} after - The node to insert after.
   * @returns {Node} The last node inserted, for chaining.
   */
  mount(parent, after) {
    const fragment = this.prepare();
    if (!fragment) return after;
    return this.insert(parent, after, fragment);
  }

  /**
   * Moves this block's nodes so they follow `after`, preserving their order.
   * @param {Node} parent - The parent node.
   * @param {Node} after - The node to follow.
   * @returns {Node} The last node of this range.
   */
  moveAfter(parent, after) {
    let cursor = after;
    for (const node of this.nodes) {
      if (node.previousSibling !== cursor) {
        parent.insertBefore(node, cursor.nextSibling);
      }
      cursor = node;
    }
    return cursor;
  }

  /**
   * Removes this block's nodes and releases its effects.
   */
  dispose() {
    const portalAnchor = this.nodes.length > 0 ? getPortalAnchor(this.nodes[0]) : null;
    unlinkPortalNodes(this.nodes);
    let waitingForLeave = false;
    for (const node of this.nodes) {
      if (node.parentNode) {
        if (node.nodeType === 1 && node._transitionName && (!node.style || node.style.display !== 'none')) {
          waitingForLeave = true;
          leave(node, node._transitionName, () => {
            if (node.parentNode) node.parentNode.removeChild(node);
            if (portalAnchor) notifyPortalContentChange(portalAnchor);
            this.announceRemoval(node);
          });
        } else {
          node.parentNode.removeChild(node);
          this.announceRemoval(node);
        }
      }
    }
    this.nodes = [];
    this.instance.dispose();
    if (portalAnchor && !waitingForLeave) notifyPortalContentChange(portalAnchor);
  }

  /**
   * Announces that a node of this block is gone, so that the components in it are unmounted.
   * @param {Node} node - The removed node.
   */
  announceRemoval(node) {
    if (node.nodeType === 1) this.instance.host?.onBlockRemoved?.(node);
  }
}

/**
 * The state one range op keeps between evaluations.
 *
 * Held on the binding rather than in a map keyed by op, so it is released with
 * the instance and cannot outlive the DOM it refers to.
 */
export class RangeBinding {
  /**
   * @param {Text} anchor - The text node the compiler reserved for this op.
   * @param {function(object, (object|null), (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted = null) {
    this.anchor = anchor;
    this.createInstance = createInstance;
    this.blocks = blocks;
    this.locals = locals;
    /**
     * Called after a block's nodes enter the document.
     *
     * A block can contain a child-component mount point, and the pass that
     * instantiates those scans the subtree -- so it has to be told that the
     * subtree grew. Without this a component inside `<@for>`, `<@if>` or
     * `<@defer>` renders its placeholder and never mounts, which is exactly
     * the defect the E2E suite pinned for `<@defer>`.
     * @type {function(): void|null}
     */
    this.onBlockMounted = onBlockMounted;
  }

  /**
   * Mounts a range and announces it.
   * @param {BlockRange} range - The range to mount.
   * @param {Node} parent - The parent node.
   * @param {Node} after - The node to insert after.
   * @returns {Node} The last node inserted.
   */
  mountRange(range, parent, after) {
    const last = range.mount(parent, after);
    if (this.onBlockMounted) this.onBlockMounted();
    return last;
  }

  /**
   * The node new content is inserted into.
   * @returns {Node|null} The anchor's parent.
   */
  get parent() {
    return this.anchor ? this.anchor.parentNode : null;
  }

  /**
   * Builds a range for one block index.
   * @param {number} index - The block index.
   * @param {object|null} [extra] - Local bindings this block adds.
   * @param {object|null} [hostOverride] - Optional host override for boundary interception.
   * @returns {BlockRange|null} The range, or null when the index is absent.
   */
  createRange(index, extra = null, hostOverride = null) {
    const block = this.blocks[index];
    if (!block) return null;
    const range = new BlockRange(block, this.createInstance, mergeLocals(this.locals, extra), hostOverride);
    return range.usable ? range : null;
  }
}
