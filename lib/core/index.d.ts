// Type definitions for Avenx-JS core runtime
// Project: Avenx-JS
// Definitions by: Avenx Team

/**
 * Base class for all route guards in Avenx.
 */

export interface GuardControlObject {
  cancel?: boolean;
  silent?: boolean;
  redirect?: string;
  state?: Record<string, any>;
}

export type GuardResult = boolean | string | GuardControlObject | Promise<boolean | string | GuardControlObject>;
/**
 * The capabilities a route guard is given when it runs.
 *
 * Constructed by the router, once per navigation. It exposes the application's
 * bridges and the router asking, and deliberately exposes no browser globals:
 * a guard that needs one reads it through a bridge.
 */
export class GuardContext {
  constructor(options?: { bridges?: Record<string, any>; app?: any; router?: any });
  /** Registered bridges, by name. */
  bridges: Record<string, any>;
  /** The application instance, when the router has one. */
  app: any | null;
  /** The router performing this navigation. */
  router: any | null;
  /** Looks a bridge up by name; undefined when it is not registered. */
  bridge<T = any>(name: string): T | undefined;
}

export class AvenxGuard {
  /**
   * Guards are constructed by the router with the context for the
   * navigation being decided.
   */
  constructor(context?: GuardContext);
  /** The capabilities this guard was given. */
  $context: GuardContext;
  /** The application's bridges, by name. */
  readonly $bridges: Record<string, any>;
  /** Looks a bridge up by name; undefined when it is not registered. */
  $bridge<T = any>(name: string): T | undefined;
  /**
   * Determines whether the route can be activated.
   * Can return a boolean, a redirect string, control object,
   * or a Promise resolving to either.
   * @param to Target route information.
   * @param from Current route information.
   * @param context The capabilities for this navigation, also on `this.$context`.
   */
  canActivate(
    to: { hash: string; page: string; params: Record<string, any> },
    from: { hash: string; page: string; params: Record<string, any> } | null,
    context?: GuardContext,
  ): GuardResult;
  canDeactivate?(
    current: { hash: string; page: string; params: Record<string, any> },
    next: { hash: string; page: string; params: Record<string, any> },
  ): boolean | Promise<boolean>;
}

/**
 * Base class for all Avenx components.
 * Manages state, reactivity, rendering, and lifecycle.
 */
export class AvenxComponent<S extends Record<string, any> = Record<string, any>> {
  /**
   * The reactive state proxy of the component.
   * When a generic state shape `S` is provided, this property is fully typed.
   */
  state: S;

  /**
   * The reactive props of the component.
   */
  props: Record<string, any>;

  /**
   * The component instance that mounted this component, or null for root components.
   */
  readonly $parent: AvenxComponent<any> | null;

  /**
   * Unique stable instance identifier for the component.
   */
  readonly $id: string;

  /**
   * Unique stable instance identifier for the component (alias of $id).
   */
  readonly $instanceId: string;

  /**
   * The enclosing parent component instance in the rendered component hierarchy, or null for root components.
   */
  readonly $parentComponent: AvenxComponent<any> | null;

  /**
   * Template refs collected from `data-ax-ref` markers.
   * Resolves to a component instance when the host element has `__avenx_comp_instance`, otherwise the DOM element.
   */
  readonly $refs: Record<string, Element | AvenxComponent<any> | undefined>;

  /**
   * True while the component is mounted in the DOM.
   */
  readonly $isMounted: boolean;

  /**
   * True after the component has been unmounted.
   */
  readonly $isUnmounted: boolean;

  /**
   * True when this component renders through a compiled render program.
   *
   * The compiler emits a program for every template it can compile
   * exhaustively; a template using a construct the program runtime does not
   * implement (a `<@for>`, a child component, a slot, a suspense or error
   * boundary) renders through the string renderer instead. Both produce the
   * same DOM -- the difference is that a compiled component updates only the
   * bindings whose dependencies changed, while the string renderer re-renders
   * the whole template.
   *
   * Read-only and informational. Which path a component takes is decided at
   * build time and cannot be set from application code.
   */
  readonly $compiled: boolean;

  /**
   * Helpers for inspecting whether the parent provided slot content.
   */
  readonly $slots: {
    /**
     * Returns true when content was provided for the named slot (or the default slot).
     * @param slotName Named slot, or `default` / omitted for the default slot.
     */
    has(slotName?: string): boolean;
  };

  /**
   * Programmatically clear cached KeepAlive component instances.
   */
  readonly $keepAlive: {
    clear(componentName?: string): boolean;
  };

  /**
   * Helper method to clear cached KeepAlive component instances.
   * @param pageName Optional component or page name to clear from cache.
   */
  clearKeepAliveCache(pageName?: string): boolean;

  /**
   * The component's root DOM element, or null before mount / after unmount.
   */
  readonly $element: Element | null;

  /**
   * Alias of $element. The component's root DOM element, or null before mount / after unmount.
   */
  readonly el: Element | null;

  /**
   * The application instance this component belongs to.
   */
  readonly $app?: AvenxApp;

  /**
   * Diagnostic context used when the component reports a warning or error.
   */
  readonly $logContext: {
    componentName: string;
    fileName: string | null;
    component: AvenxComponent<any>;
  };

  /**
   * Returns a diagnostic snapshot of the component for runtime debugging.
   * Props and state are sanitized clones; `element` is the live root element.
   * Computed properties are listed by key only, so inspecting never evaluates them.
   */
  $inspect(): {
    componentName: string;
    props: Record<string, any>;
    state: Record<string, any>;
    computed: string[];
    slots: string[];
    element: Element | null;
  };

  /**
   * Emits a custom DOM event from the component's root element.
   * @param eventName Name of the event to emit.
   * @param detail Event detail payload.
   * @param options Custom event options.
   */
  emit(eventName: string, detail?: any, options?: CustomEventInit): void;

  /**
   * Emits a composed custom event to parent components.
   * @param eventName Name of the event to emit.
   * @param detail Event detail payload.
   */
  $emit(eventName: string, detail?: any): void;

  /**
   * Schedules an asynchronous update in the next microtask flush.
   */
  scheduleUpdate(): void;

  /**
   * Performs the synchronous render and DOM patch for this component.
   */
  runUpdate(): void;

  /**
   * Unmounts the component and tears down watchers and resources.
   * Alias for {@link AvenxComponent#unmount}.
   */
  $destroy(): void | Promise<void>;

  /**
   * Trips a named `<@deadlock>` boundary in this component's DOM tree,
   * rendering its fallback template.
   * @param boundaryName Boundary name, or null for the first boundary.
   * @param error Error context passed to the fallback template.
   */
  $tripDeadlockBoundary(boundaryName?: string | null, error?: Error | object): void;

  /**
   * Resets a named `<@deadlock>` boundary in this component's DOM tree.
   * @param boundaryName Boundary name, or null for the first boundary.
   */
  $resetDeadlockBoundary(boundaryName?: string | null): void;

  /**
   * The active route details.
   */
  readonly $route: {
    hash: string;
    path: string;
    /** What follows a second `#` in the route hash, decoded and without the `#`, or `''`. */
    fragment: string;
    page: string;
    params: Record<string, any>;
    query: Record<string, string | boolean | number | Array<string | boolean | number>>;
    meta: Record<string, any>;
  };

  /**
   * The router this component's application initialised, if any.
   *
   * Use it to navigate from inside an action: `this.$router.navigate('#/home')`.
   * Null when routing is installed but the application never called `initRouter`.
   * Throws AVX_R39 when no router capability is linked and no active router exists.
   */
  readonly $router: AvenxRouter | null;

  /**
   * Runs after the current reactive DOM update flush completes.
   * With a callback, invokes it after the flush. Without a callback, returns a Promise.
   */
  $nextTick(callback: () => void): void;
  $nextTick(): Promise<void>;

  /**
   * Alias for {@link AvenxComponent#$nextTick}.
   */
  nextTick(callback: () => void): void;
  nextTick(): Promise<void>;

  /**
   * Keys or mappings to share reactively with descendant components.
   */
  provide?: Record<string, any> | (() => Record<string, any>) | string[];

  /**
   * Keys or mappings injected from ancestor components.
   * Object values may be provide-key strings or `{ from?, default }` configs.
   */
  inject?:
    | Record<string, string | { from?: string; default?: any }>
    | (() => Record<string, string | { from?: string; default?: any }>)
    | string[];

