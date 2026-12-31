import assert from 'assert';
import '../../../test/helpers/register-happy-dom.js';
import { AvenxApp, AvenxComponent, bridge, nextTick } from '../../../lib/core/index.js';
import { avenxPersistence, memoryStorage, persist, whenHydrated } from '../src/index.js';
import { getController } from '../src/registry.js';
import {
  captureLogs,
  countingStorage,
  limitedStorage,
  loggedMatching,
  manualStorage,
  promiseStorage,
  quotaError,
  reset,
  seed,
  turns,
  until,
} from './helpers.js';

captureLogs();

// A promise that never settles ends the process quietly, which must not pass.
process.exitCode = 1;

const unhandled = [];
process.on('unhandledRejection', (error) => unhandled.push(error));

const mountTarget = document.createElement('div');
mountTarget.id = 'app';
document.body.appendChild(mountTarget);

const ENTRY = 'avenx:prefs';

/**
 * Builds a persisted bridge with two state keys and records what it is told.
 * @param {object} storage - The storage adapter.
 * @param {object} [options] - Further persist() options.
 * @returns {{instance: object, failures: object[], statuses: Array<string|null>}} The fixture.
 */
function prefsBridge(storage, options = {}) {
  const failures = [];
  const statuses = [];
  const instance = bridge({
    state: { theme: 'light', items: [] },
    setTheme(theme) {
      this.theme = theme;
    },
    add(item) {
      this.items.push(item);
    },
    setup() {
      return persist(this, {
        key: 'prefs',
        storage,
        onError: (failure) => failures.push(failure),
        onStatusChange: (status) => statuses.push(status.reason),
        ...options,
      });
    },
  });
  void instance.theme;
  return { instance, failures, statuses };
}

/**
 * Reads the stored state.
 * @param {object} storage - A synchronous adapter.
 * @param {string} [key] - The storage key.
 * @returns {object|null} The state, or null when nothing is stored.
 */
function stored(storage, key = ENTRY) {
  const raw = storage.getItem(key);
  return raw === null ? null : JSON.parse(raw).state;
}

/**
 * Waits for the next open operation of a manual adapter and checks what it is.
 * @param {object} storage - A manualStorage().
 * @param {string} method - The expected method.
 * @returns {Promise<object>} The operation.
 */
async function next(storage, method) {
  await until(() => storage.waiting.length > 0, `a ${method} call`);
  assert.strictEqual(storage.waiting.length, 1, 'one operation at a time for one entry');
  assert.strictEqual(storage.waiting[0].method, method);
  return storage.waiting[0];
}

/**
 * Lists the reported phases.
 * @param {object} fixture - A prefsBridge() fixture.
 * @returns {string[]} The phases, in order.
 */
function phases(fixture) {
  return fixture.failures.map((failure) => failure.phase);
}

/**
 * State arrives when the read resolves, reactively, and is not written back.
 */
async function testLateRestore() {
  console.log('  Testing restoring from an asynchronous adapter...');
  reset();
  const storage = manualStorage();
  seed(storage.inner, ENTRY, { theme: 'dark', items: ['a'] });
  const prefs = prefsBridge(storage);
  assert.strictEqual(prefs.instance.theme, 'light', 'the declared state shows first');
  assert.deepStrictEqual(prefs.statuses, []);

  (await next(storage, 'getItem')).succeed();
  await whenHydrated();
  assert.strictEqual(prefs.instance.theme, 'dark');
  assert.deepStrictEqual([...prefs.instance.items], ['a']);
  await turns();
  assert.strictEqual(storage.waiting.length, 0, 'restored state is not written back');

  prefs.instance.setTheme('blue');
  (await next(storage, 'setItem')).succeed();
  await getController('prefs').save();
  assert.deepStrictEqual(stored(storage.inner), { theme: 'blue', items: ['a'] });

  // Nothing stored: the defaults stay and are not written.
  reset();
  const empty = promiseStorage(countingStorage());
  const fresh = prefsBridge(empty);
  await whenHydrated();
  assert.strictEqual(fresh.instance.theme, 'light');
  assert.deepStrictEqual(phases(fresh), []);
}

