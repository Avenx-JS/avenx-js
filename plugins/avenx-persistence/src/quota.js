/**
 * Making room when storage is full.
 *
 * Eviction needs two facts a storage area cannot answer by itself: which
 * entries this plugin wrote, and in what order. Both have to survive a reload,
 * because most of what fills a quota was written by earlier page loads for
 * bridges the current one may never initialize. They are therefore kept in
 * storage too, in a small index beside the entries it describes:
 *
 *   avenx:__avenx_persistence_index__ = {"avenx":1,"index":[["prefs","low"],["cart","high"]]}
 *
 * The list runs from least to most recently written. An order rather than
 * timestamps means two writes in the same millisecond still have an order, a
 * changed clock cannot scramble it, and a bridge written many times in a row
 * leaves the index alone.
 *
 * There is one index per prefix. The prefix is what separates two Avenx
 * applications on one origin, so neither can evict the other's data.
 *
 * Tabs share the index and can overwrite each other's update of it. The worst
 * outcome is an entry missing from the list, which makes it less likely to be
 * evicted, never more, and its next write lists it again.
 *
 * The functions that reach storage are generators, so that they serve
 * asynchronous adapters too. Run them with `drive()`, or `yield*` them. The
 * caller holds the lock on the index, or on every entry (see `async.js`).
 * @module @avenx/persistence/quota
 */

import { isPlainObject, readEnvelope } from './serialize.js';

/**
 * Name of the index entry, after the prefix.
 * @type {string}
 */
export const INDEX_KEY = '__avenx_persistence_index__';

/**
 * Persistence priorities, ranked: a lower rank is evicted first. The names and
 * their meaning are those of the router's keep-alive priority.
 * @type {Record<string, number>}
 */
const PRIORITY_RANKS = { low: 0, normal: 1, high: 2 };

/**
 * The accepted `priority` values.
 * @type {string[]}
 */
export const PRIORITIES = Object.keys(PRIORITY_RANKS);

/**
 * Writes the stored index does not know about, because storage had room for
 * the entry and not for the index update. Kept so this page still knows the
 * order, and merged into the index as soon as it can be written.
 * @type {WeakMap<object, Map<string, object>>}
 */
const unrecorded = new WeakMap();

/**
 * One entry this plugin wrote.
 * @typedef {object} IndexEntry
 * @property {string} key - The persistence key, without the prefix.
 * @property {string} priority - 'low', 'normal' or 'high'.
 * @property {boolean} opaque - Whether a custom `serialize` wrote it, so its text cannot be recognised as an envelope.
 */

/**
 * Reports whether a storage error is the browser refusing on grounds of space.
 *
 * Engines never agreed on one signal: the standard name, the constant name
 * older WebKit used, Firefox's own name, and the legacy codes 22 and 1014.
 * @param {any} error - The error thrown by the storage adapter.
 * @returns {boolean} True when the write failed because the quota is full.
 */
export function isQuotaError(error) {
  if (!error) {
    return false;
  }
  return (
    error.name === 'QuotaExceededError' ||
    error.name === 'QUOTA_EXCEEDED_ERR' ||
    error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    error.code === 22 ||
    error.code === 1014
  );
}

/**
 * Reads the stored index. One that is missing, unreadable or damaged reads as
 * empty: nothing is known to be ours, so nothing is evicted on its account.
 * @param {object} storage - The storage adapter.
 * @param {string} prefix - The storage key prefix.
 * @yields {any} Whatever storage returned.
 * @returns {IndexEntry[]} The entries, least recently written first.
 */
function* readStoredIndex(storage, prefix) {
  let parsed;
  try {
    parsed = JSON.parse(yield storage.getItem(prefix + INDEX_KEY));
  } catch {
    return [];
  }
  if (!isPlainObject(parsed) || !Array.isArray(parsed.index)) {
    return [];
  }
  return parsed.index
    .filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string')
    .map(([key, priority, opaque]) => ({
      key,
      priority: PRIORITIES.includes(priority) ? priority : 'normal',
      opaque: opaque === 1,
    }));
}