  /**
   * @param initialState Initial component state variables.
   * @param computed Map of computed properties to their expression strings.
   * @param bridges Global reactive bridges injected into this component.
   * @param template Compiled HTML template string.
   * @param methods Component action methods.
   * @param props Input properties passed down from parent.
   */
  constructor(
    initialState?: S,
    computed?: Record<string, string>,
    bridges?: Record<string, any>,
    template?: string,
    methods?: Record<string, string | Function>,
    props?: Record<string, any>,
  );

  /**
   * Renders the component HTML template using current state.
   */
  render(): string;

  /**
   * Patches the DOM to update the component UI.
   */
  update(): void;

  /**
   * Mounts the component to a target DOM node or selector.
   * @param target Target element or selector string.
   */
  mount(target: Element | string): void;

  /**
   * Unmounts the component from the DOM and runs lifecycle cleanup.
   */
  unmount(): void | Promise<void>;

  /**
   * Called before the component leaves the DOM. Can return a Promise to delay DOM removal.
   */
  onBeforeLeave?(): void | Promise<void>;

  /**
   * Called when the component is mounted and enters the DOM.
   */
  onEnter?(): void;

  /**
   * Called when the component leaves the DOM and unmounts.
   */
  onLeave?(): void;

  /**
   * Updates the component's props and triggers an update if they changed.
   * @param newProps The new props to apply.
   */
  setProps(newProps: Record<string, any>): void;

  /**
   * Component mount lifecycle hook (action).
   */
  onMount?(): void;

  /**
   * Component update lifecycle hook (action).
   */
  onUpdate?(): void;

  /**
   * Component before update lifecycle hook (action).
   */
  onBeforeUpdate?(): void;

  /**
   * Component unmount lifecycle hook (action).
   */
  onUnmount?(): void;

  /**
   * Component activated from keep-alive cache hook.
   */
  onActivate?(params?: Record<string, any>): void;

  /**
   * Component deactivated/cached hook.
   */
  onDeactivate?(): void;

  /**
   * Programmatically registers a watcher on a reactive expression/function.
   * @param getter Evaluation function returning value to watch.
   * @param callback Triggers when the value changes.
   * @param options Config options.
   */
  watch(
    getter: () => any,
    callback: (newValue: any, oldValue: any) => void,
    options?: {
      immediate?: boolean;
      lazy?: boolean;
      deep?: boolean;
      debounce?: number;
      throttle?: number;
      flush?: 'pre' | 'post' | 'sync';
    },
  ): AvenxWatcher;

  /**
   * Reactively listens to changes in specific state values or getters.
   * @param source State property key string, getter function, or array of sources.
   * @param callback Triggered when value changes.
   * @param options Config options.
   */
  $watch(
    source: string | (() => any) | Array<string | (() => any)>,
    callback: (newValue: any, oldValue: any) => void,
    options?: {
      immediate?: boolean;
      lazy?: boolean;
      deep?: boolean;
      debounce?: number;
      throttle?: number;
      flush?: 'pre' | 'post' | 'sync';
    },
  ): AvenxWatcher;

  /**
   * Reactively runs an immediate effect hook that automatically tracks dependencies and re-runs on state mutation.
   * Automatically registers watcher in _watchers and tears it down on unmount.
   * @param effect Effect function to run immediately and track.
   * @param options Config options.
   * @returns Stop handle function.
   */
  $watchEffect(
    effect: () => void,
    options?: {
      lazy?: boolean;
      deep?: boolean;
      debounce?: number;
      throttle?: number;
      flush?: 'pre' | 'post' | 'sync';
      name?: string;
    },
  ): () => void;

  /**
   * Evaluates validation rules for an element and updates state.$validation.
   * @param el Element to validate.
   */
  $validateElement(el: Element): string[];

  /**
   * Validates every field, marks the form submitted, starts the asynchronous
   * rules that have no answer for the current value and waits for them.
   * Resolves to whether the form is valid, and to `false` when the component
   * is unmounted meanwhile.
   */
  $validate(): Promise<boolean>;

  /**
   * Clears `touched`, `dirty`, and `submitted` flags and re-baselines each
   * validated field to its current control value.
   */
  $resetValidation(): void;

  /**
   * Internal method to set mount target element.
   * @param target
   * @private
   */
  __setMountTarget(target: Element): void;

  /**
   * Internal lifecycle callback after mount is completed.
   * @private
   */
  __afterMount(): void;

  /**
   * Retrieves the component root element.
   * @protected
   */
  _getElement(): Element | null;

  /**
   * Retrieves bridges available to the component.
   * @protected
   */
  _getBridges(): Record<string, any>;

  /**
   * Retrieves the transcluded groups for this component.
   * @protected
   */
  _getTranscludedGroups(): Record<string, any>;

  /**
   * Helper method to programmatically create component subclasses without ES class boilerplate.
   * @param options Component definition options.
   * @returns A new component subclass.
   */
  static extend<
    S extends Record<string, any> = Record<string, any>,
    M extends Record<string, Function> = Record<string, Function>,
    C extends Record<string, any> = Record<string, any>,
    P extends Record<string, any> = Record<string, any>,
  >(
    options?: ComponentExtendOptions<S, M, C, P>,
  ): typeof AvenxComponent & (new (bridges?: Record<string, any>, props?: P) => AvenxComponent<S> & M & C);

  /**
   * Registers a global mixin.
   * @param mixin The mixin definition.
   */
  static mixin(mixin: Record<string, any>): void;

  /**
   * Resets/clears the global mixins list.
   */
  static clearMixins(): void;
}

/**
 * Options accepted by {@link AvenxComponent.extend}.
 */
export interface ComponentExtendOptions<
  S extends Record<string, any> = Record<string, any>,
  M extends Record<string, Function> = Record<string, Function>,
  C extends Record<string, any> = Record<string, any>,
  P extends Record<string, any> = Record<string, any>,
> {
  name?: string;
  state?: S | (() => S);
  data?: S | (() => S);
  computed?: C;
  methods?: M;
  template?: string;
  props?: P;
  styles?: Record<string, string>;
  resources?: Record<string, any>;
  watch?: Record<
    string,
    | ((newVal: any, oldVal: any) => void)
    | { handler: (newVal: any, oldVal: any) => void; immediate?: boolean; deep?: boolean }
  >;
  provide?: Record<string, any> | (() => Record<string, any>) | string[];
  inject?:
    | Record<string, string | { from?: string; default?: any }>
    | (() => Record<string, string | { from?: string; default?: any }>)
    | string[];
  contracts?: string[] | Set<string>;
  options?: Record<string, any>;
  onBeforeMount?(): void;
  onMount?(): void;
  onBeforeUpdate?(): void;
  onUpdate?(): void;
  onUnmount?(): void;
  onActivate?(params?: Record<string, any>): void;
  onDeactivate?(): void;
  onErrorCaptured?(error: Error): boolean | void;
  onEnter?(): void;
  onLeave?(): void;
  onBeforeLeave?(): void | Promise<void>;
  [key: string]: any;
}

/**
 * AvenxPage is a specialized component that can host child components.
 * It automatically mounts child components defined in its template via [data-avenx-comp].
 */
export class AvenxPage<S extends Record<string, any> = Record<string, any>> extends AvenxComponent<S> {
  /**
   * @param initialState Initial page state.
   * @param computed Page computed properties.
   * @param bridges Page shared bridges.
   * @param template Page HTML template.
   * @param methods Page methods / lifecycle actions.
   * @param componentRegistry Component class registry map.
   */
  constructor(
    initialState?: S,
    computed?: Record<string, string>,
    bridges?: Record<string, any>,
    template?: string,
    methods?: Record<string, string | Function>,
    componentRegistry?: Map<string, typeof AvenxComponent>,
    props?: Record<string, any>,
  );
}

/**
 * Built-in component for high-performance virtualized list rendering.
 */
export class VirtualList extends AvenxComponent<any> {
  constructor(bridges?: Record<string, any>, props?: Record<string, any>);
  currentPage: number;
  goToPage(targetPage: number): void;
  nextPage(): void;
  prevPage(): void;
  /** Brings the row at a zero-based index into view. */
  scrollToIndex(index: number, options?: { align?: 'start' | 'center' | 'end' | 'nearest' }): void;
}

