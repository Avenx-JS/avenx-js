/**
 * @file provideInject.js
 * @description Ancestor provide/inject lookup, registration, and reactive propagation
 * helpers for Avenx components.
 */

import { ProxyHandlerFactory, RAW_SYMBOL } from '../../reactive/proxyHandler.js';
import { logger } from '../AvenxLogger.js';
import { AvenxErrorCodes, formatMessage } from '../AvenxError.js';

/**
 * Finds the nearest ancestor component that provides the specified key.
 * @param {Element|null} el - Receiving component host.
 * @param {string} key - The provided key to search for.
 * @param {Function} provides - Tests an encountered provider for the key.
 * @returns {AvenxComponent|null} The ancestor component instance, or null.
 */
export function findAncestorProviding(el, key, provides) {
  if (!el) return null;
  let parentEl = el.parentNode;
  while (parentEl) {
    if (parentEl.__avenx_comp_instance) {
      const comp = parentEl.__avenx_comp_instance;
      if (provides(comp, key)) {
        return comp;
      }
    }
    parentEl = parentEl.parentNode;
  }
  return null;
}

/**
 * Checks if a component provides the specified key.
 * @param {Function} resolve - Resolves the provider option in its owner scope.
 * @param {string} key - The provided key.
 * @returns {boolean} True if the component provides the key.
 */
export function providerHasKey(resolve, key) {
  const resolved = resolve();

  if (Array.isArray(resolved)) {
    return resolved.includes(key);
  } else if (resolved && typeof resolved === 'object') {
    return key in resolved;
  }
  return false;
}

/**
 * Retrieves the provided value for a key from an ancestor component.
 * @param {object|undefined} providedState - Reactive provided values, if initialized.
 * @param {string} key - The provided key.
 * @param {Function} resolve - Resolves the provider option in its owner scope.
 * @param {Function} readScope - Reads an array-declared key from its owner scope.
 * @param {Function} bindValue - Binds an unproxied provided function to its owner.
 * @returns {any} The value.
 */
export function readProvidedValue(providedState, key, resolve, readScope, bindValue) {
  if (providedState && key in providedState) {
    const val = providedState[key];
    if (typeof val === 'function') {
      return val;
    }
    return val;
  }

  const resolved = resolve();

  if (Array.isArray(resolved)) {
    return readScope(key);
  } else if (resolved && typeof resolved === 'object') {
    const val = resolved[key];
    if (typeof val === 'function') {
      return bindValue(val);
    }
    return val;
  }
  return undefined;
}

/**
 * Normalizes an inject declaration (array, object, or factory function) into a key-to-definition map.
 * @param {Array<string>|object|Function|null|undefined} injectOption - Declared inject option.
 * @param {Function} callInInstance - Invokes a factory option in the receiving component context.
 * @returns {Record<string, any>} Normalized inject map.
 */
export function normalizeInjectMap(injectOption, callInInstance) {
  if (!injectOption) return {};
  const resolvedOption = typeof injectOption === 'function' ? callInInstance(injectOption) : injectOption;
  if (Array.isArray(resolvedOption)) {
    const injectMap = {};
    for (const key of resolvedOption) {
      injectMap[key] = key;
    }
    return injectMap;
  }
  if (resolvedOption && typeof resolvedOption === 'object') {
    return resolvedOption;
  }
  return {};
}

/**
 * Parses a single inject entry into its provider key and optional default value.
 * @param {string} localKey - Local property name on the injecting component.
 * @param {string|object} injectDef - Inject definition entry.
 * @returns {{ provideKey: string, hasDefault: boolean, defaultValue: any }}
 */
export function parseInjectEntry(localKey, injectDef) {
  let provideKey = injectDef;
  let defaultValue;
  let hasDefault = false;

  if (injectDef && typeof injectDef === 'object' && !Array.isArray(injectDef)) {
    provideKey = injectDef.from != null ? injectDef.from : localKey;
    if (Object.prototype.hasOwnProperty.call(injectDef, 'default')) {
      hasDefault = true;
      defaultValue = injectDef.default;
    }
  }
  return { provideKey, hasDefault, defaultValue };
}

/**
 * Resolves a component's declared `provide` option (instance or static).
 * @param {object} comp - Component instance.
 * @returns {any} Raw provide option value (array, object, or factory).
 */
function getProvideOption(comp) {
  return comp.provide || (typeof comp.constructor.provide === 'function' ? comp.constructor.provide() : comp.constructor.provide);
}

/**
 * Initializes reactive `inject` property getters on a component instance.
 * @param {object} instance - Receiving component instance.
 */
