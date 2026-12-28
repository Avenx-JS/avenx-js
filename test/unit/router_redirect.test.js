import assert from 'assert';

import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { AvenxRouter } from '../../lib/core/runtime/AvenxRouter.js';
import { MemoryNavigationDelegate } from '../../lib/core/runtime/navigation/MemoryNavigationDelegate.js';
import { setupDOMMock, teardownDOMMock } from '../helpers/dom-mock.js';

/**
 *
 */
class PageHome extends AvenxPage {
  /**
   *
   */
  render() {
    return '<div>Home Page</div>';
  }
}

/**
 *
 */
class PageProfile extends AvenxPage {
  /**
   *
   */
  render() {
    return '<div>Profile Page</div>';
  }
}

/**
 *
 */
class PageUser extends AvenxPage {
  /**
   *
   */
  render() {
    return '<div>User Page</div>';
  }
}

let hashListeners = [];
let replaceCalls = [];
let hashSetCalls = [];

/**
 *
 */
function setupWindowMock() {
  hashListeners = [];
  replaceCalls = [];
  hashSetCalls = [];

  const applyHash = (value) => {
    // Apply the new hash and call all the listeners
    window.location._hash = value;
    hashListeners.forEach((listener) => listener());
  };

  global.window = {
    addEventListener: (event, cb) => {
      if (event === 'hashchange') {
        hashListeners.push(cb);
      }
    },

    removeEventListener: (event, cb) => {
      if (event === 'hashchange') {
        hashListeners = hashListeners.filter((listener) => listener !== cb);
      }
    },

    location: {
      _hash: '#/',

      get hash() {
        return this._hash;
      },

      set hash(value) {
        // Store the normal hash changes for testing
        hashSetCalls.push(value);
        applyHash(value);
      },

      replace(value) {
        // Store the replace calls for testing
        replaceCalls.push(value);
        applyHash(value);
      },
    },
  };
}

/**
 *
 */
function teardownWindowMock() {
  delete global.window;
}

/**
 *
 */
