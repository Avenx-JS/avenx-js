import { AvenxErrorCodes, formatMessage } from './AvenxError.js';
import { logger } from './AvenxLogger.js';
import { ProxyHandlerFactory } from '../reactive/proxyHandler.js';
import { RouteMatcher } from './RouteMatcher.js';
import { createNavigationDelegate } from './navigation/index.js';
import { tracer } from '../trace/tracer.js';
import { TraceNodeType } from '../trace/schema.js';
import {
  createGuardContext,
  isGuardControlObject,
  buildGuardRedirectPath,
  runGuards,
  runResolveHooks,
  runAfterHooks,
} from './router/guards.js';
import { applyTitle, applyA11y } from './router/presentation.js';
import { RouterScroll } from './router/scroll.js';
import {
  normalizeTargetHash,
  getMatchedChain,
  routeMeta,
  resolvePage,
  collectGuards,
  buildTargetRoute,
  snapshotRoute,
  resolveTransition,
  refuseKeptAliveRemounts,
  resolveKeepAlive,
  resolveKeepAlivePriority,
} from './router/resolve.js';

// This is declared for controlling the depth of a redirected loop
const MAX_REDIRECT = 10;

/**
 * Route params as recorded in a navigation trace node. `matchRoute` always sets
 * `params.query`, which is `undefined` when the URL has no query string; that
 * empty key is left out so traces keep their previous shape.
 * @param {object|undefined} params Matched route params.
 * @returns {object|undefined} Params without an undefined `query` key.
 */
function paramsForTrace(params) {
  if (!params || params.query !== undefined || !('query' in params)) return params;
  const rest = { ...params };
  delete rest.query;
  return rest;
}

/**
 * The number of history steps from the entry a navigation reached back to
 * the entry it left: -1 after a new navigation or a Forward, 1 after a Back,
 * 0 when the navigation replaced the entry it left.
 * @param {{ from: { index: number|null } | null, to: { index: number|null } } | null} entries - The two entries.
 * @returns {number|null} The steps, or `null` when either position is unknown.
 */
function historyDistance(entries) {
  if (!entries || !entries.from || entries.from.index === null || entries.to.index === null) return null;
  return entries.from.index - entries.to.index;
}

/**
 * What the guard collaborators run against for one router: a fresh context
 * per guard, the application's guard registry and the router options. Built
 * once per router; every member reads the router when a guard runs, so a
 * reassigned `router.app` or `router.options` is still seen.
 * @param {AvenxRouter} router - The router the guards run for.
 * @returns {{ createContext: Function, lookupGuard: Function, options: object }} The guard environment.
 */
function createGuardEnv(router) {
  return {
    createContext: () => createGuardContext(router.app, router),
    lookupGuard: (name) => (router.app && router.app.guards ? router.app.guards[name] : undefined),
    get options() {
      return router.options;
    },
  };
}

/**
 * What the presentation collaborators read when they apply: the router's a11y
 * settings and application. Built once per router; the getters read the router
 * on use rather than capturing its values.
 * @param {AvenxRouter} router - The router being presented.
 * @returns {{ a11y: object, app: object }} The presentation environment.
 */
function createPresentationEnv(router) {
  return {
    get a11y() {
      return router.a11y;
    },
    get app() {
      return router.app;
    },
  };
}

/**
 * AvenxRouter handles routing for the application.
 * Matches URL route definitions to specific Page components using pluggable navigation delegates.
 */
export class AvenxRouter {
  /** The scroll policy: positions per history entry, and `scrollBehavior`. */
  #scroll = new RouterScroll(this);

  /** Guard environment, built once rather than per navigation. */
  #guardEnv = createGuardEnv(this);

  /** Presentation environment, built once rather than per navigation. */
  #presentationEnv = createPresentationEnv(this);

  /**
   * Writes a title through the delegate current at the time of the call.
   * @param {string} title - The resolved title.
   */
  #setTitle = (title) => this.delegate.setTitle(title);

  /**
   * Monotonic id identifying the most recently started navigation.
   *
   * Route guards may be asynchronous, so two navigations can be in flight at
   * once and resolve out of order. Each attempt captures the id it started
   * with and only commits if it is still the current one, so a guard belonging
   * to an abandoned route cannot mount its page over the route the user
   * actually asked for.
   * @type {number}
   */
  #navigationId = 0;

