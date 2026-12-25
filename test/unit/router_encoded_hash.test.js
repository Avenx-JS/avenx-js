import assert from 'assert';

import '../../lib/core/runtime/installRouter.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { setupDOMMock, teardownDOMMock } from '../helpers/dom-mock.js';

class PageHome extends AvenxPage { render() { return '<div>Home</div>'; } }
class PageSearch extends AvenxPage { render() { return '<div>Search</div>'; } }
class PageLogin extends AvenxPage { render() { return '<div>Login</div>'; } }
class PageDashboard extends AvenxPage { render() { return '<div>Dashboard</div>'; } }
class PageFile extends AvenxPage { render() { return '<div>File</div>'; } }
class PageProfile extends AvenxPage { render() { return '<div>Profile</div>'; } }
class PageAbout extends AvenxPage { render() { return '<div>About</div>'; } }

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
      get hash() { return this._hash; },
      set hash(val) {
        this._hash = val;
        hashListeners.forEach((listener) => listener());
      },
      replace(val) {
        this._hash = val;
        hashListeners.forEach((listener) => listener());
      },
    },
    scrollX: 0,
    scrollY: 0,
    scrollTo() {},
    requestAnimationFrame(cb) { cb(); return 0; },
  };
}

function teardownWindowMock() {
  delete global.window;
}

async function settle() {
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
}

async function testEncodedQueryAndParams() {
  console.log('Testing encoded query/param decoding (#2469)...');
  setupDOMMock();
  setupWindowMock();

  const app = new AvenxApp({ target: 'div' });
  app.registerPage('Home', PageHome);
  app.registerPage('Search', PageSearch);
  app.registerPage('Login', PageLogin);
  app.registerPage('File', PageFile);
  app.registerPage('Profile', PageProfile);
  app.registerPage('About', PageAbout);
  app.registerPage('L', PageHome);

  const router = app.initRouter({
    '#/': 'Home',
    '#/search': 'Search',
    '#/login': 'Login',
    '#/l': 'L',
    '#/file/:name': 'File',
    '#/profile/:name': 'Profile',
    '/\u00FCber uns': 'About',
  });
  router.start();
  await settle();

  const cases = [
    ['#/search?q=a%26b', 'Search', { q: 'a&b' }],
    ['#/search?q=C%23', 'Search', { q: 'C#' }],
    ['#/search?q=1%2B1', 'Search', { q: '1+1' }],
    ['#/login?next=%23%2Fdashboard', 'Login', { next: '#/dashboard' }],
    ['#/login?next=%2Fa%3Fx%3D1', 'Login', { next: '/a?x=1' }],
  ];
  for (const [hash, page, expectedQuery] of cases) {
    window.location.hash = hash;
    await settle();
    assert.strictEqual(router.currentRoute.page, page, 'page for ' + hash);
    assert.deepStrictEqual({ ...router.currentRoute.query }, expectedQuery, 'query for ' + hash);
  }

  const paramCases = [
    ['#/file/C%23', 'C#'],
    ['#/file/what%3F', 'what?'],
    ['#/file/a%2Fb', 'a/b'],
    ['#/file/50%2525', '50%25'],
  ];
  for (const [hash, expectedName] of paramCases) {
    window.location.hash = hash;
    await settle();
    assert.strictEqual(router.currentRoute.page, 'File', 'page for ' + hash);
    assert.strictEqual(router.currentRoute.params.name, expectedName, 'param for ' + hash);
  }

  window.location.hash = '#/l?redirect=/a?b=1';
  await settle();
  assert.strictEqual(router.currentRoute.page, 'L');
  assert.deepStrictEqual({ ...router.currentRoute.query }, { redirect: '/a?b=1' });

  window.location.hash = '#/%C3%BCber%20uns';
  await settle();
  assert.strictEqual(router.currentRoute.page, 'About', 'unicode literal route should match encoded hash');

  window.location.hash = '#/profile/nathan%20schmid';
  await settle();
  assert.strictEqual(router.currentRoute.page, 'Profile');
  assert.strictEqual(router.currentRoute.params.name, 'nathan schmid');

  router.destroy();
  teardownWindowMock();
  teardownDOMMock();
  console.log('  ok encoded query/param decoding');
}

async function testNavigateEncodedAndMalformed() {
  console.log('Testing navigate() with encoded/malformed hash (#2469)...');
  setupDOMMock();
  setupWindowMock();

  const app = new AvenxApp({ target: 'div' });
  app.registerPage('Home', PageHome);
  app.registerPage('Search', PageSearch);

  const router = app.initRouter({
    '#/': 'Home',
    '#/search': 'Search',
  });
  router.start();
  await settle();

  const encoded = '#/search?q=' + encodeURIComponent('salt & pepper');
  router.navigate(encoded);
  await settle();
  assert.strictEqual(router.currentRoute.page, 'Search');
  assert.deepStrictEqual({ ...router.currentRoute.query }, { q: 'salt & pepper' });
  assert.ok(window.location.hash.includes('q=salt'), 'URL should keep encoded query');
  assert.ok(!window.location.hash.includes('salt & pepper'), 'URL should not contain raw space/ampersand');

  assert.doesNotThrow(() => router.navigate('#/search?q=100%'));
  await settle();
  assert.strictEqual(router.currentRoute.page, 'Search');
  assert.strictEqual(router.currentRoute.query.q, '100%');

  router.destroy();
  teardownWindowMock();
  teardownDOMMock();

  // malformed percent in route-level redirect should not throw
  setupDOMMock();
  setupWindowMock();
  const app2 = new AvenxApp({ target: 'div' });
  app2.registerPage('Home', PageHome);
  app2.registerPage('Search', PageSearch);
  const router2 = app2.initRouter({
    '#/': 'Home',
    '#/bad': { redirect: '#/search?q=100%' },
    '#/search': 'Search',
  });
  router2.start();
  await settle();
  window.location.hash = '#/bad';
  await settle();
  await settle();
  assert.strictEqual(router2.currentRoute.page, 'Search');
  assert.strictEqual(router2.currentRoute.query.q, '100%');
  router2.destroy();
  teardownWindowMock();
  teardownDOMMock();
  console.log('  ok navigate encoded/malformed');
}

