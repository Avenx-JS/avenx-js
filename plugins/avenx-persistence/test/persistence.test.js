import assert from 'assert';
import '../../../test/helpers/register-happy-dom.js';
import { AvenxApp, AvenxComponent, bridge, nextTick } from '../../../lib/core/index.js';
import {
  avenxPersistence,
  browserLocalStorage,
  browserSessionStorage,
  createAvenxPersistence,
  memoryStorage,
  persist,
} from '../src/index.js';
import { getController } from '../src/registry.js';
import { captureLogs, countingStorage, installWebStorage, loggedMatching, reset, seed } from './helpers.js';

captureLogs();

const mountTarget = document.createElement('div');
mountTarget.id = 'app';
document.body.appendChild(mountTarget);

/**
 * Creates an app bound to the shared mount target.
 * @returns {AvenxApp} A fresh application instance.
 */
function createApp() {
  return new AvenxApp({ target: '#app' });
}

/**
 * Builds a persisted counter bridge, the fixture most scenarios below use.
 * @param {object} options - The persist() options; `key` defaults to 'counter'.
 * @returns {object} The bridge instance.
 */
function counterBridge(options) {
  return bridge({
    state: { count: 0, label: 'idle', session: { token: null } },

    /**
     * @returns {boolean} True while the counter is untouched.
     */
    get isPristine() {
      return this.count === 0;
    },

    increment() {
      this.count++;
    },

    rename(label) {
      this.label = label;
    },

    signIn(token) {
      this.session.token = token;
    },

    setup() {
      return persist(this, { key: 'counter', ...options });
    },
  });
}

// ---------------------------------------------------------------------------
// 1. Plugin installation and lifecycle
// ---------------------------------------------------------------------------

/**
 * The plugin installs through app.use() in both supported shapes and exposes
 * its handle on the application.
 */
async function testPluginInstallation() {
  console.log('  1. Testing plugin installation and lifecycle...');
  reset();

  const app = createApp();
  app.use(avenxPersistence, { prefix: 'shop:' });

  assert.ok(app.$persistence, 'app.$persistence is installed');
  assert.deepStrictEqual(app.$persistence.keys(), [], 'no persisted bridges are registered yet');

  // AvenxApp already guards against installing the same plugin twice.
  app.use(avenxPersistence);
  assert.ok(app.$persistence, 'a repeated install leaves the handle in place');

  const configured = createAvenxPersistence({ prefix: 'other:' });
  const secondApp = createApp();
  secondApp.use(configured);
  assert.ok(secondApp.$persistence, 'the factory form installs too');

  assert.throws(
    () => avenxPersistence.install(null),
    /Invalid AvenxApp instance/,
    'installing without an app is rejected',
  );
  assert.throws(
    () => avenxPersistence.install(createApp(), { version: 'one' }),
    /"version" that is not a finite number/,
    'bad defaults are rejected at install time',
  );

  console.log('  ✅ Plugin installation and lifecycle passed!');
}

// ---------------------------------------------------------------------------
// 2. Initial state, with nothing persisted yet
// ---------------------------------------------------------------------------

/**
 * A first-time visitor sees the bridge's declared defaults, and an application
 * that only reads state writes nothing.
 */
async function testInitialState() {
  console.log('  2. Testing initial state with no persisted value...');
  reset();

  const storage = countingStorage();
  const counter = counterBridge({ storage });

  assert.strictEqual(counter.count, 0, 'the declared default is used');
  assert.strictEqual(counter.label, 'idle', 'every declared default is used');
  assert.strictEqual(counter.isPristine, true, 'getters still work through the wrapped definition');

  await nextTick();
  assert.strictEqual(storage.counts.writes, 0, 'reading state alone never writes');
  assert.strictEqual(storage.counts.reads, 1, 'storage is consulted exactly once, at hydration');

  console.log('  ✅ Initial state with no persisted value passed!');
}

// ---------------------------------------------------------------------------
// 3. State -> storage
// ---------------------------------------------------------------------------

/**
 * A state change reaches storage, wrapped in the versioned envelope.
 */
async function testPersistingChanges() {
  console.log('  3. Testing persistence of state changes...');
  reset();

  const storage = countingStorage();
  const counter = counterBridge({ storage, version: 3 });

  counter.increment();
  await nextTick();

  const stored = JSON.parse(storage.getItem('avenx:counter'));
  assert.strictEqual(stored.avenx, 1, 'the envelope records its own format version');
  assert.strictEqual(stored.version, 3, 'the envelope records the application schema version');
  assert.deepStrictEqual(
    stored.state,
    { count: 1, label: 'idle', session: { token: null } },
    'every persisted key is stored',
  );
  assert.ok(!('isPristine' in stored.state), 'getters are derived, not persisted');

  counter.signIn('abc');
  await nextTick();
  assert.strictEqual(
    JSON.parse(storage.getItem('avenx:counter')).state.session.token,
    'abc',
    'a nested mutation is persisted',
  );

  console.log('  ✅ Persisting state changes passed!');
}

// ---------------------------------------------------------------------------
// 4. Write economy: no loops, no redundant writes
// ---------------------------------------------------------------------------

