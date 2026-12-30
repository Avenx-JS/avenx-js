/**
 * Shared fixtures for the persistence test suite.
 * @module plugins/avenx-persistence/test/helpers
 */

import { logger } from '../../../lib/core/index.js';
import { memoryStorage } from '../src/storage.js';
import { resetDiagnostics } from '../src/diagnostics.js';
import { INDEX_KEY } from '../src/quota.js';
import { resetRegistry } from '../src/registry.js';

/**
 * Every message the Avenx logger emitted since the last reset.
 * @type {Array<{level: string, text: string}>}
 */
export const logged = [];

/**
 * Replaces the logger's console transport so diagnostics can be asserted on
 * instead of scrolling past. Called once, before any test runs.
 */
export function captureLogs() {
  logger.configure({
    level: 'trace',
    transports: [
      {
        /**
         * @param {string} level - The log level.
         * @param {any[]} formatted - The formatted arguments.
         */
        log(level, formatted) {
          logged.push({
            level,
            text: formatted.map((part) => String(part && part.message ? part.message : part)).join(' '),
          });
        },
      },
    ],
  });
}

/**
 * Returns the logged messages that mention a fragment.
 * @param {string} fragment - Text to look for.
 * @returns {Array<{level: string, text: string}>} The matching entries.
 */
export function loggedMatching(fragment) {
  return logged.filter((entry) => entry.text.includes(fragment));
}

/**
 * Clears everything that outlives a single scenario: the controller registry,
 * the once-only warning history, and captured log output.
 */
export function reset() {
  resetRegistry();
  resetDiagnostics();
  logged.length = 0;
}

/**
 * Wraps a storage adapter and counts what the plugin asks of it. The write
 * index is left out: the scenarios count how often state is read and written.
 * @param {object} [inner] - The adapter to wrap. Defaults to a fresh memory adapter.
 * @returns {object} The instrumented adapter.
 */
export function countingStorage(inner = memoryStorage()) {
  const counts = { reads: 0, writes: 0, removals: 0 };
  return {
    counts,
    /**
     * @param {string} key - The entry to read.
     * @returns {string|null} The stored value.
     */
    getItem(key) {
      if (!key.endsWith(INDEX_KEY)) counts.reads++;
      return inner.getItem(key);
    },
    /**
     * @param {string} key - The entry to write.
     * @param {string} value - The value to store.
     */
    setItem(key, value) {
      if (!key.endsWith(INDEX_KEY)) counts.writes++;
      inner.setItem(key, value);
    },
    /**
     * @param {string} key - The entry to remove.
     */
    removeItem(key) {
      if (!key.endsWith(INDEX_KEY)) counts.removals++;
      inner.removeItem(key);
    },
  };
}

/**
 * Builds an adapter that throws from the chosen operations.
 * @param {object} options - Which operations fail, and with what.
 * @param {Error} [options.onGet] - Thrown by getItem.
 * @param {Error} [options.onSet] - Thrown by setItem.
 * @param {Error} [options.onRemove] - Thrown by removeItem.
 * @param {object} [options.inner] - The adapter used for operations that do not fail.
 * @returns {object} The failing adapter.
 */
export function failingStorage({ onGet, onSet, onRemove, inner = memoryStorage() } = {}) {
  return {
    /**
     * @param {string} key - The entry to read.
     * @returns {string|null} The stored value.
     */
    getItem(key) {
      if (onGet) throw onGet;
      return inner.getItem(key);
    },
    /**
     * @param {string} key - The entry to write.
     * @param {string} value - The value to store.
     */
    setItem(key, value) {
      if (onSet) throw onSet;
      inner.setItem(key, value);
    },
    /**
     * @param {string} key - The entry to remove.
     */
    removeItem(key) {
      if (onRemove) throw onRemove;
      inner.removeItem(key);
    },
  };
}

/**
 * Builds a Web Storage lookalike with a quota, counted as browsers do: the
 * length of every key and value. A write that does not fit changes nothing.
 * @param {number} limit - The quota.
 * @returns {object} The adapter, with `attempts` and `removals` recording keys,
 *   `failWith` to make every write throw (except putting back a removed entry), and `refuse` to reject one key.
 */
export function limitedStorage(limit) {
  const entries = new Map();
  return {
    limit,
    attempts: [],
    removals: [],
    failWith: null,
    refuse: null,
    /** @returns {number} How many entries are stored. */
    get length() {
      return entries.size;
    },
    /** @returns {number} The space in use. */
    used() {
      return [...entries].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
    },
    /**
     * @param {string} key - The entry to read.
     * @returns {string|null} The stored value.
     */
    getItem(key) {
      return entries.has(key) ? entries.get(key) : null;
    },
    /**
     * @param {string} key - The entry to write.
     * @param {string} value - The value to store.
     */
    setItem(key, value) {
      this.attempts.push(key);
      if (this.failWith && !key.endsWith(INDEX_KEY) && !this.removals.includes(key)) throw this.failWith;
      const before = entries.has(key) ? key.length + entries.get(key).length : 0;
      if (key === this.refuse || this.used() - before + key.length + value.length > this.limit) throw quotaError();
      entries.set(key, value);
    },
    /**
     * @param {string} key - The entry to remove.
     */
    removeItem(key) {
      this.removals.push(key);
      entries.delete(key);
    },
  };
}

