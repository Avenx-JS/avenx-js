/**
 * The persistence lifecycle for one bridge.
 *
 * A controller owns exactly two directions of movement:
 *
 *   storage -> state  once, when the bridge initializes ({@link PersistenceController#restore})
 *   state -> storage  on every change, coalesced into one write per tick
 *
 * The second direction is driven by `watchEffect`, so the plugin learns about
 * changes the same way a component does. There is no polling, no second update
 * mechanism and no copy of the state: the bridge remains the only place the
 * data lives.
 *
 * Every write goes through the bridge's own `this` facade — the one `setup()`
 * receives — so "state is only written from inside the bridge" still holds
 * with the plugin installed.
 * @module @avenx/persistence/controller
 */

import { queueJob, watchEffect } from './runtime.js';
import { notifyStatus, report, warnOnce } from './diagnostics.js';
import { entrySize, evict, findEvictable, forgetWrites, isQuotaError, putBack, recordWrite } from './quota.js';
import { getPluginDefaults, listControllers } from './registry.js';
import { browserLocalStorage, describeUnsupportedSyncStorage, isFallbackStorage } from './storage.js';
import { clone, isPlainObject, packEnvelope, readEnvelope, snapshot } from './serialize.js';

/**
 * Configuration applied when neither `persist()` nor the plugin says otherwise.
 * @type {object}
 */
const BUILT_IN_DEFAULTS = {
  prefix: 'avenx:',
  version: 1,
  restore: true,
  debounce: 0,
  sync: false,
  priority: 'normal',
  serialize: JSON.stringify,
  deserialize: JSON.parse,
};

/**
 * The degraded reasons that leave state waiting for storage to accept it.
 * @type {Array<string|null>}
 */
const UNSTORED = ['quota', 'write', 'evicted'];

/**
 * Reports whether state is too old to restore. State without a usable
 * timestamp, or with one in the future, counts as expired: its age is unknown.
 * @param {any} savedAt - When the state was saved, in milliseconds.
 * @param {number} ttl - The configured lifetime in milliseconds.
 * @returns {boolean} True when the state must not be used.
 */
function isExpired(savedAt, ttl) {
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) {
    return true;
  }
  const age = Date.now() - savedAt;
  return age < 0 || age > ttl;
}

/**
 * Drives persistence for a single bridge.
 */
export class PersistenceController {
  /** @type {object|null} */
  #config = null;
  /** @type {Function|null} */
  #stopWatcher = null;
  /**
   * The last written envelope, without its `savedAt`: comparing against a
   * timestamp would make every save look like a change.
   * @type {string|null}
   */
  #lastWritten = null;
  /**
   * The exact text this controller last wrote or restored.
   * @type {string|null}
   */
  #storedRaw = null;
  /**
   * What this entry was when another tab removed it.
   * @type {{raw: string|null, text: string|null}|null}
   */
  #removedElsewhere = null;
  /**
   * When the state this controller last wrote or restored was saved.
   * @type {number|null}
   */
  #savedAt = null;
  /**
   * The bridge's declared state, kept only when another tab can expire it.
   * @type {object|null}
   */
  #initialState = null;
  // A queued job, flush or teardown must not recreate a cleared key before the next change.
  #cleared = false;
  /**
   * True while the tracking effect is being created. The first run exists to
   * register dependencies, not to report a change, so it must not write.
   * @type {boolean}
   */
  #priming = false;
  /**
   * Why the current state is not safely stored, or null while it is.
   * @type {string|null}
   */
  #degraded = null;
  /**
   * What storage held when this entry was evicted. State that still equals it
   * has not changed since, and may not evict anything to get back in.
   * @type {string|null}
   */
  #evictedText = null;
  /**
   * The last eviction that made too little room and was undone. Repeating it
   * for a write at least as large, with no more to evict, would fail again.
   * @type {{needed: number, available: number}|null}
   */
  #futileEviction = null;
  /** @type {Function} */
  #saveJob;
  /** @type {ReturnType<typeof setTimeout>|null} */
  #debounceTimer = null;
  /** @type {Function|null} */
  #removeLifecycleListeners = null;
  /** @type {Function|null} */
  #removeSyncListener = null;

