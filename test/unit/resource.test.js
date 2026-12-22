import assert from 'assert';
import { Resource } from '../../lib/core/reactive/Resource.js';
import { StateFactory } from '../../lib/core/reactive/createState.js';

async function testCancelledBeforeUnloadKeepsResourceAlive() {
  const originalWindow = globalThis.window;
  const listeners = new Map();
  globalThis.window = {
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type) => listeners.delete(type),
  };
  try {
    let updates = 0;
    const context = { update: () => { updates++; } };
    const resource = new Resource('unloadTest', () => Promise.resolve('alive'), context);
    const pollCalls = [];
    resource.pollInterval = 10;
    resource.pollTimer = setInterval(() => pollCalls.push(true), 10);
    // A cancelled beforeunload never tears down the live resource.
    assert.strictEqual(listeners.has('beforeunload'), false);
    const inFlight = resource.refetch();
    assert.strictEqual(resource.status, 'pending');
    assert.throws(() => resource.read(), (promise) => promise === resource.promise);
    await inFlight;
    await new Promise((resolve) => setTimeout(resolve, 15));
    await resource.refetch();
    assert.strictEqual(resource.value, 'alive');
    assert.strictEqual(updates, 2);
    assert.ok(pollCalls.length > 0);
    const pagehide = listeners.get('pagehide');
    assert.ok(pagehide);
    pagehide({ type: 'pagehide', persisted: false });
    assert.strictEqual(resource._isTornDown, true);
    assert.strictEqual(listeners.has('pagehide'), false);
    assert.strictEqual(listeners.has('pageshow'), false);
    resource.teardown();
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
}

