import assert from 'assert';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { setupDOMMock, teardownDOMMock } from '../helpers/dom-mock.js';
import { MemoryNavigationDelegate } from '../../lib/core/runtime/navigation/index.js';

const settle = () => new Promise((r) => setTimeout(r, 20));

class Page extends AvenxPage {
  render() {
    return '<div>page</div>';
  }
}

function makeRouter(delegate, routes, options = {}) {
  const app = new AvenxApp({ target: 'div' });
  for (const name of ['Start', 'Login', 'Admin', 'Slow']) {
    app.registerPage(name, Page);
  }
  return app.initRouter(routes, { ...options, delegate });
}

// A guard redirect must replace the refused entry, so one Back leaves the
// redirect target instead of landing on the refused URL again.
async function testStringRedirectReplacesRefusedEntry() {
  console.log('🧪 Testing guard string redirect replaces the refused history entry...');
  const delegate = new MemoryNavigationDelegate('#/');
  const router = makeRouter(delegate, {
    '#/': { page: 'Start' },
    '#/login': { page: 'Login' },
    '#/admin': { page: 'Admin', guards: [() => '#/login'] },
  });
  await settle();

  router.navigate('#/admin');
  await settle();

  assert.strictEqual(delegate.getHash(), '#/login');
  assert.deepStrictEqual(delegate.history, ['#/', '#/login'], 'refused #/admin must be replaced, not kept');

  delegate.back();
  await settle();
  assert.strictEqual(delegate.getHash(), '#/', 'one Back must return to #/');

  router.destroy();
  console.log('  ✅ Guard string redirect history test passed!');
}

async function testObjectRedirectWithQueryReplacesRefusedEntry() {
  console.log('🧪 Testing guard redirect object with query replaces the refused history entry...');
  const delegate = new MemoryNavigationDelegate('#/');
  const router = makeRouter(delegate, {
    '#/': { page: 'Start' },
    '#/login': { page: 'Login' },
    '#/admin': { page: 'Admin', guards: [() => ({ redirect: '/login', query: { next: 'admin' } })] },
  });
  await settle();

  router.navigate('#/admin');
  await settle();

  assert.strictEqual(delegate.getHash(), '#/login?next=admin');
  assert.deepStrictEqual(delegate.history, ['#/', '#/login?next=admin']);

  delegate.back();
  await settle();
  assert.strictEqual(delegate.getHash(), '#/', 'one Back must return to #/');

  router.destroy();
  console.log('  ✅ Guard redirect object history test passed!');
}

async function testGuardTimeoutRedirectReplacesFailedEntry() {
  console.log('🧪 Testing guardTimeoutRedirect replaces the failed history entry...');
  const delegate = new MemoryNavigationDelegate('#/');
  const router = makeRouter(
    delegate,
    {
      '#/': { page: 'Start' },
      '#/slow': { page: 'Slow', guards: [() => new Promise(() => {})] },
    },
    { guardTimeout: 20, guardTimeoutRedirect: '#/' },
  );
  await settle();

  const originalError = console.error;
  console.error = () => {};
  try {
    router.navigate('#/slow');
    await new Promise((r) => setTimeout(r, 80));
  } finally {
    console.error = originalError;
  }

  assert.strictEqual(delegate.getHash(), '#/');
  assert.deepStrictEqual(delegate.history, ['#/', '#/'], 'the timed-out #/slow entry must be replaced by #/');

  delegate.back();
  await settle();
  assert.ok(!delegate.history.includes('#/slow'), 'Back must not return to the timed-out route');

  router.destroy();
  console.log('  ✅ guardTimeoutRedirect history test passed!');
}

async function runTests() {
  setupDOMMock();
  await testStringRedirectReplacesRefusedEntry();
  await testObjectRedirectWithQueryReplacesRefusedEntry();
  await testGuardTimeoutRedirectReplacesFailedEntry();
  teardownDOMMock();
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