  /**
   * @param {string} key - The persistence key, unique within the application.
   * @param {object} owner - The bridge's own write-capable state facade.
   * @param {string[]} keys - The state keys this controller persists.
   * @param {object} options - The options passed to `persist()`.
   */
  constructor(key, owner, keys, options) {
    /** @type {string} */
    this.key = key;
    /**
     * The bridge this controller belongs to. Created once by `bridge()` and
     * stable across `$dispose`, which is what lets a re-initialized bridge be
     * recognised as the same one rather than as a key collision.
     * @type {object}
     */
    this.owner = owner;
    /** @type {string[]} */
    this.keys = keys;
    /** @type {object} */
    this.options = options;

    // One stable job identity: the scheduler deduplicates by reference, so a
    // hundred mutations in one tick collapse into a single write.
    this.#saveJob = () => this.save();
  }

  /**
   * Whether this controller has resolved its configuration yet.
   * @returns {boolean} True once configuration has been read.
   */
  get resolved() {
    return this.#config !== null;
  }

  /**
   * Whether the controller is currently watching its bridge.
   * @returns {boolean} True between start() and stop().
   */
  get active() {
    return this.#stopWatcher !== null;
  }

  /**
   * Why the current state is not safely stored.
   * @returns {string|null} The reason, or null when persistence is working.
   */
  get degraded() {
    return this.#degraded;
  }

  /**
   * Describes this bridge's entry when it lives in the given storage and prefix.
   * An entry in a custom format is described only once this controller has
   * written or restored it, because nothing else shows that it is the plugin's.
   * @param {object} storage - The storage adapter.
   * @param {string} prefix - The storage key prefix.
   * @returns {import('./quota.js').IndexEntry|null} The entry, or null.
   */
  describeEntry(storage, prefix) {
    const config = this.#config;
    if (!config || config.storage !== storage || config.prefix !== prefix) {
      return null;
    }
    if (this.#lastWritten === null && config.serialize !== JSON.stringify) {
      return null;
    }
    return this.#entry(config);
  }

  /**
   * Replaces the keys and options a re-initialized bridge declared.
   * @param {string[]} keys - The state keys to persist.
   * @param {object} options - The options passed to `persist()`.
   */
  reconfigure(keys, options) {
    this.keys = keys;
    this.options = options;
    this.#config = null;
    // What storage last received belonged to the previous life of this bridge.
    // Forgetting it means the next save is decided by comparing against the
    // store, not against a value from before the state was reset.
    this.#lastWritten = null;
    this.#evictedText = null;
    this.#futileEviction = null;
  }

