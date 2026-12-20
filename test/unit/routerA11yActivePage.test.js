/**
 * @file routerA11yActivePage.test.js
 * @description After a navigation, focus moves into the new page (#2494).
 *
 * `applyA11y` looked the page up as `app.currentPageInstance.$el`, which no
 * application has, and then as `[data-ax-page]`, which nothing writes. Focus
 * therefore landed on `<main>` or `<body>`. These tests drive a real
 * `AvenxApp`, so they fail if the router reads a property the app does not
 * expose.
 */

import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import '../../lib/core/renderer/installStringRenderer.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';

console.log('🧪 Testing router focus management with a real AvenxApp (#2494)...');

const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

const describe = (el) =>
  el
    ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.getAttribute?.('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}`
    : String(el);

class StartPage extends AvenxPage {
  render() {
    return '<div data-testid="start"><h1>Start</h1></div>';
  }
}

class LoginPage extends AvenxPage {
  render() {
    return '<div data-testid="login"><h1>Login</h1></div>';
  }
}

class HeadingPage extends AvenxPage {
  render() {
    return '<div data-testid="heading-page"><h1 data-ax-page-heading>Page heading</h1></div>';
  }
}

class CachedPage extends AvenxPage {
  render() {
    return '<div data-testid="cached">Cached</div>';
  }
}

class AdminLayout extends AvenxPage {
  render() {
    return '<div data-testid="layout"><h2 data-ax-page-heading>Layout heading</h2><slot></slot></div>';
  }
}

class DashboardPage extends AvenxPage {
  render() {
    return '<section data-testid="dashboard">Dashboard</section>';
  }
}

class UsersPage extends AvenxPage {
  render() {
    return '<section data-testid="users">Users</section>';
  }
}

function createApp(routes, { header = '', ...options } = {}) {
  document.body.innerHTML = `${header}<div id="app"></div>`;
  const app = new AvenxApp({ target: '#app' });
  for (const [name, Page] of Object.entries({
    Start: StartPage,
    Login: LoginPage,
    Heading: HeadingPage,
    Cached: CachedPage,
    Dashboard: DashboardPage,
    Users: UsersPage,
  })) {
    app.registerPage(name, Page);
  }
  const router = app.initRouter(routes, { mode: 'memory', ...options });
  return { app, router };
}

async function testFocusesPageContainer() {
  const { app, router } = createApp({ '/': { page: 'Start' }, '/login': { page: 'Login' } });
  router.start();
  await wait();
  assert.notStrictEqual(document.activeElement?.id, 'app', 'the initial load does not move focus');

  router.navigate('#/login');
  await wait();
  const active = document.activeElement;
  assert.strictEqual(
    active === app.activePage.$element,
    true,
    `focus moves to the new page container, got ${describe(active)}`,
  );
  assert.strictEqual(active.id, 'app');
  assert.strictEqual(active.getAttribute('tabindex'), '-1');
  assert.strictEqual(document.body.getAttribute('tabindex'), null, '<body> does not receive a tabindex');
  router.destroy();
  console.log('  ✅ focus moves to the new page container, not <body>');
}

async function testHeadingOutsidePageIsIgnored() {
  const { app, router } = createApp(
    { '/': { page: 'Start' }, '/heading': { page: 'Heading' } },
    { header: '<header><h1 id="site-heading" data-ax-page-heading>Site</h1></header>' },
  );
  router.start();
  await wait();

  router.navigate('#/heading');
  await wait();
  const active = document.activeElement;
  assert.notStrictEqual(active.id, 'site-heading', 'a heading outside the page is not focused');
  assert.ok(app.activePage.$element.contains(active), `focus stays inside the new page, got ${describe(active)}`);
  assert.strictEqual(active.tagName, 'H1', "the page's own data-ax-page-heading receives focus");
  assert.strictEqual(active.textContent, 'Page heading');
  router.destroy();
  console.log('  ✅ data-ax-page-heading is only searched inside the new page');
}

async function testLayoutAndKeepAlive() {
  const { app, router } = createApp({
    '/': { page: 'Start' },
    '/cached': { page: 'Cached', keepAlive: true },
    '/admin': {
      layout: AdminLayout,
      children: [
        { path: '/dashboard', page: 'Dashboard' },
        { path: '/users', page: 'Users' },
      ],
    },
  });
  router.start();
  await wait();

  router.navigate('#/admin/dashboard');
  await wait();
  let active = document.activeElement;
  assert.strictEqual(
    active === app.activePage.$element,
    true,
    `a page in a layout receives focus on its own container, got ${describe(active)}`,
  );
  assert.strictEqual(
    active.getAttribute('data-ax-router-view'),
    'true',
    'focus goes to the layout outlet, not the layout',
  );
  assert.ok(active.querySelector('[data-testid="dashboard"]'), 'the focused outlet holds the new page');

  router.navigate('#/admin/users');
  await wait();
  active = document.activeElement;
  assert.strictEqual(active === app.activePage.$element, true, 'a sibling page in the same layout receives focus');
  assert.ok(active.querySelector('[data-testid="users"]'));

  router.navigate('#/cached');
  await wait();
  const cachedInstance = app.activePage;
  assert.strictEqual(
    document.activeElement === cachedInstance.$element,
    true,
    `the keep-alive page receives focus on first mount, got ${describe(document.activeElement)}`,
  );

  router.navigate('#/');
  await wait();
  router.navigate('#/cached');
  await wait();
  assert.strictEqual(app.activePage === cachedInstance, true, 'the keep-alive page is restored from the cache');
  assert.strictEqual(
    document.activeElement === cachedInstance.$element,
    true,
    `a page restored from keep-alive receives focus, got ${describe(document.activeElement)}`,
  );
  assert.strictEqual(document.body.getAttribute('tabindex'), null, '<body> does not receive a tabindex');
  router.destroy();
  console.log('  ✅ pages in a layout and pages restored from keep-alive receive focus');
}

try {
  await testFocusesPageContainer();
  await testHeadingOutsidePageIsIgnored();
  await testLayoutAndKeepAlive();
  console.log('✅ All router active-page focus tests passed!');
} catch (err) {
  console.error(err);
  process.exit(1);
}