/**
 * Many mutations in one tick produce one write, a write that would reproduce
 * what storage already holds is skipped, and restoring never writes back.
 */
async function testWriteEconomy() {
  console.log('  4. Testing write coalescing and loop avoidance...');
  reset();

  const storage = countingStorage();
  const counter = counterBridge({ storage });

  counter.increment();
  counter.increment();
  counter.increment();
  await nextTick();
  assert.strictEqual(storage.counts.writes, 1, 'a burst of mutations in one tick collapses into one write');
  assert.strictEqual(counter.count, 3, 'every mutation still applied');

  counter.rename('idle');
  await nextTick();
  assert.strictEqual(storage.counts.writes, 1, 'assigning the value already stored writes nothing');

  // $dispose runs the bridge cleanup and resets state; the next read re-runs
  // setup(), which restores. That round trip is the one a page reload makes.
  const writesBeforeReload = storage.counts.writes;
  counter.$dispose();
  assert.strictEqual(counter.count, 3, 'state came back from storage after a teardown');
  await nextTick();
  assert.strictEqual(storage.counts.writes, writesBeforeReload, 'restoring state does not write it straight back');

  console.log('  ✅ Write coalescing and loop avoidance passed!');
}

// ---------------------------------------------------------------------------
// 5. Storage -> state
// ---------------------------------------------------------------------------

/**
 * State left behind by an earlier page load is restored, and keys that are
 * absent from it keep the bridge's declared defaults.
 */
async function testRestoringState() {
  console.log('  5. Testing restoration of persisted state...');
  reset();

  const storage = countingStorage();
  seed(storage, 'avenx:counter', { count: 42, session: { token: 'xyz' } });

  const counter = counterBridge({ storage });
  assert.strictEqual(counter.count, 42, 'a persisted value is restored');
  assert.strictEqual(counter.session.token, 'xyz', 'nested persisted values are restored');
  assert.strictEqual(counter.label, 'idle', 'a key absent from storage keeps its declared default');
  assert.strictEqual(counter.isPristine, false, 'getters recompute from the restored state');

  counter.increment();
  await nextTick();
  assert.strictEqual(
    JSON.parse(storage.getItem('avenx:counter')).state.count,
    43,
    'the restored value is the base for later changes',
  );

  console.log('  ✅ Restoring persisted state passed!');
}

/**
 * Restoration can be switched off while saving continues.
 */
async function testRestoreDisabled() {
  console.log('  5b. Testing restore: false...');
  reset();

  const storage = countingStorage();
  seed(storage, 'avenx:counter', { count: 99 });

  const counter = counterBridge({ storage, restore: false });
  assert.strictEqual(counter.count, 0, 'nothing was restored');
  assert.strictEqual(storage.counts.reads, 0, 'storage was not even read');

  counter.increment();
  await nextTick();
  assert.strictEqual(JSON.parse(storage.getItem('avenx:counter')).state.count, 1, 'saving still happens');

  console.log('  ✅ restore: false passed!');
}

// ---------------------------------------------------------------------------
// 6. Several persisted bridges side by side
// ---------------------------------------------------------------------------

/**
 * Two persisted bridges keep independent keys, and a shared key is refused.
 */
async function testMultipleBridges() {
  console.log('  6. Testing multiple persisted bridges...');
  reset();

  const storage = memoryStorage();
  seed(storage, 'avenx:theme', { mode: 'dark' });

  const theme = bridge({
    state: { mode: 'light' },
    toggle() {
      this.mode = this.mode === 'light' ? 'dark' : 'light';
    },
    setup() {
      return persist(this, { key: 'theme', storage });
    },
  });
  const counter = counterBridge({ storage });

  assert.strictEqual(theme.mode, 'dark', 'the theme bridge restored its own key');
  assert.strictEqual(counter.count, 0, 'the counter bridge is unaffected by it');

  theme.toggle();
  counter.increment();
  await nextTick();

  assert.strictEqual(JSON.parse(storage.getItem('avenx:theme')).state.mode, 'light', 'each bridge writes its own key');
  assert.strictEqual(JSON.parse(storage.getItem('avenx:counter')).state.count, 1, 'the other key is untouched');

  const app = createApp();
  app.use(avenxPersistence);
  assert.deepStrictEqual(app.$persistence.keys().sort(), ['counter', 'theme'], 'both keys are registered');

  const clashing = bridge({
    state: { mode: 'light' },
    setup() {
      return persist(this, { key: 'theme', storage });
    },
  });
  assert.throws(() => clashing.mode, /already used by another persisted bridge/, 'two bridges may not share one key');

  console.log('  ✅ Multiple persisted bridges passed!');
}

// ---------------------------------------------------------------------------
// 7. Keys and prefixes
// ---------------------------------------------------------------------------

/**
 * The storage key is the prefix plus the key, and the prefix can be set
 * per bridge or once for the whole application.
 */
