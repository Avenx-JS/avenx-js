/**
 * @file boundary.js
 * @description Shared boundary control-flow base, `<@suspense>`, and `<@errorBoundary>` block managers.
 * @module lib/core/renderer/program/blocks/boundary
 */

import { RangeBinding, applyLocals, mergeLocals } from './range.js';

/**
 * Shared control-flow base for `<@suspense>` and `<@errorBoundary>`.
 *
 * Owns a body block and an optional fallback block at one anchor. The body is
 * prepared in a detached fragment before entering the document so an existing
 * fallback stays mounted without flicker while a retry is still tripping.
 */
export class BoundaryBinding extends RangeBinding {
  /**
   * @param {Text} anchor - The op's anchor.
   * @param {function(object, (object|null), (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   * @param {object|null} [host] - The enclosing instance's host callbacks.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted, host = null) {
    super(anchor, createInstance, blocks, locals, onBlockMounted);
    /** @type {object|null} */
    this.host = host;
    /** @type {import('./range.js').BlockRange|null} */
    this.bodyRange = null;
    /** @type {import('./range.js').BlockRange|null} */
    this.fallbackRange = null;
    /** @type {boolean} */
    this.inFallback = false;
    /** @type {boolean} */
    this.disposed = false;
    /** @type {object|null} */
    this.op = null;
    this._trying = false;
    this._tripped = false;
    this._attemptingRange = null;
  }

  /**
   * Returns the derived host passed to the protected body block.
   * @returns {object|null} The derived host.
   */
  _createBodyHost() {
    return null;
  }

  /**
   * Returns local bindings exposed to the `<@fallback>` block, or null.
   * @returns {object|null} Local bindings.
   */
  _fallbackLocals() {
    return null;
  }

  /**
   * Updates the boundary, refreshing an active body or attempting a mount/retry.
   * @param {object} op - The boundary op.
   */
  update(op) {
    if (this.disposed) return;
    this.op = op;
    if (this.bodyRange) {
      this.bodyRange.instance.refresh();
      return;
    }
    this.tryBody(op);
  }

  /**
   * Refreshes the active body or retries from fallback.
   */
  refresh() {
    if (this.disposed || !this.op) return;
    this.update(this.op);
  }

  /**
   * Prepares and mounts the protected body block, falling back when it trips.
   * @param {object} op - The boundary op.
   */
  tryBody(op) {
    if (this.disposed) return;
    const parent = this.parent;
    if (!parent) return;

    if (op.fb === undefined) {
      const range = this.createRange(op.b);
      if (!range) return;
      const fragment = range.prepare();
      if (!fragment || this.disposed) {
        range.dispose();
        return;
      }
      this.bodyRange = range;
      range.insert(parent, this.anchor, fragment);
      if (this.onBlockMounted) this.onBlockMounted();
      return;
    }

    const range = this.createRange(op.b, null, this._createBodyHost());
    if (!range) return;

    this._attemptingRange = range;
    this._trying = true;
    this._tripped = false;
    const fragment = range.prepare();
    this._trying = false;
    this._attemptingRange = null;

    if (this.disposed) {
      range.dispose();
      return;
    }

    if (this._tripped || !fragment) {
      range.dispose();
      this._showFallback(op, parent);
      return;
    }

    if (this._shouldHoldFallback(op)) {
      range.dispose();
      return;
    }

    this._onBodyReady();
    this._hideFallback();
    this._setInFallback(false);
    this.bodyRange = range;
    range.insert(parent, this.anchor, fragment);
    if (this.onBlockMounted) this.onBlockMounted();
  }

  /**
   * Hook allowing subclasses to hold the active fallback even after the body prepares cleanly.
   * @returns {boolean} True to keep the fallback visible for now.
   */
  _shouldHoldFallback() {
    return false;
  }

  /**
   * Hook invoked right before the prepared body replaces the fallback.
   */
  _onBodyReady() {}

  /**
   * Switches this boundary into its fallback state.
   */
  _trip() {
    this._setInFallback(true);
    if (this._trying) {
      this._tripped = true;
      this._attemptingRange?.instance.dispose();
      return;
    }
    if (this.bodyRange) {
      this.bodyRange.dispose();
      this.bodyRange = null;
    }
    const parent = this.parent;
    if (parent && this.op) {
      this._showFallback(this.op, parent);
    }
  }

  /**
   * Mounts or refreshes the `<@fallback>` block.
   * @param {object} op - The boundary op.
   * @param {Node} parent - The anchor's parent.
   */
  _showFallback(op, parent) {
    if (op.fb === undefined || this.disposed) return;
    const extra = this._fallbackLocals();
    if (this.fallbackRange) {
      const nextLocals = mergeLocals(this.locals, extra);
      if (nextLocals) {
        const changed = applyLocals(this.fallbackRange.instance, nextLocals);
        if (changed) this.fallbackRange.instance.refresh();
      }
      return;
    }
    this.fallbackRange = this.createRange(op.fb, extra);
    if (this.fallbackRange) {
      this.mountRange(this.fallbackRange, parent, this.anchor);
    }
  }

  /**
   * Removes the active `<@fallback>` block.
   */
  _hideFallback() {
    if (!this.fallbackRange) return;
    this.fallbackRange.dispose();
    this.fallbackRange = null;
  }

  /**
   * Updates fallback tracking on the host.
   * @param {boolean} active - Whether the fallback is active.
   */
  _setInFallback(active) {
    if (this.inFallback === active) return;
    this.inFallback = active;
    this.host?.onBoundaryStateChange?.(this, active);
  }

  /**
   * Releases the body and fallback blocks.
   */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._setInFallback(false);
    if (this.bodyRange) {
      this.bodyRange.dispose();
      this.bodyRange = null;
    }
    this._hideFallback();
  }
}

