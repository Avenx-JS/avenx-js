import assert from 'assert';
import '../../../test/helpers/register-happy-dom.js';
import { AvenxApp, bridge, nextTick } from '../../../lib/core/index.js';
import { avenxPersistence, browserLocalStorage, persist } from '../src/index.js';
import { getController } from '../src/registry.js';
import { captureLogs, installWebStorage, limitedStorage, loggedMatching, quotaError, reset, seed } from './helpers.js';

captureLogs();

const mountTarget = document.createElement('div');
mountTarget.id = 'app';
document.body.appendChild(mountTarget);

const INDEX = 'avenx:__avenx_persistence_index__';

/**
 * Builds an initialized bridge holding one string, and records what it is told.
 * @param {string} key - The persistence key.
 * @param {object} storage - The storage adapter.
 * @param {object} [options] - Further persist() options.
 * @returns {{instance: object, failures: object[], statuses: object[], set: Function}} The fixture.
 */
function textBridge(key, storage, options = {}) {
  const failures = [];
  const statuses = [];
  const instance = bridge({
    state: { text: '' },
    write(value) {
      this.text = value;
    },
    setup() {
      return persist(this, {
        key,
        storage,
        onError: (failure) => failures.push(failure),
        onStatusChange: (status) => statuses.push(status),
        ...options,
      });
    },
  });
  void instance.text;
  return {
    instance,
    failures,
    statuses,
    /**
     * @param {number} length - How much text to store.
     * @param {string} [char] - The character to repeat.
     */
    async set(length, char = 'x') {
      instance.write(char.repeat(length));
      await nextTick();
    },
  };
}

/**
 * Reads the text stored for a key.
 * @param {object} storage - The storage adapter.
 * @param {string} key - The persistence key.
 * @returns {string|null} The stored text, or null when the entry is absent.
 */
function storedText(storage, key) {
  const raw = storage.getItem(`avenx:${key}`);
  return raw === null ? null : JSON.parse(raw).state.text;
}

/**
 * Asserts which phases were reported.
 * @param {object} fixture - A textBridge() fixture.
 * @param {string[]} phases - The expected phases, in order.
 * @param {string} what - What is being checked.
 */
function assertPhases(fixture, phases, what) {
  assert.deepStrictEqual(
    fixture.failures.map((failure) => failure.phase),
    phases,
    what,
  );
}

/**
 * Every engine's way of saying "full" is recognised, and nothing else is.
 */
async function testRecognition() {
  console.log('  Testing quota recognition...');
  const cases = [
    [{ name: 'QuotaExceededError' }, 'quota'],
    [{ name: 'QUOTA_EXCEEDED_ERR' }, 'quota'],
    [{ name: 'NS_ERROR_DOM_QUOTA_REACHED' }, 'quota'],
    [{ code: 22 }, 'quota'],
    [{ code: 1014 }, 'quota'],
    [{ name: 'SecurityError', code: 18 }, 'write'],
    [{}, 'write'],
  ];
  for (const [shape, phase] of cases) {
    reset();
    const storage = limitedStorage(Infinity);
    seed(storage, 'avenx:other', { text: 'kept' });
    const other = textBridge('other', storage);
    storage.failWith = Object.assign(new Error('refused'), shape);
    const target = textBridge('target', storage);
    await target.set(10);
    assertPhases(target, [phase], `${JSON.stringify(shape)} is reported as ${phase}`);
    assert.deepStrictEqual(target.statuses, [{ key: 'target', degraded: true, reason: phase }]);
    assert.strictEqual(storedText(storage, 'other'), 'kept', 'nothing is lost when the retry fails too');
    assert.strictEqual(storage.attempts.filter((key) => key === 'avenx:target').length, phase === 'quota' ? 2 : 1);
    assertPhases(other, [], 'an undone eviction is not reported as one');
  }
}

/**
 * The least recently written entry goes first, across a reload, and only as
 * many go as the write needs.
 */