/**
 * A mounted component shows the stored state from the first render when the
 * application waits, and changes afterwards when it does not.
 */
async function testAwaitingHydration() {
  console.log('  Testing whenHydrated()...');
  const inner = memoryStorage();
  seed(inner, ENTRY, { theme: 'dark', items: [] });
  const mounted = (prefs) => {
    const root = document.createElement('div');
    const component = new AvenxComponent({}, {}, { prefs }, '<div><span>{{ prefs.theme }}</span></div>', {});
    component.mount(root);
    return { component, text: () => root.querySelector('span').textContent };
  };

  reset();
  const flashing = mounted(prefsBridge(promiseStorage(inner)).instance);
  assert.strictEqual(flashing.text(), 'light', 'without waiting, the declared state is rendered first');
  await whenHydrated();
  await nextTick();
  assert.strictEqual(flashing.text(), 'dark', 'and replaced when the read is over');
  flashing.component.unmount();

  reset();
  const { instance } = prefsBridge(promiseStorage(inner));
  await whenHydrated(instance);
  const steady = mounted(instance);
  assert.strictEqual(steady.text(), 'dark', 'after waiting, the first render has the stored state');
  steady.component.unmount();

  reset();
  const seen = [];
  const lazy = bridge({
    state: { theme: 'light', items: [] },
    setup() {
      seen.push('setup');
      return persist(this, { key: 'prefs', storage: promiseStorage(inner) });
    },
  });
  assert.deepStrictEqual(seen, [], 'a bridge does not read before it is used');
  await whenHydrated(lazy);
  assert.strictEqual(lazy.theme, 'dark', 'whenHydrated() initializes the bridges it is given');

  await assert.rejects(whenHydrated({}), /expects bridges/);
  await assert.rejects(whenHydrated(null), /expects bridges/);
  const broken = bridge({
    state: { a: 1 },
    setup() {
      return persist(this, { storage: promiseStorage() });
    },
  });
  await assert.rejects(whenHydrated(broken), /non-empty "key"/, 'a configuration mistake is not swallowed');

  reset();
  prefsBridge(memoryStorage());
  await whenHydrated();
}

/**
 * What the user changed while the read was under way wins, key by key.
 */
async function testChangeDuringHydration() {
  console.log('  Testing a change made during hydration...');
  reset();
  const storage = manualStorage();
  seed(storage.inner, ENTRY, { theme: 'dark', items: ['a', 'b'] });
  const prefs = prefsBridge(storage);
  prefs.instance.setTheme('blue');
  await nextTick();
  await turns();
  assert.strictEqual(storage.waiting.length, 1, 'nothing is written while the stored state is unknown');
  (await next(storage, 'getItem')).succeed();
  await whenHydrated();
  assert.strictEqual(prefs.instance.theme, 'blue', 'the changed key keeps its value');
  assert.deepStrictEqual([...prefs.instance.items], ['a', 'b'], 'the other one is restored');
  (await next(storage, 'setItem')).succeed();
  await getController('prefs').save();
  assert.deepStrictEqual(stored(storage.inner), { theme: 'blue', items: ['a', 'b'] }, 'and the mixture is stored');

  // Changed and changed back to the default, and changed in place, are changes too.
  reset();
  const back = manualStorage();
  seed(back.inner, ENTRY, { theme: 'dark', items: ['a'] });
  const toggled = prefsBridge(back);
  toggled.instance.setTheme('blue');
  toggled.instance.setTheme('light');
  toggled.instance.add('new');
  (await next(back, 'getItem')).succeed();
  await whenHydrated();
  assert.strictEqual(toggled.instance.theme, 'light');
  assert.deepStrictEqual([...toggled.instance.items], ['new']);

  // A change in the very tick the read resolves in.
  reset();
  const tight = manualStorage();
  seed(tight.inner, ENTRY, { theme: 'dark', items: ['a'] });
  const late = prefsBridge(tight);
  tight.waiting[0].succeed();
  late.instance.setTheme('blue');
  await whenHydrated();
  assert.strictEqual(late.instance.theme, 'blue');
  assert.deepStrictEqual([...late.instance.items], ['a']);

  // Only part of the state is persisted: the rest is never touched.
  reset();
  const partly = manualStorage();
  seed(partly.inner, ENTRY, { theme: 'dark', items: ['stale'] });
  const subset = prefsBridge(partly, { include: ['theme'] });
  subset.instance.add('mine');
  (await next(partly, 'getItem')).succeed();
  await whenHydrated();
  assert.strictEqual(subset.instance.theme, 'dark');
  assert.deepStrictEqual([...subset.instance.items], ['mine']);
}

