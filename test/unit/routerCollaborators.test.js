import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createGuardContext,
  isGuardControlObject,
  buildGuardRedirectPath,
  runGuards,
  runAfterHooks,
} from '../../lib/core/runtime/router/guards.js';
import { applyTitle, applyScrollRestoration, applyA11y } from '../../lib/core/runtime/router/presentation.js';
import {
  normalizeTargetHash,
  routeMeta,
  resolvePage,
  collectGuards,
  buildTargetRoute,
  snapshotRoute,
  resolveTransition,
  resolveKeepAlive,
} from '../../lib/core/runtime/router/resolve.js';
import { GuardContext } from '../../lib/core/runtime/AvenxGuard.js';
import { AvenxRouter } from '../../lib/core/runtime/AvenxRouter.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';

/**
 * Runs `fn` with the shared logger writing into an array instead of the console.
 * @param {function(Array<{level: string, text: string}>): *} fn - The test body.
 * @returns {Promise<*>} The body's result.
 */
async function withCapturedLogs(fn) {
  const logs = [];
  const previous = logger.config.transports;
  logger.configure({
    transports: [(level, _formatted, args) => logs.push({ level, text: args.map(String).join(' ') })],
  });
  try {
    return await fn(logs);
  } finally {
    logger.configure({ transports: previous });
  }
}

const to = { hash: '#/admin', path: '/admin', page: 'Admin', params: {}, query: {}, meta: {} };
const from = { hash: '#/', path: '/', page: 'Home', params: {}, query: {}, meta: {} };

/**
 * Guard environment with a counting context factory and an optional registry.
 * @param {object} [registry] - Guards by name.
 * @param {object} [options] - Router options.
 * @returns {{ env: object, contexts: GuardContext[] }} The environment and the contexts it built.
 */
function guardEnv(registry = {}, options = {}) {
  const contexts = [];
  const env = {
    createContext: () => {
      const context = createGuardContext({ bridges: { session: 'b' } }, { name: 'router' });
      contexts.push(context);
      return context;
    },
    lookupGuard: (name) => registry[name],
    options,
  };
  return { env, contexts };
}

test('router/guards: allows when every guard allows, in order, with a fresh context per guard', async () => {
  const calls = [];
  /** Class guard. */
  class ClassGuard {
    /**
     * @param {GuardContext} context - Guard context.
     */
    constructor(context) {
      calls.push(['construct', context instanceof GuardContext]);
    }
    /** @returns {boolean} Allows. */
    canActivate() {
      calls.push('class');
      return true;
    }
  }
  const guards = [
    (t, f, context) => {
      calls.push(['fn', t.hash, f.hash, context.bridges.session]);
      return true;
    },
    ClassGuard,
    { canActivate: async () => (calls.push('instance'), true) },
    'named',
    { notAGuard: true },
  ];
  const { env, contexts } = guardEnv({ named: () => (calls.push('named'), true) });

  const result = await runGuards(guards, to, from, env);

  assert.equal(result, true);
  assert.deepEqual(calls, [['fn', '#/admin', '#/', 'b'], ['construct', true], 'class', 'instance', 'named']);
  assert.equal(contexts.length, 5);
  assert.equal(new Set(contexts).size, 5);
});

test('router/guards: false denies and stops the chain', async () => {
  let laterRan = false;
  const { env } = guardEnv();
  const result = await runGuards([() => false, () => (laterRan = true)], to, from, env);
  assert.equal(result, false);
  assert.equal(laterRan, false);
});

test('router/guards: a string or control object redirects and stops the chain', async () => {
  let laterRan = false;
  const later = () => (laterRan = true);
  const { env } = guardEnv();

  assert.equal(await runGuards([() => '#/login', later], to, from, env), '#/login');
  const redirect = { redirect: '#/login', query: { next: '/admin' } };
  assert.equal(await runGuards([async () => redirect, later], to, from, env), redirect);
  const cancel = { cancel: true, silent: true };
  assert.equal(await runGuards([() => cancel, later], to, from, env), cancel);
  assert.equal(laterRan, false);
});

