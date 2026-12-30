// Type definitions for @avenx/persistence
// Project: Avenx-JS
// Definitions by: Avenx Team

/**
 * A place persisted state can be written to and read back from.
 *
 * This is the interface the platform already defines for Web Storage, so
 * `window.localStorage` and `window.sessionStorage` satisfy it as they stand,
 * and a custom backend only has to provide these three methods.
 */
export interface StorageAdapter {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

/**
 * A place that answers later, such as IndexedDB or a server. State is restored
 * when `getItem` resolves: see `whenHydrated()`.
 *
 * `setItem` should resolve once the value is stored, and reject when it is not,
 * with an error named `QuotaExceededError` when storage is full. Every promise
 * must settle: changes are held back while a read is under way.
 */
export interface AsyncStorageAdapter {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
    removeItem(key: string): Promise<void>;
}

/**
 * Which part of the persistence lifecycle a failure came from.
 */
export type PersistenceFailurePhase =
    | 'read'
    | 'write'
    | 'quota'
    | 'evicted'
    | 'serialize'
    | 'deserialize'
    | 'malformed'
    | 'expired'
    | 'version'
    | 'migrate';

/**
 * The argument handed to an `onError` callback. It names the key and the phase
 * and never carries the persisted value itself.
 */
export interface PersistenceFailure {
    key: string;
    phase: PersistenceFailurePhase;
    message: string;
    error: Error | null;
}

/**
 * How readily stored state gives way when storage is full. The same idea, with
 * the same names, as the router's keep-alive priority.
 */
export type PersistencePriority = 'low' | 'normal' | 'high';

/**
 * Why a bridge's current state is not safely stored:
 * - `quota`: storage is full, and evicting did not or could not make room.
 * - `write`: storage rejected the write for another reason.
 * - `serialize`: the state could not be turned into a string.
 * - `evicted`: the stored copy was evicted to make room for another bridge.
 * - `read`: an asynchronous adapter could not read the stored state, so changes
 *   are held back rather than written over it. The next one reads again.
 * - `unavailable`: the browser's storage is unusable, so state is only held in memory.
 */
export type PersistenceDegradedReason = 'quota' | 'write' | 'serialize' | 'evicted' | 'read' | 'unavailable';

/**
 * The argument handed to an `onStatusChange` callback.
 */
export type PersistenceStatus =
    | { key: string; degraded: true; reason: PersistenceDegradedReason }
    | { key: string; degraded: false; reason: null };

/**
 * What actually reaches storage: the application's state plus the two version
 * numbers needed to recognise it again.
 */
export interface PersistenceEnvelope<S = Record<string, any>> {
    /** Version of the envelope format written by this plugin. */
    avenx: number;
    /** The application's own schema version. */
    version: number;
    /** When the state was saved, in milliseconds. Written only with a `ttl`. */
    savedAt?: number;
    state: S;
}

/**
 * Settings accepted both by `persist()` and, as defaults, by the plugin.
 */
export interface PersistenceOptions<S = Record<string, any>> {
    /** Storage adapter. Defaults to `browserLocalStorage()`. */
    storage?: StorageAdapter | AsyncStorageAdapter;
    /** Prefix applied to the storage key. Defaults to `'avenx:'`. */
    prefix?: string;
    /** Schema version of the persisted state. Defaults to `1`. */
    version?: number;
    /** Set false to keep saving but never restore. Defaults to `true`. */
    restore?: boolean;
    /**
     * How long saved state stays usable after its last write, in milliseconds or as a
     * string such as `'30m'`, `'12h'` or `'7d'`. Unset by default: state never expires.
     */
    ttl?: number | string;
    /** Milliseconds to wait after the last change before writing. Defaults to `0` (per-flush). */
    debounce?: number;
    /** Listen for cross-tab `storage` events (localStorage only) and apply incoming updates. Defaults to `false`. */
    sync?: boolean;
    /** Turns the envelope into a string. Defaults to `JSON.stringify`. */
    serialize?: (envelope: PersistenceEnvelope<S>) => string;
    /** Turns a stored string back into an envelope. Defaults to `JSON.parse`. */
    deserialize?: (raw: string) => unknown;
    /** Called on any persistence failure. Persistence never throws into the application. */
    onError?: (failure: PersistenceFailure) => void;
    /**
     * Called when a bridge's state stops being stored, when the reason changes,
     * and when it is stored again. Not called while persistence works.
     */
    onStatusChange?: (status: PersistenceStatus) => void;
}

/**
 * Options for a single persisted bridge.
 */
export interface PersistBridgeOptions<S = Record<string, any>> extends PersistenceOptions<S> {
    /** Storage key for this bridge. Required, and unique within the application. */
    key: string;
    /** Persist only these state keys. Mutually exclusive with `exclude`. */
    include?: Array<Extract<keyof S, string>>;
    /** Persist every state key except these. Mutually exclusive with `include`. */
    exclude?: Array<Extract<keyof S, string>>;
    /**
     * Which entries give way first when storage is full. `low` goes before `normal`,
     * `high` only for another `high`. Defaults to `'normal'`.
     */
    priority?: PersistencePriority;
    /**
     * Upgrades state written by an earlier `version`. Return the upgraded state,
     * or `null` to discard the stored data and start from the bridge's defaults.
     */
    migrate?: (state: Record<string, any>, fromVersion: number, toVersion: number) => Partial<S> | null;
}

/**
 * The handle installed at `app.$persistence`.
 */
export interface PersistenceHandle {
    /** Lists the persistence keys registered by `persist()`. */
    keys(): string[];
    /** Lists the keys whose current state is not safely stored. Empty while persistence works. */
    degraded(): string[];
    /**
     * Writes pending changes immediately rather than at the end of the tick. The
     * promise resolves when an asynchronous adapter is done, and never rejects.
     */
    flush(key?: string): Promise<void>;
    /**
     * Removes persisted data. Live state is left untouched. The promise resolves
     * when an asynchronous adapter is done, and never rejects.
     */
    clear(key?: string): Promise<void>;
}

/**
 * An Avenx plugin, as accepted by `app.use()`.
 */
export interface AvenxPlugin {
    install(app: any, options?: Record<string, any>): void;
}

/**
 * Persists a bridge's state. Call it from the bridge's own `setup()` hook and
 * return the result, so persistence stops when the bridge is disposed.
 *
 * ```javascript
 * export default bridge({
 *   state: { items: [], draft: '' },
 *   setup() {
 *     return persist(this, { key: 'cart', exclude: ['draft'] });
 *   },
 * });
 * ```
 * @returns The cleanup function to return from `setup()`.
 */
export function persist<S extends Record<string, any> = Record<string, any>>(
    self: S,
    options: PersistBridgeOptions<S>
): () => void;

/**
 * Waits until the stored state of asynchronous adapters is in the bridges.
 *
 * The bridges passed in are initialized first, because a bridge starts reading
 * on first use. Every read under way is waited for. A read that fails counts as
 * over, so this rejects only when a bridge's own `setup()` throws.
 *
 * ```javascript
 * whenHydrated(cart, prefs).then(() => app.mount('App'));
 * ```
 */
export function whenHydrated(...bridges: object[]): Promise<void>;

/**
 * Official Avenx persistence plugin. Install it to set application-wide
 * defaults and to get `app.$persistence`.
 */
export const avenxPersistence: AvenxPlugin;

/**
 * Functional alias for `app.use(createAvenxPersistence(options))`.
 */
export function createAvenxPersistence(options?: PersistenceOptions): AvenxPlugin;

/** Resolves `window.localStorage`, falling back to memory when it is unusable. */
export function browserLocalStorage(): StorageAdapter;

/** Resolves `window.sessionStorage`, falling back to memory when it is unusable. */
export function browserSessionStorage(): StorageAdapter;

/** Creates an in-memory adapter. Nothing it holds survives the page. */
export function memoryStorage(): StorageAdapter;

/**
 * Where `indexedDbStorage()` keeps its entries.
 */
export interface IndexedDbStorageOptions {
    /** Database name. Defaults to `'avenx-persistence'`. */
    name?: string;
    /** Object store name. Defaults to `'state'`. */
    store?: string;
    /** Database version, a positive integer. Defaults to `1`. Not the `version` of persisted state. */
    version?: number;
    /**
     * Called while the database is created or upgraded, after the object store
     * exists. Only work on `transaction` may be waited for here.
     */
    upgrade?: (db: IDBDatabase, oldVersion: number, newVersion: number, transaction: IDBTransaction) => void;
    /** How long to wait for other tabs to close an older version, in milliseconds. Defaults to `3000`. */
    blockedTimeout?: number;
}

/**
 * Creates an adapter over IndexedDB, falling back to memory where there is none.
 * The database is opened on first use.
 */
export function indexedDbStorage(options?: IndexedDbStorageOptions): AsyncStorageAdapter | StorageAdapter;

export default avenxPersistence;
