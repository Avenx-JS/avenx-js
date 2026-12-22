import { onSchedulerIdle } from '../reactive/scheduler.js';
import { serializeSnapshot } from './snapshot.js';

/**
 * Resolves with the first truthy result of a synchronous predicate.
 * @template T
 * @param {() => T} predicate - Side-effect-free condition to check.
 * @param {object} [options] - Waiting and timeout diagnostics.
 * @param {number} [options.timeout] - Maximum wait in milliseconds.
 * @param {string} [options.description] - Condition name for timeout errors.
 * @param {ParentNode} [options.container] - DOM to include in timeout errors.
 * @returns {Promise<T>} The truthy result.
 */
export async function waitFor(
  predicate,
  { timeout = 1000, description = predicate.name || String(predicate), container = globalThis.document?.body } = {},
) {
  if (!Number.isFinite(timeout) || timeout < 0 || timeout > 2 ** 31 - 1) {
    throw new RangeError('waitFor timeout must be between 0 and 2147483647 milliseconds');
  }

  return new Promise((resolve, reject) => {
    const unsubscribe = onSchedulerIdle(check);
    const poll = setInterval(check, 20);
    const deadline = setTimeout(() => {
      if (check()) return;

      cleanup();
      const message = `Timed out after ${timeout} ms waiting for ${description}`;
      try {
        const html = container ? serializeSnapshot(container) : '';
        reject(new Error(html ? `${message}\n${html}` : message));
      } catch (cause) {
        reject(new Error(message, { cause }));
      }
    }, timeout);

    /** Detaches every source that could recheck a settled wait. */
    function cleanup() {
      unsubscribe();
      clearInterval(poll);
      clearTimeout(deadline);
    }

    /**
     * Rechecks the predicate and settles the wait on success or an error.
     * @returns {boolean} Whether the wait settled.
     */
    function check() {
      try {
        const result = predicate();
        if (typeof result?.then === 'function') {
          Promise.resolve(result).catch(() => {});
          throw new TypeError('waitFor predicates must return a synchronous result');
        }
        if (!result) return false;
        cleanup();
        resolve(result);
      } catch (error) {
        cleanup();
        reject(error);
      }
      return true;
    }
  });
}

/**
 * Resolves with the first matching element inside the container.
 * @param {ParentNode} container - Root to search.
 * @param {string} selector - CSS selector.
 * @param {object} [options] - Waiting and timeout diagnostics.
 * @returns {Promise<Element>} The matching element.
 */
export function waitForElement(container, selector, options) {
  return waitFor(() => container.querySelector(selector), {
    ...options,
    container,
    description: options?.description ?? `element matching "${selector}"`,
  });
}

/**
 * Resolves when a node is no longer connected to a document.
 * @param {Element} element - Element to observe.
 * @param {object} [options] - Waiting and timeout diagnostics.
 * @returns {Promise<void>} Resolves once the node is disconnected.
 */
export async function waitForRemoval(element, options) {
  await waitFor(() => !element.isConnected, {
    container: element.parentElement ?? element.ownerDocument?.body,
    ...options,
    description: options?.description ?? `removal of <${element.localName}>`,
  });
}