  /**
   * What `isNavigating` and `pendingRoute` read: the route of the navigation
   * in progress, or `null`. Only the current navigation sets or clears it, so
   * one that was superseded cannot end its successor's.
   * @type {{ pendingRoute: object|null }}
   */
  #navigation = new Proxy({ pendingRoute: null }, new ProxyHandlerFactory().create());

  /**
   * True while the router navigates to the next hash of a redirect chain. A
   * delegate that reports the hash change synchronously, as the memory
   * delegate does, runs the next navigation inside that call, and it must
   * not be taken for one the user started.
   * @type {boolean}
   */
  #followingRedirect = false;

  /**
   * The history entry the user is on as far as this router knows: its
   * position, as the delegate reports it, and its hash as the delegate showed
   * it. It moves when a route commits, when a refused navigation has returned,
   * and when the hash belongs to no route of this router (another router's
   * prefix, or no match), and a refused navigation returns to it. `null`
   * before the first navigation.
   * @type {{ index: number|null, hash: string } | null}
   */
  #historyEntry = null;

  /**
   * @param {AvenxApp} app - The main application instance.
   * @param {Object<string, string | object>} routes - A map of hash routes to page names or route definitions.
   * @param {object} [options] - Optional router configurations (e.g. prefix, delegate, mode).
   */
  constructor(app, routes = {}, options = {}) {
    /** @type {AvenxApp} */
    this.app = app;
    /** @type {Object<string, string | object>} */
    this.routes = routes;
    /** @type {object} */
    this.options = options;
    refuseKeptAliveRemounts(routes, options);
    this.currentRoute = null;
    /** @type {{ chain: string[], count: number, next: string|null, fromGuard: boolean } | null} */
    this.redirectContext = null; // The context that is used to prevent the redirect loop using redirect chain and a maxRedirect limit
    /** @type {string|null} */
    this.hashToIgnore = null;
    /** @type {boolean} Whether destroy() has already run. */
    this.__destroyed = false;

    /** @type {Array<Function|object>} */
    this.beforeHooks = [];
    /** @type {Array<Function>} */
    this.resolveHooks = [];
    /** @type {Array<Function>} */
    this.afterHooks = [];

    /** @type {object} */
    this.a11y = {
      focusOnNavigate: true,
      announceRouteChanges: true,
      focusTarget: null,
      ...(options.a11y || {}),
    };
    if (options.focus === 'none') this.a11y.focusOnNavigate = false;
    if (options.announce !== undefined) this.a11y.announceRouteChanges = options.announce !== false;
    this._isInitialLoad = true;

    /** @type {object} */
    this.delegate = createNavigationDelegate(options);

    // AVX_W08 used to be raised here for any pattern that did not begin with a
    // slash once its '#' was stripped. That was a true warning about a real
    // failure -- such a pattern could never match -- but it named the symptom
    // rather than the cause, and it fired on `''`, which is what this project's
    // own scaffold writes. RouteMatcher.normalizePattern now brings every
    // spelling into the form the matcher compares against, so there is no
    // longer a pattern shape that silently fails to resolve. The code stays
    // reserved rather than reused.

    this.delegate.registerRouter(this);

    this.unsubscribeHashChange = this.delegate.onHashChange(() => this.#handleRoute());
    this.unsubscribeLinkClick = this.delegate.onLinkClick((route) => this.navigate(route));
  }

  /**
   * Registers a global guard callback that executes before route guards on navigation transitions.
   * @param {Function|object} callback - The guard callback or guard instance/class.
   * @returns {Function} Unregister function.
   */
  beforeEach(callback) {
    if (typeof callback === 'function' || (callback && typeof callback.canActivate === 'function')) {
      this.beforeHooks.push(callback);
    }
    return () => {
      const idx = this.beforeHooks.indexOf(callback);
      if (idx !== -1) {
        this.beforeHooks.splice(idx, 1);
      }
    };
  }

  /**
   * Registers a hook that runs after every guard has allowed a navigation and
   * before its page mounts: the place for preloading data or starting a
   * progress indicator. A returned promise delays the mount until it settles,
   * up to `guardTimeout`. The hook cannot cancel or redirect the navigation;
   * its return value is ignored, and a throw or rejection is logged without
   * stopping the navigation.
   * @param {Function} callback - Called with `(to, from)`.
   * @returns {Function} Unregister function.
   */
  beforeResolve(callback) {
    if (typeof callback === 'function') {
      this.resolveHooks.push(callback);
    }
    return () => {
      const idx = this.resolveHooks.indexOf(callback);
      if (idx !== -1) {
        this.resolveHooks.splice(idx, 1);
      }
    };
  }

  /**
   * Registers a global after hook callback that executes after successful route navigation.
   * @param {Function} callback - The callback to execute after navigation.
   * @returns {Function} Unregister function.
   */
  afterEach(callback) {
    if (typeof callback === 'function') {
      this.afterHooks.push(callback);
    }
    return () => {
      const idx = this.afterHooks.indexOf(callback);
      if (idx !== -1) {
        this.afterHooks.splice(idx, 1);
      }
    };
  }

  /**
   * Starts the router and handles the initial route.
   */
  start() {
    // Defer the entry route until the caller's synchronous setup has run, so
    // a beforeEach registered on the return value of initRouter() applies to
    // the entry route too. #handleRoute snapshots the global guards.
    // Hooks registered after this microtask do not apply to the entry route.
    // If destroy() runs first, the entry route is skipped.
    queueMicrotask(() => {
      if (!this.__destroyed) this.#handleRoute();
    });
  }

  /**
   * Navigates to a specific hash route.
   * @param {string} hash - The target hash (e.g., '#/about').
   * @param {Object} [options] - Navigation options.
   */
  navigate(hash, options = {}) {
    // Force clean paths like '/profile' into hash paths like '#/profile'
    this.delegate.setHash(normalizeTargetHash(hash, this.options), options);
  }

  /**
   * Steps backward in navigation history.
   */
  back() {
    this.delegate.back();
  }

  /**
   * Steps forward in navigation history.
   */
  forward() {
    this.delegate.forward();
  }

  /**
   * Moves to a specific history position relative to current position.
   * @param {number} delta - Relative step count in history (e.g. -1 for back, 1 for forward).
   */
  go(delta) {
    this.delegate.go(delta);
  }

  /**
   * Destroys the router and cleans up event listeners.
   *
   * Idempotent. Removing an event listener that is no longer attached is a
   * no-op in a real DOM, so a second call was harmless in a browser -- but it
   * also re-ran `delegate.destroy()` and `unregisterRouter`, which is not
   * something a teardown path should depend on being harmless. The router is
   * destroyed once and then knows it.
   * @returns {void}
   */
  destroy() {
    if (this.__destroyed) return;
    this.__destroyed = true;

    if (this.unsubscribeHashChange) this.unsubscribeHashChange();
    if (this.unsubscribeLinkClick) this.unsubscribeLinkClick();
    this.unsubscribeHashChange = null;
    this.unsubscribeLinkClick = null;
    this.#endNavigation(this.#navigationId);
    this.delegate.unregisterRouter(this);
    this.delegate.destroy();
    // Drops a scroll still waiting for its page.
    this.#scroll.begin();
  }

  /**
   * Returns a snapshot of all registered routes.
   * @returns {Array<{pattern: string, definition: string | object}>}
   */
  getRoutes() {
    return Object.entries(this.routes).map(([pattern, definition]) => ({
      pattern,
      definition: typeof definition === 'object' && definition !== null ? { ...definition } : definition,
    }));
  }

  /**
   * Checks if this router has a matching route (excluding fallback) for the given hash.
   * @param {string} hash - The URL hash.
   * @returns {boolean} True if a non-fallback route matches.
   */
  matches(hash) {
    return RouteMatcher.matches(this.routes, hash, this.options);
  }

  /**
   * Whether a navigation is in progress: from the moment the router takes up a
   * route until it has mounted, been refused or failed. It stays true across a
   * redirect chain, and when a newer navigation supersedes this one. Reactive.
   * @returns {boolean}
   */
  get isNavigating() {
    return this.#navigation.pendingRoute !== null;
  }

  /**
   * The route being navigated to while `isNavigating` is true, otherwise
   * `null`. Reactive.
   * @returns {{ hash: string, path: string, fragment: string, page: string|null, params: object, query: object, meta: object }|null}
   */
  get pendingRoute() {
    return this.#navigation.pendingRoute;
  }

  /**
   * Marks a navigation as over, unless a newer one has started since.
   * @param {number} navigationId - The navigation that settled.
   * @private
   */
  #endNavigation(navigationId) {
    if (navigationId === this.#navigationId) {
      this.#navigation.pendingRoute = null;
    }
  }

