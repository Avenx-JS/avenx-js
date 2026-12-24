import { AvenxWatcher } from './watcher.js';
import { tracer } from '../trace/tracer.js';
import {
  takeRecordedResponse,
  traceResourceStart,
  traceResourceSettle,
} from '../trace/resource.js';

const VALID_BACKOFFS = new Set(['exponential', 'linear', 'fixed']);

/**
 * Extracts a Retry-After delay in milliseconds from an error or its response headers, if present.
 * Supports delta-seconds (e.g. "2") and HTTP-date values (RFC 9110).
 * @param {any} err
 * @returns {number|null}
 */
export function parseRetryAfter(err) {
  if (!err || typeof err !== 'object') return null;
  let raw = err.retryAfter;
  if (raw === undefined || raw === null) {
    const headers = err.headers || (err.response && err.response.headers);
    if (headers) {
      if (typeof headers.get === 'function') {
        raw = headers.get('retry-after');
      } else if (typeof headers === 'object') {
        raw = headers['retry-after'] ?? headers['Retry-After'];
      }
    }
  }
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw * 1000 : null;
  }
  const str = String(raw).trim();
  if (!str) return null;
  if (/^\d+(?:\.\d+)?$/.test(str)) {
    const seconds = Number(str);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
  }
  const targetMs = Date.parse(str);
  if (!Number.isNaN(targetMs)) {
    return Math.max(0, targetMs - Date.now());
  }
  return null;
}

/**
 * Default retryability predicate for Resource fetches.
 * Retries HTTP 408, 429, 5xx, and network/non-HTTP errors; does not retry other 4xx or aborts.
 * @param {any} err
 * @returns {boolean}
 */
export function defaultRetryIf(err) {
  if (!err) return true;
  if (err.name === 'AbortError' || err.message === 'canceled') return false;
  const status =
    typeof err.status === 'number'
      ? err.status
      : typeof err.statusCode === 'number'
        ? err.statusCode
        : err.response && typeof err.response.status === 'number'
          ? err.response.status
          : null;
  if (status !== null) {
    return status === 408 || status === 429 || (status >= 500 && status <= 599);
  }
  return true;
}

/**
 * Normalizes a numeric or object retry option into a resolved config, or null when disabled.
 * @param {number|object|null|undefined} raw
 * @returns {object|null}
 */
function normalizeRetryOptions(raw) {
  if (raw === undefined || raw === null || raw === false || raw === 0) return null;
  const obj = typeof raw === 'number' ? { attempts: raw } : raw;
  if (typeof obj !== 'object' || obj === null) return null;
  const attempts = Number(obj.attempts);
  if (!Number.isInteger(attempts) || attempts <= 0) return null;
  const backoff = VALID_BACKOFFS.has(obj.backoff) ? obj.backoff : 'exponential';
  const initialDelay = typeof obj.initialDelay === 'number' && obj.initialDelay >= 0 ? obj.initialDelay : 300;
  const maxDelay = typeof obj.maxDelay === 'number' && obj.maxDelay >= 0 ? obj.maxDelay : 30000;
  const jitter = obj.jitter !== false;
  const retryIf =
    typeof obj.retryIf === 'function'
      ? obj.retryIf
      : typeof obj.shouldRetry === 'function'
        ? obj.shouldRetry
        : defaultRetryIf;
  const random = typeof obj.random === 'function' ? obj.random : Math.random;
  return { attempts, backoff, initialDelay, maxDelay, jitter, retryIf, random };
}

/**
 * Computes the delay in milliseconds before the given retry attempt (1-based).
 * @param {object} cfg
 * @param {number} attempt
 * @param {any} err
 * @returns {number}
 */
function computeRetryDelay(cfg, attempt, err) {
  const retryAfter = parseRetryAfter(err);
  if (retryAfter !== null) return retryAfter;
  let base;
  if (cfg.backoff === 'fixed') {
    base = cfg.initialDelay;
  } else if (cfg.backoff === 'linear') {
    base = cfg.initialDelay * attempt;
  } else {
    base = cfg.initialDelay * 2 ** (attempt - 1);
  }
  const capped = Math.min(cfg.maxDelay, base);
  if (!cfg.jitter || capped === 0) return capped;
  // Equal jitter keeps delay within [0.5 * capped, capped] so clients spread out without 0ms bursts.
  return Math.round(capped * (0.5 + cfg.random() * 0.5));
}

/**
 * A reactive resource that evaluates a handler function asynchronously.
 * Supports Suspense and Error Boundaries by throwing Promises/Errors during render.
 */