export interface RouterA11yOptions {
  /**
   * Whether to shift focus to the new page or target after navigation (default is true).
   */
  focusOnNavigate?: boolean;

  /**
   * Whether to announce the route title change to screen readers via a live region (default is true).
   */
  announceRouteChanges?: boolean;

  /**
   * Optional CSS selector to target for focus (default is '[data-ax-page-heading]').
   */
  focusTarget?: string;
}

/** A scroll position recorded for a history entry, in pixels. */
export interface RouterScrollPosition {
  left: number;
  top: number;
}

/**
 * Where to scroll: an offset, or an element (`el`, a selector or the element itself).
 * `behavior` is passed on to the browser.
 */
export type RouterScrollTarget =
  | { top?: number; left?: number; behavior?: ScrollBehavior; el?: undefined }
  | { el: string | Element; behavior?: ScrollBehavior };

/** The route passed to `scrollBehavior`. */
export interface RouterScrollRoute {
  hash: string;
  path: string;
  /** What follows a second `#` in the route hash, decoded and without the `#`, or `''`. */
  fragment: string;
  page: string | null;
  params: Record<string, any>;
  query: Record<string, string | boolean | number | Array<string | boolean | number>>;
  meta: Record<string, any>;
}

/**
 * Called after the page of a navigation has mounted. `saved` is the position recorded for the
 * history entry on Back, Forward and reload, otherwise `null`. Returning nothing leaves the
 * scroll alone. The result of a promise is dropped when a newer navigation has started.
 */
export type RouterScrollBehavior = (
  to: RouterScrollRoute,
  from: RouterScrollRoute | null,
  saved: RouterScrollPosition | null,
) => RouterScrollTarget | false | null | void | Promise<RouterScrollTarget | false | null | void>;

/**
 * Configuration options for the AvenxRouter.
 */
export interface AvenxRouterOptions {
  /**
   * Optional path prefix for all routes (e.g. 'app').
   */
  prefix?: string;

  /**
   * Optional custom navigation delegate.
   */
  delegate?: NavigationDelegate;

  /**
   * Navigation mode ('hash' | 'memory').
   */
  mode?: 'hash' | 'memory' | 'out-in' | 'simultaneous' | string;
  transition?: string;
  /** Transition order when mode already selects a navigation delegate. */
  transitionMode?: 'out-in' | 'simultaneous';

  /**
   * Initial hash string for memory navigation delegate.
   */
  initialHash?: string;

  /**
   * The time in milliseconds to wait before a route guard execution times out (default is 5000ms).
   */
  guardTimeout?: number;

  /**
   * The target hash path to redirect to if a route guard times out (e.g. '#/').
   */
  guardTimeoutRedirect?: string;

  /**
   * A string prepended to every resolved route title.
   */
  titlePrefix?: string;

  /**
   * A string appended to every resolved route title (e.g. ' — MyApp').
   */
  titleSuffix?: string;

  /**
   * Decides where to scroll once a navigation has mounted its page. Without it the router
   * restores the recorded position on Back, Forward and reload, scrolls to the element named by
   * a fragment, and otherwise scrolls to the top. `false` turns scrolling off.
   */
  scrollBehavior?: RouterScrollBehavior | false;

  /**
   * The element this router scrolls, or a selector for it. Default is the window.
   */
  scrollElement?: string | Element;

  /**
   * An older, simpler scroll setting. Used only when `scrollBehavior` is not set.
   * - `'top'`: scroll to (0, 0) on every navigation, Back and Forward included
   * - `'auto'`: restore the last saved position for the target hash, otherwise scroll to top
   * - `'manual'`: do not change scroll position
   */
  scrollRestoration?: 'top' | 'auto' | 'manual';

  /**
   * Accessibility options for focus management and route announcements.
   */
  a11y?: RouterA11yOptions;
}

/**
 * Definition object for a single route entry.
 */
export interface AvenxRouteDefinition {
  /**
   * The registered page name to mount for this route.
   */
  page?: string;

  /**
   * Optional layout page name or component class shared by this route's children.
   */
  layout?: string | typeof AvenxComponent;

  /**
   * Nested route definitions. Array entries include their relative path.
   */
  children?: Array<AvenxRouteDefinition & { path: string }> | Record<string, string | AvenxRouteDefinition>;

  /**
   * Optional guards to evaluate before activating this route.
   */
  guards?: Array<typeof AvenxGuard | AvenxGuard | string | ((...args: any[]) => any)>;

  /**
   * Optional page title. Can be a static string or a function receiving
   * the parsed route params and returning a string.
   */
  title?: string | ((params: Record<string, any>) => string);

  /**
   * Optional transition name for page enter/leave animations.
   */
  transition?: string;
  mode?: 'out-in' | 'simultaneous';

  /**
   * Keeps the page instance in the LRU cache instead of unmounting it on leave.
   * An object sets its eviction priority: when the cache is full, the least recently
   * used page of the lowest priority present is evicted. `true` means `{ priority: 'normal' }`.
   */
  keepAlive?: boolean | { priority?: 'low' | 'normal' | 'high' };

  /**
   * Rebuilds the page when a path parameter changes, instead of updating the
   * parameters of the mounted instance. A change to the query string or the
   * fragment never rebuilds it. Cannot be combined with `keepAlive` (AVX_R43).
   */
  remountOnParams?: boolean;

  /**
   * Arbitrary data for this route, readable as `$route.meta`.
   */
  meta?: Record<string, any>;

  /**
   * Navigates to this hash (or computes one from `params`) instead of activating a page.
   */
  redirect?: string | ((params: Record<string, any>) => string | Promise<string>);

  /**
   * Optional async loader function returning a page component or module.
   */
  loader?: () => Promise<any>;

  /**
   * Optional loading placeholder shown while resolving a lazy route.
   */
  loading?: string | HTMLElement | (() => string | HTMLElement);

  /**
   * Alias for `loading`.
   */
  loadingPlaceholder?: string | HTMLElement | (() => string | HTMLElement);
}

/**
 * Base abstract class defining the navigation delegate interface.
 */
export class NavigationDelegate {
  getHash(): string;
  setHash(hash: string, options?: { replace?: boolean }): void;
  back(): void;
  forward(): void;
  go(delta: number): void;
  /**
   * Position of the current history entry, or `null` when the delegate cannot
   * tell. Only differences between positions are meaningful.
   */
  getHistoryIndex(): number | null;
  /**
   * Optional. How the current history entry was reached, or `undefined` when the delegate cannot tell. The
   * router restores a scroll position only on `'traverse'`.
   */
  readonly navigationType?: 'new' | 'replace' | 'traverse';
  /**
   * Optional. Told about the router's scroll policy on every navigation. `snapshot` returns the positions
   * to keep across a reload, or is `null` when the router does not scroll.
   * @returns The positions kept under `key` earlier, if any.
   */
  trackScroll?(key: string, snapshot: (() => object) | null, ownsWindow: boolean): object | null | undefined;
  onHashChange(callback: (hash: string) => void): () => void;
  onLinkClick(callback: (route: string) => void): () => void;
  setTitle(title: string): void;
  registerRouter(router: any): void;
  unregisterRouter(router: any): void;
  getActiveRouters(): Set<any>;
  destroy(): void;
}

/**
 * Browser navigation delegate interacting with window, location, and history.
 */
export class BrowserNavigationDelegate extends NavigationDelegate {
  hashListeners: Set<(hash: string) => void>;
  linkClickListeners: Set<(route: string) => void>;
  onWindowHashChange: () => void;
  onWindowClick: (e: any) => void;
  onWindowPageHide: () => void;
  onWindowScroll: () => void;
}

/**
 * In-memory navigation delegate for Node.js / SSR / headless environments.
 */
export class MemoryNavigationDelegate extends NavigationDelegate {
  history: string[];
  cursorIndex: number;
  currentHash: string;
  title: string;
  hashListeners: Set<(hash: string) => void>;
  linkClickListeners: Set<(route: string) => void>;
  activeRouters: Set<any>;
  constructor(initialHash?: string);
}

/**
 * Factory function creating a navigation delegate based on options.
 */
export function createNavigationDelegate(options?: AvenxRouterOptions): NavigationDelegate;

/**
 * AvenxRouter handles hash-based routing for the application.
 * It maps URL hashes to specific Page components.
 */
export class AvenxRouter {
  /**
   * The main application instance.
   */
  app: AvenxApp;

