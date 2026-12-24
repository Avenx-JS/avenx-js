/**
 * @file construct.js
 * @description Ordered constructor setup steps for Avenx components.
 *
 * Extracted from AvenxComponent to keep instance construction explicit,
 * modular, and free of opaque `this` coupling.
 */

import { isProgram } from '../../../compiler/render/program.js';
import { ProxyHandlerFactory } from '../../reactive/proxyHandler.js';
import { Resource } from '../../reactive/Resource.js';
import { deriveScope } from '../../reactive/scopeProxy.js';
import { tracer } from '../../trace/tracer.js';
import { traceDerived } from '../../trace/derived.js';
import { processBindDirectives } from '../../utils/templateUtils.js';
import { AvenxError, AvenxErrorCodes, formatMessage } from '../AvenxError.js';
import { logger } from '../AvenxLogger.js';
import { createScope } from './scope.js';
import { extractTemplateDeps } from './updateRelevance.js';

/**
 * Parses component options, compiler contracts, template dependencies,
 * module imports, atomic action metadata, and any compiled render program.
 * @param {object|Array<string>|Set<string>} options - Component options or contracts collection.
 * @param {string} template - Raw component template string.
 * @returns {{
 *   contracts: Set<string>,
 *   optionsObject: object,
 *   templateDeps: Set<string>|null,
 *   imports: object,
 *   hasImports: boolean,
 *   atomicActions: object|null,
 *   program: object|null,
 *   processedTemplate: string
 * }}
 */
export function resolveComponentOptions(options, template) {
  let contracts = new Set();
  if (options && options.contracts) {
    contracts = new Set(options.contracts);
  } else if (Array.isArray(options)) {
    contracts = new Set(options);
  } else if (options instanceof Set) {
    contracts = options;
  }

  // Actions the compiler saw declared `atomic`. Absent for every component
  // that declares none, which is why the generated constructor omits the
  // options argument entirely in that case.
  const rawOptions = options && !Array.isArray(options) && !(options instanceof Set) ? options : null;
  const optionsObject = rawOptions || {};

  let templateDeps = null;
  if (optionsObject.templateDeps !== undefined) {
    templateDeps = optionsObject.templateDeps === null ? null : new Set(optionsObject.templateDeps);
  } else if (typeof template === 'string' && template.trim()) {
    templateDeps = extractTemplateDeps(template);
  }

  let imports = {};
  let hasImports = false;
  if (rawOptions && rawOptions.imports && typeof rawOptions.imports === 'object') {
    imports = rawOptions.imports;
    hasImports = true;
  }

  const atomicActions = rawOptions ? rawOptions.atomic : null;

  // The render program travels in the same options object. Validating the
  // shape rather than trusting it keeps a program produced by a different
  // build -- restored from a cache, replayed from a trace fixture -- from
  // reaching a renderer that would misread it; an unrecognised program means
  // the string path, which is slower and always correct.
  const compiledProgram = rawOptions ? rawOptions.program : null;
  const program = isProgram(compiledProgram) ? compiledProgram : null;

  return {
    contracts,
    optionsObject,
    templateDeps,
    imports,
    hasImports,
    atomicActions,
    program,
    processedTemplate: processBindDirectives(template),
  };
}

/**
 * Merges global mixins with component defaults and attaches non-reserved mixin members.
 * Uses a zero-loop fast-path when no global mixins are registered.
 * @param {Array<object>} globalMixins - Registered global mixins.
 * @param {object} defaults - Component-supplied definitions.
 * @param {object} defaults.initialState
 * @param {object} defaults.computed
 * @param {object} defaults.methods
 * @param {object} defaults.props
 * @param {object} defaults.styles
 * @param {Array<string>} lifecycleHookKeys - Lifecycle hook names excluded from `_mixinProps`.
 * @param {Function} callInInstance - Calls a mixin state/data factory on the instance.
 * @param {Function} bindToInstance - Binds a mixin function to the instance.
 * @param {Function} hasInstanceProp - Checks if a key already exists on the instance.
 * @param {Function} setInstanceProp - Assigns an extra mixin property onto the instance.
 * @returns {{
 *   mergedState: object,
 *   mergedComputed: object,
 *   mergedMethods: object,
 *   mergedProps: object,
 *   mergedStyles: object,
 *   mixinProps: object
 * }}
 */
