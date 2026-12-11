import assert from 'assert';
import '../helpers/register-happy-dom.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { bridge } from '../../lib/core/runtime/bridge.js';

console.log('Testing app.unregister() and the inverse registry operations...');

const container = document.createElement('div');
container.id = 'app';
document.body.appendChild(container);

class Card extends AvenxComponent {}
class Dashboard extends AvenxComponent {}
const AuthGuard = () => true;
const focusDirective = { mounted() {} };

// --- Components --------------------------------------------------------------
{
  const app = new AvenxApp({ target: '#app' });
  app.register('Card', Card);
  assert.ok(app.getRegisteredComponents().includes('Card'), 'Card is registered');

  assert.strictEqual(app.unregister('Card'), true, 'unregister removes the component and returns true');
  assert.ok(!app.getRegisteredComponents().includes('Card'), 'getRegisteredComponents reflects the removal');
  assert.strictEqual(app.unregister('Card'), false, 'unregistering an unknown name returns false');
  assert.strictEqual(app.unregister('Never'), false, 'a name that was never registered returns false');
  assert.strictEqual(app.unregister(123), false, 'a non-string name returns false');

  // After removal, mounting by name behaves like an unknown component.
  assert.throws(
    () => app.mount('Card'),
    (err) => err.code === 'AVX_R03',
    'mounting an unregistered component name is the unknown-component error (AVX_R03)',
  );
}

// --- A mounted component keeps working after its registration is removed -----
{
  const app = new AvenxApp({ target: '#app' });
  app.register('Card', Card);
  app.mount('Card');
  const live = app.activeComponents[app.activeComponents.length - 1];
  assert.ok(live instanceof Card, 'a Card instance is mounted');

  assert.strictEqual(app.unregister('Card'), true, 'the registration is removed while an instance is live');
  assert.ok(app.activeComponents.includes(live), 'the live instance is unaffected by the removal');
  assert.doesNotThrow(() => live.update(), 'the live instance still updates after its name is unregistered');
}

// --- Pages -------------------------------------------------------------------
{
  const app = new AvenxApp({ target: '#app' });
  app.registerPage('Dashboard', Dashboard);
  assert.ok(app.getRegisteredPages().includes('Dashboard'), 'Dashboard is registered');

  assert.strictEqual(app.unregisterPage('Dashboard'), true, 'unregisterPage removes the page and returns true');
  assert.ok(!app.getRegisteredPages().includes('Dashboard'), 'getRegisteredPages reflects the removal');
  assert.strictEqual(app.unregisterPage('Dashboard'), false, 'unregistering an unknown page returns false');

  // After removal, resolving the page behaves like an unknown page.
  await assert.rejects(
    app.resolvePage('Dashboard'),
    (err) => err.code === 'AVX_R02',
    'resolving an unregistered page is the unknown-page error (AVX_R02)',
  );
}

// --- Guards ------------------------------------------------------------------
{
  const app = new AvenxApp({ target: '#app' });
  app.registerGuard('AuthGuard', AuthGuard);
  assert.strictEqual(app.guards.AuthGuard, AuthGuard, 'AuthGuard is registered');

  assert.strictEqual(app.unregisterGuard('AuthGuard'), true, 'unregisterGuard removes the guard and returns true');
  assert.ok(!('AuthGuard' in app.guards), 'the guard name is gone');
  assert.strictEqual(app.unregisterGuard('AuthGuard'), false, 'unregistering an unknown guard returns false');
}

// --- Directives --------------------------------------------------------------
{
  const app = new AvenxApp({ target: '#app' });
  app.directive('focus', focusDirective);
  assert.ok(app.directives.has('focus'), 'the directive is registered');

  assert.strictEqual(app.unregisterDirective('focus'), true, 'unregisterDirective removes it and returns true');
  assert.ok(!app.directives.has('focus'), 'the directive name is gone');
  assert.strictEqual(app.unregisterDirective('focus'), false, 'unregistering an unknown directive returns false');
}

// --- Bridges: a released name can be registered again ------------------------
{
  const app = new AvenxApp({ target: '#app' });
  app.registerBridge('flags', { betaEnabled: false });
  assert.strictEqual(app.hasBridge('flags'), true, 'the bridge is registered');

  assert.strictEqual(app.unregisterBridge('flags'), true, 'unregisterBridge removes it and returns true');
  assert.strictEqual(app.hasBridge('flags'), false, 'the bridge name is released');
  assert.ok(!app.getRegisteredBridges().includes('flags'), 'getRegisteredBridges reflects the removal');
  assert.strictEqual(app.unregisterBridge('flags'), false, 'unregistering an unknown bridge returns false');

  // The whole point: the released name registers again without AVX_R10.
  assert.doesNotThrow(
    () => app.registerBridge('flags', bridge({ state: { betaEnabled: true } })),
    'a released bridge name can be registered again without AVX_R10',
  );
  assert.strictEqual(app.hasBridge('flags'), true, 're-registration took effect');
}

console.log('  ✅ app.unregister() and friends passed!');
