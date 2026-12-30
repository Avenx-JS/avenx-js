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
 *
 * Storage may answer with promises. The two directions then overlap, and two
 * rules keep them apart. While the stored state is still being read nothing is
 * written, and a key the user changed in the meantime keeps the user's value.
 * And a controller has at most one storage operation of its own under way, with
 * the newest state waiting behind it, so its writes land in order.
 * @module @avenx/persistence/controller
 */

import { after, drive, EVERY_ENTRY, isAsyncStorage, isThenable, locked, markAsync } from './async.js';
import { queueJob, watchEffect } from './runtime.js';
import { notifyStatus, report, warnOnce } from './diagnostics.js';
import {
  entrySize,
  evict,
  findEvictable,
  forgetWrites,
  INDEX_KEY,
  isQuotaError,
  putBack,
  recordWrite,
} from './quota.js';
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
const UNSTORED = ['quota', 'write', 'evicted', 'read'];

/**
 * One read of the stored state.
 * @typedef {object} Hydration
 * @property {object} config - The configuration it started with.
 * @property {Promise<void>|null} done - Resolves when it is over, however it ended. Null while it never had to wait.
 * @property {boolean} cancelled - Set when the result must not be used any more.
 * @property {boolean} saveAfter - Set when a save was asked for that had to wait for it.
 * @property {{keys: string[], state: object, touched: Set<string>}|null} leftBehind - What the
 *   bridge held when it was disposed before the read was over.
 */