async function testLeastRecentlyWritten() {
  console.log('  Testing least recently written order...');
  reset();
  const storage = limitedStorage(1300);
  storage.setItem('library', 'y'.repeat(100));
  storage.setItem('avenx:foreign', 'not an envelope');
  const first = textBridge('a', storage);
  const second = textBridge('b', storage);
  const third = textBridge('c', storage);
  await first.set(200);
  await second.set(200);
  await third.set(200);
  await first.set(200, 'z'); // "a" is now newer than "b" and "c".

  reset(); // The next page load initializes none of those bridges.
  const incoming = textBridge('incoming', storage);
  await incoming.set(400);

  assert.strictEqual(incoming.failures[0].key, 'b', 'the report names the evicted key');
  assertPhases(incoming, ['evicted'], 'one entry made enough room');
  assert.match(incoming.failures[0].message, /make room for "incoming"/);
  assert.strictEqual(loggedMatching('phase "evicted"').length, 1, 'the eviction reaches the log');
  assert.strictEqual(storedText(storage, 'b'), null);
  assert.strictEqual(storedText(storage, 'c').length, 200, 'nothing more is evicted than needed');
  assert.strictEqual(storedText(storage, 'a').length, 200);
  assert.strictEqual(storedText(storage, 'incoming').length, 400, 'the write succeeded');
  assert.deepStrictEqual(incoming.statuses, [], 'a write that succeeded is not degraded');

  // Asking for more than evicting everything can give changes nothing.
  await incoming.set(5000);
  assertPhases(incoming, ['evicted', 'quota'], 'the write fails');
  assert.strictEqual(storedText(storage, 'incoming').length, 400, 'the key being written keeps its last good value');
  assert.strictEqual(storedText(storage, 'a').length, 200, 'evicted entries were put back');
  assert.strictEqual(storedText(storage, 'c').length, 200);
  assert.strictEqual(storage.getItem('library').length, 100, 'another library is never touched');
  assert.strictEqual(storage.getItem('avenx:foreign'), 'not an envelope', 'not even under the same prefix');
}

/**
 * Priority comes before write order, and is remembered across a reload.
 */
async function testPriority() {
  console.log('  Testing priority...');
  reset();
  const storage = limitedStorage(1000);
  await textBridge('cart', storage, { priority: 'high' }).set(200);
  await textBridge('list', storage).set(200);
  await textBridge('theme', storage, { priority: 'low' }).set(200);

  reset();
  const history = textBridge('history', storage);
  await history.set(300);
  assert.deepStrictEqual(
    history.failures.map((failure) => failure.key),
    ['theme'],
    'low goes first, although it is the newest',
  );

  reset();
  const low = textBridge('banner', storage, { priority: 'low' });
  await low.set(500);
  assertPhases(low, ['quota'], 'a low entry evicts neither normal nor high ones');
  assert.ok(storedText(storage, 'cart') && storedText(storage, 'list') && storedText(storage, 'history'));

  reset();
  const normal = textBridge('drafts', storage);
  await normal.set(700);
  assertPhases(normal, ['quota'], 'nor does a normal one evict a high one');
  assert.ok(storedText(storage, 'cart') && storedText(storage, 'list') && storedText(storage, 'history'));

  reset();
  const high = textBridge('order', storage, { priority: 'high' });
  await high.set(800);
  assert.deepStrictEqual(
    high.failures.map((failure) => failure.key),
    ['list', 'history', 'cart'],
    'high entries go last, and only for another high one',
  );

  for (const priority of ['urgent', 1, null, 'toString']) {
    reset();
    assert.throws(
      () => textBridge('bad', storage, { priority }),
      /"priority" that is not one of "low", "normal", "high"/,
    );
  }
  assert.throws(() => new AvenxApp({ target: '#app' }).use(avenxPersistence, { priority: 'high' }), /bridge-only/);
}

/**
 * Ownership is checked against the stored value, not only against the index.
 */
async function testOwnership() {
  console.log('  Testing ownership...');
  reset();
  const storage = limitedStorage(960);
  await textBridge('taken', storage).set(100);
  await textBridge('packed', storage, {
    serialize: (envelope) => `packed:${envelope.state.text}`,
    deserialize: (raw) => ({ avenx: 1, version: 1, state: { text: raw.slice(7) } }),
  }).set(200);
  await textBridge('elsewhere', storage, { prefix: 'admin:' }).set(200);
  storage.setItem('avenx:taken', JSON.stringify({ theirs: 'q'.repeat(100) }));

  reset();
  const incoming = textBridge('incoming', storage);
  await incoming.set(300);
  assert.deepStrictEqual(
    incoming.failures.map((failure) => failure.key),
    ['packed'],
    'a custom format is recognised through the index; a key something else took over is left',
  );
  assert.ok(storage.getItem('avenx:taken').includes('theirs'));
  assert.ok(storage.getItem('admin:elsewhere'), 'another prefix is another application');

  // A damaged index claims nothing.
  storage.setItem(INDEX, '{"avenx":1,"index":[7,["x"],null]}');
  await incoming.set(500);
  assertPhases(incoming, ['evicted', 'quota'], 'nothing is known to be evictable');

  // State stored by a release without an index is recognised once its bridge runs.
  reset();
  const upgraded = limitedStorage(400);
  seed(upgraded, 'avenx:old', { text: 'o'.repeat(200) });
  const old = textBridge('old', upgraded);
  await textBridge('new', upgraded).set(200);
  assertPhases(old, ['evicted'], 'an entry older than the index can be evicted');
}

