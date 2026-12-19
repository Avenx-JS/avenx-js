/**
 * @file collections.js
 * @description Reactive method wrappers for Map, Set, and mutating Array methods.
 */

import { track, trigger, parentMap, depMap } from '../watcher.js';
import { PROXY_REF_SYMBOL, RAW_SYMBOL } from '../symbols.js';
import { tracer } from '../../trace/tracer.js';
import { traceCollectionWrite } from '../../trace/reactive.js';
import { journal } from '../journal.js';
import { isReactiveTarget, cleanupParentMap, getOrCreateProxy, toRaw } from './identity.js';
import { notifyChange } from './notify.js';

export const mutatingArrayMethods = new Set([
  'push',
  'pop',
  'shift',
  'unshift',
  'splice',
  'sort',
  'reverse',
  'copyWithin',
  'fill',
]);

/**
 * Prefer exact matches, then reuse an existing proxy key without creating one.
 * Store new entries by raw key.
 * @param {object} factory - The proxy handler factory.
 * @param {Map} target
 * @param {any} key
 * @returns {any}
 */
function resolveMapKey(factory, target, key) {
  if (target.has(key)) return key;
  const raw = toRaw(key);
  if (raw !== key || !isReactiveTarget(key)) return raw;

  // A factory using bypassSymbol can have its own proxy for the same object.
  const local = factory.proxyCache.get(key);
  if (local && target.has(local)) return local;
  const shared = key[PROXY_REF_SYMBOL];
  return shared && target.has(shared) ? shared : key;
}

/**
 * A native map may contain both identities. Returning the same proxy for
 * both would make an iterated key address the wrong entry.
 * @param {object} factory
 * @param {Map} target
 * @param {any} key
 * @returns {any}
 */
function wrapMapKey(factory, target, key) {
  if (!isReactiveTarget(key)) return key;
  const proxy = getOrCreateProxy(factory, key);
  return target.has(proxy) ? key : proxy;
}

/**
 * Link a collection value without turning the notification path into a cycle.
 * @param {object} factory - The proxy handler factory.
 * @param {Map|Set} target - The raw collection.
 * @param {any} key - The map key or set member.
 * @param {object} value - The reactive value to link.
 */
function linkCollectionValue(factory, target, key, value) {
  if (value === target || value === factory.rootTarget) return;
  const previous = parentMap.get(value);
  if (previous?.parentTarget === target && previous.parentKey === key) return;

  let parent = parentMap.get(target)?.parentTarget;
  if (parent && parent !== factory.rootTarget) {
    const seen = new Set();
    while (parent && parent !== factory.rootTarget) {
      if (parent === value || seen.has(parent)) return;
      seen.add(parent);
      parent = parentMap.get(parent)?.parentTarget;
    }
  }
  parentMap.set(value, { parentTarget: target, parentKey: key });
}

/**
 * Link values read by lookup or iteration to the same collection entry.
 * @param {object} factory
 * @param {Map|Set} target
 * @param {any} key
 * @param {any} value
 * @returns {any}
 */
function wrapCollectionValue(factory, target, key, value) {
  if (!isReactiveTarget(value)) {
    return value;
  }
  linkCollectionValue(factory, target, key, value);
  return getOrCreateProxy(factory, value);
}

/**
 * Returns a custom implementation of a Map method.
 * @param {object} factory - The ProxyHandlerFactory instance.
 * @param {Map} target - The raw Map.
 * @param {string|symbol} key - The property/method key.
 * @param {Proxy} receiver - The Map proxy.
 * @returns {any}
 */