export function initComponentInjection(instance) {
  const injectOption =
    instance.inject || (typeof instance.constructor.inject === 'function' ? instance.constructor.inject() : instance.constructor.inject);
  if (!injectOption) return;

  const injectMap = normalizeInjectMap(injectOption, (fn) => fn.call(instance));

  for (const [localKey, injectDef] of Object.entries(injectMap)) {
    const { provideKey, hasDefault, defaultValue } = parseInjectEntry(localKey, injectDef);

    Object.defineProperty(instance, localKey, {
      get: () => {
        const ancestor = findAncestorProviding(instance._getElement(), provideKey, (comp, name) => {
          const option = getProvideOption(comp);
          const resolved = option && (typeof option === 'function' ? option.call(comp) : option);
          return providerHasKey(() => resolved, name);
        });
        if (!ancestor) {
          if (hasDefault) {
            return typeof defaultValue === 'function' ? defaultValue.call(instance) : defaultValue;
          }
          logger.warn(formatMessage(AvenxErrorCodes.COMPONENT_INJECT_KEY_NOT_FOUND, provideKey), instance.$logContext);
          return undefined;
        }

        if (!instance._injectedAncestors) {
          instance._injectedAncestors = [];
        }
        if (!instance._injectedAncestors.some((reg) => reg.ancestor === ancestor && reg.key === provideKey)) {
          ancestor.__registerInjectingChild(provideKey, instance);
          instance._injectedAncestors.push({ ancestor, key: provideKey });
        }

        const resolveOption = () => {
          const option = getProvideOption(ancestor);
          return option && (typeof option === 'function' ? option.call(ancestor) : option);
        };
        return readProvidedValue(
          ancestor._providedState,
          provideKey,
          resolveOption,
          (name) => ancestor._getScopeValue(name),
          (value) => value.bind(ancestor),
        );
      },
      enumerable: true,
      configurable: true,
    });
  }
}

/**
 * Initializes a component's `_providedState` reactive proxy from its `provide` option.
 * @param {object} instance - Providing component instance.
 */
export function initComponentProvide(instance) {
  const provideOption = getProvideOption(instance);
  if (!provideOption) return;

  const resolved = typeof provideOption === 'function' ? provideOption.call(instance) : provideOption;
  if (resolved && typeof resolved === 'object' && !Array.isArray(resolved)) {
    const handlerFactory = new ProxyHandlerFactory({
      onChange: () => {
        instance.__notifyInjectingChildren();
      },
    });
    instance._providedState = new Proxy(resolved, handlerFactory.create());
  }
}

/**
 * Registers a child component injecting a provided key.
 * @param {object} instance - Providing component instance.
 * @param {string} key - The provided key.
 * @param {object} child - The injecting child component.
 */
export function registerInjectingChild(instance, key, child) {
  if (!instance._injectingChildren) {
    instance._injectingChildren = new Map();
  }
  let children = instance._injectingChildren.get(key);
  if (!children) {
    children = new Set();
    instance._injectingChildren.set(key, children);
  }
  children.add(child);
}

/**
 * Unregisters a child component injecting a provided key.
 * @param {object} instance - Providing component instance.
 * @param {string} key - The provided key.
 * @param {object} child - The injecting child component.
 */
export function unregisterInjectingChild(instance, key, child) {
  if (instance._injectingChildren) {
    const children = instance._injectingChildren.get(key);
    if (children) {
      children.delete(child);
    }
  }
}

/**
 * Schedules updates on all registered injecting child components.
 * @param {object} instance - Providing component instance.
 */
export function notifyInjectingChildren(instance) {
  if (instance._injectingChildren) {
    for (const children of instance._injectingChildren.values()) {
      for (const child of children) {
        child.scheduleUpdate();
      }
    }
  }
}

/**
 * Re-evaluates a component's `provide` option and updates changed keys on `_providedState`.
 * @param {object} instance - Providing component instance.
 */
export function updateProvidedState(instance) {
  if (!instance._providedState) return;
  const provideOption = getProvideOption(instance);
  if (!provideOption) return;

  const resolved = typeof provideOption === 'function' ? provideOption.call(instance) : provideOption;
  if (resolved && typeof resolved === 'object' && !Array.isArray(resolved)) {
    const rawProvided = instance._providedState[RAW_SYMBOL] || instance._providedState;
    for (const [k, v] of Object.entries(resolved)) {
      if (rawProvided[k] !== v) {
        instance._providedState[k] = v;
      }
    }
  }
}
