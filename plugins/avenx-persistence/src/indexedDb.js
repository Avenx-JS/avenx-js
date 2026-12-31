/**
 * A storage adapter over IndexedDB.
 *
 * One database with one object store, whose keys are the storage keys and
 * whose values are the stored strings. What makes it more than three requests
 * is that a database has a version shared by every open tab, and connections
 * that end without being asked to.
 *
 * Nothing else in the plugin imports this module, so a bundler leaves it out
 * of an application that does not use it.
 * @module @avenx/persistence/indexedDb
 */

import { configError, warnOnce } from './diagnostics.js';
import { fallbackStorage } from './storage.js';

/**
 * Checks the options of {@link indexedDbStorage}.
 * @param {object} options - The options, with defaults applied.
 */
function checkOptions(options) {
  const { name, store, version, upgrade, blockedTimeout } = options;
  for (const [option, value] of Object.entries({ name, store })) {
    if (typeof value !== 'string' || value.length === 0) {
      throw configError(`indexedDbStorage() received a "${option}" that is not a non-empty string.`);
    }
  }
  if (!Number.isInteger(version) || version < 1) {
    throw configError('indexedDbStorage() received a "version" that is not a positive integer.');
  }
  if (upgrade !== undefined && typeof upgrade !== 'function') {
    throw configError('indexedDbStorage() received an "upgrade" that is not a function.');
  }
  if (typeof blockedTimeout !== 'number' || !Number.isFinite(blockedTimeout) || blockedTimeout < 0) {
    throw configError('indexedDbStorage() received a "blockedTimeout" that is not a non-negative finite number.');
  }
}

/**
 * Opens the database, creating or upgrading it first when that is needed.
 * @param {IDBFactory} factory - The browser's `indexedDB`.
 * @param {object} options - The checked options.
 * @returns {Promise<IDBDatabase>} The open connection.
 */
