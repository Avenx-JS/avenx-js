import assert from 'assert';
import { Resource, defaultRetryIf, parseRetryAfter } from '../../lib/core/reactive/Resource.js';
import { parseDeclarations } from '../../lib/compiler/parser/declarations.js';
import { assertDeclarationsWellFormed } from '../../lib/compiler/parser/validate/frontEnd.js';
import ExpressionParser from '../../lib/compiler/expressionParser.js';

function withFakeTimers(fn) {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  const timeouts = [];
  const intervals = new Set();
  let nextId = 1;

  globalThis.setTimeout = (cb, delay) => {
    const id = nextId++;
    timeouts.push({ id, cb, delay, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const entry = timeouts.find((t) => t.id === id);
    if (entry) entry.cleared = true;
  };
  globalThis.setInterval = (cb, delay) => {
    const entry = { cb, delay };
    intervals.add(entry);
    return entry;
  };
  globalThis.clearInterval = (entry) => {
    intervals.delete(entry);
  };

  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };

  return Promise.resolve()
    .then(() => fn({ timeouts, intervals, flushMicrotasks }))
    .finally(() => {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
      globalThis.setInterval = originalSetInterval;
      globalThis.clearInterval = originalClearInterval;
    });
}

async function testExponentialBackoffAndStatusTransitions() {
  await withFakeTimers(async ({ timeouts, flushMicrotasks }) => {
    const statuses = [];
    let calls = 0;
    const context = {
      update: () => statuses.push({ status: resource.status, attempt: resource.attempt, loading: resource.loading, retrying: resource.retrying }),
    };
    const resource = new Resource(
      'users',
      () => {
        calls++;
        if (calls < 3) return Promise.reject(Object.assign(new Error('503'), { status: 503 }));
        return Promise.resolve(['alice']);
      },
      context,
      { retry: { attempts: 3, backoff: 'exponential', initialDelay: 300, jitter: false } },
    );

    assert.strictEqual(resource.status, 'pending');
    assert.strictEqual(resource.attempt, 0);
    assert.strictEqual(resource.maxAttempts, 3);

    await flushMicrotasks();
    assert.strictEqual(calls, 1);
    assert.strictEqual(resource.status, 'retrying');
    assert.strictEqual(resource.loading, true);
    assert.strictEqual(resource.retrying, true);
    assert.strictEqual(resource.attempt, 1);
    // Suspense stays active during retries
    assert.throws(() => resource.read(), (p) => p === resource.promise);
    assert.strictEqual(timeouts.length, 1);
    assert.strictEqual(timeouts[0].delay, 300);

    timeouts[0].cb();
    await flushMicrotasks();
    assert.strictEqual(calls, 2);
    assert.strictEqual(resource.status, 'retrying');
    assert.strictEqual(resource.attempt, 2);
    assert.strictEqual(timeouts.length, 2);
    assert.strictEqual(timeouts[1].delay, 600);

    timeouts[1].cb();
    await resource.promise;
    assert.strictEqual(calls, 3);
    assert.strictEqual(resource.status, 'resolved');
    assert.strictEqual(resource.attempt, 0);
    assert.strictEqual(resource.retrying, false);
    assert.deepStrictEqual(resource.read(), ['alice']);
    assert.ok(statuses.some((s) => s.status === 'retrying' && s.attempt === 1));
    assert.ok(statuses.some((s) => s.status === 'retrying' && s.attempt === 2));
    resource.teardown();
  });
}

async function testJitterAndExhaustion() {
  await withFakeTimers(async ({ timeouts, flushMicrotasks }) => {
    let calls = 0;
    const resource = new Resource(
      'flaky',
      () => {
        calls++;
        return Promise.reject(new TypeError('Failed to fetch'));
      },
      { retry: { attempts: 2, backoff: 'exponential', initialDelay: 400, jitter: true, random: () => 0.5 } },
    );

    await flushMicrotasks();
    // Equal jitter with random=0.5 => 400 * (0.5 + 0.25) = 300
    assert.strictEqual(timeouts[0].delay, 300);
    timeouts[0].cb();
    await flushMicrotasks();
    // Second retry base=800 => 800 * 0.75 = 600
    assert.strictEqual(timeouts[1].delay, 600);
    timeouts[1].cb();
    await resource.promise;

    assert.strictEqual(calls, 3);
    assert.strictEqual(resource.status, 'rejected');
    assert.strictEqual(resource.attempt, 0);
    assert.throws(() => resource.read(), /Failed to fetch/);
    resource.teardown();
  });
}

async function testDefaultAndCustomRetryIf() {
  assert.strictEqual(defaultRetryIf(Object.assign(new Error('500'), { status: 500 })), true);
  assert.strictEqual(defaultRetryIf(Object.assign(new Error('503'), { status: 503 })), true);
  assert.strictEqual(defaultRetryIf(Object.assign(new Error('429'), { status: 429 })), true);
  assert.strictEqual(defaultRetryIf(Object.assign(new Error('408'), { status: 408 })), true);
  assert.strictEqual(defaultRetryIf(new TypeError('network down')), true);
  assert.strictEqual(defaultRetryIf(Object.assign(new Error('404'), { status: 404 })), false);
  assert.strictEqual(defaultRetryIf(Object.assign(new Error('401'), { status: 401 })), false);
  assert.strictEqual(defaultRetryIf(Object.assign(new Error('422'), { status: 422 })), false);
  assert.strictEqual(defaultRetryIf(Object.assign(new Error('aborted'), { name: 'AbortError' })), false);

  await withFakeTimers(async ({ timeouts, flushMicrotasks }) => {
    let calls = 0;
    const r404 = new Resource(
      'notFound',
      () => {
        calls++;
        return Promise.reject(Object.assign(new Error('Not Found'), { status: 404 }));
      },
      { retry: 3 },
    );
    await r404.promise;
    assert.strictEqual(calls, 1);
    assert.strictEqual(timeouts.length, 0);
    assert.strictEqual(r404.status, 'rejected');
    r404.teardown();

    // Custom retryIf can opt in to retrying custom errors
    let customCalls = 0;
    const rCustom = new Resource(
      'custom',
      () => {
        customCalls++;
        if (customCalls === 1) return Promise.reject(Object.assign(new Error('418'), { status: 418 }));
        return Promise.resolve('ok');
      },
      { retry: { attempts: 2, initialDelay: 50, jitter: false, retryIf: (e) => e.status === 418 } },
    );
    await flushMicrotasks();
    assert.strictEqual(timeouts.length, 1);
    timeouts[0].cb();
    await rCustom.promise;
    assert.strictEqual(customCalls, 2);
    assert.strictEqual(rCustom.value, 'ok');
    rCustom.teardown();
  });
}

async function testRetryAfterHeaderHonoured() {
  assert.strictEqual(parseRetryAfter({ headers: new Headers({ 'Retry-After': '2' }) }), 2000);
  assert.strictEqual(parseRetryAfter({ response: { headers: { 'retry-after': '5' } } }), 5000);
  const futureDate = new Date(Date.now() + 3000).toUTCString();
  const parsedDateDelay = parseRetryAfter({ headers: { 'Retry-After': futureDate } });
  assert.ok(parsedDateDelay >= 1500 && parsedDateDelay <= 4000, `Unexpected HTTP-date delay: ${parsedDateDelay}`);

  await withFakeTimers(async ({ timeouts, flushMicrotasks }) => {
    let calls = 0;
    const resource = new Resource(
      'rateLimited',
      () => {
        calls++;
        if (calls === 1) {
          return Promise.reject(
            Object.assign(new Error('429'), { status: 429, headers: new Headers({ 'Retry-After': '4' }) }),
          );
        }
        return Promise.resolve('recovered');
      },
      { retry: { attempts: 2, initialDelay: 100, jitter: false } },
    );
    await flushMicrotasks();
    assert.strictEqual(timeouts.length, 1);
    assert.strictEqual(timeouts[0].delay, 4000);
    timeouts[0].cb();
    await resource.promise;
    assert.strictEqual(resource.value, 'recovered');
    resource.teardown();
  });
}

async function testCancellationOnTeardownRefetchAndMutate() {
  await withFakeTimers(async ({ timeouts, flushMicrotasks }) => {
    let calls = 0;
    const rTeardown = new Resource(
      'unmount',
      () => {
        calls++;
        return Promise.reject(Object.assign(new Error('500'), { status: 500 }));
      },
      { retry: { attempts: 3, initialDelay: 500, jitter: false } },
    );
    await flushMicrotasks();
    assert.strictEqual(timeouts.length, 1);
    rTeardown.teardown();
    assert.strictEqual(timeouts[0].cleared, true);
    timeouts[0].cb();
    await flushMicrotasks();
    assert.strictEqual(calls, 1);

    // Superseding refetch cancels pending retry
    let refetchCalls = 0;
    const rRefetch = new Resource(
      'supersede',
      () => {
        refetchCalls++;
        if (refetchCalls === 1) return Promise.reject(Object.assign(new Error('503'), { status: 503 }));
        return Promise.resolve('fresh');
      },
      { retry: { attempts: 3, initialDelay: 500, jitter: false } },
    );
    await flushMicrotasks();
    const pendingTimer = timeouts.at(-1);
    const p = rRefetch.refetch();
    assert.strictEqual(pendingTimer.cleared, true);
    await p;
    assert.strictEqual(rRefetch.value, 'fresh');
    assert.strictEqual(refetchCalls, 2);
    rRefetch.teardown();

    // mutate() cancels pending retry and is never retried
    let mutCalls = 0;
    const rMut = new Resource(
      'optimistic',
      () => {
        mutCalls++;
        return Promise.reject(Object.assign(new Error('503'), { status: 503 }));
      },
      { retry: { attempts: 3, initialDelay: 500, jitter: false } },
    );
    await flushMicrotasks();
    const mutTimer = timeouts.at(-1);
    rMut.mutate('local-value');
    assert.strictEqual(mutTimer.cleared, true);
    assert.strictEqual(rMut.status, 'resolved');
    assert.strictEqual(rMut.value, 'local-value');
    assert.strictEqual(mutCalls, 1);
    rMut.teardown();
  });
}

async function testPollIntervalDoesNotOverlapActiveRetry() {
  await withFakeTimers(async ({ timeouts, intervals, flushMicrotasks }) => {
    let calls = 0;
    const resource = new Resource(
      'polled',
      () => {
        calls++;
        if (calls === 1) return Promise.reject(Object.assign(new Error('503'), { status: 503 }));
        return Promise.resolve(`v${calls}`);
      },
      { pollInterval: 100, retry: { attempts: 2, initialDelay: 200, jitter: false } },
    );
    await flushMicrotasks();
    assert.strictEqual(resource.status, 'retrying');
    assert.strictEqual(calls, 1);

    // Polling tick fires while retrying -> must be skipped
    const pollEntry = [...intervals][0];
    pollEntry.cb();
    await flushMicrotasks();
    assert.strictEqual(calls, 1);
    assert.strictEqual(resource.status, 'retrying');

    // Retry fires and succeeds
    timeouts[0].cb();
    await resource.promise;
    assert.strictEqual(calls, 2);
    assert.strictEqual(resource.value, 'v2');

    // Next poll tick resumes normally after settlement
    pollEntry.cb();
    await resource.promise;
    assert.strictEqual(calls, 3);
    assert.strictEqual(resource.value, 'v3');
    resource.teardown();
  });
}

function testCompilerParsingAndDiagnostics() {
  const parser = new ExpressionParser();
  const validNumeric = `<resource name="users" retry="3">fetch('/api/users')</resource>`;
  assert.deepStrictEqual(parser.parseResources(validNumeric), {
    users: { handler: "return fetch('/api/users');", retry: 3 },
  });
  assert.doesNotThrow(() => assertDeclarationsWellFormed(validNumeric, 'Test.component.js', 'Test'));

  const validJson = `<resource name="users" retry='{"attempts":2,"backoff":"linear","initialDelay":100}' handler="this.load" />`;
  assert.deepStrictEqual(parser.parseResources(validJson), {
    users: { handler: 'this.load', retry: { attempts: 2, backoff: 'linear', initialDelay: 100 } },
  });
  assert.doesNotThrow(() => assertDeclarationsWellFormed(validJson, 'Test.component.js', 'Test'));

  const noRetry = `<resource name="users" handler="this.load" />`;
  assert.strictEqual(parser.parseResources(noRetry).users, 'this.load');

  for (const bad of [
    `<resource name="users" retry="-1" handler="this.load" />`,
    `<resource name="users" retry="1.5" handler="this.load" />`,
    `<resource name="users" retry="abc" handler="this.load" />`,
    `<resource name="users" retry="" handler="this.load" />`,
    `<resource name="users" retry='{"attempts":2,"backoff":"cubic"}' handler="this.load" />`,
  ]) {
    const decls = parseDeclarations(bad);
    assert.strictEqual(decls.refused.length, 1, `Expected refused for: ${bad}`);
    assert.throws(
      () => assertDeclarationsWellFormed(bad, 'Bad.component.js', 'Bad'),
      (err) => err.code === 'AVX_C35' && /retry/i.test(err.message),
    );
  }
}

async function run() {
  await testExponentialBackoffAndStatusTransitions();
  await testJitterAndExhaustion();
  await testDefaultAndCustomRetryIf();
  await testRetryAfterHeaderHonoured();
  await testCancellationOnTeardownRefetchAndMutate();
  await testPollIntervalDoesNotOverlapActiveRetry();
  testCompilerParsingAndDiagnostics();
  console.log('All resource retry tests passed.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
