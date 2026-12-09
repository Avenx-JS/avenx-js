/**
 * @file extend.js
 * @description Programmatic component subclass builder backing `AvenxComponent.extend()`.
 *
 * Extracted from AvenxComponent to keep option merging, dual constructor
 * signatures, and prototype attachment isolated from the base class.
 */

import { LIFECYCLE_HOOK_KEYS } from '../lifecycleHooks.js';

const RESERVED_EXTEND_KEYS = new Set([
  'name',
  'state',
  'data',
  'computed',
  'template',
  'methods',
  'props',
  'styles',
  'resources',
  'contracts',
  'watch',
  'provide',
  'inject',
  'options',
]);

/**
 * Resolves and clones initial state from a state/data definition.
 * @param {object|Function|undefined} stateDef - The state definition.
 * @returns {object} The resolved state object.
 */
function resolveExtendState(stateDef) {
  if (typeof stateDef === 'function') {
    return stateDef();
  }
  if (stateDef && typeof stateDef === 'object') {
    try {
      if (typeof globalThis !== 'undefined' && typeof globalThis.structuredClone === 'function') {
        return globalThis.structuredClone(stateDef);
      }
      return JSON.parse(JSON.stringify(stateDef));
    } catch {
      return { ...stateDef };
    }
  }
  return {};
}

/**
 * Merges parent `__options` with new `extend()` options as an internal positional tuple.
 * @param {Function} SuperClass - Base component class being extended.
 * @param {object} options - Extension definition options.
 * @returns {Array<any>} Positional tuple of normalized option collections.
 */
function mergeExtendOptions(SuperClass, options) {
  const parentOptions = SuperClass.__options || {};
  const componentName =
    options.name ||
    (SuperClass.name && SuperClass.name !== 'AvenxComponent' ? `${SuperClass.name}Extended` : 'ExtendedComponent');

  const lifecycleHookNames = new Set(LIFECYCLE_HOOK_KEYS);
  const explicitMethods = {
    ...(parentOptions.methods || {}),
    ...(options.methods || {}),
  };

  for (const [key, value] of Object.entries(options)) {
    if (!RESERVED_EXTEND_KEYS.has(key) && typeof value === 'function') {
      explicitMethods[key] = value;
    }
  }

  const regularMethods = {};
  for (const [key, fn] of Object.entries(explicitMethods)) {
    if (!lifecycleHookNames.has(key)) {
      regularMethods[key] = fn;
    }
  }

  const finalComputed = { ...(parentOptions.computed || {}), ...(options.computed || {}) };
  const finalTemplate =
    options.template !== undefined
      ? options.template
      : parentOptions.template !== undefined
        ? parentOptions.template
        : '';
  const finalProps = { ...(parentOptions.props || {}), ...(options.props || {}) };
  const finalStyles = { ...(parentOptions.styles || {}), ...(options.styles || {}) };
  const finalResources = { ...(parentOptions.resources || {}), ...(options.resources || {}) };
  const finalWatch = { ...(parentOptions.watch || {}), ...(options.watch || {}) };

  const parentContracts = Array.isArray(parentOptions.contracts)
    ? parentOptions.contracts
    : parentOptions.contracts instanceof Set
      ? Array.from(parentOptions.contracts)
      : [];
  const childContracts = Array.isArray(options.contracts)
    ? options.contracts
    : options.contracts instanceof Set
      ? Array.from(options.contracts)
      : [];
  const finalContracts = Array.from(new Set([...parentContracts, ...childContracts]));

  const finalOptions = {
    ...(parentOptions.options || {}),
    ...(options.options || {}),
    contracts: finalContracts,
    watch: finalWatch,
  };

  return [
    parentOptions,
    componentName,
    explicitMethods,
    regularMethods,
    finalComputed,
    finalTemplate,
    finalProps,
    finalStyles,
    finalResources,
    finalWatch,
    finalContracts,
    finalOptions,
  ];
}

/**
 * Attaches methods, computed getters, provide/inject, and custom options onto the generated prototype.
 * @param {Function} ExtendedComponent - Generated subclass constructor.
 * @param {Array<any>} merged - Normalized tuple from `mergeExtendOptions`.
 * @param {object} options - Raw extension options.
 */
