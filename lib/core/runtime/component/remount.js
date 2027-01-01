/**
 * @file remount.js
 * @description Rebuilding a component instance because the `key` on its tag changed,
 * and unmounting the instances in a removed block.
 *
 * In a rebuild the host element stays: it belongs to the parent, which wrote its attributes,
 * listeners and slot content. Only the instance inside it is replaced, so its
 * position in the document cannot change.
 */

import { queueFlushCallback } from '../../reactive/scheduler.js';
import { isInsideWithPortals } from '../../events/modifiers.js';
import { enter, leave } from '../../renderer/transitions.js';
import { AvenxErrorCodes, formatMessage } from '../AvenxError.js';
import { logger } from '../AvenxLogger.js';
import { getOwnSlots, resolveSlotName } from './slots.js';

/**
 * Component classes already reported for an unusable key.
 * @type {WeakSet<Function>}
 */
const reported = new WeakSet();

/**
 * Remembers the key an instance is mounted with. An object or a function is
 * reported once per component class and counts as no key: an expression that
 * builds one gives a new identity each time, which would rebuild for ever.
 * @param {object} instance - The new instance.
 * @param {any} key - The value of `key` on its tag.
 */
export function recordKey(instance, key) {
  instance.__axKey = usableKey(key);
  if (!Object.is(key, instance.__axKey) && !reported.has(instance.constructor)) {
    reported.add(instance.constructor);
    logger.warn(formatMessage(AvenxErrorCodes.COMPONENT_KEY_NOT_PRIMITIVE, instance.constructor.name, typeof key));
  }
}

/**
 * @param {any} key - An evaluated key.
 * @returns {any} The key, or undefined when it cannot identify an instance.
 */
function usableKey(key) {
  return typeof key === 'function' || (key !== null && typeof key === 'object') ? undefined : key;
}

/**
 * Whether the key on a component's tag differs from the one it was mounted
 * with. Keys are compared with `===`, except that `NaN` equals itself.
 * @param {Element} el - The component's host.
 * @param {object} instance - The mounted instance.
 * @param {function(string): any} evaluate - Evaluates an expression where the tag was written.
 * @returns {boolean} True when the instance has to be rebuilt.
 */
export function keyChanged(el, instance, evaluate) {
  let key;
  if (el.__axProps) {
    if (!('key' in el.__axProps)) return false;
    key = el.__axProps.key;
  } else {
    const source = el.getAttribute?.('data-props-key');
    if (source === null || source === undefined) return false;
    try {
      key = evaluate(source);
    } catch {
      // Reported when the props are read. A key nobody knows is not a new key,
      // and the compiled path keeps the last value in this case too.
      return false;
    }
  }
  key = usableKey(key);
  return key !== instance.__axKey && !Object.is(key, instance.__axKey);
}

/**
 * The name of the `<transition>` directly around a component's tag.
 * @param {Element} el - The component's host.
 * @param {function(string): any} evaluate - Evaluates an expression where the tag was written.
 * @returns {string|null} The transition name, or null.
 */
function transitionName(el, evaluate) {
  if (el._transitionName) return el._transitionName;
  const source = el.getAttribute?.('data-ax-transition');
  if (source === null || source === undefined) return null;
  try {
    const name = evaluate(source);
    if (typeof name === 'string' && name) return name;
  } catch {
    // Written as a plain name rather than an expression.
  }
  return source || 'ax';
}

/**
 * Unmounts an instance and every component inside its host, projected slot
 * content included, and leaves the host ready for a new instance.
 *
 * Under a `<transition>` the old instance leaves first. It stays mounted while
 * it does, or while an async `onBeforeLeave` runs, with the props it had.
 * @param {Element} el - The host element.
 * @param {object} instance - The instance to replace.
 * @param {function(string): any} evaluate - Evaluates an expression where the tag was written.
 * @param {function(Element[]): void} done - Called once the host is free, possibly
 *   synchronously, with every host whose instance is gone.
 */