  /**
   * Handles the current route. The order of the phases is the contract:
   * resolve the hash, follow a route-level redirect, run the guards, act on
   * their verdict, run the `beforeResolve` hooks, load lazy pages, then mount
   * and present.
   * @private
   */
  #handleRoute() {
    // Starting a new navigation supersedes any still-pending one.
    const navigationId = ++this.#navigationId;

    const hash = this.delegate.getHash();
    // The history entry this navigation reached; see #historyEntry.
    const index = this.#readHistoryIndex();
    const reached = { index, hash, saved: this.#scroll.arrive(index) };

    // A navigation the redirect chain did not make (a link, Back, a typed URL,
    // a refused navigation being undone) starts over, so a chain that was
    // interrupted halfway does not count towards the next one.
    if (this.redirectContext && !this.#followingRedirect && hash !== this.redirectContext.next) {
      this.redirectContext = null;
    }

    if (this.hashToIgnore === hash) {
      this.hashToIgnore = null;
      // Back on the entry a refused navigation left, or on its replacement.
      this.#moveToEntry(reached);
      this.#endNavigation(navigationId);
      return;
    }

    const activeRouters = this.delegate.getActiveRouters();
    const match = RouteMatcher.matchRoute(this.routes, hash, this.options, activeRouters, this);

    if (!match.matchedRoute) {
      this.#endNavigation(navigationId);
      // Not a route of this router, but the user is on a new history entry
      // now, and a navigation this router refuses next must return here.
      this.#moveToEntry(reached);
      // A hash outside this router's prefix is ignored completely by it,
      // including its wildcard route, so it must not warn about it either.
      // normalizedHash is null exactly when the prefix does not match.
      if (match.normalizedHash === null) {
        return;
      }
      if (!match.otherRouterMatches) {
        logger.warn(formatMessage(AvenxErrorCodes.ROUTE_NOT_FOUND, hash));
      }
      return;
    }

    const def = match.matchedRoute.definition;
    const ancestorDefs = getMatchedChain(match.matchedRoute).slice(0, -1).map((node) => node.definition);
    const meta = routeMeta(def, ancestorDefs);
    if (def && typeof def === 'object' && def.redirect) {
      // Do not continue to page, guards or mountPage for redirect route
      this.#navigation.pendingRoute = snapshotRoute(buildTargetRoute(match, null, meta));
      this.#followRouteRedirect(def, match.params, match.normalizedHash, navigationId);
      return;
    }

    const { ancestors, layouts, layoutRef, pageName, inlineLoader } = resolvePage(match.matchedRoute, def, navigationId);
    if (inlineLoader && this.app && !this.app.pages.has(pageName)) {
      this.app.registerPage(pageName, inlineLoader);
    }
    const guards = collectGuards(def, ancestorDefs, this.beforeHooks);
    const to = buildTargetRoute(match, pageName, meta);
    // A copy, because a guard may change `to`.
    this.#navigation.pendingRoute = snapshotRoute(to);
    const from = snapshotRoute(this.currentRoute);
    // Where the navigation came from and landed in the history, so that
    // refusing it can return to the entry it left (see #restorePreviousHash).
    const entries = { from: this.#historyEntry, to: reached };

    runGuards(guards, to, from, this.#guardEnv)
      .then(async (result) => {
        // A newer navigation started while these guards were pending; its
        // outcome is the one that must be applied, not this one's.
        if (navigationId !== this.#navigationId || this.__destroyed) {
          return;
        }
        if (this.#applyGuardVerdict(result, to, from, entries)) {
          return;
        }
        this.redirectContext = null;

        // Skipped outright when nothing is registered, so a navigation with no
        // hooks commits in the same microtask sequence it always has.
        if (this.resolveHooks.length > 0) {
          const isStale = () => navigationId !== this.#navigationId || this.__destroyed;
          await runResolveHooks([...this.resolveHooks], to, from, { isStale, options: this.options });
          if (isStale()) {
            return;
          }
        }

        const isPageLazy = this.app?.isPageLoader?.(pageName);
        const lazyLayouts = layouts.filter((ref) => typeof ref === 'string' && this.app?.isPageLoader?.(ref));

        if (isPageLazy || lazyLayouts.length > 0) {
          const hidePlaceholder = this.#showLoadingPlaceholder(def, navigationId);
          try {
            for (const ref of lazyLayouts) await this.app.resolvePage(ref);
            if (isPageLazy) await this.app.resolvePage(pageName);
          } finally {
            hidePlaceholder();
          }

          if (navigationId !== this.#navigationId || this.__destroyed) {
            return;
          }
        }

        // The page being left is still on screen here, whatever the guards,
        // hooks and loaders took, so its scroll position can still be read.
        this.#moveToEntry(entries.to);
        return this.#commitRoute(def, pageName, layoutRef, match.params, to, from, entries.to.saved, ancestors);
      })
      .catch((err) => this.#recoverFromFailedNavigation(err, navigationId, from, entries));
  }

  /**
   * Makes a history entry the one the user is on (see `#historyEntry`).
   * @param {{ index: number|null, hash: string }} entry - The entry.
   * @private
   */
  #moveToEntry(entry) {
    this.#scroll.moveTo(entry.index);
    this.#historyEntry = entry;
  }

  /**
   * Handles any error after the guards started: a guard timeout, or a throw
   * or rejection while acting on the verdict, loading lazy pages, mounting or
   * presenting. A superseded navigation is dropped; otherwise the error is
   * logged and the router goes to `guardTimeoutRedirect` if set, else back to
   * the previous hash.
   * @param {*} err - The failure.
   * @param {number} navigationId - The failed navigation's id.
   * @param {{ hash: string } | null} from - The route being left.
   * @param {object} [entries] - The history entries left and reached (see `#restorePreviousHash`).
   * @private
   */
  #recoverFromFailedNavigation(err, navigationId, from, entries) {
    if (navigationId !== this.#navigationId || this.__destroyed) {
      return;
    }

    logger.error(err);
    if (this.options && this.options.guardTimeoutRedirect) {
      const failedHash = this.delegate.getHash();
      this.navigate(this.options.guardTimeoutRedirect, { replace: true });
      // Without a hash change no navigation follows to end this one.
      if (this.delegate.getHash() === failedHash) this.#endNavigation(navigationId);
    } else {
      this.#endNavigation(navigationId);
      this.#restorePreviousHash(from, {}, entries);
    }
  }

  /**
   * Follows a route-level `redirect`, a string or a function of the params, as
   * a step of the redirect chain (see `#addRedirectStep`).
   * @param {object} def - The matched route definition, with a `redirect`.
   * @param {object} params - Matched route params.
   * @param {string} normalizedHash - The hash being redirected away from.
   * @param {number} navigationId - The navigation the redirect belongs to.
   * @private
   */
  #followRouteRedirect(def, params, normalizedHash, navigationId) {
    Promise.resolve()
      .then(() => {
        // If redirect is function then execute it with params
        if (typeof def.redirect === 'function') {
          return def.redirect(params);
        }

        return def.redirect;
      })
      .then((target) => {
        // A newer navigation started while the redirect was resolving.
        if (navigationId !== this.#navigationId || this.__destroyed) {
          return;
        }

        if (typeof target !== 'string' || target.length === 0) {
          logger.error('Invalid redirect target');
          this.redirectContext = null;
          this.#endNavigation(navigationId);
          return;
        }

        // The target as it was given, because navigate() adds the prefix.
        if (this.#addRedirectStep(normalizedHash, target, false) !== null) {
          this.#navigateInChain(target, { replace: true });
        }
      })
      .catch((err) => {
        logger.error(err);
        this.redirectContext = null;
        this.#endNavigation(navigationId);
      });
  }

