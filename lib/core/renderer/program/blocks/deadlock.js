/**
 * @file deadlock.js
 * @description Deadlock boundary block manager for `<@deadlock>`.
 * @module lib/core/renderer/program/blocks/deadlock
 */

import { logger } from '../../../runtime/AvenxLogger.js';
import { registerDeadlockBinding, unregisterDeadlockBinding } from '../../deadlockManager.js';
import { BoundaryBinding } from './boundary.js';

/**
 * Unmounts any child component instances mounted inside a list of DOM nodes.
 * @param {Node[]} nodes - Top-level nodes of a disposed block range.
 */
function unmountSubtreeComponents(nodes) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!node || node.nodeType !== 1) continue;
    if (node.__avenx_comp_instance && typeof node.__avenx_comp_instance.unmount === 'function') {
      try {
        node.__avenx_comp_instance.unmount();
      } catch (e) {
        logger.error('Error unmounting deadlocked child component:', e);
      }
    }
    if (typeof node.querySelectorAll === 'function') {
      node.querySelectorAll('[data-avenx-comp], [data-avenx-comp-dynamic]').forEach((child) => {
        if (child.__avenx_comp_instance && typeof child.__avenx_comp_instance.unmount === 'function') {
          try {
            child.__avenx_comp_instance.unmount();
          } catch (e) {
            logger.error('Error unmounting deadlocked child component:', e);
          }
        }
      });
    }
  }
}

/**
 * Renders a `<@deadlock>` boundary block, unmounting its body and rendering `<@fallback as="...">` when tripped.
 */
export class DeadlockBinding extends BoundaryBinding {
  /**
   * @param {Text} anchor - The op's anchor inside the `[data-ax-deadlock]` container.
   * @param {function(object, (object|null), (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   * @param {object|null} [host] - The enclosing instance's host callbacks.
   * @param {Element|null} [element] - The `[data-ax-deadlock]` container element.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted, host = null, element = null) {
    super(anchor, createInstance, blocks, locals, onBlockMounted, host);
    /** @type {Element|null} */
    this.element = element;
    /** @type {boolean} */
    this.tripped = false;
    /** @type {any} */
    this.caughtError = null;
    if (this.element) {
      registerDeadlockBinding(this.element, this);
    }
  }

  /**
   * Binds `name`, the configured `as` error alias, and `error` (when not shadowed) for `<@fallback>`.
   * @returns {object} The fallback local bindings.
   */
  _fallbackLocals() {
    const boundaryName = (this.op && this.op.name) || 'anonymous';
    const errorAs = (this.op && this.op.as) || 'error';
    const locals = {
      name: boundaryName,
      [errorAs]: this.caughtError,
    };
    if (errorAs !== 'error' && !(this.locals && 'error' in this.locals)) {
      locals.error = this.caughtError;
    }
    return locals;
  }

  /**
   * Mounts or refreshes the protected body block, or refreshes an active fallback while tripped.
   * @param {object} op - The `deadlock` op.
   */
  update(op) {
    if (this.disposed) return;
    this.op = op;
    if (this.inFallback || this.tripped) {
      if (this.fallbackRange) {
        this.fallbackRange.instance.refresh();
      }
      return;
    }
    if (this.bodyRange) {
      this.bodyRange.instance.refresh();
      return;
    }
    const parent = this.parent;
    if (!parent) return;
    const range = this.createRange(op.b);
    if (!range) return;
    this.bodyRange = range;
    this.mountRange(range, parent, this.anchor);
  }

  /**
   * Trips this deadlock boundary, unmounting its body subtree and rendering `<@fallback>` if declared.
   * @param {Error|object} [error] - Error or diagnostic payload.
   */
  trip(error = {}) {
    if (this.disposed || this.tripped) return;
    this.tripped = true;

    if (this.bodyRange) {
      unmountSubtreeComponents(this.bodyRange.nodes);
      this.bodyRange.dispose();
      this.bodyRange = null;
    }

    if (this.op && this.op.fb !== undefined) {
      this.caughtError =
        error instanceof Error
          ? { message: error.message, stack: error.stack, name: error.name }
          : typeof error === 'object' && error !== null
            ? { message: error.message || 'Reactive cycle detected', ...error }
            : { message: String(error) };

      this._setInFallback(true);
      const parent = this.parent;
      if (parent) {
        this._showFallback(this.op, parent);
      }
    }
  }

  /**
   * Clears the internal tripped marker without removing mounted fallback DOM or restoring body content.
   */
  reset() {
    this.tripped = false;
  }

  /**
   * Unregisters the element binding and disposes body and fallback ranges.
   */
  dispose() {
    if (this.element) {
      unregisterDeadlockBinding(this.element, this);
    }
    super.dispose();
  }
}