  /**
   * Map of route pattern strings to Page names or route config definitions.
   */
  routes: Record<string, string | AvenxRouteDefinition>;

  /**
   * Returns the registered routes as pattern/definition pairs.
   */
  getRoutes(): Array<{ pattern: string; definition: string | AvenxRouteDefinition }>;

  /**
   * Info about the currently loaded route.
   */
  currentRoute: {
    hash: string;
    path?: string;
    fragment?: string;
    page: string;
    params: Record<string, any>;
    query?: Record<string, string | boolean | number | Array<string | boolean | number>>;
    meta?: Record<string, any>;
  } | null;

  /**
   * Whether a navigation is in progress. Reactive. Stays true across a redirect chain, and turns
   * false once the navigation has mounted its page, been refused by a guard or failed.
   */
  readonly isNavigating: boolean;

  /**
   * The route being navigated to while `isNavigating` is true, otherwise `null`. Reactive.
   * `page` is `null` while a route-level `redirect` is being resolved.
   */
  readonly pendingRoute: {
    hash: string;
    path: string;
    /** What follows a second `#` in the route hash, decoded and without the `#`, or `''`. */
    fragment: string;
    page: string | null;
    params: Record<string, any>;
    query: Record<string, string | boolean | number | Array<string | boolean | number>>;
    meta: Record<string, any>;
  } | null;

  /**
   * Active navigation delegate.
   */
  delegate: NavigationDelegate;

  /**
   * @param app AvenxApp instance.
   * @param routes Mapped routes.
   * @param options Router options.
   */
  constructor(app: AvenxApp, routes?: Record<string, string | AvenxRouteDefinition>, options?: AvenxRouterOptions);

  /**
   * Registers a global guard callback that executes before route guards on navigation transitions.
   * @param callback The guard callback or guard instance/class.
   * @returns Unregister function.
   */
  beforeEach(
    callback: (
      to: {
        hash: string;
        path?: string;
        fragment?: string;
        page: string;
        params: Record<string, any>;
        query?: Record<string, string | boolean | number | Array<string | boolean | number>>;
        meta?: Record<string, any>;
      },
      from: {
        hash: string;
        path?: string;
        fragment?: string;
        page: string;
        params: Record<string, any>;
        query?: Record<string, string | boolean | number | Array<string | boolean | number>>;
        meta?: Record<string, any>;
      } | null,
    ) => boolean | string | object | void | Promise<boolean | string | object | void> | typeof AvenxGuard | AvenxGuard,
  ): () => void;

  /**
   * Registers a hook that runs after every guard has allowed a navigation and before its page mounts.
   * A returned promise delays the mount until it settles, up to `guardTimeout`. The hook cannot
   * cancel or redirect the navigation: its return value is ignored.
   * @param callback Called with the route being navigated to and the route being left.
   * @returns Unregister function.
   */
  beforeResolve(
    callback: (
      to: {
        hash: string;
        path?: string;
        fragment?: string;
        page: string;
        params: Record<string, any>;
        query?: Record<string, string | boolean | number | Array<string | boolean | number>>;
        meta?: Record<string, any>;
      },
      from: {
        hash: string;
        path?: string;
        fragment?: string;
        page: string;
        params: Record<string, any>;
        query?: Record<string, string | boolean | number | Array<string | boolean | number>>;
        meta?: Record<string, any>;
      } | null,
    ) => void | Promise<void>,
  ): () => void;

  /**
   * Registers a global after hook callback that executes after successful route navigation.
   * @param callback The callback to execute after navigation.
   * @returns Unregister function.
   */
  afterEach(
    callback: (
      to: {
        hash: string;
        path?: string;
        fragment?: string;
        page: string;
        params: Record<string, any>;
        query?: Record<string, string | boolean | number | Array<string | boolean | number>>;
        meta?: Record<string, any>;
      },
      from: {
        hash: string;
        path?: string;
        fragment?: string;
        page: string;
        params: Record<string, any>;
        query?: Record<string, string | boolean | number | Array<string | boolean | number>>;
        meta?: Record<string, any>;
      } | null,
    ) => void,
  ): () => void;

  /**
   * Starts listening to hash changes and processes the initial route.
   */
  start(): void;

  /**
   * Triggers a manual router navigation.
   * @param hash Target path hash (e.g. `#/profile/123`).
   * @param options Navigation options.
   */
  navigate(hash: string, options?: { replace?: boolean }): void;

  /**
   * Steps backward in navigation history.
   */
  back(): void;

  /**
   * Steps forward in navigation history.
   */
  forward(): void;

  /**
   * Moves to a specific history position relative to current position.
   * @param delta Relative step count in history (e.g. -1 for back, 1 for forward).
   */
  go(delta: number): void;

  /**
   * Destroys the router and cleans up event listeners.
   */
  destroy(): void;
}

/**
 * The main application class for Avenx.
 * Manages component registration, bridge registration, and mounting.
 */
export class AvenxApp {
  /**
   * Registered page classes map.
   */
  pages: Map<string, typeof AvenxPage>;

  /**
   * Registered component classes map.
   */
  components: Map<string, typeof AvenxComponent>;

  /**
   * Shared reactive bridges dictionary.
   */
  bridges: Record<string, any>;

  /**
   * Registered custom directives.
   */
  directives: Map<string, any>;

  /**
   * Registered validation rules by lower-case name.
   */
  validationRules: Map<string, { name: string; run: ValidationRuleFunction; async: boolean }>;

  /**
   * Registered route guards dictionary.
   */
  guards: Record<string, typeof AvenxGuard | ((...args: any[]) => any)>;

  /**
   * Active router instance.
   */
  router: AvenxRouter | null;

  /**
   * The currently active page component instance, or null when none is mounted.
   */
  readonly activePage: AvenxComponent<any> | null;

  /**
   * Retrieves all currently active top-level components (e.g. active layout and page).
   */
  readonly activeComponents: AvenxComponent<any>[];

  /**
   * Returns the names of all registered components.
   */
  getRegisteredComponents(): string[];

  /**
   * Returns the names of all registered pages.
   */
  getRegisteredPages(): string[];

  /**
   * How the transition runtime responds to `prefers-reduced-motion: reduce`.
   */
  readonly reducedMotion: 'respect' | 'ignore';

  /**
   * @param config Main app configurations.
   */
  constructor(config: {
    target: string;
    logging?: any;
    enableProfiling?: boolean;
    reducedMotion?: 'respect' | 'ignore';
  });

  /**
   * Registers a reusable component class.
   * @param name Component identifier (PascalCase).
   * @param compClass Component class extension.
   */
  register(name: string, compClass: typeof AvenxComponent): void;

  /**
   * Removes a component registration. Returns `true` when a registration was
   * removed, `false` when `name` was not registered. Already-mounted instances
   * keep working; only what future mounts resolve by name changes.
   * @param name Component identifier.
   */
  unregister(name: string): boolean;

  /**
   * Registers a routing page component class or async loader function.
   * @param name Page name identifier.
   * @param pageClass Page class extension or async loader function returning the page class.
   */
  registerPage(name: string, pageClass: typeof AvenxPage | (() => Promise<any>)): void;

  /**
   * Removes a page registration. Returns `true` when a registration was
   * removed, `false` when `name` was not registered. After removal, navigating
   * to a route that resolved to `name` behaves like an unknown page.
   * @param name Page name identifier.
   */
  unregisterPage(name: string): boolean;

  /**
   * Registers a guard with the application, by name.
   * @param name The name of the guard.
   * @param guardClass The guard class or function.
   */
  registerGuard(name: string, guardClass: typeof AvenxGuard | ((...args: any[]) => any)): void;

  /**
   * Removes a guard registration. Returns `true` when a registration was
   * removed, `false` when `name` was not registered.
   * @param name The name of the guard.
   */
  unregisterGuard(name: string): boolean;

  /**
   * Checks if a registered page is an unresolved async loader function.
   * @param name Page name identifier.
   */
  isPageLoader(name: string): boolean;

  /**
   * Asynchronously resolves a page component class.
   * @param name Page name identifier.
   */
  resolvePage(name: string): Promise<typeof AvenxPage>;

  /**
   * Registers a shared state bridge.
   * @param name Bridge global identifier (e.g. `AuthBridge`).
   * @param bridgeData Raw object schema or instance.
   */
  registerBridge(name: string, bridgeData: Record<string, any>): void;