/**
 * Writes of one entry never overlap, the newest state wins, and removal keeps its place.
 */
async function testOrdering() {
  console.log('  Testing the order of writes and removals...');
  reset();
  const storage = manualStorage();
  const prefs = prefsBridge(storage);
  (await next(storage, 'getItem')).succeed();
  await whenHydrated();

  prefs.instance.setTheme('one');
  const first = await next(storage, 'setItem');
  prefs.instance.setTheme('two');
  await nextTick();
  prefs.instance.setTheme('three');
  await nextTick();
  await turns();
  assert.strictEqual(storage.waiting.length, 1, 'later writes wait for the one under way');
  const flushed = getController('prefs').save();
  first.succeed();
  const second = await next(storage, 'setItem');
  assert.strictEqual(JSON.parse(second.value).state.theme, 'three', 'and only the newest of them is made');
  second.succeed();
  await flushed;
  assert.strictEqual(stored(storage.inner).theme, 'three');
  assert.strictEqual(storage.waiting.length, 0);

  // Changed back while the write is under way: storage must not keep the newer value.
  prefs.instance.setTheme('four');
  const third = await next(storage, 'setItem');
  prefs.instance.setTheme('three');
  await nextTick();
  third.succeed();
  (await next(storage, 'setItem')).succeed();
  await getController('prefs').save();
  assert.strictEqual(stored(storage.inner).theme, 'three');

  // clear() behind a write, with another write waiting that must not happen.
  prefs.instance.setTheme('five');
  const fourth = await next(storage, 'setItem');
  prefs.instance.setTheme('six');
  await nextTick();
  const cleared = getController('prefs').clear();
  fourth.succeed();
  (await next(storage, 'removeItem')).succeed();
  await cleared;
  await turns();
  assert.strictEqual(storage.waiting.length, 0);
  assert.strictEqual(stored(storage.inner), null, 'cleared data does not come back');

  // A change right after clear(): the removal still happens, and first.
  getController('prefs').clear();
  prefs.instance.setTheme('seven');
  await nextTick();
  (await next(storage, 'removeItem')).succeed();
  (await next(storage, 'setItem')).succeed();
  await getController('prefs').save();
  assert.strictEqual(stored(storage.inner).theme, 'seven');

  // Different entries do not wait for each other.
  reset();
  const shared = manualStorage();
  const one = prefsBridge(shared, { key: 'one', restore: false });
  const two = prefsBridge(shared, { key: 'two', restore: false });
  one.instance.setTheme('x');
  two.instance.setTheme('y');
  window.dispatchEvent(new Event('pagehide'));
  await until(() => shared.waiting.length === 2, 'both writes');
  shared.waiting[1].succeed();
  shared.waiting[0].succeed();
  await Promise.all([getController('one').save(), getController('two').save()]);
  assert.strictEqual(stored(shared.inner, 'avenx:one').theme, 'x');
  assert.strictEqual(stored(shared.inner, 'avenx:two').theme, 'y');
  const index = JSON.parse(shared.inner.getItem('avenx:__avenx_persistence_index__')).index;
  assert.deepStrictEqual(index.map(([key]) => key).sort(), ['one', 'two'], 'and the shared index loses neither');
}

/**
 * clear() during the read discards what the read finds.
 */
