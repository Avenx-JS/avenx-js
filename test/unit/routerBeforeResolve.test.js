import assert from 'assert';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { AvenxGuard } from '../../lib/core/runtime/AvenxGuard.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { setupDOMMock, teardownDOMMock } from '../helpers/dom-mock.js';

class PageHome extends AvenxPage {
  render() {
    return '<div>Home Page</div>';
  }
}

class PageDashboard extends AvenxPage {
  render() {
    return '<div>Dashboard Page</div>';
  }
}

class PageLogin extends AvenxPage {
  render() {
    return '<div>Login Page</div>';
  }
}

let hashListeners = [];
function setupWindowMock() {
  hashListeners = [];
  global.window = {
    addEventListener: (event, cb) => {
      if (event === 'hashchange') hashListeners.push(cb);
    },
    removeEventListener: (event, cb) => {
      if (event === 'hashchange') hashListeners = hashListeners.filter((l) => l !== cb);
    },
    location: {
      _hash: '',
      get hash() {
        return this._hash;
      },
      set hash(val) {
        this._hash = val;
        hashListeners.forEach((listener) => listener());
      },
      replace(val) {
        // location.replace() updates the hash like the setter; the mock keeps no history.
        this._hash = val;
        hashListeners.forEach((listener) => listener());
      },
    },
  };
}

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Starts an app on `#/home` with Home, Dashboard and Login routes and waits
 * for the entry navigation to land.
 * @param {object} [routeOverrides] - Route definitions merged over the defaults.
 * @param {object} [options] - Router options.
 * @returns {Promise<{ app: AvenxApp, router: object, mounted: string[] }>} The started router and a log of mounted pages.
 */
async function startRouter(routeOverrides = {}, options = {}) {
  setupDOMMock();
  setupWindowMock();
  window.location.hash = '#/home';

  const app = new AvenxApp({ target: 'div' });
  app.registerPage('Home', PageHome);
  app.registerPage('Dashboard', PageDashboard);
  app.registerPage('Login', PageLogin);

  const mounted = [];
  const mountPage = app.mountPage.bind(app);
  app.mountPage = (name, ...rest) => {
    mounted.push(name);
    return mountPage(name, ...rest);
  };

  const router = app.initRouter(
    { '#/home': 'Home', '#/dashboard': 'Dashboard', '#/login': 'Login', ...routeOverrides },
    options,
  );
  await tick(10);
  mounted.length = 0;
  return { app, router, mounted };
}

function stop(router) {
  router.destroy();
  delete global.window;
  teardownDOMMock();
}

async function testRunsBetweenGuardsAndMount() {
  console.log('🧪 beforeResolve runs after the guards and before the mount...');
  const log = [];
  class RouteGuard extends AvenxGuard {
    canActivate() {
      log.push('routeGuard');
      return true;
    }
  }
  const { app, router } = await startRouter({ '#/dashboard': { page: 'Dashboard', guards: [RouteGuard] } });
  const mountPage = app.mountPage;
  app.mountPage = (name, ...rest) => {
    log.push(`mount:${name}`);
    return mountPage(name, ...rest);
  };

  router.beforeEach(() => {
    log.push('beforeEach');
    return true;
  });
  router.beforeResolve((to, from) => {
    log.push(`beforeResolve:${from.hash}->${to.hash}`);
  });
  router.afterEach(() => log.push('afterEach'));

  window.location.hash = '#/dashboard';
  await tick();

  assert.deepStrictEqual(log, [
    'beforeEach',
    'routeGuard',
    'beforeResolve:#/home->#/dashboard',
    'mount:Dashboard',
    'afterEach',
  ]);
  assert.strictEqual(router.currentRoute.page, 'Dashboard');
  stop(router);
  console.log('  ✅ order is beforeEach → guards → beforeResolve → mount → afterEach');
}

async function testSkippedWhenDenied() {
  console.log('🧪 beforeResolve does not run for a denied navigation...');
  const { router, mounted } = await startRouter();
  const calls = [];
  router.beforeEach((to) => to.page !== 'Dashboard');
  router.beforeResolve((to) => calls.push(to.hash));

  const warn = logger.warn;
  logger.warn = () => {};
  try {
    window.location.hash = '#/dashboard';
    await tick();
  } finally {
    logger.warn = warn;
  }

  assert.deepStrictEqual(calls, [], 'a denied navigation must not reach beforeResolve');
  assert.deepStrictEqual(mounted, []);
  assert.strictEqual(router.currentRoute.page, 'Home');
  stop(router);
  console.log('  ✅ denied navigation skips beforeResolve');
}

async function testRunsOnceForRedirectTarget() {
  console.log('🧪 beforeResolve runs only for the navigation a redirect lands on...');
  const { router } = await startRouter();
  const calls = [];
  router.beforeEach((to) => (to.page === 'Dashboard' ? '#/login' : true));
  router.beforeResolve((to) => calls.push(to.hash));

  window.location.hash = '#/dashboard';
  await tick(10);

  assert.deepStrictEqual(calls, ['#/login']);
  assert.strictEqual(router.currentRoute.page, 'Login');
  stop(router);
  console.log('  ✅ redirect runs beforeResolve once, for the final route');
}

