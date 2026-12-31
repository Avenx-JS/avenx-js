import assert from 'assert';
import path from 'path';
import { fileURLToPath } from 'url';
import esbuild from 'esbuild';
import '../../../test/helpers/register-happy-dom.js';
import { bridge, nextTick } from '../../../lib/core/index.js';
import { indexedDbStorage, persist, whenHydrated } from '../src/index.js';
import { getController } from '../src/registry.js';
import { fakeIndexedDb } from './fakeIndexedDb.js';
import { captureLogs, loggedMatching, reset, turns, until } from './helpers.js';

// Runs against the fake in fakeIndexedDb.js, not against a browser.

captureLogs();

// A promise that never settles ends the process quietly, which must not pass.
process.exitCode = 1;

const unhandled = [];
process.on('unhandledRejection', (error) => unhandled.push(error));

/**
 * Installs a fresh fake for one scenario.
 * @returns {object} The fake.
 */
function install() {
  reset();
  globalThis.indexedDB = fakeIndexedDb();
  return globalThis.indexedDB;
}

/**
 * Entries are written, read, replaced and removed over one connection.
 */
async function testEntries() {
  console.log('  Testing reading, writing and removing...');
  const fake = install();
  const storage = indexedDbStorage();
  assert.strictEqual(fake.opened, 0, 'the database is opened on first use');
  assert.strictEqual(await storage.getItem('a'), null, 'an absent entry reads as null');
  await Promise.all([storage.setItem('a', '1'), storage.setItem('b', '2')]);
  await storage.setItem('a', '3');
  assert.strictEqual(await storage.getItem('a'), '3');
  await storage.removeItem('a');
  assert.strictEqual(await storage.getItem('a'), null);
  assert.strictEqual(await storage.getItem('b'), '2');
  assert.strictEqual(fake.opened, 1);
  assert.deepStrictEqual([...fake.databases.keys()], ['avenx-persistence']);

  const other = indexedDbStorage({ name: 'shop', store: 'bridges' });
  await other.setItem('a', 'x');
  assert.ok(fake.databases.get('shop').stores.has('bridges'));
}

/**
 * Quota errors surface when the transaction commits, and keep their name.
 */
async function testQuota() {
  console.log('  Testing a full quota...');
  const fake = install();
  fake.limit = 10;
  const storage = indexedDbStorage();
  await assert.rejects(storage.setItem('a', 'x'.repeat(50)), { name: 'QuotaExceededError' });
  await storage.setItem('a', 'x');
  assert.strictEqual(await storage.getItem('a'), 'x', 'the connection stays usable');
}

/**
 * A newer version upgrades in place, and the tab with the older one makes way.
 */
async function testUpgrade() {
  console.log('  Testing versions and upgrades...');
  const fake = install();
  const old = indexedDbStorage();
  await old.setItem('a', '1');

  const calls = [];
  const upgraded = indexedDbStorage({
    version: 3,
    upgrade: (db, from, to, transaction) => {
      calls.push([from, to]);
      db.createObjectStore('extra');
      transaction.objectStore('state').put('added', 'b');
    },
  });
  assert.strictEqual(await upgraded.getItem('a'), '1', 'entries survive the upgrade');
  assert.strictEqual(await upgraded.getItem('b'), 'added');
  assert.deepStrictEqual(calls, [[1, 3]]);
  assert.ok(fake.databases.get('avenx-persistence').stores.has('extra'));

  await assert.rejects(old.setItem('a', '2'), { name: 'VersionError' }, 'old code cannot write any more');
  assert.strictEqual(await upgraded.getItem('a'), '1');

  // A failing upgrade changes nothing, and is reported with its own error.
  const failing = indexedDbStorage({
    version: 4,
    upgrade: () => {
      throw new Error('bad upgrade');
    },
  });
  await assert.rejects(failing.getItem('a'), /bad upgrade/);
  assert.strictEqual(fake.databases.get('avenx-persistence').version, 3);

  await assert.rejects(indexedDbStorage({ version: 3, store: 'missing' }).getItem('a'), /raise "version"/);
}

/**
 * A tab that does not make way delays an upgrade, but not for ever.
 */
async function testBlocked() {
  console.log('  Testing a blocked upgrade...');
  const fake = install();
  const stubborn = await new Promise((resolve) => {
    const request = fake.open('avenx-persistence', 1);
    request.onsuccess = () => resolve(request.result);
  });

  const storage = indexedDbStorage({ version: 2, blockedTimeout: 1 });
  await assert.rejects(storage.getItem('a'), /blocked by another open tab/);

  const retried = indexedDbStorage({ version: 2, blockedTimeout: 100000 });
  const reading = retried.getItem('a');
  await turns();
  stubborn.close();
  assert.strictEqual(await reading, null, 'it continues once the other tab is gone');
  await until(
    () => fake.databases.get('avenx-persistence').connections.size === 1,
    'the abandoned connection to be closed',
  );
}