test('router/guards: undefined warns and continues; an object that is not a control object continues', async () => {
  await withCapturedLogs(async (logs) => {
    const { env } = guardEnv();
    const result = await runGuards([() => undefined, () => ({ cancel: false }), () => true], to, from, env);
    assert.equal(result, true);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].level, 'warn');
    assert.match(logs[0].text, new RegExp(AvenxErrorCodes.ROUTER_GUARD_UNDEFINED_RETURN));
  });
});

test('router/guards: a guard that throws or rejects denies with an error log', async () => {
  await withCapturedLogs(async (logs) => {
    const { env } = guardEnv();
    assert.equal(
      await runGuards(
        [
          () => {
            throw new Error('sync boom');
          },
        ],
        to,
        from,
        env,
      ),
      false,
    );
    assert.equal(await runGuards([() => Promise.reject(new Error('async boom'))], to, from, env), false);
    assert.equal(logs.filter((l) => l.level === 'error').length, 2);
    assert.ok(logs.every((l) => l.text.includes(AvenxErrorCodes.ROUTER_GUARD_ERROR)));
  });
});

test('router/guards: an unregistered guard name denies without running later guards', async () => {
  await withCapturedLogs(async (logs) => {
    let laterRan = false;
    const { env } = guardEnv();
    const result = await runGuards(['missing', () => (laterRan = true)], to, from, env);
    assert.equal(result, false);
    assert.equal(laterRan, false);
    assert.match(logs[0].text, /Route guard "missing" for "#\/admin" is a string and is not registered/);
  });
});

test('router/guards: a guard slower than guardTimeout rejects with ROUTER_GUARD_TIMEOUT', async () => {
  const { env } = guardEnv({}, { guardTimeout: 10 });
  let laterRan = false;
  await assert.rejects(
    runGuards([() => new Promise(() => {}), () => (laterRan = true)], to, from, env),
    (err) => err.code === AvenxErrorCodes.ROUTER_GUARD_TIMEOUT,
  );
  assert.equal(laterRan, false);
});

test('router/guards: isGuardControlObject and buildGuardRedirectPath', () => {
  assert.equal(isGuardControlObject({ cancel: true }), true);
  assert.equal(isGuardControlObject({ redirect: '#/x' }), true);
  assert.equal(isGuardControlObject({ redirect: '' }), true);
  assert.equal(isGuardControlObject({ cancel: 1 }), false);
  assert.equal(isGuardControlObject(null), false);
  assert.equal(isGuardControlObject('#/x'), false);

  assert.equal(buildGuardRedirectPath({ redirect: '#/login' }), '#/login');
  assert.equal(
    buildGuardRedirectPath({ redirect: '#/login?a=1', state: { from: '/admin', skip: null }, query: { a: 2 } }),
    '#/login?a=2&from=%2Fadmin',
  );
});

test('router/guards: after hooks run in order and a failing hook does not stop the rest', async () => {
  await withCapturedLogs(async (logs) => {
    const calls = [];
    runAfterHooks(
      [
        (t, f) => calls.push(['first', t.hash, f.hash]),
        () => {
          throw new Error('hook boom');
        },
        () => Promise.reject(new Error('async hook boom')),
        () => calls.push('last'),
      ],
      to,
      from,
    );
    await Promise.resolve();
    assert.deepEqual(calls, [['first', '#/admin', '#/'], 'last']);
    assert.equal(logs.filter((l) => l.level === 'error').length, 2);
  });
});

