/**
 * Running one storage procedure over synchronous and asynchronous adapters.
 *
 * A procedure that talks to storage is written once, as a generator that yields
 * whatever the adapter returned. {@link drive} continues it on the spot while
 * those are plain values, and only waits from the first promise on. A
 * synchronous adapter therefore never gives up the call stack: its state is
 * restored before the first render and its write has landed when `flush()`
 * returns, exactly as if the promise case did not exist.
 *
 * Operations that wait can overtake each other, so {@link locked} orders the
 * ones that touch the same entry.
 * @module @avenx/persistence/async
 */

/**
 * The scope of an operation that may touch any entry, such as an eviction.
 * @type {symbol}
 */
export const EVERY_ENTRY = Symbol('every entry');

/**
 * Operations each storage has not finished yet, in the order they were asked for.
 * @type {WeakMap<object, Set<{scope: string|symbol, done: Promise<void>}>>}
 */
const unfinished = new WeakMap();

/**
 * Adapters that have returned a promise.
 * @type {WeakSet<object>}
 */
const asyncStorages = new WeakSet();

/**
 * Reports whether a value is a promise or behaves like one.
 * @param {any} value - The value to test.
 * @returns {boolean} True when it has to be waited for.
 */
export function isThenable(value) {
  return (
    value !== null && (typeof value === 'object' || typeof value === 'function') && typeof value.then === 'function'
  );
}

/**
 * Remembers that an adapter is asynchronous. Nothing but a returned promise
 * shows it, so this is known from the first operation on, not from creation.
 * @param {object} storage - The storage adapter.
 * @returns {boolean} True when it was not known before.
 */
export function markAsync(storage) {
  const isNews = !asyncStorages.has(storage);
  asyncStorages.add(storage);
  return isNews;
}

/**
 * Reports whether an adapter is known to be asynchronous.
 * @param {object} storage - The storage adapter.
 * @returns {boolean} True once it has returned a promise.
 */
export function isAsyncStorage(storage) {
  return asyncStorages.has(storage);
}

/**
 * Calls a function with a value, now or once the value has arrived.
 * @param {any} value - A value or a promise.
 * @param {Function} fn - Receives the value.
 * @returns {any} What `fn` returned, or a promise for it.
 */
export function after(value, fn) {
  return isThenable(value) ? Promise.resolve(value).then(fn) : fn(value);
}

/**
 * Runs a generator to its end. Each yielded value is handed back in, a promise
 * once it has resolved; a rejection is thrown at the `yield`.
 * @param {Generator} steps - The procedure to run.
 * @returns {any} What it returned, or a promise for that if anything was waited for.
 */
export function drive(steps) {
  const resume = (method, input) => {
    let step = steps[method](input);
    while (!step.done) {
      if (isThenable(step.value)) {
        return Promise.resolve(step.value).then(
          (value) => resume('next', value),
          (error) => resume('throw', error),
        );
      }
      step = steps.next(step.value);
    }
    return step.value;
  };
  return resume('next');
}

/**
 * Runs a task once every earlier unfinished operation on the same scope is over.
 *
 * With nothing to wait for the task starts immediately, inside this call. That
 * is what lets a `pagehide` handler hand several entries to an asynchronous
 * store before the page is gone.
 *
 * A task must not wait for another `locked` call on the same storage: the inner
 * one could be queued behind an operation that is waiting for the outer one.
 * @param {object} storage - The storage adapter.
 * @param {string|symbol} scope - The full storage key, or {@link EVERY_ENTRY}.
 * @param {Function} task - The operation.
 * @returns {any} What the task returned, or a promise for it.
 */
export function locked(storage, scope, task) {
  const operations = unfinished.get(storage) || new Set();
  const ahead = [...operations]
    .filter((other) => scope === EVERY_ENTRY || other.scope === EVERY_ENTRY || other.scope === scope)
    .map((other) => other.done);

  const result = ahead.length > 0 ? Promise.all(ahead).then(task) : task();
  if (!isThenable(result)) {
    return result;
  }
  const operation = { scope, done: null };
  const release = () => {
    operations.delete(operation);
  };
  operation.done = Promise.resolve(result).then(release, release);
  operations.add(operation);
  unfinished.set(storage, operations);
  return result;
}
