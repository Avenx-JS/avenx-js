import assert from 'assert';
import { StateFactory, toRaw } from '../../lib/core/index.js';
import { AvenxWatcher } from '../../lib/core/reactive/watcher.js';

console.log('🧪 Testing reactive array includes / indexOf / lastIndexOf with raw elements...');

try {
  const factory = new StateFactory();
  const preset = { id: 1, label: 'Default' };
  const state = factory.create({ options: [preset], tags: new Set([preset]) });

  const arr = state.options;
  assert.strictEqual(arr.includes(preset), true, 'includes(raw) should find the raw element');
  assert.strictEqual(arr.indexOf(preset), 0, 'indexOf(raw) should return 0');
  assert.strictEqual(arr.lastIndexOf(preset), 0, 'lastIndexOf(raw) should return 0');
  assert.strictEqual(arr.includes(toRaw(arr[0])), true, 'includes(toRaw(element)) should be true');
  assert.strictEqual(arr.includes(arr[0]), true, 'includes(proxy) should still be true');
  assert.strictEqual(arr.indexOf(arr[0]), 0, 'indexOf(proxy) should still be 0');
  assert.strictEqual(arr.includes({ id: 1 }), false, 'a different object should not be found');

  // Primitives and NaN behave as on a plain array.
  const mixed = factory.create({ nums: [1, NaN, 'a'] }).nums;
  const plain = [1, NaN, 'a'];
  assert.strictEqual(mixed.includes(NaN), plain.includes(NaN), 'includes(NaN) should match plain array');
  assert.strictEqual(mixed.indexOf(NaN), plain.indexOf(NaN), 'indexOf(NaN) should be -1');
  assert.strictEqual(mixed.indexOf('a'), plain.indexOf('a'));
  assert.strictEqual(mixed.lastIndexOf(1), plain.lastIndexOf(1));
  assert.strictEqual(mixed.includes(2), plain.includes(2));

  // Sets already resolve raw and reactive values.
  assert.strictEqual(state.tags.has(preset), true, 'Set.has(raw) should be true');

  // An effect that calls includes re-runs when the array changes.
  const seen = [];
  const watcher = new AvenxWatcher(() => {
    const result = state.options.includes(preset);
    seen.push(result);
    return result;
  });
  state.options.splice(0, 1);
  state.options.push(preset);
  assert.deepStrictEqual(seen, [true, false, true], 'watcher should re-run when elements are removed and added');
  assert.strictEqual(watcher.get(), true);

  // find / findIndex callbacks still receive proxies.
  const found = state.options.find((item) => item === state.options[0]);
  assert.ok(found, 'find should locate the element through its proxy');

  console.log('✅ reactive array search tests passed!');
} catch (error) {
  console.error('❌ reactive array search tests failed!');
  console.error(error);
  process.exit(1);
}