async function testClearDuringHydration() {
  console.log('  Testing clear() during hydration...');
  reset();
  const storage = manualStorage();
  seed(storage.inner, ENTRY, { theme: 'secret', items: [] });
  const prefs = prefsBridge(storage);
  const read = await next(storage, 'getItem');
  const cleared = getController('prefs').clear();
  read.succeed();
  (await next(storage, 'removeItem')).succeed();
  await cleared;
  assert.strictEqual(prefs.instance.theme, 'light', 'the discarded data is not shown');
  assert.strictEqual(stored(storage.inner), null);
  prefs.instance.setTheme('after');
  (await next(storage, 'setItem')).succeed();
  await getController('prefs').save();
  assert.strictEqual(stored(storage.inner).theme, 'after', 'later changes are saved as usual');
}

/**
 * Debounced writes, flush() and the page being hidden.
 */
async function testDebounce() {
  console.log('  Testing debounce and flush...');
  reset();
  const app = new AvenxApp({ target: '#app' });
  const storage = manualStorage();
  app.use(avenxPersistence, { debounce: 100000 });
  const prefs = prefsBridge(storage);
  (await next(storage, 'getItem')).succeed();
  await whenHydrated();

  prefs.instance.setTheme('one');
  await nextTick();
  prefs.instance.setTheme('two');
  await nextTick();
  await turns();
  assert.strictEqual(storage.waiting.length, 0, 'the write waits for a pause');

  let done = false;
  const flushed = app.$persistence.flush().then(() => {
    done = true;
  });
  assert.strictEqual(storage.waiting.length, 1, 'flush() hands the write over during the call');
  await turns();
  assert.strictEqual(done, false, 'and its promise waits for storage');
  storage.waiting[0].succeed();
  await flushed;
  assert.strictEqual(stored(storage.inner).theme, 'two');

  prefs.instance.setTheme('three');
  await nextTick();
  window.dispatchEvent(new Event('pagehide'));
  assert.strictEqual(storage.waiting.length, 1, 'so does the page going away');
  storage.waiting[0].succeed();
  await app.$persistence.flush();
  assert.strictEqual(stored(storage.inner).theme, 'three');

  const cleared = app.$persistence.clear('prefs');
  storage.waiting[0].succeed();
  await cleared;
  assert.strictEqual(stored(storage.inner), null);
  prefs.instance.$dispose();

  // A short debounce really fires by itself.
  reset();
  const inner = memoryStorage();
  const timed = prefsBridge(promiseStorage(inner), { debounce: 5 });
  await whenHydrated();
  timed.instance.setTheme('timed');
  while (stored(inner) === null) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.strictEqual(stored(inner).theme, 'timed');

  // flush() during the read waits for it, and then for the write.
  reset();
  const early = manualStorage();
  const eager = prefsBridge(early);
  eager.instance.setTheme('early');
  const all = getController('prefs').save();
  (await next(early, 'getItem')).succeed();
  (await next(early, 'setItem')).succeed();
  await all;
  assert.strictEqual(stored(early.inner).theme, 'early');
}

/**
 * A failed read ends hydration, and never costs the stored data.
 */
async function testRejectedRead() {
  console.log('  Testing a rejected read...');
  reset();
  const storage = manualStorage();
  seed(storage.inner, ENTRY, { theme: 'dark', items: ['a'] });
  const prefs = prefsBridge(storage);
  (await next(storage, 'getItem')).fail(new Error('connection lost'));
  await whenHydrated();
  assert.strictEqual(prefs.instance.theme, 'light');
  assert.deepStrictEqual(phases(prefs), ['read']);
  assert.deepStrictEqual(prefs.statuses, ['read']);

  // Saving now would replace stored items nobody has seen. It reads again first.
  prefs.instance.setTheme('blue');
  (await next(storage, 'getItem')).fail(new Error('still lost'));
  await whenHydrated();
  await turns();
  assert.strictEqual(storage.waiting.length, 0, 'one attempt per change, without a loop');
  assert.deepStrictEqual(stored(storage.inner), { theme: 'dark', items: ['a'] }, 'the stored data is untouched');

  const flushed = getController('prefs').save();
  (await next(storage, 'getItem')).succeed();
  (await next(storage, 'setItem')).succeed();
  await flushed;
  assert.strictEqual(prefs.instance.theme, 'blue', 'the change made in between is kept');
  assert.deepStrictEqual([...prefs.instance.items], ['a'], 'and the rest is restored after all');
  assert.deepStrictEqual(stored(storage.inner), { theme: 'blue', items: ['a'] });
  assert.deepStrictEqual(prefs.statuses, ['read', null]);

  // Disposed without having been read: there is nothing worth another attempt.
  reset();
  const gone = manualStorage();
  seed(gone.inner, ENTRY, { theme: 'dark', items: [] });
  const unread = prefsBridge(gone);
  (await next(gone, 'getItem')).fail(new Error('no'));
  await whenHydrated();
  unread.instance.$dispose();
  await turns();
  assert.strictEqual(gone.waiting.length, 0);
  assert.strictEqual(stored(gone.inner).theme, 'dark');
}

