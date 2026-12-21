/**
 * @file router_guard_deny_history.test.js
 * @description What a refused navigation leaves in the history.
 *
 * Issue #2492: a guard that denied a navigation put the previous hash back
 * with a new history entry. After a denied new navigation the history read
 * `#/`, `#/denied`, `#/`, so Back returned to the refused URL, the guard
 * refused it again, and the user could not leave the page. A denied Back or
 * Forward pushed the previous hash too, which deleted the forward history.
 *
 * Both delegates are covered: the memory delegate directly, and the browser
 * delegate against a window that models the session history the way a
 * browser does (a new entry has a `null` state, a traversal is asynchronous).
 */
import assert from 'assert';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { setupDOMMock, teardownDOMMock } from '../helpers/dom-mock.js';
import { MemoryNavigationDelegate, BrowserNavigationDelegate } from '../../lib/core/runtime/navigation/index.js';

const settle = () => new Promise((r) => setTimeout(r, 20));

class Page extends AvenxPage {
  render() {
    return '<div>page</div>';
  }
}

/**
 * Creates a router on the given delegate with every page the tests use.
 * @param {object} delegate - The navigation delegate.
 * @param {object} routes - The route table.
 * @param {object} [options] - Extra router options.
 * @returns {object} The router.
 */
function makeRouter(delegate, routes, options = {}) {
  const app = new AvenxApp({ target: 'div' });
  for (const name of ['Start', 'A', 'B', 'C', 'Admin', 'Broken']) {
    app.registerPage(name, Page);
  }
  return app.initRouter(routes, { ...options, delegate });
}

/**
 * Runs `fn` with `console.warn` and `console.error` silenced, so an expected
 * AVX_R denial warning does not clutter the output.
 * @param {Function} fn - The code to run.
 * @returns {Promise<void>}
 */
async function quietly(fn) {
  const { warn, error } = console;
  console.warn = () => {};
  console.error = () => {};
  try {
    await fn();
  } finally {
    console.warn = warn;
    console.error = error;
  }
}

/**
 * Builds a stand-in for `window` whose `location` and `history` follow the
 * session history rules a browser applies to a hash change: setting
 * `location.hash` adds an entry, `location.replace` overwrites the current
 * one, either gives the entry a `null` state, and `history.go` moves to
 * another entry later, firing `hashchange` only when the hash differs.
 * @param {string} [initialHash] - The hash of the first entry.
 * @returns {object} The window, with `entries()` and `index()` for assertions.
 */
function createHistoryWindow(initialHash = '#/') {
  const listeners = new Map();
  const entries = [{ hash: initialHash, state: null }];
  let index = 0;

  const emit = (type) => {
    for (const listener of listeners.get(type) || []) listener({ type });
  };
  const visit = (value, replace) => {
    const hash = value.startsWith('#') ? value : `#${value}`;
    if (hash === entries[index].hash) return;
    if (replace) {
      entries[index] = { hash, state: null };
    } else {
      entries.splice(index + 1);
      entries.push({ hash, state: null });
      index++;
    }
    setTimeout(() => emit('hashchange'), 0);
  };

  return {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    location: {
      get hash() {
        return entries[index].hash;
      },
      set hash(value) {
        visit(value, false);
      },
      replace(value) {
        visit(value, true);
      },
    },
    history: {
      get state() {
        return entries[index].state;
      },
      get length() {
        return entries.length;
      },
      replaceState(state) {
        entries[index].state = structuredClone(state);
      },
      back() {
        this.go(-1);
      },
      forward() {
        this.go(1);
      },
      go(delta) {
        setTimeout(() => {
          const target = index + delta;
          if (delta === 0 || target < 0 || target >= entries.length) return;
          const previous = entries[index].hash;
          index = target;
          if (entries[index].hash !== previous) emit('hashchange');
        }, 0);
      },
    },
    entries: () => entries.map((entry) => entry.hash),
    index: () => index,
  };
}

/**
 * Installs a history window over the DOM mock's `window` for the duration of
 * `fn`, and gives `fn` a browser delegate bound to it.
 * @param {Function} fn - Receives `(win, delegate)`.
 * @param {string} [initialHash] - The hash of the first entry.
 * @returns {Promise<void>}
 */
async function withBrowserHistory(fn, initialHash) {
  const previous = global.window;
  const win = Object.assign(createHistoryWindow(initialHash), { getComputedStyle: previous?.getComputedStyle });
  global.window = win;
  try {
    await fn(win, new BrowserNavigationDelegate());
  } finally {
    global.window = previous;
  }
}

/**
 * Navigates through `hashes` in order, letting each navigation settle.
 * @param {object} router - The router.
 * @param {string[]} hashes - The hashes to visit.
 * @returns {Promise<void>}
 */
