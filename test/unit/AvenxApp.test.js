import assert from 'assert';
import '../helpers/register-happy-dom.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { bridge } from '../../lib/core/runtime/bridge.js';

console.log('Testing AvenxApp registration inspection APIs...');

const container = document.createElement('div');
container.id = 'app';
document.body.appendChild(container);

class TestComponent extends AvenxComponent {}

class AnotherComponent extends AvenxComponent {}

class HomePage extends AvenxComponent {}

class AboutPage extends AvenxComponent {}

const app = new AvenxApp({ target: '#app' });

console.log('Testing registered component names...');

app.register('TestComponent', TestComponent);
app.register('AnotherComponent', AnotherComponent);

// `VirtualList` used to appear here unconditionally, because AvenxApp imported
// and registered it in its constructor -- which put it, the template renderer
// and the DOM patcher into every bundle whether or not the application wrote
// the tag. Built-ins now come from a registry the compiler fills when it sees
// the tag, so an app that registers two components has two components.
assert.deepStrictEqual(
  app.getRegisteredComponents(),
  ['TestComponent', 'AnotherComponent'],
  'getRegisteredComponents() should return registered component names',
);

// The built-in is still available; it arrives with the module that registers
// it, which is what the compiler links when a template references the tag.
await import('../../lib/core/runtime/installVirtualList.js');
const appWithBuiltins = new AvenxApp({ target: '#app' });
assert.ok(
  appWithBuiltins.getRegisteredComponents().includes('VirtualList'),
  'a built-in is registered once its install module has been imported',
);

console.log('Registered component names returned correctly.');

console.log('Testing registered page names...');

app.registerPage('HomePage', HomePage);
app.registerPage('AboutPage', AboutPage);

assert.deepStrictEqual(
  app.getRegisteredPages(),
  ['HomePage', 'AboutPage'],
  'getRegisteredPages() should return registered page names',
);

console.log('Registered page names returned correctly.');

console.log('Testing registration and mounting of component created via AvenxComponent.extend()...');

const ExtendedCard = AvenxComponent.extend({
  name: 'ExtendedCard',
  state: { theme: 'dark' },
  methods: {
    toggleTheme() {
      this.state.theme = this.state.theme === 'dark' ? 'light' : 'dark';
    },
  },
});

app.register('ExtendedCard', ExtendedCard);
assert.ok(
  app.getRegisteredComponents().includes('ExtendedCard'),
  'getRegisteredComponents() should include ExtendedCard',
);

const cardInstance = new ExtendedCard();
assert.strictEqual(cardInstance.state.theme, 'dark');
cardInstance.toggleTheme();
assert.strictEqual(cardInstance.state.theme, 'light');

console.log('AvenxComponent.extend() registration and instantiation test passed.');

console.log('Testing registerBridge duplicate error messages (AVX_R10)...');

const bridgeApp = new AvenxApp({ target: '#app' });
const cart = bridge({ state: { count: 0 } });
bridgeApp.registerBridge('cart', cart);

assert.throws(
  () => bridgeApp.registerBridge('cart', cart),
  (err) =>
    err.code === 'AVX_R10' &&
    err.message.includes('Available bridges: none.') &&
    !err.message.includes('Available bridges: cart') &&
    err.message.includes('compiler emits registerBridge') &&
    !err.message.includes('Please use a unique name'),
  're-registering the same bridge object should say the call is redundant and exclude the colliding name',
);

const flags = { beta: false };
bridgeApp.registerBridge('flags', flags);

assert.throws(
  () => bridgeApp.registerBridge('cart', bridge({ state: { count: 1 } })),
  (err) =>
    err.code === 'AVX_R10' &&
    err.message.includes('Available bridges: flags.') &&
    !err.message.includes('Available bridges: flags,cart') &&
    !err.message.includes('Available bridges: cart,flags') &&
    err.message.includes('Please use a unique name'),
  'registering a different object under an existing name should suggest a unique name and list only other bridges',
);

console.log('registerBridge duplicate error message tests passed.');

// --- app.unmount() tests (Issue #2458) ---
console.log('Testing app.unmount() teardown, re-mount, portals, keep-alive, and router cleanup...');

{
  // 1. Safe on a never-mounted app and idempotent when called twice
  const freshTarget = document.createElement('div');
  freshTarget.id = 'unmount-fresh';
  document.body.appendChild(freshTarget);
  const freshApp = new AvenxApp({ target: '#unmount-fresh' });
  assert.doesNotThrow(() => freshApp.unmount(), 'unmount() on a never-mounted app must not throw');
  assert.doesNotThrow(() => freshApp.unmount(), 'calling unmount() twice must not throw');
  assert.deepStrictEqual(freshApp.activeComponents, []);
  assert.strictEqual(freshApp.activePage, null);
  freshTarget.remove();
}

