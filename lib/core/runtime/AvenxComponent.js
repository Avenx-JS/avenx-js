import {
  createDeadlockManager,
  tripDeadlockBoundary,
  resetDeadlockBoundary,
  findErrorAncestor,
  reportComponentError,
  suspendRendering,
  handleComponentError,
  renderWithBoundaries,
  consumeBoundarySource,
  collectErrorCapturedHooks,
} from './component/errorReporting.js';
import { SuspenseTiming } from './component/suspenseTiming.js';
import { getDeadlockBinding } from '../renderer/deadlockManager.js';
import {
  findAncestorProviding,
  providerHasKey,
  readProvidedValue,
  normalizeInjectMap,
  parseInjectEntry,
} from './component/provideInject.js';
import {
  validateFormElements,
  programHasValidation,
  validateEventTarget,
  dropInteraction,
  setFormSubmitted,
  resetValidationState,
} from './component/formValidation.js';
import { validateField, dropChecks, checksIdle } from './component/asyncValidation.js';
import { isUnconditional, shouldSkipUpdate } from './component/updateRelevance.js';
import { emitEvent } from './component/emit.js';
import {
  applyComponentProps,
  logSkippedUpdate,
  queueFallbackRetry,
  recordUpdateCause,
  runStringUpdate,
  updateStringComponent,
} from './component/updateScheduling.js';
import { TemplateRefs } from './component/refs.js';
import {
  slotContents,
  groupSlotChildren,
  getDefaultSlotChildren,
  fillSlots,
  renderScopedSlot,
  updateSlotContent,
} from './component/slots.js';
import { takeSlotContent, unmountInside } from './component/remount.js';
import {
  createScope,
  buildScope,
  resolveTemplateExpression,
  evaluate,
  evaluateProgram,
  runProgramStatement,
  runEventHandler,
  getScopeValue,
  computedKeys,
  resourceNames,
  readResource,
} from './component/scope.js';
import {
  triggerLifecycle,
  setMountTarget,
  beforeMount,
  afterMount,
  unmountComponent,
  performTeardown,
  mountComponent,
} from './component/mountLifecycle.js';
import {
  resolveComponentOptions,
  mergeComponentMixins,
  createComponentState,
  initComponentMethods,
  initComponentResources,
  initDeclarativeWatchers,
  installNonReactiveAssignmentGuard,
} from './component/construct.js';
import { extendComponent } from './component/extend.js';
import { createProgramInstance, mountProgramFragment } from './component/renderProgram.js';
import { ComputedRegistry } from '../reactive/createComputed.js';

import { EventBinder } from '../events/bindEvents.js';
import { EventExecutor } from '../events/eventExecutor.js';
import { DynamicEvaluator } from '../security/evaluator.js';
import { LifecycleManager } from './lifecycle.js';
import { LIFECYCLE_HOOK_KEYS } from './lifecycleHooks.js';
import { ComponentScope } from './ComponentScope.js';
import { AvenxError, AvenxErrorCodes, formatMessage } from './AvenxError.js';
import { logger } from './AvenxLogger.js';
import { queueJob, queueFlushCallback, nextTick as schedulerNextTick } from '../reactive/scheduler.js';
import { hasPortalComponentHost } from '../renderer/portalTarget.js';
import { OpKind } from '../../compiler/render/program.js';

import { AvenxWatcher, isDebugReactivityEnabled, getPropertyPath, depMap } from '../reactive/watcher.js';
import { DisposalScope } from '../reactive/scope.js';
import { ProxyHandlerFactory, RAW_SYMBOL, toRaw } from '../reactive/proxyHandler.js';
import { profile } from '../utils/profiler.js';
import { serializeSafe } from '../tooling/inspect.js';
import { requireStringRenderer, hasStringRenderer } from '../renderer/stringRenderer.js';
import { requireRouter } from './routerCapability.js';

/**
 * Method names that collide with a real AvenxComponent instance method.
 *
 * An action or method with one of these names shadows framework machinery --
 * `update` is the render method, `destroy` tears the component down -- so it is
 * a genuine mistake and warns (AVX_W26).
 * @type {string[]}
 */
export const RESERVED_INSTANCE_METHOD_KEYS = ['mount', 'unmount', 'update', 'destroy', 'scheduleUpdate'];

/**
 * Lifecycle hook names.
 *
 * These are the documented, supported way to define a hook: an
 * `<action name="onMount">` is looked up by {@link AvenxComponent#triggerLifecycle}
 * and run at the right moment. They are meant to be declared, so they do not
 * warn -- unlike a collision with a reserved instance method.
 * @type {string[]}
 */
export { LIFECYCLE_HOOK_KEYS } from './lifecycleHooks.js';

/**
 * Every name the runtime treats specially: reserved instance methods and
 * lifecycle hooks. Retained for callers that need the full set; the collision
 * warning uses {@link RESERVED_INSTANCE_METHOD_KEYS} alone.
 * @type {string[]}
 */
export const RESERVED_INSTANCE_KEYS = [...RESERVED_INSTANCE_METHOD_KEYS, ...LIFECYCLE_HOOK_KEYS];

const globalMixins = [];
let componentUid = 0;

let componentInstanceCounter = 0;

/**
 * Base class for all Avenx components.
 * Manages state, reactivity, rendering, and lifecycle.
 */
export class AvenxComponent {
  /** @type {Element|null} */
  #element = null;

  /** @type {string} */
  #template = '';
  #pendingPromises = new WeakSet();
  /** @type {SuspenseTiming|null} */
  #suspenseTimingInstance = null;

  /** @type {object} */
  #methods = {};

  /** @type {object} */
  #bridges = {};

  /**
   * Values the component's module imported, keyed by their local name.
   *
   * Template expressions and action bodies are evaluated against a declared
   * scope rather than by the JavaScript engine, so a module-level `import` is
   * not visible to them by default. Before the bundler that was moot -- the
   * compiler deleted every non-runtime import, so there was nothing to see.
   * Now that an import resolves and ships, it has to be reachable from the code
   * that asked for it, or the import is decoration.
   *
   * They sit at the bottom of the scope, below bridges, so nothing imported can
   * shadow a `<state>` key, a computed value, an action or a bridge.
   * @type {object}
   */
  #imports = {};

  /**
   * Whether {@link AvenxComponent##imports} holds anything.
   *
   * Kept as a flag so building a scope costs no property enumeration, and so a
   * component that imports nothing gets exactly the layers it had before.
   * @type {boolean}
   */
  #hasImports = false;

  /** @type {ComputedRegistry} */
  #computed;

  /**
   * Set of root state identifiers referenced by the template.
   * null indicates constructs defeating static analysis, forcing unconditional updates.
   * @type {Set<string>|null}
   */
  #templateDeps = null;

  /** @type {TemplateRenderer|null} */
  #rendererInstance = null;

  /** @type {DomPatcher|null} */
  #patcherInstance = null;

  /** @type {ListManager|null} */
  #listManagerInstance = null;

  /** @type {DeferManager|null} */
  #deferManagerInstance = null;

  /** @type {object|null} */
  #portalManagerInstance = null;

  /** @type {Set<Element>} */
  #portalRoots = new Set();

  /** @type {DeadlockManager|null} */
  #deadlockManagerInstance = null;

  /** @type {EventBinder} */
  #eventBinder;

  /** @type {EventExecutor} */
  #eventExecutor;

  /** @type {Set<string>} Field names owned by the last automatic validation pass. */
  #formFields = new Set();

  /** @type {Set<string>} Invalid fields already pruned during this flush. */
  #prunedFields = new Set();

  /** @type {DynamicEvaluator} */
  #evaluator;

  /** @type {LifecycleManager} */
  #lifecycle;

  /** @type {boolean} */
  #isMounted = false;

  /** @type {boolean} */
  #isUpdating = false;

  /** @type {Set<string>} */
  #evaluating = new Set();

  /**
   * Whether a render has completed, and therefore whether the render watcher's
   * dependency set can be trusted to say what this component observes.
   * @type {boolean}
   */
  #hasRenderedOnce = false;

  /** @type {object | null} */
  #transcludedGroups = null;

  /** @type {boolean} */
  #updateQueued = false;

  /**
   * The names this component's state layer binds, cached.
   *
   * Invalidated by the state proxy whenever a root key is added or removed.
   * Null means "not computed yet".
   * @type {string[]|null}
   */
  #scope = new ComponentScope(this);

  /**
   * The compiled render program, when the compiler produced one.
   *
   * Its presence is what selects the fine-grained renderer. A component whose
   * template contains something the program runtime does not implement has no
   * program and renders through the string path, unchanged.
   * @type {object|null}
   */
  #program = null;

  /**
   * This component's mounted copy of the program.
   * @type {TemplateInstance|null}
   */
  #templateInstance = null;

  /**
   * Why the compiled skeleton could not be prepared, when it could not: the
   * failure reason the compiled template recorded ('no-dom' or
   * 'marker-mismatch'). Carried into the string-renderer lookup so a fallback
   * forced by an environment with no usable DOM reports AVX_R37 -- the
   * environment -- rather than AVX_R34's mislinked bundle.
   * @type {string|null}
   */
  #skeletonFailure = null;

  /**
   * Set once the post-render notification is queued for this flush, so a
   * component with 500 bindings fires `onUpdate` once rather than 500 times.
   * @type {boolean}
   */
  #postRenderQueued = false;

  /**
   * Set once `onBeforeUpdate` has fired for the flush in progress. Cleared when
   * that flush's post-render notification runs.
   * @type {boolean}
   */
  #beforeRenderFired = false;

  /**
   * Compiled boundary bindings currently displaying their fallback UI.
   * Empty on normal updates so reactive writes pay zero overhead.
   * @type {Set<object>}
   */
  #activeFallbackBoundaries = new Set();

  /** @type {boolean} */
  #fallbackRetryQueued = false;

  /** @type {boolean} */
  #hasValidation = false;