/**
 * Reads the index together with the writes it has not caught up with.
 * @param {object} storage - The storage adapter.
 * @param {string} prefix - The storage key prefix.
 * @yields {any} Whatever storage returned.
 * @returns {IndexEntry[]} The entries, least recently written first.
 */
function* readIndex(storage, prefix) {
  const stored = yield* readStoredIndex(storage, prefix);
  const newer = unrecorded.get(storage);
  if (!newer) {
    return stored;
  }
  const mine = [...newer.values()].filter((entry) => entry.prefix === prefix);
  return [...stored.filter((entry) => !mine.some((own) => own.key === entry.key)), ...mine];
}

/**
 * Stores the index, or removes it when it lists nothing.
 * @param {object} storage - The storage adapter.
 * @param {string} prefix - The storage key prefix.
 * @param {IndexEntry[]} entries - The entries, least recently written first.
 * @yields {any} Whatever storage returned.
 * @returns {boolean} False when storage refused.
 */
function* writeIndex(storage, prefix, entries) {
  try {
    if (entries.length === 0) {
      yield storage.removeItem(prefix + INDEX_KEY);
    } else {
      const index = entries.map(({ key, priority, opaque }) => (opaque ? [key, priority, 1] : [key, priority]));
      yield storage.setItem(prefix + INDEX_KEY, JSON.stringify({ avenx: 1, index }));
    }
  } catch {
    return false;
  }
  const newer = unrecorded.get(storage);
  if (newer) {
    for (const [storageKey, entry] of newer) {
      if (entry.prefix === prefix) {
        newer.delete(storageKey);
      }
    }
  }
  return true;
}

/**
 * Records that an entry was just written, making it the most recent one.
 *
 * A failure is not reported. The state itself was stored, which is all the
 * application asked for, and nothing is evicted to make room for bookkeeping.
 * @param {object} storage - The storage adapter.
 * @param {string} prefix - The storage key prefix.
 * @param {IndexEntry} written - The entry that was written.
 * @yields {any} Whatever storage returned.
 */
export function* recordWrite(storage, prefix, written) {
  const known = yield* readIndex(storage, prefix);
  const last = known[known.length - 1];
  const newer = unrecorded.get(storage) || new Map();
  if (
    newer.size === 0 &&
    last &&
    last.key === written.key &&
    last.priority === written.priority &&
    last.opaque === written.opaque
  ) {
    return;
  }
  const entries = known.filter((entry) => entry.key !== written.key);
  entries.push(written);
  if (!(yield* writeIndex(storage, prefix, entries))) {
    unrecorded.set(storage, newer);
    // Deleting first moves the entry to the end of the map's order.
    newer.delete(prefix + written.key);
    newer.set(prefix + written.key, { ...written, prefix });
  }
}

/**
 * Drops entries that are no longer stored from the index.
 * @param {object} storage - The storage adapter.
 * @param {string} prefix - The storage key prefix.
 * @param {string[]} keys - The persistence keys that were removed.
 * @yields {any} Whatever storage returned.
 */
export function* forgetWrites(storage, prefix, keys) {
  if (keys.length === 0) {
    return;
  }
  const newer = unrecorded.get(storage);
  if (newer) {
    keys.forEach((key) => newer.delete(prefix + key));
  }
  const entries = yield* readIndex(storage, prefix);
  const kept = entries.filter((entry) => !keys.includes(entry.key));
  if (kept.length !== entries.length) {
    yield* writeIndex(storage, prefix, kept);
  }
}

/**
 * Reports whether stored text is an envelope this plugin wrote with the
 * default serializer.
 * @param {string} raw - The stored text.
 * @returns {boolean} True for a valid envelope.
 */
function isOwnEnvelope(raw) {
  try {
    return readEnvelope(JSON.parse(raw)).ok;
  } catch {
    return false;
  }
}