export function mergeComponentMixins(
  globalMixins,
  { initialState, computed, methods, props, styles },
  lifecycleHookKeys,
  callInInstance,
  bindToInstance,
  hasInstanceProp,
  setInstanceProp,
) {
  if (globalMixins.length === 0) {
    return {
      mergedState: { ...initialState },
      mergedComputed: { ...computed },
      mergedMethods: { ...methods },
      mergedProps: { ...props },
      mergedStyles: { ...styles },
      mixinProps: {},
    };
  }

  const mergedState = {};
  const mergedComputed = {};
  const mergedMethods = {};
  const mergedProps = {};
  const mergedStyles = {};

  for (const mixin of globalMixins) {
    const mixinState = typeof mixin.state === 'function' ? callInInstance(mixin.state) : mixin.state;
    if (mixinState && typeof mixinState === 'object') {
      Object.assign(mergedState, mixinState);
    }
    const mixinData = typeof mixin.data === 'function' ? callInInstance(mixin.data) : mixin.data;
    if (mixinData && typeof mixinData === 'object') {
      Object.assign(mergedState, mixinData);
    }
    if (mixin.computed && typeof mixin.computed === 'object') {
      Object.assign(mergedComputed, mixin.computed);
    }
    if (mixin.methods && typeof mixin.methods === 'object') {
      Object.assign(mergedMethods, mixin.methods);
    }
    if (mixin.props && typeof mixin.props === 'object') {
      Object.assign(mergedProps, mixin.props);
    }
    if (mixin.styles && typeof mixin.styles === 'object') {
      Object.assign(mergedStyles, mixin.styles);
    }
  }

  Object.assign(mergedState, initialState);
  Object.assign(mergedComputed, computed);
  Object.assign(mergedMethods, methods);
  Object.assign(mergedProps, props);
  Object.assign(mergedStyles, styles);

  const mixinProps = {};
  const reservedKeys = ['state', 'data', 'methods', 'computed', 'props', 'styles', ...lifecycleHookKeys];
  for (const mixin of globalMixins) {
    for (const key of Object.keys(mixin)) {
      if (!reservedKeys.includes(key)) {
        let value = mixin[key];
        if (typeof value === 'function') {
          value = bindToInstance(value);
        }
        if (!hasInstanceProp(key)) {
          setInstanceProp(key, value);
        }
        mixinProps[key] = value;
      }
    }
  }

  return { mergedState, mergedComputed, mergedMethods, mergedProps, mergedStyles, mixinProps };
}

/**
 * Builds the reactive state proxy, computed evaluator, and `state` property descriptor.
 * @param {object} mergedState - Merged initial state target.
 * @param {boolean} isSubclass - True when `new.target !== AvenxComponent`.
 * @param {string} subclassName - Constructor name for subclass state assignment check.
 * @param {object} computedRegistry - Component's ComputedRegistry.
 * @param {object} evaluator - Component's DynamicEvaluator.
 * @param {object} scope - Component's ComponentScope.
 * @param {Set<string>} evaluating - Active computed evaluation guard set.
 * @param {Set<string>} contracts - Declared contracts.
 * @param {string} ownerName - Component constructor name.
 * @param {object} instance - Component reference forwarded only to `ProxyHandlerFactory` and `traceDerived`.
 * @param {Function} getMethods
 * @param {Function} onlyNotifyObserved
 * @param {Function} onChange
 * @param {Function} onKeysChanged
 * @param {Function} getLogContext
 * @param {Function} callComputedFn
 * @returns {{ stateHandler: ProxyHandlerFactory, reactiveState: object, stateDescriptor: PropertyDescriptor }}
 */