async function visit(router, hashes) {
  for (const hash of hashes) {
    router.navigate(hash);
    await settle();
  }
}

const ROUTES = {
  '#/': { page: 'Start' },
  '#/a': { page: 'A' },
  '#/b': { page: 'B' },
  '#/c': { page: 'C' },
  '#/denied': { page: 'Admin', guards: [() => false] },
  '#/cancelled': { page: 'Admin', guards: [() => ({ cancel: true, silent: true })] },
};

/**
 * A global guard that, once armed, refuses to leave `#/b` for `blocked`, the
 * way an "unsaved changes" guard refuses to leave a form. It starts disarmed
 * so a test can first build the history it needs.
 * @param {string} blocked - The hash that may not be entered from `#/b`.
 * @returns {{ routes: object, guard: Function, arm: Function }} The routes, the guard to register, and a switch to arm it.
 */
function unsavedChanges(blocked) {
  let armed = false;
  return {
    routes: ROUTES,
    guard: (to, from) => !(armed && from && from.hash === '#/b' && to.hash === blocked),
    arm: () => {
      armed = true;
    },
  };
}

// --- Memory delegate ----------------------------------------------------------

async function testMemoryDeniedNavigationBackLeaves() {
  console.log('🧪 Memory: after a denied new navigation, Back goes to the page before the current one...');
  const delegate = new MemoryNavigationDelegate('#/');
  const router = makeRouter(delegate, ROUTES);
  await settle();
  await visit(router, ['#/a']);

  await quietly(() => visit(router, ['#/denied']));
  assert.strictEqual(delegate.getHash(), '#/a', 'the denied navigation returns to #/a');
  assert.strictEqual(router.currentRoute.hash, '#/a');
  assert.deepStrictEqual(delegate.history.slice(0, delegate.cursorIndex + 1), ['#/', '#/a'], 'nothing new behind #/a');

  delegate.back();
  await settle();
  assert.strictEqual(delegate.getHash(), '#/', 'one Back leaves #/a');
  assert.strictEqual(router.currentRoute.hash, '#/');

  router.destroy();
  console.log('  ✅ passed');
}

async function testMemoryCancelledNavigationBackLeaves() {
  console.log('🧪 Memory: a { cancel: true } verdict leaves the same history as false...');
  const delegate = new MemoryNavigationDelegate('#/');
  const router = makeRouter(delegate, ROUTES);
  await settle();
  await visit(router, ['#/a', '#/cancelled']);

  assert.strictEqual(delegate.getHash(), '#/a');
  delegate.back();
  await settle();
  assert.strictEqual(delegate.getHash(), '#/', 'one Back leaves #/a');

  router.destroy();
  console.log('  ✅ passed');
}

async function testMemoryDeniedBackKeepsHistory() {
  console.log('🧪 Memory: a denied Back leaves every history entry in place...');
  const delegate = new MemoryNavigationDelegate('#/');
  const { routes, guard, arm } = unsavedChanges('#/a');
  const router = makeRouter(delegate, routes);
  router.beforeEach(guard);
  await settle();
  await visit(router, ['#/a', '#/b', '#/c']);
  delegate.back();
  await settle();
  assert.strictEqual(delegate.getHash(), '#/b');

  arm();
  await quietly(async () => {
    delegate.back();
    await settle();
  });
  assert.deepStrictEqual(delegate.history, ['#/', '#/a', '#/b', '#/c'], '#/c must not be deleted');
  assert.strictEqual(delegate.cursorIndex, 2, 'the user stays on #/b');
  assert.strictEqual(router.currentRoute.hash, '#/b');

  delegate.forward();
  await settle();
  assert.strictEqual(delegate.getHash(), '#/c', 'Forward still reaches #/c');
  assert.strictEqual(router.currentRoute.hash, '#/c');

  router.destroy();
  console.log('  ✅ passed');
}

async function testMemoryDeniedForwardKeepsHistory() {
  console.log('🧪 Memory: a denied Forward leaves every history entry in place...');
  const delegate = new MemoryNavigationDelegate('#/');
  const { routes, guard, arm } = unsavedChanges('#/c');
  const router = makeRouter(delegate, routes);
  router.beforeEach(guard);
  await settle();
  await visit(router, ['#/a', '#/b', '#/c']);
  delegate.back();
  await settle();

  arm();
  await quietly(async () => {
    delegate.forward();
    await settle();
  });
  assert.deepStrictEqual(delegate.history, ['#/', '#/a', '#/b', '#/c']);
  assert.strictEqual(delegate.cursorIndex, 2, 'the user stays on #/b');

  delegate.back();
  await settle();
  assert.strictEqual(delegate.getHash(), '#/a', 'Back still reaches #/a');

  router.destroy();
  console.log('  ✅ passed');
}

