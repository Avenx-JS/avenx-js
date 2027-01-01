/**
 * @file nestedMounting.js
 * @description Nested component discovery and mounting under standalone mounted roots.
 */

import { AvenxErrorCodes, formatMessage } from '../AvenxError.js';
import { logger } from '../AvenxLogger.js';
import { findScope } from '../../renderer/bindingScope.js';
import { keyChanged, recordKey, releaseHost, settleHost } from '../component/remount.js';

const MAX_NESTING_PASSES = 50;
const RAW_TARGET_SYMBOL = Symbol.for('rawTarget');

/**
 * @typedef {object} NestedMountContext
 * @property {Map<string, Function>} components - Registered component classes by name.
 * @property {Record<string, any>} bridges - Registered reactive bridges.
 * @property {function(object): void} [attachApp] - Callback that associates the owning application with a mounted instance.
 */

/**
 * Finds the owning component instance for a nested mount point element.
 * @param {Element} el - Mount point element.
 * @param {Element} root - Root mount element.
 * @param {object|null} [rootComp] - Root component instance.
 * @returns {object|null} The owning component instance.
 */
export function findNestedOwner(el, root, rootComp = null) {
  if (el.__axPortalOwner) {
    return el.__axPortalOwner;
  }
  let node = el.parentElement;
  while (node && node !== root) {
    if (node.__avenx_comp_instance) {
      return node.__avenx_comp_instance;
    }
    if (node.__axPortalOwner) {
      return node.__axPortalOwner;
    }
    node = node.parentElement;
  }
  return root.__avenx_comp_instance || rootComp || null;
}

/**
 * Resolves the component class and diagnostic name for a nested mount host element.
 * @param {Element} el - Mount point element.
 * @param {object|null} owner - Owning component instance.
 * @param {Map<string, Function>} components - Registered component classes.
 * @returns {{name: string|null, componentClass: Function|null}} Resolved name and class.
 */
function resolveNestedComponent(el, owner, components) {
  let name = null;
  let componentClass = null;

  if (el.hasAttribute('data-avenx-comp')) {
    name = el.getAttribute('data-avenx-comp');
    componentClass = components.get(name) || null;
    return { name, componentClass };
  }

  if (el.hasAttribute('data-avenx-comp-dynamic')) {
    const dynamicExpr = el.getAttribute('data-avenx-comp-dynamic');
    if (owner && typeof owner._evaluate === 'function') {
      try {
        let resolvedVal = owner._evaluate(dynamicExpr);
        if (resolvedVal && resolvedVal[RAW_TARGET_SYMBOL]) {
          resolvedVal = resolvedVal[RAW_TARGET_SYMBOL];
        }
        if (typeof resolvedVal === 'string') {
          name = resolvedVal;
          componentClass = components.get(resolvedVal) || null;
        } else if (typeof resolvedVal === 'function') {
          componentClass = resolvedVal;
          name = resolvedVal.name;
        }
      } catch (e) {
        logger.warn(formatMessage(AvenxErrorCodes.PAGE_PROP_EVALUATION_FAILED, dynamicExpr, e.message || e));
      }
    }
  }

  return { name, componentClass };
}

/**
 * Builds the evaluator for the expressions on a mount point, in the scope of
 * the `<@for>` row it was rendered in, if any.
 * @param {Element} el - Mount point element.
 * @param {object|null} owner - Owning component instance.
 * @returns {function(string): any} The evaluator.
 */
function evaluatorFor(el, owner) {
  return (expr) => owner._evaluate(expr, findScope(el, owner._getElement?.()) || undefined);
}

/**
 * Extracts evaluated props for a nested mount point from `__axProps` or `data-props-*` attributes.
 * @param {Element} el - Mount point element.
 * @param {object|null} owner - Owning component instance.
 * @returns {Record<string, any>} Props dictionary for the nested component.
 */
function extractNestedProps(el, owner) {
  if (el.__axProps) {
    return { ...el.__axProps };
  }

  const props = {};
  if (owner && typeof owner._evaluate === 'function' && el.attributes) {
    for (const attr of el.attributes) {
      if (attr.name.startsWith('data-props-')) {
        const propName = attr.name.slice('data-props-'.length);
        try {
          props[propName] = evaluatorFor(el, owner)(attr.value);
        } catch (e) {
          logger.warn(formatMessage(AvenxErrorCodes.PAGE_PROP_EVALUATION_FAILED, attr.value, e.message || e));
        }
      }
    }
  }
  return props;
}

