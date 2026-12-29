/**
 * @file registries.js
 * @description Component, page, guard, directive, and bridge registration helpers.
 */

import { AvenxComponent } from '../AvenxComponent.js';
import { AvenxError, AvenxErrorCodes, formatMessage } from '../AvenxError.js';
import { logger } from '../AvenxLogger.js';
import { isBridge } from '../bridge.js';
import { ProxyHandlerFactory } from '../../reactive/proxyHandler.js';
import { RESERVED_DIRECTIVE_NAMES } from '../../renderer/constants.js';
import { VALIDATION_RULE_NAMES } from '../../validation/validator.js';

const DIRECTIVE_HOOK_ALIASES = { mounted: 'bind', updated: 'update', unmounted: 'unbind' };

/**
 * Validates that a registry key is a non-empty string.
 * @param {string} name - Registry key to validate.
 * @param {string} label - Capitalized entity label for diagnostic messages.
 */
function assertRegistryName(name, label) {
  if (typeof name !== 'string' || name.trim().length === 0) {
    const msg = `${label} name must be a non-empty string. received: "${JSON.stringify(name)}"`;
    logger.warn(msg);
    throw new Error(msg);
  }
}

/**
 * Checks whether a value is AvenxComponent or a subclass of it.
 * @param {any} candidate - Value to test.
 * @returns {boolean} True when candidate is a component class.
 */
function isComponentClass(candidate) {
  return (
    typeof candidate === 'function' && (candidate === AvenxComponent || candidate.prototype instanceof AvenxComponent)
  );
}

/**
 * Exposes the documented `bind` / `update` / `unbind` aliases under the names the
 * renderer calls. A standard hook wins over its alias.
 * @param {object|Function} definition - The directive definition.
 * @returns {object|Function} The definition, or an object inheriting from it.
 */
export function withHookAliases(definition) {
  // A shorthand function has Function.prototype.bind, which is not a hook.
  if (!definition || typeof definition !== 'object') return definition;
  const missing = Object.entries(DIRECTIVE_HOOK_ALIASES).filter(
    ([hook, alias]) => !definition[hook] && typeof definition[alias] === 'function',
  );
  if (!missing.length) return definition;
  // Inherit rather than copy, so class-based definitions keep their methods and
  // the caller's object is left untouched.
  return Object.create(
    definition,
    Object.fromEntries(missing.map(([hook, alias]) => [hook, { value: definition[alias] }])),
  );
}

/**
 * Registers a component class in the component registry.
 * @param {Map<string, Function>} components - Registered component classes map.
 * @param {string} name - The name of the component.
 * @param {Function} compClass - The component class.
 */
export function registerComponent(components, name, compClass) {
  assertRegistryName(name, 'Component');

  const isFunction = typeof compClass === 'function';
  if (!isComponentClass(compClass)) {
    const receivedType = isFunction ? compClass.name || 'anonymous function' : typeof compClass;
    const msg = `Component "${name}" must be a class extending AvenxComponent. received: "${receivedType}"`;
    logger.warn(msg);
    throw new Error(msg);
  }

  if (components.has(name)) {
    throw new AvenxError(AvenxErrorCodes.COMPILER_DUPLICATE_COMPONENT_NAME, `  "${name}"`);
  }
  components.set(name, compClass);
}

/**
 * Registers a synchronous page class or async loader function in the page registry.
 * @param {Map<string, Function>} pages - Registered pages map.
 * @param {string} name - The name of the page.
 * @param {Function} pageClass - The page class or async loader function.
 */
export function registerPage(pages, name, pageClass) {
  assertRegistryName(name, 'Page');

  if (typeof pageClass !== 'function') {
    const receivedType = typeof pageClass;
    const msg = `Page "${name}" must be a class extending AvenxComponent or an async loader function. received: "${receivedType}"`;
    logger.warn(msg);
    throw new Error(msg);
  }

  // Only a *different* class is an overwrite. The compiler auto-registers
  // every page under src/pages, and an application may register the same
  // page again by hand; re-registering the identical class changes nothing.
  if (pages.has(name) && pages.get(name) !== pageClass) {
    logger.warn(formatMessage(AvenxErrorCodes.PAGE_ALREADY_REGISTERED, name));
  }

  pages.set(name, pageClass);
}

/**
 * Registers a route guard by name.
 * @param {Record<string, Function>} guards - Registered guards map.
 * @param {string} name - The name of the guard.
 * @param {Function} guardClass - The guard class or function.
 */
export function registerGuard(guards, name, guardClass) {
  assertRegistryName(name, 'Guard');

  if (typeof guardClass !== 'function') {
    const receivedType = typeof guardClass;
    const msg = `Guard "${name}" must be a class extending AvenxGuard or a function. received: "${receivedType}"`;
    logger.warn(msg);
    throw new Error(msg);
  }

  if (guards[name] && guards[name] !== guardClass) {
    logger.warn(`Guard "${name}" is already registered with a different guard.`);
  }

  guards[name] = guardClass;
}

/**
 * Checks whether a registered page is an unresolved async loader function.
 * @param {Map<string, Function>} pages - Registered pages map.
 * @param {string} name - The page identifier.
 * @returns {boolean} True if registered as an async loader function.
 */
export function isPageLoader(pages, name) {
  const pageOrLoader = pages.get(name);
  return typeof pageOrLoader === 'function' && !isComponentClass(pageOrLoader);
}

/**
 * Asynchronously resolves a page component class, invoking and caching its loader if lazy.
 * @param {Map<string, Function>} pages - Registered pages map.
 * @param {string} name - The page identifier.
 * @returns {Promise<Function>} The resolved page component class.
 */