async function testKeysAndPrefixes() {
  console.log('  7. Testing custom keys and prefixes...');
  reset();

  const storage = memoryStorage();
  const scoped = bridge({
    state: { value: 1 },
    bump() {
      this.value++;
    },
    setup() {
      return persist(this, { key: 'checkout/step', storage, prefix: 'shop::' });
    },
  });
  scoped.bump();
  await nextTick();
  assert.ok(storage.getItem('shop::checkout/step'), 'the per-bridge prefix and key form the storage key');

  reset();
  const appStorage = memoryStorage();
  const app = createApp();
  app.use(avenxPersistence, { prefix: 'myapp:', storage: appStorage });

  const counter = counterBridge({});
  counter.increment();
  await nextTick();
  assert.ok(appStorage.getItem('myapp:counter'), 'application defaults reach a bridge that names neither');
  assert.strictEqual(appStorage.getItem('avenx:counter'), null, 'the built-in prefix was overridden');

  console.log('  ✅ Custom keys and prefixes passed!');
}

// ---------------------------------------------------------------------------
// 8. Storage adapters
// ---------------------------------------------------------------------------

/**
 * Any object with the Web Storage methods is a usable backend, including the
 * browser's own two areas.
 */
async function testStorageAdapters() {
  console.log('  8. Testing storage adapters...');
  reset();

  const written = [];
  const custom = {
    values: new Map(),
    getItem(key) {
      return this.values.has(key) ? this.values.get(key) : null;
    },
    setItem(key, value) {
      written.push(key);
      this.values.set(key, value);
    },
    removeItem(key) {
      this.values.delete(key);
    },
  };

  const counter = counterBridge({ storage: custom });
  counter.increment();
  await nextTick();
  assert.deepStrictEqual(
    written,
    ['avenx:counter', 'avenx:__avenx_persistence_index__'],
    'the custom adapter received the write, and the record of it',
  );

  reset();
  const restoreGlobals = installWebStorage();
  try {
    const sessionCounter = counterBridge({ key: 'session-counter', storage: browserSessionStorage() });
    sessionCounter.increment();
    await nextTick();
    assert.ok(globalThis.sessionStorage.getItem('avenx:session-counter'), 'sessionStorage is written through directly');

    reset();
    const localCounter = counterBridge({ key: 'local-counter', storage: browserLocalStorage() });
    localCounter.increment();
    await nextTick();
    assert.ok(globalThis.localStorage.getItem('avenx:local-counter'), 'localStorage is the browser default');
    assert.strictEqual(
      browserLocalStorage(),
      globalThis.localStorage,
      'the platform object is used as the adapter, unwrapped',
    );
  } finally {
    restoreGlobals();
  }

  // A browser that refuses to store anything must not stop the application:
  // the plugin degrades to memory, warns once, and carries on.
  reset();
  const blocked = installWebStorage({
    local: {
      getItem: () => null,
      setItem() {
        throw new Error('storage is disabled');
      },
      removeItem() {},
    },
  });
  try {
    const fallback = browserLocalStorage();
    const blockedCounter = counterBridge({ key: 'blocked-counter', storage: fallback });
    blockedCounter.increment();
    await nextTick();
    assert.strictEqual(blockedCounter.count, 1, 'the application keeps working with storage blocked');
    assert.strictEqual(loggedMatching('falling back to in-memory storage').length, 1, 'the fallback is reported once');
  } finally {
    blocked();
  }

  reset();
  assert.ok(browserLocalStorage(), 'an environment with no localStorage at all still yields an adapter');
  assert.strictEqual(loggedMatching('localStorage is unavailable').length, 1, 'and says so');

  reset();
  const scratch = memoryStorage();
  scratch.setItem('a', 1);
  assert.strictEqual(scratch.getItem('a'), '1', 'the memory adapter stores strings');
  assert.strictEqual(scratch.getItem('missing'), null, 'an absent entry reads as null');
  scratch.removeItem('a');
  assert.strictEqual(scratch.getItem('a'), null, 'removal works');

  const badAdapter = bridge({
    state: { a: 1 },
    setup() {
      return persist(this, { key: 'bad-adapter', storage: { getItem() {} } });
    },
  });
  assert.throws(() => badAdapter.a, /not a storage adapter/, 'an incomplete adapter is rejected');

  console.log('  ✅ Storage adapters passed!');
}

// ---------------------------------------------------------------------------
// 9. Choosing what is persisted
// ---------------------------------------------------------------------------

/**
 * include and exclude narrow what leaves the application, and a name that
 * matches no declared state key is reported rather than ignored.
 */
