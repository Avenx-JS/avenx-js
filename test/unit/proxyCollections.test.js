import assert from 'assert';
import { StateFactory } from '../../lib/core/reactive/createState.js';
import { parentMap, watchEffect } from '../../lib/core/reactive/watcher.js';
import {
  mutatingArrayMethods,
  getMapMethod,
  getSetMethod,
} from '../../lib/core/reactive/proxy/collections.js';
import { isReactive } from '../../lib/core/reactive/proxy/identity.js';
import { ProxyHandlerFactory } from '../../lib/core/reactive/proxyHandler.js';

console.log('🧪 Testing proxy/collections.js...');

// mutatingArrayMethods
for (const method of ['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'copyWithin', 'fill']) {
  assert.ok(mutatingArrayMethods.has(method), `mutatingArrayMethods should include ${method}`);
}
assert.strictEqual(mutatingArrayMethods.has('map'), false);

// getMapMethod
const mapChanges = [];
const mapFactory = new ProxyHandlerFactory({
  onChange: (key) => mapChanges.push(key),
});
const rawMap = new Map([['obj', { n: 1 }]]);
mapFactory.rootTarget = rawMap;
const mapProxy = new Proxy(rawMap, mapFactory.create());

assert.strictEqual(getMapMethod(mapFactory, rawMap, 'size', mapProxy), 1);
const got = getMapMethod(mapFactory, rawMap, 'get', mapProxy)('obj');
assert.strictEqual(isReactive(got), true);
assert.strictEqual(got.n, 1);
assert.strictEqual(getMapMethod(mapFactory, rawMap, 'has', mapProxy)('obj'), true);

getMapMethod(mapFactory, rawMap, 'set', mapProxy)('second', 2);
assert.strictEqual(rawMap.get('second'), 2);
assert.ok(mapChanges.length > 0);

getMapMethod(mapFactory, rawMap, 'delete', mapProxy)('second');
assert.strictEqual(rawMap.has('second'), false);

getMapMethod(mapFactory, rawMap, 'clear', mapProxy)();
assert.strictEqual(rawMap.size, 0);

// Iteration exposes reactive keys, but the underlying map stores raw keys.
for (const method of ['keys', 'entries', 'forEach']) {
  const user = { id: 1 };
  const { roles } = new StateFactory().create({ roles: new Map([[user, 'admin']]) });
  let key;
  if (method === 'forEach') {
    roles.forEach((value, k, owner) => {
      assert.strictEqual(owner, roles);
      key = k;
    });
  } else {
    const first = roles[method]().next().value;
    key = method === 'keys' ? first : first[0];
  }
  assert.ok(isReactive(key), method);
  assert.strictEqual(roles.has(key), true, method);
  assert.strictEqual(roles.get(key), 'admin', method);
  assert.strictEqual(roles.delete(key), true, method);
  assert.strictEqual(roles.has(user), false, method);
}

for (const item of [{ id: 2 }, [2]]) {
  const { items, selected } = new StateFactory().create({ items: [item], selected: new Map() });
  const proxy = items[0];
  selected.set(item, 1);
  assert.strictEqual(selected.has(proxy), true);

  // Read only the entry, not the parent state property or the map's size.
  const seen = [];
  const stop = watchEffect(() => seen.push(selected.get(proxy)));
  selected.set(item, 2);
  selected.set(proxy, 3);
  assert.strictEqual(selected.size, 1);
  assert.strictEqual(selected.get(item), 3);
  selected.delete(proxy);
  stop();
  assert.deepStrictEqual(seen, [1, 2, 3, undefined]);

  selected.set(proxy, 4);
  assert.strictEqual(selected.get(item), 4);
  assert.strictEqual(selected.delete(item), true);
}

// A native map can already contain a proxy when it becomes reactive.
{
  const proxy = new StateFactory().create({ id: 3 });
  const { roles } = new StateFactory().create({ roles: new Map([[proxy, 'reader']]) });
  assert.strictEqual(roles.get(proxy), 'reader');
  roles.set(proxy, 'writer');
  assert.strictEqual(roles.size, 1);
  assert.strictEqual(roles.delete(proxy), true);
}

// A map built from state can store a proxy before the map itself becomes reactive.
{
  const user = { id: 1 };
  const state = new StateFactory().create({ users: [user], roles: null });
  const proxy = state.users[0];
  state.roles = new Map([[proxy, 'admin']]);
  const { roles } = state;
  assert.strictEqual(roles.has(user), true);

  const seen = [];
  const stop = watchEffect(() => seen.push(roles.get(user)));
  roles.set(proxy, 'writer');
  roles.set(user, 'reader');
  assert.strictEqual(roles.size, 1);
  assert.strictEqual(roles.get(proxy), 'reader');
  assert.strictEqual(roles.delete(user), true);
  assert.strictEqual(roles.size, 0);
  stop();
  assert.deepStrictEqual(seen, ['admin', 'writer', 'reader', undefined]);
}

// With bypassSymbol, the factory's local proxy can differ from the shared one.
{
  const user = {};
  const shared = new StateFactory().create(user);
  const state = new StateFactory().create({ user, roles: null }, { bypassSymbol: true });
  const local = state.user;
  assert.notStrictEqual(local, shared);
  state.roles = new Map([[local, 'local']]);
  assert.strictEqual(state.roles.get(user), 'local');
  state.roles = new Map([[shared, 'shared']]);
  assert.strictEqual(state.roles.get(user), 'shared');
}

// A pre-populated native map may intentionally contain both identities.
{
  const raw = { id: 4 };
  const { proxy } = new StateFactory().create({ proxy: raw });
  const { roles } = new StateFactory().create({ roles: new Map([[raw, 1], [proxy, 2]]) });
  assert.strictEqual(roles.get(proxy), 2);
  for (const [k, value] of roles) assert.strictEqual(roles.get(k), value);
  roles.forEach((value, k) => assert.strictEqual(roles.get(k), value));
  assert.deepStrictEqual([...roles.keys()].map((k) => roles.get(k)), [1, 2]);
  roles.set(proxy, 3);
  assert.strictEqual(roles.get(raw), 1);
  assert.strictEqual(roles.delete(proxy), true);
  assert.strictEqual(roles.get(raw), 1);
}

// Use fresh values: a preceding get() or set() would already link them to their parent.
for (const Type of [Map, Set]) {
  const methods = ['forEach', 'values', 'entries', 'iterator'];
  if (Type === Set) methods.push('keys');
  for (const method of methods) {
    const value = { n: 0 };
    const collection = Type === Map ? new Map([['a', value]]) : new Set([value]);
    let changes = 0;
    const state = new StateFactory().create({ collection }, { onChange: () => changes++ });
    const proxy = state.collection;
    if (method === 'forEach') {
      proxy.forEach((entry) => entry.n++);
    } else if (method === 'iterator') {
      for (const entry of proxy) {
        const item = Type === Map ? entry[1] : entry;
        item.n++;
      }
    } else {
      const first = proxy[method]().next().value;
      const item = method === 'entries' ? first[1] : first;
      item.n++;
    }
    assert.strictEqual(value.n, 1);
    assert.strictEqual(changes, 1, `${Type.name}.${method} should propagate deep changes`);
    if (Type === Set) {
      const item = proxy.keys().next().value;
      assert.strictEqual(proxy.has(item), true);
      assert.strictEqual(proxy.delete(item), true);
    }
  }
}

// A nested edit should notify the array key, not each of its elements.
{
  const key = ['other'];
  const { rows } = new StateFactory().create({
    rows: new Map([[key, { n: 0 }], ['other', 42]]),
  });
  let rowReads = 0;
  let otherReads = 0;
  const stopRow = watchEffect(() => {
    rows.get(key);
    rowReads++;
  });
  const stopOther = watchEffect(() => {
    rows.get('other');
    otherReads++;
  });
  rows.values().next().value.n++;
  stopRow();
  stopOther();
  assert.deepStrictEqual([rowReads, otherReads], [2, 1]);
}

// Reading a collection must not reparent one of its own ancestors. Check the
// parent before writing: a cycle would prevent the change from reaching the root.
for (const Type of [Map, Set]) {
  const parent = { n: 0, child: {} };
  parent.child.items = Type === Map ? new Map([['owner', parent]]) : new Set([parent]);
  const root = { parent };
  let changes = 0;
  const state = new StateFactory().create(root, { onChange: () => changes++ });
  const items = state.parent.child.items;
  const owner = items.values().next().value;
  assert.strictEqual(parentMap.get(parent)?.parentTarget, root);
  owner.n++;
  assert.strictEqual(parent.n, 1);
  assert.strictEqual(changes, 1);
}

// getSetMethod
const setChanges = [];
const setFactory = new ProxyHandlerFactory({
  onChange: (key) => setChanges.push(key),
});
const rawSet = new Set([{ id: 1 }]);
setFactory.rootTarget = rawSet;
const setProxy = new Proxy(rawSet, setFactory.create());

assert.strictEqual(getSetMethod(setFactory, rawSet, 'size', setProxy), 1);
getSetMethod(setFactory, rawSet, 'add', setProxy)('hello');
assert.strictEqual(rawSet.has('hello'), true);
assert.ok(setChanges.length > 0);

const values = [...getSetMethod(setFactory, rawSet, 'values', setProxy)()];
assert.strictEqual(values.length, 2);
assert.strictEqual(isReactive(values[0]), true);

getSetMethod(setFactory, rawSet, 'delete', setProxy)('hello');
assert.strictEqual(rawSet.has('hello'), false);

getSetMethod(setFactory, rawSet, 'clear', setProxy)();
assert.strictEqual(rawSet.size, 0);

console.log('✅ proxy/collections.js tests passed!');