test('router/presentation: applyTitle wraps the resolved title in titlePrefix and titleSuffix', async () => {
  const titles = [];
  const setTitle = (t) => titles.push(t);
  const options = { titlePrefix: 'App | ', titleSuffix: ' !' };

  applyTitle({ title: 'Home' }, {}, options, setTitle);
  applyTitle({ title: (params) => `User ${params.id}` }, { id: '7' }, options, setTitle);
  applyTitle({ title: 'Bare' }, {}, {}, setTitle);
  applyTitle('Home', {}, options, setTitle);
  applyTitle({ title: () => 42 }, {}, options, setTitle);
  applyTitle({ page: 'NoTitle' }, {}, options, setTitle);
  assert.deepEqual(titles, ['App | Home !', 'App | User 7 !', 'Bare']);

  await withCapturedLogs(async (logs) => {
    applyTitle(
      {
        title: () => {
          throw new Error('title boom');
        },
      },
      {},
      options,
      setTitle,
    );
    assert.equal(titles.length, 3);
    assert.equal(logs[0].level, 'warn');
    assert.match(logs[0].text, new RegExp(AvenxErrorCodes.ROUTE_TITLE_EVALUATION_FAILED));
  });
});

/**
 * Installs a window with a manual animation-frame queue and recorded scrolls.
 * @returns {{ flush: function(): void, scrolls: Array<Array<number>>, setScroll: function(number, number): void, restore: function(): void }} Controls.
 */
function installScrollWindow() {
  const hadWindow = 'window' in globalThis;
  const previous = globalThis.window;
  const frames = [];
  const scrolls = [];
  const position = { x: 0, y: 0 };
  globalThis.window = {
    requestAnimationFrame: (cb) => frames.push(cb),
    scrollTo: (x, y) => scrolls.push([x, y]),
    get scrollX() {
      return position.x;
    },
    get scrollY() {
      return position.y;
    },
  };
  return {
    flush() {
      frames.splice(0).forEach((cb) => cb());
    },
    scrolls,
    setScroll(x, y) {
      position.x = x;
      position.y = y;
    },
    restore() {
      if (hadWindow) globalThis.window = previous;
      else delete globalThis.window;
    },
  };
}

test('router/presentation: applyScrollRestoration scrolls to the top two frames later by default', () => {
  const win = installScrollWindow();
  try {
    applyScrollRestoration({ hash: '#/b' }, { hash: '#/a' }, {}, new Map());
    assert.deepEqual(win.scrolls, []);
    win.flush();
    assert.deepEqual(win.scrolls, []);
    win.flush();
    assert.deepEqual(win.scrolls, [[0, 0]]);
  } finally {
    win.restore();
  }
});

test('router/presentation: applyScrollRestoration in auto mode saves and restores positions', () => {
  const win = installScrollWindow();
  try {
    const positions = new Map();
    const options = { scrollRestoration: 'auto' };

    win.setScroll(0, 400);
    applyScrollRestoration({ hash: '#/b' }, { hash: '#/a' }, options, positions);
    win.flush();
    win.flush();
    assert.deepEqual(positions.get('#/a'), { x: 0, y: 400 });
    assert.deepEqual(win.scrolls, [[0, 0]]);

    win.setScroll(0, 50);
    applyScrollRestoration({ hash: '#/a' }, { hash: '#/b' }, options, positions);
    win.flush();
    win.flush();
    assert.deepEqual(win.scrolls, [
      [0, 0],
      [0, 400],
    ]);
  } finally {
    win.restore();
  }
});

test('router/presentation: applyScrollRestoration does nothing in manual mode or without a window', () => {
  const positions = new Map();
  const hadWindow = 'window' in globalThis;
  const previous = globalThis.window;
  delete globalThis.window;
  try {
    applyScrollRestoration({ hash: '#/b' }, { hash: '#/a' }, { scrollRestoration: 'auto' }, positions);
    assert.equal(positions.size, 0);
  } finally {
    if (hadWindow) globalThis.window = previous;
  }

  const win = installScrollWindow();
  try {
    applyScrollRestoration({ hash: '#/b' }, { hash: '#/a' }, { scrollRestoration: 'manual' }, positions);
    win.flush();
    win.flush();
    assert.deepEqual(win.scrolls, []);
    assert.equal(positions.size, 0);
  } finally {
    win.restore();
  }
});

