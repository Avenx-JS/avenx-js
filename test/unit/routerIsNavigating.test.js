import assert from 'assert';
import 'avenx-core/runtime/router';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { AvenxRouter } from '../../lib/core/runtime/AvenxRouter.js';
import { watchEffect } from '../../lib/core/reactive/watcher.js';
import { nextTick } from '../../lib/core/reactive/scheduler.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { setupDOMMock, teardownDOMMock } from '../helpers/dom-mock.js';

/**
 * @file routerIsNavigating.test.js
 * @description `router.isNavigating` and `router.pendingRoute`: true from the
 * start of a navigation until it settles, whichever way it settles.
 */

/** @param {number} [ms] - Milliseconds to wait. */
const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A promise with its resolver, so a test decides when a guard settles.
 * @returns {{ promise: Promise<any>, resolve: Function }}
 */
function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * Starts a memory-mode router on `#/` and records every change of the flag.
 * @param {object} routes - Routes besides `/`.
 * @param {object} [options] - Router options.
 * @param {object} [app] - App stub.
 */
async function start(routes, options = {}, app = { mountPage() {} }) {
  const router = new AvenxRouter(app, { '/': 'Home', ...routes }, { mode: 'memory', ...options });
  router.navigate('#/');
  await wait();
  const seen = [];
  const stop = watchEffect(() => seen.push(router.isNavigating), { flush: 'sync' });
  return {
    router,
    seen,
    end() {
      if (typeof stop === 'function') stop();
      else stop.teardown();
      router.destroy();
    },
  };
}

/** @param {AvenxRouter} router - The router expected to be idle. */
function assertIdle(router) {
  assert.strictEqual(router.isNavigating, false);
  assert.strictEqual(router.pendingRoute, null);
}

console.log('🧪 Testing router.isNavigating and router.pendingRoute...');

const { error, warn } = logger;
logger.error = () => {};
logger.warn = () => {};