async function testGuardRedirectWithNextHash() {
  console.log('Testing guard redirect preserves encoded next hash (#2469)...');
  setupDOMMock();
  setupWindowMock();

  const app = new AvenxApp({ target: 'div' });
  app.registerPage('Home', PageHome);
  app.registerPage('Login', PageLogin);
  app.registerPage('Dashboard', PageDashboard);

  let seenNext = null;
  const router = app.initRouter({
    '#/': 'Home',
    '#/login': {
      page: 'Login',
      guards: [(to) => { seenNext = to.query.next; return true; }],
    },
    '#/dashboard': {
      page: 'Dashboard',
      guards: [(to) => ({ redirect: '#/login', query: { next: to.hash } })],
    },
  });
  router.start();
  await settle();

  window.location.hash = '#/dashboard';
  await settle();
  await settle();

  assert.strictEqual(router.currentRoute.page, 'Login');
  assert.strictEqual(seenNext, '#/dashboard');
  assert.strictEqual(router.currentRoute.query.next, '#/dashboard');
  assert.ok(window.location.hash.includes('next=%23%2Fdashboard'), 'next hash should be encoded in URL');

  router.destroy();
  teardownWindowMock();
  teardownDOMMock();
  console.log('  ok guard redirect preserves encoded next hash');
}

async function testGuardCancelAndPrefixedEncoded() {
  console.log('Testing guard cancel/prefixed router with encoded hashes (#2469)...');
  setupDOMMock();
  setupWindowMock();

  const app = new AvenxApp({ target: 'div' });
  app.registerPage('Home', PageHome);
  app.registerPage('Search', PageSearch);

  const router = app.initRouter({
    '#/': 'Home',
    '#/search': {
      page: 'Search',
      guards: [(to) => (to.query && to.query.blocked ? false : true)],
    },
  });
  router.start();
  await settle();

  window.location.hash = '#/search?q=a%26b';
  await settle();
  assert.strictEqual(router.currentRoute.page, 'Search');
  assert.deepStrictEqual({ ...router.currentRoute.query }, { q: 'a&b' });
  const prevHash = window.location.hash;

  window.location.hash = '#/search?q=a%26b&blocked=true';
  await settle();
  assert.strictEqual(router.currentRoute.page, 'Search', 'cancelled navigation should stay on current route');
  assert.deepStrictEqual({ ...router.currentRoute.query }, { q: 'a&b' }, 'query should remain previous');
  assert.strictEqual(window.location.hash, prevHash);

  router.destroy();

  const app2 = new AvenxApp({ target: 'div' });
  app2.registerPage('Home', PageHome);
  app2.registerPage('File', PageFile);
  const router2 = app2.initRouter({
    '#/': 'Home',
    '#/file/:name': 'File',
  }, { prefix: '/app' });
  router2.start();
  await settle();

  window.location.hash = '#/app/file/a%2Fb';
  await settle();
  assert.strictEqual(router2.currentRoute.page, 'File');
  assert.strictEqual(router2.currentRoute.params.name, 'a/b');
  assert.strictEqual(router2.currentRoute.hash, '#/file/a%2Fb');

  router2.destroy();
  teardownWindowMock();
  teardownDOMMock();
  console.log('  ok guard cancel/prefixed encoded');
}

async function testScrollRestorationEncoded() {
  console.log('Testing scroll restoration with encoded hashes (#2469)...');
  setupDOMMock();
  setupWindowMock();

  const scrollCalls = [];
  global.window.scrollTo = ({ left: x, top: y }) => scrollCalls.push({ x, y });
  global.window.requestAnimationFrame = (cb) => { cb(); return 1; };

  const app = new AvenxApp({ target: 'div' });
  app.registerPage('Home', PageHome);
  app.registerPage('Search', PageSearch);
  const router = app.initRouter({
    '#/': 'Home',
    '#/search': 'Search',
  }, { scrollRestoration: 'auto' });
  router.start();
  await settle();

  window.location.hash = '#/search?q=a%26b';
  await settle();
  global.window.scrollY = 321;
  global.window.scrollX = 0;

  window.location.hash = '#/';
  await settle();
  global.window.scrollY = 0;

  window.location.hash = '#/search?q=a%26b';
  await settle();

  const last = scrollCalls[scrollCalls.length - 1];
  assert.deepStrictEqual(last, { x: 0, y: 321 }, 'scroll should restore for encoded hash');
  router.destroy();
  teardownWindowMock();
  teardownDOMMock();
  console.log('  ok scroll restoration encoded');
}

(async () => {
  try {
    await testEncodedQueryAndParams();
    await testNavigateEncodedAndMalformed();
    await testGuardRedirectWithNextHash();
    await testGuardCancelAndPrefixedEncoded();
    await testScrollRestorationEncoded();
    console.log('All encoded hash router tests passed!');
    process.exit(0);
  } catch (error) {
    console.error('Encoded hash router tests failed!');
    console.error(error);
    process.exit(1);
  }
})();