/**
 * Failed writes go through the existing reports, and full storage through eviction.
 */
async function testFailedWrites() {
  console.log('  Testing rejected writes and a full quota...');
  reset();
  const storage = manualStorage();
  const prefs = prefsBridge(storage);
  (await next(storage, 'getItem')).succeed();
  await whenHydrated();
  prefs.instance.setTheme('one');
  (await next(storage, 'setItem')).fail(new Error('disk'));
  await getController('prefs').hydrating;
  await until(() => prefs.failures.length > 0, 'the report');
  assert.deepStrictEqual(phases(prefs), ['write']);
  assert.deepStrictEqual(prefs.statuses, ['write']);
  window.dispatchEvent(new Event('pagehide'));
  assert.strictEqual(storage.waiting.length, 1, 'a failed write is tried again when the page is hidden');
  storage.waiting[0].succeed();
  await getController('prefs').save();
  assert.deepStrictEqual(prefs.statuses, ['write', null]);

  const cleared = getController('prefs').clear();
  (await next(storage, 'removeItem')).fail(new Error('disk'));
  await cleared;
  assert.deepStrictEqual(phases(prefs), ['write', 'write'], 'so is a failed removal reported');

  // Nothing to evict: one attempt, reported as quota.
  reset();
  const full = limitedStorage(0);
  const only = prefsBridge(promiseStorage(full));
  await whenHydrated();
  only.instance.setTheme('x');
  await nextTick();
  await getController('prefs').save();
  assert.ok(phases(only).every((phase) => phase === 'quota') && only.failures.length > 0);
  assert.strictEqual(only.failures[0].error.name, quotaError().name);
  assert.deepStrictEqual(only.statuses, ['quota']);

  // Room is made by priority and age, across bridges, and reported to the evicted one.
  reset();
  const limited = limitedStorage(640);
  const shared = promiseStorage(limited);
  const low = prefsBridge(shared, { key: 'low', priority: 'low' });
  const normal = prefsBridge(shared, { key: 'normal' });
  const high = prefsBridge(shared, { key: 'high', priority: 'high' });
  await whenHydrated();
  for (const [key, fixture] of Object.entries({ low, normal })) {
    fixture.instance.setTheme('x'.repeat(130));
    await nextTick();
    await getController(key).save();
  }
  high.instance.setTheme('x'.repeat(150));
  await nextTick();
  await getController('high').save();
  assert.strictEqual(stored(limited, 'avenx:high').theme.length, 150);
  assert.strictEqual(stored(limited, 'avenx:low'), null, 'the lowest priority goes');
  assert.ok(stored(limited, 'avenx:normal'));
  assert.deepStrictEqual(phases(low), ['evicted']);
  assert.deepStrictEqual(low.statuses, ['evicted']);
  assert.deepStrictEqual(phases(high), []);
  assert.strictEqual(low.instance.theme.length, 130, 'its live state is left alone');

  // Too large for everything together: what was evicted is put back.
  high.instance.setTheme('x'.repeat(2000));
  await nextTick();
  await getController('high').save();
  assert.ok(phases(high).includes('quota'));
  assert.ok(stored(limited, 'avenx:normal'), 'put back');
  assert.strictEqual(stored(limited, 'avenx:high').theme.length, 150, 'and the last good version stays');
}