async function testAsyncHookDelaysMount() {
  console.log('🧪 a promise from beforeResolve delays the mount...');
  const { router, mounted } = await startRouter();
  let release;
  const order = [];
  router.beforeResolve(async () => {
    order.push('first:start');
    await new Promise((resolve) => {
      release = resolve;
    });
    order.push('first:end');
  });
  router.beforeResolve(() => order.push('second'));

  window.location.hash = '#/dashboard';
  await tick(10);

  assert.deepStrictEqual(mounted, [], 'the page must not mount while the hook is pending');
  assert.strictEqual(router.currentRoute.page, 'Home');
  assert.deepStrictEqual(order, ['first:start'], 'hooks run one after another');

  release();
  await tick();

  assert.deepStrictEqual(order, ['first:start', 'first:end', 'second']);
  assert.deepStrictEqual(mounted, ['Dashboard']);
  assert.strictEqual(router.currentRoute.page, 'Dashboard');
  stop(router);
  console.log('  ✅ async hook delays the mount until it settles');
}

async function testUnregister() {
  console.log('🧪 beforeResolve returns an unregister function...');
  const { router } = await startRouter();
  const calls = [];
  const unregister = router.beforeResolve((to) => calls.push(to.hash));

  window.location.hash = '#/dashboard';
  await tick();
  unregister();
  unregister(); // a second call is harmless
  window.location.hash = '#/home';
  await tick();

  assert.deepStrictEqual(calls, ['#/dashboard']);
  assert.strictEqual(router.currentRoute.page, 'Home');
  stop(router);
  console.log('  ✅ unregistered hook no longer runs');
}

async function testThrowingHookDoesNotStrandNavigation() {
  console.log('🧪 a throwing or rejecting beforeResolve hook is logged and the page still mounts...');
  const { router, mounted } = await startRouter();
  const errors = [];
  const error = logger.error;
  logger.error = (msg) => errors.push(String(msg));
  const after = [];
  try {
    router.beforeResolve(() => {
      throw new Error('sync boom');
    });
    router.beforeResolve(async () => {
      throw new Error('async boom');
    });
    router.beforeResolve(() => after.push('third'));
    router.afterEach((to) => after.push(`afterEach:${to.hash}`));

    window.location.hash = '#/dashboard';
    await tick();
  } finally {
    logger.error = error;
  }

  assert.strictEqual(errors.length, 2, `both failures are logged. Got: ${errors.join(' | ')}`);
  assert.ok(
    errors.every((msg) => msg.includes('AVX_R07')),
    'logged as ROUTER_GUARD_ERROR',
  );
  assert.ok(errors[0].includes('sync boom') && errors[1].includes('async boom'));
  assert.deepStrictEqual(after, ['third', 'afterEach:#/dashboard'], 'later hooks and afterEach still run');
  assert.deepStrictEqual(mounted, ['Dashboard']);
  assert.strictEqual(router.currentRoute.page, 'Dashboard');
  stop(router);
  console.log('  ✅ failing hooks are logged without leaving the navigation half-done');
}

async function testHungHookTimesOut() {
  console.log('🧪 a beforeResolve hook that never settles is abandoned after guardTimeout...');
  const { router, mounted } = await startRouter({}, { guardTimeout: 30 });
  const warnings = [];
  const warn = logger.warn;
  logger.warn = (msg) => warnings.push(String(msg));
  try {
    router.beforeResolve(() => new Promise(() => {}));

    window.location.hash = '#/dashboard';
    await tick(10);
    assert.deepStrictEqual(mounted, [], 'still waiting before the timeout');

    await tick(50);
  } finally {
    logger.warn = warn;
  }

  assert.ok(
    warnings.some((msg) => msg.includes('AVX_R14')),
    `timeout is logged. Got: ${warnings.join(' | ')}`,
  );
  assert.deepStrictEqual(mounted, ['Dashboard']);
  assert.strictEqual(router.currentRoute.page, 'Dashboard');
  stop(router);
  console.log('  ✅ hung hook times out and the page mounts');
}

async function testSupersededNavigationIsDropped() {
  console.log('🧪 a navigation superseded while beforeResolve is pending never mounts...');
  const { router, mounted } = await startRouter();
  const releases = [];
  router.beforeResolve(
    (to) =>
      new Promise((resolve) => {
        releases.push({ hash: to.hash, resolve });
      }),
  );

  window.location.hash = '#/dashboard';
  await tick();
  window.location.hash = '#/login';
  await tick();

  assert.deepStrictEqual(
    releases.map((r) => r.hash),
    ['#/dashboard', '#/login'],
  );
  releases[1].resolve();
  await tick();
  releases[0].resolve();
  await tick();

  assert.deepStrictEqual(mounted, ['Login'], 'the abandoned navigation must not mount its page');
  assert.strictEqual(router.currentRoute.page, 'Login');
  stop(router);
  console.log('  ✅ superseded navigation is dropped');
}

async function testDestroyedRouterDoesNotMount() {
  console.log('🧪 destroying the router while beforeResolve is pending stops the mount...');
  const { router, mounted } = await startRouter();
  let release;
  router.beforeResolve(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );

  window.location.hash = '#/dashboard';
  await tick();
  stop(router);
  release();
  await tick();

  assert.deepStrictEqual(mounted, []);
  console.log('  ✅ destroyed router does not mount after the hook settles');
}

(async () => {
  try {
    await testRunsBetweenGuardsAndMount();
    await testSkippedWhenDenied();
    await testRunsOnceForRedirectTarget();
    await testAsyncHookDelaysMount();
    await testUnregister();
    await testThrowingHookDoesNotStrandNavigation();
    await testHungHookTimesOut();
    await testSupersededNavigationIsDropped();
    await testDestroyedRouterDoesNotMount();
    console.log('🎉 All router beforeResolve tests passed!');
    process.exit(0);
  } catch (error) {
    console.error('❌ Router beforeResolve tests failed!');
    console.error(error);
    process.exit(1);
  }
})();