  /**
   * Resolves configuration once, layering `persist()` options over the
   * application defaults over the built-in ones.
   * @returns {object} The resolved configuration.
   */
  #resolve() {
    if (this.#config) {
      return this.#config;
    }
    const merged = { ...BUILT_IN_DEFAULTS, ...getPluginDefaults(), ...this.options };
    merged.storage = merged.storage || browserLocalStorage();
    merged.storageKey = `${merged.prefix}${this.key}`;
    this.#config = merged;
    return merged;
  }

  /**
   * The context handed to the diagnostics reporter.
   * @returns {object} The reporting context.
   */
  #context() {
    return { key: this.key, onError: this.#resolve().onError };
  }

  /**
   * Records whether the current state is safely stored, and tells the
   * application when the answer changes.
   * @param {string|null} reason - Why it is not stored, or null when it is.
   */
  #setDegraded(reason) {
    if (this.#degraded === reason) {
      return;
    }
    this.#degraded = reason;
    notifyStatus({ key: this.key, onStatusChange: this.#resolve().onStatusChange }, reason);
  }

  /**
   * Records that storage and state agree. In the in-memory fallback that is
   * still degraded: nothing in it survives the page.
   */
  #settle() {
    this.#evictedText = null;
    this.#futileEviction = null;
    this.#setDegraded(isFallbackStorage(this.#resolve().storage) ? 'unavailable' : null);
  }

  /**
   * Serializes the current state, or returns null when serialization failed.
   * @param {number} [savedAt] - The timestamp to store with it.
   * @returns {string|null} The envelope text, or null.
   */
  #serializeCurrent(savedAt) {
    const config = this.#resolve();
    let text;
    try {
      text = config.serialize(packEnvelope(snapshot(this.owner, this.keys), config.version, savedAt));
    } catch (error) {
      report(this.#context(), 'serialize', 'state could not be serialized and was not persisted', error);
      return null;
    }
    if (typeof text !== 'string') {
      report(
        this.#context(),
        'serialize',
        `serialize() returned ${typeof text} instead of a string; nothing was persisted`,
      );
      return null;
    }
    return text;
  }

  /**
   * Cancels any pending debounced write timer.
   */
  #clearDebounceTimer() {
    if (this.#debounceTimer !== null) {
      clearTimeout(this.#debounceTimer);
      this.#debounceTimer = null;
    }
  }

  /**
   * Schedules a write either for the next scheduler flush (`debounce === 0`) or
   * after `debounce` ms of quiet.
   */
  #scheduleSave() {
    this.#cleared = false;
    const { debounce } = this.#resolve();
    if (debounce > 0) {
      this.#clearDebounceTimer();
      this.#debounceTimer = setTimeout(() => {
        this.#debounceTimer = null;
        this.save();
      }, debounce);
      return;
    }
    queueJob(this.#saveJob);
  }

  /**
   * Attaches `pagehide` and `visibilitychange` flush listeners so state that is
   * not stored yet is not lost if the tab is closed or hidden. Needed while
   * debouncing, and from the first write that failed or entry that was evicted.
   */
  #attachLifecycleListeners() {
    if (this.#removeLifecycleListeners) {
      return;
    }
    const cleanups = [];
    const flushIfPending = () => {
      if (this.#debounceTimer !== null || UNSTORED.includes(this.#degraded)) {
        this.save();
      }
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', flushIfPending);
      cleanups.push(() => window.removeEventListener('pagehide', flushIfPending));
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      const onVisibilityChange = () => {
        if (document.visibilityState === 'hidden') {
          flushIfPending();
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      cleanups.push(() => document.removeEventListener('visibilitychange', onVisibilityChange));
    }
    if (cleanups.length > 0) {
      this.#removeLifecycleListeners = () => {
        for (const cleanup of cleanups) {
          cleanup();
        }
      };
    }
  }

  /**
   * Removes any window/document lifecycle listeners attached by this controller.
   */
  #detachLifecycleListeners() {
    if (this.#removeLifecycleListeners) {
      this.#removeLifecycleListeners();
      this.#removeLifecycleListeners = null;
    }
  }

  /**
   * Attaches a `window` `storage` event listener when `sync: true` is enabled
   * on a cross-tab storage adapter so updates from other tabs are applied live.
   */
  #attachSyncListener() {
    const config = this.#resolve();
    if (this.#removeSyncListener || !config.sync) {
      return;
    }
    const unsupported = describeUnsupportedSyncStorage(config.storage);
    if (unsupported) {
      warnOnce(
        `sync: true has no effect with ${unsupported} because it is not shared across tabs; use browserLocalStorage() for cross-tab sync`,
      );
      return;
    }
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return;
    }
    const onStorage = (event) => {
      if (!this.#stopWatcher) {
        return;
      }
      if (event.storageArea != null && event.storageArea !== config.storage) {
        return;
      }
      if (event.key !== config.storageKey) {
        return;
      }
      if (event.newValue === null || event.newValue === undefined) {
        this.#removedElsewhere = { raw: this.#storedRaw, text: this.#lastWritten };
        this.#lastWritten = null;
        this.#resetIfExpired(config);
        return;
      }
      const removed = this.#removedElsewhere;
      this.#removedElsewhere = null;
      if (removed && removed.raw === event.newValue) {
        // Another tab made room and put this entry back as it was. That is not
        // an update, and applying it would undo a change still waiting here.
        this.#lastWritten = removed.text;
        return;
      }
      this.#clearDebounceTimer();
      this.#priming = true;
      try {
        if (this.#applyRaw(event.newValue, config)) {
          this.#settle();
        }
      } finally {
        this.#priming = false;
      }
    };
    window.addEventListener('storage', onStorage);
    this.#removeSyncListener = () => {
      window.removeEventListener('storage', onStorage);
    };
  }

  /**
   * Returns the bridge to its declared state when another tab removed stored
   * data that had expired. Without this, the next change here would save the
   * expired values again. A removal by `clear()` leaves live state untouched,
   * so nothing happens while the data is still within its lifetime.
   * @param {object} config - The resolved configuration.
   */
  #resetIfExpired(config) {
    if (!this.#initialState || this.#savedAt === null || !isExpired(this.#savedAt, config.ttl)) {
      return;
    }
    this.#clearDebounceTimer();
    this.#savedAt = null;
    this.#priming = true;
    try {
      this.#apply(this.#initialState);
    } finally {
      this.#priming = false;
    }
    report(this.#context(), 'expired', 'persisted data expired in another tab; the application default state was restored');
  }

  /**
   * Removes the cross-tab `storage` listener if one is attached.
   */
  #detachSyncListener() {
    if (this.#removeSyncListener) {
      this.#removeSyncListener();
      this.#removeSyncListener = null;
    }
  }

  /**
   * Begins persisting: restores once, then watches for changes.
   *
   * Restoration deliberately runs before the effect is created. Writing the
   * restored values into state is itself a state change, and a watcher that
   * already existed would answer it by saving what it had just read back — the
   * feedback loop this ordering removes by construction.
   */
  start() {
    if (this.#stopWatcher) {
      return;
    }
    const config = this.#resolve();
    this.#savedAt = null;
    this.#initialState = config.ttl && config.sync ? snapshot(this.owner, this.keys) : null;

    if (config.restore) {
      this.restore();
    }

    this.#priming = true;
    try {
      this.#stopWatcher = watchEffect(
        () => {
          // Reading each persisted key registers this effect as a dependent of
          // it; `deep` walks the returned values so a nested or array mutation
          // is tracked too. The read is the subscription.
          const tracked = this.keys.map((key) => this.owner[key]);
          if (!this.#priming) {
            this.#scheduleSave();
          }
          return tracked;
        },
        { deep: true, name: `avenx-persistence:${this.key}` },
      );
    } finally {
      this.#priming = false;
    }
    if (config.debounce > 0) {
      this.#attachLifecycleListeners();
    }
    this.#attachSyncListener();
    this.#settle();
  }

  /**
   * Stops watching. Any change made in the same tick or waiting on a debounce
   * timer is written first, so a teardown never loses the last mutation.
   */
  stop() {
    if (!this.#stopWatcher) {
      return;
    }
    this.#detachSyncListener();
    this.save();
    // After the save, which attaches these listeners when it fails.
    this.#detachLifecycleListeners();
    this.#stopWatcher();
    this.#stopWatcher = null;
  }

  /**
   * Writes the current state, unless it is byte-for-byte what storage already
   * holds. Failures are reported and swallowed: a browser that will not store
   * data is not a reason for the application to stop.
   *
   * State whose write failed stays unsaved rather than forgotten. The next
   * change, `flush()`, the page being hidden and the bridge's disposal each
   * try again. There is no timer behind it, so a store that never accepts
   * anything costs one attempt per change and not a loop.
   */
  save() {
    if (this.#cleared) {
      return;
    }
    this.#clearDebounceTimer();
    if (!this.#stopWatcher) {
      // Not watching: either persistence has not started, or the bridge was
      // disposed. Writing here would store the definition's defaults over data
      // the next page load still wants.
      return;
    }
    const config = this.#resolve();
    const text = this.#serializeCurrent();
    if (text === null) {
      this.#setDegraded('serialize');
      return;
    }
    if (text === this.#lastWritten) {
      // Also reached when a change that could not be stored was undone.
      this.#settle();
      return;
    }
    const savedAt = config.ttl ? Date.now() : null;
    const stored = savedAt === null ? text : this.#serializeCurrent(savedAt);
    if (stored === null) {
      this.#setDegraded('serialize');
      return;
    }

    const unchangedSinceEviction = text === this.#evictedText;
    const { error, evicted } = this.#write(stored, config, !unchangedSinceEviction);
    if (!error) {
      this.#lastWritten = text;
      this.#savedAt = savedAt;
      this.#storedRaw = stored;
    }

    // Callbacks run last: one that saves or clears must find this write settled.
    for (const entry of evicted) {
      this.#reportEviction(entry, config);
    }
    if (!error) {
      this.#settle();
      return;
    }
    this.#attachLifecycleListeners();
    if (unchangedSinceEviction) {
      // The eviction was reported, and there is still no room. Nothing is new.
      return;
    }
    if (isQuotaError(error)) {
      report(this.#context(), 'quota', 'storage quota exceeded; this change was not persisted', error);
      this.#setDegraded('quota');
    } else {
      report(this.#context(), 'write', 'storage rejected the write; this change was not persisted', error);
      this.#setDegraded('write');
    }
  }

  /**
   * This bridge's entry, as the index records it.
   * @param {object} config - The resolved configuration.
   * @returns {import('./quota.js').IndexEntry} The entry.
   */
  #entry(config) {
    return { key: this.key, priority: config.priority, opaque: config.serialize !== JSON.stringify };
  }

  /**
   * Writes text to storage. When the quota is full, evicts what the policy
   * allows and tries exactly once more. Whatever still fits afterwards is put
   * back: everything when the second attempt failed too, and otherwise the
   * entries that turned out not to be in the way.
   * @param {string} stored - The text to store.
   * @param {object} config - The resolved configuration.
   * @param {boolean} mayEvict - Whether other entries may be evicted for it.
   * @returns {{error: any, evicted: object[]}} The failure, or null, and the entries now gone.
   */
  #write(stored, config, mayEvict) {
    const { storage, storageKey, prefix } = config;
    try {
      storage.setItem(storageKey, stored);
      recordWrite(storage, prefix, this.#entry(config));
      return { error: null, evicted: [] };
    } catch (error) {
      if (!mayEvict || !isQuotaError(error)) {
        return { error: error || new Error('unknown storage error'), evicted: [] };
      }

      const known = listControllers()
        .map((controller) => controller.describeEntry(storage, prefix))
        .filter(Boolean);
      const candidates = findEvictable(storage, prefix, this.#entry(config), known);
      const available = candidates.reduce((sum, entry) => sum + entrySize(entry.storageKey, entry.raw), 0);
      let current = null;
      try {
        current = storage.getItem(storageKey);
      } catch {
        // Unreadable counts as absent, which only asks for more room.
      }
      // Some space is always needed, even by a write that does not grow: it failed.
      const needed = Math.max(1, entrySize(storageKey, stored) - entrySize(storageKey, current));
      const futile = this.#futileEviction;
      if (futile && needed >= futile.needed && available <= futile.available) {
        return { error, evicted: [] };
      }

      const removed = evict(storage, candidates, needed);
      if (removed.length === 0) {
        // Nothing to evict: a store with no quota at all, or one filled by
        // others. A second attempt would fail the same way.
        return { error, evicted: [] };
      }
      let failure = null;
      try {
        storage.setItem(storageKey, stored);
        // Before putting anything back, while there is room for the index.
        recordWrite(storage, prefix, this.#entry(config));
      } catch (retryError) {
        failure = retryError || error;
        this.#futileEviction = { needed, available };
      }
      const lost = putBack(storage, removed);
      forgetWrites(
        storage,
        prefix,
        lost.map((entry) => entry.key),
      );
      return { error: failure, evicted: lost };
    }
  }

  /**
   * Reports an eviction, through the evicted bridge when this page has it.
   * An entry left by an earlier page load has no bridge here to ask, so the
   * callback of the bridge that needed the room is told instead.
   * @param {object} entry - The evicted entry.
   * @param {object} config - The resolved configuration.
   */
  #reportEviction(entry, config) {
    const message = `storage is full; this persisted data (priority "${entry.priority}") was evicted to make room for "${this.key}"`;
    const owner = listControllers().find(
      (controller) => controller.key === entry.key && controller.describeEntry(config.storage, config.prefix),
    );
    if (owner) {
      owner.handleEviction(message);
    } else {
      report({ key: entry.key, onError: config.onError }, 'evicted', message);
    }
  }

  /**
   * Takes note that this bridge's stored data was evicted. Live state is left
   * alone. It is stored again by the next change, which may evict in turn, or
   * without evicting anything when it is flushed, hidden or disposed unchanged:
   * otherwise it would push out the newer entry that replaced it.
   * @param {string} message - The report to make.
   */
  handleEviction(message) {
    const wasStored = this.#lastWritten !== null;
    if (wasStored) {
      this.#evictedText = this.#lastWritten;
      this.#lastWritten = null;
    }
    report(this.#context(), 'evicted', message);
    // Data this bridge neither restored nor wrote is not a copy of its state:
    // losing it leaves the state exactly as stored, or unstored, as before.
    if (wasStored && this.#stopWatcher) {
      this.#attachLifecycleListeners();
      this.#setDegraded('evicted');
    }
  }

  /**
   * Reads persisted state and writes it back into the bridge.
   *
   * Every failure below leaves the bridge with the defaults its definition
   * declared, which is the same state a first-time visitor gets.
   * @returns {boolean} True when state was restored.
   */
  restore() {
    const config = this.#resolve();

    let raw;
    try {
      raw = config.storage.getItem(config.storageKey);
    } catch (error) {
      report(this.#context(), 'read', 'storage could not be read; the application default state was kept', error);
      return false;
    }
    if (raw === null || raw === undefined) {
      return false;
    }

    return this.#applyRaw(raw, config);
  }

  /**
   * Deserializes, validates, version-checks, and applies a raw envelope string.
   * Shared by initial `restore()` and incoming cross-tab `storage` events.
   * @param {string} raw - The raw serialized envelope text.
   * @param {object} config - The resolved configuration.
   * @returns {boolean} True when state was applied.
   */
  #applyRaw(raw, config) {
    let parsed;
    try {
      parsed = config.deserialize(raw);
    } catch (error) {
      report(this.#context(), 'deserialize', 'persisted data could not be deserialized and was ignored', error);
      return false;
    }

    const envelope = readEnvelope(parsed);
    if (!envelope.ok) {
      report(this.#context(), 'malformed', `persisted data was ignored: ${envelope.reason}`);
      return false;
    }

    if (config.ttl && isExpired(envelope.savedAt, config.ttl)) {
      this.#discardExpired(envelope, config);
      return false;
    }

    const data = this.#reconcileVersion(envelope, config);
    if (!data) {
      return false;
    }

    this.#savedAt = config.ttl ? envelope.savedAt : null;
    this.#storedRaw = raw;
    return this.#apply(data);
  }

  /**
   * Removes expired data from storage and reports why it was not used.
   * @param {object} envelope - The validated envelope.
   * @param {object} config - The resolved configuration.
   */
  #discardExpired(envelope, config) {
    const { savedAt } = envelope;
    let reason = 'is older than its ttl';
    if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) {
      reason = 'has no timestamp, so its age is unknown';
    } else if (savedAt > Date.now()) {
      reason = 'has a timestamp in the future';
    }
    report(this.#context(), 'expired', `persisted data ${reason}; it was discarded`);
    try {
      config.storage.removeItem(config.storageKey);
      forgetWrites(config.storage, config.prefix, [this.key]);
    } catch (error) {
      report(this.#context(), 'write', 'storage rejected the removal; persisted data may remain', error);
    }
  }

  /**
   * Brings persisted data up to the current schema version, or rejects it.
   * @param {object} envelope - The validated envelope.
   * @param {object} config - The resolved configuration.
   * @returns {object|null} Usable state, or null when the data must be discarded.
   */
  #reconcileVersion(envelope, config) {
    if (envelope.version === config.version) {
      return envelope.state;
    }

    if (typeof config.migrate !== 'function') {
      report(
        this.#context(),
        'version',
        `persisted data was written for version ${envelope.version} but this application expects ${config.version}; it was discarded`,
      );
      return null;
    }

    let migrated;
    try {
      migrated = config.migrate(envelope.state, envelope.version, config.version);
    } catch (error) {
      report(
        this.#context(),
        'migrate',
        `migrate() threw while upgrading from version ${envelope.version}; the data was discarded`,
        error,
      );
      return null;
    }
    if (!isPlainObject(migrated)) {
      report(
        this.#context(),
        'migrate',
        `migrate() declined to upgrade version ${envelope.version}; the data was discarded`,
      );
      return null;
    }
    return migrated;
  }

  /**
   * Writes restored values into bridge state through the bridge's own facade.
   *
   * Only keys the bridge declares are written. A key that has since been
   * renamed or removed is dropped rather than resurrected, which is what stops
   * an older release's data from reappearing as state nothing reads.
   * @param {object} data - The state to restore.
   * @returns {boolean} True when at least one key was written.
   */
  #apply(data) {
    let restored = 0;
    let unknown = 0;

    for (const key of Object.keys(data)) {
      if (!this.keys.includes(key)) {
        unknown++;
      }
    }
    for (const key of this.keys) {
      if (!Object.prototype.hasOwnProperty.call(data, key)) {
        continue;
      }
      try {
        this.owner[key] = clone(data[key]);
        restored++;
      } catch (error) {
        // The bridge refused the write — the key turned out to be a getter or
        // another member the plugin may not assign. Drop it rather than let one
        // key stop the rest of the restore.
        this.keys = this.keys.filter((entry) => entry !== key);
        report(this.#context(), 'malformed', `state key "${key}" cannot be written and is no longer persisted`, error);
      }
    }

    if (unknown > 0) {
      report(
        this.#context(),
        'malformed',
        `persisted data held ${unknown} key(s) this bridge no longer declares; they were ignored`,
      );
    }

    // Whatever storage holds, the state now serializes to this. Recording it
    // means the change the restore just made is not written straight back.
    this.#lastWritten = this.#serializeCurrent();
    return restored > 0;
  }

  /**
   * Removes this key's persisted data. State is left untouched: clearing is
   * about what a reload will find, not about what the application is showing.
   */
  clear() {
    this.#clearDebounceTimer();
    this.#cleared = true;
    const config = this.#resolve();
    try {
      config.storage.removeItem(config.storageKey);
      forgetWrites(config.storage, config.prefix, [this.key]);
    } catch (error) {
      report(this.#context(), 'write', 'storage rejected the removal; persisted data may remain', error);
    }
    this.#lastWritten = null;
    // Nothing is meant to be stored now, so nothing is failing to be.
    this.#settle();
  }
}
