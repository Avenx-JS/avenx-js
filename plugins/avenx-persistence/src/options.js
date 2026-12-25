/**
 * Option validation shared by `persist()` and the plugin installer.
 *
 * The two accept the same settings — one for a single bridge, one as the
 * application-wide default — so they validate them in one place. Everything
 * here is checked when it is declared rather than when it is first used, so a
 * typo surfaces at startup instead of as an absent value after a reload.
 * @module @avenx/persistence/options
 */

import { configError } from './diagnostics.js';
import { PRIORITIES } from './quota.js';
import { isStorageAdapter } from './storage.js';

/**
 * Settings accepted both per bridge and application-wide.
 * @type {string[]}
 */
const SHARED_KEYS = [
  'storage',
  'prefix',
  'version',
  'restore',
  'ttl',
  'debounce',
  'sync',
  'serialize',
  'deserialize',
  'onError',
  'onStatusChange',
];

/**
 * Settings accepted only by `persist()`, not by `app.use(avenxPersistence)`.
 * @type {string[]}
 */
const BRIDGE_ONLY_KEYS = ['key', 'include', 'exclude', 'migrate', 'priority'];

/**
 * All settings accepted by `persist()`.
 * @type {string[]}
 */
const PERSIST_KEYS = [...BRIDGE_ONLY_KEYS, ...SHARED_KEYS];

/**
 * Rejects unknown option keys so typos and misplaced bridge options fail loudly.
 * @param {object} options - The raw options.
 * @param {string[]} allowedKeys - Permitted option names for this call site.
 * @param {string} label - How to name the caller in an error message.
 * @param {object} [flags] - Call-site flags.
 * @param {boolean} [flags.isPlugin] - True for `app.use(avenxPersistence)`.
 */
function rejectUnknownOptions(options, allowedKeys, label, { isPlugin = false } = {}) {
  const allowed = new Set(allowedKeys);
  const unknown = Object.keys(options).filter((entry) => !allowed.has(entry));
  if (unknown.length === 0) {
    return;
  }

  if (unknown.includes('keys')) {
    if (isPlugin) {
      throw configError(
        `${label} received unknown option "keys". Use "include" on persist(this, { key: "...", include: [...] }) inside the bridge's setup() instead.`,
      );
    }
    throw configError(
      `${label} received unknown option "keys" — did you mean "include" to select which state keys to persist?`,
    );
  }

  if (isPlugin) {
    const bridgeOnly = unknown.filter((entry) => BRIDGE_ONLY_KEYS.includes(entry));
    if (bridgeOnly.length > 0) {
      throw configError(
        `${label} does not accept bridge-only option(s) ${bridgeOnly.map((entry) => `"${entry}"`).join(', ')}. Pass those to persist(this, { ... }) inside the bridge's setup() instead.`,
      );
    }
  }

  throw configError(
    `${label} received unknown option(s): ${unknown.map((entry) => `"${entry}"`).join(', ')}. Supported options: ${allowedKeys.join(', ')}.`,
  );
}

/**
 * Milliseconds in each unit a `ttl` string can use.
 * @type {Record<string, number>}
 */
const TTL_UNITS = {
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
};

/**
 * Converts a `ttl` option to milliseconds.
 * @param {any} ttl - A number of milliseconds, or a string such as '30m' or '7d'.
 * @param {string} label - How to name the caller in an error message.
 * @returns {number} The lifetime in milliseconds.
 */
function parseTtl(ttl, label) {
  let ms = ttl;
  if (typeof ttl === 'string') {
    const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)$/.exec(ttl.trim());
    ms = match ? Number(match[1]) * TTL_UNITS[match[2]] : NaN;
  }
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) {
    throw configError(
      `${label} received a "ttl" that is not a duration. Use a positive number of milliseconds, or a string such as "30m", "12h" or "7d" (units: ${Object.keys(TTL_UNITS).join(', ')}).`,
    );
  }
  return ms;
}

/**
 * Validates a `priority` option.
 *
 * The router warns about an unknown keep-alive priority and carries on, which
 * costs a cached page. Here a typo could cost stored data, so it throws.
 * @param {any} priority - The raw option.
 * @param {string} label - How to name the caller in an error message.
 * @returns {string} The priority.
 */
