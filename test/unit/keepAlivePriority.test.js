import assert from 'assert';
import '../helpers/register-happy-dom.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { LruCache } from '../../lib/core/utils/LruCache.js';
import { selectPageToEvict } from '../../lib/core/runtime/app/pageMounting.js';
import { resolveKeepAlivePriority } from '../../lib/core/runtime/router/resolve.js';

let history = [];

/**
 * Builds a page class that records its lifecycle in `history`.
 * @param {string} label - The name recorded for it.
 * @returns {typeof AvenxPage} The page class.
 */
function recordingPage(label) {
  return class extends AvenxPage {
    constructor(bridges, componentRegistry) {
      super({}, {}, bridges, `<div>Page ${label}</div>`, {}, componentRegistry);
    }

    onMount() {
      history.push(`${label}:mount`);
    }

    onActivate(params) {
      history.push(`${label}:activate:${JSON.stringify(params)}`);
    }

    onDeactivate() {
      history.push(`${label}:deactivate`);
    }

    onUnmount() {
      history.push(`${label}:unmount`);
    }
  };
}

/**
 * Creates an app on a fresh `#app` element with the named pages registered.
 * @param {number} keepAliveLimit - The cache limit.
 * @param {string[]} names - Page names to register.
 * @returns {{ app: AvenxApp, container: Element, done: function(): void }} The app and teardown.
 */
function createApp(keepAliveLimit, names) {
  const container = global.document.createElement('div');
  container.id = 'app';
  global.document.body.appendChild(container);
  history = [];
  const app = new AvenxApp({ target: '#app', keepAliveLimit });
  for (const name of names) app.registerPage(name, recordingPage(name));
  return { app, container, done: () => global.document.body.removeChild(container) };
}

const unmounted = () => history.filter((entry) => entry.endsWith(':unmount')).map((entry) => entry.split(':')[0]);

function testEvictionChoice() {
  console.log('🧪 selectPageToEvict picks the least recently used page of the lowest priority...');
  const entries = (pairs) => new Map(pairs.map(([key, priority]) => [key, priority ? { priority } : {}]));

  assert.strictEqual(selectPageToEvict(entries([['a'], ['b'], ['c']])), 'a', 'no priorities: plain LRU');
  assert.strictEqual(
    selectPageToEvict(
      entries([
        ['a', 'normal'],
        ['b', 'normal'],
      ]),
    ),
    'a',
    'equal priorities: plain LRU',
  );
  assert.strictEqual(
    selectPageToEvict(
      entries([
        ['dash', 'high'],
        ['a', 'normal'],
        ['b', 'normal'],
      ]),
    ),
    'a',
  );
  assert.strictEqual(
    selectPageToEvict(
      entries([
        ['a', 'normal'],
        ['help', 'low'],
        ['b', 'normal'],
      ]),
    ),
    'help',
  );
  assert.strictEqual(
    selectPageToEvict(
      entries([
        ['x', 'high'],
        ['y', 'high'],
      ]),
    ),
    'x',
    'all high: still evicts',
  );
  assert.strictEqual(
    selectPageToEvict(
      entries([
        ['a', 'bogus'],
        ['b', 'low'],
      ]),
    ),
    'b',
    'unknown ranks as normal',
  );
  console.log('  ✅ eviction choice');
}

function testLruCacheSelector() {
  console.log('🧪 LruCache keeps its default and honours an eviction selector...');
  const evicted = [];
  const plain = new LruCache(2, (key) => evicted.push(key));
  plain.set('a', 1);
  plain.set('b', 2);
  plain.get('a');
  plain.set('c', 3);
  assert.deepStrictEqual(evicted, ['b'], 'default is least recently used');

  const chosen = [];
  const selected = new LruCache(
    2,
    (key) => chosen.push(key),
    () => 'b',
  );
  selected.set('a', 1);
  selected.set('b', 2);
  selected.set('c', 3);
  assert.deepStrictEqual(chosen, ['b']);
  assert.deepStrictEqual([...selected.cache.keys()], ['a', 'c']);

  const fallback = [];
  const bogus = new LruCache(
    1,
    (key) => fallback.push(key),
    () => 'not-a-key',
  );
  bogus.set('a', 1);
  bogus.set('b', 2);
  assert.deepStrictEqual(fallback, ['a'], 'a selector naming no entry falls back to LRU');
  assert.strictEqual(bogus.size, 1);
  console.log('  ✅ LruCache selector');
}