  /**
   * Removes a bridge registration. Returns `true` when a registration was
   * removed, `false` when `name` was not registered. Un-indexes the name only:
   * the bridge instance is not torn down, and the name can be registered again
   * without AVX_R10.
   * @param name Bridge global identifier (e.g. `AuthBridge`).
   */
  unregisterBridge(name: string): boolean;

  /**
   * Checks whether a bridge is registered under `name`. Returns `false` for a
   * name that was never registered and for a non-string argument. Reads only
   * the registry, so a `bridge()` instance's `setup()` does not run.
   * @param name Bridge global identifier (e.g. `AuthBridge`).
   */
  hasBridge(name: string): boolean;

  /**
   * Returns the names of all registered bridges.
   */
  getRegisteredBridges(): string[];

  /**
   * Forces updates on all active component nodes.
   */
  updateAll(): void;

  /**
   * Mounts page by routing name.
   * @param name Page component name.
   * @param params Dynamic parsed path variables.
   */
  mountPage(
    name: string,
    params?: Record<string, any>,
    options?: {
      layout?: string | typeof AvenxComponent;
      transition?: string;
      mode?: 'out-in' | 'simultaneous';
      keepAlive?: boolean;
      keepAlivePriority?: 'low' | 'normal' | 'high';
      /** Rebuilds the page when a path parameter changes. Ignored with `keepAlive`. */
      remountOnParams?: boolean;
    },
  ): void | Promise<void>;

  /**
   * Mounts a standalone component.
   * @param name Component registered name.
   * @param targetSelector Target DOM element query selector.
   */
  mount(name: string, targetSelector?: string | null): void;

  /**
   * Tears down all mounted components, detaches the active router, and clears
   * the keep-alive page cache while keeping registrations and bridges intact.
   */
  unmount(): void | Promise<void>;

  /**
   * Programmatically clears cached KeepAlive component instances.
   * @param componentName Optional component or page name to purge.
   * @returns boolean True if cache entries were evicted.
   */
  clearKeepAliveCache(componentName?: string): boolean;

  /**
   * Scaffolds hash-change router listeners.
   * @param routes Map of URL hashes.
   * @param options Router options.
   */
  /** Requires the router capability; external bundlers should import 'avenx-core/runtime/router'. */
  initRouter(routes: Record<string, string | AvenxRouteDefinition>, options?: AvenxRouterOptions): AvenxRouter;

  /**
   * Registers an application-wide error handler callback.
   * @param callback Callback triggered when an unhandled lifecycle or event handler error occurs.
   */
  onError(callback: (error: Error, component: AvenxComponent, origin: string) => void): this;

  /**
   * Registers an application-wide warning handler callback.
   * @param callback Callback triggered when a framework warning is reported.
   */
  onWarn(callback: (warningMessage: string, component?: AvenxComponent, code?: string) => void): this;

  /**
   * Registers a plugin with the application. Supports synchronous plugins, async installer functions, dynamic import loaders, or Promises.
   * @param plugin The plugin object, installer function, async loader function, or Promise.
   * @param options Optional configurations for the plugin.
   * @returns The app instance or a Promise resolving to the app instance.
   */
  use(
    plugin:
      | ((app: AvenxApp, options?: Record<string, any>) => any)
      | { name?: string; install(app: AvenxApp, options?: Record<string, any>): any }
      | (() => Promise<any>)
      | Promise<any>,
    options?: Record<string, any>,
  ): this | Promise<this>;

  /**
   * Registers a custom directive.
   * @param name Directive name.
   * @param definition Directive lifecycle definition.
   */
  directive(
    name: string,
    definition: {
      mounted?(el: any, binding: { value: any; expression: string }): void;
      updated?(el: any, binding: { value: any; oldValue: any; expression: string }): void;
      unmounted?(el: any, binding: { value: any; oldValue: any; expression: string }): void;
    },
  ): this;

  /**
   * Removes a custom directive registration. Returns `true` when a registration
   * was removed, `false` when `name` was not registered. Elements already bound
   * keep their behaviour; only what future renders resolve changes.
   * @param name Directive name.
   */
  unregisterDirective(name: string): boolean;

  /**
   * Registers a rule for `data-ax-validate`.
   * @param name Name used in the attribute. Case is ignored; a built-in rule's name is refused.
   * @param rule Returns `true`, or a message when the value is invalid, or a promise of either.
   * @param options `async: true` marks a plain function that returns a promise.
   */
  validationRule(name: string, rule: ValidationRuleFunction, options?: { async?: boolean }): this;
}

/** Releases a bridge subscription. Safe to call more than once. */
export type BridgeUnsubscribe = () => void;

/** Keys of a bridge definition that name an action. */
type BridgeActionKeys<D> = {
  [K in keyof D]: K extends 'state' | 'setup' ? never : D[K] extends (...args: any[]) => any ? K : never;
}[keyof D];

/** Keys of a bridge definition that name a derived (getter) value. */
type BridgeDerivedKeys<D> = {
  [K in keyof D]: K extends 'state' | 'setup' ? never : D[K] extends (...args: any[]) => any ? never : K;
}[keyof D];

/** The shared state object declared by a bridge definition. */
type BridgeStateOf<D> = D extends { state: infer S } ? S : Record<never, never>;

/** The actions declared by a bridge definition. */
type BridgeActionsOf<D> = Pick<D, BridgeActionKeys<D>>;

/** The derived values declared by a bridge definition. */
type BridgeDerivedOf<D> = Pick<D, BridgeDerivedKeys<D>>;

/**
 * The value bound to `this` inside actions, getters and `setup()`.
 * State is writable here and `emit` is available; both are withheld from
 * consumers so that every mutation and every event has one origin.
 */
export type BridgeSelf<D> = BridgeStateOf<D> &
  Readonly<BridgeDerivedOf<D>> &
  BridgeActionsOf<D> & {
    /** Broadcasts an event to every subscriber. */
    emit(event: string, payload?: unknown): void;
  };

/**
 * The bridge instance a module exports and components import.
 * State and derived values are read-only; mutation goes through actions.
 */
export type Bridge<D> = Readonly<BridgeStateOf<D>> &
  Readonly<BridgeDerivedOf<D>> &
  BridgeActionsOf<D> & {
    /**
     * Subscribes to an event emitted by this bridge.
     * Called from a component lifecycle hook or event handler, the
     * subscription is released automatically when that component unmounts.
     * @returns A function that unsubscribes early.
     */
    on<P = any>(event: string, handler: (payload: P) => void): BridgeUnsubscribe;
    /** Runs the cleanup from `setup()`, drops listeners and restores initial state. */
    $dispose(): void;
    /** Diagnostic name, derived from the file name by the compiler. */
    readonly $name: string;
  };

/**
 * Creates a Bridge: a reactive unit of shared state and behaviour that
 * components consume by importing it.
 * @example
 * export default bridge({
 *   state: { user: null as User | null },
 *   get isLoggedIn() { return this.user !== null; },
 *   login(user: User) { this.user = user; this.emit('login', user); },
 * });
 */
export function bridge<D extends object>(definition: D & ThisType<BridgeSelf<D>>): Bridge<D>;

/** Reports whether a value is a bridge instance created by `bridge()`. */
export function isBridge(value: unknown): boolean;

/** Assigns a bridge its diagnostic name. Emitted by the compiler. */
export function defineBridgeName<T>(name: string, instance: T): T;

/**
 * What a rewind does when it finds a value the transaction did not write.
 *
 * - `safe` leaves the newer value alone and reports the conflict (AVX_R29).
 * - `force` restores regardless, for a transaction that owns the value.
 * - `abort` restores what it can, then throws.
 */
export type RewindConflictPolicy = 'safe' | 'force' | 'abort';

/** The conflict policies, as values. */
export const ConflictPolicy: {
  readonly SAFE: 'safe';
  readonly FORCE: 'force';
  readonly ABORT: 'abort';
};

/** How many entries a collection may hold before the journal stops saving it. */
export const DEFAULT_MAX_SNAPSHOT_ITEMS: number;

/** What a rewind managed to do. */
export interface RewindOutcome {
  /** How many paths and collections were put back. */
  restored: number;
  /** Paths left alone because they no longer held the value the transaction wrote. */
  conflicts: Array<{ path: string; expected: unknown; found: unknown }>;
  /** Collections that were never saved, and why. */
  unrewindable: string[];
}