export function checkPriority(priority, label) {
  if (!PRIORITIES.includes(priority)) {
    throw configError(`${label} received a "priority" that is not one of ${PRIORITIES.map((name) => `"${name}"`).join(', ')}.`);
  }
  return priority;
}

/**
 * Validates the settings that `persist()` and the plugin have in common.
 * @param {object} options - The raw options.
 * @param {string} label - How to name the caller in an error message.
 * @param {object} [flags] - Validation flags.
 * @param {boolean} [flags.allowBridgeOptions] - Allow bridge-only keys such as `key` and `include`.
 * @returns {object} The validated settings, with absent ones omitted.
 */
export function normalizeSharedOptions(options, label, { allowBridgeOptions = false } = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw configError(`${label} expects an options object.`);
  }

  rejectUnknownOptions(options, allowBridgeOptions ? PERSIST_KEYS : SHARED_KEYS, label, {
    isPlugin: !allowBridgeOptions,
  });

  const result = {};
  for (const key of SHARED_KEYS) {
    if (options[key] !== undefined) {
      result[key] = options[key];
    }
  }

  if (result.storage !== undefined && !isStorageAdapter(result.storage)) {
    throw configError(
      `${label} received a "storage" value that is not a storage adapter. An adapter needs getItem, setItem and removeItem.`,
    );
  }
  if (result.prefix !== undefined && typeof result.prefix !== 'string') {
    throw configError(`${label} received a "prefix" that is not a string.`);
  }
  if (result.version !== undefined && (typeof result.version !== 'number' || !Number.isFinite(result.version))) {
    throw configError(`${label} received a "version" that is not a finite number.`);
  }
  if (result.restore !== undefined && typeof result.restore !== 'boolean') {
    throw configError(`${label} received a "restore" that is not a boolean.`);
  }
  if (
    result.debounce !== undefined &&
    (typeof result.debounce !== 'number' || !Number.isFinite(result.debounce) || result.debounce < 0)
  ) {
    throw configError(`${label} received a "debounce" that is not a non-negative finite number.`);
  }
  if (result.ttl !== undefined) {
    result.ttl = parseTtl(result.ttl, label);
  }
  if (result.sync !== undefined && typeof result.sync !== 'boolean') {
    throw configError(`${label} received a "sync" that is not a boolean.`);
  }
  for (const key of ['serialize', 'deserialize', 'onError', 'onStatusChange']) {
    if (result[key] !== undefined && typeof result[key] !== 'function') {
      throw configError(`${label} received a "${key}" that is not a function.`);
    }
  }

  return result;
}

/**
 * Resolves which state keys a bridge persists.
 *
 * `include` and `exclude` name declared state keys, so a name that matches
 * nothing is a mistake rather than a no-op — most often a rename that was
 * only applied in one of the two places.
 * @param {string[]} declared - Every key the bridge declares in `state`.
 * @param {object} options - The `persist()` options.
 * @param {string} label - How to name the caller in an error message.
 * @returns {string[]} The keys to persist.
 */
export function resolvePersistedKeys(declared, options, label) {
  const { include, exclude } = options;

  if (include !== undefined && exclude !== undefined) {
    throw configError(`${label} declares both "include" and "exclude". Use one or the other.`);
  }

  /**
   * Validates a key list against the bridge's declared state.
   * @param {any} list - The candidate list.
   * @param {string} name - Either 'include' or 'exclude'.
   * @returns {string[]} The validated list.
   */
  const checkList = (list, name) => {
    if (!Array.isArray(list) || list.some((entry) => typeof entry !== 'string')) {
      throw configError(`${label} expects "${name}" to be an array of state key names.`);
    }
    const unknown = list.filter((entry) => !declared.includes(entry));
    if (unknown.length > 0) {
      throw configError(
        `${label} lists ${unknown.map((entry) => `"${entry}"`).join(', ')} in "${name}", which the bridge does not declare in state. Declared: ${declared.join(', ') || 'none'}.`,
      );
    }
    return list;
  };

  let keys = declared;
  if (include !== undefined) {
    keys = checkList(include, 'include');
  } else if (exclude !== undefined) {
    const removed = checkList(exclude, 'exclude');
    keys = declared.filter((entry) => !removed.includes(entry));
  }

  if (keys.length === 0) {
    throw configError(
      `${label} would persist no state at all. Declare state on the bridge, or widen "include"/"exclude".`,
    );
  }
  return [...new Set(keys)];
}