export function getMapMethod(factory, target, key, receiver) {
  if (key === 'size') {
    track(target, 'size');
    return target.size;
  }
  if (key === 'get') {
    return (input) => {
      const k = resolveMapKey(factory, target, input);
      track(target, k);
      return wrapCollectionValue(factory, target, k, target.get(k));
    };
  }
  if (key === 'has') {
    return (input) => {
      const k = resolveMapKey(factory, target, input);
      track(target, k);
      return target.has(k);
    };
  }
  if (key === 'set') {
    return (input, v) => {
      const k = resolveMapKey(factory, target, input);
      const rawVal = v && v[RAW_SYMBOL] ? v[RAW_SYMBOL] : v;
      if (journal.active) {
        journal.recordCollection(target, factory, 'Map');
      }
      const hasKey = target.has(k);
      const oldValue = target.get(k);
      const valueChanged = oldValue !== rawVal;

      target.set(k, rawVal);

      if (isReactiveTarget(oldValue)) {
        cleanupParentMap(oldValue);
      }

      if (isReactiveTarget(rawVal)) {
        linkCollectionValue(factory, target, k, rawVal);
      }

      if (valueChanged || !hasKey) {
        const token = tracer.on ? traceCollectionWrite(target, k, 'map.set', target.size) : -1;
        try {
          // trigger treats an array as a list of keys, even when the key itself is an array.
          const changed = !hasKey ? [k, 'size'] : Array.isArray(k) ? [k] : k;
          trigger(target, changed);
          notifyChange(factory, target, changed);
        } finally {
          if (token >= 0) {
            tracer.leave(token);
          }
        }
      }
      return receiver;
    };
  }
  if (key === 'delete') {
    return (input) => {
      const k = resolveMapKey(factory, target, input);
      if (journal.active) {
        journal.recordCollection(target, factory, 'Map');
      }
      const hasKey = target.has(k);
      const oldValue = target.get(k);

      const result = target.delete(k);

      if (hasKey) {
        if (isReactiveTarget(oldValue)) {
          cleanupParentMap(oldValue);
        }

        const token = tracer.on ? traceCollectionWrite(target, k, 'map.delete', target.size) : -1;
        try {
          trigger(target, [k, 'size']);
          notifyChange(factory, target, [k, 'size']);
        } finally {
          if (token >= 0) {
            tracer.leave(token);
          }
        }
      }

      return result;
    };
  }
  if (key === 'clear') {
    return () => {
      if (journal.active) {
        journal.recordCollection(target, factory, 'Map');
      }
      const size = target.size;
      if (size > 0) {
        const keysMap = depMap.get(target);
        const keysToTrigger = ['size'];
        if (keysMap) {
          keysToTrigger.push(...keysMap.keys());
        }
        target.clear();
        const token = tracer.on ? traceCollectionWrite(target, undefined, 'clear', 0) : -1;
        try {
          trigger(target, keysToTrigger);
          notifyChange(factory, target, keysToTrigger);
        } finally {
          if (token >= 0) {
            tracer.leave(token);
          }
        }
      }
    };
  }
  if (key === 'forEach') {
    return (callback, thisArg) => {
      track(target, 'size');
      target.forEach((val, k) => {
        callback.call(
          thisArg,
          wrapCollectionValue(factory, target, k, val),
          wrapMapKey(factory, target, k),
          receiver,
        );
      });
    };
  }
  if (key === 'keys') {
    return () => {
      track(target, 'size');
      const iterator = target.keys();
      return {
        next() {
          const { value, done } = iterator.next();
          return {
            value: done ? undefined : wrapMapKey(factory, target, value),
            done,
          };
        },
        [Symbol.iterator]() {
          return this;
        },
      };
    };
  }
  if (key === 'values' || key === 'entries' || key === Symbol.iterator) {
    return () => {
      track(target, 'size');
      const iterator = target.entries();
      return {
        next() {
          const result = iterator.next();
          if (result.done) {
            return result;
          }
          const [k, val] = result.value;
          const value = wrapCollectionValue(factory, target, k, val);
          if (key === 'values') {
            return { value, done: false };
          }
          return { value: [wrapMapKey(factory, target, k), value], done: false };
        },
        [Symbol.iterator]() {
          return this;
        },
      };
    };
  }

  const value = Reflect.get(target, key, target);
  if (typeof value === 'function') {
    return value.bind(target);
  }
  return value;
}