/**
 * One state to store.
 * @typedef {object} WriteJob
 * @property {object} config - The configuration it was made with.
 * @property {string} text - The envelope without its timestamp, to compare by.
 * @property {string} stored - The text to store.
 * @property {number|null} savedAt - The timestamp in it, with a `ttl`.
 */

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
  /**
   * The read of the stored state that is under way.
   * @type {Hydration|null}
   */
  #hydration = null;
  /**
   * A read that outlived its bridge and still has the bridge's last changes to store.
   * @type {Hydration|null}
   */
  #leftover = null;
  /**
   * True after an asynchronous read failed. What storage holds is then unknown,
   * and saving would replace it with defaults nobody chose, so a save reads again first.
   * @type {boolean}
   */
  #unread = false;
  /**
   * The state keys changed since the bridge started, until the stored state is read.
   * @type {Set<string>}
   */
  #touched = new Set();
  /** @type {Function[]} */
  #stopTracking = [];
  /**
   * The removal that comes next, before any write.
   * @type {{config: object, clearing: boolean}|null}
   */
  #nextRemoval = null;
  /**
   * The newest state not handed to storage yet. A newer one replaces it.
   * @type {WriteJob|null}
   */
  #nextWrite = null;
  /**
   * The text storage is being asked to hold right now, null for a removal.
   * @type {{text: string|null}|null}
   */
  #current = null;
  /**
   * The asynchronous run that is working off the two fields above.
   * @type {{promise: Promise<void>|null}|null}
   */
  #run = null;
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
   * @param {object} [config] - The configuration to report under. Defaults to the current one.
   * @returns {object} The reporting context.
   */
  #context(config = this.#resolve()) {
    return { key: this.key, onError: config.onError };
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
   * Serializes state, or returns null when that failed.
   * @param {object} config - The resolved configuration.
   * @param {number|null} [savedAt] - The timestamp to store with it.
   * @param {Function} [read] - Returns a detached copy of the state. Defaults to the bridge's current state.
   * @returns {string|null} The envelope text, or null.
   */
  #serialize(config, savedAt = null, read = () => snapshot(this.owner, this.keys)) {
    let text;
    try {
      text = config.serialize(packEnvelope(read(), config.version, savedAt === null ? undefined : savedAt));
    } catch (error) {
      report(this.#context(config), 'serialize', 'state could not be serialized and was not persisted', error);
      return null;
    }
    if (typeof text !== 'string') {
      report(
        this.#context(config),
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
    if (isAsyncStorage(config.storage)) {
      warnOnce(
        'sync: true has no effect with an asynchronous storage adapter because browsers send no "storage" event for it; use browserLocalStorage() for cross-tab sync',
      );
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
   *
   * With an asynchronous adapter the read is only started here. The watcher
   * then exists before the stored state arrives, and is told to ignore it.
   */
  start() {
    if (this.#stopWatcher) {
      return;
    }
    const config = this.#resolve();
    this.#savedAt = null;
    this.#initialState = config.ttl && config.sync ? snapshot(this.owner, this.keys) : null;

    this.#unread = false;
    if (config.restore) {
      this.#hydrate();
    } else if (this.#leftover) {
      // This bridge never reads, so it would not notice being overwritten.
      this.#leftover.cancelled = true;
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
    if (!this.#hydration) {
      this.#settle();
    }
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
    if (!this.#unread || this.#touched.size > 0) {
      this.save();
    }
    if (this.#hydration) {
      this.#leaveHydration();
    }
    this.#untrack();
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
   *
   * The state is serialized during this call even when an earlier write is
   * still under way, because a disposed bridge is reset right after it.
   * @returns {Promise<void>|undefined} Resolves, and never rejects, when an
   *   asynchronous adapter is done. Undefined when there is nothing to wait for.
   */
  save() {
    if (this.#cleared) {
      return this.#idle();
    }
    this.#clearDebounceTimer();
    if (!this.#stopWatcher) {
      // Not watching: either persistence has not started, or the bridge was
      // disposed. Writing here would store the definition's defaults over data
      // the next page load still wants.
      return this.#idle();
    }
    if (this.#unread && !this.#hydration) {
      this.#hydrate();
    }
    if (this.#hydration) {
      // Writing now would replace stored values nobody has seen yet.
      this.#hydration.saveAfter = true;
      return this.#idle();
    }
    if (this.#unread) {
      return this.#idle();
    }
    const config = this.#resolve();
    const text = this.#serialize(config);
    if (text === null) {
      this.#setDegraded('serialize');
      return this.#idle();
    }
    if (text === this.#latestText()) {
      // Also reached when a change that could not be stored was undone.
      if (!this.#run) {
        this.#settle();
      }
      return this.#idle();
    }
    const savedAt = config.ttl ? Date.now() : null;
    const stored = savedAt === null ? text : this.#serialize(config, savedAt);
    if (stored === null) {
      this.#setDegraded('serialize');
      return this.#idle();
    }
    this.#nextWrite = { config, text, stored, savedAt };
    return this.#work();
  }

  /**
   * What storage will hold once everything asked of it so far has succeeded.
   * @returns {string|null} The envelope text, or null when that is nothing or unknown.
   */
  #latestText() {
    if (this.#nextWrite) {
      return this.#nextWrite.text;
    }
    if (this.#nextRemoval) {
      return null;
    }
    return this.#current ? this.#current.text : this.#lastWritten;
  }

  /**
   * Works off the waiting removal and write, unless that is already happening.
   * @returns {Promise<void>|undefined} Resolves when nothing is left to do, or undefined when it is done already.
   */
  #work() {
    if (!this.#run) {
      const { storage } = (this.#nextWrite || this.#nextRemoval).config;
      const run = { promise: null };
      const result = drive(this.#steps(run));
      if (isThenable(result)) {
        run.promise = result;
        this.#run = run;
        this.#noteAsync(storage);
      }
    }
    return this.#run ? this.#run.promise : undefined;
  }

  /**
   * The steps behind {@link PersistenceController##work}.
   * @param {object} run - The run these steps belong to.
   * @yields {any} Whatever storage returned.
   */
  *#steps(run) {
    try {
      while (this.#nextRemoval || this.#nextWrite) {
        if (this.#nextRemoval) {
          const removal = this.#nextRemoval;
          this.#nextRemoval = null;
          this.#current = { text: null };
          yield* this.#remove(removal);
        } else {
          const job = this.#nextWrite;
          this.#nextWrite = null;
          this.#current = job;
          yield* this.#store(job);
        }
      }
    } finally {
      this.#current = null;
      if (this.#run === run) {
        this.#run = null;
      }
    }
  }

  /**
   * Takes note that an adapter answers with promises, which nothing showed
   * until now if it was not asked to read first.
   * @param {object} storage - The storage adapter.
   */
  #noteAsync(storage) {
    if (markAsync(storage) && this.#removeSyncListener) {
      this.#detachSyncListener();
      this.#attachSyncListener();
    }
  }

  /**
   * Waits for the writes and removals that are still under way, including
   * those of a bridge that was disposed during its first read.
   * @returns {Promise<void>|undefined} Resolves when they are over, or undefined when there are none.
   */
  #written() {
    if (this.#leftover) {
      return this.#leftover.done.then(() => this.#written());
    }
    return this.#run ? this.#run.promise : undefined;
  }

  /**
   * Waits for everything this controller has under way.
   * @returns {Promise<void>|undefined} Resolves when it is over, or undefined when there is nothing.
   */
  #idle() {
    return this.#hydration ? this.#hydration.done.then(() => this.#idle()) : this.#written();
  }

  /**
   * The read of the stored state, for an application that waits for it.
   * @returns {Promise<void>|null} Resolves, and never rejects, when it is over. Null when none is under way.
   */
  get hydrating() {
    return this.#hydration ? this.#hydration.done : null;
  }

  /**
   * Stores one state and reports how that went.
   * @param {WriteJob} job - The state to store.
   * @yields {any} Whatever storage returned.
   */
  *#store(job) {
    const { config, text } = job;
    if (this.#config === config && text === this.#lastWritten) {
      // The write that was under way when this was queued changed nothing in the end.
      this.#current = null;
      this.#settle();
      return;
    }
    const unchangedSinceEviction = text === this.#evictedText;
    const { error, evicted } = yield* this.#write(job, !unchangedSinceEviction);

    // Callbacks run last: one that saves or clears must find this write settled.
    this.#current = null;
    for (const entry of evicted) {
      this.#reportEviction(entry, config);
    }
    const isCurrent = this.#config === config;
    if (!error) {
      // Another bridge's eviction can have removed it again by now.
      if (isCurrent && this.#lastWritten === text) {
        this.#settle();
      }
      return;
    }
    if (isCurrent && this.#stopWatcher) {
      this.#attachLifecycleListeners();
    }
    if (unchangedSinceEviction) {
      // The eviction was reported, and there is still no room. Nothing is new.
      return;
    }
    const full = isQuotaError(error);
    report(
      this.#context(config),
      full ? 'quota' : 'write',
      full
        ? 'storage quota exceeded; this change was not persisted'
        : 'storage rejected the write; this change was not persisted',
      error,
    );
    if (isCurrent) {
      this.#setDegraded(full ? 'quota' : 'write');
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
   * @param {WriteJob} job - The state to store.
   * @param {boolean} mayEvict - Whether other entries may be evicted for it.
   * @yields {any} Whatever storage returned.
   * @returns {{error: any, evicted: object[]}} The failure, or null, and the entries now gone.
   */
  *#write(job, mayEvict) {
    const { config, stored } = job;
    const { storage, storageKey, prefix } = config;
    try {
      yield locked(storage, storageKey, () =>
        after(storage.setItem(storageKey, stored), () => this.#acknowledge(job)),
      );
    } catch (error) {
      if (!mayEvict || !isQuotaError(error)) {
        return { error: error || new Error('unknown storage error'), evicted: [] };
      }
      return yield locked(storage, EVERY_ENTRY, () => drive(this.#writeWithEviction(job, error)));
    }
    yield locked(storage, prefix + INDEX_KEY, () => drive(recordWrite(storage, prefix, this.#entry(config))));
    return { error: null, evicted: [] };
  }

  /**
   * Records what storage holds now. Runs before any other operation on the
   * entry can start, so that an eviction finds the record up to date.
   * @param {WriteJob} job - The state that was stored.
   */
  #acknowledge(job) {
    if (this.#config === job.config) {
      this.#lastWritten = job.text;
      this.#savedAt = job.savedAt;
      this.#storedRaw = job.stored;
    }
  }

  /**
   * Makes room and tries a write again. Nothing else may use the storage meanwhile.
   * @param {WriteJob} job - The state to store.
   * @param {any} error - Why the first attempt failed.
   * @yields {any} Whatever storage returned.
   * @returns {{error: any, evicted: object[]}} The failure, or null, and the entries now gone.
   */
  *#writeWithEviction(job, error) {
    const { config, stored } = job;
    const { storage, storageKey, prefix } = config;
    const known = listControllers()
      .map((controller) => controller.describeEntry(storage, prefix))
      .filter(Boolean);
    const candidates = yield* findEvictable(storage, prefix, this.#entry(config), known);
    const available = candidates.reduce((sum, entry) => sum + entrySize(entry.storageKey, entry.raw), 0);
    let current = null;
    try {
      current = yield storage.getItem(storageKey);
    } catch {
      // Unreadable counts as absent, which only asks for more room.
    }
    // Some space is always needed, even by a write that does not grow: it failed.
    const needed = Math.max(1, entrySize(storageKey, stored) - entrySize(storageKey, current));
    const futile = this.#futileEviction;
    if (futile && needed >= futile.needed && available <= futile.available) {
      return { error, evicted: [] };
    }

    const removed = yield* evict(storage, candidates, needed);
    if (removed.length === 0) {
      // Nothing to evict: a store with no quota at all, or one filled by
      // others. A second attempt would fail the same way.
      return { error, evicted: [] };
    }
    let failure = null;
    try {
      yield storage.setItem(storageKey, stored);
      this.#acknowledge(job);
      // Before putting anything back, while there is room for the index.
      yield* recordWrite(storage, prefix, this.#entry(config));
    } catch (retryError) {
      failure = retryError || error;
      this.#futileEviction = { needed, available };
    }
    const lost = yield* putBack(storage, removed);
    yield* forgetWrites(
      storage,
      prefix,
      lost.map((entry) => entry.key),
    );
    // Still inside this operation: the evicted bridge's next write must come after.
    const evicted = lost.map((entry) => {
      const owner = listControllers().find(
        (controller) => controller.key === entry.key && controller.describeEntry(storage, prefix),
      );
      return { ...entry, owner, wasStored: owner ? owner.forgetStored() : false };
    });
    return { error: failure, evicted };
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
    if (entry.owner) {
      entry.owner.handleEviction(message, entry.wasStored);
    } else {
      report({ key: entry.key, onError: config.onError }, 'evicted', message);
    }
  }

  /**
   * Takes note that this bridge's stored data was evicted.
   * @returns {boolean} Whether that was a copy of its state. Data this bridge
   *   neither restored nor wrote is not: losing it leaves the state exactly as
   *   stored, or unstored, as before.
   */
  forgetStored() {
    const wasStored = this.#lastWritten !== null;
    if (wasStored) {
      this.#evictedText = this.#lastWritten;
      this.#lastWritten = null;
    }
    return wasStored;
  }

  /**
   * Reports that this bridge's stored data was evicted. Live state is left
   * alone. It is stored again by the next change, which may evict in turn, or
   * without evicting anything when it is flushed, hidden or disposed unchanged:
   * otherwise it would push out the newer entry that replaced it.
   * @param {string} message - The report to make.
   * @param {boolean} wasStored - What `forgetStored()` returned.
   */
  handleEviction(message, wasStored) {
    report(this.#context(), 'evicted', message);
    if (wasStored && this.#stopWatcher && this.#lastWritten === null) {
      this.#attachLifecycleListeners();
      this.#setDegraded('evicted');
    }
  }

  /**
   * Reads persisted state and writes it back into the bridge.
   *
   * Every failure leaves the bridge with the defaults its definition declared,
   * which is the same state a first-time visitor gets. A synchronous adapter is
   * done when this returns. Otherwise the bridge carries on with its defaults,
   * and what the user changes until the state arrives is remembered by key.
   */
  #hydrate() {
    const config = this.#resolve();
    const { storage, storageKey } = config;
    /** @type {Hydration} */
    const hydration = { config, done: null, cancelled: false, saveAfter: false, leftBehind: null };
    const read = () => locked(storage, storageKey, () => drive(this.#read(hydration)));

    // A bridge disposed and used again must find what it wrote last.
    const earlier = this.#written();
    this.#hydration = hydration;
    const result = earlier ? earlier.then(read) : read();
    if (!isThenable(result)) {
      return;
    }
    hydration.done = result.then(() => {});
    this.#noteAsync(storage);
    this.#track();
  }

  /**
   * The steps of one read. What follows from the result happens before any
   * other operation on this entry starts.
   * @param {Hydration} hydration - The read.
   * @yields {any} Whatever storage returned.
   */
  *#read(hydration) {
    const { config } = hydration;
    let raw = null;
    let failure = null;
    if (!hydration.cancelled) {
      try {
        raw = yield config.storage.getItem(config.storageKey);
      } catch (error) {
        failure = error || new Error('unknown storage error');
      }
    }

    // First, so that nothing below can leave the bridge waiting.
    if (this.#hydration === hydration) {
      this.#hydration = null;
    }
    if (this.#leftover === hydration) {
      this.#leftover = null;
    }
    if (hydration.cancelled) {
      return;
    }
    if (failure) {
      this.#handleFailedRead(hydration, failure);
    } else if (hydration.leftBehind) {
      this.#storeLeftBehind(hydration, raw);
    } else {
      this.#finishHydration(hydration, raw);
    }
  }

  /**
   * Reports a failed read. A synchronous store that cannot be read is taken as
   * empty. An asynchronous one can fail for a moment, a blocked upgrade or a
   * lost connection, so its data is not written off: changes are held back, and
   * the next save reads again and merges.
   * @param {Hydration} hydration - The read.
   * @param {any} error - Why it failed.
   */
  #handleFailedRead(hydration, error) {
    const { config, done, leftBehind } = hydration;
    let outcome = 'the application default state was kept';
    if (leftBehind) {
      outcome = 'the changes made before the bridge was disposed were not persisted';
    } else if (done || this.#unread) {
      outcome += ', and changes are not persisted until it can be';
      this.#unread = true;
    }
    report(this.#context(config), 'read', `storage could not be read; ${outcome}`, error);
    if (this.#unread) {
      this.#attachLifecycleListeners();
      this.#setDegraded('read');
    }
  }

  /**
   * Applies what a read returned, except to the keys changed since it began.
   * @param {Hydration} hydration - The read.
   * @param {string|null|undefined} raw - The stored text.
   */
  #finishHydration(hydration, raw) {
    const touched = new Set(this.#touched);
    this.#unread = false;
    this.#untrack();
    if (raw !== null && raw !== undefined) {
      const wasPriming = this.#priming;
      this.#priming = true;
      try {
        this.#applyRaw(raw, hydration.config, touched);
      } finally {
        this.#priming = wasPriming;
      }
    }
    if (touched.size > 0) {
      // Storage does not hold this mixture.
      this.#lastWritten = null;
    }
    if (hydration.done === null) {
      return;
    }
    if (hydration.saveAfter) {
      this.save();
    } else {
      this.#settle();
    }
  }

  /**
   * Lets go of a read whose bridge is being disposed. The bridge is about to be
   * reset, so what the user changed is kept here until the read is over.
   */
  #leaveHydration() {
    const hydration = this.#hydration;
    this.#hydration = null;
    this.#unread = false;
    if (this.#touched.size === 0) {
      hydration.cancelled = true;
      return;
    }
    hydration.leftBehind = {
      keys: this.keys,
      state: snapshot(this.owner, this.keys),
      touched: new Set(this.#touched),
    };
    this.#leftover = hydration;
  }

  /**
   * Stores what a disposed bridge held, completed with the stored values of the
   * keys that were not changed.
   * @param {Hydration} hydration - The read that outlived the bridge.
   * @param {string|null|undefined} raw - The stored text.
   */
  #storeLeftBehind({ config, leftBehind }, raw) {
    const { keys, state, touched } = leftBehind;
    const envelope = raw === null || raw === undefined ? null : this.#decode(raw, config);
    if (envelope) {
      for (const key of keys) {
        if (!touched.has(key) && Object.prototype.hasOwnProperty.call(envelope.data, key)) {
          state[key] = envelope.data[key];
        }
      }
    }
    const savedAt = config.ttl ? Date.now() : null;
    const read = () => clone(state);
    const text = this.#serialize(config, null, read);
    const stored = text === null || savedAt === null ? text : this.#serialize(config, savedAt, read);
    if (stored !== null) {
      this.#nextWrite = { config, text, stored, savedAt };
      this.#work();
    }
  }

  /**
   * Starts noting which state keys change. One effect per key, because an
   * effect does not say what it was that changed.
   */
  #track() {
    if (this.#stopTracking.length > 0) {
      return;
    }
    this.#touched.clear();
    for (const key of this.keys) {
      let first = true;
      const effect = () => {
        const value = this.owner[key];
        if (!first) {
          this.#touched.add(key);
        }
        first = false;
        return value;
      };
      this.#stopTracking.push(watchEffect(effect, { deep: true, name: `avenx-persistence:${this.key}.${key}` }));
    }
  }

  /**
   * Stops noting changes, and forgets the ones noted.
   */
  #untrack() {
    for (const stop of this.#stopTracking) {
      stop();
    }
    this.#stopTracking = [];
    this.#touched.clear();
  }

  /**
   * Decodes a raw envelope string and applies it. Shared by the initial read
   * and incoming cross-tab `storage` events.
   * @param {string} raw - The raw serialized envelope text.
   * @param {object} config - The resolved configuration.
   * @param {Set<string>} [except] - State keys to leave as they are.
   * @returns {boolean} True when state was applied.
   */
  #applyRaw(raw, config, except) {
    const envelope = this.#decode(raw, config);
    if (!envelope) {
      return false;
    }
    this.#savedAt = config.ttl ? envelope.savedAt : null;
    this.#storedRaw = raw;
    return this.#apply(envelope.data, except);
  }

  /**
   * Deserializes, validates and version-checks a raw envelope string.
   * @param {string} raw - The raw serialized envelope text.
   * @param {object} config - The resolved configuration.
   * @returns {{data: object, savedAt: number|undefined}|null} Usable state, or null when there is none.
   */
  #decode(raw, config) {
    let parsed;
    try {
      parsed = config.deserialize(raw);
    } catch (error) {
      report(this.#context(config), 'deserialize', 'persisted data could not be deserialized and was ignored', error);
      return null;
    }

    const envelope = readEnvelope(parsed);
    if (!envelope.ok) {
      report(this.#context(config), 'malformed', `persisted data was ignored: ${envelope.reason}`);
      return null;
    }

    if (config.ttl && isExpired(envelope.savedAt, config.ttl)) {
      this.#discardExpired(envelope, config);
      return null;
    }

    const data = this.#reconcileVersion(envelope, config);
    return data ? { data, savedAt: envelope.savedAt } : null;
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
    report(this.#context(config), 'expired', `persisted data ${reason}; it was discarded`);
    this.#nextRemoval = { config, clearing: false };
    this.#work();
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
        this.#context(config),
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
        this.#context(config),
        'migrate',
        `migrate() threw while upgrading from version ${envelope.version}; the data was discarded`,
        error,
      );
      return null;
    }
    if (!isPlainObject(migrated)) {
      report(
        this.#context(config),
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
   * @param {Set<string>} [except] - State keys to leave as they are.
   * @returns {boolean} True when at least one key was written.
   */
  #apply(data, except = new Set()) {
    let restored = 0;
    let unknown = 0;

    for (const key of Object.keys(data)) {
      if (!this.keys.includes(key)) {
        unknown++;
      }
    }
    for (const key of this.keys) {
      if (except.has(key) || !Object.prototype.hasOwnProperty.call(data, key)) {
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
    this.#lastWritten = this.#serialize(this.#resolve());
    return restored > 0;
  }

  /**
   * Removes this key's persisted data. State is left untouched: clearing is
   * about what a reload will find, not about what the application is showing.
   *
   * A write under way is followed by the removal, one still waiting is dropped,
   * and so is a read: data that was to be discarded must not appear after all.
   * @returns {Promise<void>|undefined} Resolves, and never rejects, when an
   *   asynchronous adapter is done. Undefined when there is nothing to wait for.
   */
  clear() {
    this.#clearDebounceTimer();
    this.#cleared = true;
    for (const hydration of [this.#hydration, this.#leftover]) {
      if (hydration) {
        hydration.cancelled = true;
      }
    }
    this.#hydration = null;
    this.#leftover = null;
    this.#unread = false;
    this.#untrack();
    this.#nextWrite = null;
    this.#nextRemoval = { config: this.#resolve(), clearing: true };
    return this.#work();
  }

  /**
   * Removes the stored entry.
   * @param {object} removal - What to remove.
   * @param {object} removal.config - The resolved configuration.
   * @param {boolean} removal.clearing - True for `clear()`, false for data that was found unusable.
   * @yields {any} Whatever storage returned.
   */
  *#remove({ config, clearing }) {
    const { storage, storageKey, prefix } = config;
    try {
      yield locked(storage, storageKey, () => storage.removeItem(storageKey));
      yield locked(storage, prefix + INDEX_KEY, () => drive(forgetWrites(storage, prefix, [this.key])));
    } catch (error) {
      report(this.#context(config), 'write', 'storage rejected the removal; persisted data may remain', error);
    }
    this.#current = null;
    if (clearing && this.#config === config) {
      this.#lastWritten = null;
      // Nothing is meant to be stored now, so nothing is failing to be.
      this.#settle();
    }
  }
}