/**
 * Version, migration, expiry and damaged data are handled as with a synchronous adapter.
 */
async function testChecksApply() {
  console.log('  Testing version, migration, expiry and damaged data...');
  reset();
  const inner = memoryStorage();
  seed(inner, ENTRY, { colour: 'dark' }, 1);
  const storage = manualStorage(inner);
  const migrated = prefsBridge(storage, { version: 2, migrate: (state) => ({ theme: state.colour, items: ['m'] }) });
  migrated.instance.add('mine');
  (await next(storage, 'getItem')).succeed();
  await whenHydrated();
  assert.strictEqual(migrated.instance.theme, 'dark', 'migrated state is merged too');
  assert.deepStrictEqual([...migrated.instance.items], ['mine']);
  (await next(storage, 'setItem')).succeed();
  await getController('prefs').save();
  assert.strictEqual(JSON.parse(inner.getItem(ENTRY)).version, 2);

  reset();
  const old = memoryStorage();
  seed(old, ENTRY, { theme: 'dark', items: [] }, 1);
  const outdated = prefsBridge(promiseStorage(old), { version: 2 });
  await whenHydrated();
  assert.strictEqual(outdated.instance.theme, 'light');
  assert.deepStrictEqual(phases(outdated), ['version']);

  reset();
  const damaged = memoryStorage();
  damaged.setItem(ENTRY, '{nope');
  const defaults = prefsBridge(promiseStorage(damaged));
  await whenHydrated();
  assert.deepStrictEqual(phases(defaults), ['deserialize']);

  reset();
  const expired = memoryStorage();
  const raw = { avenx: 1, version: 1, savedAt: Date.now() - 60000, state: { theme: 'dark', items: [] } };
  expired.setItem(ENTRY, JSON.stringify(raw));
  const timed = prefsBridge(promiseStorage(expired), { ttl: '30s' });
  await whenHydrated();
  assert.strictEqual(timed.instance.theme, 'light');
  assert.deepStrictEqual(phases(timed), ['expired']);
  await until(() => stored(expired) === null, 'expired data to be removed');

  // Expired while the user changes something: the removal must not take the change along.
  reset();
  expired.setItem(ENTRY, JSON.stringify(raw));
  const slow = manualStorage(expired);
  const changed = prefsBridge(slow, { ttl: '30s' });
  changed.instance.setTheme('blue');
  await nextTick();
  (await next(slow, 'getItem')).succeed();
  (await next(slow, 'removeItem')).succeed();
  (await next(slow, 'setItem')).succeed();
  await getController('prefs').save();
  assert.deepStrictEqual(stored(expired), { theme: 'blue', items: [] });
}

/**
 * A bridge disposed while its read or write is under way.
 */
async function testTeardown() {
  console.log('  Testing teardown...');
  reset();
  const storage = manualStorage();
  seed(storage.inner, ENTRY, { theme: 'dark', items: ['a'] });
  const prefs = prefsBridge(storage);
  const read = await next(storage, 'getItem');
  prefs.instance.$dispose();
  read.succeed();
  await turns();
  assert.strictEqual(storage.waiting.length, 0, 'an unchanged bridge leaves storage alone');
  assert.strictEqual(getController('prefs').active, false);

  // Used again at once, while the first life's read is still open.
  void prefs.instance.theme;
  const reread = await next(storage, 'getItem');
  prefs.instance.setTheme('blue');
  prefs.instance.$dispose();
  assert.strictEqual(prefs.instance.theme, 'light', 'reset, and started again');
  reread.succeed();
  const write = await next(storage, 'setItem');
  assert.deepStrictEqual(
    JSON.parse(write.value).state,
    { theme: 'blue', items: ['a'] },
    'the change made before the disposal is completed with the stored values',
  );
  write.succeed();
  (await next(storage, 'getItem')).succeed();
  await whenHydrated();
  assert.strictEqual(prefs.instance.theme, 'blue', 'and the next life reads after it was written');

  // Disposed with one write under way and another waiting.
  prefs.instance.setTheme('one');
  const first = await next(storage, 'setItem');
  prefs.instance.setTheme('two');
  prefs.instance.$dispose();
  first.succeed();
  (await next(storage, 'setItem')).succeed();
  await getController('prefs').save();
  assert.strictEqual(stored(storage.inner).theme, 'two');

  // The same with a read that fails afterwards: reported, nothing written.
  void prefs.instance.theme;
  const failing = await next(storage, 'getItem');
  prefs.instance.setTheme('lost');
  prefs.instance.$dispose();
  failing.fail(new Error('gone'));
  await until(() => prefs.failures.length > 0, 'the report');
  await turns();
  assert.strictEqual(storage.waiting.length, 0);
  assert.strictEqual(stored(storage.inner).theme, 'two');
}