async function testBackForwardCacheRestoresResources() {
  const originalWindow = globalThis.window;
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  const BrowserEventTarget = originalWindow?.EventTarget ?? globalThis.EventTarget;
  const browser = new BrowserEventTarget();
  const timers = new Set();
  const state = new StateFactory().create({ query: 'initial' });
  const signals = [];
  const updates = [];
  let resolveInitial;
  let resource;

  const dispatch = (type, persisted) => {
    browser.dispatchEvent(Object.assign(new Event(type), { persisted }));
  };

  globalThis.window = browser;
  globalThis.setInterval = (callback) => {
    timers.add(callback);
    return callback;
  };
  globalThis.clearInterval = (callback) => { timers.delete(callback); };

  try {
    resource = new Resource('cached', (signal) => {
      signals.push(signal);
      const query = state.query;
      if (signals.length === 1) {
        return new Promise((resolve) => { resolveInitial = resolve; });
      }
      return Promise.resolve(query);
    }, { update: () => updates.push(resource.value) }, { pollInterval: 50 });

    assert.strictEqual(timers.size, 1);
    dispatch('pagehide', true);
    assert.strictEqual(resource._isTornDown, false);
    assert.strictEqual(signals[0].aborted, true);
    assert.strictEqual(timers.size, 0);
    resolveInitial('stale');
    await resource.promise;
    assert.deepStrictEqual(updates, []);

    state.query = 'cached change';
    dispatch('pageshow', false);
    assert.strictEqual(signals.length, 1);
    dispatch('pageshow', true);
    await resource.promise;
    assert.strictEqual(signals.length, 2);
    assert.deepStrictEqual(updates, ['cached change']);
    assert.strictEqual(timers.size, 1);

    dispatch('pageshow', true);
    assert.strictEqual(signals.length, 2);
    assert.strictEqual(timers.size, 1);
    [...timers][0]();
    await resource.promise;
    assert.strictEqual(signals.length, 3);

    state.query = 'restored change';
    await resource.promise;
    assert.strictEqual(signals.length, 4);
    assert.strictEqual(updates.at(-1), 'restored change');
    await resource.refetch();
    assert.strictEqual(signals.length, 5);
    assert.strictEqual(updates.length, 4);

    dispatch('pagehide', true);
    resource.teardown(); // Component unmount while the document is cached.
    dispatch('pageshow', true);
    state.query = 'unmounted';
    assert.strictEqual(signals.length, 5);
    assert.strictEqual(timers.size, 0);

    resource = new Resource('sync', () => state.query);
    dispatch('pagehide', true);
    state.query = 'changed in cache';
    dispatch('pageshow', true);
    assert.strictEqual(resource.value, 'changed in cache');

    state.query = 'unmounted'; // The same value the watcher saw before caching.
    assert.strictEqual(resource.value, 'unmounted');
  } finally {
    resource?.teardown();
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
}

async function testOutOfOrderRaceCondition() {
  console.log('🧪 Testing Resource out-of-order race condition guard...');
  let resolveFirst;
  let resolveSecond;
  let callCount = 0;

  const handler = () => {
    callCount++;
    if (callCount === 1) {
      return new Promise((res) => { resolveFirst = res; });
    }
    return new Promise((res) => { resolveSecond = res; });
  };

  const resource = new Resource('testResource', handler, {});
  resource.refetch();

  resolveSecond('latest-result');
  await Promise.resolve();

  assert.strictEqual(resource.status, 'resolved');
  assert.strictEqual(resource.value, 'latest-result');

  resolveFirst('stale-first-result');
  await Promise.resolve();

  assert.strictEqual(resource.value, 'latest-result');
  console.log('  ✅ Race condition guard passed!');
}

function testAbortSignal() {
  console.log('🧪 Testing AbortController signal support...');
  const signals = [];
  const handler = (signal) => {
    signals.push(signal);
    return new Promise(() => {});
  };

  const resource = new Resource('abortTest', handler, {});
  assert.strictEqual(signals.length, 1);
  assert.strictEqual(signals[0].aborted, false);

  resource.refetch();
  assert.strictEqual(signals.length, 2);
  assert.strictEqual(signals[0].aborted, true);
  assert.strictEqual(signals[1].aborted, false);
  console.log('  ✅ AbortSignal propagation passed!');
}

function testMutateAPI() {
  console.log('🧪 Testing Resource.mutate() API...');
  let callCount = 0;
  const handler = () => {
    callCount++;
    return 'initial';
  };

  let updateCalled = false;
  const mockContext = {
    renderWatcher: { dirty: false },
    update: () => { updateCalled = true; },
  };

  const resource = new Resource('mutateTest', handler, mockContext);
  const countBefore = callCount;

  resource.mutate('optimistic-value');

  assert.strictEqual(resource.value, 'optimistic-value');
  assert.strictEqual(resource.status, 'resolved');
  assert.strictEqual(resource.loading, false);
  assert.strictEqual(callCount, countBefore);
  assert.strictEqual(mockContext.renderWatcher.dirty, true);
  assert.strictEqual(updateCalled, true);
  console.log('  ✅ mutate() API passed!');
}

async function testNonThrowingAccessors() {
  console.log('🧪 Testing non-throwing status accessors...');
  let rejectPromise;
  const handler = () => new Promise((_, rej) => { rejectPromise = rej; });

  const resource = new Resource('statusTest', handler, {});

  assert.strictEqual(resource.loading, true);
  assert.strictEqual(resource.status, 'pending');
  assert.strictEqual(resource.error, undefined);

  const testError = new Error('network failed');
  rejectPromise(testError);
  await Promise.resolve();

  assert.strictEqual(resource.loading, false);
  assert.strictEqual(resource.status, 'rejected');
  assert.strictEqual(resource.error, testError);
  console.log('  ✅ Non-throwing accessors passed!');
}

async function testTeardown() {
  console.log('🧪 Testing Resource teardown...');
  let resolvePromise;
  const handler = () => new Promise((res) => { resolvePromise = res; });

  const resource = new Resource('teardownTest', handler, {});
  resource.teardown();

  resolvePromise('resolved-after-teardown');
  await Promise.resolve();

  assert.strictEqual(resource.status, 'pending');
  assert.strictEqual(resource.value, undefined);
  console.log('  ✅ Teardown cleanup passed!');
}

async function testSynchronousThrow() {
  const failure = new Error('No user selected');
  let poll;
  const original = globalThis.setInterval;
  let resource;
  try {
    globalThis.setInterval = (callback) => { poll = callback; };
    resource = new Resource('user', () => { throw failure; }, null, { pollInterval: 50 });
  } finally {
    globalThis.setInterval = original;
  }

  try {
    for (const trigger of [() => {}, () => resource.refetch(), () => poll()]) {
      trigger();
      await resource.promise;
      assert.strictEqual(resource.status, 'rejected');
      assert.strictEqual(resource.error, failure);
      assert.throws(() => resource.read(), (error) => error === failure);
      resource.mutate('recovered');
    }
  } finally {
    resource.teardown();
  }
}

async function runTests() {
  try {
    await testCancelledBeforeUnloadKeepsResourceAlive();
    await testBackForwardCacheRestoresResources();
    await testOutOfOrderRaceCondition();
    testAbortSignal();
    testMutateAPI();
    await testNonThrowingAccessors();
    await testSynchronousThrow();
    await testTeardown();
    console.log('✅ All Resource tests passed successfully!');
  } catch (error) {
    console.error('❌ Resource tests failed!');
    console.error(error);
    process.exit(1);
  }
}

runTests();