  /**
   * Follows a redirect returned by a guard, as a step of the redirect chain
   * (see `#addRedirectStep`).
   * @param {string} target - The hash path the guard returned.
   * @param {object} to - The route the guard refused.
   * @private
   */
  #followGuardRedirect(target, to) {
    if (this.#addRedirectStep(to.hash, target, true) !== null) {
      this.#navigateInChain(target, { replace: true });
    }
  }

  /**
   * Adds one redirect to the chain of the navigation in progress. A
   * route-level `redirect` and a guard's redirect count towards the same
   * chain, which starts at the hash the first redirect left and ends when a
   * navigation is allowed. A target already in the chain, compared with its
   * query, is a loop; a chain is also cut off after `MAX_REDIRECT` steps.
   * Either is reported and ends the chain, and when a guard redirected
   * anywhere in it the router then returns to the route it was on, as it does
   * after a denied navigation.
   * @param {string} fromHash - The hash being redirected away from.
   * @param {string} target - Where the redirect goes.
   * @param {boolean} fromGuard - Whether a guard returned the redirect.
   * @returns {string|null} The target as a hash, or `null` when the chain was stopped.
   * @private
   */
  #addRedirectStep(fromHash, target, fromGuard) {
    if (!this.redirectContext) {
      this.redirectContext = {
        chain: [normalizeTargetHash(fromHash, this.options)],
        count: 0,
        next: null,
        fromGuard: false,
      };
    }
    const context = this.redirectContext;
    if (fromGuard) context.fromGuard = true;

    if (context.count >= MAX_REDIRECT) {
      this.#stopRedirectChain('Maximum redirect limit exceeded');
      return null;
    }

    // Normalize the target hash same like navigate does
    const targetHash = normalizeTargetHash(target, this.options);

    if (context.chain.includes(targetHash)) {
      this.#stopRedirectChain(`Redirect loop detected: ${[...context.chain, targetHash].join(' → ')}`);
      return null;
    }

    context.chain.push(targetHash);
    context.count++;
    return targetHash;
  }

  /**
   * Reports and ends the redirect chain. A chain that a guard took part in
   * returns to the route the router was on, in place of the chain's last
   * history entry so that going back into the loop adds none; one made only
   * of route-level redirects stays where it stopped, as it always has.
   * @param {string} message - What stopped the chain.
   * @private
   */
  #stopRedirectChain(message) {
    const { fromGuard } = this.redirectContext;
    logger.error(message);
    this.redirectContext = null;
    this.#endNavigation(this.#navigationId);
    if (fromGuard) {
      this.#restorePreviousHash(this.currentRoute, { replace: true });
    }
  }

  /**
   * Navigates to the next hash of the redirect chain and remembers the hash
   * the delegate then shows, so the navigation it causes is recognised as the
   * chain's own. The hash is read back, as `#restorePreviousHash` does, because
   * a browser reports it percent-encoded.
   * @param {string} hash - The hash to navigate to.
   * @param {object} [options] - Navigation options.
   * @private
   */
  #navigateInChain(hash, options) {
    const context = this.redirectContext;
    this.#followingRedirect = true;
    try {
      this.navigate(hash, options);
    } finally {
      this.#followingRedirect = false;
    }
    if (this.redirectContext === context) {
      context.next = this.delegate.getHash();
    }
  }

  /**
   * Acts on a guard verdict that stops the navigation. `false` warns and
   * restores the previous hash; a string or `{ redirect }` navigates there,
   * as a step of the redirect chain;
   * `{ cancel: true }` restores the previous hash, warning unless `silent`.
   * @param {boolean|string|object} result - The guard chain's result.
   * @param {object} to - The target route.
   * @param {object|null} from - The route being left.
   * @param {object} entries - The history entries left and reached (see `#restorePreviousHash`).
   * @returns {boolean} True when the verdict stopped the navigation.
   * @private
   */
  #applyGuardVerdict(result, to, from, entries) {
    if (result === false) {
      logger.warn(formatMessage(AvenxErrorCodes.ROUTER_GUARD_DENIED, to.hash));
      this.#endNavigation(this.#navigationId);
      this.#restorePreviousHash(from, {}, entries);
    } else if (typeof result === 'string') {
      this.#followGuardRedirect(result, to);
    } else if (isGuardControlObject(result)) {
      if (result.cancel) {
        if (!result.silent) {
          logger.warn(formatMessage(AvenxErrorCodes.ROUTER_GUARD_DENIED, to.hash));
        }
        this.#endNavigation(this.#navigationId);
        this.#restorePreviousHash(from, {}, entries);
      } else if (result.redirect) {
        this.#followGuardRedirect(buildGuardRedirectPath(result), to);
      }
    } else {
      return false;
    }
    return true;
  }

  /**
   * Returns to the history entry the user was on after a navigation is
   * refused, ignoring the hashchange that causes.
   *
   * By then the refused URL has its own history entry, so setting the hash
   * again would add a second one: Back would return to the refused URL and
   * the guard would refuse it again, and after a refused Back the entries
   * ahead would be lost. When the delegate reports history positions, the
   * router instead moves back to the entry it left with `go()`, which leaves
   * every entry in place, or puts the hash back in place when the refused
   * navigation replaced that entry. Without positions, or with an explicit
   * `replace`, it sets the hash of that entry again.
   * @param {{ hash: string } | null} from - The route being left.
   * @param {object} [options] - Navigation options such as replace.
   * @param {{ from: { index: number|null, hash: string } | null, to: { index: number|null, hash: string } }} [entries] -
   *   The history entry the navigation left and the one it reached.
   * @private
   */
  #restorePreviousHash(from, options = {}, entries = null) {
    const delta = options.replace ? null : historyDistance(entries);
    if (from && delta !== null && delta !== 0) {
      // The browser reports the move later, and not at all when the hash does
      // not change, so only a change is waited for. The hash is the one the
      // delegate showed for that entry, which is what it will report again.
      this.hashToIgnore = entries.from.hash !== this.delegate.getHash() ? entries.from.hash : null;
      this.delegate.go(delta);
      return;
    }
    if (delta === 0) {
      options = { ...options, replace: true };
    }
    // The hash the delegate showed for that entry. `from.hash` is only the part
    // the routes are matched against, without the prefix and the fragment.
    const left = entries?.from ?? this.#historyEntry;
    if (from && left && left.hash !== this.delegate.getHash()) {
      // A delegate may report no hash as '', and location.replace('') reloads.
      this.hashToIgnore = left.hash || '#/';
      this.delegate.setHash(this.hashToIgnore, options);
      // A delegate that reports the change synchronously has already let
      // #handleRoute use up hashToIgnore; setting it again would swallow the
      // next navigation to this hash.
      const actual = this.delegate.getHash();
      if (actual && this.hashToIgnore !== null) {
        this.hashToIgnore = actual;
      }
    }
  }

  /**
   * Asks the delegate for the position of the current history entry.
   * @returns {number|null} The position, or `null` when the delegate cannot tell.
   * @private
   */
  #readHistoryIndex() {
    const index = typeof this.delegate.getHistoryIndex === 'function' ? this.delegate.getHistoryIndex() : null;
    return Number.isInteger(index) ? index : null;
  }

  /**
   * Shows the loading placeholder while a lazy page or layout resolves, after
   * `loadingDelay` (0 with an explicit placeholder, 50 ms otherwise).
   * @param {string|object|Function} def - The matched route definition.
   * @param {number} navigationId - The navigation the placeholder belongs to.
   * @returns {function(): void} Cancels the delay and removes the placeholder.
   * @private
   */
  #showLoadingPlaceholder(def, navigationId) {
    let placeholderEl = null;
    let loadingTimer = null;

    const showPlaceholder = () => {
      if (navigationId !== this.#navigationId || placeholderEl) return;
      const target =
        this.app?.target ||
        (typeof document !== 'undefined' ? document.querySelector(this.app?.targetSelector || '#app') : null);
      if (!target) return;

      const opt =
        (typeof def === 'object' && (def.loading ?? def.loadingPlaceholder)) ??
        this.options.loading ??
        this.options.loadingPlaceholder;
      const content = typeof opt === 'function' ? opt() : opt;

      placeholderEl = document.createElement('div');
      placeholderEl.className = 'avenx-router-loading';
      placeholderEl.setAttribute('data-ax-loading', 'true');

      if (content && typeof content === 'object' && content.nodeType) {
        placeholderEl.appendChild(content);
      } else {
        placeholderEl.innerHTML = typeof content === 'string' ? content : 'Loading...';
      }
      target.appendChild(placeholderEl);
    };

    const hasExplicit =
      (typeof def === 'object' && (def.loading !== undefined || def.loadingPlaceholder !== undefined)) ||
      this.options.loading !== undefined ||
      this.options.loadingPlaceholder !== undefined;
    const delay = typeof this.options.loadingDelay === 'number' ? this.options.loadingDelay : hasExplicit ? 0 : 50;

    if (delay <= 0) {
      showPlaceholder();
    } else {
      loadingTimer = setTimeout(showPlaceholder, delay);
    }

    return () => {
      if (loadingTimer) clearTimeout(loadingTimer);
      if (placeholderEl) {
        if (placeholderEl.remove) placeholderEl.remove();
        else if (placeholderEl.parentNode) placeholderEl.parentNode.removeChild(placeholderEl);
      }
    };
  }

  /**
   * Lands an allowed navigation: records it, updates the current route and
   * title, mounts the page, runs the after hooks, then applies the scroll
   * policy and accessibility.
   * @param {string|object|Function} def - The matched route definition.
   * @param {string|null} pageName - The page to mount.
   * @param {*} layoutRef - The layout to mount it in, if nested.
   * @param {object} params - The params `RouteMatcher` matched. The title and
   *   the page use these, not `to.params`, which a guard may have replaced.
   * @param {object} to - The route navigated to.
   * @param {object|null} from - The route being left.
   * @param {{ left: number, top: number }|null} saved - The scroll position recorded for the history entry reached.
   * @param {Array<{ pattern?: string, definition: * }>} [ancestors] - Ancestor matched routes, outermost first.
   * @private
   */
  async #commitRoute(def, pageName, layoutRef, params, to, from, saved, ancestors = []) {
    if (tracer.on) {
      tracer.record(TraceNodeType.NAVIGATION, {
        from: from ? from.hash : null,
        to: to.hash,
        page: to.page,
        params: paramsForTrace(to.params),
        query: to.query,
      });
    }
    const id = this.#navigationId;
    this.currentRoute = to;
    applyTitle(def, params, this.options, this.#setTitle);
    const transitionName = resolveTransition(def, this.options);
    const keepAlive = resolveKeepAlive(def, this.options);
    const mountOptions = { transition: transitionName, keepAlive, layout: layoutRef };
    const layouts = [];
    const layoutConfigs = [];
    for (const node of ancestors) {
      const aDef = node.definition;
      const ref = aDef && typeof aDef === 'object' ? (aDef.layout ?? aDef.page ?? null) : null;
      if (ref === null) continue;
      const aKeepAlive = resolveKeepAlive(aDef, this.options);
      const paramNames = String(node.pattern || '')
        .split('/')
        .filter((seg) => /^:([a-zA-Z0-9_$]+)$/.test(seg))
        .map((seg) => seg.slice(1));
      const cfg = { keepAlive: aKeepAlive, paramNames };
      if (aKeepAlive) cfg.keepAlivePriority = resolveKeepAlivePriority(aDef, this.options);
      if (aDef?.remountOnParams) cfg.remountOnParams = true;
      layouts.push(ref);
      layoutConfigs.push(cfg);
    }
    if (layouts.length > 0) {
      mountOptions.layouts = layouts;
      mountOptions.layoutConfigs = layoutConfigs;
    }
    const mode = def?.mode ?? this.options.transitionMode ?? this.options.mode;
    if (mode === 'out-in' || mode === 'simultaneous') mountOptions.mode = mode;
    if (def?.remountOnParams) mountOptions.remountOnParams = true;
    if (keepAlive) mountOptions.keepAlivePriority = resolveKeepAlivePriority(def, this.options);
    const sameRoute = from?.hash === to.hash;
    // A move within a page, from one fragment to another, scrolls too. Reaching
    // the very same place again, as when Back leaves another router's hash,
    // does not: the page never went away.
    const scrollRun = sameRoute && from.fragment === to.fragment ? null : this.#scroll.begin();
    const scroll = () => this.#scroll.apply(scrollRun, to, from, saved);
    // A promise means that the page left has to finish its leave transition or
    // its onBeforeLeave hook first. The scroll does not wait for the check
    // below: the page is on screen even when a newer navigation is at its
    // guards, and that one may yet be refused.
    const mounted = typeof this.app?.mountPage === 'function' && this.app.mountPage(pageName, params, mountOptions);
    const shown = mounted?.then ? mounted.then(scroll) : scroll();
    if (mode === 'out-in' && transitionName && shown) {
      await shown;
      if (id !== this.#navigationId || this.__destroyed) return;
    }
    this.#endNavigation(id);
    runAfterHooks(this.afterHooks, to, from);

    // Accessibility management (announcements & focus shift)
    if (!sameRoute) this._isInitialLoad = applyA11y(this.#presentationEnv, this._isInitialLoad);
  }

  #currentRouteProxy = null;
  #currentRouteIsNull = true;

  /**
   * Getter for currentRoute. Returns null if null was assigned, or the stable reactive proxy.
   * @returns {object|null}
   */
  get currentRoute() {
    return this.#currentRouteIsNull ? null : this.#currentRouteProxy;
  }

  /**
   * Setter for currentRoute. Reactively updates the stable proxy properties.
   * @param {object|null} val
   */
  set currentRoute(val) {
    this.#currentRouteIsNull = val === null;
    if (val === null && !this.#currentRouteProxy) return;
    this.#currentRouteProxy ??= new Proxy(
      { hash: '', path: '', fragment: '', page: '', params: {}, query: {}, meta: {} },
      new ProxyHandlerFactory().create(),
    );

    const route = this.#currentRouteProxy;
    const { path, fragment, page, params, query, meta } = val || {};
    const hash = val?.hash || '';
    route.hash = hash;
    route.path = path ?? hash.split('?')[0];
    route.fragment = fragment || '';
    route.page = page || '';
    route.meta = { ...meta };
    // The objects stay the same ones, so what reads a single key keeps following it.
    const replaceKeys = (target, source) => {
      for (const key of Object.keys(target)) delete target[key];
      Object.assign(target, source);
    };
    replaceKeys(route.params, params);
    replaceKeys(route.query, query || params?.query);
  }
}