/**
 * One transaction's record of what it changed.
 * @internal
 */
export class JournalFrame {
  constructor(options?: {
    owner?: string;
    name?: string;
    onConflict?: RewindConflictPolicy;
    maxSnapshotItems?: number;
  });
  readonly owner: string;
  readonly name: string;
  readonly onConflict: RewindConflictPolicy;
  /** True when a rewind would have nothing to do. */
  readonly empty: boolean;
  /** Plays the frame backwards and reports what it could not restore. */
  rewind(): RewindOutcome;
}

/**
 * The write journal behind Avenx Rewind.
 *
 * Applications do not normally reach for this: `<action ... atomic>` and
 * `atomic()` are the surface. It is exported for tests, for tooling, and for
 * the rare case that needs a transaction the compiler cannot see.
 */
export const journal: {
  /** True while a transaction is recording. Read once per state write. */
  readonly active: boolean;
  /** Applies `rewind` from avenx.config.json. */
  configure(options?: { onConflict?: RewindConflictPolicy; maxSnapshotItems?: number }): void;
  /** The innermost open frame, or null. */
  current(): JournalFrame | null;
  /**
   * Runs a function as a transaction. It commits by returning and rewinds by
   * throwing, or by returning a promise that rejects.
   */
  run<T>(
    spec: { owner?: string; name?: string; onConflict?: RewindConflictPolicy; maxSnapshotItems?: number },
    fn: () => T,
  ): T;
  /** Drops every open frame. */
  reset(): void;
};

/**
 * Declares a bridge action transactional.
 *
 * Every state write the action makes — its own and those of anything it calls
 * — is journaled. If the action throws, or returns a promise that rejects, the
 * journal is played backwards and the state is what it was before it ran.
 *
 * Returns the same function, so its name, arity and identity survive.
 * @example
 * export default bridge({
 *   state: { items: [] as Item[] },
 *   addQty: atomic(function (id: string, n: number) { ... }),
 * });
 */
export function atomic<T extends (...args: any[]) => any>(fn: T, options?: { onConflict?: RewindConflictPolicy }): T;

/** Reports whether a function was declared atomic. */
export function isAtomic(fn: unknown): boolean;

/**
 * Reads the transaction options off a marked function, or null.
 * @internal
 */
export function atomicOptions(fn: unknown): { onConflict?: RewindConflictPolicy } | null;

/**
 * Collects teardown callbacks and releases them together. Components own one
 * and dispose it on unmount, which is how bridge subscriptions are released.
 */
export class DisposalScope {
  constructor(name?: string);
  readonly name: string;
  readonly disposed: boolean;
  /** Registers a teardown callback; returns a run-once release function. */
  add(disposer: () => void): () => void;
  /** Runs every registered teardown callback. */
  dispose(): void;
}

/** Returns the scope that currently owns new teardown callbacks. */
export function getScope(): DisposalScope | null;

/** Runs a function with the given scope active. Pass null to detach ownership. */
export function runInScope<T>(scope: DisposalScope | null, fn: () => T): T;

/** Registers a teardown callback with the active scope, if there is one. */
export function onScopeDispose(disposer: () => void): () => void;

/**
 * Factory for creating reactive state proxies.
 */
export class StateFactory {
  constructor(handlerFactoryClass?: typeof ProxyHandlerFactory);
  create<T extends Record<string, any> = Record<string, any>>(initialState?: T, options?: Record<string, any>): T;
}

/** Returns the underlying raw object for a reactive proxy. */
export function toRaw<T>(target: T): T;

/** Returns true when value is an Avenx reactive proxy. */
export function isReactive(value: unknown): boolean;

/** Marks an object so it will not be wrapped by reactive proxies. */
export function markRaw<T extends object>(target: T): T;

/** Returns true when value is a raw target a reactive proxy may wrap. */
export function isReactiveTarget(value: unknown): boolean;

/** Reads the raw target behind a reactive proxy. */
export const RAW_SYMBOL: symbol;

/** Marks a value as an Avenx reactive proxy. */
export const IS_REACTIVE_PROXY: symbol;

/** Links a raw target back to the proxy that wraps it. */
export const PROXY_REF_SYMBOL: symbol;

/**
 * Factory for creating state proxy traps.
 */
export class ProxyHandlerFactory {
  constructor(options?: {
    computedKeys?: string[];
    onChange?: () => void;
    getComputedValue?: (key: string, target: any) => any;
  });
  create(): ProxyHandler<any>;
}

/**
 * Handles virtual DOM recursive diffing and attribute syncs.
 */
export class DomPatcher {
  patch(target: Element, html: string): void;
}

/**
 * Manages keyed template iteration for lists.
 */
export class ListManager {
  constructor(evaluator: DynamicEvaluator, renderer: TemplateRenderer);
  process(root: Element, scope: Record<string, any>, state: Record<string, any>): void;
}

/**
 * Manages deferred loading (<@defer>) of DOM subtrees.
 */
export class DeferManager {
  constructor(
    evaluator: DynamicEvaluator,
    renderer: TemplateRenderer,
    eventBinder?: EventBinder,
    componentName?: string,
  );
  process(root: Element, scope: Record<string, any>, state: Record<string, any>, app?: any): void;
  isLoaded(el: Element): boolean;
  loadDeferredContent(container: Element, scope: Record<string, any>, state: Record<string, any>, app?: any): void;
  destroy(): void;
}

/**
 * Manages portalled DOM subtrees (<@portal>) on the string-renderer path.
 * @internal
 */
export class PortalManager {
  constructor(
    evaluator: DynamicEvaluator,
    renderer: TemplateRenderer,
    eventBinder?: EventBinder | null,
    eventExecutor?: EventExecutor | null,
    options?: Record<string, any>,
  );
  process(root: Element, scope: Record<string, any>, state: Record<string, any>, app?: any): void;
  destroy(): void;
}

/**
 * Provides static HTML diff string algorithms.
 */
export class HtmlDiff {
  diff(oldHtml: string, newHtml: string): string;
}

/**
 * Binds event listeners recursively on elements.
 */
export class EventBinder {
  bind(root: Element | DocumentFragment, dispatcher: EventExecutor): void;
}

/**
 * Event wrapper to invoke custom methods.
 */
export class EventExecutor {
  constructor(runHandler: (source: string | Function, event: Event | null) => any);
  execute(source: string, event?: Event | null): any;
}

/**
 * Safe expression evaluation context binder.
 */
export class DynamicEvaluator {
  evaluateExpression(expression: string, scope?: Record<string, any>, thisArg?: any): any;
  executeStatement(source: string, scope?: Record<string, any>, thisArg?: any): any;
  createMethodMap(
    methods: Record<string, string | Function>,
    getScope: (methods: any) => Record<string, any>,
    getThisArg: () => any,
  ): Record<string, Function>;
}

/**
 * Evaluates template bracket expressions.
 */
export class TemplateRenderer {
  constructor(capacityOrConfig?: number | { capacity?: number; templateCacheCapacity?: number });
  capacity: number;
  cache: LruCache;
  clearCache(): void;
  render(template: string, resolver: (expr: string) => any): string;
}

/**
 * Triggers initial mounting states.
 */
export class LifecycleManager {
  mount(component: AvenxComponent<any>, target: Element | string): void;
}

export class ComputedRegistry {
  constructor(computed?: Record<string, string>);
  keys(): string[];
  get(key: string): string;
}

export class HtmlEscaper {
  escape(str: string): string;
  unescape(str: string): string;
}

export class SafeHtml {
  value: string;
  constructor(value: any);
  toString(): string;
}

export function html(strings: string | TemplateStringsArray, ...values: any[]): SafeHtml;
export function unescapeHtml(str: string): string;

export class Sanitizer {
  sanitize(html: string): string;
  static sanitizeUrl(url: string, allowedProtocols?: string[]): string;
  static stripTags(html: string): string;
}

export interface AvenxLoggerOptions {
  level?: string;
  silent?: boolean;
  formatter?: (level: string, args: any[]) => any[];
  transports?: Array<any | ((level: string, formattedArgs: any[], rawArgs: any[]) => void)>;
}

export interface AvenxLoggerBindings {
  prefix?: string;
  componentName?: string;
}