/**
 * Lists what may be evicted to make room for one entry, in eviction order:
 * lowest priority first, and least recently written first within a priority.
 *
 * Left out are the entry being written, anything of a higher priority than
 * it, and any value that turns out not to be ours: a listed key whose text is
 * no longer an envelope has since been taken over by something else.
 *
 * Entries of this page's own bridges that the index does not list were written
 * before the index existed, so they count as the oldest.
 * @param {object} storage - The storage adapter.
 * @param {string} prefix - The storage key prefix.
 * @param {IndexEntry} incoming - The entry being written.
 * @param {IndexEntry[]} known - The entries of bridges initialized on this page.
 * @yields {any} Whatever storage returned.
 * @returns {Array<{key: string, storageKey: string, priority: string, raw: string}>} The candidates.
 */
export function* findEvictable(storage, prefix, incoming, known) {
  const indexed = yield* readIndex(storage, prefix);
  const unlisted = known.filter((own) => !indexed.some((entry) => entry.key === own.key));
  const candidates = [];

  for (const entry of [...unlisted, ...indexed]) {
    // A bridge on this page says what its priority is now; the index only
    // says what it was at the last write.
    const own = known.find((candidate) => candidate.key === entry.key);
    const priority = own ? own.priority : entry.priority;
    if (entry.key === incoming.key || PRIORITY_RANKS[priority] > PRIORITY_RANKS[incoming.priority]) {
      continue;
    }
    const storageKey = prefix + entry.key;
    let raw;
    try {
      raw = yield storage.getItem(storageKey);
    } catch {
      continue;
    }
    if (typeof raw === 'string' && (entry.opaque || isOwnEnvelope(raw))) {
      candidates.push({ key: entry.key, storageKey, priority, raw });
    }
  }
  // Array sorting is stable, so write order is kept within a priority.
  return candidates.sort((a, b) => PRIORITY_RANKS[a.priority] - PRIORITY_RANKS[b.priority]);
}

/**
 * The space an entry takes, as Web Storage counts it: its key and its value.
 * @param {string} storageKey - The full storage key.
 * @param {string|null|undefined} raw - The stored text.
 * @returns {number} The size, or 0 when nothing is stored.
 */
export function entrySize(storageKey, raw) {
  return typeof raw === 'string' ? storageKey.length + raw.length : 0;
}

/**
 * Removes candidates in order until enough space is free. The space needed is
 * how much the entry grows. What was free already is unknown, so this can free
 * more than necessary (see {@link putBack}), but a single retry can then be
 * expected to succeed. When the candidates do not add up to that much they all go, since
 * what was free may cover the rest.
 * @param {object} storage - The storage adapter.
 * @param {object[]} candidates - The entries that may go, in eviction order.
 * @param {number} needed - How much space to free.
 * @yields {any} Whatever storage returned.
 * @returns {object[]} The entries that were removed.
 */
export function* evict(storage, candidates, needed) {
  const removed = [];
  let freed = 0;
  for (const candidate of candidates) {
    if (freed >= needed) {
      break;
    }
    try {
      yield storage.removeItem(candidate.storageKey);
    } catch {
      continue;
    }
    removed.push(candidate);
    freed += entrySize(candidate.storageKey, candidate.raw);
  }
  return removed;
}

/**
 * Puts back the evicted entries there is still room for once the write they
 * were removed for has been retried. The most valuable go first: last in
 * eviction order.
 * @param {object} storage - The storage adapter.
 * @param {object[]} removed - The entries to put back, in eviction order.
 * @yields {any} Whatever storage returned.
 * @returns {object[]} The entries that did not fit, in eviction order.
 */
export function* putBack(storage, removed) {
  const lost = new Set();
  for (const entry of [...removed].reverse()) {
    try {
      yield storage.setItem(entry.storageKey, entry.raw);
    } catch {
      lost.add(entry);
    }
  }
  return removed.filter((entry) => lost.has(entry));
}
