/**
 * @file routerScrollBehavior.test.js
 * @description Where the reader is after a navigation (issue #2587): the
 * default policy, the `scrollBehavior` option and the positions recorded per
 * history entry.
 *
 * The browser delegate runs against a window that models the session history
 * and the scroll offset the way a browser does: a new entry has a `null`
 * state, a traversal is asynchronous, `history.state` already belongs to the
 * entry reached when `hashchange` fires, and with `scrollRestoration: 'auto'`
 * the browser has moved the window by then.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../helpers/register-happy-dom.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { AvenxRouter } from '../../lib/core/runtime/AvenxRouter.js';
import { RouteMatcher } from '../../lib/core/runtime/RouteMatcher.js';
import { BrowserNavigationDelegate, MemoryNavigationDelegate } from '../../lib/core/runtime/navigation/index.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';

const domWindow = globalThis.window;

/**
 * Lets everything in progress finish. Counts turns of the event loop rather
 * than time, so a loaded machine only makes it slower.
 * @param {number} [turns] - Turns to wait for.
 */
async function wait(turns = 20) {
  for (let i = 0; i < turns; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * A promise with its resolver.
 * @returns {{ promise: Promise<any>, resolve: Function }} The pair.
 */
function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * Installs a window with a session history and a scroll offset as the global
 * one. Passing the `session` of an earlier window models a reload.
 * @param {object} [session] - Session history to continue.
 * @returns {object} Controls and the recorded scrolls.
 */
function openWindow(session = { entries: [{ hash: '#/', state: null, native: 'auto', offset: 0 }], index: 0 }) {
  const listeners = new Map();
  const offset = { left: 0, top: 0 };
  const scrolls = [];
  const current = () => session.entries[session.index];
  const emit = (type) => {
    for (const listener of [...(listeners.get(type) || [])]) listener({ type });
  };
  const visit = (hash, replace) => {
    if (hash === current().hash) return;
    current().offset = offset.top;
    const entry = { hash, state: null, native: current().native, offset: 0 };
    if (replace) {
      session.entries[session.index] = entry;
    } else {
      session.entries.splice(++session.index);
      session.entries.push(entry);
    }
    setTimeout(() => emit('hashchange'), 0);
  };
  const history = {
    get state() {
      return current().state;
    },
    replaceState(state) {
      current().state = structuredClone(state);
    },
    get scrollRestoration() {
      return current().native;
    },
    set scrollRestoration(value) {
      current().native = value;
    },
    back() {
      this.go(-1);
    },
    forward() {
      this.go(1);
    },
    go(delta) {
      setTimeout(() => {
        const target = session.index + delta;
        if (!session.entries[target]) return;
        const previous = current();
        previous.offset = offset.top;
        session.index = target;
        if (current().native === 'auto') offset.top = current().offset;
        if (current().hash !== previous.hash) emit('hashchange');
      }, 0);
    },
  };
  const overrides = {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener: (type, listener) => listeners.get(type)?.delete(listener),
    location: {
      get hash() {
        return current().hash;
      },
      set hash(hash) {
        visit(hash, false);
      },
      replace: (hash) => visit(hash, true),
    },
    history,
    requestAnimationFrame: (callback) => setTimeout(callback, 0),
    scrollTo(x, y) {
      const to = typeof x === 'object' ? x : { left: x, top: y };
      scrolls.push(to);
      offset.left = to.left ?? offset.left;
      offset.top = to.top ?? offset.top;
    },
    __avenx_routers: undefined,
  };
  globalThis.window = new Proxy(overrides, {
    get(target, key) {
      if (key === 'scrollX') return offset.left;
      if (key === 'scrollY') return offset.top;
      return key in target ? target[key] : Reflect.get(domWindow, key, domWindow);
    },
  });
  // The offset of an element is what its `data-top` says.
  domWindow.HTMLElement.prototype.scrollIntoView = function (options) {
    scrolls.push({ el: this.id, behavior: options.behavior });
    offset.top = Number(this.getAttribute('data-top'));
  };
  return {
    session,
    scrolls,
    history,
    listeners,
    read: (top) => {
      offset.top = top;
    },
    top: () => offset.top,
    link: (hash) => visit(hash, false),
    emit,
  };
}

/** Restores the plain happy-dom window. */
function closeWindow() {
  delete domWindow.HTMLElement.prototype.scrollIntoView;
  globalThis.window = domWindow;
  document.body.innerHTML = '';
}

/**
 * A page with two headings a fragment can name.
 * @returns {typeof AvenxPage} A new class, so two pages are never the same one.
 */
function page() {
  return class extends AvenxPage {
    render() {
      return '<div><h2 id="setup" data-top="300">Setup</h2><h2 id="2-é" data-top="600">Two</h2></div>';
    }
  };
}

/**
 * Creates an application with pages Home, List, Detail and Docs.
 * @param {object} [options] - Router options.
 * @param {object} [routes] - Routes added to the common ones.
 * @param {string} [id] - Id of the target element.
 * @param {object} [pages] - Pages added to the common ones.
 * @returns {{ app: AvenxApp, router: AvenxRouter }} The application and its router.
 */
function start(options = {}, routes = {}, id = 'app', pages = {}) {
  if (!document.getElementById(id)) {
    const target = document.createElement('div');
    target.id = id;
    document.body.appendChild(target);
  }
  const app = new AvenxApp({ target: `#${id}` });
  const all = { Home: page(), List: page(), Detail: page(), Docs: page(), ...pages };
  for (const [name, PageClass] of Object.entries(all)) app.registerPage(name, PageClass);
  const router = app.initRouter(
    { '/': 'Home', '/list': 'List', '/detail/:id': 'Detail', '/docs': 'Docs', ...routes },
    options,
  );
  return { app, router };
}

/**
 * Runs a test against a modelled browser window and cleans up after it.
 * @param {string} name - The test's name.
 * @param {function(object): Promise<void>} fn - Receives the window's controls.
 */
function browserTest(name, fn) {
  test(name, async () => {
    const win = openWindow();
    try {
      await fn(win);
    } finally {
      for (const router of [...(window.__avenx_routers || [])]) router.destroy?.();
      closeWindow();
    }
  });
}

/**
 * Collects log messages while `fn` runs.
 * @param {function(string[]): Promise<void>} fn - Receives the messages.
 */
async function withLogs(fn) {
  const logs = [];
  const { transports } = logger.config;
  logger.configure({ transports: [(_level, _formatted, args) => logs.push(args.map(String).join(' '))] });
  try {
    await fn(logs);
  } finally {
    logger.configure({ transports });
  }
}

test('RouteMatcher reads the fragment and leaves it out of matching', () => {
  const routes = { '/docs/:page': 'Docs' };
  const match = RouteMatcher.matchRoute(routes, '#/docs/routing?tab=a#keep%20alive');
  assert.equal(match.fragment, 'keep alive');
  assert.equal(match.normalizedHash, '#/docs/routing?tab=a');
  assert.deepEqual(match.params, { page: 'routing', query: { tab: 'a' } });
  assert.equal(RouteMatcher.matchRoute(routes, '#/docs/routing').fragment, '');
  assert.equal(RouteMatcher.matchRoute(routes, '#/w/docs/routing#x', { prefix: '/w' }).fragment, 'x');
  assert.equal(RouteMatcher.matchRoute(routes, '#/docs/a#%E0%A4%A').fragment, '%E0%A4%A');
  assert.equal(RouteMatcher.matchRoute(routes, '#/docs/a#b#c').fragment, 'b#c');
});

browserTest('default: top on a new page, restore on Back and Forward', async (win) => {
  const { router } = start();
  await wait();
  router.navigate('/list');
  await wait();
  win.read(500);
  // A plain link: the router hears of it only once the entry has changed.
  win.link('#/detail/1');
  await wait();
  assert.equal(win.top(), 0);

  win.read(120);
  router.back();
  await wait();
  assert.equal(win.top(), 500);
  router.forward();
  await wait();
  assert.equal(win.top(), 120);
});

browserTest('a position belongs to a history entry, not to a hash', async (win) => {
  const { router } = start();
  await wait();
  router.navigate('/list');
  await wait();
  win.read(100);
  router.navigate('/docs');
  await wait();
  router.navigate('/list');
  await wait();
  assert.equal(win.top(), 0, 'a second visit to the same URL is a new entry');
  win.read(900);
  for (const [step, top] of [
    [-1, 0],
    [-1, 100],
    [1, 0],
    [1, 900],
  ]) {
    router.go(step);
    await wait();
    assert.equal(win.top(), top);
  }
});

browserTest('a new entry does not inherit the position of the one it removed', async (win) => {
  const seen = [];
  const { router } = start({ scrollBehavior: (to, from, saved) => void seen.push([to.hash, saved]) });
  await wait();
  router.navigate('/list');
  await wait();
  win.read(700);
  router.back();
  await wait();
  router.navigate('/docs');
  await wait();
  assert.deepEqual(seen.at(-1), ['#/docs', null]);
});

browserTest('scrollBehavior gets the routes and the saved position, and decides', async (win) => {
  const calls = [];
  let answer;
  const { router } = start({
    scrollBehavior(to, from, saved) {
      calls.push({ to: to.hash, from: from && from.hash, fragment: to.fragment, saved });
      return answer;
    },
  });
  await wait();
  assert.deepEqual(calls.pop(), { to: '#/', from: null, fragment: '', saved: null });
  assert.deepEqual(win.scrolls, [], 'returning nothing leaves the scroll alone');

  win.read(40);
  answer = { top: 77 };
  router.navigate('/list#setup');
  await wait();
  assert.deepEqual(calls.pop(), { to: '#/list', from: '#/', fragment: 'setup', saved: null });
  assert.equal(win.top(), 77);

  answer = { el: '#setup', behavior: 'smooth' };
  router.navigate('/docs');
  await wait();
  assert.deepEqual(win.scrolls.at(-1), { el: 'setup', behavior: 'smooth' });

  answer = { top: 5, behavior: 'smooth' };
  router.back();
  await wait();
  assert.deepEqual(calls.pop().saved, { left: 0, top: 77 });
  assert.deepEqual(win.scrolls.at(-1), { left: undefined, top: 5, behavior: 'smooth' });

  const count = win.scrolls.length;
  for (const nothing of [null, false, { el: '#missing' }, { el: '[data-none]' }]) {
    answer = nothing;
    router.navigate(`/detail/${Math.random()}`);
    await wait();
  }
  assert.equal(win.scrolls.length, count);
});

browserTest('a fragment scrolls to its element, within a page and after a lazy page', async (win) => {
  const loaded = deferred();
  const { router } = start({}, { '/lazy': { page: 'Lazy', loader: () => loaded.promise } });
  await wait();
  router.navigate('/lazy#setup');
  await wait();
  assert.equal(
    win.scrolls.some((scroll) => scroll.el),
    false,
    'not before the page is there',
  );
  loaded.resolve({ default: page() });
  await wait();
  assert.equal(win.top(), 300);
  assert.equal(router.currentRoute.fragment, 'setup');
  assert.equal(router.currentRoute.hash, '#/lazy');

  win.read(350);
  router.navigate(`/lazy#${encodeURIComponent('2-é')}`);
  await wait();
  assert.equal(win.top(), 600, 'an id that is not a valid selector');
  router.navigate('/lazy#nowhere');
  await wait();
  assert.equal(win.top(), 600, 'an unknown fragment does not move the page shown');
  router.go(-2);
  await wait();
  assert.equal(win.top(), 350);
  router.navigate('/docs#nowhere');
  await wait();
  assert.equal(win.top(), 0, 'a new page starts at the top');
});

browserTest('a refused navigation neither scrolls nor records', async (win) => {
  const verdict = { value: false };
  const { router } = start({}, { '/secret': { page: 'Docs', guards: [() => verdict.value] } });
  await withLogs(async () => {
    await wait();
    router.navigate('/list');
    await wait();
    win.read(400);
    const count = win.scrolls.length;
    router.navigate('/secret');
    await wait(40);
    assert.equal(router.currentRoute.hash, '#/list');
    assert.equal(win.scrolls.length, count);

    // The refused entry is still ahead. Allowed now, it is a first visit.
    verdict.value = true;
    router.forward();
    await wait();
    assert.equal(win.top(), 0);
    router.back();
    await wait();
    assert.equal(win.top(), 400);
  });
});

browserTest('a redirect is a new page and the entry left keeps its position', async (win) => {
  const { router } = start({}, { '/old': { redirect: '/docs' }, '/in': { page: 'List', guards: [() => '#/docs'] } });
  await wait();
  for (const hash of ['/old', '/in']) {
    win.read(250);
    router.navigate(hash);
    await wait(40);
    assert.equal(router.currentRoute.hash, '#/docs');
    assert.equal(win.top(), 0);
    win.read(60);
    router.back();
    await wait();
    assert.equal(win.top(), 250);
  }
});

browserTest('a superseded navigation records nothing for its own entry', async (win) => {
  const slow = deferred();
  const { router } = start({}, { '/slow': { page: 'Slow', loader: () => slow.promise } });
  await wait();
  router.navigate('/list');
  await wait();
  win.read(100);
  router.navigate('/slow');
  await wait();
  win.read(180); // The list is still on screen and still scrolls.
  router.navigate('/docs');
  await wait();
  slow.resolve({ default: page() });
  await wait();
  assert.equal(router.currentRoute.hash, '#/docs');
  win.read(33);
  router.back();
  await wait();
  assert.equal(router.currentRoute.hash, '#/slow');
  assert.equal(win.top(), 0, 'the slow page was never scrolled');
  router.back();
  await wait();
  assert.equal(win.top(), 180);
});

browserTest('leaving before the scroll was applied does not record the old offset', async (win) => {
  const { router } = start();
  await wait();
  win.read(800);
  router.afterEach((to) => {
    if (to.hash === '#/list') router.navigate('/docs');
  });
  router.navigate('/list');
  await wait(40);
  assert.equal(router.currentRoute.hash, '#/docs');
  const seen = [];
  router.options = { scrollBehavior: (to, from, saved) => void seen.push(saved) };
  router.go(-2);
  await wait();
  assert.deepEqual(seen, [{ left: 0, top: 800 }]);
  router.go(2);
  await wait();
  router.back();
  await wait();
  assert.equal(seen.at(-1), null);
});

browserTest('in-place parameter updates record per entry', async (win) => {
  const { router } = start({
    scrollBehavior(to, from, saved) {
      if (saved) return saved;
      return to.page === from?.page ? null : { top: 0 };
    },
  });
  await wait();
  router.navigate('/detail/1');
  await wait();
  win.read(210);
  router.navigate('/detail/2');
  await wait();
  assert.equal(win.top(), 210, 'the policy leaves an update alone');
  win.read(420);
  router.back();
  await wait();
  assert.equal(win.top(), 210);
});

browserTest('a promise is awaited, and dropped once a newer navigation starts', async (win) => {
  let pending = deferred();
  const { router } = start({ scrollBehavior: (to) => (to.hash === '#/' ? undefined : pending.promise) });
  await wait();
  router.navigate('/list');
  await wait();
  assert.equal(win.top(), 0);
  pending.resolve({ top: 90 });
  await wait();
  assert.equal(win.top(), 90);

  const first = (pending = deferred());
  router.navigate('/docs');
  await wait();
  const gate = deferred();
  router.beforeEach(() => gate.promise);
  router.navigate('/detail/1');
  await wait();
  first.resolve({ top: 999 });
  await wait();
  assert.equal(win.top(), 90, 'dropped while the newer navigation is still at its guards');
  gate.resolve(true);
});

browserTest('a policy that throws or rejects is logged and does not stop the navigation', async (win) => {
  let result = () => {
    throw new Error('sync');
  };
  await withLogs(async (logs) => {
    const { router } = start({ scrollBehavior: () => result() });
    await wait();
    result = () => Promise.reject(new Error('async'));
    router.navigate('/list');
    await wait();
    assert.equal(router.currentRoute.hash, '#/list');
    assert.equal(logs.filter((line) => line.includes('Error in scrollBehavior')).length, 2);
    assert.deepEqual(win.scrolls, []);
  });
});

browserTest('out-in: scrolls after the old page has left and the new one mounted', async (win) => {
  const { app, router } = start({ transition: 'fade', transitionMode: 'out-in' });
  await wait(40);
  const gate = deferred();
  const { mountPage } = app;
  app.mountPage = async (...args) => {
    await gate.promise;
    return mountPage.apply(app, args);
  };
  win.read(640);
  const count = win.scrolls.length;
  router.navigate('/list');
  await wait(40);
  assert.equal(win.scrolls.length, count, 'the old page does not jump while it leaves');
  gate.resolve();
  const until = Date.now() + 5000;
  while (win.scrolls.length === count && Date.now() < until) await wait();
  assert.equal(win.top(), 0);
  assert.ok(app.activePage instanceof app.pages.get('List'));
});

browserTest('waits for a page whose predecessor delays leaving with onBeforeLeave', async () => {
  const gate = deferred();
  const Slow = class extends page() {
    onBeforeLeave() {
      return gate.promise;
    }
  };
  const mounted = [];
  const { app, router } = start(
    { scrollBehavior: () => void mounted.push(app.activePage?.constructor) },
    { '/leaving': 'Leaving' },
    'app',
    { Leaving: Slow },
  );
  await wait();
  router.navigate('/leaving');
  await wait();
  mounted.length = 0;
  router.navigate('/list');
  await wait();
  assert.equal(mounted.length, 0, 'the new page is not there yet');
  gate.resolve();
  await wait(40);
  assert.deepEqual(mounted, [app.pages.get('List')]);
});

browserTest('a keep-alive page restored from the cache recovers its position on Back', async (win) => {
  const { app, router } = start({ keepAlive: true });
  await wait();
  router.navigate('/list');
  await wait();
  const list = app.activePage;
  win.read(1500);
  router.navigate('/docs');
  await wait();
  assert.equal(win.top(), 0);
  router.back();
  await wait();
  assert.equal(app.activePage, list, 'the same instance');
  assert.equal(win.top(), 1500);
});

browserTest('positions survive a reload next to the state of the application', async (win) => {
  start();
  await wait();
  win.read(150);
  win.link('#/list');
  await wait();
  win.read(310);
  win.history.replaceState({ ...win.history.state, mine: 'kept' });
  // A browser reloading ignores what pagehide writes, so this must not need it.
  win.emit('scroll');
  await new Promise((resolve) => setTimeout(resolve, 260));
  const { state } = win.history;
  assert.equal(state.mine, 'kept');
  assert.equal(state.__avenxHistoryIndex, 1);

  // The new document starts at the top with the same session history.
  const reloaded = openWindow(win.session);
  document.body.innerHTML = '';
  const { router } = start();
  await wait();
  assert.equal(reloaded.top(), 310);
  router.back();
  await wait();
  assert.equal(reloaded.top(), 150);
  router.go(1);
  await wait();
  router.destroy();
  assert.equal(reloaded.history.scrollRestoration, 'auto', "'manual' was this router's doing before the reload");
});

browserTest('history.scrollRestoration is manual while a router scrolls, then restored', async (win) => {
  const { router } = start();
  await wait();
  assert.equal(win.history.scrollRestoration, 'manual');
  const second = start({ scrollBehavior: () => null, prefix: '/w' }, {}, 'widget').router;
  await wait();
  router.destroy();
  assert.equal(win.history.scrollRestoration, 'manual', 'the other router still scrolls');
  second.destroy();
  assert.equal(win.history.scrollRestoration, 'auto');
  assert.equal(win.listeners.get('pagehide').size, 0);
});

browserTest('scrollBehavior: false turns scrolling off, and scrollRestoration works as before', async (win) => {
  const off = start({ scrollBehavior: false, scrollRestoration: 'top' }).router;
  await wait();
  win.read(70);
  off.navigate('/list');
  await wait();
  assert.deepEqual(win.scrolls, []);
  assert.equal(win.history.scrollRestoration, 'auto');
  off.destroy();

  const top = start({ scrollRestoration: 'top' }).router;
  await wait();
  win.read(70);
  top.navigate('/docs');
  await wait();
  win.read(80);
  top.back();
  await wait();
  assert.equal(win.top(), 0, "'top' ignores the direction, as before");
  top.destroy();
  assert.equal(win.history.scrollRestoration, 'auto');
});

browserTest('an embedded prefixed router leaves the window alone and does not confuse the host', async (win) => {
  const host = start().router;
  const widget = start({ prefix: '/w' }, {}, 'widget').router;
  await wait();
  host.navigate('/list');
  await wait();
  win.read(500);
  const count = win.scrolls.length;
  widget.navigate('/docs');
  await wait();
  widget.navigate('/detail/1');
  await wait();
  host.go(-2);
  await wait();
  assert.equal(win.scrolls.length, count, 'the host page never went away');

  widget.navigate('/docs');
  await wait();
  host.navigate('/docs');
  await wait();
  assert.equal(win.top(), 0);
  host.go(-2);
  await wait();
  assert.equal(host.currentRoute.hash, '#/list');
  assert.equal(win.top(), 500);
});

browserTest('two routers agree on which entries are new', async () => {
  const seen = [];
  const host = start().router;
  const widget = start(
    { prefix: '/w', scrollBehavior: (to, from, saved) => void seen.push(saved) },
    {},
    'widget',
  ).router;
  await wait();
  widget.navigate('/list');
  await wait();
  window.scrollTo(0, 45);
  host.back();
  await wait();
  // Written by the host's delegate first, so to the widget's it has a position already.
  host.navigate('/w/docs');
  await wait();
  assert.equal(widget.currentRoute.hash, '#/docs');
  assert.equal(seen.at(-1), null);
});

browserTest('the only router on the page scrolls the window, prefix or not', async (win) => {
  const { router } = start({ prefix: '/base' });
  router.navigate('/list');
  await wait();
  win.read(90);
  router.navigate('/docs');
  await wait();
  assert.equal(win.top(), 0);
});

browserTest('scrollElement scrolls a panel and not the window', async (win) => {
  start();
  const { router } = start({ prefix: '/w', scrollElement: '#widget' }, {}, 'widget');
  await wait();
  const panel = document.getElementById('widget');
  router.navigate('/list');
  await wait();
  win.read(222);
  const count = win.scrolls.length;
  panel.scrollTop = 130;
  router.navigate('/docs');
  await wait();
  assert.equal(panel.scrollTop, 0);
  router.back();
  await wait();
  assert.equal(panel.scrollTop, 130);

  const rect = (top) => () => ({ top });
  panel.getBoundingClientRect = rect(50);
  const { getBoundingClientRect } = domWindow.HTMLElement.prototype;
  domWindow.HTMLElement.prototype.getBoundingClientRect = rect(90);
  router.navigate('/list#setup');
  await wait();
  domWindow.HTMLElement.prototype.getBoundingClientRect = getBoundingClientRect;
  assert.equal(panel.scrollTop, 170, '130 plus the 40 between the panel and the heading');
  assert.equal(win.scrolls.length, count);
  assert.equal(win.top(), 222);
});

test('memory delegate: restores on Back; delegates without positions still scroll', async () => {
  const win = openWindow();
  try {
    const { router } = start({ mode: 'memory' });
    await wait();
    win.read(60);
    router.navigate('/list');
    await wait();
    assert.equal(win.top(), 0);
    router.back();
    await wait();
    assert.equal(win.top(), 60);
    router.forward();
    await wait();
    assert.equal(win.top(), 0);
    assert.equal(win.history.scrollRestoration, 'auto', 'its entries are not the browser’s');
    router.destroy();

    /** Reports hashes and nothing else. */
    class Plain extends MemoryNavigationDelegate {
      getHistoryIndex() {
        return null;
      }
    }
    // Written before the scroll methods existed.
    const delegate = new Plain('#/');
    Object.defineProperty(delegate, 'navigationType', { value: undefined, writable: true });
    const plain = start({ delegate }).router;
    await wait();
    win.read(60);
    plain.navigate('/list');
    await wait();
    assert.equal(win.top(), 0);
    win.read(61);
    plain.back();
    await wait();
    assert.equal(win.top(), 0, 'nothing is known about the entry');
    plain.destroy();
  } finally {
    closeWindow();
  }
});

browserTest('leaving for another document stores the position at once', async (win) => {
  const { router } = start();
  await wait();
  win.read(42);
  win.emit('pagehide');
  assert.deepEqual(win.history.state.__avenxScrollPositions, {
    '#native': 'auto',
    '': { 0: { left: 0, top: 42 } },
  });
  router.destroy();
  assert.equal(win.listeners.get('scroll').size, 0);
});

test('without a window or window.scrollTo the policy is not called', async () => {
  let calls = 0;
  delete globalThis.window;
  assert.equal(
    new BrowserNavigationDelegate().trackScroll('', () => ({}), true),
    undefined,
  );
  const options = { mode: 'memory', scrollBehavior: () => void calls++ };
  const app = { mountPage() {} };
  const run = async (extra) => {
    const router = new AvenxRouter(app, { '/': 'Home', '/a': 'A' }, { ...options, ...extra });
    router.start();
    await wait();
    router.navigate('/a');
    router.back();
    await wait();
    router.destroy();
  };
  try {
    delete globalThis.window;
    await run({});
    await run({ scrollElement: '#panel' });
    globalThis.window = { requestAnimationFrame: (callback) => setTimeout(callback, 0) };
    await run({});
  } finally {
    globalThis.window = domWindow;
  }
  assert.equal(calls, 0);
});