function testHighPrioritySurvivesFullCache() {
  console.log('🧪 a high-priority page survives a full cache...');
  const { app, container, done } = createApp(2, ['Dashboard', 'A', 'B', 'C', 'D']);

  app.mountPage('Dashboard', { tab: 'sales' }, { keepAlive: true, keepAlivePriority: 'high' });
  const dashboard = container.__avenx_comp_instance;
  app.mountPage('A', {}, { keepAlive: true });
  app.mountPage('B', {}, { keepAlive: true }); // cache: Dashboard, A (full)
  app.mountPage('C', {}, { keepAlive: true }); // caching B evicts A, not the older Dashboard
  app.mountPage('D', {}, { keepAlive: true }); // caching C evicts B

  assert.deepStrictEqual(unmounted(), ['A', 'B'], 'normal pages are evicted, least recently used first');

  history = [];
  app.mountPage('Dashboard', { tab: 'costs' }, { keepAlive: true, keepAlivePriority: 'high' });
  assert.strictEqual(container.__avenx_comp_instance, dashboard, 'the same instance is restored');
  assert.deepStrictEqual(history, ['D:deactivate', 'Dashboard:activate:{"tab":"costs"}']);
  assert.strictEqual(dashboard.params.tab, 'costs', 'restored with the current route parameters');
  done();
  console.log('  ✅ high priority survives');
}

function testLimitIsNeverExceeded() {
  console.log('🧪 the cache never exceeds keepAliveLimit, whatever the priorities...');
  const names = ['P1', 'P2', 'P3', 'P4', 'P5'];
  const { app, done } = createApp(2, names);
  for (const name of names) app.mountPage(name, {}, { keepAlive: true, keepAlivePriority: 'high' });

  // P5 is active; at most two of P1..P4 may still be cached.
  assert.deepStrictEqual(unmounted(), ['P1', 'P2'], 'with every page high, eviction is plain LRU');
  done();
  console.log('  ✅ limit respected');
}

function testLowIsEvictedFirst() {
  console.log('🧪 a low-priority page is evicted before more recent normal pages...');
  const { app, done } = createApp(2, ['A', 'Help', 'B', 'C']);
  app.mountPage('A', {}, { keepAlive: true });
  app.mountPage('Help', {}, { keepAlive: true, keepAlivePriority: 'low' });
  app.mountPage('B', {}, { keepAlive: true }); // cache: A, Help (full)
  app.mountPage('C', {}, { keepAlive: true }); // caching B evicts Help, though A is older

  assert.deepStrictEqual(unmounted(), ['Help']);
  done();
  console.log('  ✅ low evicted first');
}

function testDefaultIsUnchanged() {
  console.log('🧪 keepAlive: true with only keepAliveLimit keeps plain LRU order...');
  const { app, done } = createApp(2, ['A', 'B', 'C', 'D']);
  for (const name of ['A', 'B', 'C', 'D']) app.mountPage(name, {}, { keepAlive: true });
  assert.deepStrictEqual(unmounted(), ['A']);

  history = [];
  app.mountPage('B', {}, { keepAlive: true }); // restores B; caches D
  app.mountPage('A', {}, { keepAlive: true }); // A is new; caching B evicts C, the LRU entry
  assert.deepStrictEqual(unmounted(), ['C']);
  done();
  console.log('  ✅ default unchanged');
}

