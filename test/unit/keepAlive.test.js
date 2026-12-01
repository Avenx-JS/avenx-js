import assert from 'assert';
import '../helpers/register-happy-dom.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';

let activeHistory = [];

class PageA extends AvenxPage {
  constructor(bridges, componentRegistry) {
    super(
      { text: 'Initial A' },
      {},
      bridges,
      '<div>Page A</div>',
      {},
      componentRegistry
    );
  }

  onActivate(params) {
    activeHistory.push({ page: 'A', action: 'activate', params });
  }

  onDeactivate() {
    activeHistory.push({ page: 'A', action: 'deactivate' });
  }

  onMount() {
    activeHistory.push({ page: 'A', action: 'mount' });
  }

  onUnmount() {
    activeHistory.push({ page: 'A', action: 'unmount' });
  }
}

class PageB extends AvenxPage {
  constructor(bridges, componentRegistry) {
    super(
      { text: 'Initial B' },
      {},
      bridges,
      '<div>Page B</div>',
      {},
      componentRegistry
    );
  }

  onActivate(params) {
    activeHistory.push({ page: 'B', action: 'activate', params });
  }

  onDeactivate() {
    activeHistory.push({ page: 'B', action: 'deactivate' });
  }

  onMount() {
    activeHistory.push({ page: 'B', action: 'mount' });
  }

  onUnmount() {
    activeHistory.push({ page: 'B', action: 'unmount' });
  }
}

class PageC extends AvenxPage {
  constructor(bridges, componentRegistry) {
    super(
      { text: 'Initial C' },
      {},
      bridges,
      '<div>Page C</div>',
      {},
      componentRegistry
    );
  }

  onActivate(params) {
    activeHistory.push({ page: 'C', action: 'activate', params });
  }

  onDeactivate() {
    activeHistory.push({ page: 'C', action: 'deactivate' });
  }

  onMount() {
    activeHistory.push({ page: 'C', action: 'mount' });
  }

  onUnmount() {
    activeHistory.push({ page: 'C', action: 'unmount' });
  }
}

async function testKeepAliveBasic() {
  console.log('🧪 Testing Keep-Alive caching, activation and deactivation...');

  const container = global.document.createElement('div');
  container.id = 'app';
  global.document.body.appendChild(container);

  activeHistory = [];

  const app = new AvenxApp({ target: '#app', keepAliveLimit: 2 });
  app.registerPage('PageA', PageA);
  app.registerPage('PageB', PageB);
  app.registerPage('PageC', PageC);

  // 1. Mount PageA (first mount)
  app.mountPage('PageA', { id: '1' }, { keepAlive: true });
  assert.strictEqual(container.innerHTML.includes('Page A'), true);

  // Initial mount should trigger: mount -> activate
  assert.deepStrictEqual(activeHistory, [
    { page: 'A', action: 'mount' },
    { page: 'A', action: 'activate', params: { id: '1' } }
  ]);

  // Save reference of the first instance
  const pageAInstance = container.__avenx_comp_instance;
  assert.ok(pageAInstance);

  // 2. Mount PageB, pushing PageA to keep-alive cache
  activeHistory = [];
  app.mountPage('PageB', { id: '2' }, { keepAlive: true });
  assert.strictEqual(container.innerHTML.includes('Page B'), true);

  // PageA should deactivate (not unmount), PageB should mount -> activate
  assert.deepStrictEqual(activeHistory, [
    { page: 'A', action: 'deactivate' },
    { page: 'B', action: 'mount' },
    { page: 'B', action: 'activate', params: { id: '2' } }
  ]);

  // 3. Mount PageA again, restoring it from cache
  activeHistory = [];
  app.mountPage('PageA', { id: '3' }, { keepAlive: true });
  assert.strictEqual(container.innerHTML.includes('Page A'), true);

  // PageB should deactivate, PageA should restore and trigger activate
  assert.deepStrictEqual(activeHistory, [
    { page: 'B', action: 'deactivate' },
    { page: 'A', action: 'activate', params: { id: '3' } }
  ]);

  // Assert that it's the exact same instance restored
  const restoredInstance = container.__avenx_comp_instance;
  assert.strictEqual(restoredInstance, pageAInstance, 'Should restore the same page instance');
  assert.strictEqual(restoredInstance.params.id, '3', 'Should update params on restored instance');

  global.document.body.removeChild(container);
  console.log('  ✅ Keep-Alive basic tests passed!');
}