export class Resource {
  /**
   * @param {string} name - Resource name.
   * @param {function(AbortSignal): any} handlerFn - The function to execute (e.g., fetch call).
   * @param {object} [componentContext] - The component instance context.
   * @param {object} [options] - Resource options (e.g., pollInterval).
   */
  constructor(name, handlerFn, componentContext, options = {}) {
    this.name = name;
    this.handlerFn = handlerFn;

    let ctx = componentContext;
    let opts = options;
    if (
      componentContext &&
      typeof componentContext === 'object' &&
      !('renderWatcher' in componentContext || 'update' in componentContext || '$app' in componentContext || 'state' in componentContext) &&
      ('pollInterval' in componentContext || 'retry' in componentContext)
    ) {
      opts = componentContext;
      ctx = null;
    }

    this.componentContext = ctx || null;
    this.options = opts || {};

    this.status = 'idle'; // 'idle' | 'pending' | 'retrying' | 'resolved' | 'rejected'
    this.value = undefined;
    this.error = undefined;
    this.promise = null;
    this.attempt = 0;
    this._retryConfig = normalizeRetryOptions(this.options.retry);
    this.maxAttempts = this._retryConfig ? this._retryConfig.attempts : 0;
    this._retryTimer = null;

    // Race-condition guard and cancellation tokens
    this._requestId = 0;
    this._abortController = null;
    this._isTornDown = false;
    this._isUnloading = false;
    this._isPageCached = false;

    if (typeof window !== 'undefined' && window.addEventListener) {
      this._onPageHide = (event) => {
        if (!event.persisted) {
          this._isUnloading = true;
          this.teardown();
          return;
        }
        this._isPageCached = true;
        this.watcher.pause();
        this._stopPolling();
        this._cancelRequest();
      };
      this._onPageShow = (event) => {
        if (!event.persisted || !this._isPageCached) return;
        this._isPageCached = false;
        this.watcher.resume();
        this._startPolling();
        this.watcher.value = this.watcher.get();
        this.fetch(this.watcher.value);
      };
      window.addEventListener('pagehide', this._onPageHide);
      window.addEventListener('pageshow', this._onPageShow);
    }

    this.pollTimer = null;
    this.pollInterval = this.options.pollInterval ? Number(this.options.pollInterval) : 0;

    /**
     * The trace node for the request currently in flight, so its settlement can
     * point back at it.
     * @type {object|null}
     */
    this.traceRequest = null;

    // Create a watcher that tracks reactive dependencies inside handlerFn
    this.watcher = new AvenxWatcher(
      () => {
        // During replay the recorded settlement stands in for the handler
        // entirely, rather than running it and discarding the result: the
        // handler *is* the network call, so calling it would hit the network.
        // The cost is that a replayed resource does not re-track the
        // dependencies its handler reads. Any behaviour that depends on it
        // shows up as a divergence during replay rather than passing quietly.
        const recorded = takeRecordedResponse(this.name);
        if (recorded) {
          return recorded.status === 'rejected'
            ? Promise.reject(Object.assign(new Error(recorded.error?.message || 'Recorded failure'), {
              name: recorded.error?.name || 'Error',
            }))
            : Promise.resolve(recorded.value);
        }
        // Evaluate the handler to track dependencies
        return this._executeHandler();
      },
      (newResult) => {
        // Triggered when reactive dependencies change
        this.fetch(newResult);
      },
      { name: `Resource#${name}` }
    );

    // Initiate the first fetch manually with the initial evaluated value
    this.fetch(this.watcher.value);

    this._startPolling();
  }

  // --- Non-throwing Status Accessors ---

  /**
   * Indicates whether the resource is currently pending or retrying.
   * @returns {boolean}
   */
  get loading() {
    return this.status === 'pending' || this.status === 'retrying';
  }

  /**
   * Indicates whether the resource is currently waiting for or running a retry attempt.
   * @returns {boolean}
   */
  get retrying() {
    return this.status === 'retrying';
  }

  // --- Internal Helper Methods ---

  /** Clears any scheduled retry timer. */
  _clearRetryTimer() {
    if (this._retryTimer != null) {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }
  }

  /** Starts a fresh polling interval when polling is configured. */
  _startPolling() {
    if (this.pollInterval > 0) {
      this.pollTimer = setInterval(() => {
        // Never overlap or cancel an active fetch or retry cycle; resume on the next tick after settlement.
        if (this.status === 'pending' || this.status === 'retrying') return;
        const val = typeof this.watcher.get === 'function' ? this.watcher.get() : this.watcher.value;
        this.fetch(val);
      }, this.pollInterval);
    }
  }