/**
 * Instantiates components nested inside a standalone mounted root.
 *
 * Mounting a component renders its template, which can add mount points of
 * its own. Each pass mounts the hosts present so far, and repeats until a
 * pass finds none it has not seen, so every depth is reached.
 * @param {Element} root - The element the root component was mounted into.
 * @param {object|null} [rootComp] - Root component instance owning `root`.
 * @param {NestedMountContext} context - Explicit component registry, bridges, and attachment callback.
 * @returns {Array<object>} The nested component instances that were created.
 */
export function mountNestedComponents(root, rootComp = null, { components, bridges, attachApp } = {}) {
  // Forgets those that were unmounted in another way, for example with `destroy()`.
  for (const [el, nested] of rootComp?.__axMounted || []) {
    if (nested.$isUnmounted) rootComp.__axMounted.delete(el);
  }

  const seen = new WeakSet();
  const instances = [];
  let rebuilt = false;
  const trackedComps = [];
  const seenComps = new WeakSet();
  const trackComp = (comp) => {
    if (comp && !seenComps.has(comp)) {
      seenComps.add(comp);
      trackedComps.push(comp);
    }
  };
  trackComp(rootComp);
  if (root?.__avenx_comp_instance) {
    trackComp(root.__avenx_comp_instance);
  }

  const collectHosts = (container, out) => {
    if (!container || !container.querySelectorAll) return;
    if (
      container !== root &&
      (container.hasAttribute?.('data-avenx-comp') || container.hasAttribute?.('data-avenx-comp-dynamic')) &&
      !seen.has(container)
    ) {
      out.push(container);
    }
    for (const selector of ['[data-avenx-comp]', '[data-avenx-comp-dynamic]']) {
      for (const el of container.querySelectorAll(selector)) {
        if (!seen.has(el)) out.push(el);
      }
    }
  };

  for (let depth = 0; depth < MAX_NESTING_PASSES; depth += 1) {
    const hosts = [];
    collectHosts(root, hosts);
    for (const comp of trackedComps) {
      if (typeof comp.__getPortalRoots === 'function') {
        for (const portalRoot of comp.__getPortalRoots()) {
          collectHosts(portalRoot, hosts);
        }
      }
    }
    if (hosts.length === 0) return instances;

    for (const el of hosts) {
      seen.add(el);
      const current = el.__avenx_comp_instance;
      if (el.__axRemount) continue;
      const evaluate = evaluatorFor(el, findNestedOwner(el, root, rootComp));
      if (current && keyChanged(el, current, evaluate)) {
        let waited = false;
        releaseHost(el, current, evaluate, () => {
          rebuilt = true;
          if (waited) (rootComp || root.__avenx_comp_instance)?.__onChildPropsChanged();
        });
        waited = true;
        if (el.__axRemount) continue;
      }
      // What was inside a rebuilt instance is not in the tree any more.
      if (rebuilt && !root.contains(el) && !el.isConnected) continue;
      if (el.__avenx_comp_instance) {
        trackComp(el.__avenx_comp_instance);
        if (el.__axProps && typeof el.__avenx_comp_instance.setProps === 'function') {
          el.__avenx_comp_instance.setProps({ ...el.__axProps });
        }
        continue;
      }

      const owner = findNestedOwner(el, root, rootComp);
      const { name, componentClass: Nested } = resolveNestedComponent(el, owner, components);

      if (!Nested) {
        if (name) {
          logger.warn(`Nested component "${name}" is not registered, so its mount point stays empty.`);
        }
        continue;
      }

      const props = extractNestedProps(el, owner);
      const nested = Object.keys(props).length > 0 ? new Nested(bridges, props) : new Nested(bridges);
      if (attachApp) {
        attachApp(nested);
      }
      if (owner) {
        nested.$parent = owner;
        nested.__axOwner = owner;
      }
      recordKey(nested, props.key);
      nested.mount(el);
      if (rootComp) (rootComp.__axMounted ??= new Map()).set(el, nested);
      settleHost(el, owner);
      trackComp(nested);
      instances.push(nested);
    }
  }

  return instances;
}
