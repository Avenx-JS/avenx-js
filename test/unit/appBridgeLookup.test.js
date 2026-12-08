import assert from 'assert';
import '../helpers/register-happy-dom.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { bridge } from '../../lib/core/runtime/bridge.js';

console.log('Testing app.hasBridge() and app.getRegisteredBridges()...');

const container = document.createElement('div');
container.id = 'app';
document.body.appendChild(container);

// Nothing registered yet.
const emptyApp = new AvenxApp({ target: '#app' });
assert.deepStrictEqual(emptyApp.getRegisteredBridges(), [], 'a new app has no bridges');
assert.strictEqual(emptyApp.hasBridge('flags'), false, 'an unregistered name is not a bridge');

// The guard pattern from the AVX_R10 resolution.
const guardApp = new AvenxApp({ target: '#app' });
const registerFlags = () => {
  if (!guardApp.hasBridge('flags')) {
    guardApp.registerBridge('flags', { betaEnabled: false });
  }
};
registerFlags();
assert.doesNotThrow(registerFlags, 'a guarded second registration does not throw AVX_R10');
assert.strictEqual(guardApp.hasBridge('flags'), true, 'the guarded registration happened');
assert.deepStrictEqual(guardApp.getRegisteredBridges(), ['flags'], 'the guarded name is registered once');
assert.throws(
  () => guardApp.registerBridge('flags', { betaEnabled: true }),
  (err) => err.code === 'AVX_R10',
  'an unguarded duplicate still throws AVX_R10',
);
assert.strictEqual(guardApp.hasBridge('flags'), true, 'a rejected duplicate leaves the first registration');
assert.deepStrictEqual(guardApp.getRegisteredBridges(), ['flags'], 'a rejected duplicate adds no name');

// A bridge() instance and a plain object, side by side.
let setupRuns = 0;
const auth = bridge({
  state: { user: null },
  setup() {
    setupRuns++;
  },
});
const app = new AvenxApp({ target: '#app' });
app.registerBridge('auth', auth);
app.registerBridge('flags', { betaEnabled: false });

assert.strictEqual(app.hasBridge('auth'), true, 'a bridge() instance is found');
assert.strictEqual(app.hasBridge('flags'), true, 'a plain-object bridge is found');
assert.strictEqual(app.hasBridge('cart'), false, 'a name that was never registered is not found');
assert.strictEqual(app.hasBridge('Auth'), false, 'names are matched exactly');
assert.strictEqual(app.hasBridge(''), false, 'an empty name is not found');

const names = app.getRegisteredBridges();
assert.ok(Array.isArray(names), 'getRegisteredBridges returns an array');
assert.deepStrictEqual([...names].sort(), ['auth', 'flags'], 'both registrations are listed');
assert.ok(
  names.every((name) => typeof name === 'string'),
  'the names are strings, like getRegisteredComponents()',
);

// Neither method initialises, registers or replaces anything.
assert.strictEqual(setupRuns, 0, "neither method runs a bridge()'s setup()");
const before = { ...app.bridges };
app.hasBridge('auth');
app.hasBridge('missing');
app.getRegisteredBridges();
assert.deepStrictEqual(Object.keys(app.bridges), Object.keys(before), 'no name is added or removed');
assert.strictEqual(app.bridges.auth, before.auth, 'the bridge() instance is the same object');
assert.strictEqual(app.bridges.flags, before.flags, 'the plain-object bridge is the same object');
assert.strictEqual(setupRuns, 0, 'setup() has still not run');
assert.strictEqual(app.bridges.auth.user, null, 'reading the bridge itself initialises it');
assert.strictEqual(setupRuns, 1, 'the setup() counter does count a real first use');

// The returned array is a copy, not the registry.
names.push('injected');
assert.strictEqual(app.hasBridge('injected'), false, 'pushing onto the result registers nothing');
assert.deepStrictEqual([...app.getRegisteredBridges()].sort(), ['auth', 'flags'], 'the next call is unaffected');
assert.notStrictEqual(app.getRegisteredBridges(), app.getRegisteredBridges(), 'each call returns a new array');

// A non-string argument is false, never coerced and never thrown on.
const numbered = new AvenxApp({ target: '#app' });
numbered.registerBridge('42', { answer: true });
numbered.registerBridge('[object Object]', { odd: true });
assert.strictEqual(numbered.hasBridge('42'), true, 'the string name is found');
for (const value of [42, undefined, null, true, {}, [], ['42'], new String('42'), Symbol('42'), () => '42']) {
  let result;
  assert.doesNotThrow(
    () => {
      result = numbered.hasBridge(value);
    },
    `hasBridge(${String(typeof value)}) does not throw`,
  );
  assert.strictEqual(result, false, `hasBridge(${String(typeof value)}) is false, not a coerced lookup`);
}

// Names that live on Object.prototype are not registered bridges.
for (const inherited of ['toString', 'constructor', 'hasOwnProperty', 'valueOf', '__proto__']) {
  assert.strictEqual(app.hasBridge(inherited), false, `an inherited "${inherited}" is not a bridge`);
}

console.log('app.hasBridge() and app.getRegisteredBridges() tests passed.');