/**
 * Evicting the stored copy of a bridge that is in use leaves its state alone
 * and does not let it fight its way back in.
 */
async function testEvictingLiveState() {
  console.log('  Testing eviction of live state...');
  reset();
  const storage = limitedStorage(500);
  const older = textBridge('older', storage);
  const newer = textBridge('newer', storage);
  await older.set(200);
  await newer.set(250);

  assert.strictEqual(older.instance.text.length, 200, 'live state is untouched');
  assertPhases(older, ['evicted'], 'the evicted bridge is told');
  assertPhases(newer, [], 'rather than the one that needed the room');
  assert.deepStrictEqual(older.statuses, [{ key: 'older', degraded: true, reason: 'evicted' }]);

  getController('older').save();
  window.dispatchEvent(new Event('pagehide'));
  assert.strictEqual(storedText(storage, 'newer').length, 250, 'unchanged state evicts nothing to get back in');
  assertPhases(older, ['evicted'], 'and does not report the same thing again');

  getController('newer').clear();
  window.dispatchEvent(new Event('pagehide'));
  assert.strictEqual(storedText(storage, 'older').length, 200, 'it is stored again once there is room');
  assert.deepStrictEqual(older.statuses[1], { key: 'older', degraded: false, reason: null });

  await newer.set(250, 'n');
  await older.set(200, 'o');
  assert.strictEqual(storedText(storage, 'older').length, 200, 'a real change may evict in turn');
  assert.strictEqual(storedText(storage, 'newer'), null);

  newer.instance.$dispose();
  assert.strictEqual(storedText(storage, 'older').length, 200, 'disposing unchanged state evicts nothing either');
}

/**
 * A write that fails stays pending, and each later opportunity retries it.
 */
async function testPendingStateIsKept() {
  console.log('  Testing that unsaved state is kept...');
  for (const [what, retry] of [
    ['pagehide', () => window.dispatchEvent(new Event('pagehide'))],
    ['flush()', (app) => app.$persistence.flush('draft')],
    ['disposal', (app, fixture) => fixture.instance.$dispose()],
  ]) {
    for (const debounce of [0, 5]) {
      reset();
      const app = new AvenxApp({ target: '#app' });
      app.use(avenxPersistence);
      const storage = limitedStorage(Infinity);
      const draft = textBridge('draft', storage, { debounce });
      storage.failWith = quotaError();
      await draft.set(10);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assertPhases(draft, ['quota'], 'one report for one failed write, and no retry on a timer');
      assert.deepStrictEqual(app.$persistence.degraded(), ['draft']);

      storage.failWith = null;
      retry(app, draft);
      assert.strictEqual(storedText(storage, 'draft').length, 10, `${what} stores it (debounce ${debounce})`);
      assert.deepStrictEqual(app.$persistence.degraded(), []);
      assert.deepStrictEqual(draft.statuses, [
        { key: 'draft', degraded: true, reason: 'quota' },
        { key: 'draft', degraded: false, reason: null },
      ]);
    }
  }

  // Undoing the change that could not be stored is a recovery too.
  reset();
  const storage = limitedStorage(200);
  const draft = textBridge('draft', storage);
  await draft.set(10);
  await draft.set(500);
  await draft.set(10);
  assert.deepStrictEqual(
    draft.statuses.map((status) => status.degraded),
    [true, false],
  );

  // A disposal whose last attempt fails leaves no page listener behind.
  reset();
  const refusing = limitedStorage(Infinity);
  const gone = textBridge('gone', refusing);
  refusing.failWith = quotaError();
  gone.instance.write('x');
  gone.instance.$dispose();
  const attempts = refusing.attempts.length;
  window.dispatchEvent(new Event('pagehide'));
  assert.strictEqual(refusing.attempts.length, attempts);

  // A status callback that throws is contained.
  reset();
  const broken = textBridge('broken', refusing, {
    onStatusChange: () => {
      throw new Error('banner bug');
    },
  });
  await broken.set(1);
  assert.strictEqual(loggedMatching('onStatusChange callback threw').length, 1);
}

/**
 * A store with no quota is attempted once per change; an eviction that did not
 * help is not repeated for a write that is no smaller.
 */