async function testKeepAliveEviction() {
  console.log('🧪 Testing Keep-Alive cache eviction (LRU)...');

  const container = global.document.createElement('div');
  container.id = 'app';
  global.document.body.appendChild(container);

  activeHistory = [];

  const app = new AvenxApp({ target: '#app', keepAliveLimit: 1 });
  app.registerPage('PageA', PageA);
  app.registerPage('PageB', PageB);
  app.registerPage('PageC', PageC);

  // Mount PageA
  app.mountPage('PageA', {}, { keepAlive: true });
  // Mount PageB (caches PageA)
  app.mountPage('PageB', {}, { keepAlive: true });
  // Mount PageC (caches PageB, evicts PageA because limit is 1)
  activeHistory = [];
  app.mountPage('PageC', {}, { keepAlive: true });

  // PageA should be evicted and thus unmounted
  const hasPageAUnmounted = activeHistory.some(h => h.page === 'A' && h.action === 'unmount');
  assert.strictEqual(hasPageAUnmounted, true, 'PageA should be unmounted when evicted');

  global.document.body.removeChild(container);
  console.log('  ✅ Keep-Alive cache eviction tests passed!');
}

async function testSameClassReuse() {
  console.log('🧪 Testing Same-Class Page reuse...');

  const container = global.document.createElement('div');
  container.id = 'app';
  global.document.body.appendChild(container);

  activeHistory = [];

  const app = new AvenxApp({ target: '#app' });
  app.registerPage('PageA', PageA);

  app.mountPage('PageA', { id: '10' });
  const instance1 = container.__avenx_comp_instance;

  activeHistory = [];
  app.mountPage('PageA', { id: '20' });
  const instance2 = container.__avenx_comp_instance;

  assert.strictEqual(instance1, instance2, 'Same class should reuse active component');
  assert.deepStrictEqual(activeHistory, [
    { page: 'A', action: 'activate', params: { id: '20' } }
  ]);

  global.document.body.removeChild(container);
  console.log('  ✅ Same-Class Page reuse tests passed!');
}

async function testClearKeepAliveCacheSpecific() {
  console.log('🧪 Testing app.clearKeepAliveCache(componentName)...');

  const container = global.document.createElement('div');
  container.id = 'app';
  global.document.body.appendChild(container);

  activeHistory = [];

  const app = new AvenxApp({ target: '#app', keepAliveLimit: 5 });
  app.registerPage('PageA', PageA);
  app.registerPage('PageB', PageB);
  app.registerPage('PageC', PageC);

  // Mount PageA with keepAlive
  app.mountPage('PageA', {}, { keepAlive: true });
  // Mount PageB with keepAlive (caches PageA)
  app.mountPage('PageB', {}, { keepAlive: true });

  activeHistory = [];

  // Clear specific page 'PageA' from cache
  app.clearKeepAliveCache('PageA');

  // PageA's onUnmount should be triggered
  const hasPageAUnmounted = activeHistory.some((h) => h.page === 'A' && h.action === 'unmount');
  assert.strictEqual(hasPageAUnmounted, true, 'PageA should be unmounted when cleared from keep-alive cache');

  // Mount PageA again - should create a fresh instance (not restored)
  activeHistory = [];
  app.mountPage('PageA', {}, { keepAlive: true });

  const hasPageAMountedFresh = activeHistory.some((h) => h.page === 'A' && h.action === 'mount');
  assert.strictEqual(hasPageAMountedFresh, true, 'PageA should be freshly mounted after invalidation');

  global.document.body.removeChild(container);
  console.log('  ✅ app.clearKeepAliveCache(componentName) test passed!');
}

async function testClearKeepAliveCacheAll() {
  console.log('🧪 Testing app.clearKeepAliveCache() purging all entries...');

  const container = global.document.createElement('div');
  container.id = 'app';
  global.document.body.appendChild(container);

  activeHistory = [];

  const app = new AvenxApp({ target: '#app', keepAliveLimit: 5 });
  app.registerPage('PageA', PageA);
  app.registerPage('PageB', PageB);
  app.registerPage('PageC', PageC);

  // Mount PageA, PageB (PageA cached)
  app.mountPage('PageA', {}, { keepAlive: true });
  app.mountPage('PageB', {}, { keepAlive: true });

  activeHistory = [];

  // Clear all keep-alive entries
  app.clearKeepAliveCache();

  const hasPageAUnmounted = activeHistory.some((h) => h.page === 'A' && h.action === 'unmount');
  assert.strictEqual(hasPageAUnmounted, true, 'PageA should be unmounted when purging all cache');

  global.document.body.removeChild(container);
  console.log('  ✅ app.clearKeepAliveCache() all entries test passed!');
}