export async function resolvePage(pages, name) {
  const pageOrLoader = pages.get(name);
  if (!pageOrLoader) {
    throw new AvenxError(AvenxErrorCodes.PAGE_NOT_FOUND, name);
  }

  if (isComponentClass(pageOrLoader)) {
    return pageOrLoader;
  }

  const loaded = await pageOrLoader();
  const PageClass =
    loaded?.default ||
    loaded?.[name] ||
    (typeof loaded === 'function' ? loaded : Object.values(loaded || {}).find((v) => typeof v === 'function'));

  if (!isComponentClass(PageClass)) {
    const received = typeof PageClass === 'function' ? PageClass.name || 'anonymous function' : typeof PageClass;
    const msg = `Page "${name}" must be a class extending AvenxComponent. received: "${received}"`;
    logger.warn(msg);
    throw new Error(msg);
  }

  pages.set(name, PageClass);
  return PageClass;
}

/**
 * Registers a custom directive with normalized lifecycle hook aliases.
 * @param {Map<string, object|Function>} directives - Registered directives map.
 * @param {string} name - The name of the directive.
 * @param {object|Function} definition - The directive definition with lifecycle hooks.
 */
export function registerDirective(directives, name, definition) {
  if (RESERVED_DIRECTIVE_NAMES.has(name)) {
    logger.warn(
      `"data-ax-${name}" is reserved by the framework, so directive "${name}" will never run. Register it under another name.`,
    );
  }
  directives.set(name, withHookAliases(definition));
}

/**
 * Registers a rule for `data-ax-validate`. Rule names are matched without
 * regard to case, as the built-in ones are. A second function under one name is
 * refused: which rule a field gets must not depend on the order plugins load.
 * @param {Map<string, {name: string, run: Function, async: boolean}>} rules - Registered rules by lower-case name.
 * @param {string} name - The rule name.
 * @param {Function} run - The rule.
 * @param {{async: (boolean|undefined)}} [options] - Rule options.
 */
export function registerValidationRule(rules, name, run, options = {}) {
  const key = String(name).toLowerCase();
  let problem = '';
  if (typeof name !== 'string' || !/^[^\s|:{}]+$/.test(name)) {
    problem = 'a name is a non-empty string without spaces, "|", ":" or braces';
  } else if ([...VALIDATION_RULE_NAMES].some((builtIn) => builtIn.toLowerCase() === key)) {
    problem = 'a built-in rule has this name';
  } else if (typeof run !== 'function') {
    problem = `the rule must be a function, received ${typeof run}`;
  } else if (rules.has(key) && rules.get(key).run !== run) {
    problem = 'another rule is registered under this name';
  }
  if (problem) throw new AvenxError(AvenxErrorCodes.VALIDATION_RULE_INVALID, String(name), problem);
  if (rules.has(key)) return;
  rules.set(key, { name, run, async: options.async ?? run.constructor.name === 'AsyncFunction' });
}

/**
 * Checks whether a bridge is registered under a name. Only the registry is
 * read: nothing is registered, and a bridge() instance is not touched, so its
 * setup() does not run.
 * @param {Record<string, any>} bridges - Registered bridges dictionary.
 * @param {any} name - The bridge name to look up.
 * @returns {boolean} True when a bridge is registered under `name`; false for
 * any other name, including one that is not a string.
 */
export function hasBridge(bridges, name) {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(bridges, name);
}

/**
 * Registers a shared reactive bridge or wraps a plain object in a reactive proxy.
 * @param {Record<string, any>} bridges - Registered bridges dictionary.
 * @param {string} name - The name of the bridge.
 * @param {object} bridgeData - A bridge() instance or a plain reactive object.
 */
export function registerBridge(bridges, name, bridgeData) {
  assertRegistryName(name, 'Bridge');

  if (hasBridge(bridges, name)) {
    const availableBridges = Object.keys(bridges)
      .filter((key) => key !== name)
      .join(',');
    const isSameBridge = bridges[name] === bridgeData;
    const suggestion = isSameBridge
      ? 'this bridge is already registered; the compiler emits registerBridge for every imported bridge, so remove the hand-written call'
      : 'Please use a unique name';
    throw new AvenxError(AvenxErrorCodes.BRIDGE_ALREADY_EXISTS, name, availableBridges || 'none', suggestion);
  }

  // A bridge() instance is already reactive and already read-only for
  // consumers. Wrapping it again would defeat both, so it is indexed as-is;
  // registration exists only so devtools can enumerate bridges.
  if (isBridge(bridgeData)) {
    bridges[name] = bridgeData;
    return;
  }

  const handlerFactory = new ProxyHandlerFactory({
    onChange: () => {},
  });
  bridges[name] = new Proxy(bridgeData, handlerFactory.create());
}

/**
 * Removes a key from a `Map`-backed registry (components, pages, directives).
 * A registration governs only what future lookups resolve, so removing it does
 * not touch instances already created from the entry.
 * @param {Map<string, unknown>} registry - The registry map.
 * @param {string} name - The key to remove.
 * @returns {boolean} True when an entry was removed; false when `name` was not registered.
 */
export function unregisterFromMap(registry, name) {
  return registry.delete(name);
}

/**
 * Removes a key from an object-backed registry (guards, bridges). Mirrors
 * {@link unregisterFromMap} for the dictionaries, returning whether a key was
 * present rather than silently succeeding on a missing one.
 * @param {Record<string, unknown>} registry - The registry dictionary.
 * @param {string} name - The key to remove.
 * @returns {boolean} True when an entry was removed; false when `name` was not registered.
 */
export function unregisterFromObject(registry, name) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(registry, name)) {
    return false;
  }
  delete registry[name];
  return true;
}