/**
 * Returns a custom implementation of a Set method.
 * @param {object} factory - The ProxyHandlerFactory instance.
 * @param {Set} target - The raw Set.
 * @param {string|symbol} key - The property/method key.
 * @param {Proxy} receiver - The Set proxy.
 * @returns {any}
 */
export function getSetMethod(factory, target, key, receiver) {
  if (key === 'size') {
    track(target, 'size');
    return target.size;
  }
  if (key === 'has') {
    return (val) => {
      const rawVal = val && val[RAW_SYMBOL] ? val[RAW_SYMBOL] : val;
      track(target, rawVal);
      return target.has(rawVal);
    };
  }
  if (key === 'add') {
    return (val) => {
      if (journal.active) {
        journal.recordCollection(target, factory, 'Set');
      }
      const rawVal = val && val[RAW_SYMBOL] ? val[RAW_SYMBOL] : val;
      const hasVal = target.has(rawVal);
      if (!hasVal) {
        target.add(rawVal);
        if (isReactiveTarget(rawVal)) {
          linkCollectionValue(factory, target, rawVal, rawVal);
        }
        const token = tracer.on ? traceCollectionWrite(target, undefined, 'set.add', target.size) : -1;
        try {
          trigger(target, [rawVal, 'size']);
          notifyChange(factory, target, [rawVal, 'size']);
        } finally {
          if (token >= 0) {
            tracer.leave(token);
          }
        }
      }
      return receiver;
    };
  }
  if (key === 'delete') {
    return (val) => {
      if (journal.active) {
        journal.recordCollection(target, factory, 'Set');
      }
      const rawVal = val && val[RAW_SYMBOL] ? val[RAW_SYMBOL] : val;
      const hasVal = target.has(rawVal);

      const result = target.delete(rawVal);

      if (hasVal) {
        if (isReactiveTarget(rawVal)) {
          cleanupParentMap(rawVal);
        }

        const token = tracer.on ? traceCollectionWrite(target, undefined, 'set.delete', target.size) : -1;
        try {
          trigger(target, [rawVal, 'size']);
          notifyChange(factory, target, [rawVal, 'size']);
        } finally {
          if (token >= 0) {
            tracer.leave(token);
          }
        }
      }

      return result;
    };
  }
  if (key === 'clear') {
    return () => {
      if (journal.active) {
        journal.recordCollection(target, factory, 'Set');
      }
      const size = target.size;
      if (size > 0) {
        const keysMap = depMap.get(target);
        const keysToTrigger = ['size'];
        if (keysMap) {
          keysToTrigger.push(...keysMap.keys());
        }
        target.clear();
        const token = tracer.on ? traceCollectionWrite(target, undefined, 'clear', 0) : -1;
        try {
          trigger(target, keysToTrigger);
          notifyChange(factory, target, keysToTrigger);
        } finally {
          if (token >= 0) {
            tracer.leave(token);
          }
        }
      }
    };
  }
  if (key === 'forEach') {
    return (callback, thisArg) => {
      track(target, 'size');
      target.forEach((val) => {
        const wrapped = wrapCollectionValue(factory, target, val, val);
        callback.call(thisArg, wrapped, wrapped, receiver);
      });
    };
  }
  if (key === 'values' || key === 'keys' || key === Symbol.iterator) {
    return () => {
      track(target, 'size');
      const iterator = target.values();
      return {
        next() {
          const { value, done } = iterator.next();
          return {
            value: done ? undefined : wrapCollectionValue(factory, target, value, value),
            done,
          };
        },
        [Symbol.iterator]() {
          return this;
        },
      };
    };
  }
  if (key === 'entries') {
    return () => {
      track(target, 'size');
      const iterator = target.entries();
      return {
        next() {
          const { value, done } = iterator.next();
          if (done) return { value: undefined, done };
          const wrapped = wrapCollectionValue(factory, target, value[0], value[0]);
          return { value: [wrapped, wrapped], done };
        },
        [Symbol.iterator]() {
          return this;
        },
      };
    };
  }

  const value = Reflect.get(target, key, target);
  if (typeof value === 'function') {
    return value.bind(target);
  }
  return value;
}