function attachExtendedPrototype(ExtendedComponent, merged, options) {
  const [
    parentOptions,
    componentName,
    explicitMethods,
    ,
    finalComputed,
    finalTemplate,
    finalProps,
    finalStyles,
    finalResources,
    finalWatch,
    finalContracts,
    finalOptions,
  ] = merged;

  Object.defineProperty(ExtendedComponent, 'name', {
    value: componentName,
    configurable: true,
  });

  ExtendedComponent.__isExtendedComponent = true;
  ExtendedComponent.__options = {
    name: componentName,
    state: options.state || options.data || parentOptions.state || parentOptions.data,
    computed: finalComputed,
    methods: explicitMethods,
    template: finalTemplate,
    props: finalProps,
    styles: finalStyles,
    resources: finalResources,
    watch: finalWatch,
    contracts: finalContracts,
    options: finalOptions,
    provide: options.provide || parentOptions.provide,
    inject: options.inject || parentOptions.inject,
  };

  for (const [name, fn] of Object.entries(explicitMethods)) {
    if (typeof fn === 'function') {
      ExtendedComponent.prototype[name] = fn;
    }
  }

  for (const name of Object.keys(finalComputed)) {
    if (!(name in ExtendedComponent.prototype)) {
      Object.defineProperty(ExtendedComponent.prototype, name, {
        get() {
          return this.state ? this.state[name] : undefined;
        },
        configurable: true,
        enumerable: true,
      });
    }
  }

  if (options.provide || parentOptions.provide) {
    ExtendedComponent.prototype.provide = options.provide || parentOptions.provide;
  }
  if (options.inject || parentOptions.inject) {
    ExtendedComponent.prototype.inject = options.inject || parentOptions.inject;
  }

  for (const [key, value] of Object.entries(options)) {
    if (!RESERVED_EXTEND_KEYS.has(key) && typeof value !== 'function') {
      ExtendedComponent.prototype[key] = value;
    }
  }
}

/**
 * Programmatically creates a component subclass without ES class boilerplate.
 * @param {Function} SuperClass - Base component constructor (`this` from `AvenxComponent.extend`).
 * @param {object} [options] - Component definition options.
 * @returns {Function} The generated component subclass.
 */
export function extendComponent(SuperClass, options = {}) {
  const merged = mergeExtendOptions(SuperClass, options);
  const [
    parentOptions,
    componentName,
    ,
    regularMethods,
    finalComputed,
    finalTemplate,
    finalProps,
    finalStyles,
    finalResources,
    ,
    ,
    finalOptions,
  ] = merged;

  const ExtendedComponent = {
    [componentName]: class extends SuperClass {
      /**
       * @param {...any} args - Constructor arguments.
       */
      constructor(...args) {
        let runtimeBridges = {};
        let runtimeProps = {};

        if (args.length >= 8) {
          const [cState, cComputed, cBridges, cTemplate, cMethods, cProps, cStyles, cResources, cOptions] = args;
          const parentDefState = resolveExtendState(parentOptions.state || parentOptions.data);
          const childDefState = resolveExtendState(options.state || options.data);
          super(
            { ...parentDefState, ...childDefState, ...(cState || {}) },
            { ...finalComputed, ...(cComputed || {}) },
            cBridges || {},
            cTemplate !== undefined ? cTemplate : finalTemplate,
            { ...regularMethods, ...(cMethods || {}) },
            { ...finalProps, ...(cProps || {}) },
            { ...finalStyles, ...(cStyles || {}) },
            { ...finalResources, ...(cResources || {}) },
            { ...finalOptions, ...(cOptions || {}) },
          );
          return;
        }

        if (args.length === 1) {
          if (args[0] && typeof args[0] === 'object') {
            runtimeBridges = args[0];
            runtimeProps = args[0];
          }
        } else if (args.length >= 2) {
          runtimeBridges = args[0] || {};
          runtimeProps = args[1] || {};
        }

        const parentDefState = resolveExtendState(parentOptions.state || parentOptions.data);
        const childDefState = resolveExtendState(options.state || options.data);
        super(
          { ...parentDefState, ...childDefState },
          finalComputed,
          runtimeBridges,
          finalTemplate,
          regularMethods,
          { ...finalProps, ...runtimeProps },
          finalStyles,
          finalResources,
          finalOptions,
        );
      }
    },
  }[componentName];

  attachExtendedPrototype(ExtendedComponent, merged, options);
  return ExtendedComponent;
}