export class AvenxLogger {
  config: {
    level: string;
    silent: boolean;
    formatter: (level: string, args: any[]) => any[];
    transports: any[];
  };
  bindings: Record<string, any>;
  constructor(config?: AvenxLoggerOptions);
  configure(config: AvenxLoggerOptions): void;
  setLevel(level: string): void;
  shouldLog(level: string): boolean;
  write(level: string, ...args: any[]): void;
  child(bindings?: string | AvenxLoggerBindings): AvenxLogger;
  trace(...args: any[]): void;
  debug(...args: any[]): void;
  info(...args: any[]): void;
  log(...args: any[]): void;
  warn(...args: any[]): void;
  error(...args: any[]): void;
  fatal(...args: any[]): void;
}

export const logger: AvenxLogger;

export const LogLevels: Record<string, number>;

export function formatContextTag(context: any): string;

export function defaultFormatter(level: string, args: any[]): any[];

export const consoleTransport: {
  log(level: string, formattedArgs: any[]): void;
};

/** Framework error with a stable diagnostic code; the message is `[code] text`. */
export class AvenxError extends Error {
  constructor(code: string, ...args: any[]);
  readonly code: string;
}

/** Registry of stable diagnostic codes, keyed by code name. */
export const AvenxErrorCodes: Record<string, string>;

/** Message templates for each diagnostic code, with `{n}`-style placeholders. */
export const AvenxErrorMessages: Record<string, string>;

/** Formats a diagnostic for non-throwing reporting, returning `[code] formatted text`. */
export function formatMessage(code: string, ...args: any[]): string;

export interface ResourceOptions {
  pollInterval?: number;
}

export type ResourceStatus = 'idle' | 'pending' | 'resolved' | 'rejected';

export class Resource<T = any> {
  constructor(
    name: string,
    handlerFn: () => any,
    componentContext?: object | ResourceOptions,
    options?: ResourceOptions,
  );

  name: string;
  status: ResourceStatus;
  value: T | undefined;
  error: any;
  promise: Promise<T> | null;
  pollInterval: number;

  read(): T;
  fetch(result?: any): void;
  teardown(): void;
}

export class AvenxWatcher {
  getter: () => any;
  callback: ((newValue: any, oldValue: any) => void) | null;
  options: {
    immediate?: boolean;
    lazy?: boolean;
    deep?: boolean;
    debounce?: number;
    throttle?: number;
    flush?: 'pre' | 'post' | 'sync';
    name?: string;
    isEffect?: boolean;
    effect?: boolean;
  };
  flush: 'pre' | 'post' | 'sync';
  value: any;
  dirty: boolean;
  isEffect: boolean;
  constructor(
    getter: () => any,
    callback?: ((newValue: any, oldValue: any) => void) | object | null,
    options?: {
      immediate?: boolean;
      lazy?: boolean;
      deep?: boolean;
      debounce?: number;
      throttle?: number;
      flush?: 'pre' | 'post' | 'sync';
      name?: string;
      isEffect?: boolean;
      effect?: boolean;
    },
  );
  get(): any;
  evaluate(): any;
  teardown(): void;
}

export function watchEffect(
  effect: () => void,
  options?: { lazy?: boolean; deep?: boolean; debounce?: number; throttle?: number; name?: string },
): () => void;

export function initInspector(app: AvenxApp, options?: { maxTimelineSize?: number }): void;
/**
 * The inspector data behind `/__avenx-inspect`.
 * @internal
 */
export function getInspectorData(app: AvenxApp): any;
/**
 * The inspector timeline entries.
 * @internal
 */
export function getTimeline(): any[];
/**
 * Drops every inspector timeline entry.
 * @internal
 */
export function clearTimeline(): void;
/**
 * Records one inspector timeline entry.
 * @internal
 */
export function recordTimelineEntry(type: 'mount' | 'update' | 'unmount', comp: any, extra?: any): any;
/**
 * Builds the inspector component tree from flat node records.
 * @internal
 */
export function buildComponentTree(flatNodes: any[]): any[];

export class LruCache<T = any> {
  limit: number;
  onEvict: ((key: string, value: T) => void) | null;
  cache: Map<string, T>;
  constructor(limit: number, onEvict?: ((key: string, value: T) => void) | null);
  get(key: string): T | undefined;
  set(key: string, value: T): void;
  has(key: string): boolean;
  delete(key: string): boolean;
  clear(): void;
  readonly size: number;
}

export function profile<T = any>(enableProfiling: boolean, componentName: string, phase: string, fn: () => T): T;
export function getComponentProfilingInfo(element: any): { enableProfiling: boolean; componentName: string };

export class DeadlockManager {
  constructor(evaluator: any, renderer: any, eventBinder?: any, componentName?: string);
  isTripped(container: any): boolean;
  findBoundaries(root: any): any[];
  trip(container: any, error?: Error | object, scope?: object): void;
  reset(container: any): void;
}

export function setSchedulerMaxFlushCount(count: number): void;
export function getSchedulerMaxFlushCount(): number;
export interface SchedulerDeadlockEvent {
  cyclePath: string;
  triggeringJobId?: any;
  executionHistory?: Array<{ id: any; name: string; job: Function }>;
}
export function onSchedulerDeadlock(handler: (event: SchedulerDeadlockEvent) => void): () => void;
export function resetScheduler(): void;

export function getActiveCausationTrace(): string[];
/**
 * Drops the active causation trace.
 * @internal
 */
export function clearCausationTrace(): void;

/**
 * Queues a job to run in the next scheduler flush. Duplicate jobs are ignored.
 */
export function queueJob(job: Function): void;

/**
 * Queues a callback to run after the current flush completes.
 */
export function queueFlushCallback(callback: Function): void;

/**
 * Enables or disables reactivity debug logging.
 */
export function setDebugReactivity(enabled: boolean): void;

/**
 * Returns whether reactivity debug logging is currently enabled.
 */
export function isDebugReactivityEnabled(): boolean;

export interface ValidationRule {
  name: string;
  param?: string;
}

/** `true` for a valid value, or the message to show. `false` stands for the default message. */
export type ValidationVerdict = boolean | string;

/**
 * A rule registered with `app.validationRule()`. The answer must depend only
 * on `value` and `arg`: an asynchronous one is kept and reused for that pair.
 */
export type ValidationRuleFunction = (
  value: any,
  arg: string | null,
  context: {
    /** The field name, as in `$validation.fields`. */
    field: string;
    /** Aborted when the answer is no longer needed. Set for asynchronous rules. */
    signal?: AbortSignal;
  },
) => ValidationVerdict | Promise<ValidationVerdict>;

/** An entry of `state.$validation.fields`. */
export interface ValidationField {
  isValid: boolean;
  errors: string[];
  touched: boolean;
  dirty: boolean;
  /** Whether an asynchronous rule is running. Only on fields with registered rules. */
  pending?: boolean;
  /** Why a registered rule gave no verdict, such as a failed request. */
  error?: string | null;
}

/** The shape of `state.$validation`. */
export interface ValidationState {
  isValid: boolean;
  touched: boolean;
  dirty: boolean;
  submitted: boolean;
  errors: Record<string, string[]>;
  fields: Record<string, ValidationField>;
}

/**
 * Parses a `data-ax-validate` rule string into structured rules.
 */
export function parseValidationRules(ruleString: string): ValidationRule[];

/**
 * Validates a value against parsed rules, returning the resulting error messages.
 */
export function validateValue(
  value: any,
  rules: ValidationRule[],
  options?: { state?: Record<string, any>; customMessages?: Record<string, string> },
): string[];

/**
 * Resolves the field name used for validation state on an input element.
 */
export function getFieldName(element: Element): string;

/**
 * Writes validation errors for a field into the component's `$validation` state.
 */
export function updateValidationState(
  state: Record<string, any>,
  fieldName: string,
  errors: string[],
  check?: { isValid: boolean; pending: boolean; error: string | null },
  interaction?: { touched?: boolean; dirty?: boolean; submitted?: boolean },
): void;

/**
 * Matches hash routes against route definitions.
 */
export class RouteMatcher {
  static normalizeHash(hash: string, prefix?: string): string | null;
  static matches(routes: Record<string, any>, hash: string, options?: object): boolean;
  static matchRoute(
    routes: Record<string, any>,
    hash: string,
    options?: object,
    activeRouters?: Iterable<object>,
    currentRouter?: object | null,
  ): {
    matchedRoute: { definition: any; parent?: any } | null;
    params: Record<string, any>;
    query?: Record<string, any>;
    path?: string;
    fragment?: string;
    otherRouterMatches?: boolean;
    normalizedHash: string | null;
  };
}