/**
 * Connections and opens that fail are replaced on the next use.
 */
async function testReconnect() {
  console.log('  Testing lost connections...');
  const fake = install();
  fake.failNextOpen = new Error('no disk');
  const storage = indexedDbStorage();
  await assert.rejects(storage.getItem('a'), /no disk/);
  await storage.setItem('a', '1');
  assert.strictEqual(fake.opened, 2, 'a failed open is not remembered');

  const [db] = fake.databases.get('avenx-persistence').connections;
  db.close();
  assert.strictEqual(await storage.getItem('a'), '1', 'closed without an event');
  const [second] = fake.databases.get('avenx-persistence').connections;
  second.close();
  second.onclose();
  assert.strictEqual(await storage.getItem('a'), '1', 'closed by the browser');
  assert.strictEqual(fake.opened, 4);
}

/**
 * The adapter behind a real bridge, across a reload.
 */
async function testWithBridge() {
  console.log('  Testing a persisted bridge...');
  const fake = install();
  const cartBridge = () =>
    bridge({
      state: { items: [] },
      add(item) {
        this.items.push(item);
      },
      setup() {
        return persist(this, { key: 'cart', storage: indexedDbStorage() });
      },
    });
  const cart = cartBridge();
  await whenHydrated(cart);
  cart.add('a');
  await nextTick();
  await getController('cart').save();
  assert.ok(fake.databases.get('avenx-persistence').stores.get('state').has('avenx:cart'));

  reset();
  const reloaded = cartBridge();
  await whenHydrated(reloaded);
  assert.deepStrictEqual([...reloaded.items], ['a']);
}

/**
 * Without IndexedDB it degrades like the Web Storage adapters.
 */
async function testUnavailable() {
  console.log('  Testing an environment without IndexedDB...');
  install();
  delete globalThis.indexedDB;
  const statuses = [];
  const prefs = bridge({
    state: { theme: 'light' },
    setup() {
      return persist(this, {
        key: 'prefs',
        storage: indexedDbStorage(),
        onStatusChange: (status) => statuses.push(status.reason),
      });
    },
  });
  void prefs.theme;
  assert.strictEqual(loggedMatching('indexedDB is unavailable').length, 1);
  assert.deepStrictEqual(statuses, ['unavailable']);

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      throw new Error('blocked');
    },
  });
  assert.strictEqual(await indexedDbStorage().getItem('a'), null);
  delete globalThis.indexedDB;
}

/**
 * Mistakes throw where they are written.
 */
function testValidation() {
  console.log('  Testing option validation...');
  install();
  for (const options of [
    { name: '' },
    { store: 5 },
    { version: 0 },
    { version: 1.5 },
    { upgrade: 'yes' },
    { blockedTimeout: -1 },
  ]) {
    assert.throws(() => indexedDbStorage(options), new RegExp(`"${Object.keys(options)[0]}"`));
  }
}

/**
 * An application that does not import the adapter does not ship it.
 */
async function testTreeShaking() {
  console.log('  Testing that the adapter is tree-shakable...');
  const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src');
  const bundle = async (names) => {
    const result = await esbuild.build({
      stdin: { contents: `import { ${names} } from './index.js'; console.log(${names});`, resolveDir: src },
      bundle: true,
      format: 'esm',
      write: false,
      external: ['avenx-core/runtime'],
    });
    return result.outputFiles[0].text;
  };
  assert.ok(!(await bundle('persist')).includes('onupgradeneeded'));
  assert.ok((await bundle('persist, indexedDbStorage')).includes('onupgradeneeded'));
}

/**
 * Runs the suite.
 */
async function runTests() {
  console.log('🧪 Starting Avenx Persistence IndexedDB Test Suite...\n');
  await testEntries();
  await testQuota();
  await testUpgrade();
  await testBlocked();
  await testReconnect();
  await testWithBridge();
  await testUnavailable();
  testValidation();
  await testTreeShaking();
  await turns();
  assert.deepStrictEqual(unhandled, [], 'no promise rejected without a handler');
  console.log('\n🎉 ALL AVENX PERSISTENCE INDEXEDDB TESTS PASSED SUCCESSFULLY!\n');
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Test failure in Avenx Persistence Plugin:');
    console.error(err);
    process.exit(1);
  });