async function testIncludeExclude() {
  console.log('  9. Testing include and exclude...');
  reset();

  const storage = memoryStorage();
  const included = counterBridge({ storage, include: ['count'] });
  included.increment();
  included.rename('busy');
  await nextTick();

  const includedState = JSON.parse(storage.getItem('avenx:counter')).state;
  assert.deepStrictEqual(includedState, { count: 1 }, 'only the included key is persisted');

  reset();
  const otherStorage = memoryStorage();
  const excluded = counterBridge({ storage: otherStorage, exclude: ['session'] });
  excluded.increment();
  excluded.signIn('secret');
  await nextTick();

  const excludedState = JSON.parse(otherStorage.getItem('avenx:counter')).state;
  assert.deepStrictEqual(excludedState, { count: 1, label: 'idle' }, 'the excluded key never leaves the application');

  // A bridge initializes on first use, so a configuration mistake surfaces
  // when it is first read — with the message naming what is wrong.
  reset();
  assert.throws(
    () => counterBridge({ include: ['typo'] }).count,
    /which the bridge does not declare in state/,
    'an unknown include key is refused',
  );
  reset();
  assert.throws(
    () => counterBridge({ exclude: ['typo'] }).count,
    /which the bridge does not declare in state/,
    'an unknown exclude key is refused',
  );
  reset();
  assert.throws(
    () => counterBridge({ include: ['count'], exclude: ['label'] }).count,
    /both "include" and "exclude"/,
    'the two are mutually exclusive',
  );
  reset();
  assert.throws(
    () => counterBridge({ exclude: ['count', 'label', 'session'] }).count,
    /would persist no state at all/,
    'excluding everything is a mistake worth naming',
  );

  // Getters are derived, so they are never persisted even without `exclude`.
  reset();
  const derivedStorage = memoryStorage();
  const derived = counterBridge({ storage: derivedStorage });
  derived.increment();
  await nextTick();
  const derivedState = JSON.parse(derivedStorage.getItem('avenx:counter')).state;
  assert.ok(!('isPristine' in derivedState), 'a getter is left out of the persisted keys');
  assert.deepStrictEqual(
    Object.keys(derivedState).sort(),
    ['count', 'label', 'session'],
    'every declared state key is persisted, and nothing else',
  );

  console.log('  ✅ include and exclude passed!');
}

// ---------------------------------------------------------------------------
// 10. Serialization
// ---------------------------------------------------------------------------

/**
 * A custom serializer sees a detached plain snapshot and owns the whole
 * round trip.
 */
async function testCustomSerialization() {
  console.log('  10. Testing custom serialization...');
  reset();

  const storage = memoryStorage();
  const seen = [];

  /**
   * A deliberately unusual format, to prove nothing assumes JSON.
   * @param {object} envelope - The envelope to encode.
   * @returns {string} The encoded envelope.
   */
  const serialize = (envelope) => {
    seen.push(envelope);
    return `v${envelope.version}|${JSON.stringify(envelope.state)}`;
  };

  /**
   * @param {string} raw - The encoded envelope.
   * @returns {object} The decoded envelope.
   */
  const deserialize = (raw) => {
    const separator = raw.indexOf('|');
    return { avenx: 1, version: Number(raw.slice(1, separator)), state: JSON.parse(raw.slice(separator + 1)) };
  };

  const counter = counterBridge({ storage, version: 7, serialize, deserialize });
  counter.increment();
  await nextTick();

  assert.strictEqual(
    storage.getItem('avenx:counter'),
    'v7|{"count":1,"label":"idle","session":{"token":null}}',
    'the custom format was stored',
  );
  assert.strictEqual(seen[0].version, 7, 'the serializer receives the envelope');
  assert.ok(!seen[0].state.__isReactive, 'the serializer receives a plain snapshot');
  seen[0].state.count = 999;
  assert.strictEqual(counter.count, 1, 'mutating the snapshot cannot reach application state');

  counter.$dispose();
  assert.strictEqual(counter.count, 1, 'the custom format round-trips back into state');

  console.log('  ✅ Custom serialization passed!');
}

// ---------------------------------------------------------------------------
// 11. Interaction with Avenx reactivity
// ---------------------------------------------------------------------------

/**
 * Persistence rides on the same reactivity a template does: restored state
 * renders, and a change both re-renders and persists.
 */
async function testReactivityIntegration() {
  console.log('  11. Testing interaction with Avenx reactivity...');
  reset();

  const storage = countingStorage();
  seed(storage, 'avenx:counter', { count: 5, label: 'restored' });
  const counter = counterBridge({ storage });

  const component = new AvenxComponent(
    {},
    {},
    { counter },
    '<div><span class="count">{{ counter.count }}</span><em>{{ counter.label }}</em></div>',
    {},
  );
  const root = document.createElement('div');
  document.body.appendChild(root);
  component.mount(root);

  assert.ok(root.textContent.includes('5'), 'the restored value rendered');
  assert.ok(root.textContent.includes('restored'), 'every restored value rendered');

  const writesBefore = storage.counts.writes;
  counter.increment();
  await nextTick();

  assert.ok(root.textContent.includes('6'), 'the mutation re-rendered the template');
  assert.strictEqual(storage.counts.writes, writesBefore + 1, 'and produced exactly one write');
  assert.strictEqual(JSON.parse(storage.getItem('avenx:counter')).state.count, 6, 'the DOM and storage agree');

  component.unmount();
  counter.increment();
  await nextTick();
  assert.strictEqual(
    JSON.parse(storage.getItem('avenx:counter')).state.count,
    7,
    'persistence outlives the components that read it',
  );

  console.log('  ✅ Interaction with Avenx reactivity passed!');
}

// ---------------------------------------------------------------------------
// 12. Teardown
// ---------------------------------------------------------------------------

/**
 * $dispose runs the persistence cleanup, and a definition's own setup cleanup
 * still runs alongside it.
 */