/**
 * Renders a `<@suspense>` block, swapping to `<@fallback>` while a promise inside is pending.
 */
export class SuspenseBinding extends BoundaryBinding {
  /**
   * @param {Text} anchor - The op's anchor.
   * @param {function(object, (object|null), (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   * @param {object|null} [host] - The enclosing instance's host callbacks.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted, host = null) {
    super(anchor, createInstance, blocks, locals, onBlockMounted, host);
    /** @type {Set<Promise>} */
    this.pendingPromises = new Set();
    /** @type {WeakSet<Promise>} */
    this.settledPromises = new WeakSet();
    /** @type {'idle'|'delaying'|'showing'} */
    this.phase = 'idle';
    /** @type {any} */
    this.delayTimer = null;
    /** @type {any} */
    this.minTimer = null;
    /** @type {number} */
    this.minUntil = 0;
  }

  /**
   * Clears any active delay or min-duration timers.
   * @private
   */
  #clearTimers() {
    if (this.delayTimer !== null) {
      clearTimeout(this.delayTimer);
      this.delayTimer = null;
    }
    if (this.minTimer !== null) {
      clearTimeout(this.minTimer);
      this.minTimer = null;
    }
  }

  /**
   * Overrides `onSuspend` for the protected body so pending promises trip this boundary.
   * @returns {object|null} The derived host.
   */
  _createBodyHost() {
    return this.host ? { ...this.host, onSuspend: (promise) => this.handleSuspend(promise) } : null;
  }

  /**
   * Suppresses mounting the fallback while a `delay` timer is still pending.
   * @param {object} op - The boundary op.
   * @param {Node} parent - The anchor's parent.
   */
  _showFallback(op, parent) {
    if (this.phase === 'delaying') return;
    super._showFallback(op, parent);
  }

  /**
   * Keeps the fallback visible until `min-duration` elapses after it was shown.
   * @param {object} op - The boundary op.
   * @returns {boolean} True when the fallback must stay mounted.
   */
  _shouldHoldFallback(op) {
    if (this.phase !== 'showing' || !(op && op.min > 0)) return false;
    const remaining = this.minUntil - Date.now();
    if (remaining <= 0) return false;
    if (this.minTimer === null) {
      this.minTimer = setTimeout(() => {
        this.minTimer = null;
        if (this.disposed) return;
        if (this.pendingPromises.size === 0) {
          this.phase = 'idle';
          this.minUntil = 0;
          if (this.op) {
            this.tryBody(this.op);
            if (!this.inFallback) {
              this.host?.onRendered?.();
            }
          }
        }
      }, remaining);
    }
    return true;
  }

  /**
   * Resets timing state once the body is ready to mount.
   */
  _onBodyReady() {
    this.#clearTimers();
    this.phase = 'idle';
    this.minUntil = 0;
  }

  /**
   * Handles a pending promise thrown inside the protected body.
   * @param {Promise<any>} promise - The pending promise.
   */
  handleSuspend(promise) {
    if (this.disposed) return;
    if (this.op && this.op.fb === undefined) {
      this.host?.onSuspend?.(promise);
      return;
    }
    this.#trackPromise(promise);

    const delayMs = this.op && this.op.delay > 0 ? this.op.delay : 0;
    const minDurationMs = this.op && this.op.min > 0 ? this.op.min : 0;
    if (this.phase === 'idle') {
      if (delayMs > 0) {
        this.phase = 'delaying';
        this.delayTimer = setTimeout(() => {
          this.delayTimer = null;
          if (this.disposed || this.phase !== 'delaying') return;
          this.phase = 'showing';
          this.minUntil = minDurationMs > 0 ? Date.now() + minDurationMs : 0;
          const parent = this.parent;
          if (parent && this.op) {
            super._showFallback(this.op, parent);
          }
        }, delayMs);
      } else if (minDurationMs > 0) {
        this.phase = 'showing';
        this.minUntil = Date.now() + minDurationMs;
      }
    }

    this._trip();
  }

  /**
   * Subscribes to settlement of a suspended promise to retry the body.
   * @param {Promise<any>} promise - The pending promise.
   * @private
   */
  #trackPromise(promise) {
    if (!promise || typeof promise.then !== 'function') return;
    if (this.pendingPromises.has(promise) || this.settledPromises.has(promise)) return;
    this.pendingPromises.add(promise);
    const onResolve = () => {
      this.pendingPromises.delete(promise);
      this.settledPromises.add(promise);
      if (this.disposed || !this.inFallback || !this.op) return;
      this.tryBody(this.op);
      if (!this.inFallback) {
        this.host?.onRendered?.();
      }
    };
    const onReject = () => {
      this.pendingPromises.delete(promise);
      this.settledPromises.add(promise);
      if (this.disposed) return;
      this.#clearTimers();
      this.phase = 'idle';
      this.minUntil = 0;
      if (!this.inFallback || !this.op) return;
      this.tryBody(this.op);
      if (!this.inFallback) {
        this.host?.onRendered?.();
      }
    };
    promise.then(onResolve, onReject);
  }

  /**
   * Clears pending timing timers alongside the boundary's DOM ranges.
   */
  dispose() {
    this.#clearTimers();
    this.phase = 'idle';
    this.minUntil = 0;
    this.pendingPromises.clear();
    super.dispose();
  }
}