export function createComponentState(
  mergedState,
  isSubclass,
  subclassName,
  computedRegistry,
  evaluator,
  scope,
  evaluating,
  contracts,
  ownerName,
  instance,
  getMethods,
  onlyNotifyObserved,
  onChange,
  onKeysChanged,
  getLogContext,
  callComputedFn,
) {
  const stateHandler = new ProxyHandlerFactory({
    computedKeys: computedRegistry.keys(),
    onChange,
    onKeysChanged,
    onlyNotifyObserved,
    instance,
    getComputedValue: (key) => {
      if (evaluating.has(key)) {
        logger.warn(formatMessage(AvenxErrorCodes.COMPUTED_CIRCULAR_DEPENDENCY, key), getLogContext());
        return undefined;
      }

      evaluating.add(key);
      const definition = computedRegistry.get(key);

      try {
        const value =
          typeof definition === 'function'
            ? callComputedFn(definition)
            : evaluator.evaluateExpression(definition, createScope(scope, getMethods()), reactiveState);

        if (tracer.on) {
          const watcher = stateHandler.computedWatchers.get(key);
          traceDerived(
            instance,
            {
              name: key,
              kind: 'computed',
              owner: ownerName,
              expression: typeof definition === 'string' ? definition : undefined,
              contracts: contracts.size > 0 ? Array.from(contracts) : undefined,
            },
            value,
            watcher && watcher.value !== undefined ? { has: true, value: watcher.value } : undefined,
          );
        }

        return value;
      } catch (error) {
        if (error && error.code === AvenxErrorCodes.STATE_MUTATION_IN_UPDATE) {
          throw error;
        }

        logger.warn(formatMessage(AvenxErrorCodes.COMPUTED_EVALUTION_FAILED, key, definition, error), getLogContext());
        return undefined;
      } finally {
        evaluating.delete(key);
      }
    },
  });

  const reactiveState = new Proxy(mergedState, stateHandler.create());

  // Hand-written subclasses initialize state after `super()`; generated
  // components pass their initial state directly to this constructor.
  let canInitializeState = isSubclass;
  const subclassConstructorFrame = canInitializeState ? `at new ${subclassName || '<anonymous>'}` : '';
  const stateDescriptor = {
    configurable: false,
    enumerable: true,
    get: () => reactiveState,
    set: (value) => {
      const stack = canInitializeState ? new Error().stack : '';
      const isSubclassConstructorAssignment =
        canInitializeState &&
        typeof stack === 'string' &&
        stack.split('\n').some((line) => {
          const frame = line.trim();
          return frame === subclassConstructorFrame || frame.startsWith(`${subclassConstructorFrame} (`);
        });
      if (isSubclassConstructorAssignment && value && typeof value === 'object') {
        canInitializeState = false;
        Object.assign(mergedState, value);
        onKeysChanged();
        return;
      }
      throw new AvenxError(AvenxErrorCodes.STATE_DIRECT_REASSIGNMENT);
    },
  };

  Promise.resolve().then(() => {
    canInitializeState = false;
  });

  return { stateHandler, reactiveState, stateDescriptor };
}

/**
 * Compiles/binds component methods and attaches non-shadowing actions and hooks.
 * @param {object} reactiveState - Component reactive state proxy.
 * @param {object} mergedMethods - Merged methods map.
 * @param {object} evaluator - DynamicEvaluator instance.
 * @param {object} scope - ComponentScope instance.
 * @param {string} ownerName - Component constructor name.
 * @param {Set<string>} contracts - Declared contracts.
 * @param {object|undefined} compiledActions - Static `__axActions` table.
 * @param {object|null} atomicActions - Atomic action metadata.
 * @param {Array<string>} reservedMethodKeys - Reserved instance method names.
 * @param {Array<string>} lifecycleHookKeys - Lifecycle hook names.
 * @param {Function} getResources
 * @param {Function} getLogContext
 * @param {Function} isDefaultHook
 * @param {Function} hasInstanceProp
 * @param {Function} setInstanceProp
 * @returns {object} Executable `#methods` map.
 */