async function testCleanup() {
  console.log('  12. Testing cleanup and unsubscription...');
  reset();

  const storage = countingStorage();
  let setupRuns = 0;
  let cleanupRuns = 0;

  const tracked = bridge({
    state: { value: 0 },
    bump() {
      this.value++;
    },
    setup() {
      setupRuns++;
      const stopPersisting = persist(this, { key: 'tracked', storage });
      return () => {
        cleanupRuns++;
        stopPersisting();
      };
    },
  });

  tracked.bump();
  await nextTick();
  assert.strictEqual(setupRuns, 1, 'setup ran once, on first use');
  assert.strictEqual(cleanupRuns, 0, 'and has not been cleaned up yet');

  const controller = getController('tracked');
  assert.strictEqual(controller.active, true, 'the controller is watching');

  const writesBeforeDispose = storage.counts.writes;
  tracked.$dispose();
  assert.strictEqual(cleanupRuns, 1, 'the cleanup setup returned ran');
  assert.strictEqual(controller.active, false, 'the watcher was torn down');

  // $dispose resets state to the declared defaults. With the watcher gone that
  // reset must not be mistaken for a change worth persisting.
  await nextTick();
  assert.strictEqual(storage.counts.writes, writesBeforeDispose, 'the reset performed by $dispose was not persisted');
  assert.strictEqual(
    JSON.parse(storage.getItem('avenx:tracked')).state.value,
    1,
    'the last real value is still stored',
  );

  assert.strictEqual(tracked.value, 1, 'the next read restores and re-subscribes');
  assert.strictEqual(setupRuns, 2, 'setup ran again on re-initialization');
  assert.strictEqual(getController('tracked').active, true, 'the controller is watching again');

  tracked.bump();
  await nextTick();
  assert.strictEqual(
    JSON.parse(storage.getItem('avenx:tracked')).state.value,
    2,
    'and saving works after the round trip',
  );

  console.log('  ✅ Cleanup and unsubscription passed!');
}

// ---------------------------------------------------------------------------
// 13. app.$persistence
// ---------------------------------------------------------------------------

/**
 * The application handle can write early and discard stored data.
 */
async function testPersistenceHandle() {
  console.log('  13. Testing app.$persistence...');
  reset();

  const storage = countingStorage();
  const app = createApp();
  app.use(avenxPersistence, { storage });

  const counter = counterBridge({});
  const theme = bridge({
    state: { mode: 'light' },
    toggle() {
      this.mode = 'dark';
    },
    setup() {
      return persist(this, { key: 'theme' });
    },
  });

  counter.increment();
  theme.toggle();

  // Before the tick the write is still queued; flush() is what a pagehide
  // handler would call.
  app.$persistence.flush();
  assert.strictEqual(
    JSON.parse(storage.getItem('avenx:counter')).state.count,
    1,
    'flush wrote the counter immediately',
  );
  assert.strictEqual(JSON.parse(storage.getItem('avenx:theme')).state.mode, 'dark', 'flush wrote every key');

  await nextTick();
  assert.strictEqual(storage.counts.writes, 2, 'the queued save found nothing left to do');

  app.$persistence.clear('theme');
  assert.strictEqual(storage.getItem('avenx:theme'), null, 'clear removed one key');
  assert.ok(storage.getItem('avenx:counter'), 'and left the others alone');
  assert.strictEqual(theme.mode, 'dark', 'clearing storage does not change live state');

  app.$persistence.clear();
  assert.strictEqual(storage.getItem('avenx:counter'), null, 'clear without a key removes every key');

  assert.throws(
    () => app.$persistence.clear('nope'),
    /no persisted bridge uses the key "nope"/,
    'an unknown key is named, not ignored',
  );

  for (const debounce of [0, 50]) {
    reset();
    const store = countingStorage();
    const instance = createApp();
    instance.use(avenxPersistence, { storage: store, debounce });
    const first = counterBridge({ key: 'first' });
    const second = counterBridge({ key: 'second' });
    const settle = async () => {
      await nextTick();
      if (debounce) await new Promise((resolve) => setTimeout(resolve, debounce + 30));
    };

    first.increment();
    second.increment();
    instance.$persistence.clear('first');
    await settle();
    assert.strictEqual(store.getItem('avenx:first'), null, 'clear cancels the pending save');
    assert.strictEqual(JSON.parse(store.getItem('avenx:second')).state.count, 1);

    first.increment();
    second.increment();
    instance.$persistence.clear();
    await settle();
    assert.strictEqual(store.getItem('avenx:first'), null);
    assert.strictEqual(store.getItem('avenx:second'), null);
    instance.$persistence.flush();
    assert.strictEqual(store.getItem('avenx:second'), null, 'flush respects clear');

    first.increment();
    instance.$persistence.clear('first');
    first.increment();
    await settle();
    assert.strictEqual(JSON.parse(store.getItem('avenx:first')).state.count, 4, 'later edits still save');
    first.$dispose();
    second.$dispose();
    assert.strictEqual(store.getItem('avenx:second'), null, 'teardown respects clear');
  }

  console.log('  ✅ app.$persistence passed!');
}

// ---------------------------------------------------------------------------
// 14. persist() argument validation
// ---------------------------------------------------------------------------

/**
 * Configuration mistakes are refused where they are written.
 */