async function testComponentKeepAliveClear() {
  console.log('🧪 Testing this.$keepAlive.clear() from component instance...');

  const container = global.document.createElement('div');
  container.id = 'app';
  global.document.body.appendChild(container);

  activeHistory = [];

  const app = new AvenxApp({ target: '#app', keepAliveLimit: 5 });
  app.registerPage('PageA', PageA);
  app.registerPage('PageB', PageB);

  app.mountPage('PageA', {}, { keepAlive: true });
  app.mountPage('PageB', {}, { keepAlive: true });

  const activeComp = container.__avenx_comp_instance;
  assert.ok(activeComp);
  assert.ok(activeComp.$keepAlive);
  assert.strictEqual(typeof activeComp.$keepAlive.clear, 'function');

  activeHistory = [];
  const res = activeComp.$keepAlive.clear('PageA');
  assert.strictEqual(res, true, 'this.$keepAlive.clear should return true when cache entry evicted');

  const hasPageAUnmounted = activeHistory.some((h) => h.page === 'A' && h.action === 'unmount');
  assert.strictEqual(hasPageAUnmounted, true, 'this.$keepAlive.clear should trigger unmount of cached component');

  global.document.body.removeChild(container);
  console.log('  ✅ this.$keepAlive.clear() test passed!');
}

async function testComponentDirectClearKeepAliveCache() {
  console.log('🧪 Testing this.clearKeepAliveCache() helper method on component instance...');

  const container = global.document.createElement('div');
  container.id = 'app';
  global.document.body.appendChild(container);

  activeHistory = [];

  const app = new AvenxApp({ target: '#app', keepAliveLimit: 5 });
  app.registerPage('PageA', PageA);
  app.registerPage('PageB', PageB);

  app.mountPage('PageA', {}, { keepAlive: true });
  app.mountPage('PageB', {}, { keepAlive: true });

  const activeComp = container.__avenx_comp_instance;
  assert.ok(activeComp);
  assert.strictEqual(typeof activeComp.clearKeepAliveCache, 'function');

  activeHistory = [];
  const evicted = activeComp.clearKeepAliveCache('PageA');
  assert.strictEqual(evicted, true, 'this.clearKeepAliveCache should return true when cache entry evicted');

  const hasPageAUnmounted = activeHistory.some((h) => h.page === 'A' && h.action === 'unmount');
  assert.strictEqual(hasPageAUnmounted, true, 'this.clearKeepAliveCache should trigger unmount of cached component');

  global.document.body.removeChild(container);
  console.log('  ✅ this.clearKeepAliveCache() test passed!');
}

async function testKeepAliveCycleOverLimit() {
  console.log('🧪 Testing Keep-Alive cycle of limit + 1 pages never evicts the target...');

  const container = global.document.createElement('div');
  container.id = 'app';
  global.document.body.appendChild(container);

  class PageD extends AvenxPage {
    constructor(bridges, componentRegistry) {
      super({ text: 'Initial D' }, {}, bridges, '<div>Page D</div>', {}, componentRegistry);
    }
    onActivate(params) {
      activeHistory.push({ page: 'D', action: 'activate', params });
    }
    onDeactivate() {
      activeHistory.push({ page: 'D', action: 'deactivate' });
    }
    onMount() {
      activeHistory.push({ page: 'D', action: 'mount' });
    }
    onUnmount() {
      activeHistory.push({ page: 'D', action: 'unmount' });
    }
  }

  activeHistory = [];

  const app = new AvenxApp({ target: '#app', keepAliveLimit: 3 });
  app.registerPage('PageA', PageA);
  app.registerPage('PageB', PageB);
  app.registerPage('PageC', PageC);
  app.registerPage('PageD', PageD);
  const opts = { keepAlive: true };

  app.mountPage('PageA', {}, opts);
  const pageAInstance = container.__avenx_comp_instance;
  pageAInstance.state.text = 'A state';

  for (let lap = 1; lap <= 3; lap++) {
    for (const name of ['PageB', 'PageC', 'PageD']) {
      app.mountPage(name, {}, opts);
    }
    activeHistory = [];
    app.mountPage('PageA', { lap: String(lap) }, opts);

    assert.strictEqual(container.__avenx_comp_instance, pageAInstance, `lap ${lap}: should restore the same PageA instance`);
    assert.strictEqual(pageAInstance.state.text, 'A state', `lap ${lap}: should keep PageA state`);
    assert.strictEqual(
      activeHistory.some((h) => h.action === 'unmount' && h.page === 'A'),
      false,
      `lap ${lap}: PageA must not be unmounted while being navigated to`
    );
    assert.strictEqual(
      activeHistory.some((h) => h.action === 'mount'),
      false,
      `lap ${lap}: no page should be freshly mounted`
    );
    assert.deepStrictEqual(
      activeHistory.filter((h) => h.page === 'A' && h.action === 'activate'),
      [{ page: 'A', action: 'activate', params: { lap: String(lap) } }],
      `lap ${lap}: onActivate runs once with the current params`
    );
    assert.strictEqual(
      activeHistory.some((h) => h.page === 'B' && h.action === 'unmount'),
      false,
      `lap ${lap}: no page is evicted when the cache holds only the limit`
    );
  }

  global.document.body.removeChild(container);
  console.log('  ✅ Keep-Alive cycle over limit test passed!');
}