export function initComponentMethods(
  reactiveState,
  mergedMethods,
  evaluator,
  scope,
  ownerName,
  contracts,
  compiledActions,
  atomicActions,
  reservedMethodKeys,
  lifecycleHookKeys,
  getResources,
  getLogContext,
  isDefaultHook,
  hasInstanceProp,
  setInstanceProp,
) {
  const actionThis = new Proxy(reactiveState, {
    get: (target, key, receiver) => {
      if (key === 'state') {
        return reactiveState;
      }
      if (key === '$resources') {
        return getResources();
      }
      return Reflect.get(target, key, receiver);
    },
    set: (target, key, value, receiver) => {
      if (key === 'state') {
        throw new AvenxError(AvenxErrorCodes.STATE_DIRECT_REASSIGNMENT);
      }
      return Reflect.set(target, key, value, receiver);
    },
  });

  const methodsMap = evaluator.createMethodMap(
    mergedMethods,
    (executableMethods) => createScope(scope, executableMethods),
    () => actionThis,
    {
      owner: ownerName,
      kind: 'action',
      contracts: Array.from(contracts),
      compiled: compiledActions,
      ...(atomicActions ? { atomic: atomicActions } : {}),
    },
  );

  const diagnosticName =
    ownerName && ownerName !== 'AvenxComponent' && ownerName !== 'Object' ? ownerName : 'Component';
  for (const [name, fn] of Object.entries(methodsMap)) {
    if (reservedMethodKeys.includes(name)) {
      logger.warn(
        formatMessage(AvenxErrorCodes.COMPONENT_METHOD_RESERVED_KEY_COLLISION, name, diagnosticName),
        getLogContext(),
      );
    }
    // SFC transition actions replace the base class's empty hooks, while
    // explicit subclass implementations retain their existing precedence.
    const replaceHook = lifecycleHookKeys.includes(name) && isDefaultHook(name);
    if (replaceHook || !hasInstanceProp(name)) {
      setInstanceProp(name, fn);
    }
  }

  return methodsMap;
}

/**
 * Instantiates reactive `<resource>` entries and defines their instance getters.
 * @param {object} resources - Declared resources map.
 * @param {object} evaluator - DynamicEvaluator instance.
 * @param {object} scope - ComponentScope instance.
 * @param {object} methods - Executable `#methods` map.
 * @param {string} ownerName - Component constructor name.
 * @param {Set<string>} contracts - Declared contracts.
 * @param {object|undefined} compiledResources - Static `__axResources` table.
 * @param {Function} getState - Returns `this.state`.
 * @param {object} instance - Component reference forwarded only to `new Resource(...)`.
 * @param {object|undefined} existingPublicResources - Existing `$resources` object if already set.
 * @param {Function} defineResourceGetter - Defines a getter property on the component instance.
 * @returns {{ resourcesMap: Record<string, Resource>, publicResources: Record<string, Resource> }}
 */
export function initComponentResources(
  resources,
  evaluator,
  scope,
  methods,
  ownerName,
  contracts,
  compiledResources,
  getState,
  instance,
  existingPublicResources,
  defineResourceGetter,
) {
  const activeResources = typeof resources === 'object' && resources !== null ? resources : {};
  const resourcesMap = {};
  const publicResources = existingPublicResources || {};

  for (const [name, resDef] of Object.entries(activeResources)) {
    const handler = typeof resDef === 'object' && resDef !== null ? resDef.handler : resDef;
    const pollInterval = typeof resDef === 'object' && resDef !== null ? resDef.pollInterval : 0;
    const retry = typeof resDef === 'object' && resDef !== null ? resDef.retry : null;
    let handlerFn = typeof handler === 'function' ? handler : null;
    if (!handlerFn) {
      const isCompiled = compiledResources && Object.prototype.hasOwnProperty.call(compiledResources, name);
      const cleanHandler = isCompiled || /^\s*return\b/.test(handler) ? handler : `return ${handler}`;
      handlerFn = evaluator.createMethodMap(
        { [name]: cleanHandler },
        () =>
          deriveScope(createScope(scope, methods), {
            setTimeout: typeof setTimeout !== 'undefined' ? setTimeout : undefined,
            clearTimeout: typeof clearTimeout !== 'undefined' ? clearTimeout : undefined,
            setInterval: typeof setInterval !== 'undefined' ? setInterval : undefined,
            clearInterval: typeof clearInterval !== 'undefined' ? clearInterval : undefined,
            fetch: typeof fetch !== 'undefined' ? fetch : undefined,
            Promise: typeof Promise !== 'undefined' ? Promise : undefined,
          }),
        getState,
        {
          owner: ownerName,
          kind: 'resource',
          contracts: Array.from(contracts),
          compiled: compiledResources,
        },
      )[name];
    }
    const resInstance = new Resource(name, handlerFn, instance, { pollInterval, retry });
    resourcesMap[name] = resInstance;
    publicResources[name] = resInstance;
    defineResourceGetter(name, () => resourcesMap[name].read());
  }

  return { resourcesMap, publicResources };
}