async function testValidation() {
  console.log('  14. Testing persist() validation...');
  reset();

  const facade = { a: 1, b: 2 };

  assert.throws(() => persist(null, { key: 'a' }), /expects the bridge's own `this`/, 'a missing facade is refused');
  assert.throws(() => persist(facade, {}), /requires a non-empty "key"/, 'a missing key is refused');
  assert.throws(() => persist(facade, { key: '  ' }), /requires a non-empty "key"/, 'a blank key is refused');
  assert.throws(
    () => persist(facade, { key: 'a', serialize: 'no' }),
    /"serialize" that is not a function/,
    'a non-function serializer is refused',
  );
  assert.throws(
    () => persist(facade, { key: 'a', migrate: 'no' }),
    /"migrate" that is not a function/,
    'a non-function migrate is refused',
  );
  assert.throws(
    () => persist(facade, { key: 'a', restore: 'yes' }),
    /"restore" that is not a boolean/,
    'a non-boolean restore is refused',
  );
  assert.throws(
    () => persist(facade, { key: 'a', prefix: 5 }),
    /"prefix" that is not a string/,
    'a non-string prefix is refused',
  );
  assert.throws(
    () => persist(facade, { key: 'a', storage: { getItem() {} } }),
    /not a storage adapter/,
    'an incomplete adapter is refused',
  );
  assert.throws(
    () => persist({}, { key: 'a', storage: memoryStorage() }),
    /would persist no state at all/,
    'a bridge with no state is refused',
  );

  assert.throws(
    () => persist(facade, { keys: ['a'] }),
    (error) =>
      /requires a non-empty "key"/.test(error.message) &&
      /"keys"/.test(error.message) &&
      /"include"/.test(error.message),
    'passing keys without key names both keys and include',
  );
  assert.throws(
    () => persist(facade, { key: 'a', keys: ['a'] }),
    (error) => /"keys"/.test(error.message) && /"include"/.test(error.message),
    'passing keys alongside key hints include',
  );
  assert.throws(
    () => persist(facade, { key: 'a', bogus: true }),
    /unknown option\(s\): "bogus"/,
    'unknown options on persist() are refused',
  );

  assert.throws(
    () => avenxPersistence.install(createApp(), { keys: ['a'] }),
    (error) => /"keys"/.test(error.message) && /"include"/.test(error.message),
    'passing keys to app.use() hints include',
  );
  for (const [optName, optValue] of [
    ['key', 'cart'],
    ['include', ['a']],
    ['exclude', ['a']],
    ['migrate', () => ({})],
  ]) {
    assert.throws(
      () => avenxPersistence.install(createApp(), { [optName]: optValue }),
      new RegExp(`does not accept bridge-only option\\(s\\) "${optName}"`),
      `bridge-only option "${optName}" on app.use() is refused`,
    );
  }
  assert.throws(
    () => avenxPersistence.install(createApp(), { prefx: 'shop:' }),
    /unknown option\(s\): "prefx"/,
    'unknown options on app.use() are refused',
  );

  // A getter that throws when reading default state before restoration must
  // not break declaredStateKeys() during persist(this, { key }).
  reset();
  const profileStorage = memoryStorage();
  seed(profileStorage, 'avenx:profile', { user: { name: 'Ada' } });
  const profile = bridge({
    state: { user: null },
    get upperName() {
      return this.user.name.toUpperCase();
    },
    setup() {
      return persist(this, { key: 'profile', storage: profileStorage });
    },
  });
  assert.strictEqual(profile.upperName, 'ADA', 'a getter throwing on initial state does not break persist()');

  assert.strictEqual(loggedMatching('[avenx-persistence]').length, 0, 'validation errors are thrown, not logged');

  console.log('  ✅ persist() validation passed!');
}

// ---------------------------------------------------------------------------
// 16. Debouncing writes
// ---------------------------------------------------------------------------

/**
 * Verifies cross-tick coalescing, teardown flush, pagehide/visibilitychange
 * flush, explicit save()/flush(), global vs per-bridge overrides, and option
 * validation for `debounce`.
 */
async function testDebounce() {
  console.log('  16. Testing debounce option...');
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // 1. Validation: negative, NaN, Infinity, non-numeric rejected
  reset();
  for (const bad of [-1, -100, Number.NaN, Number.POSITIVE_INFINITY, '300', true]) {
    assert.throws(
      () => avenxPersistence.install(createApp(), { debounce: bad }),
      /"debounce" that is not a non-negative finite number/,
      `invalid debounce ${String(bad)} is rejected on plugin install`,
    );
  }

  // 2. Coalescing across ticks with debounce > 0
  reset();
  const storage = countingStorage();
  const counter = counterBridge({ storage, debounce: 40 });
  counter.increment();
  await nextTick();
  counter.increment();
  await nextTick();
  counter.increment();
  await nextTick();
  assert.strictEqual(storage.counts.writes, 0, 'no write before debounce window elapses');

  await wait(70);
  assert.strictEqual(storage.counts.writes, 1, 'rapid changes across ticks coalesce into one write');
  assert.strictEqual(JSON.parse(storage.getItem('avenx:counter')).state.count, 3);
  counter.$dispose();

  // 3. Teardown flush: stop()/$dispose() flushes pending debounced write immediately
  reset();
  const teardownStorage = countingStorage();
  const cTeardown = counterBridge({ storage: teardownStorage, debounce: 200 });
  cTeardown.increment();
  await nextTick();
  assert.strictEqual(teardownStorage.counts.writes, 0, 'write is pending before dispose');
  cTeardown.$dispose();
  assert.strictEqual(teardownStorage.counts.writes, 1, 'dispose flushes pending debounced write');
  assert.strictEqual(JSON.parse(teardownStorage.getItem('avenx:counter')).state.count, 1);

  // 4. pagehide flushes pending debounced write
  reset();
  const pagehideStorage = countingStorage();
  const cPagehide = counterBridge({ storage: pagehideStorage, debounce: 200 });
  cPagehide.rename('draft-1');
  await nextTick();
  assert.strictEqual(pagehideStorage.counts.writes, 0, 'write is pending before pagehide');
  window.dispatchEvent(new Event('pagehide'));
  assert.strictEqual(pagehideStorage.counts.writes, 1, 'pagehide flushes pending debounced write');
  assert.strictEqual(JSON.parse(pagehideStorage.getItem('avenx:counter')).state.label, 'draft-1');
  cPagehide.$dispose();

  // 5. visibilitychange to hidden flushes pending debounced write
  reset();
  const visStorage = countingStorage();
  const cVis = counterBridge({ storage: visStorage, debounce: 200 });
  cVis.rename('draft-2');
  await nextTick();
  assert.strictEqual(visStorage.counts.writes, 0, 'write is pending before visibilitychange');
  const origDesc = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  try {
    document.dispatchEvent(new Event('visibilitychange'));
  } finally {
    if (origDesc) {
      Object.defineProperty(document, 'visibilityState', origDesc);
    } else {
      delete document.visibilityState;
    }
  }
  assert.strictEqual(visStorage.counts.writes, 1, 'visibilitychange(hidden) flushes pending debounced write');
  assert.strictEqual(JSON.parse(visStorage.getItem('avenx:counter')).state.label, 'draft-2');
  cVis.$dispose();

  // 6. Explicit save() / flush() writes immediately and cancels timer
  reset();
  const flushStorage = countingStorage();
  const cFlush = counterBridge({ storage: flushStorage, debounce: 200 });
  cFlush.increment();
  await nextTick();
  assert.strictEqual(flushStorage.counts.writes, 0);
  getController('counter').save();
  assert.strictEqual(flushStorage.counts.writes, 1, 'explicit save() writes immediately');
  assert.strictEqual(JSON.parse(flushStorage.getItem('avenx:counter')).state.count, 1);
  cFlush.$dispose();

  // 7. Global default vs per-bridge override (more specific wins)
  reset();
  const app = createApp();
  const globalStorage = countingStorage();
  app.use(avenxPersistence, { storage: globalStorage, debounce: 200 });
  const immediate = counterBridge({ key: 'immediate', debounce: 0 });
  immediate.increment();
  await nextTick();
  assert.strictEqual(globalStorage.counts.writes, 1, 'per-bridge debounce: 0 overrides global debounce');
  immediate.$dispose();

  console.log('  ✅ debounce option passed!');
}

/**
 * Verifies cross-tab sync via `window` `storage` events.
 */
async function testCrossTabSync() {
  console.log('📋 Testing cross-tab sync...');

  const dispatchStorage = (key, newValue, storageArea = null) => {
    const ev = new Event('storage');
    Object.defineProperties(ev, {
      key: { value: key },
      newValue: { value: newValue },
      storageArea: { value: storageArea },
    });
    window.dispatchEvent(ev);
  };

  // 1. Validation: non-boolean sync is rejected
  reset();
  assert.throws(
    () => createApp().use(avenxPersistence, { sync: 'yes' }),
    /sync/,
    'non-boolean sync should throw config error',
  );

  // 2. Default (sync: false) ignores storage events
  reset();
  const offStorage = countingStorage();
  const cOff = counterBridge({ storage: offStorage });
  assert.strictEqual(cOff.count, 0);
  dispatchStorage('avenx:counter', JSON.stringify({ avenx: 1, version: 1, state: { count: 99, label: 'remote' } }), offStorage);
  await nextTick();
  assert.strictEqual(cOff.count, 0, 'sync: false ignores incoming storage events');
  cOff.$dispose();

  // 3. sync: true applies incoming updates and does not write back (loop guard)
  reset();
  const storage = countingStorage();
  const cSync = counterBridge({ storage, sync: true });
  assert.strictEqual(cSync.count, 0);
  assert.strictEqual(storage.counts.writes, 0);
  const incoming = JSON.stringify({ avenx: 1, version: 1, state: { count: 42, label: 'from-tab-a' } });
  dispatchStorage('avenx:counter', incoming, storage);
  await nextTick();
  assert.strictEqual(cSync.count, 42, 'incoming count applied');
  assert.strictEqual(cSync.label, 'from-tab-a', 'incoming label applied');
  assert.strictEqual(storage.counts.writes, 0, 'applying incoming update must not write back to storage');

  // 4. Foreign keys and other storage areas are ignored
  dispatchStorage('avenx:other', JSON.stringify({ avenx: 1, version: 1, state: { count: 777, label: 'other' } }), storage);
  dispatchStorage('unrelated-key', JSON.stringify({ avenx: 1, version: 1, state: { count: 888, label: 'x' } }), storage);
  dispatchStorage('avenx:counter', JSON.stringify({ avenx: 1, version: 1, state: { count: 999, label: 'wrong-area' } }), countingStorage());
  await nextTick();
  assert.strictEqual(cSync.count, 42, 'foreign keys and foreign storageArea are ignored');

  // 5. Teardown removes the listener so stopped/disposed bridges receive nothing
  getController('counter').stop();
  dispatchStorage('avenx:counter', JSON.stringify({ avenx: 1, version: 1, state: { count: 123, label: 'after-stop' } }), storage);
  await nextTick();
  assert.strictEqual(cSync.count, 42, 'stopped controller does not receive storage updates');
  cSync.$dispose();

  reset();
  const disposeErrors = [];
  const dispStorage = countingStorage();
  const cDisp = counterBridge({
    key: 'counter-disp',
    storage: dispStorage,
    sync: true,
    onError: (failure) => disposeErrors.push(failure),
  });
  assert.strictEqual(cDisp.count, 0);
  cDisp.$dispose();
  dispatchStorage('avenx:counter-disp', '{bad json after dispose', dispStorage);
  await nextTick();
  assert.strictEqual(disposeErrors.length, 0, 'disposed bridge removed its storage listener');

  // 6. Version mismatch goes through onError (same as restore()) and does not overwrite state
  reset();
  const versionErrors = [];
  const vStorage = countingStorage();
  const cVer = counterBridge({
    storage: vStorage,
    sync: true,
    version: 2,
    onError: (failure) => versionErrors.push(failure),
  });
  assert.strictEqual(cVer.count, 0);
  dispatchStorage('avenx:counter', JSON.stringify({ avenx: 1, version: 1, state: { count: 55, label: 'old' } }), vStorage);
  await nextTick();
  assert.strictEqual(cVer.count, 0, 'stale version incoming update is discarded');
  assert.strictEqual(versionErrors.length, 1);
  assert.strictEqual(versionErrors[0].phase, 'version');

  // 7. Deserialize failure goes through onError and does not throw
  const deserErrors = [];
  const dStorage = countingStorage();
  const cDeser = counterBridge({
    key: 'counter-deser',
    storage: dStorage,
    sync: true,
    onError: (failure) => deserErrors.push(failure),
  });
  assert.strictEqual(cDeser.count, 0);
  assert.doesNotThrow(() => {
    dispatchStorage('avenx:counter-deser', '{not valid json', dStorage);
  });
  await nextTick();
  assert.strictEqual(cDeser.count, 0, 'malformed incoming value leaves state unchanged');
  assert.strictEqual(deserErrors.length, 1);
  assert.strictEqual(deserErrors[0].phase, 'deserialize');
  cVer.$dispose();
  cDeser.$dispose();

  // 8. Unsupported storages (memoryStorage and sessionStorage) warn and do not attach listener
  reset();
  const mem = memoryStorage();
  const cMem = counterBridge({ key: 'counter-mem', storage: mem, sync: true });
  assert.strictEqual(cMem.count, 0);
  dispatchStorage('avenx:counter-mem', JSON.stringify({ avenx: 1, version: 1, state: { count: 11, label: 'mem' } }), mem);
  await nextTick();
  assert.strictEqual(cMem.count, 0, 'memoryStorage does not attach cross-tab sync listener');
  assert.ok(
    loggedMatching('sync: true has no effect with memoryStorage()').length > 0,
    'warns when sync: true is used with memoryStorage()',
  );
  cMem.$dispose();

  reset();
  const uninstall = installWebStorage();
  try {
    const sess = browserSessionStorage();
    const cSess = counterBridge({ key: 'counter-sess', storage: sess, sync: true });
    assert.strictEqual(cSess.count, 0);
    dispatchStorage('avenx:counter-sess', JSON.stringify({ avenx: 1, version: 1, state: { count: 12, label: 'sess' } }), sess);
    await nextTick();
    assert.strictEqual(cSess.count, 0, 'sessionStorage does not attach cross-tab sync listener');
    assert.ok(
      loggedMatching('sync: true has no effect with sessionStorage').length > 0,
      'warns when sync: true is used with sessionStorage',
    );
    cSess.$dispose();
  } finally {
    uninstall();
  }

  console.log('  ✅ cross-tab sync passed!');
}

/**
 * Runs the suite.
 */
async function runTests() {
  console.log('🧪 Starting Avenx Persistence Plugin Test Suite...\n');

  await testPluginInstallation();
  await testInitialState();
  await testPersistingChanges();
  await testWriteEconomy();
  await testRestoringState();
  await testRestoreDisabled();
  await testMultipleBridges();
  await testKeysAndPrefixes();
  await testStorageAdapters();
  await testIncludeExclude();
  await testCustomSerialization();
  await testReactivityIntegration();
  await testCleanup();
  await testPersistenceHandle();
  await testValidation();
  await testDebounce();
  await testCrossTabSync();

  console.log('\n🎉 ALL AVENX PERSISTENCE PLUGIN TESTS PASSED SUCCESSFULLY!\n');
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Test failure in Avenx Persistence Plugin:');
    console.error(err);
    process.exit(1);
  });