async function testClearDuringNavigationCancelsRestore() {
  console.log('🧪 Testing clearKeepAliveCache on the page being navigated to cancels its restore...');

  const container = global.document.createElement('div');
  container.id = 'app';
  global.document.body.appendChild(container);

  let clearResult = null;
  class PageE extends PageB {
    onDeactivate() {
      clearResult = this.$app.clearKeepAliveCache('PageA');
    }
  }

  activeHistory = [];
  const app = new AvenxApp({ target: '#app', keepAliveLimit: 5 });
  app.registerPage('PageA', PageA);
  app.registerPage('PageE', PageE);
  const opts = { keepAlive: true };

  app.mountPage('PageA', {}, opts);
  const pageAInstance = container.__avenx_comp_instance;
  app.mountPage('PageE', {}, opts);
  activeHistory = [];
  app.mountPage('PageA', {}, opts);

  assert.strictEqual(clearResult, true, 'the clear reaches the page reserved for restoration');
  assert.notStrictEqual(container.__avenx_comp_instance, pageAInstance, 'a cleared page is not restored');
  assert.strictEqual(
    activeHistory.some((h) => h.page === 'A' && h.action === 'mount'),
    true,
    'a cleared page is mounted fresh'
  );

  global.document.body.removeChild(container);
  console.log('  ✅ clear during navigation test passed!');
}

async function testFailedNavigationKeepsCachedTarget() {
  console.log('🧪 Testing a failed navigation returns the reserved page to the cache...');

  const container = global.document.createElement('div');
  container.id = 'app';
  global.document.body.appendChild(container);

  class PageF extends PageB {
    unmount() {
      return Promise.reject(new Error('leave blocked'));
    }
  }

  activeHistory = [];
  const app = new AvenxApp({ target: '#app', keepAliveLimit: 5 });
  app.registerPage('PageA', PageA);
  app.registerPage('PageF', PageF);

  app.mountPage('PageA', {}, { keepAlive: true });
  const pageAInstance = container.__avenx_comp_instance;
  app.mountPage('PageF', {}, {});

  const swallowed = [];
  const onRejection = (err) => swallowed.push(err);
  process.on('unhandledRejection', onRejection);
  app.mountPage('PageA', {}, { keepAlive: true });
  await new Promise((resolve) => setTimeout(resolve, 10));
  process.off('unhandledRejection', onRejection);
  assert.strictEqual(swallowed.length, 1, 'the leave failure still surfaces');

  assert.strictEqual(app.clearKeepAliveCache('PageA'), true, 'PageA is back in the cache after the failed navigation');
  assert.ok(pageAInstance, 'PageA instance existed');

  global.document.body.removeChild(container);
  console.log('  ✅ failed navigation test passed!');
}

try {
  await testKeepAliveBasic();
  await testKeepAliveEviction();
  await testKeepAliveCycleOverLimit();
  await testClearDuringNavigationCancelsRestore();
  await testFailedNavigationKeepsCachedTarget();
  await testSameClassReuse();
  await testClearKeepAliveCacheSpecific();
  await testClearKeepAliveCacheAll();
  await testComponentKeepAliveClear();
  await testComponentDirectClearKeepAliveCache();
  console.log('✅ All Keep-Alive integration tests successfully completed!');
} catch (error) {
  console.error('❌ Keep-Alive integration tests failed!');
  console.error(error);
  process.exit(1);
}