async function testNoQuota() {
  console.log('  Testing storage without a quota...');
  reset();
  const none = limitedStorage(0);
  const direct = textBridge('direct', none);
  await direct.set(5);
  assert.deepStrictEqual(none.attempts, ['avenx:direct'], 'no second attempt when there is nothing to evict');
  assertPhases(direct, ['quota']);

  // The browser adapter tells "no quota" from "full" by whether anything is stored.
  reset();
  let restoreGlobals = installWebStorage({ local: limitedStorage(0) });
  try {
    const fallback = textBridge('fallback', browserLocalStorage());
    assert.deepStrictEqual(fallback.statuses, [{ key: 'fallback', degraded: true, reason: 'unavailable' }]);
    await fallback.set(5);
    await fallback.set(6);
    assertPhases(fallback, [], 'degraded to memory without failing on every change');
    assert.strictEqual(fallback.statuses.length, 1);
  } finally {
    restoreGlobals();
  }

  reset();
  const full = limitedStorage(400);
  seed(full, 'avenx:draft', { text: 'saved earlier' });
  full.setItem('library', 'y'.repeat(400 - full.used() - 'library'.length));
  restoreGlobals = installWebStorage({ local: full });
  try {
    assert.strictEqual(browserLocalStorage(), full, 'a full area is still used');
    const draft = textBridge('draft', browserLocalStorage());
    assert.strictEqual(draft.instance.text, 'saved earlier', 'so what it holds is still restored');
  } finally {
    restoreGlobals();
  }

  reset();
  const small = limitedStorage(400);
  await textBridge('kept', small).set(50);
  const large = textBridge('large', small);
  small.removals.length = 0;
  await large.set(1000);
  assert.deepStrictEqual(small.removals, ['avenx:kept']);
  await large.set(1001);
  await large.set(1002);
  assert.deepStrictEqual(small.removals, ['avenx:kept'], 'the futile eviction is not repeated');
  assertPhases(large, ['quota', 'quota', 'quota']);
  await large.set(200);
  assert.strictEqual(storedText(small, 'large').length, 200, 'a smaller write tries it again');
  assert.strictEqual(storedText(small, 'kept'), null);
}

/**
 * Another tab that removes an entry to make room and puts it back has not
 * changed it, so a tab that syncs keeps what it has not saved yet.
 */
async function testPutBackAcrossTabs() {
  console.log('  Testing an entry put back by another tab...');
  reset();
  const storage = limitedStorage(Infinity);
  const draft = textBridge('draft', storage, { sync: true, debounce: 10000 });
  draft.instance.write('first');
  await nextTick();
  getController('draft').save();
  const raw = storage.getItem('avenx:draft');
  draft.instance.write('still typing');
  await nextTick();

  for (const newValue of [null, raw]) {
    const event = new Event('storage');
    Object.defineProperties(event, {
      key: { value: 'avenx:draft' },
      newValue: { value: newValue },
      storageArea: { value: storage },
    });
    window.dispatchEvent(event);
  }
  assert.strictEqual(draft.instance.text, 'still typing');
  window.dispatchEvent(new Event('pagehide'));
  assert.strictEqual(storedText(storage, 'draft'), 'still typing', 'and the pending write still happens');
}

/**
 * The index follows removals and survives not fitting.
 */
async function testIndex() {
  console.log('  Testing the write index...');
  reset();
  const storage = limitedStorage(Infinity);
  await textBridge('a', storage).set(1);
  await textBridge('b', storage, { priority: 'high' }).set(1);
  assert.deepStrictEqual(JSON.parse(storage.getItem(INDEX)).index, [
    ['a', 'normal'],
    ['b', 'high'],
  ]);
  getController('a').clear();
  getController('b').clear();
  assert.strictEqual(storage.getItem(INDEX), null, 'clearing everything leaves nothing behind');

  // When only the entries fit, their order is still known on this page.
  reset();
  const tight = limitedStorage(Infinity);
  tight.refuse = INDEX;
  await textBridge('x', tight).set(100);
  await textBridge('y', tight).set(100);
  await getController('x').owner.write('new');
  await nextTick();
  tight.limit = tight.used();
  const incoming = textBridge('z', tight);
  await incoming.set(50);
  assert.strictEqual(storedText(tight, 'y'), null, 'y was written before x');
  assert.strictEqual(storedText(tight, 'x'), 'new');
}

/**
 * Runs the suite.
 */
async function runTests() {
  console.log('🧪 Starting Avenx Persistence Quota Test Suite...\n');
  await testRecognition();
  await testLeastRecentlyWritten();
  await testPriority();
  await testOwnership();
  await testEvictingLiveState();
  await testPendingStateIsKept();
  await testNoQuota();
  await testPutBackAcrossTabs();
  await testIndex();
  console.log('\n🎉 ALL AVENX PERSISTENCE QUOTA TESTS PASSED SUCCESSFULLY!\n');
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Test failure in Avenx Persistence Plugin:');
    console.error(err);
    process.exit(1);
  });