try {
  // Completed: true while a guard runs, names the target, cleared before afterEach.
  {
    const gate = deferred();
    const { router, seen, end } = await start({
      '/user/:id': { page: 'User', meta: { title: 'User' }, guards: [() => gate.promise] },
    });
    assertIdle(router);
    let duringAfterEach = null;
    router.afterEach(() => (duringAfterEach = router.isNavigating));

    router.navigate('#/user/7?tab=posts');
    assert.strictEqual(router.isNavigating, true);
    assert.strictEqual(router.pendingRoute.hash, '#/user/7?tab=posts');
    assert.strictEqual(router.pendingRoute.page, 'User');
    assert.strictEqual(router.pendingRoute.params.id, '7');
    assert.strictEqual(router.pendingRoute.query.tab, 'posts');
    assert.strictEqual(router.pendingRoute.meta.title, 'User');
    assert.strictEqual(router.currentRoute.page, 'Home', 'the current route has not changed yet');

    gate.resolve(true);
    await wait();
    assertIdle(router);
    assert.strictEqual(duringAfterEach, false);
    assert.deepStrictEqual(seen, [false, true, false]);
    end();
    console.log('  ✅ a completed navigation');
  }

  // Cancelled, in each form a guard can refuse with.
  for (const verdict of [false, { cancel: true }, { cancel: true, silent: true }]) {
    const { router, seen, end } = await start({ '/no': { page: 'No', guards: [async () => verdict] } });
    router.navigate('#/no');
    assert.strictEqual(router.isNavigating, true);
    await wait();
    assertIdle(router);
    assert.strictEqual(router.currentRoute.page, 'Home');
    assert.deepStrictEqual(seen, [false, true, false]);
    end();
  }
  console.log('  ✅ a cancelled navigation');

  // Redirected: a route-level redirect, then a guard redirect, without a flicker.
  {
    const { router, seen, end } = await start({
      '/old': { redirect: async () => '#/private' },
      '/private': { page: 'Private', guards: [async () => '#/login'] },
      '/login': 'Login',
    });
    const pending = [];
    const stop = watchEffect(() => pending.push(router.pendingRoute && router.pendingRoute.hash), { flush: 'sync' });
    router.navigate('#/old');
    await wait(10);
    assertIdle(router);
    assert.strictEqual(router.currentRoute.page, 'Login');
    assert.ok(!seen.slice(1, -1).includes(false), `the flag must stay true across the chain, saw ${seen}`);
    assert.strictEqual(seen.at(-1), false);
    assert.deepStrictEqual(
      pending.filter((hash, i) => hash !== pending[i - 1]),
      [null, '#/old', '#/private', '#/login', null],
    );
    if (typeof stop === 'function') stop();
    end();
    console.log('  ✅ a redirect chain');
  }

  // Redirects that go nowhere.
  for (const routes of [
    { '/go': { redirect: () => '' } },
    { '/go': { redirect: () => Promise.reject(new Error('lookup failed')) } },
    { '/go': { redirect: '#/back' }, '/back': { redirect: '#/go' } },
    { '/go': { page: 'Go', guards: [() => '#/back'] }, '/back': { page: 'Back', guards: [() => '#/go'] } },
    { '/go': { redirect: '#/nowhere' } },
  ]) {
    const { router, end } = await start(routes);
    router.navigate('#/go');
    assert.strictEqual(router.isNavigating, true);
    await wait(10);
    assertIdle(router);
    end();
  }
  console.log('  ✅ a redirect that fails, loops or leads to no route');

  // Superseded: the first navigation settling must not clear the second's flag.
  {
    const first = deferred();
    const second = deferred();
    const { router, seen, end } = await start({
      '/first': { page: 'First', guards: [() => first.promise] },
      '/second': { page: 'Second', guards: [() => second.promise] },
    });
    router.navigate('#/first');
    await wait();
    router.navigate('#/second');
    for (const settle of [() => first.resolve(false), () => {}]) {
      settle();
      await wait();
      assert.strictEqual(router.isNavigating, true);
      assert.strictEqual(router.pendingRoute.page, 'Second');
    }
    second.resolve(true);
    await wait();
    assertIdle(router);
    assert.ok(!seen.slice(1, -1).includes(false), `the flag must not drop in between, saw ${seen}`);
    end();
    console.log('  ✅ a superseded navigation');
  }

  // Superseded by a hash that no route of this router matches.
  {
    const gate = deferred();
    const { router, end } = await start({ '/slow': { page: 'Slow', guards: [() => gate.promise] } });
    router.navigate('#/slow');
    router.navigate('#/unknown');
    assertIdle(router);
    gate.resolve(true);
    await wait();
    assertIdle(router);
    end();
    console.log('  ✅ a navigation left for an unknown hash');
  }

  // Failed: a lazy page that does not load, a throwing mount, a guard timeout.
  {
    const lazy = {
      pages: new Map([['Lazy', () => {}]]),
      isPageLoader: (name) => name === 'Lazy',
      resolvePage: () => Promise.reject(new Error('chunk failed')),
      mountPage() {},
    };
    const throwing = {
      mountPage(name) {
        if (name === 'Lazy') throw new Error('mount failed');
      },
    };
    for (const app of [lazy, throwing]) {
      const { router, seen, end } = await start({ '/lazy': 'Lazy' }, { loadingDelay: 1000 }, app);
      router.navigate('#/lazy');
      assert.strictEqual(router.isNavigating, true);
      await wait(10);
      assertIdle(router);
      assert.strictEqual(seen.at(-1), false);
      end();
    }

    for (const guardTimeoutRedirect of [undefined, '#/late', '#/stuck']) {
      const { router, end } = await start(
        { '/stuck': { page: 'Stuck', guards: [() => new Promise(() => {})] }, '/late': 'Late' },
        { guardTimeout: 10, guardTimeoutRedirect },
      );
      router.navigate('#/stuck');
      assert.strictEqual(router.isNavigating, true);
      if (guardTimeoutRedirect === '#/stuck') {
        // The redirect points at the route that timed out, so it is not a new navigation.
        router.delegate.setHash = () => {};
      }
      await wait(60);
      assertIdle(router);
      end();
    }
    console.log('  ✅ a failed navigation');
  }

  // Destroyed while pending.
  {
    const { router, end } = await start({ '/stuck': { page: 'Stuck', guards: [() => new Promise(() => {})] } });
    router.navigate('#/stuck');
    end();
    assertIdle(router);
    console.log('  ✅ a destroyed router');
  }

  // Each router has its own state.
  {
    const gate = deferred();
    const one = await start({ '/slow': { page: 'Slow', guards: [() => gate.promise] } });
    const two = await start({ '/slow': 'Slow' });
    one.router.navigate('#/slow');
    assert.strictEqual(one.router.isNavigating, true);
    assertIdle(two.router);
    gate.resolve(true);
    await wait();
    one.end();
    two.end();
    console.log('  ✅ two routers');
  }
} finally {
  logger.error = error;
  logger.warn = warn;
}

// A component outside the routed page can follow the state.
setupDOMMock();
try {
  const gate = deferred();
  const app = new AvenxApp({ target: '#app' });
  app.mountPage = () => {};
  const router = app.initRouter(
    { '/': 'Home', '/slow': { page: 'Slow', guards: [() => gate.promise] } },
    { mode: 'memory' },
  );
  await wait();
  const bar = new AvenxComponent({}, {}, {}, '<p></p>', {}, new Map(), {}, {}, {});
  bar.$app = app;
  const shown = [];
  watchEffect(() => shown.push(bar.$router.isNavigating ? `Loading ${bar.$router.pendingRoute.page}` : 'idle'));
  router.navigate('#/slow');
  await nextTick();
  gate.resolve(true);
  await wait();
  await nextTick();
  assert.deepStrictEqual(shown, ['idle', 'Loading Slow', 'idle']);
  router.destroy();
  console.log('  ✅ a component that reads $router.isNavigating');
} finally {
  teardownDOMMock();
}

console.log('✅ router.isNavigating tests passed!');