/**
 * A focusable stand-in element.
 * @param {string} name - Label for assertions.
 * @param {object} [children] - Elements returned by `querySelector`, by selector.
 * @returns {object} The element.
 */
function fakeElement(name, children = {}) {
  const attributes = {};
  return {
    name,
    focused: false,
    querySelector: (selector) => children[selector] || null,
    hasAttribute: (key) => key in attributes,
    setAttribute: (key, value) => (attributes[key] = value),
    getAttribute: (key) => attributes[key],
    focus() {
      this.focused = true;
    },
  };
}

/**
 * Installs a document and a window with a manual animation-frame queue.
 * @param {object} roots - Elements `document.querySelector` returns, by selector.
 * @returns {{ flush: function(): void, restore: function(): void }} Controls.
 */
function installA11yDom(roots) {
  const saved = { window: globalThis.window, document: globalThis.document };
  const had = { window: 'window' in globalThis, document: 'document' in globalThis };
  const frames = [];
  globalThis.window = { requestAnimationFrame: (cb) => frames.push(cb) };
  globalThis.document = {
    title: '',
    body: roots.body || null,
    querySelector: (selector) => roots[selector] || null,
  };
  return {
    flush() {
      frames.splice(0).forEach((cb) => cb());
    },
    restore() {
      for (const key of ['window', 'document']) {
        if (had[key]) globalThis[key] = saved[key];
        else delete globalThis[key];
      }
    },
  };
}

const a11yFocusOnly = { focusOnNavigate: true, announceRouteChanges: false, focusTarget: '[data-ax-page-heading]' };

test('router/presentation: applyA11y leaves the initial-load flag alone without a document', () => {
  const hadDocument = 'document' in globalThis;
  const previous = globalThis.document;
  delete globalThis.document;
  try {
    assert.equal(applyA11y({ a11y: a11yFocusOnly, app: null }, true), true);
  } finally {
    if (hadDocument) globalThis.document = previous;
  }
});

test('router/presentation: applyA11y does not move focus on the initial load', () => {
  const heading = fakeElement('heading');
  const dom = installA11yDom({ '[data-ax-page]': fakeElement('page', { '[data-ax-page-heading]': heading }) });
  try {
    assert.equal(applyA11y({ a11y: a11yFocusOnly, app: null }, true), false);
    dom.flush();
    assert.equal(heading.focused, false);
  } finally {
    dom.restore();
  }
});

test('router/presentation: applyA11y focuses focusTarget in the page instance root first', () => {
  const instanceHeading = fakeElement('instance-heading');
  const domHeading = fakeElement('dom-heading');
  const app = { currentPageInstance: { $el: fakeElement('instance', { '[data-ax-page-heading]': instanceHeading }) } };
  const dom = installA11yDom({ '[data-ax-page]': fakeElement('page', { '[data-ax-page-heading]': domHeading }) });
  try {
    assert.equal(applyA11y({ a11y: a11yFocusOnly, app }, false), false);
    assert.equal(instanceHeading.focused, false, 'focus waits for the next frame');
    dom.flush();
    assert.equal(instanceHeading.focused, true);
    assert.equal(instanceHeading.getAttribute('tabindex'), '-1');
    assert.equal(domHeading.focused, false);
  } finally {
    dom.restore();
  }
});

test('router/presentation: applyA11y falls back to [data-ax-page], then main, then body', () => {
  const cases = [
    ['[data-ax-page]', { '[data-ax-page]': null, main: null, body: null }],
    ['main', { main: null, body: null }],
    ['body', { body: null }],
  ];
  for (const [expected, base] of cases) {
    const heading = fakeElement(`${expected}-heading`);
    const roots = { ...base, [expected]: fakeElement(expected, { '[data-ax-page-heading]': heading }) };
    const dom = installA11yDom(roots);
    try {
      applyA11y({ a11y: a11yFocusOnly, app: { currentPageInstance: null } }, false);
      dom.flush();
      assert.equal(heading.focused, true, `focus lands in ${expected}`);
    } finally {
      dom.restore();
    }
  }
});