export function releaseHost(el, instance, evaluate, done) {
  el.__axRemount = true;
  const name = transitionName(el, evaluate);

  const unmount = () => {
    const inner = [];
    for (const selector of ['[data-avenx-comp]', '[data-avenx-comp-dynamic]']) {
      inner.push(...el.querySelectorAll(selector));
    }
    teardown(instance, () => {
      let waiting = 1;
      const settle = () => {
        if (--waiting > 0) return;
        delete el.__axRemount;
        el.__axRebuilt = name || '';
        done([el, ...inner]);
      };
      for (const host of inner) {
        if (!host.__avenx_comp_instance) continue;
        waiting++;
        // A projected component keeps its host, so its own slot content has to survive too.
        host.__axRemount = true;
        teardown(host.__avenx_comp_instance, () => {
          delete host.__axRemount;
          settle();
        });
      }
      settle();
    });
  };

  if (!name) {
    unmount();
    return;
  }
  leave(el, name, unmount);
  // The host is not leaving, only what is in it, so the string renderer must keep patching it.
  delete el._isLeaving;
}

/**
 * Unmounts one instance and reports when its teardown has run.
 * @param {object} instance - The instance.
 * @param {function(): void} [done] - Called after the teardown.
 * @returns {Promise<void>|void} A promise while an async `onBeforeLeave` runs. It does not reject.
 */
export function teardown(instance, done = () => {}) {
  const pending = instance.unmount();
  if (typeof pending?.then !== 'function') {
    done();
    return;
  }
  return pending
    .then(undefined, (error) => {
      if (instance.$isUnmounted) return;
      // As when the hook throws: the instance goes away regardless.
      logger.error('Error in onBeforeLeave hook:', error);
      instance.__performTeardown();
    })
    .then(done);
}

/**
 * Elements of removed blocks, each with the components of the page or root it was in.
 * @type {Array<[Map<Element, object>, Element]>}
 */
const removed = [];

/**
 * Unmounts the components in an element that a block has removed. After the flush, because
 * their hooks can write state.
 * @param {Map<Element, object>} mounted - The components of the page or root, by host.
 * @param {Element} element - The removed element.
 */
export function unmountInside(mounted, element) {
  removed.push([mounted, element]);
  queueFlushCallback(unmountRemoved);
}

/** Unmounts what `unmountInside` has collected. */
function unmountRemoved() {
  for (const [mounted, element] of removed.splice(0)) {
    const hosts = [element, ...element.querySelectorAll('[data-avenx-comp], [data-avenx-comp-dynamic]')];
    // Not what a portal from elsewhere has put in here: that goes with its portal.
    for (const host of hosts.filter((el) => isInsideWithPortals(element, el))) {
      const instance = mounted.get(host);
      // Forgotten once it has left: until then `app.unmount()` has to wait for it.
      if (instance) teardown(instance, () => mounted.delete(host));
    }
  }
}

/**
 * Finishes a rebuild once the new instance is mounted: the parent's `$refs`
 * are read again and the enter transition starts. Does nothing on a first mount.
 * @param {Element} el - The host element.
 * @param {object} owner - The component whose template has the tag.
 */
export function settleHost(el, owner) {
  if (el.__axRebuilt === undefined) return;
  const name = el.__axRebuilt;
  delete el.__axRebuilt;
  owner?.__invalidateRefs?.();
  if (name) enter(el, name);
}

/**
 * Takes projected nodes out of the outlets of an instance about to be rebuilt.
 *
 * Read from the outlets rather than from the groups recorded at mount, because
 * the parent's blocks have added and removed nodes there since. A scoped slot
 * keeps its recorded template, which the next instance renders again.
 * @param {Element} element - The component's host.
 * @param {object|null} groups - The groups recorded at mount.
 * @returns {object} The groups to give the next instance.
 */
export function takeSlotContent(element, groups) {
  const taken = { default: groups?.default || [], named: { ...groups?.named } };
  const seen = new Set();
  for (const outlet of getOwnSlots(element)) {
    const name = resolveSlotName(outlet);
    const nodes = Array.from(outlet.childNodes);
    const recorded = (name ? taken.named[name] : taken.default) || [];
    if (
      seen.has(name) ||
      nodes.length === 0 ||
      !outlet.hasAttribute('data-avenx-transcluded') ||
      recorded.some((node) => node.nodeType === 1 && node.hasAttribute('data-slot-props'))
    ) {
      continue;
    }
    seen.add(name);
    nodes.forEach((node) => outlet.removeChild(node));
    if (name) taken.named[name] = nodes;
    else taken.default = nodes;
  }
  return taken;
}
