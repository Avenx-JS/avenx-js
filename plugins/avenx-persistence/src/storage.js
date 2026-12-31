/**
 * Storage adapters.
 *
 * An adapter is anything with `getItem`, `setItem` and `removeItem` — the
 * shape the platform already defines for Web Storage. `window.localStorage`
 * is therefore a valid adapter as it stands, and so is a small object over
 * a cookie jar. The methods may also return promises, as those of an adapter
 * over a server or IndexedDB have to (see `indexedDb.js` for the latter). The
 * persistence logic only ever sees this interface.
 * @module @avenx/persistence/storage
 */

import { warnOnce } from './diagnostics.js';
import { isQuotaError } from './quota.js';

/**
 * Key written and removed to find out whether a Web Storage area actually
 * accepts writes. Some browsers expose `localStorage` and then throw on the
 * first `setItem` — private browsing modes historically did exactly that.
 * @type {string}
 */
const PROBE_KEY = '__avenx_persistence_probe__';

/**
 * WeakSet tracking adapters created by `memoryStorage()`, which are per-page
 * and never shared across browser tabs.
 * @type {WeakSet<object>}
 */
const MEMORY_STORAGES = new WeakSet();

/**
 * The memory adapters handed out in place of an unusable Web Storage area, as
 * opposed to a `memoryStorage()` the application chose.
 * @type {WeakSet<object>}
 */
const FALLBACK_STORAGES = new WeakSet();

/**
 * Creates the in-memory stand-in for storage that cannot be used.
 * @returns {object} The storage adapter.
 */
export function fallbackStorage() {
  const adapter = memoryStorage();
  FALLBACK_STORAGES.add(adapter);
  return adapter;
}

/**
 * Reports whether an adapter stands in for storage that could not be used.
 * @param {object} storage - The storage adapter.
 * @returns {boolean} True when what it holds is lost although the application asked for more.
 */
export function isFallbackStorage(storage) {
  return FALLBACK_STORAGES.has(storage);
}

/**
 * Returns a human-readable name when `storage` is known not to be shared across
 * tabs (`sessionStorage` or `memoryStorage()`), or null when cross-tab `storage`
 * events are supported (or unknown, such as a custom adapter).
 * @param {any} storage - The resolved storage adapter.
 * @returns {string|null} The storage label if unsupported for cross-tab sync, else null.
 */
export function describeUnsupportedSyncStorage(storage) {
  if (!storage || typeof storage !== 'object') {
    return null;
  }
  if (typeof globalThis !== 'undefined') {
    try {
      if (globalThis.sessionStorage && storage === globalThis.sessionStorage) {
        return 'sessionStorage';
      }
    } catch {
      // Ignore locked-down environments where reading sessionStorage throws.
    }
  }
  if (MEMORY_STORAGES.has(storage)) {
    return 'memoryStorage()';
  }
  return null;
}

/**
 * Reports whether a value implements the storage adapter interface.
 * @param {any} value - The candidate adapter.
 * @returns {boolean} True when the value can be used as a storage adapter.
 */
export function isStorageAdapter(value) {
  return !!(
    value &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof value.getItem === 'function' &&
    typeof value.setItem === 'function' &&
    typeof value.removeItem === 'function'
  );
}

/**
 * Creates an in-memory storage adapter.
 *
 * Nothing it holds outlives the page, which makes it the right choice for
 * tests and for server-side rendering, and the fallback when the browser
 * refuses to store anything. The application keeps working; only the
 * "survives a reload" part is lost.
 * @returns {object} A storage adapter backed by a Map.
 */
export function memoryStorage() {
  const entries = new Map();
  const adapter = {
    /**
     * @param {string} key - The entry to read.
     * @returns {string|null} The stored value, or null when absent.
     */
    getItem(key) {
      return entries.has(key) ? entries.get(key) : null;
    },
    /**
     * @param {string} key - The entry to write.
     * @param {string} value - The value to store.
     */
    setItem(key, value) {
      entries.set(key, String(value));
    },
    /**
     * @param {string} key - The entry to remove.
     */
    removeItem(key) {
      entries.delete(key);
    },
  };
  MEMORY_STORAGES.add(adapter);
  return adapter;
}

/**
 * Resolves a Web Storage area, falling back to memory when it is unusable.
 * @param {string} area - Either 'localStorage' or 'sessionStorage'.
 * @returns {object} A usable storage adapter.
 */
function webStorage(area) {
  const host = typeof globalThis !== 'undefined' ? globalThis : undefined;
  let storage;
  try {
    storage = host ? host[area] : null;
  } catch {
    // Reading the property itself throws when the browser blocks storage.
    storage = null;
  }

  if (!isStorageAdapter(storage)) {
    warnOnce(
      `${area} is unavailable in this environment; falling back to in-memory storage (state will not survive a reload)`,
    );
    return fallbackStorage();
  }

  try {
    storage.setItem(PROBE_KEY, '1');
    storage.removeItem(PROBE_KEY);
  } catch (error) {
    // Full is not the same as unusable. What an area with entries in it holds
    // can still be restored, and this plugin's share of it can be evicted. An
    // empty one that has no room has no quota, as in some private browsing.
    if (isQuotaError(error) && storage.length > 0) {
      return storage;
    }
    warnOnce(`${area} rejected a write (private browsing or a full quota); falling back to in-memory storage`);
    return fallbackStorage();
  }

  return storage;
}

/**
 * Resolves `window.localStorage`: persistence that survives both a reload and
 * a closed tab. This is the default backend.
 * @returns {object} A storage adapter.
 */
export function browserLocalStorage() {
  return webStorage('localStorage');
}

/**
 * Resolves `window.sessionStorage`: persistence that survives a reload but
 * ends with the browser tab.
 * @returns {object} A storage adapter.
 */
export function browserSessionStorage() {
  return webStorage('sessionStorage');
}
