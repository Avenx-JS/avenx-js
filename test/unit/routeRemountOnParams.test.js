/**
 * @file routeRemountOnParams.test.js
 * @description `remountOnParams` on a route: a changed path parameter rebuilds
 * the page instead of updating it in place (#2603).
 */
import assert from 'assert';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';

const log = [];

/**
 * Builds a page class that records its lifecycle with the id it holds.
 * @param {string} label - The name recorded for it.
 * @param {string} [template] - Its template.
 * @returns {typeof AvenxPage} The page class.
 */
function recordingPage(label, template = '<div class="page">{{ id }}</div>') {
  return class extends AvenxPage {
    constructor(bridges, registry) {
      super({ id: '' }, {}, bridges, template, {}, registry);
    }

    onMount() {
      log.push(`${label} mount ${this.state.id}`);
    }

    onUnmount() {
      log.push(`${label} unmount ${this.state.id}`);
    }
  };
}

/** A layout, which must outlive the pages mounted in it. */
class Layout extends AvenxComponent {
  constructor(bridges) {
    super({}, {}, bridges, '<main><slot></slot></main>');
  }

  onMount() {
    log.push('layout mount');
  }

  onUnmount() {
    log.push('layout unmount');
  }
}

/**
 * Lets a navigation and the updates after it finish.
 * @param {number} [ms] - Extra time to wait.
 */
async function settle(ms = 0) {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Starts an application on a memory router.
 * @param {object} routes - The route table.
 * @param {string} initialHash - The first route.
 * @param {object} [options] - Router options.
 * @returns {Promise<{app: AvenxApp, router: object, go: function(string): Promise<void>}>} The app.
 */
async function start(routes, initialHash, options = {}) {
  document.body.innerHTML = '<div id="app"></div>';
  const app = new AvenxApp({ target: '#app' });
  app.registerPage('User', recordingPage('user'));
  app.registerPage('Other', recordingPage('other'));
  app.registerPage('Layout', Layout);
  log.length = 0;
  const router = app.initRouter(routes, { mode: 'memory', initialHash, ...options });
  await settle();
  const go = async (hash) => {
    log.length = 0;
    router.navigate(hash);
    await settle();
  };
  return { app, router, go };
}

const text = () => [...document.querySelectorAll('.page')].map((el) => el.textContent).join('|');

{
  console.log('🧪 The default stays an in-place update...');
  const { app, go } = await start({ '/users/:id': 'User', '/x/:id': { page: 'User' } }, '#/users/7');
  const page = app.activePage;
  await go('/users/9');
  assert.strictEqual(app.activePage, page);
  await go('/x/10');
  assert.strictEqual(app.activePage, page);
  assert.deepStrictEqual(log, []);
  assert.strictEqual(text(), '10');
  app.unmount();
}

{
  console.log('🧪 A changed parameter rebuilds the page; query and fragment do not...');
  const routes = { '/users/:id': { page: 'User', remountOnParams: true } };
  const { app, router, go } = await start(routes, '#/users/7');
  const page = app.activePage;
  await go('/users/7?tab=2');
  await go('/users/7?tab=3#top');
  assert.strictEqual(app.activePage, page);
  assert.strictEqual(page.state.query.tab, 3);
  assert.deepStrictEqual(log, []);

  const calls = [];
  router.beforeResolve((to) => calls.push(`resolve ${to.params.id} ${log.length}`));
  router.afterEach((to) => calls.push(`after ${to.params.id} ${log.length}`));
  await go('/users/9?tab=3');
  assert.deepStrictEqual(log, ['user unmount 7', 'user mount 9'], 'the old page never holds the new id');
  assert.deepStrictEqual(calls, ['resolve 9 0', 'after 9 2'], 'hooks keep their place around the mount');
  assert.notStrictEqual(app.activePage, page);
  assert.strictEqual(text(), '9');

  log.length = 0;
  router.back();
  await settle();
  assert.deepStrictEqual(log, ['user unmount 9', 'user mount 7']);
  log.length = 0;
  router.forward();
  await settle();
  assert.deepStrictEqual(log, ['user unmount 7', 'user mount 9']);

  router.beforeEach(() => false);
  const current = app.activePage;
  await go('/users/11');
  assert.strictEqual(app.activePage, current, 'a refused navigation rebuilds nothing');
  assert.deepStrictEqual(log, []);
  app.unmount();
}

{
  console.log('🧪 In a layout only the page is rebuilt...');
  const { app, go } = await start(
    {
      '/team': {
        layout: 'Layout',
        children: { '/:id': { page: 'User', remountOnParams: true }, '/:id/other': { page: 'Other' } },
      },
    },
    '#/team/1',
  );
  const [layout, page] = app.activeComponents;
  await go('/team/2');
  assert.deepStrictEqual(log, ['user unmount 1', 'user mount 2']);
  assert.strictEqual(app.activeComponents[0], layout);
  assert.notStrictEqual(app.activeComponents[1], page);
  assert.strictEqual(document.querySelectorAll('main').length, 1);
  assert.strictEqual(text(), '2');
  app.unmount();
}

{
  console.log('🧪 out-in waits for the old page, and scrolling waits for the new one...');
  const scrolled = [];
  const { app, go } = await start(
    { '/users/:id': { page: 'User', remountOnParams: true, transition: 'fade', mode: 'out-in' } },
    '#/users/1',
    {
      scrollBehavior: (to) => {
        scrolled.push(`${to.params.id}:${text()}`);
      },
    },
  );
  await settle(150);
  scrolled.length = 0;
  await go('/users/2');
  await settle(200);
  assert.deepStrictEqual(log, ['user unmount 1', 'user mount 2']);
  assert.deepStrictEqual(scrolled, ['2:2'], 'the scroll ran once, with the new page on screen');
  assert.strictEqual(document.querySelectorAll('.ax-page-exit-wrapper').length, 0);
  app.unmount();
}

{
  console.log('🧪 The combination with keepAlive is refused...');
  const app = new AvenxApp({ target: '#app' });
  const refused = (routes, options, pattern) =>
    assert.throws(
      () => app.initRouter(routes, { mode: 'memory', ...options }),
      (error) => error.code === AvenxErrorCodes.ROUTE_REMOUNT_KEEP_ALIVE && error.message.includes(`"${pattern}"`),
    );
  refused({ '/a/:id': { page: 'User', keepAlive: true, remountOnParams: true } }, {}, '/a/:id');
  refused({ '/a/:id': { page: 'User', remountOnParams: true } }, { keepAlive: true }, '/a/:id');
  refused(
    { '/a': { layout: 'Layout', children: [{ path: ':id', page: 'User', remountOnParams: true }] } },
    { keepAlive: { priority: 'low' } },
    ':id',
  );
  app
    .initRouter(
      { '/a/:id': { page: 'User', keepAlive: false, remountOnParams: true }, '*': 'User' },
      { mode: 'memory', keepAlive: true },
    )
    .destroy();
}

console.log('✅ remountOnParams tests passed');