test('router/resolve: normalizeTargetHash adds the hash and the router prefix', () => {
  assert.equal(normalizeTargetHash('#/about', {}), '#/about');
  assert.equal(normalizeTargetHash('/about', null), '#/about');
  // Encoded hashes stay encoded (decode-after-parse, #2469).
  assert.equal(normalizeTargetHash('/a%20b', undefined), '#/a%20b');
  assert.equal(normalizeTargetHash('#/about', { prefix: '/admin' }), '#/admin/about');
  assert.equal(normalizeTargetHash('about', { prefix: '/admin' }), '#/admin/about');
  // Malformed percent sequences must not throw (decode-after-parse, #2469).
  assert.doesNotThrow(() => normalizeTargetHash('#/%E0%A4%A', {}));
  assert.equal(normalizeTargetHash('#/%E0%A4%A', {}), '#/%E0%A4%A');
});

test('router/resolve: page, layout, guards and target route of a nested route', () => {
  const globalGuard = () => true;
  const parentGuard = () => true;
  const childGuard = () => true;
  const beforeHooks = [globalGuard];
  const def = { page: 'Settings', guards: [childGuard], meta: { auth: true } };
  const match = {
    matchedRoute: {
      definition: def,
      parent: { definition: { layout: 'AdminLayout', page: 'AdminHome', guards: [parentGuard] } },
    },
    params: { id: '3' },
    query: { tab: 'a' },
    path: '/admin/settings',
    normalizedHash: '#/admin/settings?tab=a',
  };

  const page = resolvePage(match.matchedRoute, def, 1);
  const guards = collectGuards(def, page.parentRouteDef, beforeHooks);
  beforeHooks.push(() => false);

  assert.equal(page.pageName, 'Settings');
  assert.equal(page.layoutRef, 'AdminLayout');
  assert.equal(page.inlineLoader, null);
  assert.deepEqual(guards, [globalGuard, parentGuard, childGuard]);
  assert.deepEqual(buildTargetRoute(match, page.pageName, routeMeta(def)), {
    hash: '#/admin/settings?tab=a',
    path: '/admin/settings',
    page: 'Settings',
    params: { id: '3' },
    query: { tab: 'a' },
    meta: { auth: true },
  });
});

test('router/resolve: meta defaults and inline loader naming', () => {
  assert.deepEqual(routeMeta('Home'), {});
  assert.deepEqual(routeMeta({ meta: 'not an object' }), {});
  assert.deepEqual(collectGuards('Home', null, []), []);

  const loader = () => Promise.resolve({});
  const bare = resolvePage({}, loader, 4);
  assert.equal(bare.inlineLoader, loader);
  assert.equal(bare.pageName, '__lazy_page_4');
  const target = buildTargetRoute({ params: {}, normalizedHash: '#/x' }, bare.pageName, routeMeta(loader));
  assert.deepEqual(target, { hash: '#/x', path: '', page: '__lazy_page_4', params: {}, query: {}, meta: {} });

  const named = resolvePage({}, { page: 'Lazy', loader }, 5);
  assert.equal(named.inlineLoader, loader);
  assert.equal(named.pageName, 'Lazy');

  const parentPage = resolvePage({ parent: { definition: { page: 'Shell' } } }, 'Child', 6);
  assert.equal(parentPage.layoutRef, 'Shell');
  assert.equal(parentPage.inlineLoader, null);
});

test('router/resolve: snapshotRoute detaches the current route', () => {
  assert.equal(snapshotRoute(null), null);
  const current = { hash: '#/a', path: '/a', page: 'A', params: { id: '1' }, query: { q: 'x' }, meta: { m: 1 } };
  const snapshot = snapshotRoute(current);
  assert.deepEqual(snapshot, current);
  assert.notEqual(snapshot.params, current.params);
  assert.notEqual(snapshot.query, current.query);
  assert.notEqual(snapshot.meta, current.meta);
  assert.deepEqual(snapshotRoute({ ...current, meta: undefined }).meta, {});
});