{
  // 2. Destroys active components + portals, runs onUnmount, preserves registrations & bridges, allows clean re-mount
  await import('../../lib/core/renderer/installStringRenderer.js');
  const rootTarget = document.createElement('div');
  rootTarget.id = 'unmount-root';
  const overlayTarget = document.createElement('div');
  overlayTarget.id = 'unmount-overlays';
  document.body.appendChild(rootTarget);
  document.body.appendChild(overlayTarget);

  const lifecycleEvents = [];
  const sharedBridge = bridge({ state: { label: 'ready' } });

  class PortalWidget extends AvenxComponent {
    constructor(bridges) {
      super(
        { clicks: 0 },
        {},
        bridges,
        '<div class="widget"><button @click="inc()">Hit</button><template data-ax-portal="true" data-ax-portal-to="#unmount-overlays"><span class="overlay-badge">Overlay</span></template></div>',
        {
          inc: 'this.state.clicks += 1',
        },
      );
    }
    onMount() {
      lifecycleEvents.push('mount');
    }
    onUnmount() {
      lifecycleEvents.push('unmount');
    }
  }

  const mountApp = new AvenxApp({ target: '#unmount-root' });
  mountApp.registerBridge('shared', sharedBridge);
  mountApp.register('PortalWidget', PortalWidget);

  mountApp.mount('PortalWidget');
  assert.strictEqual(mountApp.activeComponents.length, 1);
  assert.ok(mountApp.activePage instanceof PortalWidget);
  assert.ok(rootTarget.querySelector('.widget'), 'widget DOM should be mounted');
  assert.ok(overlayTarget.querySelector('.overlay-badge'), 'portalled DOM should be rendered in overlay target');

  mountApp.unmount();
  assert.deepStrictEqual(mountApp.activeComponents, [], 'activeComponents must be empty after unmount()');
  assert.strictEqual(mountApp.activePage, null, 'activePage must be null after unmount()');
  assert.strictEqual(rootTarget.childNodes.length, 0, 'mount target must have no leftover DOM after unmount()');
  assert.strictEqual(
    overlayTarget.childNodes.length,
    0,
    'portal target must have no leftover nodes or anchor comments after unmount()',
  );
  assert.deepStrictEqual(lifecycleEvents, ['mount', 'unmount'], 'onUnmount lifecycle hook must run');

  // Calling unmount() again is a no-op and does not re-run hooks
  mountApp.unmount();
  assert.deepStrictEqual(lifecycleEvents, ['mount', 'unmount']);

  // Registrations and bridges survive unmount()
  assert.ok(mountApp.getRegisteredComponents().includes('PortalWidget'));
  assert.strictEqual(mountApp.hasBridge('shared'), true);
  assert.strictEqual(mountApp.bridges.shared, sharedBridge);

  // Re-mounting works cleanly without duplicated DOM or listeners
  mountApp.mount('PortalWidget');
  assert.strictEqual(mountApp.activeComponents.length, 1);
  assert.strictEqual(rootTarget.querySelectorAll('.widget').length, 1, 'no duplicated DOM after re-mount');
  assert.strictEqual(overlayTarget.querySelectorAll('.overlay-badge').length, 1, 'no duplicated portal after re-mount');
  const btn = rootTarget.querySelector('button');
  btn.click();
  assert.strictEqual(
    mountApp.activeComponents[0].state.clicks,
    1,
    'click handler must fire once (no duplicated listeners)',
  );

  mountApp.unmount();
  assert.strictEqual(rootTarget.childNodes.length, 0);
  assert.strictEqual(overlayTarget.childNodes.length, 0);
  assert.deepStrictEqual(lifecycleEvents, ['mount', 'unmount', 'mount', 'unmount']);
  rootTarget.remove();
  overlayTarget.remove();
}

{
  // 3. Detaches router listeners and clears keep-alive cached pages on unmount()
  await import('../../lib/core/runtime/installRouter.js');
  const routerTarget = document.createElement('div');
  routerTarget.id = 'unmount-router-root';
  document.body.appendChild(routerTarget);

  let homeUnmounts = 0;
  let aboutMounts = 0;

  class CachedHome extends AvenxComponent {
    constructor(bridges) {
      super({}, {}, bridges, '<p class="home">Home</p>');
    }
    onUnmount() {
      homeUnmounts += 1;
    }
  }
  class AboutView extends AvenxComponent {
    constructor(bridges) {
      super({}, {}, bridges, '<p class="about">About</p>');
    }
    onMount() {
      aboutMounts += 1;
    }
  }

  const routedApp = new AvenxApp({ target: '#unmount-router-root' });
  routedApp.registerPage('CachedHome', CachedHome);
  routedApp.registerPage('AboutView', AboutView);

  routedApp.mountPage('CachedHome', {}, { keepAlive: true });
  routedApp.mountPage('AboutView');
  assert.strictEqual(homeUnmounts, 0, 'CachedHome should be in keep-alive cache, not unmounted yet');

  window.location.hash = '#/about';
  routedApp.initRouter({ '/': 'CachedHome', '/about': 'AboutView' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const mountsBeforeUnmount = aboutMounts;

  routedApp.unmount();
  assert.strictEqual(routedApp.router, null, 'router must be cleared on unmount()');
  assert.strictEqual(homeUnmounts, 1, 'keep-alive cached page must be unmounted by app.unmount()');
  assert.strictEqual(routerTarget.childNodes.length, 0);

  // Subsequent hash changes must not trigger the detached router
  window.location.hash = '#/about-again';
  window.dispatchEvent(new Event('hashchange'));
  window.location.hash = '#/about';
  window.dispatchEvent(new Event('hashchange'));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.strictEqual(aboutMounts, mountsBeforeUnmount, 'detached router must not handle hashchange after unmount()');

  routerTarget.remove();
}

console.log('app.unmount() tests passed.');

console.log('AvenxApp registration inspection tests passed.');