async function testMemoryDeniedJumpReturnsByTheSameDistance() {
  console.log('🧪 Memory: a denied go(-2) returns two entries forward...');
  const delegate = new MemoryNavigationDelegate('#/');
  const { routes, guard, arm } = unsavedChanges('#/');
  const router = makeRouter(delegate, routes);
  router.beforeEach(guard);
  await settle();
  await visit(router, ['#/a', '#/b', '#/c']);
  delegate.back();
  await settle();

  arm();
  await quietly(async () => {
    delegate.go(-2);
    await settle();
  });
  assert.deepStrictEqual(delegate.history, ['#/', '#/a', '#/b', '#/c']);
  assert.strictEqual(delegate.cursorIndex, 2);
  assert.strictEqual(router.currentRoute.hash, '#/b');

  router.destroy();
  console.log('  ✅ passed');
}

async function testMemoryDeniedReplaceNavigationRestoresInPlace() {
  console.log('🧪 Memory: a denied replace navigation puts the previous hash back in place...');
  const delegate = new MemoryNavigationDelegate('#/');
  const router = makeRouter(delegate, ROUTES);
  await settle();
  await visit(router, ['#/a']);

  await quietly(async () => {
    router.navigate('#/denied', { replace: true });
    await settle();
  });
  assert.deepStrictEqual(delegate.history, ['#/', '#/a']);
  assert.strictEqual(delegate.cursorIndex, 1);

  router.destroy();
  console.log('  ✅ passed');
}

async function testMemoryFailedNavigationReturns() {
  console.log('🧪 Memory: a navigation that fails after its guards returns without a new entry...');
  const delegate = new MemoryNavigationDelegate('#/');
  const router = makeRouter(
    delegate,
    { ...ROUTES, '#/slow': { page: 'Admin', guards: [() => new Promise(() => {})] } },
    {
      guardTimeout: 20,
    },
  );
  await settle();
  await visit(router, ['#/a']);

  await quietly(async () => {
    router.navigate('#/slow');
    await new Promise((r) => setTimeout(r, 80));
  });
  assert.strictEqual(delegate.getHash(), '#/a');
  delegate.back();
  await settle();
  assert.strictEqual(delegate.getHash(), '#/', 'one Back leaves #/a');

  router.destroy();
  console.log('  ✅ passed');
}

async function testMemoryDeniedRouteCanBeRetried() {
  console.log('🧪 Memory: the page the user returned to still routes normally afterwards...');
  const delegate = new MemoryNavigationDelegate('#/');
  let allow = false;
  const router = makeRouter(delegate, { ...ROUTES, '#/admin': { page: 'Admin', guards: [() => allow] } });
  await settle();
  await visit(router, ['#/a']);
  await quietly(() => visit(router, ['#/admin']));
  assert.strictEqual(router.currentRoute.hash, '#/a');

  allow = true;
  await visit(router, ['#/admin']);
  assert.strictEqual(router.currentRoute.hash, '#/admin');
  delegate.back();
  await settle();
  assert.strictEqual(router.currentRoute.hash, '#/a', 'Back from the admitted route reaches #/a');

  router.destroy();
  console.log('  ✅ passed');
}

async function testMemoryDeniedNavigationReturnsPastAnotherRouter() {
  console.log("🧪 Memory: a denial returns to the entry just left, even when another router's prefix made it...");
  const delegate = new MemoryNavigationDelegate('#/');
  const one = makeRouter(
    delegate,
    { '#/a': { page: 'A' }, '#/denied': { page: 'Admin', guards: [() => false] } },
    {
      prefix: '/one',
    },
  );
  const two = makeRouter(delegate, { '#/x': { page: 'B' } }, { prefix: '/two' });
  await settle();
  await visit(one, ['#/a']);
  await visit(two, ['#/x']);

  await quietly(() => visit(one, ['#/denied']));
  assert.strictEqual(delegate.getHash(), '#/two/x', "the entry before the refused one is the other router's");
  assert.deepStrictEqual(delegate.history.slice(0, delegate.cursorIndex + 1), ['#/', '#/one/a', '#/two/x']);

  one.destroy();
  two.destroy();
  console.log('  ✅ passed');
}

// --- Browser delegate ---------------------------------------------------------

async function testBrowserDeniedNavigationBackLeaves() {
  console.log('🧪 Browser: after a denied new navigation, Back goes to the page before the current one...');
  await withBrowserHistory(async (win, delegate) => {
    const router = makeRouter(delegate, ROUTES);
    await settle();
    await visit(router, ['#/a']);

    await quietly(() => visit(router, ['#/denied']));
    assert.strictEqual(win.location.hash, '#/a');
    assert.strictEqual(win.index(), 1, 'the browser is back on the #/a entry');
    assert.deepStrictEqual(win.entries().slice(0, 2), ['#/', '#/a']);

    win.history.back();
    await settle();
    assert.strictEqual(win.location.hash, '#/', 'one Back leaves #/a');
    assert.strictEqual(router.currentRoute.hash, '#/');

    router.destroy();
  });
  console.log('  ✅ passed');
}