/**
 * Wraps a synchronous adapter so that every method answers with a promise, and
 * a throw becomes a rejection.
 * @param {object} [inner] - The adapter to wrap. Defaults to a fresh memory adapter.
 * @returns {object} The asynchronous adapter.
 */
export function promiseStorage(inner = memoryStorage()) {
  return {
    getItem: async (key) => inner.getItem(key),
    setItem: async (key, value) => inner.setItem(key, value),
    removeItem: async (key) => inner.removeItem(key),
  };
}

/**
 * Builds an asynchronous adapter whose operations wait until the test settles
 * them, in any order. The write index answers by itself, so that a scenario
 * only deals with entries.
 * @param {object} [inner] - What it stores into. Defaults to a fresh memory adapter.
 * @returns {object} The adapter, with `inner`, and `waiting` listing the open operations.
 */
export function manualStorage(inner = memoryStorage()) {
  const waiting = [];
  const answer = (method, key, value) => {
    if (key.endsWith(INDEX_KEY)) {
      return Promise.resolve(inner[method](key, value));
    }
    return new Promise((resolve, reject) => {
      const operation = { method, key, value };
      const close = () => waiting.splice(waiting.indexOf(operation), 1);
      operation.succeed = () => {
        close();
        resolve(inner[method](key, value));
      };
      operation.fail = (error) => {
        close();
        reject(error);
      };
      waiting.push(operation);
    });
  };
  return {
    inner,
    waiting,
    getItem: (key) => answer('getItem', key),
    setItem: (key, value) => answer('setItem', key, value),
    removeItem: (key) => answer('removeItem', key),
  };
}

/**
 * Waits for a condition, without assuming how long it takes.
 * @param {Function} condition - Returns something truthy when it holds.
 * @param {string} what - What is being waited for, for the failure message.
 * @returns {Promise<any>} What the condition returned.
 */
export async function until(condition, what) {
  for (let attempt = 0; attempt < 2000; attempt++) {
    const result = condition();
    if (result) return result;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/**
 * Lets everything that is not waiting for a timer or the test itself run.
 * @returns {Promise<void>}
 */
export async function turns() {
  for (let turn = 0; turn < 5; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Builds the error a browser raises when storage is full.
 * @returns {Error} A quota error.
 */
export function quotaError() {
  const error = new Error('The quota has been exceeded.');
  error.name = 'QuotaExceededError';
  error.code = 22;
  return error;
}

/**
 * Writes an envelope straight into storage, standing in for what an earlier
 * page load would have left behind.
 * @param {object} storage - The adapter to seed.
 * @param {string} storageKey - The full storage key, prefix included.
 * @param {object} state - The state to store.
 * @param {number} [version] - The schema version to record.
 */
export function seed(storage, storageKey, state, version = 1) {
  storage.setItem(storageKey, JSON.stringify({ avenx: 1, version, state }));
}

/**
 * Installs Web Storage globals for the duration of a scenario.
 *
 * The shared happy-dom registration does not publish `localStorage` or
 * `sessionStorage`, and the point of these tests is what
 * `browserLocalStorage()` does with whatever the environment offers — so the
 * environment is what gets substituted here.
 * @param {object} [overrides] - Adapters to install instead of memory-backed ones.
 * @param {object} [overrides.local] - The object to publish as globalThis.localStorage.
 * @param {object} [overrides.session] - The object to publish as globalThis.sessionStorage.
 * @returns {Function} Removes the globals again.
 */
export function installWebStorage({ local = memoryStorage(), session = memoryStorage() } = {}) {
  const had = {
    local: Object.prototype.hasOwnProperty.call(globalThis, 'localStorage'),
    session: Object.prototype.hasOwnProperty.call(globalThis, 'sessionStorage'),
  };
  const previous = { local: globalThis.localStorage, session: globalThis.sessionStorage };

  globalThis.localStorage = local;
  globalThis.sessionStorage = session;

  return () => {
    if (had.local) {
      globalThis.localStorage = previous.local;
    } else {
      delete globalThis.localStorage;
    }
    if (had.session) {
      globalThis.sessionStorage = previous.session;
    } else {
      delete globalThis.sessionStorage;
    }
  };
}
