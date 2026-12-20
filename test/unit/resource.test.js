import assert from 'assert';
import { Resource } from '../../lib/core/reactive/Resource.js';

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
    pagehide({ type: 'pagehide', persisted: true });
    assert.strictEqual(resource._isTornDown, true);
    resource.teardown();
  } finally {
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