async function testBrowserDeniedBackKeepsHistory() {
  console.log('🧪 Browser: a denied Back leaves every history entry in place...');
  await withBrowserHistory(async (win, delegate) => {
    const { routes, guard, arm } = unsavedChanges('#/a');
    const router = makeRouter(delegate, routes);
    router.beforeEach(guard);
    await settle();
    await visit(router, ['#/a', '#/b', '#/c']);
    win.history.back();
    await settle();
    assert.strictEqual(router.currentRoute.hash, '#/b');

    arm();
    await quietly(async () => {
      win.history.back();
      await settle();
    });
    assert.deepStrictEqual(win.entries(), ['#/', '#/a', '#/b', '#/c'], '#/c must not be deleted');
    assert.strictEqual(win.index(), 2, 'the user stays on #/b');
    assert.strictEqual(router.currentRoute.hash, '#/b');

    win.history.forward();
    await settle();
    assert.strictEqual(router.currentRoute.hash, '#/c', 'Forward still reaches #/c');

    router.destroy();
  });
  console.log('  ✅ passed');
}

async function testBrowserDeniedForwardKeepsHistory() {
  console.log('🧪 Browser: a denied Forward leaves every history entry in place...');
  await withBrowserHistory(async (win, delegate) => {
    const { routes, guard, arm } = unsavedChanges('#/c');
    const router = makeRouter(delegate, routes);
    router.beforeEach(guard);
    await settle();
    await visit(router, ['#/a', '#/b', '#/c']);
    win.history.back();
    await settle();

    arm();
    await quietly(async () => {
      win.history.forward();
      await settle();
    });
    assert.deepStrictEqual(win.entries(), ['#/', '#/a', '#/b', '#/c']);
    assert.strictEqual(win.index(), 2, 'the user stays on #/b');

    win.history.back();
    await settle();
    assert.strictEqual(router.currentRoute.hash, '#/a', 'Back still reaches #/a');

    router.destroy();
  });
  console.log('  ✅ passed');
}

async function testBrowserLinkNavigationIsCounted() {
  console.log('🧪 Browser: a hash change the router did not make still counts as a new entry...');
  await withBrowserHistory(async (win, delegate) => {
    const router = makeRouter(delegate, ROUTES);
    await settle();
    // An <a href="#/a"> or a typed URL sets the hash without the router.
    win.location.hash = '#/a';
    await settle();
    await quietly(async () => {
      win.location.hash = '#/denied';
      await settle();
    });
    assert.strictEqual(win.location.hash, '#/a');
    assert.strictEqual(win.index(), 1);

    win.history.back();
    await settle();
    assert.strictEqual(router.currentRoute.hash, '#/', 'one Back leaves #/a');

    router.destroy();
  });
  console.log('  ✅ passed');
}

async function testBrowserKeepsApplicationHistoryState() {
  console.log('🧪 Browser: the position is added to history.state without dropping what is there...');
  await withBrowserHistory(async (win, delegate) => {
    win.history.replaceState({ scroll: 120 });
    const router = makeRouter(delegate, ROUTES);
    await settle();
    assert.strictEqual(win.history.state.scroll, 120, 'the application state survives');
    assert.strictEqual(delegate.getHistoryIndex(), 0);

    await visit(router, ['#/a']);
    assert.strictEqual(delegate.getHistoryIndex(), 1);
    router.navigate('#/b', { replace: true });
    await settle();
    assert.strictEqual(delegate.getHistoryIndex(), 1, 'a replaced entry keeps its position');

    router.destroy();
  });
  console.log('  ✅ passed');
}

async function runTests() {
  setupDOMMock();
  try {
    await testMemoryDeniedNavigationBackLeaves();
    await testMemoryCancelledNavigationBackLeaves();
    await testMemoryDeniedBackKeepsHistory();
    await testMemoryDeniedForwardKeepsHistory();
    await testMemoryDeniedJumpReturnsByTheSameDistance();
    await testMemoryDeniedReplaceNavigationRestoresInPlace();
    await testMemoryFailedNavigationReturns();
    await testMemoryDeniedRouteCanBeRetried();
    await testMemoryDeniedNavigationReturnsPastAnotherRouter();
    await testBrowserDeniedNavigationBackLeaves();
    await testBrowserDeniedBackKeepsHistory();
    await testBrowserDeniedForwardKeepsHistory();
    await testBrowserLinkNavigationIsCounted();
    await testBrowserKeepsApplicationHistoryState();
  } finally {
    teardownDOMMock();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