function testClearKeepAliveCacheUnaffected() {
  console.log('🧪 clearKeepAliveCache still clears high-priority pages...');
  const { app, done } = createApp(3, ['Dashboard', 'A', 'B']);
  app.mountPage('Dashboard', {}, { keepAlive: true, keepAlivePriority: 'high' });
  app.mountPage('A', {}, { keepAlive: true });
  app.mountPage('B', {}, { keepAlive: true });

  assert.strictEqual(app.clearKeepAliveCache('Dashboard'), true);
  assert.deepStrictEqual(unmounted(), ['Dashboard']);
  assert.strictEqual(app.clearKeepAliveCache(), true);
  assert.deepStrictEqual(unmounted(), ['Dashboard', 'A']);
  done();
  console.log('  ✅ clearKeepAliveCache unaffected');
}

function testRoutePriorityResolution() {
  console.log('🧪 routes resolve keepAlive priorities...');
  assert.strictEqual(resolveKeepAlivePriority({ page: 'X', keepAlive: true }, {}), 'normal');
  assert.strictEqual(resolveKeepAlivePriority({ page: 'X', keepAlive: { priority: 'high' } }, {}), 'high');
  assert.strictEqual(resolveKeepAlivePriority({ page: 'X', keepAlive: {} }, {}), 'normal');
  assert.strictEqual(resolveKeepAlivePriority('X', { keepAlive: { priority: 'low' } }), 'low', 'router default');
  assert.strictEqual(
    resolveKeepAlivePriority({ page: 'X', keepAlive: true }, { keepAlive: { priority: 'low' } }),
    'normal',
    'a route’s own keepAlive overrides the router default',
  );

  const warnings = [];
  const warn = logger.warn;
  logger.warn = (message) => warnings.push(String(message));
  try {
    assert.strictEqual(resolveKeepAlivePriority({ page: 'X', keepAlive: { priority: 'urgent' } }, {}), 'normal');
  } finally {
    logger.warn = warn;
  }
  assert.strictEqual(warnings.length, 1);
  assert.ok(warnings[0].includes('"urgent"'), warnings[0]);
  console.log('  ✅ route priority resolution');
}

async function testRouterPassesPriority() {
  console.log('🧪 the router passes a route’s priority to mountPage...');
  const { app, done } = createApp(5, ['Home', 'Dashboard']);
  const calls = [];
  const mountPage = app.mountPage.bind(app);
  app.mountPage = (name, params, options) => {
    calls.push({ name, options });
    return mountPage(name, params, options);
  };

  global.window.location.hash = '#/';
  const router = app.initRouter({
    '/': 'Home',
    '/dashboard': { page: 'Dashboard', keepAlive: { priority: 'high' } },
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  router.navigate('#/dashboard');
  await new Promise((resolve) => setTimeout(resolve, 10));

  const home = calls.find((call) => call.name === 'Home');
  const dashboard = calls.find((call) => call.name === 'Dashboard');
  assert.ok(home && dashboard, `both pages mounted: ${JSON.stringify(calls.map((call) => call.name))}`);
  assert.strictEqual(home.options.keepAlive, false);
  assert.ok(!('keepAlivePriority' in home.options), 'no priority without keepAlive');
  assert.strictEqual(dashboard.options.keepAlive, true);
  assert.strictEqual(dashboard.options.keepAlivePriority, 'high');

  router.destroy();
  global.window.location.hash = '';
  done();
  console.log('  ✅ router passes the priority');
}

(async () => {
  try {
    testEvictionChoice();
    testLruCacheSelector();
    testHighPrioritySurvivesFullCache();
    testLimitIsNeverExceeded();
    testLowIsEvictedFirst();
    testDefaultIsUnchanged();
    testClearKeepAliveCacheUnaffected();
    testRoutePriorityResolution();
    await testRouterPassesPriority();
    console.log('🎉 All keep-alive priority tests passed!');
    process.exit(0);
  } catch (error) {
    console.error('❌ Keep-alive priority tests failed!');
    console.error(error);
    process.exit(1);
  }
})();