test('router/resolve: route transition and keepAlive override the router defaults', () => {
  assert.equal(resolveTransition({ transition: 'fade' }, { transition: 'slide' }), 'fade');
  assert.equal(resolveTransition('Home', { transition: 'slide' }), 'slide');
  assert.equal(resolveTransition({}, {}), undefined);

  assert.equal(resolveKeepAlive({ keepAlive: false }, { keepAlive: true }), false);
  assert.equal(resolveKeepAlive({ keepAlive: 1 }, {}), true);
  assert.equal(resolveKeepAlive('Home', { keepAlive: true }), true);
  assert.equal(resolveKeepAlive({}, {}), false);
});

test('router/guards: env.options is read for each guard, so a live getter sees a change', async () => {
  let options = { guardTimeout: 5000 };
  const env = {
    createContext: () => createGuardContext(null, null),
    lookupGuard: () => undefined,
    get options() {
      return options;
    },
  };
  await assert.rejects(
    runGuards(
      [
        () => {
          options = { guardTimeout: 10 };
          return true;
        },
        () => new Promise(() => {}),
      ],
      to,
      from,
      env,
    ),
    (err) => err.code === AvenxErrorCodes.ROUTER_GUARD_TIMEOUT && err.message.includes('after 10ms'),
  );
});

test('router/presentation: applyA11y reads env.app and env.a11y when focus moves', () => {
  const staleHeading = fakeElement('stale-heading');
  const liveTarget = fakeElement('live-target');
  const env = {
    a11y: { ...a11yFocusOnly },
    app: { currentPageInstance: { $el: fakeElement('stale', { '[data-ax-page-heading]': staleHeading }) } },
  };
  const dom = installA11yDom({});
  try {
    applyA11y(env, false);
    env.a11y = { ...a11yFocusOnly, focusTarget: '#skip' };
    env.app = { currentPageInstance: { $el: fakeElement('live', { '#skip': liveTarget }) } };
    dom.flush();
    assert.equal(liveTarget.focused, true);
    assert.equal(staleHeading.focused, false);
  } finally {
    dom.restore();
  }
});

test('router: a guard that reassigns to.params does not change the params the page mounts and titles with', async () => {
  const mounts = [];
  const app = { bridges: {}, guards: {}, pages: new Map(), mountPage: (page, params) => mounts.push({ page, params }) };
  const routes = {
    '#/user/:id': {
      page: 'User',
      title: (params) => `User ${params.id}`,
      guards: [
        (target) => {
          target.params = { id: 'from-guard' };
          return true;
        },
      ],
    },
  };
  const router = new AvenxRouter(app, routes, { mode: 'memory' });
  try {
    const landed = new Promise((resolve) => router.afterEach(resolve));
    router.navigate('#/user/7');
    await landed;

    assert.deepEqual(
      mounts.map((m) => [m.page, m.params.id]),
      [['User', '7']],
    );
    assert.equal(router.delegate.title, 'User 7');
  } finally {
    router.destroy();
  }
});

test('router: a route can override sequential transitions in memory navigation', async () => {
  const modes = [];
  const app = {
    bridges: {},
    guards: {},
    pages: new Map(),
    mountPage(page, params, options) {
      modes.push(options.mode);
    },
  };
  const router = new AvenxRouter(
    app,
    { '#/one': 'One', '#/two': { page: 'Two', mode: 'simultaneous' } },
    { mode: 'memory', transition: 'fade', transitionMode: 'out-in' },
  );
  try {
    for (const path of ['#/one', '#/two']) {
      const landed = new Promise((resolve) => router.afterEach(resolve));
      router.navigate(path);
      await landed;
    }
    assert.deepEqual(modes, ['out-in', 'simultaneous']);
  } finally {
    router.destroy();
  }
});