/**
 * Registers declarative `watch` entries from mixins, `initialState`, and `options`.
 * @param {Array<object>} globalMixins - Registered global mixins.
 * @param {object} initialState - Component initial state argument.
 * @param {object} options - Component options argument.
 * @param {Function} registerWatch - Registers a watcher via `$watch(key, fn, opts)`.
 * @param {Function} getMethod - Resolves a string handler name on the component.
 */
export function initDeclarativeWatchers(globalMixins, initialState, options, registerWatch, getMethod) {
  const mergedWatch = {};
  for (const mixin of globalMixins) {
    if (mixin.watch && typeof mixin.watch === 'object') {
      Object.assign(mergedWatch, mixin.watch);
    }
  }

  const optionWatch =
    (initialState && typeof initialState === 'object' && initialState.watch && typeof initialState.watch === 'object'
      ? initialState.watch
      : null) ||
    (options && typeof options === 'object' && options.watch && typeof options.watch === 'object'
      ? options.watch
      : null);

  if (optionWatch) {
    Object.assign(mergedWatch, optionWatch);
  }

  for (const [key, handler] of Object.entries(mergedWatch)) {
    if (typeof handler === 'function') {
      registerWatch(key, handler);
    } else if (typeof handler === 'object' && handler !== null && typeof handler.handler === 'function') {
      const { handler: fn, ...watchOpts } = handler;
      registerWatch(key, fn, watchOpts);
    } else if (typeof handler === 'string') {
      const methodFn = getMethod(handler);
      if (typeof methodFn === 'function') {
        registerWatch(key, methodFn);
      }
    }
  }
}

/**
 * Installs a development-only prototype proxy warning on non-reactive property assignments.
 * @param {object} target - Component instance whose prototype is wrapped.
 * @param {Function} getLogContext - Returns `$logContext`.
 */
export function installNonReactiveAssignmentGuard(target, getLogContext) {
  if (typeof process === 'undefined' || !process.env || process.env.NODE_ENV === 'production') {
    return;
  }

  let initialized = false;
  const originalProto = Object.getPrototypeOf(target);
  const protoProxy = new Proxy(originalProto, {
    getPrototypeOf(protoTarget) {
      return protoTarget;
    },
    set(protoTarget, key, value, receiver) {
      if (
        initialized &&
        typeof key === 'string' &&
        !key.startsWith('$') &&
        !key.startsWith('_') &&
        key !== 'renderWatcher'
      ) {
        const hasKey = key in receiver;
        if (!hasKey) {
          const compName = receiver.constructor?.name || 'Component';
          logger.warn(
            formatMessage(AvenxErrorCodes.COMPONENT_NON_REACTIVE_ASSIGNMENT, key, compName),
            getLogContext() || { componentName: compName },
          );
        }
      }
      return Reflect.set(protoTarget, key, value, receiver);
    },
  });
  Object.setPrototypeOf(target, protoProxy);

  Promise.resolve().then(() => {
    initialized = true;
  });
}