function openDatabase(factory, options) {
  const { name, store, version, upgrade, blockedTimeout } = options;
  return new Promise((resolve, reject) => {
    const request = factory.open(name, version);
    let blockedTimer = null;
    let gaveUp = false;
    let upgradeError = null;

    request.onupgradeneeded = (event) => {
      // No longer blocked, and an upgrade may take as long as it needs.
      clearTimeout(blockedTimer);
      const db = request.result;
      try {
        // Also reached from an older version that already has the store, which
        // then keeps its entries.
        if (!db.objectStoreNames.contains(store)) {
          db.createObjectStore(store);
        }
        if (upgrade) {
          upgrade(db, event.oldVersion, version, request.transaction);
        }
      } catch (error) {
        // Aborting undoes the whole upgrade and leaves the old version in
        // place. It also fails the request, with an error that says only that.
        upgradeError = error;
        request.transaction.abort();
      }
    };

    // Another tab has an older version open. One running this adapter closes it
    // when told to, so waiting a moment is usually enough. One that does not
    // may stay open for days, and restoring cannot wait for that.
    request.onblocked = () => {
      blockedTimer = setTimeout(() => {
        gaveUp = true;
        reject(new Error(`the upgrade of IndexedDB database "${name}" is blocked by another open tab`));
      }, blockedTimeout);
    };

    request.onerror = (event) => {
      clearTimeout(blockedTimer);
      // Otherwise it bubbles on, and Firefox reports it as uncaught.
      if (event && typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      reject(upgradeError || request.error || new Error(`IndexedDB database "${name}" could not be opened`));
    };

    request.onsuccess = () => {
      clearTimeout(blockedTimer);
      const db = request.result;
      if (gaveUp) {
        // Nobody is waiting any more, and a forgotten connection would block others.
        db.close();
      } else if (!db.objectStoreNames.contains(store)) {
        db.close();
        reject(
          new Error(
            `IndexedDB database "${name}" has no object store "${store}"; raise "version" so that it can be created`,
          ),
        );
      } else {
        resolve(db);
      }
    };
  });
}

/**
 * Creates a storage adapter over IndexedDB, for state that outgrows the few
 * megabytes of Web Storage. Its methods return promises.
 *
 * The database is opened on first use, and again after a failure or after the
 * connection ended. When a newer version of the application upgrades it from
 * another tab, this one closes its connection so as not to block that. Its own
 * operations then fail with a `VersionError`, since old code cannot use the new
 * database, and are reported like any other failure until the page is reloaded.
 * @param {object} [options] - Where to keep the entries.
 * @param {string} [options.name] - Database name. Defaults to 'avenx-persistence'.
 * @param {string} [options.store] - Object store name. Defaults to 'state'.
 * @param {number} [options.version] - Database version. Raise it to run `upgrade`. Defaults to 1.
 * @param {Function} [options.upgrade] - Called with (db, oldVersion, newVersion, transaction) during an upgrade.
 * @param {number} [options.blockedTimeout] - How long to wait for other tabs to close an older version, in ms.
 * @returns {object} The storage adapter.
 */
export function indexedDbStorage(options = {}) {
  const settings = { name: 'avenx-persistence', store: 'state', version: 1, blockedTimeout: 3000, ...options };
  checkOptions(settings);

  let factory = null;
  try {
    factory = globalThis.indexedDB;
  } catch {
    // Reading the property itself throws when the browser blocks storage.
  }
  if (!factory) {
    warnOnce(
      'indexedDB is unavailable in this environment; falling back to in-memory storage (state will not survive a reload)',
    );
    return fallbackStorage();
  }

  /** @type {Promise<IDBDatabase>|null} */
  let connection = null;

  /**
   * Returns the open connection, opening one when there is none.
   * @returns {Promise<IDBDatabase>} The connection.
   */
  const connect = () => {
    if (connection) {
      return connection;
    }
    const opening = openDatabase(factory, settings).then(
      (db) => {
        // Told to make way for a new version or a deletion, or closed by the
        // browser. Either way this connection is over.
        db.onversionchange = () => {
          db.close();
          forget();
        };
        db.onclose = forget;
        return db;
      },
      (error) => {
        forget();
        throw error;
      },
    );
    const forget = () => {
      if (connection === opening) {
        connection = null;
      }
    };
    connection = opening;
    return opening;
  };

  /**
   * Starts a transaction, on a new connection if the browser lost the old one
   * without saying so.
   * @param {string} mode - 'readonly' or 'readwrite'.
   * @returns {Promise<IDBTransaction>} The transaction.
   */
  const begin = async (mode) => {
    const db = await connect();
    try {
      return db.transaction(settings.store, mode);
    } catch (error) {
      if (!error || error.name !== 'InvalidStateError') {
        throw error;
      }
      connection = null;
      return (await connect()).transaction(settings.store, mode);
    }
  };

  /**
   * Runs one request in a transaction of its own.
   * @param {string} mode - 'readonly' or 'readwrite'.
   * @param {Function} operation - Receives the object store and returns the request.
   * @returns {Promise<any>} The request's result, once the transaction is complete.
   */
  const run = async (mode, operation) => {
    const transaction = await begin(mode);
    return new Promise((resolve, reject) => {
      const request = operation(transaction.objectStore(settings.store));
      // Not the request's own success: a quota is only checked when the
      // transaction commits, which can still fail after that.
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => {
        reject(transaction.error || request.error || new Error('the IndexedDB transaction was aborted'));
      };
      // Committing now instead of after the request's events gives a write
      // started while the page is closing a better chance. Safari got this late.
      if (typeof transaction.commit === 'function') {
        transaction.commit();
      }
    });
  };

  return {
    /**
     * @param {string} key - The entry to read.
     * @returns {Promise<string|null>} The stored value, or null when absent.
     */
    async getItem(key) {
      const value = await run('readonly', (store) => store.get(key));
      return value === undefined ? null : value;
    },
    /**
     * @param {string} key - The entry to write.
     * @param {string} value - The value to store.
     */
    async setItem(key, value) {
      await run('readwrite', (store) => store.put(value, key));
    },
    /**
     * @param {string} key - The entry to remove.
     */
    async removeItem(key) {
      await run('readwrite', (store) => store.delete(key));
    },
  };
}
