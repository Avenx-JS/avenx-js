import {
  createDeadlockManager,
  tripDeadlockBoundary,
  resetDeadlockBoundary,
  reportComponentError,
  suspendRendering,
  handleComponentError,
  renderWithBoundaries,
  collectErrorCapturedHooks,
  resolveErrorParent,
  renderBoundaryFallback,
  renderScopedBoundaryFallback,
  applyDeferredSuspenseHolds,
  scheduleSuspenseUpdate,
} from './component/errorReporting.js';
import { SuspenseTiming } from './component/suspenseTiming.js';
import { getDeadlockBinding } from '../renderer/deadlockManager.js';
import {
  initComponentInjection,
  initComponentProvide,
  updateProvidedState,
} from './component/provideInject.js';
import { validateElement, validateFormElements, programHasValidation } from './component/formValidation.js';
import { isUnconditional } from './component/updateRelevance.js';
import { TemplateRefs } from './component/refs.js';
import {
  slotContents,
  groupSlotChildren,
  getDefaultSlotChildren,
  fillSlots,
  renderScopedSlot,
  updateSlotContent,
} from './component/slots.js';
import {
  createScope,
  buildScope,
  resolveTemplateExpression,
  evaluate,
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
import { emitEvent } from './component/emit.js';
import {
  applyComponentProps,
  updateComponent,
  scheduleComponentUpdate,
  runComponentUpdate,
  renderProgramComponent,
} from './component/updateScheduling.js';
import { ComputedRegistry } from '../reactive/createComputed.js';
import { EventBinder } from '../events/bindEvents.js';
import { EventExecutor } from '../events/eventExecutor.js';
import { DynamicEvaluator } from '../security/evaluator.js';
import { LifecycleManager } from './lifecycle.js';
import { LIFECYCLE_HOOK_KEYS } from './lifecycleHooks.js';
import { ComponentScope } from './ComponentScope.js';
import { queueJob, queueFlushCallback, nextTick as schedulerNextTick } from '../reactive/scheduler.js';
import { hasPortalComponentHost } from '../renderer/portalTarget.js';
import { OpKind } from '../../compiler/render/program.js';
import { AvenxWatcher } from '../reactive/watcher.js';
import { DisposalScope } from '../reactive/scope.js';
import { ProxyHandlerFactory, toRaw } from '../reactive/proxyHandler.js';
import { profile } from '../utils/profiler.js';
import { serializeSafe } from '../tooling/inspect.js';
import { requireStringRenderer, hasStringRenderer } from '../renderer/stringRenderer.js';
import { requireRouter } from './routerCapability.js';

/**
 * Method names that collide with a real AvenxComponent instance method and warn (AVX_W26).
 * @type {string[]}
 */
export const RESERVED_INSTANCE_METHOD_KEYS = ['mount', 'unmount', 'update', 'destroy', 'scheduleUpdate'];

/**
 * Lifecycle hook names supported on components without triggering collision warnings.
 * @type {string[]}
 */
export { LIFECYCLE_HOOK_KEYS } from './lifecycleHooks.js';

/**
 * Every name the runtime treats specially: reserved instance methods and lifecycle hooks.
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
  #pendingPromises = new WeakSet();
  #suspenseTimingInstance = null;
  #bridges = {};
  #imports = {};
  #hasImports = false;
  #rendererInstance = null;
  #patcherInstance = null;
  #listManagerInstance = null;
  #deferManagerInstance = null;
  #portalManagerInstance = null;
  #portalRoots = new Set();
  #deadlockManagerInstance = null;
  #lifecycle;
  #evaluating = new Set();
  #transcludedGroups = null;
  #formFields = new Set();
  #prunedFields = new Set();
  #validateQueued = false;
  #isUnmounting = false;
  #unmountPromise = null;
  #resources = {};
  #validateJob = () => {
    this.#validateQueued = false;
    if (this.#rt.isUnmounted || !this.#rt.element) return;
    this.#validateForm();
  };
  /** Private mutable runtime state record shared with collaborator modules. */
  #rt = {
    element: null,
    template: '',
    methods: {},
    computed: null,
    templateDeps: null,
    eventBinder: null,
    eventExecutor: null,
    evaluator: null,
    scope: new ComponentScope(this),
    refs: new TemplateRefs(),
    contracts: new Set(),
    program: null,
    templateInstance: null,
    skeletonFailure: null,
    isMounted: false,
    isUpdating: false,
    isUnmounted: false,
    isBeforeMounting: false,
    hasRenderedOnce: false,
    hasValidation: false,
    beforeRenderFired: false,
    postRenderQueued: false,
    fallbackRetryQueued: false,
    updateQueued: false,
    activeFallbackBoundaries: new Set(),
    updateJob: () => {
      this.#rt.updateQueued = false;
      this.update();
    },
    getRenderer: () => this.#renderer,
    getPatcher: () => this.#patcher,
    getListManager: () => this.#listManager,
    getDeferManager: () => this.#deferManager,
    getPortalManager: () => this.#portalManager,
    hasPortalManager: () => Boolean(this.#portalManagerInstance),
    triggerLifecycle: (h) => this.#triggerLifecycle(h),
    fillSlots: () => this.#fillSlots(),
    applyDeferredSuspenseHolds: () => this.#applyDeferredSuspenseHolds(),
    validateForm: () => this.#validateForm(),
    scheduleProgramValidation: () => this.#scheduleProgramValidation(),
    suspend: (p, s = null) => this.#suspend(p, s),
    handleComponentError: (e, s = null) => this.#handleComponentError(e, s),
    reportError: (e, o, m) => this.#reportError(e, o, m),
  };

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
    const rt = this.#rt;
    this.uid = componentUid++;
    rt.updateJob.id = this.uid;
    rt.updateJob.component = this;
    this.#validateJob.id = this.uid + 0.5;
    this.#validateJob.component = this;
    Object.defineProperty(this.#validateJob, 'name', {
      value: `${this.constructor.name}#validate`,
      configurable: true,
    });
    this.$parent = null;
    this.$id = `comp-${++componentInstanceCounter}`;

    const parsed = resolveComponentOptions(options, template);
    rt.contracts = parsed.contracts;
    this.options = parsed.optionsObject;
    rt.templateDeps = parsed.templateDeps;
    this.#imports = parsed.imports;
    this.#hasImports = parsed.hasImports;
    rt.program = parsed.program;
    rt.hasValidation = programHasValidation(rt.program);
    rt.template = parsed.processedTemplate;
    this.#bridges = rt.contracts.has('isolated') ? {} : bridges;

    const merged = mergeComponentMixins(
      globalMixins,
      { initialState, computed, methods, props, styles },
      LIFECYCLE_HOOK_KEYS,
      (fn) => fn.call(this),
      (fn) => fn.bind(this),
      (key) => key in this,
      (key, val) => { this[key] = val; },
    );
    if (rt.hasValidation && !Object.prototype.hasOwnProperty.call(merged.mergedState, '$validation')) {
      merged.mergedState.$validation = undefined;
    }
    this._mixinProps = merged.mixinProps;
    rt.computed = new ComputedRegistry(merged.mergedComputed);
    rt.eventBinder = new EventBinder();
    rt.evaluator = new DynamicEvaluator({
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
   * @returns {object}
   */
  #initStateAndProxies(merged, isSubclass, subclassName) {
    const rt = this.#rt;
    const { stateHandler, reactiveState, stateDescriptor } = createComponentState(
      merged.mergedState,
      isSubclass,
      subclassName,
      rt.computed,
      rt.evaluator,
      rt.scope,
      this.#evaluating,
      rt.contracts,
      this.constructor.name,
      this,
      () => rt.methods,
      () => rt.activeFallbackBoundaries.size === 0 && !isUnconditional(rt.contracts, this.options, rt.templateDeps) && rt.hasRenderedOnce,
      (key, target) => this.scheduleUpdate(key, target),
      () => rt.scope.invalidateKeys(),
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
   */
  #initActionsAndResources(parsed, merged, initialState, resources, options, reactiveState) {
    const rt = this.#rt;
    rt.methods = initComponentMethods(
      reactiveState,
      merged.mergedMethods,
      rt.evaluator,
      rt.scope,
      this.constructor.name,
      rt.contracts,
      this.constructor.__axActions,
      parsed.atomicActions,
      RESERVED_INSTANCE_METHOD_KEYS,
      LIFECYCLE_HOOK_KEYS,
      () => this.$resources,
      () => this.$logContext,
      (name) => this[name] === AvenxComponent.prototype[name],
      (name) => name in this,
      (name, fn) => { this[name] = fn; },
    );
    const resSetup = initComponentResources(
      resources,
      rt.evaluator,
      rt.scope,
      rt.methods,
      this.constructor.name,
      rt.contracts,
      this.constructor.__axResources,
      () => this.state,
      this,
      this.$resources,
      (name, getter) => Object.defineProperty(this, name, { get: getter, enumerable: true, configurable: true }),
    );
    this.#resources = resSetup.resourcesMap;
    this.$resources = resSetup.publicResources;
    initDeclarativeWatchers(globalMixins, initialState, options, (k, fn, o) => this.$watch(k, fn, o), (n) => this[n]);
    this._isFirstRender = true;
    rt.eventExecutor = new EventExecutor((source, event, slotScope) =>
      runEventHandler(this, {
        evaluator: rt.evaluator,
        scope: rt.scope,
        methods: rt.methods,
        disposalScope: this._scope,
        source,
        event,
        slotScope,
        reportError: (err, orig, msg) => this.#reportError(err, orig, msg),
      }),
    );
    rt.eventExecutor.validate = (el) => this.$validateElement(el);
    installNonReactiveAssignmentGuard(this, () => this.$logContext);
  }

  /**
   * Evaluates validation rules for an element and updates this.state.$validation.
   * @param {Element} el - The element to validate.
   * @returns {string[]}
   */
  $validateElement(el) {
    return validateElement(el, this.state, this.$element);
  }

  /** Reconciles automatic validation after the component has patched its controls. */
  #validateForm() {
    const pruned = this.#prunedFields;
    const firstRemoval = !pruned.size;
    this.#formFields = validateFormElements(this.$element, (el) => this.$validateElement(el), this.state, this.#formFields, pruned);
    if (firstRemoval && pruned.size) queueFlushCallback(() => pruned.clear());
  }

  /** Queues one validation reconciliation pass per flush on the program path. */
  #scheduleProgramValidation() {
    const rt = this.#rt;
    if (!rt.hasValidation || this.#validateQueued || rt.isUnmounted) return;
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
    if (this.#rt.isUnmounted) {
      watcher.teardown();
      return watcher;
    }
    this._watchers.push(watcher);
    return watcher;
  }

  /**
   * Trips a named deadlock boundary inside this component's DOM tree.
   * @param {string|null} [boundaryName] - Boundary name (or null for first).
   * @param {Error|object} [error] - Error context passed to fallback template.
   */
  $tripDeadlockBoundary(boundaryName = null, error = {}) {
    tripDeadlockBoundary(
      this.#rt.element,
      boundaryName,
      error,
      () => this.#deadlockManager,
      () => createScope(this.#rt.scope, this.#rt.methods),
    );
  }

  /**
   * Trips a specific deadlock boundary container element inside this component.
   * @param {Element} container - The deadlock boundary element.
   * @param {Error|object} [error] - Error context passed to fallback template.
   */
  __tripBoundaryElement(container, error = {}) {
    if (!container) return;
    const compiled = getDeadlockBinding(container);
    if (compiled) {
      compiled.trip(error);
      return;
    }
    this.#deadlockManager.trip(container, error, createScope(this.#rt.scope, this.#rt.methods));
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
    resetDeadlockBoundary(this.#rt.element, boundaryName, () => this.#deadlockManager);
  }

  /** @returns {{ componentName: string, fileName: string|null, component: AvenxComponent }} */
  get $logContext() {
    const name = this.constructor?.name;
    return {
      componentName: name && name !== 'AvenxComponent' && name !== 'Object' ? name : this.name || 'Component',
      fileName: this.__filename || this.options?.__filename || null,
      component: this,
      exprLocations: this.options?.exprLocations || this.constructor?.__axExprLocations || null,
      template: this.#rt.template || this.constructor?.__template || this.constructor?.__source || null,
      source: this.constructor?.__source || this.#rt.template || null,
    };
  }
  /** @returns {boolean} */
  get $isMounted() { return this.#rt.isMounted; }
  /** @returns {boolean} */
  get $isUnmounted() { return this.#rt.isUnmounted; }
  /** @returns {Element|null} */
  get $element() { return this.#rt.element; }
  /** @returns {Element|null} */
  get el() { return this.$element; }
  /** @returns {Record<string, Element>} */
  get $refs() { return this.#rt.refs.resolve(this.#rt.element); }
  /** @returns {object} */
  get $slots() { return slotContents(this.#transcludedGroups); }
  /** @returns {object} */
  $inspect() {
    const groups = this.#transcludedGroups;
    const slots = [
      ...(Array.isArray(groups?.default) && groups.default.length > 0 ? ['default'] : []),
      ...Object.keys(groups?.named || {}),
    ];
    return {
      componentName: this.$logContext.componentName,
      props: serializeSafe(toRaw(this.props)),
      state: serializeSafe(toRaw(this.state)),
      computed: this.#rt.computed.keys(),
      slots,
      element: this.$element,
    };
  }
  /** @returns {object} */
  get $keepAlive() { return { clear: (componentName) => this.clearKeepAliveCache(componentName) }; }

  /**
   * Clears cached KeepAlive component instances.
   * @param {string} [pageName] - Optional component or page name to clear.
   * @returns {boolean}
   */
  clearKeepAliveCache(pageName) {
    return this.$app && typeof this.$app.clearKeepAliveCache === 'function' ? this.$app.clearKeepAliveCache(pageName) : false;
  }

  /**
   * Emits a custom event up to parent components with unified bubble options.
   * @param {string} eventName - Name of the event to emit.
   * @param {object} [detail] - Event details payload.
   * @param {object} [options] - Optional custom event options.
   */
  emit(eventName, detail = {}, options = {}) { emitEvent(this.$element, eventName, detail, options); }

  /**
   * Emits a composed custom event to parent components.
   * @param {string} eventName - Name of the event to emit.
   * @param {object} [detail] - Event details.
   */
  $emit(eventName, detail = {}) { this.emit(eventName, detail, { composed: true }); }

  /**
   * Reactively listens to changes in specific state values or getters.
   * @param {string|Function|Array<string|Function>} source - Watched source(s).
   * @param {Function} callback - Triggered when the value changes.
   * @param {object} [options] - Config options.
   * @returns {AvenxWatcher}
   */
  $watch(source, callback, options = {}) {
    const resolveSource = (src) => {
      if (typeof src === 'string') {
        return () => {
          let val = this.state;
          for (const seg of src.split('.')) {
            if (val === null || val === undefined) return undefined;
            val = val[seg];
          }
          return val;
        };
      }
      if (typeof src === 'function') return () => src.call(this);
      throw new Error('source element must be a string or a function');
    };
    const getter = Array.isArray(source)
      ? source.map(resolveSource)
      : typeof source === 'string' || typeof source === 'function'
        ? resolveSource(source)
        : (() => { throw new Error('source must be a string, function, or array of sources'); })();
    return this.watch(getter, callback, options);
  }

  /**
   * Reactively runs an immediate effect hook tied to the component lifecycle.
   * @param {Function} effect - Effect function to run immediately and track.
   * @param {object} [options] - Config options.
   * @returns {Function}
   */
  $watchEffect(effect, options = {}) {
    if (typeof effect !== 'function') throw new Error('effect must be a function');
    const watcher = new AvenxWatcher(() => effect.call(this), null, options);
    if (this.#rt.isUnmounted) {
      watcher.teardown();
      const stop = () => watcher.teardown();
      stop.watcher = watcher;
      return stop;
    }
    this._watchers.push(watcher);
    const stop = () => {
      watcher.teardown();
      const idx = this._watchers.indexOf(watcher);
      if (idx !== -1) this._watchers.splice(idx, 1);
    };
    stop.watcher = watcher;
    return stop;
  }

  /** @returns {string[]} */
  __computedKeys() { return computedKeys(this.#rt.computed); }
  /** @returns {object} */
  __methods() { return this.#rt.methods; }
  /** @returns {boolean} */
  __isIsolated() { return this.#rt.contracts.has('isolated'); }
  /** @returns {object} */
  __bridgeValues() { return this.#bridges; }
  /** @returns {boolean} */
  __hasImports() { return this.#hasImports; }
  /** @returns {object} */
  __importValues() { return this.#imports; }
  /** @returns {string[]} */
  __resourceNames() { return resourceNames(this.#resources); }
  /** @param {string} name @returns {any} */
  __readResource(name) { return readResource(this.#resources, name); }
  /** @returns {string} */
  __getTemplate() { return this.#rt.template; }
  /**
   * Evaluates one template expression against this component's scope.
   * @param {string} expression
   * @param {object} [extraScope]
   * @returns {any}
   */
  __evaluate(expression, extraScope = {}) {
    return evaluate(this.#rt.evaluator, this.#rt.scope, this.#rt.methods, this.state, expression, extraScope);
  }
  /** @returns {object} */
  __buildScope() { return buildScope(this.#rt.scope, this.#rt.methods); }

  /**
   * Renders the component template with current state.
   * @returns {string}
   */
  render() {
    const rt = this.#rt;
    const enableProfiling = !!(this.$app?.enableProfiling || (typeof window !== 'undefined' && window.__avenx_enable_profiling));
    return profile(enableProfiling, this.constructor.name, 'render', () =>
      renderWithBoundaries(
        rt.template,
        (html) => this.#renderer.render(html, (expr) => resolveTemplateExpression(rt.evaluator, rt.scope, rt.methods, this.state, expr), this.$logContext),
        (html, extraScope) =>
          this.#renderer.render(html, (expr) => resolveTemplateExpression(rt.evaluator, rt.scope, rt.methods, this.state, expr, extraScope), this.$logContext),
        (promise) => this.#scheduleSuspenseUpdate(promise),
        { timing: this.#getSuspenseTiming(), onUpdateNeeded: () => this.#forceSuspenseUpdate() },
      ),
    );
  }

  /** @returns {object} Registered string-renderer implementation. */
  #stringRenderer() { return requireStringRenderer(this.constructor.name, this.#rt.skeletonFailure); }
  /** @returns {TemplateRenderer} */
  get #renderer() {
    if (!this.#rendererInstance) this.#rendererInstance = new (this.#stringRenderer().TemplateRenderer)({ logContext: this.$logContext });
    return this.#rendererInstance;
  }
  /** @returns {DomPatcher} */
  get #patcher() {
    if (!this.#patcherInstance) this.#patcherInstance = new (this.#stringRenderer().DomPatcher)({ logContext: this.$logContext, component: this });
    return this.#patcherInstance;
  }
  /** @returns {ListManager} */
  get #listManager() {
    if (!this.#listManagerInstance) {
      this.#listManagerInstance = new (this.#stringRenderer().ListManager)(
        this.#rt.evaluator,
        this.#renderer,
        this.#rt.eventBinder,
        this.constructor.name,
        { logContext: this.$logContext, component: this },
      );
    }
    return this.#listManagerInstance;
  }
  /** @returns {DeferManager} */
  get #deferManager() {
    if (!this.#deferManagerInstance) {
      this.#deferManagerInstance = new (this.#stringRenderer().DeferManager)(
        this.#rt.evaluator,
        this.#renderer,
        this.#rt.eventBinder,
        this.constructor.name,
        this.#rt.eventExecutor,
        () => this.#rt.isUpdating,
      );
    }
    return this.#deferManagerInstance;
  }
  /** @returns {object} */
  get #portalManager() {
    if (!this.#portalManagerInstance) {
      this.#portalManagerInstance = new (this.#stringRenderer().PortalManager)(
        this.#rt.evaluator,
        this.#renderer,
        this.#rt.eventBinder,
        this.#rt.eventExecutor,
        { componentName: this.constructor.name, component: this, listManager: this.#listManager, deferManager: this.#deferManager },
      );
    }
    return this.#portalManagerInstance;
  }
  /**
   * @param {Node[]} nodes
   * @param {boolean} add
   */
  #togglePortalNodes(nodes, add) {
    if (!Array.isArray(nodes)) return;
    let hasChildHosts = false;
    for (const node of nodes) {
      if (node && node.nodeType === 1) {
        if (add) {
          node.__axPortalOwner = this;
          this.#portalRoots.add(node);
        } else {
          this.#portalRoots.delete(node);
          if (node.__axPortalOwner === this) delete node.__axPortalOwner;
        }
        if (!hasChildHosts && hasPortalComponentHost(node)) hasChildHosts = true;
      }
    }
    if (hasChildHosts && this.#rt.isMounted) this.__onChildPropsChanged();
  }
  /** @param {Node[]} nodes */
  __registerPortalNodes(nodes) { this.#togglePortalNodes(nodes, true); }
  /** @param {Node[]} nodes */
  __unregisterPortalNodes(nodes) { this.#togglePortalNodes(nodes, false); }
  /** @returns {Element[]} */
  __getPortalRoots() {
    if (this.#portalRoots.size === 0) return [];
    const alive = [];
    for (const node of this.#portalRoots) {
      if (node && node.isConnected !== false) alive.push(node);
      else this.#portalRoots.delete(node);
    }
    return alive;
  }
  /** @returns {DeadlockManager} */
  get __deadlockManager() { return this.#deadlockManager; }
  /** @returns {DeadlockManager} */
  get #deadlockManager() {
    if (!this.#deadlockManagerInstance) {
      this.#deadlockManagerInstance = createDeadlockManager(this.#rt.evaluator, () => this.#renderer, this.#rt.eventBinder, this.constructor.name);
    }
    return this.#deadlockManagerInstance;
  }

  /** Renders the component through the compiled program or string renderer. */
  update() { updateComponent(this, this.#rt, () => this.#renderProgram(), () => this.#validateForm()); }
  /** @returns {boolean} */
  get $compiled() { return this.#rt.program !== null; }
  /** @returns {string} */
  get $instanceId() { return this.$id; }
  /** @returns {AvenxComponent|null} */
  get $parentComponent() {
    let parentEl = this._getElement()?.parentNode;
    while (parentEl) {
      if (parentEl.__avenx_comp_instance && parentEl.__avenx_comp_instance !== this) return parentEl.__avenx_comp_instance;
      parentEl = parentEl.parentNode;
    }
    return this.$parent || null;
  }
  /** Renders through the compiled program. */
  #renderProgram() { renderProgramComponent(this, this.#rt); }
  /** Passes compiled child prop change notifications up to the owning page or app. */
  __onChildPropsChanged() {
    const parent = this.$parent;
    if (parent && typeof parent.__onChildPropsChanged === 'function') parent.__onChildPropsChanged();
    else if (this.$app && typeof this.$app.__onChildPropsChanged === 'function') this.$app.__onChildPropsChanged(this);
  }
  /** Performs the actual update/render of the component. */
  runUpdate() { runComponentUpdate(this, this.#rt); }
  /** @param {Function} [callback] @returns {Promise<void>|void} */
  $nextTick(callback) { return schedulerNextTick(callback); }
  /** @param {Function} [callback] @returns {Promise<void>|void} */
  nextTick(callback) { return this.$nextTick(callback); }
  /**
   * @param {string|symbol|Array<string|symbol>} [key]
   * @param {object} [target]
   */
  scheduleUpdate(key, target) { scheduleComponentUpdate(this, this.#rt, key, target); }

  /**
   * @param {Element} target
   * @param {boolean} [isRestore]
   */
  __setMountTarget(target, isRestore = false) {
    setMountTarget(this, target, isRestore, {
      initProvide: () => this.__initProvide(),
      initInjection: () => this.__initInjection(),
      setElement: (el) => { this.#rt.element = el; },
      setIsUnmounted: (val) => { this.#rt.isUnmounted = val; },
      resetDisposalScope: () => { this._scope = new DisposalScope(this.constructor.name); },
      setTranscludedGroups: (groups) => { this.#transcludedGroups = groups; },
    });
  }
  /** @param {string|null} name @returns {Node[]} */
  #getDefaultSlotChildren(name) { return getDefaultSlotChildren(this.#rt.element, name, () => this.render(), this.$logContext); }
  /** Fills `<slot>` elements with transcluded child nodes. */
  #fillSlots() {
    fillSlots(this.#rt.element, this.#transcludedGroups, (slot, template) => this.#renderScopedSlot(slot, template), (name) => this.#getDefaultSlotChildren(name));
  }
  /**
   * @param {Element} slotEl
   * @param {Element} templateEl
   * @returns {Node[]}
   */
  #renderScopedSlot(slotEl, templateEl) {
    return renderScopedSlot(
      slotEl,
      templateEl,
      (expr) => this._evaluate(expr),
      (html, extraScope) => {
        const parent = this.$parent || this;
        const evalFn = (expr) => parent._evaluate(expr, extraScope);
        return { html: this.#renderer.render(html, evalFn, parent.$logContext || this.$logContext), evaluate: evalFn };
      },
      (node, evalFn) => this.#patcher.applyDirectives(node, evalFn, this.$app),
    );
  }
  /** @param {NodeList|Array} virtualChildNodes */
  __updateTranscludedContent(virtualChildNodes) {
    this.#transcludedGroups = groupSlotChildren(virtualChildNodes);
    updateSlotContent(this.#rt.element, this.#transcludedGroups, {
      renderScoped: (slot, template) => this.#renderScopedSlot(slot, template),
      getFallback: (name) => this.#getDefaultSlotChildren(name),
      evaluate: (expr) => this._evaluate(expr),
      evaluateParent: (expr, scope) => (this.$parent || this)._evaluate(expr, scope),
      resolveExpression: (expr) => resolveTemplateExpression(this.#rt.evaluator, this.#rt.scope, this.#rt.methods, this.state, expr),
      patchElement: (slot, next, evalFn) => this.#patcher.patchElement(slot, next, evalFn, this.$app),
    });
  }

  /** Internal method called before the component is mounted to the DOM. */
  __beforeMount() {
    beforeMount(this, {
      triggerLifecycle: (hook) => this.#triggerLifecycle(hook),
      reportError: (err, origin, logged) => this.#reportError(err, origin, logged),
      setIsBeforeMounting: (val) => { this.#rt.isBeforeMounting = val; },
    });
  }
  /** Internal method called after the component is mounted to the DOM. */
  __afterMount() {
    afterMount(this, {
      triggerLifecycle: (hook) => this.#triggerLifecycle(hook),
      reportError: (err, origin, logged) => this.#reportError(err, origin, logged),
      resolveRefs: () => this.#rt.refs.resolve(this.#rt.element),
      getElement: () => this.#rt.element,
      getId: () => this.$id,
      setIsMounted: (val) => { this.#rt.isMounted = val; },
    });
  }
  /** @returns {Promise<void>|void} */
  unmount() {
    return unmountComponent(this, {
      isUnmounted: this.#rt.isUnmounted,
      isUnmounting: this.#isUnmounting,
      unmountPromise: this.#unmountPromise,
      lifecycle: this.#lifecycle,
      setIsUnmounting: (val) => { this.#isUnmounting = val; },
      setUnmountPromise: (p) => { this.#unmountPromise = p; },
    });
  }
  /** @returns {Promise<void>|void} Alias for unmount(). */
  destroy() { return this.unmount(); }
  /** @returns {Promise<void>|void} Alias for unmount(). */
  $destroy() { return this.unmount(); }
  /** Performs synchronous teardown and DOM clearing of the component. */
  __performTeardown() {
    const rt = this.#rt;
    performTeardown(this, {
      eventBinder: rt.eventBinder,
      eventExecutor: rt.eventExecutor,
      element: rt.element,
      getId: () => this.$id,
      triggerLifecycle: (hook) => this.#triggerLifecycle(hook),
      renderWatcher: this.renderWatcher,
      deferManager: this.#deferManagerInstance,
      portalManager: this.#portalManagerInstance,
      suspenseTiming: this.#suspenseTimingInstance,
      templateInstance: rt.templateInstance,
      resetRenderFlags: () => {
        this.#deferManagerInstance = null;
        this.#portalManagerInstance = null;
        this.#portalRoots.clear();
        this.#suspenseTimingInstance = null;
        rt.templateInstance = null;
        rt.activeFallbackBoundaries.clear();
        rt.fallbackRetryQueued = false;
        rt.postRenderQueued = false;
        rt.beforeRenderFired = false;
        this.#validateQueued = false;
        this.#formFields.clear();
      },
      injectedAncestors: this._injectedAncestors,
      clearInjectedAncestors: () => { this._injectedAncestors = []; },
      watchers: this._watchers,
      clearWatchers: () => { this._watchers = []; },
      scope: this._scope,
      stateHandler: this._stateHandler,
      propsHandler: this._propsHandler,
      resources: this.#resources,
      refs: rt.refs,
      patcher: this.#patcherInstance || (hasStringRenderer() ? this.#patcher : null),
      reportError: (err, origin) => this.#reportError(err, origin),
      clearElement: () => { rt.element = null; },
      resetMountFlags: () => {
        rt.isMounted = false;
        this.#isUnmounting = false;
        rt.isUnmounted = true;
        this.#unmountPromise = null;
      },
    });
  }

  /** Called before the component leaves the DOM. */
  onBeforeLeave() {}
  /** Called when the component is mounted to the DOM and enters. */
  onEnter() {}
  /** Called when the component is unmounted and leaves the DOM. */
  onLeave() {}
  /** @param {object} newProps */
  setProps(newProps) { applyComponentProps(this.props, newProps); }
  /** @returns {object|null} */
  get $router() {
    if (this.$app?.router) return this.$app.router;
    if (typeof window !== 'undefined' && window.__avenx_routers) {
      const routers = Array.from(window.__avenx_routers);
      if (routers.length) return routers[routers.length - 1];
    }
    requireRouter();
    return null;
  }
  /** @returns {object} */
  get $route() {
    if (this.$router?.currentRoute?.hash) return this.$router.currentRoute;
    if (typeof window !== 'undefined' && window.__avenx_routers) {
      const routers = Array.from(window.__avenx_routers);
      for (let i = routers.length - 1; i >= 0; i--) {
        if (routers[i].currentRoute?.hash) return routers[i].currentRoute;
      }
    }
    return { hash: '', path: '', page: '', params: {}, query: {}, meta: {} };
  }
  /**
   * @param {string} expression
   * @param {object} [extraScope]
   * @returns {any}
   */
  _evaluate(expression, extraScope = {}) {
    return evaluate(this.#rt.evaluator, this.#rt.scope, this.#rt.methods, this.state, expression, extraScope);
  }
  /** @returns {Element|null} */
  _getElement() { return this.#rt.element; }
  /** @returns {object} */
  _getBridges() { return this.#bridges; }
  /** @returns {Set<string>} */
  get contracts() { return this.#rt.contracts; }
  /** @returns {object} */
  _getTranscludedGroups() { return this.#transcludedGroups; }
  /** @param {Element|string} target */
  mount(target) { mountComponent(this, this.#lifecycle, target); }
  /** Initializes injected properties from ancestors. */
  __initInjection() { initComponentInjection(this); }
  /** Initializes provided properties as a reactive proxy. */
  __initProvide() { initComponentProvide(this); }
  /**
   * @param {string} key
   * @param {AvenxComponent} child
   */
  __registerInjectingChild(key, child) {
    if (!this._injectingChildren) this._injectingChildren = new Map();
    let children = this._injectingChildren.get(key);
    if (!children) this._injectingChildren.set(key, (children = new Set()));
    children.add(child);
  }
  /**
   * @param {string} key
   * @param {AvenxComponent} child
   */
  __unregisterInjectingChild(key, child) { this._injectingChildren?.get(key)?.delete(child); }
  /** Notifies registered injecting child components that a provided value shifted. */
  __notifyInjectingChildren() {
    if (!this._injectingChildren) return;
    for (const children of this._injectingChildren.values()) {
      for (const child of children) child.scheduleUpdate();
    }
  }
  /** Re-evaluates the provide option and updates `_providedState`. */
  __updateProvidedState() { updateProvidedState(this); }
  /** @param {string} key @returns {any} */
  _getScopeValue(key) { return getScopeValue(this, key, this.#rt.methods, this.#bridges); }
  /** @returns {AvenxApp|null} */
  get $app() {
    if (this._app) return this._app;
    if (this.$parent) return this.$parent.$app;
    let parentEl = this.$element?.parentNode;
    while (parentEl) {
      const comp = parentEl.__avenx_comp_instance;
      if (comp) {
        if (comp._app) return comp._app;
        if (comp.$parent?.$app) return comp.$parent.$app;
      }
      parentEl = parentEl.parentNode;
    }
    return null;
  }
  /** @param {AvenxApp} app */
  set $app(app) { this._app = app; }

  /** @param {string} hookName */
  #triggerLifecycle(hookName) {
    triggerLifecycle(this, hookName, globalMixins, this.#rt.methods, {
      scope: this._scope,
      reportError: (err, hook, msg) => this.#reportError(err, hook, msg),
    });
  }
  /** @returns {AvenxComponent|null} */
  #getErrorParent() { return resolveErrorParent(this.#rt.element, this.$parent, this.$app); }
  /** @param {AvenxComponent} source @returns {object} */
  #errorBoundary(source) {
    const rt = this.#rt;
    return {
      hooks: () => collectErrorCapturedHooks(globalMixins, rt.methods, this.onErrorCaptured, (fn) => fn.bind(this), source),
      next: () => this.#getErrorParent()?.#errorBoundary(source),
      name: () => (this.constructor && this.constructor.name) || 'component',
      hasFallback: () =>
        rt.templateInstance
          ? Boolean(rt.templateInstance.findBoundaryForElement(OpKind.ERROR_BOUNDARY, source?.#rt.element))
          : /<template data-ax-error-fallback[^>]*>/i.test(rt.template),
      handle: (error, sourceElement = null) => this.#handleComponentError(error, sourceElement),
    };
  }
  /**
   * @param {string} html
   * @param {object|null} [extraScope]
   */
  #renderBoundaryFallback(html, extraScope = null) { renderBoundaryFallback(this, this.#rt, html, extraScope); }
  /**
   * @param {Element} boundaryEl
   * @param {string} html
   * @param {object|null} [extraScope]
   */
  #renderScopedBoundaryFallback(boundaryEl, html, extraScope = null) { renderScopedBoundaryFallback(this, this.#rt, boundaryEl, html, extraScope); }
  /** @returns {SuspenseTiming|null} */
  #getSuspenseTiming() {
    if (!this.#suspenseTimingInstance && this.#rt.template.includes('data-ax-suspense-id')) {
      this.#suspenseTimingInstance = new SuspenseTiming();
    }
    return this.#suspenseTimingInstance;
  }
  /** Enforces pending `<@suspense min-duration>` holds containing `<@for>`. */
  #applyDeferredSuspenseHolds() {
    applyDeferredSuspenseHolds(this.#rt.element, this.#suspenseTimingInstance, (el, html) => this.#renderScopedBoundaryFallback(el, html));
  }
  /** Forces a re-evaluation of the component render watcher from suspense timers. */
  #forceSuspenseUpdate() {
    if (this.#rt.isUnmounted || !this.#rt.element) return;
    if (this.renderWatcher) this.renderWatcher.dirty = true;
    this.update();
  }
  /** @param {Promise<any>} promise */
  #scheduleSuspenseUpdate(promise) { scheduleSuspenseUpdate(this.#pendingPromises, promise, () => this.#forceSuspenseUpdate()); }
  /**
   * @param {Error} error
   * @param {string} origin
   * @param {boolean|string} [logged]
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
   * @param {Promise<any>} promise
   * @param {Element|null} [sourceElement]
   */
  #suspend(promise, sourceElement = null) {
    const rt = this.#rt;
    suspendRendering(
      rt.element,
      rt.template,
      promise,
      {
        isCompiled: Boolean(rt.templateInstance),
        findCompiledBoundary: (src) => rt.templateInstance?.findBoundaryForElement(OpKind.SUSPENSE, src) || null,
        renderFallback: (html) => this.#renderBoundaryFallback(html),
        renderScopedFallback: (boundaryEl, html) => this.#renderScopedBoundaryFallback(boundaryEl, html),
        scheduleUpdate: (pending) => this.#scheduleSuspenseUpdate(pending),
        suspendParent: (pending) => {
          const parent = rt.templateInstance ? this.#getErrorParent() : this.$parent;
          if (!parent) return false;
          parent.#suspend(pending, rt.element);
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
   * @param {Error} error
   * @param {Element|null} [sourceElement]
   */
  #handleComponentError(error, sourceElement = null) {
    const rt = this.#rt;
    handleComponentError(
      rt.element,
      rt.template,
      error,
      {
        isCompiled: Boolean(rt.templateInstance),
        findCompiledBoundary: (src) => rt.templateInstance?.findBoundaryForElement(OpKind.ERROR_BOUNDARY, src) || null,
        parentBoundary: () => this.#getErrorParent()?.#errorBoundary(this),
        reportError: (failure, origin) => this.#reportError(failure, origin),
        renderFallback: (html, scope) => this.#renderBoundaryFallback(html, scope),
        renderScopedFallback: (boundaryEl, html, scope) => this.#renderScopedBoundaryFallback(boundaryEl, html, scope),
        handleParentError: (failure) => {
          if (this.$parent) this.$parent.#handleComponentError(failure, rt.element);
          else this.#reportError(failure, 'ErrorBoundary');
        },
        clearSuspenseForElement: (el) => {
          if (!this.#suspenseTimingInstance) return;
          let cur = el;
          while (cur && cur !== rt.element) {
            const sid = cur.getAttribute?.('data-ax-suspense-id');
            if (sid) this.#suspenseTimingInstance.clearBoundary(sid);
            cur = cur.parentElement || cur.parentNode;
          }
        },
      },
      sourceElement,
    );
  }

  /** @param {object} mixin */
  static mixin(mixin) { if (mixin && typeof mixin === 'object') globalMixins.push(mixin); }
  /** Resets/clears the global mixins list. */
  static clearMixins() { globalMixins.length = 0; }
  /** @param {object} [options] @returns {Function} */
  static extend(options = {}) { return extendComponent(this, options); }
}