/**
 * Mounts and de-duplicates component `<style>` blocks in the document head.
 */
export class StyleMountManager {
  mount(id: string, css: string): void;
  unmount(id: string): void;
  clear(): void;
}

/**
 * Shared StyleMountManager instance used by the runtime.
 */
export const styleMountManager: StyleMountManager;

// ---------------------------------------------------------------------------
// Trace recording
//
// Only the recording half of `avenx trace` ships in the runtime, because that
// is the half that has to run in a real browser next to a real bug. Replay,
// the causal viewer and test generation live behind `avenx-core/testing` and
// the CLI, where an application bundle cannot reach them.
// ---------------------------------------------------------------------------

/** How a trace node relates to Avenx's execution model. */
export type TraceNodeKind =
  | 'event'
  | 'action'
  | 'bridge-action'
  | 'bridge-emit'
  | 'write'
  | 'watcher'
  | 'computed'
  | 'dom'
  | 'resource'
  | 'navigation'
  | 'global'
  | 'error'
  | 'contract';

/** Whether a recorded session can be faithfully replayed. */
export type TraceDeterminism = 'deterministic' | 'best-effort';

/** A reference to a DOM node that both reads well and resolves again on replay. */
export interface TraceNodeRef {
  selector: string;
  nth: number;
}

/** One recorded step. Causality is expressed by `parent`, not by nesting. */
export interface TraceNode {
  id: number;
  parent: number | null;
  seq: number;
  /** Milliseconds since the recording started. */
  t: number;
  type: TraceNodeKind;
  [field: string]: any;
}

/** A complete recording. */
export interface Trace {
  traceVersion: number;
  id: string;
  createdAt: string;
  determinism: {
    status: TraceDeterminism;
    reasons: Array<{ reason: string; detail?: string }>;
  };
  meta: Record<string, any>;
  /** Non-deterministic values the sandbox handed out, in observation order. */
  globals: { now?: number[]; random?: number[] };
  /** Property-path patterns whose values were withheld. */
  redactions: string[];
  redacted?: boolean;
  /** How many nodes the ring buffer dropped, if any. */
  dropped: number;
  nodes: TraceNode[];
}

/**
 * Records one session's causal trace.
 * @internal
 */
export class TraceRecorder {
  constructor(options?: { id?: string; maxNodes?: number; redact?: string[]; meta?: Record<string, any> });
  readonly id: string;
  readonly nodes: TraceNode[];
  /** Only ever downgrades: a recording never talks itself back up to deterministic. */
  readonly isDeterministic: boolean;
  readonly componentCount: number;
  /** Switches from application startup to recording user interaction. */
  arm(): TraceRecorder;
  stop(): TraceRecorder;
  toJSON(): Trace;
  serialize(indent?: number): string;
}

/** Starts recording, replacing any recording already in progress. */
export function startRecording(options?: {
  id?: string;
  maxNodes?: number;
  redact?: string[];
  meta?: Record<string, any>;
}): TraceRecorder;

/** Stops the active recording and returns the finished trace. */
export function stopRecording(): Trace | null;

/**
 * The recorder currently attached, if any.
 * @internal
 */
export function activeRecorder(): TraceRecorder | null;

/** The control surface `avenx serve --trace` publishes on `window.avenxTrace`. */
export interface TraceController {
  readonly id: string;
  readonly size: number;
  readonly deterministic: boolean;
  /** Posts the current trace to the dev server. */
  save(): Promise<{ ok: boolean; id?: string; error?: string }>;
  /** The trace as it stands, without saving it. */
  snapshot(): Trace;
  stop(): Trace | null;
}

/**
 * Starts browser recording and publishes `window.avenxTrace`.
 *
 * Called by the dev server only for `avenx serve --trace`. Nothing in the
 * trace runtime runs until this is called.
 * @internal
 */
export function installTraceRecorder(options?: {
  endpoint?: string;
  redact?: string[];
  maxNodes?: number;
  autoSave?: boolean;
}): TraceController;

/**
 * Stops a recording started by installTraceRecorder.
 * @internal
 */
export function uninstallTraceRecorder(): Trace | null;

/**
 * Whether a browser recording is currently running.
 * @internal
 */
export function isRecording(): boolean;

/**
 * Where installTraceRecorder posts a saved trace.
 * @internal
 */
export const TRACE_ENDPOINT: string;

/**
 * Every source the development interpreter had to parse at run time, with the
 * reason, in the order it first met them.
 *
 * A production build has no interpreter, so this is always empty there: what
 * would have appeared in it is reported by the build as `AVX_W48` instead, well
 * before anything runs. It remains useful in development as a way to see which
 * of your expressions the compiler did not cover, from the running application
 * rather than from build output.
 */
export function getFallbackReport(): Array<{ source: string; reason: string }>;

/**
 * Whether an expression is inside the supported template expression language.
 *
 * Development only: it consults the parser, which a production bundle does not
 * carry.
 * @internal
 */
export function isCompilable(source: string): boolean;

/**
 * Sets the capacity of the compiled-expression cache, the cache of parsed
 * expressions the runtime keeps.
 *
 * The configuration file sets it for a build (`expressionCacheCapacity`); a
 * program that wants another capacity calls this itself.
 */
export function setExpressionCacheCapacity(capacity: number): void;

/**
 * Whether a URL may be placed in a navigating attribute.
 *
 * `allowInertData: false` also refuses the inert `data:` URLs (images and
 * fonts) that are allowed by default.
 */
export function isSafeUrl(value: string, options?: { allowInertData?: boolean }): boolean;

/** Whether an attribute's value is treated as a URL by the renderer. */
export function isUrlAttribute(name: string): boolean;

/**
 * The primitives a compiled expression calls.
 *
 * These are emitted by the compiler, not written by hand. A generated component
 * module imports them by these names and its compiled closures call them; every
 * property read, write and call an expression makes passes through one of them,
 * which is where the sandbox boundary lives now that expressions are compiled
 * rather than interpreted.
 *
 * Declared because they are reachable from `avenx-core/runtime`, not because an
 * application is expected to use them.
 */

/** Reads a property with the key already resolved, refusing forbidden keys. */
export function axRead(object: any, key: any, optional?: boolean): any;

/**
 * Writes a property with the key already resolved, refusing forbidden keys.
 * @internal
 */
export function axWrite(object: any, key: any, value: any): any;

/**
 * Calls a function on behalf of an expression, refusing dynamic-code constructors.
 * @internal
 */
export function axCall(fn: any, thisArg: any, args: any[], description: string): any;

/**
 * Constructs a value on behalf of an expression.
 * @internal
 */
export function axNew(ctor: any, args: any[], description: string): any;

/** Resolves a free identifier against the scope, then the allowed globals. */
export function axGet(scope: object, name: string): any;

/**
 * Assigns to a free identifier, refusing to shadow a restricted global.
 * @internal
 */
export function axSet(scope: object, name: string, value: any): any;

/**
 * `typeof` applied to a free identifier, which must not throw when unbound.
 * @internal
 */
export function axTypeof(scope: object, name: string): string;

/**
 * Validates a computed object-literal key.
 * @internal
 */
export function axKey(key: any): any;

/**
 * `in`, with the right-hand side coerced the way the interpreter coerced it.
 * @internal
 */
export function axIn(key: any, target: any): boolean;

/** Resolves a free identifier in an `<action>` or `<resource>` body: scope, then allowed globals, then the host global. */
export function axGetAmbient(scope: object, name: string): any;

/** Assigns to a free identifier in an `<action>` or `<resource>` body. */
export function axSetAmbient(scope: object, name: string, value: any): any;

/** `typeof` applied to a free identifier in an `<action>` or `<resource>` body. */
export function axTypeofAmbient(scope: object, name: string): string;

/** The object an assignment to a free identifier in an action body writes to. */
export function axAmbientTarget(scope: object, name: string): object;

/**
 * Every expression primitive, keyed by the name the compiler emits for it.
 * @internal
 */
export const EXPRESSION_OPS: Record<string, Function>;

/** Schedules a callback after the current reactive flush cycle (or awaits the flush when omitted). */
export function nextTick(fn?: () => void): Promise<void>;