function waitForRoute() {
  // Wait for the router to complete the route change
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/*
 * A guard made by redirectingGuard() lets the navigation through after this
 * many runs, so a loop the router does not stop ends instead of hanging the
 * process. With the memory delegate such a loop never yields to the event
 * loop, so no timeout could end it (#2493).
 */
const GIVE_UP_AFTER = 200;

/**
 * Builds a guard that redirects and counts its runs.
 * @param {string|function(number): string} target - The redirect target, or a function of the run count.
 * @param {{ count: number }} runs - Run counter shared by the guards of one test.
 * @returns {function(): (string|boolean)} The guard.
 */
function redirectingGuard(target, runs) {
  return () => {
    runs.count++;
    if (runs.count > GIVE_UP_AFTER) return true;
    return typeof target === 'function' ? target(runs.count) : target;
  };
}

/**
 * Records what the router logs as an error until the returned stop() runs.
 * @returns {{ errors: string[], stop: function(): void }} The recorded messages and a restore function.
 */
function captureErrors() {
  const errors = [];
  const originalError = logger.error;
  logger.error = (...args) => errors.push(args.map(String).join(' '));
  return {
    errors,
    stop: () => {
      logger.error = originalError;
    },
  };
}

/**
 * Starts a router on the memory delegate with an app stub that records the
 * pages it mounts, and waits for the entry route.
 * @param {object} routes - The route table.
 * @param {object} [options] - Extra router options.
 * @returns {Promise<{ router: AvenxRouter, mounted: string[], errors: string[], stop: function(): void }>} The router, what it mounted and logged, and a teardown.
 */
async function startMemoryRouter(routes, options = {}) {
  const mounted = [];
  const captured = captureErrors();
  const router = new AvenxRouter({ mountPage: (page) => mounted.push(page) }, routes, { mode: 'memory', ...options });
  router.start();
  await waitForRoute();
  return {
    router,
    mounted,
    errors: captured.errors,
    stop: () => {
      captured.stop();
      router.destroy();
    },
  };
}

/**
 * A memory delegate that acts like a browser in two ways the redirect chain
 * depends on: it reports a space in the hash percent-encoded, and it announces
 * a hash change in a later task instead of during setHash().
 */
class BrowserLikeDelegate extends MemoryNavigationDelegate {
  /**
   * @param {string} hash - The hash to go to.
   * @param {object} [options] - Navigation options.
   */
  setHash(hash, options = {}) {
    const listeners = this.hashListeners;
    this.hashListeners = new Set();
    try {
      super.setHash((hash || '#/').replace(/ /g, '%20'), options);
    } finally {
      this.hashListeners = listeners;
    }
    const current = this.getHash();
    setTimeout(() => {
      for (const listener of this.hashListeners) {
        listener(current);
      }
    }, 0);
  }
}

(async () => {
  try {
    console.log('🧪 Testing route-level redirects...');

    setupDOMMock();
    setupWindowMock();

    /*
     * 1. Testing static redirect
     */
    {
      const app = new AvenxApp({ target: 'div' });

      app.registerPage('Home', PageHome);
      app.registerPage('Profile', PageProfile);

      const router = app.initRouter({
        '#/': 'Home',
        '#/old-home': {
          redirect: '#/profile',
        },
        '#/profile': 'Profile',
      });

      await waitForRoute();

      window.location.hash = '#/old-home';
      await waitForRoute();
      await waitForRoute();

      assert.strictEqual(window.location.hash, '#/profile', 'Static redirect should navigate to the target route');

      assert.strictEqual(
        router.currentRoute.page,
        'Profile',
        'Destination page should be mounted after static redirect',
      );

      router.destroy();
    }

    /*
     * 2. Testing dynamic redirect with params
     */
    {
      const app = new AvenxApp({ target: 'div' });

      app.registerPage('Home', PageHome);
      app.registerPage('User', PageUser);

      const router = app.initRouter({
        '#/': 'Home',
        '#/old-user/:id': {
          redirect: (params) => `#/user/${params.id}`,
        },
        '#/user/:id': 'User',
      });

      await waitForRoute();

      window.location.hash = '#/old-user/123';
      await waitForRoute();
      await waitForRoute();

      assert.strictEqual(
        window.location.hash,
        '#/user/123',
        'Dynamic redirect should build the target using route params',
      );

      assert.strictEqual(router.currentRoute.page, 'User', 'Dynamic redirect should mount the destination page');

      assert.strictEqual(
        router.currentRoute.params.id,
        '123',
        'Destination route should receive the correct parameter',
      );

      router.destroy();
    }

    /*
     * 3. Testing async redirect
     */
    {
      const app = new AvenxApp({ target: 'div' });

      app.registerPage('Home', PageHome);
      app.registerPage('Profile', PageProfile);

      const router = app.initRouter({
        '#/': 'Home',
        '#/async-old': {
          redirect: async () => {
            await Promise.resolve();
            return '#/profile';
          },
        },
        '#/profile': 'Profile',
      });

      await waitForRoute();

      window.location.hash = '#/async-old';
      await waitForRoute();
      await waitForRoute();

      assert.strictEqual(
        window.location.hash,
        '#/profile',
        'Async redirect should navigate after the Promise resolves',
      );

      assert.strictEqual(router.currentRoute.page, 'Profile', 'Async redirect should mount the destination page');

      router.destroy();
    }

    /*
     * 4. Testing redirect with replace navigation
     */
    {
      const app = new AvenxApp({ target: 'div' });

      app.registerPage('Home', PageHome);
      app.registerPage('Profile', PageProfile);

      const router = app.initRouter({
        '#/': 'Home',
        '#/old-home': {
          redirect: '#/profile',
        },
        '#/profile': 'Profile',
      });

      await waitForRoute();

      // Clear the old calls before testing the redirect
      replaceCalls = [];
      hashSetCalls = [];

      window.location.hash = '#/old-home';
      await waitForRoute();
      await waitForRoute();

      assert.ok(replaceCalls.includes('#/profile'), 'Route-level redirect should use replace navigation');

      router.destroy();
    }

    /*
     * 5. Testing redirect chain
     */
    {
      const app = new AvenxApp({ target: 'div' });

      app.registerPage('Home', PageHome);

      const router = app.initRouter({
        '#/': 'Home',
        '#/a': {
          redirect: '#/b',
        },
        '#/b': {
          redirect: '#/c',
        },
        '#/c': 'Home',
      });

      await waitForRoute();

      window.location.hash = '#/a';
      await waitForRoute();
      await waitForRoute();
      await waitForRoute();

      assert.strictEqual(window.location.hash, '#/c', 'Redirect chain should reach the final destination');

      assert.strictEqual(router.currentRoute.page, 'Home', 'Final route in a redirect chain should be mounted');

      router.destroy();
    }

    /*
     * 6. Testing redirect loop
     */
    {
      const app = new AvenxApp({ target: 'div' });

      app.registerPage('Home', PageHome);

      const router = app.initRouter({
        '#/': 'Home',
        '#/a': {
          redirect: '#/b',
        },
        '#/b': {
          redirect: '#/a',
        },
      });

      await waitForRoute();

      window.location.hash = '#/a';
      await waitForRoute();
      await waitForRoute();
      await waitForRoute();

      assert.strictEqual(window.location.hash, '#/b', 'Router should stop before navigating to already visited route');

      assert.strictEqual(router.redirectContext, null, 'Redirect context should be cleared after detecting a loop');

      router.destroy();
    }

    /*
     * 7. Testing maximum redirect limit
     */
    {
      const app = new AvenxApp({ target: 'div' });

      app.registerPage('Home', PageHome);

      const router = app.initRouter({
        '#/': 'Home',
        '#/a': { redirect: '#/b' },
        '#/b': { redirect: '#/c' },
        '#/c': { redirect: '#/d' },
        '#/d': { redirect: '#/e' },
        '#/e': { redirect: '#/f' },
        '#/f': { redirect: '#/g' },
        '#/g': { redirect: '#/h' },
        '#/h': { redirect: '#/i' },
        '#/i': { redirect: '#/j' },
        '#/j': { redirect: '#/k' },
        '#/k': { redirect: '#/l' },
        '#/l': 'Home',
      });

      await waitForRoute();

      window.location.hash = '#/a';

      for (let index = 0; index < 12; index++) {
        await waitForRoute();
      }

      assert.strictEqual(
        window.location.hash,
        '#/k',
        'Redirect chain should stop when the maximum redirect limit is reached',
      );

      assert.strictEqual(
        router.redirectContext,
        null,
        'Redirect context should be cleared after reaching the maximum limit',
      );

      router.destroy();
    }

    /*
     * 8. Testing redirect context reset
     */
    {
      const app = new AvenxApp({ target: 'div' });

      app.registerPage('Home', PageHome);
      app.registerPage('Profile', PageProfile);

      const router = app.initRouter({
        '#/': 'Home',
        '#/old-home': {
          redirect: '#/profile',
        },
        '#/profile': 'Profile',
      });

      await waitForRoute();

      window.location.hash = '#/old-home';
      await waitForRoute();
      await waitForRoute();

      assert.strictEqual(router.redirectContext, null, 'Redirect context should reset after reaching a normal route');

      router.destroy();
    }

    console.log('🧪 Testing redirect chains that include guard redirects...');

    /*
     * 9. Two guards that redirect to each other (#2493)
     */
    {
      const runs = { count: 0 };
      const { router, mounted, errors, stop } = await startMemoryRouter({
        '/': { page: 'Start' },
        '/a': { page: 'A', guards: [redirectingGuard('#/b', runs)] },
        '/b': { page: 'B', guards: [redirectingGuard('#/a', runs)] },
        '/c': { page: 'C' },
      });

      router.navigate('#/c');
      await waitForRoute();
      router.navigate('#/a');
      await waitForRoute();

      assert.deepStrictEqual(
        errors,
        ['Redirect loop detected: #/a → #/b → #/a'],
        'A loop between two guards should be reported with its chain',
      );
      assert.strictEqual(runs.count, 2, 'Each guard should run once before the loop is stopped');
      assert.strictEqual(router.delegate.getHash(), '#/c', 'The router should go back to the route it was on');
      assert.strictEqual(router.currentRoute.page, 'C', 'The route it was on should still be the current route');
      assert.strictEqual(router.redirectContext, null, 'Redirect context should be cleared after detecting a loop');

      router.navigate('#/');
      await waitForRoute();

      assert.strictEqual(router.currentRoute.page, 'Start', 'Navigation should work after the loop was stopped');

      router.navigate('#/c');
      await waitForRoute();

      assert.strictEqual(router.currentRoute.page, 'C', 'Going back to the restored route should work too');
      assert.deepStrictEqual(mounted, ['Start', 'C', 'Start', 'C'], 'Neither looping page should be mounted');

      stop();
    }

    /*
     * 10. A loop that mixes a route-level redirect and a guard redirect
     */
    {
      const runs = { count: 0 };
      const { router, errors, stop } = await startMemoryRouter({
        '/': { page: 'Start' },
        '/a': { page: 'A', guards: [redirectingGuard('#/old', runs)] },
        '/old': { redirect: '#/a' },
        '/c': { page: 'C' },
      });

      router.navigate('#/a');
      await waitForRoute();

      assert.deepStrictEqual(
        errors,
        ['Redirect loop detected: #/a → #/old → #/a'],
        'A loop from a guard through a route-level redirect should be reported with its chain',
      );
      assert.strictEqual(router.delegate.getHash(), '#/', 'The router should go back to the route it was on');
      assert.strictEqual(router.currentRoute.page, 'Start', 'The route it was on should still be the current route');

      errors.length = 0;
      router.navigate('#/old');
      await waitForRoute();

      assert.deepStrictEqual(
        errors,
        ['Redirect loop detected: #/old → #/a → #/old'],
        'A loop from a route-level redirect through a guard should be reported with its chain',
      );
      assert.strictEqual(router.delegate.getHash(), '#/', 'The router should go back to the route it was on');
      assert.strictEqual(runs.count, 2, 'The guard should run once for each loop');
      assert.strictEqual(router.redirectContext, null, 'Redirect context should be cleared after detecting a loop');

      router.navigate('#/c');
      await waitForRoute();

      assert.strictEqual(router.currentRoute.page, 'C', 'Navigation should work after the loop was stopped');

      stop();
    }

    /*
     * 11. A chain of guard redirects that settles still works
     */
    {
      const { router, errors, stop } = await startMemoryRouter({
        '/': { page: 'Start' },
        '/admin': { page: 'Admin', guards: [() => '#/login'] },
        '/login': { page: 'Login', guards: [() => '#/login/sso'] },
        '/login/sso': { page: 'SSO' },
      });

      router.navigate('#/admin');
      await waitForRoute();

      assert.deepStrictEqual(errors, [], 'A chain that settles should not be reported');
      assert.strictEqual(router.delegate.getHash(), '#/login/sso', 'The chain should reach its final destination');
      assert.strictEqual(router.currentRoute.page, 'SSO', 'The final route of the chain should be mounted');
      assert.strictEqual(router.redirectContext, null, 'Redirect context should reset after reaching a normal route');

      stop();
    }

    /*
     * 12. A guard that redirects on every visit does not add up to a report
     */
    {
      const { router, errors, stop } = await startMemoryRouter({
        '/': { page: 'Start' },
        '/admin': { page: 'Admin', guards: [() => '#/login'] },
        '/login': { page: 'Login' },
      });

      for (let visit = 1; visit <= 12; visit++) {
        router.navigate('#/');
        await waitForRoute();
        router.navigate('#/admin');
        await waitForRoute();

        assert.strictEqual(router.currentRoute.page, 'Login', `Visit ${visit} should land on the login page`);
      }

      assert.deepStrictEqual(errors, [], 'Redirects in separate navigations should not count towards one chain');

      stop();
    }

    /*
     * 13. A chain interrupted by a new navigation does not count towards the next one
     */
    {
      const { router, errors, stop } = await startMemoryRouter({
        '/': { page: 'Start' },
        '/old': { redirect: '#/login' },
        '/moved': { redirect: '#/login' },
        '/login': {
          page: 'Login',
          guards: [() => new Promise((resolve) => setTimeout(() => resolve(true), 20))],
        },
      });

      router.navigate('#/old');
      await waitForRoute();
      // The redirect has run and the login guard is still pending.
      router.navigate('#/moved');
      await new Promise((resolve) => setTimeout(resolve, 60));

      assert.deepStrictEqual(errors, [], 'The earlier, interrupted chain should not make this one a loop');
      assert.strictEqual(router.delegate.getHash(), '#/login', 'The new chain should reach its destination');
      assert.strictEqual(router.currentRoute.page, 'Login', 'The destination of the new chain should be mounted');

      stop();
    }

    /*
     * 14. Targets are compared with their query, and the limit still applies
     */
    {
      const runs = { count: 0 };
      const { router, errors, stop } = await startMemoryRouter({
        '/': { page: 'Start' },
        '/login': { page: 'Login', guards: [redirectingGuard((run) => `#/login?next=${run}`, runs)] },
      });

      router.navigate('#/login');
      await waitForRoute();

      assert.deepStrictEqual(
        errors,
        ['Maximum redirect limit exceeded'],
        'A target whose query changes each time is not a repeat, so the limit should stop the chain',
      );
      assert.strictEqual(runs.count, 11, 'The chain should stop at the eleventh redirect');
      assert.strictEqual(router.delegate.getHash(), '#/', 'The router should go back to the route it was on');

      stop();
    }

    /*
     * 15. A loop on the entry route stops too
     */
    {
      const runs = { count: 0 };
      const { router, mounted, errors, stop } = await startMemoryRouter(
        {
          '/': { page: 'Start' },
          '/a': { page: 'A', guards: [redirectingGuard('#/b', runs)] },
          '/b': { page: 'B', guards: [redirectingGuard('#/a', runs)] },
          '/c': { page: 'C' },
        },
        { initialHash: '#/a' },
      );

      assert.deepStrictEqual(
        errors,
        ['Redirect loop detected: #/a → #/b → #/a'],
        'A loop on the entry route should be reported',
      );
      assert.deepStrictEqual(mounted, [], 'With no route to go back to, nothing should be mounted');

      router.navigate('#/c');
      await waitForRoute();

      assert.strictEqual(router.currentRoute.page, 'C', 'Navigation should work after the loop was stopped');

      stop();
    }

    /*
     * 16. With a prefix, the chain compares full hashes
     */
    {
      const runs = { count: 0 };
      const { router, errors, stop } = await startMemoryRouter(
        {
          '/': { page: 'Start' },
          '/a': { page: 'A', guards: [redirectingGuard('#/b', runs)] },
          '/b': { page: 'B', guards: [redirectingGuard('#/a', runs)] },
        },
        { prefix: '/widget', initialHash: '#/widget/' },
      );

      router.navigate('#/a');
      await waitForRoute();

      assert.deepStrictEqual(
        errors,
        ['Redirect loop detected: #/widget/a → #/widget/b → #/widget/a'],
        'The hash the chain starts at should be compared in the same form as the targets',
      );
      assert.strictEqual(runs.count, 2, 'Each guard should run once before the loop is stopped');
      assert.strictEqual(
        router.delegate.getHash(),
        '#/widget/',
        'The router should go back to the route it was on, under its prefix',
      );

      stop();
    }

    /*
     * 17. A browser reports the hash percent-encoded and announces it later
     */
    {
      const runs = { count: 0 };
      const { router, errors, stop } = await startMemoryRouter(
        {
          '/': { page: 'Start' },
          '/a': { page: 'A', guards: [redirectingGuard('#/b?q=x y', runs)] },
          '/b': { page: 'B', guards: [redirectingGuard('#/a', runs)] },
        },
        { delegate: new BrowserLikeDelegate('#/') },
      );

      router.navigate('#/a');
      await new Promise((resolve) => setTimeout(resolve, 50));

      assert.deepStrictEqual(
        errors,
        ['Redirect loop detected: #/a → #/b?q=x y → #/a'],
        "The chain's own navigation to an encoded hash should not start a new chain",
      );
      assert.strictEqual(runs.count, 2, 'Each guard should run once before the loop is stopped');
      assert.strictEqual(router.delegate.getHash(), '#/', 'The router should go back to the route it was on');

      stop();
    }

    /*
     * 18. Two guards that redirect to each other, browser delegate
     */
    {
      const runs = { count: 0 };
      const captured = captureErrors();
      // The blocks above left the mock on another hash; start this one at the root.
      window.location.hash = '#/';
      const app = new AvenxApp({ target: 'div' });

      app.registerPage('Home', PageHome);
      app.registerPage('Profile', PageProfile);

      const router = app.initRouter({
        '#/': 'Home',
        '#/a': { page: 'Profile', guards: [redirectingGuard('#/b', runs)] },
        '#/b': { page: 'Profile', guards: [redirectingGuard('#/a', runs)] },
      });

      await waitForRoute();

      window.location.hash = '#/a';
      await waitForRoute();

      assert.deepStrictEqual(
        captured.errors,
        ['Redirect loop detected: #/a → #/b → #/a'],
        'A loop between two guards should be reported with its chain',
      );
      assert.strictEqual(window.location.hash, '#/', 'The router should go back to the route it was on');
      assert.strictEqual(router.currentRoute.page, 'Home', 'The route it was on should still be the current route');

      captured.stop();
      router.destroy();
    }

    /*
     * 19. A `{ redirect }` control object takes the same step as a string
     */
    {
      const runs = { count: 0 };
      const toB = redirectingGuard('#/b', runs);
      const toA = redirectingGuard('#/a', runs);
      const asObject = (guard) => () => {
        const target = guard();
        return typeof target === 'string' ? { redirect: target } : target;
      };
      const { router, errors, stop } = await startMemoryRouter({
        '/': { page: 'Start' },
        '/a': { page: 'A', guards: [asObject(toB)] },
        '/b': { page: 'B', guards: [asObject(toA)] },
      });

      router.navigate('#/a');
      await waitForRoute();

      assert.deepStrictEqual(
        errors,
        ['Redirect loop detected: #/a → #/b → #/a'],
        'A loop between two guards returning { redirect } should be reported with its chain',
      );
      assert.strictEqual(runs.count, 2, 'Each guard should run once before the loop is stopped');
      assert.strictEqual(router.delegate.getHash(), '#/', 'The router should go back to the route it was on');

      stop();
    }

    /*
     * 20. After a denied navigation on the memory delegate, the restored route can be visited again
     */
    {
      const { router, errors, stop } = await startMemoryRouter({
        '/': { page: 'Start' },
        '/c': { page: 'C' },
        '/closed': { page: 'Closed', guards: [() => false] },
      });

      router.navigate('#/c');
      await waitForRoute();
      router.navigate('#/closed');
      await waitForRoute();

      assert.strictEqual(router.delegate.getHash(), '#/c', 'A denied navigation should restore the previous hash');

      router.navigate('#/');
      await waitForRoute();
      router.navigate('#/c');
      await waitForRoute();

      assert.strictEqual(router.currentRoute.page, 'C', 'The restored route should not be ignored the next time');
      assert.deepStrictEqual(errors, [], 'A denied navigation should not be reported as an error');

      stop();
    }

    /*
     * 21. A route-level redirect still resolving when a newer navigation starts is dropped
     */
    {
      const { router, errors, stop } = await startMemoryRouter({
        '/': { page: 'Start' },
        '/old': { redirect: () => new Promise((resolve) => setTimeout(() => resolve('#/login'), 20)) },
        '/login': { page: 'Login' },
        '/c': { page: 'C' },
        '/slow': { page: 'Slow', guards: [() => new Promise((resolve) => setTimeout(() => resolve(true), 30))] },
      });

      router.navigate('#/old');
      await new Promise((resolve) => setTimeout(resolve, 5));
      router.navigate('#/c');
      await new Promise((resolve) => setTimeout(resolve, 60));

      assert.strictEqual(router.delegate.getHash(), '#/c', 'The newer navigation should win');
      assert.strictEqual(router.currentRoute.page, 'C', 'The page of the newer navigation should stay mounted');
      assert.deepStrictEqual(errors, [], 'The dropped redirect should not log an error');

      // The same while the newer navigation's guard is still pending.
      router.navigate('#/old');
      await new Promise((resolve) => setTimeout(resolve, 5));
      router.navigate('#/slow');
      await new Promise((resolve) => setTimeout(resolve, 80));

      assert.strictEqual(
        router.delegate.getHash(),
        '#/slow',
        'The newer navigation should win over a pending redirect',
      );
      assert.strictEqual(router.currentRoute.page, 'Slow', 'The page of the newer navigation should be mounted');
      assert.deepStrictEqual(errors, [], 'The dropped redirect should not log an error');

      stop();
    }

    /*
     * 22. Stopping a loop takes the place of its last history entry
     */
    {
      const runs = { count: 0 };
      const { router, stop } = await startMemoryRouter({
        '/': { page: 'Start' },
        '/a': { page: 'A', guards: [redirectingGuard('#/b', runs)] },
        '/b': { page: 'B', guards: [redirectingGuard('#/a', runs)] },
        '/c': { page: 'C' },
      });

      router.navigate('#/c');
      await waitForRoute();
      router.navigate('#/a');
      await waitForRoute();

      const entries = router.delegate.history.length;
      assert.ok(
        entries <= 4,
        `The loop should leave no more history entries than a refused navigation, found ${entries}`,
      );

      router.back();
      await waitForRoute();

      assert.strictEqual(
        router.delegate.getHash(),
        '#/c',
        'Going back into the loop should return to the route it was on',
      );
      assert.strictEqual(
        router.delegate.history.length,
        entries,
        'Going back into the loop should not add history entries',
      );

      stop();
    }

    /*
     * 23. With a prefix, a route-level redirect arrives at its target
     */
    {
      const { router, mounted, errors, stop } = await startMemoryRouter(
        {
          '/': { page: 'Start' },
          '/second': { page: 'Second' },
          '/users/:id': { page: 'User' },
          '/old': { redirect: '/second' },
          '/older': { redirect: '#/old' },
          '/u/:id': { redirect: async (params) => `#/users/${params.id}?from=u` },
          '/guarded': { page: 'Guarded', guards: [() => '#/old'] },
          '*': { redirect: '/' },
        },
        { prefix: '/widget', initialHash: '#/widget/old' },
      );

      assert.strictEqual(router.delegate.getHash(), '#/widget/second', 'A redirect on the entry route should work');
      assert.deepStrictEqual(mounted, ['Second']);

      for (const [hash, expectedHash, expectedPage] of [
        ['#/missing', '#/widget/', 'Start'],
        ['#/old', '#/widget/second', 'Second'],
        ['#/u/7', '#/widget/users/7?from=u', 'User'],
        ['#/older', '#/widget/second', 'Second'],
        ['#/', '#/widget/', 'Start'],
        ['#/guarded', '#/widget/second', 'Second'],
      ]) {
        router.navigate(hash);
        await waitForRoute();

        assert.strictEqual(router.delegate.getHash(), expectedHash, `${hash} should end under the prefix, once`);
        assert.strictEqual(router.currentRoute.page, expectedPage, `${hash} should mount the page of its target`);
      }
      assert.deepStrictEqual(errors, [], 'No redirect should be taken for a loop');

      stop();
    }

    /*
     * 24. With a prefix, a loop of route-level redirects is found
     */
    {
      const { router, errors, stop } = await startMemoryRouter(
        { '/': { page: 'Start' }, '/a': { redirect: '/b' }, '/b': { redirect: '/a' } },
        { prefix: '/widget', initialHash: '#/widget/' },
      );

      router.navigate('#/a');
      await waitForRoute();

      assert.deepStrictEqual(errors, ['Redirect loop detected: #/widget/a → #/widget/b → #/widget/a']);
      assert.strictEqual(
        router.delegate.getHash(),
        '#/widget/b',
        'Router should stop before navigating to already visited route',
      );

      stop();
    }

    teardownWindowMock();
    teardownDOMMock();

    console.log('  ✅ All route-level redirect tests passed!');
  } catch (error) {
    console.error('❌ Route-level redirect tests failed!');
    console.error(error);

    teardownWindowMock();
    teardownDOMMock();

    process.exit(1);
  }
})();