  /** @type {boolean} */
  #validateQueued = false;

  /** @type {Function} */
  #validateJob = () => {
    this.#validateQueued = false;
    if (this.#isUnmounted || !this.#element) return;
    this.#validateForm();
  };

  /** @type {Function} */
  #updateJob = () => {
    this.#updateQueued = false;
    this.update();
  };

  /** @type {boolean} */
  #isUnmounting = false;

  /** @type {Promise<void>|null} */
  #unmountPromise = null;

  /** @type {boolean} */
  #isUnmounted = false;

  /** @type {TemplateRefs} */
  #refs = new TemplateRefs();

  /** @type {boolean} */
  #isBeforeMounting = false;

  /** @type {Object<string, object>} */
  #resources = {};

  /** @type {Set<string>} */
  #contracts = new Set();

  /**
   * @param {object} [initialState] - The initial state of the component.
   * @param {object} [computed] - Computed properties definitions.
   * @param {object} [bridges] - External bridges accessible to the component.
   * @param {string} [template] - The HTML template string.
   * @param {object} [methods] - Component methods.
   * @param {object} [props] - Component properties.
   * @param {object} [styles] - Component CSS variables.
   * @param {object} [resources] - Reactive resources.
   * @param {object} [options] - Component options and compiler contracts.
   */
  constructor(
    initialState = {},
    computed = {},
    bridges = {},
    template = '',
    methods = {},
    props = {},
    styles = {},
    resources = {},
    options = {},
  ) {
    this.uid = componentUid++;
    this.#updateJob.id = this.uid;
    this.#updateJob.component = this;
    this.#validateJob.id = this.uid + 0.5;
    this.#validateJob.component = this;
    Object.defineProperty(this.#validateJob, 'name', {
      value: `${this.constructor.name}#validate`,
      configurable: true,
    });
    this.$parent = null;
    this.$id = `comp-${++componentInstanceCounter}`;

    const parsed = resolveComponentOptions(options, template);
    this.#contracts = parsed.contracts;
    this.options = parsed.optionsObject;
    this.#templateDeps = parsed.templateDeps;
    this.#imports = parsed.imports;
    this.#hasImports = parsed.hasImports;
    this.#program = parsed.program;
    this.#hasValidation = programHasValidation(this.#program);
    this.#template = parsed.processedTemplate;
    this.#bridges = this.#contracts.has('isolated') ? {} : bridges;

    const merged = mergeComponentMixins(
      globalMixins,
      { initialState, computed, methods, props, styles },
      LIFECYCLE_HOOK_KEYS,
      (fn) => fn.call(this),
      (fn) => fn.bind(this),
      (key) => key in this,
      (key, val) => {
        this[key] = val;
      },
    );
    if (this.#hasValidation && !Object.prototype.hasOwnProperty.call(merged.mergedState, '$validation')) {
      // Reserve the `$validation` key on the state layer before bindings evaluate
      // so bare `$validation` reads track `state.$validation` on the first pass
      // without flashing `isValid: true` before initial validation runs.
      merged.mergedState.$validation = undefined;
    }
    this._mixinProps = merged.mixinProps;
    this.#computed = new ComputedRegistry(merged.mergedComputed);
    this.#eventBinder = new EventBinder();
    this.#evaluator = new DynamicEvaluator({
      expressions: this.constructor.__axExprs,
      statements: this.constructor.__axStmts,
      indexedExpressions: this.constructor.__axProgramExprs,
      indexedStatements: this.constructor.__axProgramStmts,
    });
    this.#lifecycle = new LifecycleManager();
    this._watchers = [];
    this._scope = new DisposalScope(this.constructor.name);

    const reactiveState = this.#initStateAndProxies(
      merged,
      new.target !== AvenxComponent,
      new.target?.name || '<anonymous>',
    );
    this.#initActionsAndResources(parsed, merged, initialState, resources, options, reactiveState);
  }

  /**
   * Initializes reactive state, props, and styles proxies.
   * @param {object} merged - Merged mixin/component definitions.
   * @param {boolean} isSubclass - True when instantiated from a subclass constructor.
   * @param {string} subclassName - Subclass constructor name.
   * @returns {object} The reactive state proxy.
   * @private
   */
  #initStateAndProxies(merged, isSubclass, subclassName) {
    const { stateHandler, reactiveState, stateDescriptor } = createComponentState(
      merged.mergedState,
      isSubclass,
      subclassName,
      this.#computed,
      this.#evaluator,
      this.#scope,
      this.#evaluating,
      this.#contracts,
      this.constructor.name,
      this,
      () => this.#methods,
      () =>
        this.#activeFallbackBoundaries.size === 0 &&
        !isUnconditional(this.#contracts, this.options, this.#templateDeps) &&
        this.#hasRenderedOnce,
      (key, target) => this.scheduleUpdate(key, target),
      () => this.#scope.invalidateKeys(),
      () => this.$logContext,
      (fn) => fn.call(this),
    );
    this._stateHandler = stateHandler;
    Object.defineProperty(this, 'state', stateDescriptor);
    this._propsHandler = new ProxyHandlerFactory({ onChange: () => this.scheduleUpdate() });
    this.props = new Proxy(merged.mergedProps, this._propsHandler.create());
    this._stylesHandler = new ProxyHandlerFactory({ onChange: () => this.scheduleUpdate() });
    this.styles = new Proxy(merged.mergedStyles, this._stylesHandler.create());
    return reactiveState;
  }

  /**
   * Initializes actions, resources, declarative watchers, event executor, and dev guard.
   * @param {object} parsed - Parsed component options.
   * @param {object} merged - Merged mixin/component definitions.
   * @param {object} initialState - Raw initial state argument.
   * @param {object} resources - Component resources definition.
   * @param {object} options - Raw options argument.
   * @param {object} reactiveState - Reactive state proxy.
   * @private
   */
  #initActionsAndResources(parsed, merged, initialState, resources, options, reactiveState) {
    this.#methods = initComponentMethods(
      reactiveState,
      merged.mergedMethods,
      this.#evaluator,
      this.#scope,
      this.constructor.name,
      this.#contracts,
      this.constructor.__axActions,
      parsed.atomicActions,
      RESERVED_INSTANCE_METHOD_KEYS,
      LIFECYCLE_HOOK_KEYS,
      () => this.$resources,
      () => this.$logContext,
      (name) => this[name] === AvenxComponent.prototype[name],
      (name) => name in this,
      (name, fn) => {
        this[name] = fn;
      },
    );
    const resSetup = initComponentResources(
      resources,
      this.#evaluator,
      this.#scope,
      this.#methods,
      this.constructor.name,
      this.#contracts,
      this.constructor.__axResources,
      () => this.state,
      this,
      this.$resources,
      (name, getter) => Object.defineProperty(this, name, { get: getter, enumerable: true, configurable: true }),
    );
    this.#resources = resSetup.resourcesMap;
    this.$resources = resSetup.publicResources;
    initDeclarativeWatchers(
      globalMixins,
      initialState,
      options,
      (k, fn, o) => this.$watch(k, fn, o),
      (n) => this[n],
    );
    this._isFirstRender = true;
    this.#eventExecutor = new EventExecutor((source, event, slotScope) =>
      runEventHandler(this, {
        evaluator: this.#evaluator,
        scope: this.#scope,
        methods: this.#methods,
        disposalScope: this._scope,
        source,
        event,
        slotScope,
        reportError: (err, orig, msg) => this.#reportError(err, orig, msg),
      }),
    );
    this.#eventExecutor.validate = (el, eventName) => validateField(this, el, eventName === 'change', eventName);
    installNonReactiveAssignmentGuard(this, () => this.$logContext);
  }

  /**
   * Evaluates validation rules for an element and updates this.state.$validation.
   * @param {Element} el - The element to validate.
   * @param {boolean} [start] - Internal: whether asynchronous rules may start a check.
   * @returns {string[]} Validation errors for the field.
   */
  $validateElement(el, start = false) {
    return validateField(this, el, start);
  }

  /**
   * Validates every field, marks the form submitted, starts the asynchronous
   * rules that have no answer for the current value and waits for them.
   * @returns {Promise<boolean>} Whether the form is valid. False when the component was unmounted meanwhile.
   */
  async $validate() {
    if (this.#isUnmounted) return false;
    setFormSubmitted(this, true);
    // A state write made just before reaches the controls first.
    await this.$nextTick();
    if (this.#isUnmounted) return false;
    this.#validateForm(true);
    await checksIdle(this);
    await this.$nextTick();
    if (this.#isUnmounted) return false;
    this.#validateForm();
    return this.state.$validation?.isValid !== false;
  }

  /**
   * Clears `touched`, `dirty`, and `submitted` flags and re-baselines every
   * validated field to its current control value.
   */
  $resetValidation() {
    if (this.#isUnmounted) return;
    resetValidationState(this, () => this.#validateForm());
  }

  /**
   * Reconcile automatic validation after the component has patched its controls.
   * @param {boolean} [start] - Whether asynchronous rules may start a check.
   */
  #validateForm(start = false) {
    const pruned = this.#prunedFields;
    const firstRemoval = !pruned.size;
    const previous = this.#formFields;
    this.#formFields = validateFormElements(
      this.$element, (el) => this.$validateElement(el, start), this.state, previous, pruned,
    );
    dropChecks(this, previous, this.#formFields);
    dropInteraction(this, previous, this.#formFields);
    if (firstRemoval && pruned.size) queueFlushCallback(() => pruned.clear());
  }

  /**
   * Queues one validation reconciliation pass after this component's fine-grained
   * binding jobs drain in the current flush, before flush callbacks (`$nextTick`) run.
   * @private
   */
  #scheduleProgramValidation() {
    if (!this.#hasValidation || this.#validateQueued || this.#isUnmounted) return;
    this.#validateQueued = true;
    queueJob(this.#validateJob);
  }

  /**
   * Programmatically registers a watcher on a reactive expression/function.
   * @param {Function} getter - Evaluation function returning the value to watch.
   * @param {Function} callback - Triggered when the value changes.
   * @param {object} [options] - Config options.
   * @returns {AvenxWatcher}
   */
  watch(getter, callback, options = {}) {
    const watcher = new AvenxWatcher(getter, callback, { ...options, component: this });
    if (this.#isUnmounted) {
      watcher.teardown();
      return watcher;
    }
    this._watchers.push(watcher);
    return watcher;
  }

  /**
   * Trips a named deadlock boundary inside this component's DOM tree, rendering its fallback template.
   * @param {string|null} [boundaryName] - Name of the deadlock boundary (or null for first boundary).
   * @param {Error|object} [error] - Error context to pass to fallback template.
   */
  $tripDeadlockBoundary(boundaryName = null, error = {}) {
    tripDeadlockBoundary(
      this.#element,
      boundaryName,
      error,
      () => this.#deadlockManager,
      () => createScope(this.#scope, this.#methods),
    );
  }

  /**
   * Trips a specific deadlock boundary container element inside this component.
   * @param {Element} container - The deadlock boundary element.
   * @param {Error|object} [error] - Error context to pass to fallback template.
   */
  __tripBoundaryElement(container, error = {}) {
    if (!container) return;
    const compiled = getDeadlockBinding(container);
    if (compiled) {
      compiled.trip(error);
      return;
    }
    this.#deadlockManager.trip(container, error, createScope(this.#scope, this.#methods));
  }

  /**
   * Forwards an unhandled or propagated error to component error handling.
   * @param {Error} error
   * @param {Element|null} [sourceElement]
   */
  __handleError(error, sourceElement = null) {
    this.#handleComponentError(error, sourceElement);
  }

  /**
   * Resets a named deadlock boundary inside this component's DOM tree.
   * @param {string|null} [boundaryName]
   */
  $resetDeadlockBoundary(boundaryName = null) {
    resetDeadlockBoundary(this.#element, boundaryName, () => this.#deadlockManager);
  }

  /**
   * Returns component context metadata for diagnostic logging.
   * @returns {{ componentName: string, fileName: string|null, component: AvenxComponent }}
   */
  get $logContext() {
    return {
      componentName:
        this.constructor && this.constructor.name !== 'AvenxComponent' && this.constructor.name !== 'Object'
          ? this.constructor.name
          : this.name || 'Component',
      fileName: this.__filename || (this.options && this.options.__filename) || null,
      component: this,
      exprLocations:
        (this.options && this.options.exprLocations) ||
        (this.constructor && this.constructor.__axExprLocations) ||
        null,
      template:
        this.#template ||
        (this.constructor && this.constructor.__template) ||
        (this.constructor && this.constructor.__source) ||
        null,
      source: (this.constructor && this.constructor.__source) || this.#template || null,
    };
  }

  /**
   * Whether the component is currently mounted in the DOM.
   * @returns {boolean}
   */
  get $isMounted() {
    return this.#isMounted;
  }

  /**
   * Whether the component has been unmounted.
   * @returns {boolean}
   */
  get $isUnmounted() {
    return this.#isUnmounted;
  }

  /**
   * Getter for the component's root element.
   * @returns {Element|null}
   */
  get $element() {
    return this.#element;
  }

  /**
   * Alias for $element — the component's root DOM element.
   * Returns null before mount and after unmount.
   * @returns {Element|null}
   */
  get el() {
    return this.$element;
  }

  /**
   * Getter for component reference elements marked with data-ax-ref.
   * Lazily resolves references if marked dirty.
   * @returns {Record<string, Element>}
   */
  get $refs() {
    return this.#refs.resolve(this.#element);
  }

  /**
   * Slot helpers for checking whether the parent provided content for a slot.
   * Available after mount target setup populates `#transcludedGroups`.
   * @returns {object}
   */
  get $slots() {
    return slotContents(this.#transcludedGroups);
  }

  /**
   * Returns a diagnostic snapshot of the component for runtime debugging.
   * Props and state are sanitized clones (safe to log, serialize, or diff);
   * `element` is intentionally the live root element so it stays inspectable
   * in browser devtools. Computed properties are listed by key only, so
   * inspecting never evaluates them.
   * @returns {{ componentName: string, props: object, state: object, computed: string[], slots: string[], element: Element|null }}
   */
  $inspect() {
    const groups = this.#transcludedGroups;
    const slots = [
      ...(Array.isArray(groups?.default) && groups.default.length > 0 ? ['default'] : []),
      ...Object.keys(groups?.named || {}),
    ];

    // Serialize the raw targets: enumerating the reactive proxies would
    // evaluate computed properties as a side effect.
    return {
      componentName: this.$logContext.componentName,
      props: serializeSafe(toRaw(this.props)),
      state: serializeSafe(toRaw(this.state)),
      computed: this.#computed.keys(),
      slots,
      element: this.$element,
    };
  }

  /**
   * KeepAlive invalidation API for clearing cached components.
   * @returns {object}
   */
  get $keepAlive() {
    return {
      clear: (componentName) => {
        if (this.$app && typeof this.$app.clearKeepAliveCache === 'function') {
          return this.$app.clearKeepAliveCache(componentName);
        }
        return false;
      },
    };
  }

  /**
   * Helper method to clear cached KeepAlive component instances.
   * @param {string} [pageName] - Optional component or page name to clear from cache.
   * @returns {boolean} True if cache entries were evicted, false otherwise.
   */
  clearKeepAliveCache(pageName) {
    if (this.$app && typeof this.$app.clearKeepAliveCache === 'function') {
      return this.$app.clearKeepAliveCache(pageName);
    }
    return false;
  }

  /**
   * Emits a custom event up to parent components with unified bubble options.
   * @param {string} eventName - Name of the event to emit.
   * @param {object} [detail] - Event details payload.
   * @param {object} [options] - Optional custom event options.
   */
  emit(eventName, detail = {}, options = {}) {
    emitEvent(() => this.$element, eventName, detail, options);
  }

  /**
   * Emits a custom event to the parent component.
   * @param {string} eventName - Name of the event to emit.
   * @param {object} [detail] - Event details.
   */
  $emit(eventName, detail = {}) {
    this.emit(eventName, detail, { composed: true });
  }

  /**
   * Reactively listens to changes in specific state values or getters.
   * @param {string|Function|Array<string|Function>} source - State property key string, getter function, or array of sources.
   * @param {Function} callback - Triggered when the value changes.
   * @param {object} [options] - Config options.
   * @param {boolean} [options.immediate] - Run callback immediately on watcher creation.
   * @param {boolean} [options.deep] - Deeply watch nested properties.
   * @param {'pre'|'post'|'sync'} [options.flush] - Execution timing relative to DOM patches (defaults to `'pre'`).
   * @returns {AvenxWatcher}
   */
  $watch(source, callback, options = {}) {
    const resolveSource = (src) => {
      if (typeof src === 'string') {
        return () => {
          const segments = src.split('.');
          let val = this.state;
          for (const seg of segments) {
            if (val === null || val === undefined) return undefined;
            val = val[seg];
          }
          return val;
        };
      } else if (typeof src === 'function') {
        return () => src.call(this);
      } else {
        throw new Error('source element must be a string or a function');
      }
    };

    let getter;
    if (Array.isArray(source)) {
      getter = source.map((src) => resolveSource(src));
    } else if (typeof source === 'string' || typeof source === 'function') {
      getter = resolveSource(source);
    } else {
      throw new Error('source must be a string, function, or array of sources');
    }

    const watcher = new AvenxWatcher(getter, callback, { ...options, component: this });
    if (this.#isUnmounted) {
      watcher.teardown();
      return watcher;
    }
    this._watchers.push(watcher);
    return watcher;
  }

  /**
   * Reactively runs an immediate effect hook that automatically tracks dependencies and re-runs on state mutation.
   * Automatically registers the watcher in this._watchers and tears it down when the component unmounts.
   * @param {Function} effect - Effect function to run immediately and track.
   * @param {object} [options] - Config options.
   * @param {'pre'|'post'|'sync'} [options.flush] - Execution timing relative to DOM patches (defaults to `'pre'`).
   * @returns {Function} Stop handle function () => watcher.teardown().
   */
  $watchEffect(effect, options = {}) {
    if (typeof effect !== 'function') {
      throw new Error('effect must be a function');
    }
    const getter = () => effect.call(this);
    const watcher = new AvenxWatcher(getter, null, options);
    if (this.#isUnmounted) {
      watcher.teardown();
      const stop = () => watcher.teardown();
      stop.watcher = watcher;
      return stop;
    }
    this._watchers.push(watcher);
    const stop = () => {
      watcher.teardown();
      const idx = this._watchers.indexOf(watcher);
      if (idx !== -1) {
        this._watchers.splice(idx, 1);
      }
    };
    stop.watcher = watcher;
    return stop;
  }

  /**
   * The names the component's computed values bind.
   *
   * Read by {@link ComponentScope}; a component's computed registry is private
   * and the scope has no business reaching into it.
   * @returns {string[]} Computed names.
   */
  __computedKeys() {
    return computedKeys(this.#computed);
  }

  /**
   * The component's executable actions.
   * @returns {object} The action map.
   */
  __methods() {
    return this.#methods;
  }

  /**
   * Whether the component declared the `isolated` contract.
   * @returns {boolean} True when bridges are kept out of scope.
   */
  __isIsolated() {
    return this.#contracts.has('isolated');
  }

  /**
   * The bridges this component can see.
   * @returns {object} Bridges by name.
   */
  __bridgeValues() {
    return this.#bridges;
  }

  /**
   * Whether the component's module bound any imports.
   * @returns {boolean} True when there are imports in scope.
   */
  __hasImports() {
    return this.#hasImports;
  }

  /**
   * The values the component's module imported.
   * @returns {object} Imported values by local name.
   */
  __importValues() {
    return this.#imports;
  }

  /**
   * The names of the component's declared resources.
   * @returns {string[]} Resource names.
   */
  __resourceNames() {
    return resourceNames(this.#resources);
  }

  /**
   * Reads a resource, suspending if it is still in flight.
   * @param {string} name - The resource name.
   * @returns {any} The resource's value.
   */
  __readResource(name) {
    return readResource(this.#resources, name);
  }

  /**
   * The compiled template this component renders.
   *
   * An internal seam, in the same family as `__setMountTarget`. Benchmarks and
   * renderer tests need the exact string the compiler produced, and reaching it
   * by recompiling the source would measure a reconstruction rather than what
   * the component actually holds.
   * @returns {string} The template source.
   */
  __getTemplate() {
    return this.#template;
  }

  /**
   * Evaluates one template expression against this component's scope.
   *
   * Exposed for renderer benchmarks and tests, which need to price expression
   * evaluation on its own rather than inferring it from a whole update.
   * @param {string} expression - The expression source.
   * @param {object} [extraScope] - Additional scope bindings.
   * @returns {any} The value.
   */
  __evaluate(expression, extraScope = {}) {
    return evaluate(this.#evaluator, this.#scope, this.#methods, this.state, expression, extraScope);
  }

  /**
   * Builds one evaluation scope, without evaluating anything in it.
   *
   * Scope construction used to happen once per interpolation per render, which
   * made it a hot path nobody could see. It is measurable from here.
   * @returns {object} A fresh scope.
   */
  __buildScope() {
    return buildScope(this.#scope, this.#methods);
  }

  /**
   * Renders the component template with current state.
   * @returns {string} The rendered HTML string.
   */
  render() {
    const enableProfiling = !!(
      this.$app?.enableProfiling ||
      (typeof window !== 'undefined' && window.__avenx_enable_profiling)
    );
    return profile(enableProfiling, this.constructor.name, 'render', () => {
      return renderWithBoundaries(
        this.#template,
        (html) =>
          this.#renderer.render(
            html,
            (expression) =>
              resolveTemplateExpression(this.#evaluator, this.#scope, this.#methods, this.state, expression),
            this.$logContext,
          ),
        (html, extraScope) =>
          this.#renderer.render(
            html,
            (expression) =>
              resolveTemplateExpression(
                this.#evaluator,
                this.#scope,
                this.#methods,
                this.state,
                expression,
                extraScope,
              ),
            this.$logContext,
          ),
        (promise) => this.#scheduleSuspenseUpdate(promise),
        {
          timing: this.#getSuspenseTiming(),
          onUpdateNeeded: () => this.#forceSuspenseUpdate(),
        },
      );
    });
  }

  /**
   * The string renderer and its satellites, built on first use.
   *
   * A component with a render program never touches any of them, and in a
   * compiled application most components have one. Constructing five objects
   * per instance -- one of which allocates a 500-entry LRU cache -- to serve a
   * path that will not run is the kind of cost that is invisible per component
   * and material per page.
   *
   * Exposed as getters under the original names, so every call site reads the
   * same as it did and only the moment of construction moved.
   * @returns {TemplateRenderer} The template renderer.
   */
  get #renderer() {
    if (!this.#rendererInstance) {
      this.#rendererInstance = new (requireStringRenderer(
        this.constructor.name,
        this.#skeletonFailure,
      ).TemplateRenderer)({
        logContext: this.$logContext,
      });
    }
    return this.#rendererInstance;
  }

  /**
   * @returns {DomPatcher} The DOM patcher.
   */
  get #patcher() {
    if (!this.#patcherInstance) {
      this.#patcherInstance = new (requireStringRenderer(this.constructor.name, this.#skeletonFailure).DomPatcher)({
        logContext: this.$logContext,
        component: this,
      });
    }
    return this.#patcherInstance;
  }

  /**
   * @returns {ListManager} The list manager.
   */
  get #listManager() {
    if (!this.#listManagerInstance) {
      this.#listManagerInstance = new (requireStringRenderer(this.constructor.name, this.#skeletonFailure).ListManager)(
        this.#evaluator,
        this.#renderer,
        this.#eventBinder,
        this.constructor.name,
        {
          logContext: this.$logContext,
          component: this,
        },
      );
    }
    return this.#listManagerInstance;
  }

  /**
   * @returns {DeferManager} The defer manager.
   */
  get #deferManager() {
    if (!this.#deferManagerInstance) {
      this.#deferManagerInstance = new (requireStringRenderer(
        this.constructor.name,
        this.#skeletonFailure,
      ).DeferManager)(
        this.#evaluator,
        this.#renderer,
        this.#eventBinder,
        this.constructor.name,
        this.#eventExecutor,
        () => this.#isUpdating,
      );
    }
    return this.#deferManagerInstance;
  }

  /**
   * @returns {object} The portal manager.
   * @private
   */
  get #portalManager() {
    if (!this.#portalManagerInstance) {
      const { PortalManager } = requireStringRenderer(this.constructor.name, this.#skeletonFailure);
      this.#portalManagerInstance = new PortalManager(
        this.#evaluator,
        this.#renderer,
        this.#eventBinder,
        this.#eventExecutor,
        {
          componentName: this.constructor.name,
          component: this,
          listManager: this.#listManager,
          deferManager: this.#deferManager,
        },
      );
    }
    return this.#portalManagerInstance;
  }

  /**
   * Registers top-level DOM nodes placed in an external portal target by this component.
   * @param {Node[]} nodes - Nodes inserted into the portal target.
   */
  __registerPortalNodes(nodes) {
    if (!Array.isArray(nodes)) return;
    let hasChildHosts = false;
    for (const node of nodes) {
      if (node && node.nodeType === 1) {
        node.__axPortalOwner = this;
        this.#portalRoots.add(node);
        if (!hasChildHosts && hasPortalComponentHost(node)) {
          hasChildHosts = true;
        }
      }
    }
    if (hasChildHosts && this.#isMounted) {
      this.__onChildPropsChanged();
    }
  }

  /**
   * Unregisters top-level DOM nodes previously placed in an external portal target.
   * @param {Node[]} nodes - Nodes removed from the portal target.
   */
  __unregisterPortalNodes(nodes) {
    if (!Array.isArray(nodes)) return;
    let hasChildHosts = false;
    for (const node of nodes) {
      if (node && node.nodeType === 1) {
        this.#portalRoots.delete(node);
        if (node.__axPortalOwner === this) {
          delete node.__axPortalOwner;
        }
        if (!hasChildHosts && hasPortalComponentHost(node)) {
          hasChildHosts = true;
        }
      }
    }
    if (hasChildHosts && this.#isMounted) {
      this.__onChildPropsChanged();
    }
  }

  /**
   * Returns active external DOM roots owned by `<@portal>` blocks in this component.
   * @returns {Element[]} Active portalled element roots.
   */
  __getPortalRoots() {
    if (this.#portalRoots.size === 0) return [];
    const alive = [];
    for (const node of this.#portalRoots) {
      if (node && node.isConnected !== false) {
        alive.push(node);
      } else {
        this.#portalRoots.delete(node);
      }
    }
    return alive;
  }

  /**
   * @returns {DeadlockManager} The deadlock manager.
   */
  get __deadlockManager() {
    return this.#deadlockManager;
  }

  /**
   * @returns {DeadlockManager} The deadlock manager.
   */
  get #deadlockManager() {
    if (!this.#deadlockManagerInstance) {
      this.#deadlockManagerInstance = createDeadlockManager(
        this.#evaluator,
        () => this.#renderer,
        this.#eventBinder,
        this.constructor.name,
      );
    }
    return this.#deadlockManagerInstance;
  }

  /**
   * Renders the component.
   *
   * On the compiled path this builds the DOM once and hands ownership to the
   * per-binding effects; afterwards it is only reached when something outside
   * the reactive graph asks for a re-read. On the string path it evaluates the
   * render watcher, which re-renders and re-patches the whole template.
   */
  update() {
    if (this.#program) {
      this.#renderProgram();
      return;
    }

    updateStringComponent({
      getRenderWatcher: () => this.renderWatcher,
      setRenderWatcher: (watcher) => {
        this.renderWatcher = watcher;
      },
      runUpdate: () => this.runUpdate(),
      scheduleUpdate: () => this.scheduleUpdate(),
      getComponentName: () => this.constructor.name,
      validateForm: () => this.#validateForm(),
    });
  }

  /**
   * Whether this component renders through a compiled program.
   *
   * Exposed for tests and diagnostics: "did this component take the fast path"
   * is otherwise unanswerable from outside, and a performance property nobody
   * can observe is a performance property nobody can defend.
   * @returns {boolean} True when a render program is driving the DOM.
   */
  get $compiled() {
    return this.#program !== null;
  }

  /**
   * Unique stable instance identifier for the component.
   * @type {string}
   */
  get $instanceId() {
    return this.$id;
  }

  /**
   * Returns the enclosing parent component instance in the hierarchy, or null if root.
   * @returns {AvenxComponent|null}
   */
  get $parentComponent() {
    const el = this._getElement();
    if (!el) return this.$parent || null;
    let parentEl = el.parentNode;
    while (parentEl) {
      if (parentEl.__avenx_comp_instance && parentEl.__avenx_comp_instance !== this) {
        return parentEl.__avenx_comp_instance;
      }
      parentEl = parentEl.parentNode;
    }
    return this.$parent || null;
  }

  /**
   * Renders through the compiled program.
   *
   * On the first call this builds the DOM from the program's skeleton and
   * creates one reactive effect per binding. After that the effects own the
   * DOM: a state write wakes the bindings that read it and nothing else, and
   * this method is only reached again when something *outside* the reactive
   * graph asks for a re-read -- a settled resource, a forced update.
   * @private
   */
  #renderProgram() {
    if (!this.#element) return;
    this.#isUpdating = true;
    let rendered = false;
    try {
      if (this.#templateInstance) {
        if (this.#isMounted) this.#triggerLifecycle('onBeforeUpdate');
        this.#templateInstance.refresh();
        this.#afterProgramRender();
        rendered = true;
        return;
      }

      this.#activeFallbackBoundaries.clear();
      this.#fallbackRetryQueued = false;

      const { usable, instance, failureReason } = createProgramInstance(
        this.#program,
        {
          program: this.#program,
          app: this.$app,
          component: this,
          evaluate: (index, locals) =>
            evaluateProgram(this.#evaluator, this.#scope, this.#methods, this.state, index, locals),
          runStatement: (index, event, locals) =>
            runProgramStatement(this, {
              evaluator: this.#evaluator,
              scope: this.#scope,
              methods: this.#methods,
              disposalScope: this._scope,
              index,
              event,
              locals,
              reportError: (err, orig, msg) => this.#reportError(err, orig, msg),
            }),
          onValidate: this.#hasValidation
            ? (el, eventName, event) =>
              validateEventTarget(el, this.#element, this.#eventExecutor.validate, eventName, event)
            : null,
          describeExpression: (index) => this.constructor.__axProgramExprSrc?.[index],
          onSuspend: (promise) => this.#suspend(promise),
          onBoundaryStateChange: (boundary, active) =>
            active ? this.#activeFallbackBoundaries.add(boundary) : this.#activeFallbackBoundaries.delete(boundary),
          jobId: this.uid,
          onRendered: () => this.#scheduleProgramPostRender(),
          onChildProps: () => {
            this.#refs.invalidate();
            if (this.#hasValidation && this.#hasRenderedOnce) {
              this.#scheduleProgramValidation();
            }
            this.__onChildPropsChanged();
          },
          onBlockRemoved: (element) => this.__onBlockRemoved(element),
          onBeforeRender: () => this.#notifyProgramBeforeRender(),
          isUpdating: () => this.#isUpdating,
        },
        this.constructor.name,
        this.$logContext,
      );

      if (!usable) {
        this.#skeletonFailure = failureReason;
        this.#program = null;
        this.#hasValidation = false;
        this.#isUpdating = false;
        this.update();
        return;
      }

      if (this.#isMounted) this.#triggerLifecycle('onBeforeUpdate');
      this.#templateInstance = instance;
      mountProgramFragment(this.#element, instance, {
        fillSlots: () => this.#fillSlots(),
        invalidateRefs: () => this.#refs.invalidate(),
        bindEvents: (el) => this.#eventBinder.bind(el, this.#eventExecutor),
      });
      this.#hasRenderedOnce = true;
      this.#afterProgramRender();
      rendered = true;
    } catch (error) {
      if (error instanceof Promise) {
        this.#suspend(error, consumeBoundarySource(error));
        return;
      }
      if (error?.code === AvenxErrorCodes.STATE_MUTATION_IN_UPDATE) throw error;
      this.#handleComponentError(error, consumeBoundarySource(error));
    } finally {
      this.#isUpdating = false;
      if (rendered && this.#hasValidation) {
        this.#validateForm();
      }
    }
  }

  /**
   * Runs the bookkeeping that follows any render on the program path.
   * @private
   */
  #afterProgramRender() {
    this.#beforeRenderFired = false;
    this.#refs.invalidate();

    // Deliberately narrower than the string path's equivalent, because the
    // compiler has already ruled several things out.
    //
    // Components without `data-ax-validate` skip validation scans completely;
    // validated components reconcile via `#validateJob` once per flush. Refs
    // are invalidated above, but only scanned if somebody reads $refs, avoiding
    // an unconditional subtree walk after each fine-grained update.
    //
    // `<select value>` is likewise handled at the point of the write:
    // `syncValueProperty` sets the property alongside the attribute, so there
    // is nothing left to re-sync afterwards. The one case it does not cover --
    // a *static* `value` on a select, which no op ever applies -- is synced
    // once when the tree is created, not on every update.
    if (this.#isMounted && typeof CustomEvent !== 'undefined' && this.#element?.dispatchEvent) {
      this.#element.dispatchEvent(new CustomEvent('avenx:update', { detail: { component: this, id: this.$id } }));
    }
    if (this.#isMounted) {
      this.#triggerLifecycle('onUpdate');
    }
    this.__notifyInjectingChildren();
  }

  /**
   * Called when a compiled prop for a child component changed value.
   *
   * A component does not own mount points -- {@link AvenxPage} does, for its
   * whole subtree -- but a component's template can still carry them, and when
   * its own props change it re-renders and writes new values onto its
   * children's host elements. Discarding the notification here meant nothing
   * reconciled those values onto the child *instances*, so a prop stopped
   * propagating one level below the page:
   *
   *     page -> Lvl1 (props updated) -> Lvl2 (host updated, instance stale)
   *
   * Every level below that kept its first value for the life of the page. The
   * notification is therefore passed to whoever owns the mount points, which is
   * the page at the top of `$parent`. The page coalesces it to one pass per
   * flush, so a chain converges a level per flush rather than re-entering here.
   * @returns {void}
   */
  __onChildPropsChanged() {
    const parent = this.$parent;
    if (parent && typeof parent.__onChildPropsChanged === 'function') {
      parent.__onChildPropsChanged();
    } else if (this.$app && typeof this.$app.__onChildPropsChanged === 'function') {
      this.$app.__onChildPropsChanged(this);
    }
  }

  /**
   * Called when a block in this component was removed. The page, or the component the app
   * mounted, unmounts the components that went with it. It does not run a whole pass: that
   * also mounts, and can reach components another page or root is about to mount.
   * @param {Element} element - A removed element.
   */
  __onBlockRemoved(element) {
    if (this.$parent) this.$parent.__onBlockRemoved?.(element);
    else if (this.__axMounted?.size > 0) unmountInside(this.__axMounted, element);
  }

  /**
   * Has `$refs` collected again on the next read, after a child was rebuilt.
   */
  __invalidateRefs() {
    this.#refs.invalidate();
  }

  /**
   * Fires `onBeforeUpdate` once, before the first binding of a flush applies.
   *
   * On the string path there was one render per update, so the hook had an
   * obvious place to sit. With per-binding effects there is no single render,
   * and a component with 500 bindings must not fire the hook 500 times. The
   * flag is cleared by the post-render callback, which runs after every job in
   * the flush has drained.
   * @private
   */
  #notifyProgramBeforeRender() {
    if (this.#beforeRenderFired || !this.#isMounted || this.#isUnmounted) return;
    this.#beforeRenderFired = true;
    this.#triggerLifecycle('onBeforeUpdate');
  }

  /**
   * Queues the once-per-flush notification for a fine-grained update.
   *
   * Individual bindings write to the DOM independently, so there is no single
   * moment that is "the update" any more. `onUpdate`, the `avenx:update` event
   * and ref resolution still have to happen exactly once per flush, or a
   * component with many bindings would fire them many times per tick and every
   * lifecycle test in every application would start failing.
   * @private
   */
  #scheduleProgramPostRender() {
    // Block and attribute bindings can replace, reorder or rename refs.
    // Invalidate immediately, even when the lifecycle callback is queued.
    this.#refs.invalidate();
    if (this.#hasValidation) {
      this.#scheduleProgramValidation();
    }
    if (this.#postRenderQueued || this.#isUnmounted) return;
    this.#postRenderQueued = true;
    queueFlushCallback(() => {
      this.#postRenderQueued = false;
      if (this.#isUnmounted || !this.#element) {
        this.#beforeRenderFired = false;
        return;
      }
      this.#afterProgramRender();
    });
  }

  /**
   * Performs the actual update/render of the component.
   */
  runUpdate() {
    if (!this.#element) return;

    runStringUpdate({
      setUpdating: (updating) => {
        this.#isUpdating = updating;
      },
      isMounted: () => this.#isMounted,
      triggerLifecycle: (hook) => this.#triggerLifecycle(hook),
      updateProvidedState: () => this.__updateProvidedState(),
      patchAndBind: () => {
        this.#patcher.patch(
          this.#element,
          this.render(),
          (expression, slotScope) =>
            resolveTemplateExpression(this.#evaluator, this.#scope, this.#methods, this.state, expression, slotScope),
          this.$app,
          { initialMount: !this.#isMounted },
        );

        // Fill slots with transcluded content.
        this.#fillSlots();

        this.#listManager.process(this.#element, createScope(this.#scope, this.#methods), this.state, this.$app);
        this.#applyDeferredSuspenseHolds();
        this.#deferManager.process(this.#element, createScope(this.#scope, this.#methods), this.state, this.$app);
        if (this.#portalManagerInstance || this.#element?.querySelector?.('template[data-ax-portal]')) {
          this.#portalManager.process(this.#element, createScope(this.#scope, this.#methods), this.state, this.$app);
        }
        this.#eventBinder.bind(this.#element, this.#eventExecutor);
      },
      refs: this.#refs,
      getElement: () => this.#element,
      getEventDetail: () => ({ component: this, id: this.$id }),
      notifyInjectingChildren: () => this.__notifyInjectingChildren(),
      getRenderWatcher: () => this.renderWatcher,
      markRendered: () => {
        this.#hasRenderedOnce = true;
      },
      suspend: (promise, source) => this.#suspend(promise, source),
      handleError: (error, source) => this.#handleComponentError(error, source),
      validateForm: () => this.#validateForm(),
    });
  }

  /**
   * Executes a callback (or resolves a Promise) after the current reactive
   * update cycle has finished flushing pending DOM updates.
   * @param {Function} [callback] - Optional callback to run after the flush.
   * @returns {Promise<void>|void} A promise resolving after the flush, if no callback was given.
   */
  $nextTick(callback) {
    return schedulerNextTick(callback);
  }

  /**
   * Alias for {@link AvenxComponent#$nextTick}.
   * @param {Function} [callback] - Optional callback to run after the flush.
   * @returns {Promise<void>|void}
   */
  nextTick(callback) {
    return this.$nextTick(callback);
  }

  /**
   * Schedules an update to run asynchronously in a microtask.
   * @param {string|symbol|Array<string|symbol>} [key] - Mutated property key.
   * @param {object} [target] - Target object that changed.
   */
  scheduleUpdate(key, target) {
    if (this.#isUpdating) {
      throw new AvenxError(AvenxErrorCodes.STATE_MUTATION_IN_UPDATE);
    }

    const rawState = toRaw(this.state);
    const skipped = shouldSkipUpdate(
      {
        hasRenderedOnce: this.#hasRenderedOnce,
        contracts: this.#contracts,
        options: this.options,
        templateDeps: this.#templateDeps,
        computed: this.#computed,
        computedWatchers: this._stateHandler?.computedWatchers,
        renderWatcher: this.renderWatcher,
        bindings: this.#templateInstance?.bindings,
        observedComputed: depMap.get(rawState),
        rawState,
        getPropertyPath,
      },
      key,
      target,
    );
    if (skipped) {
      if (isDebugReactivityEnabled()) {
        logSkippedUpdate(key, () => this.constructor.name);
      }
      return;
    }

    if (typeof window !== 'undefined' && window.__avenx_inspect_enabled) {
      recordUpdateCause(
        key,
        (name) => {
          this.__lastMutatedKey = name;
        },
        (trace) => {
          this.__lastCausationTrace = trace;
        },
      );
    }

    if (this.renderWatcher) {
      this.renderWatcher.dirty = true;
    }

    if (this.#isBeforeMounting) {
      return;
    }

    // On the program path there is no component-level render to schedule. The
    // write that reached here has already woken the bindings that read it,
    // through the same dependency graph this call was about to bypass, and
    // queueing a whole-component update on top would undo the change: every
    // write would re-evaluate every binding, which is what the string renderer
    // did. The lifecycle notification is still owed, and is queued instead.
    if (this.#templateInstance) {
      if (this.#activeFallbackBoundaries.size > 0 && !this.#fallbackRetryQueued) {
        this.#fallbackRetryQueued = true;
        queueFallbackRetry(this.#activeFallbackBoundaries, () => {
          this.#fallbackRetryQueued = false;
          return !this.#isUnmounted && !!this.#templateInstance;
        });
      }
      this.#scheduleProgramPostRender();
      return;
    }

    if (this.#updateQueued) return;

    this.#updateQueued = true;
    queueJob(this.#updateJob);
  }

  /**
   * Internal method to set the mount target.
   * @param {Element} target - The target element.
   * @param {boolean} [isRestore] - Whether the component is being restored from keep-alive.
   * @private
   */
  __setMountTarget(target, isRestore = false) {
    setMountTarget(this, target, isRestore, {
      initProvide: () => this.__initProvide(),
      initInjection: () => this.__initInjection(),
      setElement: (el) => {
        this.#element = el;
      },
      setIsUnmounted: (val) => {
        this.#isUnmounted = val;
      },
      resetDisposalScope: () => {
        this._scope = new DisposalScope(this.constructor.name);
      },
      setTranscludedGroups: (groups) => {
        this.#transcludedGroups = groups;
      },
    });
  }

  /**
   * Retrieves the fallback children declared for a slot.
   * @param {string|null} name - The name of the slot.
   * @returns {Node[]} Cloned child nodes.
   * @private
   */
  #getDefaultSlotChildren(name) {
    return getDefaultSlotChildren(this.#element, name, () => this.render(), this.$logContext);
  }

  /**
   * Fills <slot> elements with transcluded child nodes.
   * Supports both static and dynamically rendered slot names.
   * @private
   */
  #fillSlots() {
    fillSlots(
      this.#element,
      this.#transcludedGroups,
      (slot, template) => this.#renderScopedSlot(slot, template),
      (name) => this.#getDefaultSlotChildren(name),
    );
  }

  /**
   * Renders the content of a scoped slot template using child-exposed properties
   * merged into the parent component's evaluation scope.
   * @param {Element} slotEl - The slot element.
   * @param {Element} templateEl - The transcluded template element.
   * @returns {Node[]} Array of rendered and tagged child nodes.
   * @private
   */
  #renderScopedSlot(slotEl, templateEl) {
    return renderScopedSlot(
      slotEl,
      templateEl,
      (expr) => this._evaluate(expr),
      (html, extraScope) => {
        const parent = this.$parent || this;
        const evaluate = (expr) => parent._evaluate(expr, extraScope);
        return { html: this.#renderer.render(html, evaluate, parent.$logContext || this.$logContext), evaluate };
      },
      (node, evaluate) => this.#patcher.applyDirectives(node, evaluate, this.$app),
    );
  }

  /**
   * Updates the transcluded content when the parent template updates.
   * @param {NodeList|Array} virtualChildNodes - The new virtual transcluded nodes from parent.
   * @private
   */
  __updateTranscludedContent(virtualChildNodes) {
    this.#transcludedGroups = groupSlotChildren(virtualChildNodes);
    updateSlotContent(this.#element, this.#transcludedGroups, {
      renderScoped: (slot, template) => this.#renderScopedSlot(slot, template),
      getFallback: (name) => this.#getDefaultSlotChildren(name),
      evaluate: (expr) => this._evaluate(expr),
      evaluateParent: (expr, scope) => (this.$parent || this)._evaluate(expr, scope),
      resolveExpression: (expr) =>
        resolveTemplateExpression(this.#evaluator, this.#scope, this.#methods, this.state, expr),
      patchElement: (slot, next, evaluate) => this.#patcher.patchElement(slot, next, evaluate, this.$app),
    });
  }

  /**
   * Internal method called before the component is mounted to the DOM.
   * @private
   */
  __beforeMount() {
    beforeMount(this, {
      triggerLifecycle: (hook) => this.#triggerLifecycle(hook),
      reportError: (err, origin, logged) => this.#reportError(err, origin, logged),
      setIsBeforeMounting: (val) => {
        this.#isBeforeMounting = val;
      },
    });
  }

  /**
   * Internal method called after the component is mounted to the DOM.
   * @private
   */
  __afterMount() {
    afterMount(this, {
      triggerLifecycle: (hook) => this.#triggerLifecycle(hook),
      reportError: (err, origin, logged) => this.#reportError(err, origin, logged),
      resolveRefs: () => this.#refs.resolve(this.#element),
      getElement: () => this.#element,
      getId: () => this.$id,
      setIsMounted: (val) => {
        this.#isMounted = val;
      },
    });
  }

  /**
   * Unmounts the component and triggers cleanup.
   * @returns {Promise<void>|void}
   */
  unmount() {
    return unmountComponent(this, {
      isUnmounted: this.#isUnmounted,
      isUnmounting: this.#isUnmounting,
      unmountPromise: this.#unmountPromise,
      lifecycle: this.#lifecycle,
      setIsUnmounting: (val) => {
        this.#isUnmounting = val;
      },
      setUnmountPromise: (p) => {
        this.#unmountPromise = p;
      },
    });
  }

  /**
   * Destroys/unmounts the component and performs teardown of watchers and resources.
   * Alias for unmount().
   * @returns {Promise<void>|void}
   */
  destroy() {
    return this.unmount();
  }

  /**
   * Destroys/unmounts the component and performs teardown of watchers and resources.
   * Alias for unmount().
   * @returns {Promise<void>|void}
   */
  $destroy() {
    return this.unmount();
  }

  /**
   * Performs the actual synchronous teardown and DOM clearing of the component.
   * @private
   */
  __performTeardown() {
    performTeardown(this, {
      eventBinder: this.#eventBinder,
      eventExecutor: this.#eventExecutor,
      element: this.#element,
      getId: () => this.$id,
      triggerLifecycle: (hook) => this.#triggerLifecycle(hook),
      renderWatcher: this.renderWatcher,
      deferManager: this.#deferManagerInstance,
      portalManager: this.#portalManagerInstance,
      suspenseTiming: this.#suspenseTimingInstance,
      templateInstance: this.#templateInstance,
      resetRenderFlags: () => {
        this.#deferManagerInstance = null;
        this.#portalManagerInstance = null;
        this.#portalRoots.clear();
        this.#suspenseTimingInstance = null;
        this.#templateInstance = null;
        this.#activeFallbackBoundaries.clear();
        this.#fallbackRetryQueued = false;
        this.#postRenderQueued = false;
        this.#beforeRenderFired = false;
        this.#validateQueued = false;
        this.#formFields.clear();
      },
      injectedAncestors: this._injectedAncestors,
      clearInjectedAncestors: () => {
        this._injectedAncestors = [];
      },
      watchers: this._watchers,
      clearWatchers: () => {
        this._watchers = [];
      },
      scope: this._scope,
      stateHandler: this._stateHandler,
      propsHandler: this._propsHandler,
      resources: this.#resources,
      refs: this.#refs,
      patcher: this.#patcherInstance || (hasStringRenderer() ? this.#patcher : null),
      takeSlots: () => takeSlotContent(this.#element, this.#transcludedGroups),
      reportError: (err, origin) => this.#reportError(err, origin),
      clearElement: () => {
        this.#element = null;
      },
      resetMountFlags: () => {
        this.#isMounted = false;
        this.#isUnmounting = false;
        this.#isUnmounted = true;
        this.#unmountPromise = null;
      },
    });
  }

  /**
   * Called before the component leaves the DOM.
   * Can return a Promise to postpone DOM removal.
   * @returns {Promise<void>|void}
   */
  onBeforeLeave() {}

  /**
   * Called when the component is mounted to the DOM and enters.
   */
  onEnter() {}

  /**
   * Called when the component is unmounted and leaves the DOM.
   */
  onLeave() {}

  /**
   * Updates the component's props and triggers an update if they changed.
   * @param {object} newProps - The new props to apply.
   */
  setProps(newProps) {
    applyComponentProps(this.props, newProps);
  }

  /**
   * The router this component's application initialised, if any.
   *
   * `this.$router.navigate(hash)` is how the routing documentation says to
   * navigate from inside a component, and the routing guide documents
   * `back()`, `forward()` and `go(delta)` on the same accessor -- but nothing
   * in the runtime ever defined `$router`, so every one of those examples threw
   * `Cannot read properties of undefined (reading 'navigate')`. The router was
   * only reachable as `this.$app.router`, which no document mentions.
   *
   * Falls back to the active router registered on the window when the component
   * has no `$app` -- a page mounted directly still has a router to talk to, and
   * that is the same registry `$route` above reads.
   * @returns {object|null} The router, or null when the application has none.
   */
  get $router() {
    if (this.$app && this.$app.router) {
      return this.$app.router;
    }
    if (typeof window !== 'undefined' && window.__avenx_routers) {
      const routers = Array.from(window.__avenx_routers);
      for (let i = routers.length - 1; i >= 0; i--) {
        return routers[i];
      }
    }
    requireRouter();
    return null;
  }

  /**
   * The current active route metadata.
   * @returns {{hash: string, path: string, fragment: string, page: string, params: Record<string, any>, query: Record<string, string | boolean | number>}} The route details.
   */
  get $route() {
    if (this.$router && this.$router.currentRoute && this.$router.currentRoute.hash) {
      return this.$router.currentRoute;
    }
    if (typeof window !== 'undefined' && window.__avenx_routers) {
      const routers = Array.from(window.__avenx_routers);
      for (let i = routers.length - 1; i >= 0; i--) {
        const router = routers[i];
        if (router.currentRoute && router.currentRoute.hash) {
          return router.currentRoute;
        }
      }
    }
    return { hash: '', path: '', fragment: '', page: '', params: {}, query: {}, meta: {} };
  }

  /**
   * Evaluates an expression in the component's scope.
   * @param {string} expression - The expression to evaluate.
   * @param {object} [extraScope] - Additional scope variables.
   * @returns {any} The result of the evaluation.
   * @protected
   */
  _evaluate(expression, extraScope = {}) {
    return evaluate(this.#evaluator, this.#scope, this.#methods, this.state, expression, extraScope);
  }

  /**
   * @returns {Element|null} The component's root element.
   * @protected
   */
  _getElement() {
    return this.#element;
  }

  /**
   * @returns {object} The bridges accessible to the component.
   * @protected
   */
  _getBridges() {
    return this.#bridges;
  }

  /**
   * Returns the set of active compiler contracts for this component.
   * @returns {Set<string>}
   */
  get contracts() {
    return this.#contracts;
  }

  /**
   * Retrieves the transcluded groups for this component.
   * @returns {object} The transcluded groups.
   * @protected
   */
  _getTranscludedGroups() {
    return this.#transcludedGroups;
  }

  /**
   * Mounts the component to a target element.
   * @param {Element|string} target - The target element or selector.
   */
  mount(target) {
    mountComponent(this, this.#lifecycle, target);
  }

  /**
   * Internal method to initialize injected properties from ancestors.
   * @private
   */
  __initInjection() {
    const injectOption =
      this.inject ||
      (typeof this.constructor.inject === 'function' ? this.constructor.inject() : this.constructor.inject);
    if (!injectOption) return;

    const injectMap = normalizeInjectMap(injectOption, (fn) => fn.call(this));

    for (const [localKey, injectDef] of Object.entries(injectMap)) {
      const { provideKey, hasDefault, defaultValue } = parseInjectEntry(localKey, injectDef);

      Object.defineProperty(this, localKey, {
        get: () => {
          const ancestor = findAncestorProviding(this._getElement(), provideKey, (comp, name) => {
            const option =
              comp.provide ||
              (typeof comp.constructor.provide === 'function' ? comp.constructor.provide() : comp.constructor.provide);
            const resolved = option && (typeof option === 'function' ? option.call(comp) : option);
            return providerHasKey(() => resolved, name);
          });
          if (!ancestor) {
            if (hasDefault) {
              return typeof defaultValue === 'function' ? defaultValue.call(this) : defaultValue;
            }
            logger.warn(formatMessage(AvenxErrorCodes.COMPONENT_INJECT_KEY_NOT_FOUND, provideKey), this.$logContext);
            return undefined;
          }

          if (!this._injectedAncestors) {
            this._injectedAncestors = [];
          }
          if (!this._injectedAncestors.some((reg) => reg.ancestor === ancestor && reg.key === provideKey)) {
            ancestor.__registerInjectingChild(provideKey, this);
            this._injectedAncestors.push({ ancestor, key: provideKey });
          }

          const resolveOption = () => {
            const option =
              ancestor.provide ||
              (typeof ancestor.constructor.provide === 'function'
                ? ancestor.constructor.provide()
                : ancestor.constructor.provide);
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
   * Internal method to initialize provided properties as a reactive proxy.
   * @private
   */
  __initProvide() {
    const provideOption =
      this.provide ||
      (typeof this.constructor.provide === 'function' ? this.constructor.provide() : this.constructor.provide);
    if (!provideOption) return;

    const resolved = typeof provideOption === 'function' ? provideOption.call(this) : provideOption;

    if (resolved && typeof resolved === 'object' && !Array.isArray(resolved)) {
      // Create a reactive proxy of the provided object
      const handlerFactory = new ProxyHandlerFactory({
        onChange: () => {
          this.__notifyInjectingChildren();
        },
      });
      this._providedState = new Proxy(resolved, handlerFactory.create());
    }
  }

  /**
   * Registers a child component that is injecting a provided key.
   * @param {string} key - The provided key.
   * @param {AvenxComponent} child - The child component.
   */
  __registerInjectingChild(key, child) {
    if (!this._injectingChildren) {
      this._injectingChildren = new Map();
    }
    let children = this._injectingChildren.get(key);
    if (!children) {
      children = new Set();
      this._injectingChildren.set(key, children);
    }
    children.add(child);
  }

  /**
   * Unregisters an injecting child component.
   * @param {string} key - The provided key.
   * @param {AvenxComponent} child - The child component.
   */
  __unregisterInjectingChild(key, child) {
    if (this._injectingChildren) {
      const children = this._injectingChildren.get(key);
      if (children) {
        children.delete(child);
      }
    }
  }

  /**
   * Notifies all registered injecting child components that a provided value has shifted.
   */
  __notifyInjectingChildren() {
    if (this._injectingChildren) {
      for (const children of this._injectingChildren.values()) {
        for (const child of children) {
          child.scheduleUpdate();
        }
      }
    }
  }

  /**
   * Dynamically re-evaluates the provide option and updates providedState.
   */
  __updateProvidedState() {
    if (!this._providedState) return;
    const provideOption =
      this.provide ||
      (typeof this.constructor.provide === 'function' ? this.constructor.provide() : this.constructor.provide);
    if (!provideOption) return;

    const resolved = typeof provideOption === 'function' ? provideOption.call(this) : provideOption;
    if (resolved && typeof resolved === 'object' && !Array.isArray(resolved)) {
      const rawProvided = this._providedState[RAW_SYMBOL] || this._providedState;
      for (const [k, v] of Object.entries(resolved)) {
        if (rawProvided[k] !== v) {
          this._providedState[k] = v;
        }
      }
    }
  }

  /**
   * Retrieves a property or method from the component's scope.
   * Used for array-based provide to resolve keys dynamically.
   * @param {string} key - The key to retrieve.
   * @returns {any} The value.
   * @protected
   */
  _getScopeValue(key) {
    return getScopeValue(this, key, this.#methods, this.#bridges);
  }

  /**
   * Resolves the app instance associated with this component.
   * @returns {AvenxApp|null}
   */
  get $app() {
    if (this._app) {
      return this._app;
    }
    if (this.$parent) {
      return this.$parent.$app;
    }
    const el = this.$element;
    if (el) {
      let parentEl = el.parentNode;
      while (parentEl) {
        if (parentEl.__avenx_comp_instance) {
          const comp = parentEl.__avenx_comp_instance;
          if (comp._app) return comp._app;
          if (comp.$parent) {
            const app = comp.$parent.$app;
            if (app) return app;
          }
        }
        parentEl = parentEl.parentNode;
      }
    }
    return null;
  }

  /**
   * Sets the app instance associated with this component.
   * @param {AvenxApp} app - The app instance.
   */
  set $app(app) {
    this._app = app;
  }

  /**
   * Invokes all registered lifecycle hooks for the specified event.
   * @param {string} hookName - The name of the lifecycle hook.
   * @private
   */
  #triggerLifecycle(hookName) {
    triggerLifecycle(this, hookName, globalMixins, this.#methods, {
      scope: this._scope,
      reportError: (err, hook, msg) => this.#reportError(err, hook, msg),
    });
  }

  /**
   * Finds the nearest enclosing component without changing template ownership.
   * The page owns nested mount points, so $parent can skip intermediate hooks.
   * @returns {AvenxComponent|null} The next component in the error path.
   * @private
   */
  #getErrorParent() {
    // An application root has no component parent, even inside another app.
    if (!this.$parent) return null;
    const parent = findErrorAncestor(this.#element);
    return parent ? (parent.$app === this.$app ? parent : this.$parent) : this.$parent;
  }

  /**
   * Supplies boundary operations without exposing component-private state.
   * @param {AvenxComponent} source - The failing instance delivered to public hooks.
   * @returns {object} Boundary callbacks.
   */
  #errorBoundary(source) {
    return {
      hooks: () =>
        collectErrorCapturedHooks(globalMixins, this.#methods, this.onErrorCaptured, (fn) => fn.bind(this), source),
      next: () => this.#getErrorParent()?.#errorBoundary(source),
      name: () => (this.constructor && this.constructor.name) || 'component',
      hasFallback: () =>
        this.#templateInstance
          ? Boolean(this.#templateInstance.findBoundaryForElement(OpKind.ERROR_BOUNDARY, source?.#element))
          : /<template data-ax-error-fallback[^>]*>/i.test(this.#template),
      handle: (error, sourceElement = null) => this.#handleComponentError(error, sourceElement),
    };
  }

  /**
   * Renders the chosen boundary through the component's normal renderer seams.
   * @param {string} html - Fallback template.
   * @param {object|null} [extraScope] - Error binding, or no extra scope for suspense.
   */
  #renderBoundaryFallback(html, extraScope = null) {
    const rendered = this.#renderer.render(
      html,
      (expression) =>
        resolveTemplateExpression(
          this.#evaluator,
          this.#scope,
          this.#methods,
          this.state,
          expression,
          extraScope || undefined,
        ),
      this.$logContext,
    );
    this.#patcher.patch(
      this.#element,
      rendered,
      (expression, slotScope) =>
        resolveTemplateExpression(
          this.#evaluator,
          this.#scope,
          this.#methods,
          this.state,
          expression,
          extraScope ? { ...extraScope, ...slotScope } : slotScope,
        ),
      this.$app,
    );
    this.#fillSlots();
    this.#listManager.process(
      this.#element,
      createScope(this.#scope, this.#methods, extraScope || undefined),
      this.state,
      this.$app,
    );
    this.#eventBinder.bind(this.#element, this.#eventExecutor);
  }

  /**
   * Renders a boundary's fallback into only that boundary's DOM subtree.
   * @param {Element} boundaryEl - The boundary element inside `#element`.
   * @param {string} html - Unescaped fallback template HTML.
   * @param {object|null} [extraScope] - Error binding, or null for suspense.
   */
  #renderScopedBoundaryFallback(boundaryEl, html, extraScope = null) {
    const rendered = this.#renderer.render(
      html,
      (expression) =>
        resolveTemplateExpression(
          this.#evaluator,
          this.#scope,
          this.#methods,
          this.state,
          expression,
          extraScope || undefined,
        ),
      this.$logContext,
    );
    const fallbackTpl = Array.from(boundaryEl.children || []).find(
      (child) =>
        child.tagName?.toLowerCase() === 'template' &&
        (child.hasAttribute('data-ax-fallback') || child.hasAttribute('data-ax-error-fallback')),
    );
    const tplHtml = fallbackTpl ? fallbackTpl.outerHTML : '';
    this.#patcher.patch(
      boundaryEl,
      `${tplHtml}${rendered}`,
      (expression, slotScope) =>
        resolveTemplateExpression(
          this.#evaluator,
          this.#scope,
          this.#methods,
          this.state,
          expression,
          extraScope ? { ...extraScope, ...slotScope } : slotScope,
        ),
      this.$app,
    );
    this.#fillSlots();
    this.#listManager.process(
      boundaryEl,
      createScope(this.#scope, this.#methods, extraScope || undefined),
      this.state,
      this.$app,
    );
    this.#eventBinder.bind(this.#element, this.#eventExecutor);
  }

  /**
   * Returns the lazy per-component suspense timing coordinator when the template
   * declares `delay` or `min-duration` on a `<@suspense>` boundary.
   * @returns {SuspenseTiming|null}
   * @private
   */
  #getSuspenseTiming() {
    if (!this.#suspenseTimingInstance && this.#template.includes('data-ax-suspense-id')) {
      this.#suspenseTimingInstance = new SuspenseTiming();
    }
    return this.#suspenseTimingInstance;
  }

  /**
   * Enforces any pending `<@suspense min-duration>` holds whose boundary contained `<@for>`
   * after `ListManager` ran without throwing.
   * @private
   */
  #applyDeferredSuspenseHolds() {
    if (!this.#suspenseTimingInstance || !this.#element) return;
    const checks = this.#suspenseTimingInstance.drainDeferredChecks();
    for (const { id, fallbackHtml, onMinExpire } of checks) {
      const boundaryEl = this.#element.querySelector?.(`[data-ax-suspense-id="${id}"]`);
      if (!boundaryEl) {
        this.#suspenseTimingInstance.clearBoundary(id);
        continue;
      }
      const { keepFallback } = this.#suspenseTimingInstance.onBodySuccess(id, onMinExpire);
      if (keepFallback) {
        this.#renderScopedBoundaryFallback(boundaryEl, fallbackHtml);
      }
    }
  }

  /**
   * Forces a re-evaluation of the component render watcher from a suspense timer
   * or settlement callback when reactive dependencies did not mutate directly.
   * @private
   */
  #forceSuspenseUpdate() {
    if (this.#isUnmounted || !this.#element) return;
    if (this.renderWatcher) {
      this.renderWatcher.dirty = true;
    }
    this.update();
  }

  /**
   * Schedules a single update once a pending suspense promise settles.
   * @param {Promise<any>} promise
   * @private
   */
  #scheduleSuspenseUpdate(promise) {
    if (this.#pendingPromises.has(promise)) return;
    this.#pendingPromises.add(promise);
    promise.finally(() => {
      this.#pendingPromises.delete(promise);
      this.#forceSuspenseUpdate();
    });
  }

  /**
   * Reports an error to the global application error handler, if registered.
   * If a parent component defines an onErrorCaptured hook, it is invoked first.
   * If onErrorCaptured returns false, the error propagation is stopped.
   *
   * `logged` says whether the call site has already written the error to the
   * log with a diagnostic of its own. Several have: a failing lifecycle hook is
   * reported as AVX_R12 and a failing handler as AVX_R09, each naming the hook
   * or the statement, which is more specific than anything this method knows.
   * Those keep their message and are not reported a second time.
   *
   * Instead of `true`, `logged` may be the diagnostic message itself. The call
   * site then leaves the writing to this method, which knows what happened to
   * the error afterwards. An error that no `onErrorCaptured` hook claims is
   * logged at error level, as before. One that a hook claimed by returning
   * `false` was handled on purpose, so its diagnostic is written at debug level
   * and says which component claimed it: a handled failure no longer looks like
   * an unhandled one in the console, and it stays available to anyone who
   * enables the debug level.
   *
   * The call sites that pass nothing are the ones where this method is the only
   * thing standing between an error and silence -- a failed render above all.
   * @param {Error} error - The error that occurred.
   * @param {string} origin - Description of where the error occurred.
   * @param {boolean|string} [logged] - `true` when the caller already logged this
   *   error; the diagnostic message when this method should log it once it
   *   knows whether a hook claimed the error.
   * @private
   */
  #reportError(error, origin, logged = false) {
    reportComponentError(error, origin, logged, this.#errorBoundary(this), {
      logContext: () => this.$logContext,
      componentName: () => this.constructor?.name || 'component',
      handleAppError: (currentError, phase, alreadyLogged) => {
        const app = this.$app;
        if (!app || typeof app._handleError !== 'function') return false;
        app._handleError(currentError, this, phase, alreadyLogged);
        return true;
      },
    });
  }

  /**
   * Suspends the component rendering and shows the fallback UI if available.
   * @param {Promise<any>} promise
   * @param {Element|null} [sourceElement]
   * @private
   */
  #suspend(promise, sourceElement = null) {
    suspendRendering(
      this.#element,
      this.#template,
      promise,
      {
        isCompiled: Boolean(this.#templateInstance),
        findCompiledBoundary: (src) => this.#templateInstance?.findBoundaryForElement(OpKind.SUSPENSE, src) || null,
        renderFallback: (html) => this.#renderBoundaryFallback(html),
        renderScopedFallback: (boundaryEl, html) => this.#renderScopedBoundaryFallback(boundaryEl, html),
        scheduleUpdate: (pending) => this.#scheduleSuspenseUpdate(pending),
        suspendParent: (pending) => {
          const parent = this.#templateInstance ? this.#getErrorParent() : this.$parent;
          if (!parent) return false;
          parent.#suspend(pending, this.#element);
          return true;
        },
        handleError: (error, src = null) => this.#handleComponentError(error, src),
        update: () => this.#forceSuspenseUpdate(),
        timing: this.#getSuspenseTiming(),
      },
      sourceElement,
    );
  }

  /**
   * Handles component rendering errors using error boundaries.
   * @param {Error} error
   * @param {Element|null} [sourceElement]
   * @private
   */
  #handleComponentError(error, sourceElement = null) {
    handleComponentError(
      this.#element,
      this.#template,
      error,
      {
        isCompiled: Boolean(this.#templateInstance),
        findCompiledBoundary: (src) =>
          this.#templateInstance?.findBoundaryForElement(OpKind.ERROR_BOUNDARY, src) || null,
        parentBoundary: () => this.#getErrorParent()?.#errorBoundary(this),
        reportError: (failure, origin) => this.#reportError(failure, origin),
        renderFallback: (html, scope) => this.#renderBoundaryFallback(html, scope),
        renderScopedFallback: (boundaryEl, html, scope) => this.#renderScopedBoundaryFallback(boundaryEl, html, scope),
        handleParentError: (failure) => {
          if (this.$parent) this.$parent.#handleComponentError(failure, this.#element);
          else this.#reportError(failure, 'ErrorBoundary');
        },
        clearSuspenseForElement: (el) => {
          if (!this.#suspenseTimingInstance) return;
          let cur = el;
          while (cur && cur !== this.#element) {
            const sid = cur.getAttribute?.('data-ax-suspense-id');
            if (sid) this.#suspenseTimingInstance.clearBoundary(sid);
            cur = cur.parentElement || cur.parentNode;
          }
        },
      },
      sourceElement,
    );
  }

  /**
   * Registers a global mixin.
   * @param {object} mixin - The mixin definition.
   */
  static mixin(mixin) {
    if (mixin && typeof mixin === 'object') {
      globalMixins.push(mixin);
    }
  }

  /**
   * Resets/clears the global mixins list.
   * Useful for testing environments.
   */
  static clearMixins() {
    globalMixins.length = 0;
  }

  /**
   * Helper method to programmatically create component subclasses without ES class boilerplate.
   * @param {object} [options] - Component definition options.
   * @returns {Function} The generated component subclass.
   */
  static extend(options = {}) {
    return extendComponent(this, options);
  }
}