/**
 * Adapters that never return a promise behave as they always have, and one that
 * mixes both is handled by what each call returns.
 */
async function testSynchronousAdapters() {
  console.log('  Testing that synchronous adapters stay synchronous...');
  reset();
  const app = new AvenxApp({ target: '#app' });
  app.use(avenxPersistence);
  const inner = memoryStorage();
  seed(inner, ENTRY, { theme: 'dark', items: [] });
  const prefs = prefsBridge(inner);
  assert.strictEqual(prefs.instance.theme, 'dark', 'restored within the first read');
  prefs.instance.setTheme('blue');
  app.$persistence.flush();
  assert.strictEqual(stored(inner).theme, 'blue', 'written when flush() returns');
  app.$persistence.clear();
  assert.strictEqual(stored(inner), null, 'removed when clear() returns');

  reset();
  const backing = memoryStorage();
  seed(backing, ENTRY, { theme: 'dark', items: [] });
  const cached = { ...backing, setItem: async (key, value) => backing.setItem(key, value) };
  const mixed = prefsBridge(cached);
  assert.strictEqual(mixed.instance.theme, 'dark', 'a synchronous read restores at once');
  mixed.instance.setTheme('blue');
  await getController('prefs').save();
  assert.strictEqual(stored(backing).theme, 'blue');
}

/**
 * Cross-tab sync is refused with a reason, whenever the adapter shows itself.
 */
async function testSyncIsRefused() {
  console.log('  Testing sync: true...');
  reset();
  const reading = prefsBridge(promiseStorage(), { sync: true });
  await whenHydrated();
  assert.strictEqual(loggedMatching('no effect with an asynchronous storage adapter').length, 1);
  assert.deepStrictEqual(phases(reading), []);

  reset();
  const inner = memoryStorage();
  const writing = prefsBridge(promiseStorage(inner), { sync: true, restore: false });
  assert.strictEqual(loggedMatching('no effect').length, 0, 'not known before the first operation');
  writing.instance.setTheme('x');
  await getController('prefs').save();
  assert.strictEqual(loggedMatching('no effect with an asynchronous storage adapter').length, 1);
  assert.strictEqual(stored(inner).theme, 'x');
}

/**
 * Runs the suite.
 */
async function runTests() {
  console.log('🧪 Starting Avenx Persistence Asynchronous Storage Test Suite...\n');
  await testLateRestore();
  await testAwaitingHydration();
  await testChangeDuringHydration();
  await testOrdering();
  await testClearDuringHydration();
  await testDebounce();
  await testRejectedRead();
  await testFailedWrites();
  await testChecksApply();
  await testTeardown();
  await testSynchronousAdapters();
  await testSyncIsRefused();
  await turns();
  assert.deepStrictEqual(unhandled, [], 'no promise rejected without a handler');
  console.log('\n🎉 ALL AVENX PERSISTENCE ASYNCHRONOUS STORAGE TESTS PASSED SUCCESSFULLY!\n');
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Test failure in Avenx Persistence Plugin:');
    console.error(err);
    process.exit(1);
  });