/**
 * Renders an `<@errorBoundary>` block, swapping to `<@fallback as="...">` on error.
 */
export class ErrorBoundaryBinding extends BoundaryBinding {
  /**
   * @param {Text} anchor - The op's anchor.
   * @param {function(object, (object|null), (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   * @param {object|null} [host] - The enclosing instance's host callbacks.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted, host = null) {
    super(anchor, createInstance, blocks, locals, onBlockMounted, host);
    /** @type {any} */
    this.caughtError = null;
  }

  /**
   * Overrides `onError` for the protected body so render/resource errors trip this boundary.
   * @returns {object|null} The derived host.
   */
  _createBodyHost() {
    return this.host ? { ...this.host, onError: (error) => this.handleError(error) } : null;
  }

  /**
   * Binds the caught error under the declared `as` name (default `error`).
   * @returns {object} The error local map.
   */
  _fallbackLocals() {
    const errorAs = (this.op && this.op.as) || 'error';
    return { [errorAs]: this.caughtError };
  }

  /**
   * Handles a render or resource error thrown inside the protected body.
   * @param {any} error - The thrown failure.
   */
  handleError(error) {
    if (this.disposed) return;
    if (this.op && this.op.fb === undefined) {
      this.host?.onError?.(error);
      return;
    }
    this.caughtError = error;
    this._trip();
  }

  /**
   * Clears the caught error once a retry succeeds.
   * @param {object} op - The error boundary op.
   */
  tryBody(op) {
    const wasInFallback = this.inFallback;
    super.tryBody(op);
    if (!this.inFallback && wasInFallback) {
      this.caughtError = null;
    }
  }
}
