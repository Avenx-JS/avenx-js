/**
 * @file nestedMounting.js
 * @description Nested component discovery and mounting under standalone mounted roots.
 */

import { AvenxErrorCodes, formatMessage } from '../AvenxError.js';
import { logger } from '../AvenxLogger.js';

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
  let node = el.parentElement;
  while (node && node !== root) {
    if (node.__avenx_comp_instance) {
      return node.__avenx_comp_instance;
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
          props[propName] = owner._evaluate(attr.value);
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
  const seen = new WeakSet();
  const instances = [];

  for (let depth = 0; depth < MAX_NESTING_PASSES; depth += 1) {
    const hosts = [];
    for (const el of root.querySelectorAll('[data-avenx-comp]')) {
      if (!seen.has(el)) hosts.push(el);
    }
    for (const el of root.querySelectorAll('[data-avenx-comp-dynamic]')) {
      if (!seen.has(el)) hosts.push(el);
    }
    if (hosts.length === 0) return instances;

    for (const el of hosts) {
      seen.add(el);
      // A page already mounts the children it renders; skip those hosts.
      if (el.__avenx_comp_instance) continue;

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
      nested.mount(el);
      instances.push(nested);
    }
  }

  return instances;
}
