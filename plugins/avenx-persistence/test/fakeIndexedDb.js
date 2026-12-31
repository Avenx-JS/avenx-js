/**
 * A small stand-in for IndexedDB, with the parts `indexedDbStorage()` relies on.
 *
 * It follows the specification where that adapter depends on it: open requests
 * of one database run one after another, open connections are told about a new
 * version and block it until they close, a transaction applies all of its
 * writes or none, and a quota is checked when it commits. It is not a browser,
 * and passing against it says nothing about one engine's own behaviour.
 * @module plugins/avenx-persistence/test/fakeIndexedDb
 */

import { quotaError } from './helpers.js';

/**
 * Builds an error with a DOMException name.
 * @param {string} name - The name.
 * @param {string} [message] - The message.
 * @returns {Error} The error.
 */
function domError(name, message = name) {
  const error = new Error(message);
  error.name = name;
  return error;
}

/**
 * Runs a callback as a task of its own, as the browser delivers events.
 * @param {Function} fn - The callback.
 */
function task(fn) {
  setImmediate(fn);
}

/**
 * Lists store names the way a DOMStringList does.
 * @param {Map<string, Map>} stores - The object stores.
 * @returns {{contains: Function}} The list.
 */
function names(stores) {
  return { contains: (name) => stores.has(name) };
}

/**
 * Creates a fake `indexedDB`.
 * @returns {object} The factory, with `databases`, `opened` counting open
 *   requests, `limit` for the quota in characters, and `failNextOpen`.
 */
export function fakeIndexedDb() {
  const fake = {
    databases: new Map(),
    opened: 0,
    limit: Infinity,
    failNextOpen: null,
    open(name, version) {
      fake.opened++;
      const request = { result: undefined, error: null };
      const database = databaseNamed(name);
      database.requests.push({ request, version });
      if (database.requests.length === 1) task(() => serve(database));
      return request;
    },
  };

  /**
   * @param {string} name - The database name.
   * @returns {object} Its record, created on demand at version 0.
   */
  function databaseNamed(name) {
    if (!fake.databases.has(name)) {
      fake.databases.set(name, { version: 0, stores: new Map(), connections: new Set(), requests: [], retry: null });
    }
    return fake.databases.get(name);
  }

  /**
   * Finishes the open request at the head of the queue and serves the next one.
   * @param {object} database - The database record.
   * @param {Function} deliver - Fires the event.
   */
  function finish(database, deliver) {
    database.requests.shift();
    deliver();
    if (database.requests.length > 0) task(() => serve(database));
  }

  /**
   * Serves the open request at the head of the queue.
   * @param {object} database - The database record.
   */
  function serve(database) {
    const { request, version } = database.requests[0];
    const fail = (error) =>
      finish(database, () => {
        request.result = undefined;
        request.error = error;
        request.onerror?.({ preventDefault() {} });
      });
    if (fake.failNextOpen) {
      const error = fake.failNextOpen;
      fake.failNextOpen = null;
      fail(error);
      return;
    }
    if (version < database.version) {
      fail(domError('VersionError', 'The requested version is less than the existing version.'));
      return;
    }
    if (version === database.version) {
      request.result = connect(database);
      finish(database, () => request.onsuccess?.({}));
      return;
    }

    const upgrade = () => {
      const before = { version: database.version, stores: new Map(database.stores) };
      let aborted = false;
      const db = connect(database);
      db.createObjectStore = (store) => database.stores.set(store, new Map());
      request.result = db;
      request.transaction = {
        abort: () => {
          aborted = true;
        },
        objectStore: (store) => objectStore(database.stores.get(store)),
      };
      database.version = version;
      request.onupgradeneeded?.({ oldVersion: before.version, newVersion: version });
      task(() => {
        if (aborted) {
          Object.assign(database, before);
          database.connections.delete(db);
          fail(domError('AbortError'));
          return;
        }
        finish(database, () => request.onsuccess?.({}));
      });
    };

    for (const db of [...database.connections]) db.onversionchange?.({});
    if (database.connections.size === 0) {
      upgrade();
      return;
    }
    // Continued by the close() of the last connection.
    database.retry = upgrade;
    request.onblocked?.({});
  }

  /**
   * @param {Map} entries - The entries to work on.
   * @returns {object} The object store.
   */
  function objectStore(entries) {
    return {
      get: (key) => ({ result: entries.get(key), error: null }),
      put: (value, key) => {
        entries.set(key, value);
        return { result: key, error: null };
      },
      delete: (key) => {
        entries.delete(key);
        return { result: undefined, error: null };
      },
    };
  }

  /**
   * Opens a connection.
   * @param {object} database - The database record.
   * @returns {object} The connection.
   */
  function connect(database) {
    let closed = false;
    const db = {
      objectStoreNames: names(database.stores),
      close() {
        closed = true;
        database.connections.delete(db);
        if (database.connections.size === 0 && database.retry) {
          const retry = database.retry;
          database.retry = null;
          task(retry);
        }
      },
      transaction(store, mode) {
        if (closed) throw domError('InvalidStateError', 'The database connection is closing.');
        if (!database.stores.has(store)) throw domError('NotFoundError');
        const requests = [];
        const later =
          (method) =>
            (...args) => {
              const request = { result: undefined, error: null };
              requests.push(() => Object.assign(request, objectStore(draft)[method](...args)));
              return request;
            };
        let draft = null;
        const transaction = {
          error: null,
          objectStore: () => ({ get: later('get'), put: later('put'), delete: later('delete') }),
          commit() {},
        };
        task(() => {
          // Read now, not when it was started: transactions run one after another.
          draft = new Map(database.stores.get(store));
          for (const run of requests) run();
          const size = [...draft].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
          if (mode === 'readwrite' && size > fake.limit) {
            transaction.error = quotaError();
            transaction.onabort?.({});
            return;
          }
          if (mode === 'readwrite') database.stores.set(store, draft);
          transaction.oncomplete?.({});
        });
        return transaction;
      },
    };
    database.connections.add(db);
    return db;
  }

  return fake;
}