  /** Clears the polling interval without changing its configuration. */
  _stopPolling() {
    if (this.pollTimer != null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  /** Aborts the current request, cancels any pending retry, and discards any late result. */
  _cancelRequest() {
    this._requestId++;
    this._clearRetryTimer();
    if (this._abortController) {
      this._abortController.abort();
      this._abortController = null;
    }
  }

  /**
   * Invokes the user handler passing the active abort signal.
   * @private
   */
  _executeHandler() {
    if (this._abortController) {
      this._abortController.abort();
    }
    this._abortController = new AbortController();
    try {
      return this.handlerFn.call(this.componentContext, this._abortController.signal);
    } catch (error) {
      // Keep dependency tracking synchronous and let fetch handle both failure paths.
      return Promise.reject(error);
    }
  }

  /**
   * Notifies the parent component to schedule a re-render.
   * @private
   */
  _notifyComponent() {
    if (this._isTornDown || this._isUnloading || this._isPageCached) return;
    if (this.componentContext) {
      if (this.componentContext.$isUnmounted) return;
      if (this.componentContext.renderWatcher) {
        this.componentContext.renderWatcher.dirty = true;
      }
      if (typeof this.componentContext.update === 'function') {
        this.componentContext.update();
      }
    }
  }

  /**
   * Evaluates the resource result and updates internal state with request ID guard.
   * @param {any} result - The result from the handler (Promise or sync value).
   * @returns {Promise<any>}
   */
  fetch(result) {
    this._clearRetryTimer();
    const currentId = ++this._requestId;
    this.status = 'pending';
    this.error = undefined;
    this.attempt = 0;

    const pending = tracer.on ? traceResourceStart(this.name, this.componentContext, this.pollInterval) : null;
    this.traceRequest = pending;

    if (result && typeof result.then === 'function') {
      const cfg = this._retryConfig;
      const isCancelled = (err) =>
        currentId !== this._requestId ||
        this._isTornDown ||
        this._isUnloading ||
        this._isPageCached ||
        (err && (err.name === 'AbortError' || err.message === 'canceled')) ||
        Boolean(this.componentContext && this.componentContext.$isUnmounted);

      const handleAttempt = (promise, attemptNum) =>
        promise.then(
          (val) => {
            if (tracer.on) {
              traceResourceSettle(pending, this.name, 'resolved', val);
            }
            // Ignore stale responses if a newer request was issued
            if (currentId !== this._requestId) return val;

            this.status = 'resolved';
            this.value = val;
            this.attempt = 0;
            this._notifyComponent();
            return val;
          },
          (err) => {
            // Ignore stale or intentionally aborted responses
            if (isCancelled(err)) {
              if (tracer.on) {
                traceResourceSettle(pending, this.name, 'rejected', err);
              }
              return;
            }

            if (cfg && attemptNum < cfg.attempts && cfg.retryIf(err, attemptNum + 1)) {
              const nextAttempt = attemptNum + 1;
              const delay = computeRetryDelay(cfg, nextAttempt, err);
              this.status = 'retrying';
              this.attempt = nextAttempt;
              this._notifyComponent();

              return new Promise((resolve) => {
                this._retryTimer = setTimeout(() => {
                  this._retryTimer = null;
                  if (
                    currentId !== this._requestId ||
                    this._isTornDown ||
                    this._isUnloading ||
                    this._isPageCached ||
                    (this.componentContext && this.componentContext.$isUnmounted)
                  ) {
                    resolve(undefined);
                    return;
                  }
                  const retryResult = this._executeHandler();
                  const retryPromise =
                    retryResult && typeof retryResult.then === 'function'
                      ? retryResult
                      : Promise.resolve(retryResult);
                  resolve(handleAttempt(retryPromise, nextAttempt));
                }, delay);
              });
            }

            if (tracer.on) {
              traceResourceSettle(pending, this.name, 'rejected', err);
            }
            this.status = 'rejected';
            this.error = err;
            this.attempt = 0;
            this._notifyComponent();
          }
        );

      this.promise = handleAttempt(result, 0);
    } else {
      // Synchronous result handling
      this.status = 'resolved';
      this.value = result;
      this.attempt = 0;
      this.promise = Promise.resolve(result);
      if (tracer.on) {
        traceResourceSettle(pending, this.name, 'resolved', result);
      }
      this._notifyComponent();
    }

    return this.promise;
  }

  // --- Imperative API ---

  /**
   * Imperatively triggers a re-fetch, bypassing watcher dependency updates.
   * @returns {Promise<any>}
   */
  refetch() {
    if (this._isPageCached) return Promise.resolve(this.value);
    const result = this._executeHandler();
    return this.fetch(result);
  }

  /**
   * Imperatively sets the local value without a network call (useful for optimistic UI).
   * @param {any} nextValue
   */
  mutate(nextValue) {
    // Invalidate any in-flight requests so a pending fetch doesn't override this mutation
    this._cancelRequest();

    this.status = 'resolved';
    this.value = nextValue;
    this.error = undefined;
    this.promise = Promise.resolve(nextValue);

    this._notifyComponent();
  }

  /**
   * Reads the resource value.
   * Throws Promise if pending (Suspense).
   * Throws Error if rejected (ErrorBoundary).
   * Returns value if resolved.
   * @returns {any}
   */
  read() {
    if ((this.status === 'pending' || this.status === 'retrying') && this.promise) {
      throw this.promise;
    }
    if (this.status === 'rejected') {
      throw this.error;
    }
    return this.value;
  }

  /**
   * Cleans up the watcher, aborts pending in-flight requests, and clears the polling timer.
   */
  teardown() {
    this._isTornDown = true;
    this._isPageCached = false;
    this.promise = null;
    this._cancelRequest();
    this._stopPolling();
    if (this.watcher) {
      this.watcher.teardown();
    }
    if (typeof window !== 'undefined' && window.removeEventListener && this._onPageHide) {
      window.removeEventListener('pagehide', this._onPageHide);
      window.removeEventListener('pageshow', this._onPageShow);
      this._onPageHide = null;
      this._onPageShow = null;
    }
  }
}
