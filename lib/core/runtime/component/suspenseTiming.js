/**
 * Coordinates `<@suspense delay="..." min-duration="...">` timing per boundary
 * inside a component instance.
 *
 * State transitions per boundary id:
 * - `idle` -> `delaying` when `delay > 0` and a promise suspends (fallback hidden).
 * - `idle` -> `showing` when `delay === 0` and `minDuration > 0` (fallback shown, `minUntil` set).
 * - `delaying` -> `showing` when `delay` expires while promises are still pending.
 * - `delaying` -> `idle` when all promises settle or reject before `delay` expires.
 * - `showing` -> `idle` once all work succeeds and `Date.now() >= minUntil`, or immediately on error.
 */
export class SuspenseTiming {
  /** @type {Map<string, object>} */
  #entries = new Map();

  /** @type {Map<string, { fallbackHtml: string, onMinExpire: Function }>} */
  #pendingForChecks = new Map();

  /** @type {boolean} */
  #disposed = false;

  /**
   * Returns an existing entry or initializes one for `id`.
   * @param {string} id - Boundary identifier (`data-ax-suspense-id`).
   * @param {number} delayMs - Delay duration in milliseconds.
   * @param {number} minDurationMs - Minimum fallback duration in milliseconds.
   * @returns {object} Boundary timing entry.
   */
  #ensureEntry(id, delayMs = 0, minDurationMs = 0) {
    let entry = this.#entries.get(id);
    if (!entry) {
      entry = {
        phase: 'idle',
        delayMs,
        minDurationMs,
        delayTimer: null,
        minTimer: null,
        shownAt: 0,
        minUntil: 0,
        pendingPromises: new Set(),
      };
      this.#entries.set(id, entry);
    } else {
      entry.delayMs = delayMs;
      entry.minDurationMs = minDurationMs;
    }
    return entry;
  }

  /**
   * Clears both active timers on an entry without modifying `pendingPromises`.
   * @param {object} entry - Boundary timing entry.
   */
  #clearTimers(entry) {
    if (entry.delayTimer !== null) {
      clearTimeout(entry.delayTimer);
      entry.delayTimer = null;
    }
    if (entry.minTimer !== null) {
      clearTimeout(entry.minTimer);
      entry.minTimer = null;
    }
  }

  /**
   * Records a pending promise for boundary `id` and returns whether its fallback
   * should currently be displayed.
   *
   * Additional promises arriving while `delaying` or `showing` are tracked without
   * restarting any active timer.
   * @param {string} id - Boundary identifier.
   * @param {{ delayMs: number, minDurationMs: number }} timings - Boundary timing config.
   * @param {Promise<any>} promise - Suspended promise.
   * @param {object} [callbacks] - State-transition callbacks.
   * @param {Function} [callbacks.onDelayExpire] - Fired when `delay` elapses while pending.
   * @param {Function} [callbacks.onSettleBeforeDelay] - Fired when settled before `delay` elapsed.
   * @param {Function} [callbacks.onReject] - Fired if `promise` rejects directly.
   * @returns {{ showFallback: boolean }} Whether fallback UI should render now.
   */
  onSuspend(id, { delayMs, minDurationMs }, promise, callbacks = {}) {
    if (this.#disposed) return { showFallback: false };
    const entry = this.#ensureEntry(id, delayMs, minDurationMs);

    if (promise && typeof promise.then === 'function' && !entry.pendingPromises.has(promise)) {
      entry.pendingPromises.add(promise);
      promise.then(
        () => {
          entry.pendingPromises.delete(promise);
          if (this.#disposed) return;
          if (entry.phase === 'delaying' && entry.pendingPromises.size === 0) {
            this.#clearTimers(entry);
            entry.phase = 'idle';
            callbacks.onSettleBeforeDelay?.();
          }
        },
        (err) => {
          entry.pendingPromises.delete(promise);
          if (this.#disposed) return;
          this.clearBoundary(id);
          callbacks.onReject?.(err);
        },
      );
    }

    if (entry.phase === 'showing') {
      return { showFallback: true };
    }
    if (entry.phase === 'delaying') {
      return { showFallback: false };
    }

    if (delayMs > 0) {
      entry.phase = 'delaying';
      entry.delayTimer = setTimeout(() => {
        entry.delayTimer = null;
        if (this.#disposed || entry.phase !== 'delaying') return;
        entry.phase = 'showing';
        entry.shownAt = Date.now();
        entry.minUntil = entry.minDurationMs > 0 ? entry.shownAt + entry.minDurationMs : 0;
        callbacks.onDelayExpire?.();
      }, delayMs);
      return { showFallback: false };
    }

    entry.phase = 'showing';
    entry.shownAt = Date.now();
    entry.minUntil = minDurationMs > 0 ? entry.shownAt + minDurationMs : 0;
    return { showFallback: true };
  }

  /**
   * Checks whether a boundary whose body rendered without throwing should still hold
   * its fallback for the remainder of `min-duration`.
   * @param {string} id - Boundary identifier.
   * @param {Function} [onMinExpire] - Callback fired once the hold completes.
   * @returns {{ keepFallback: boolean }} True while the fallback must remain visible.
   */
  onBodySuccess(id, onMinExpire) {
    if (this.#disposed) return { keepFallback: false };
    const entry = this.#entries.get(id);
    if (!entry) return { keepFallback: false };

    if (entry.phase === 'delaying') {
      this.#clearTimers(entry);
      entry.pendingPromises.clear();
      entry.phase = 'idle';
      entry.shownAt = 0;
      entry.minUntil = 0;
      return { keepFallback: false };
    }

    if (entry.phase === 'showing') {
      const remaining = entry.minUntil - Date.now();
      if (remaining > 0) {
        if (entry.minTimer === null) {
          entry.minTimer = setTimeout(() => {
            entry.minTimer = null;
            if (this.#disposed) return;
            if (entry.pendingPromises.size === 0) {
              entry.phase = 'idle';
              entry.shownAt = 0;
              entry.minUntil = 0;
              onMinExpire?.();
            }
          }, remaining);
        }
        return { keepFallback: true };
      }
      this.#clearTimers(entry);
      entry.pendingPromises.clear();
      entry.phase = 'idle';
      entry.shownAt = 0;
      entry.minUntil = 0;
      return { keepFallback: false };
    }

    return { keepFallback: false };
  }

  /**
   * Registers a deferred `onBodySuccess` hold check for a boundary containing `<@for>`,
   * allowing `ListManager` to evaluate and surface rejections before holding the fallback.
   * @param {string} id - Boundary identifier.
   * @param {string} fallbackHtml - Unescaped fallback markup.
   * @param {Function} onMinExpire - Callback fired once `min-duration` elapses.
   */
  deferForCheck(id, fallbackHtml, onMinExpire) {
    if (this.#disposed) return;
    const entry = this.#entries.get(id);
    if (entry && entry.phase !== 'idle') {
      this.#pendingForChecks.set(id, { fallbackHtml, onMinExpire });
    }
  }

  /**
   * Returns and clears queued `<@for>` hold checks.
   * @returns {Array<{ id: string, fallbackHtml: string, onMinExpire: Function }>}
   */
  drainDeferredChecks() {
    if (this.#pendingForChecks.size === 0) return [];
    const checks = Array.from(this.#pendingForChecks.entries()).map(([id, data]) => ({ id, ...data }));
    this.#pendingForChecks.clear();
    return checks;
  }

  /**
   * Resets a boundary immediately on error or DOM detachment.
   * @param {string} id - Boundary identifier.
   */
  clearBoundary(id) {
    const entry = this.#entries.get(id);
    if (!entry) return;
    this.#clearTimers(entry);
    entry.pendingPromises.clear();
    this.#pendingForChecks.delete(id);
    entry.phase = 'idle';
    entry.shownAt = 0;
    entry.minUntil = 0;
  }

  /**
   * Cancels all pending timers and resets every boundary entry on component teardown.
   */
  dispose() {
    this.#disposed = true;
    for (const entry of this.#entries.values()) {
      this.#clearTimers(entry);
      entry.pendingPromises.clear();
    }
    this.#entries.clear();
    this.#pendingForChecks.clear();
  }
}
