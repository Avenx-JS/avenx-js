import { requireRouter } from './routerCapability.js';
import { AvenxError, AvenxErrorCodes, formatMessage } from './AvenxError.js';
import { initInspector } from '../tooling/inspect.js';
import { getBuiltins } from './builtins.js';
import { AvenxComponent } from './AvenxComponent.js';
import { logger } from './AvenxLogger.js';
import { setReducedMotion } from '../renderer/transitions.js';
import {
  registerComponent,
  registerPage as registerAppPage,
  registerGuard as registerAppGuard,
  isPageLoader as isAppPageLoader,
  resolvePage as resolveAppPage,
  registerDirective,
  registerBridge as registerAppBridge,
  hasBridge as hasAppBridge,
  unregisterFromMap,
  unregisterFromObject,
} from './app/registries.js';
import { mountNestedComponents } from './app/nestedMounting.js';
import {
  createPageCache,
  resolvePageTargets,
  reuseActivePage,
  leaveBeforeMount,
  reserveKeepAliveEntry,
  deactivateOrUnmountOutgoing,
  mountResolvedPages,
  clearKeepAliveCache as clearAppKeepAliveCache,
} from './app/pageMounting.js';
import { queueFlushCallback } from '../reactive/scheduler.js';

/**
 * Wraps a plugin failure with its named diagnostic and cause.
 * @param {any} plugin - The failing plugin.
 * @param {any} error - The installer error.
 * @returns {AvenxError} The diagnostic with original cause.
 */
function pluginInstallError(plugin, error) {
  if (error instanceof AvenxError && error.code === AvenxErrorCodes.PLUGIN_INSTALL_FAILED) return error;
  const cause = error instanceof Error ? error : new Error(String(error));
  const identity = plugin?.name || 'unnamed plugin';
  const failure = new AvenxError(AvenxErrorCodes.PLUGIN_INSTALL_FAILED, identity, cause.message);
  failure.cause = cause;
  return failure;
}

/**
 * Invokes a plugin and annotates synchronous or asynchronous failures.
 * @param {any} plugin - The plugin being installed.
 * @param {Function} callback - The installer call.
 * @returns {any} The installer result.
 */
function invokePlugin(plugin, callback) {
  try {
    const result = callback();
    if (result && typeof result.then === 'function') {
      return result.catch((error) => {
        throw pluginInstallError(plugin, error);
      });
    }
    return result;
  } catch (error) {
    throw pluginInstallError(plugin, error);
  }
}

/**
 * Unwraps ES module default exports for dynamically loaded plugins.
 * @param {any} resolvedPlugin - Resolved plugin module or value.
 * @returns {any} The unwrapped plugin function or installer object.
 */
function unwrapPluginTarget(resolvedPlugin) {
  if (resolvedPlugin && resolvedPlugin.__esModule && resolvedPlugin.default !== undefined) {
    return resolvedPlugin.default;
  }
  if (
    resolvedPlugin &&
    typeof resolvedPlugin === 'object' &&
    'default' in resolvedPlugin &&
    (typeof resolvedPlugin.default === 'function' ||
      (resolvedPlugin.default && typeof resolvedPlugin.default.install === 'function'))
  ) {
    return resolvedPlugin.default;
  }
  return resolvedPlugin;
}

/**
 * The main application class for Avenx.
 * Manages component registration, bridge registration, and mounting.
 */
export class AvenxApp {
  /** @type {AvenxComponent[]} */
  #activeComponents = [];
  /** @type {Element|null} */
  #target = null;
  /** @type {Function[]} */
  #errorHandlers = [];
  /** @type {Function[]} */
  #warnHandlers = [];
  /** @type {Set<any>} */
  #installedPlugins = new Set();
  /** @type {import('../utils/LruCache.js').LruCache|null} */
  #pageCache = null;
  /**
   * The cached page a navigation is about to restore. It is held outside the
   * cache while the outgoing page is cached, so that cache cannot evict it.
   * @type {{name: string, entry: any, cancelled: boolean}|null}
   */
  #reservedPage = null;
  #cancelPageLeave = null;
  /** @type {Set<AvenxComponent>} */
  #pendingNestedSync = new Set();
  /** @type {boolean} */
  #nestedSyncQueued = false;

  /**
   * @param {object} config - Application configuration.
   * @param {string} config.target - Selector for the main application container.
   */
  constructor(config) {
    this.#target = document.querySelector(config.target);
    if (!this.#target) {
      throw new AvenxError(AvenxErrorCodes.MOUNT_TARGET_NOT_FOUND, config.target);
    }
    /** @type {Map<string, Function>} */
    this.components = new Map();
    // Built-ins are adopted from the registry rather than imported here. A
    // direct import made every application carry the virtual list, the template
    // renderer and the DOM patcher whether or not it wrote `<VirtualList>`; the
    // compiler now adds the registering module when it sees the tag.
    for (const [name, componentClass] of getBuiltins()) {
      this.components.set(name, componentClass);
    }
    /** @type {Map<string, Function>} */
    this.pages = new Map();
    /** @type {Map<string, object>} */
    this.directives = new Map();
    /** @type {object} */
    this.bridges = {};
    /** @type {object} */
    this.guards = {};
    /** @type {AvenxRouter|null} */
    this.router = null;
    this.updateAll = this.updateAll.bind(this);
    if (config.logging) {
      logger.configure(config.logging);
    }
    if (config.errorHandler) {
      this.onError(config.errorHandler);
    }
    if (config.warnHandler) {
      this.onWarn(config.warnHandler);
    }
    /** @type {boolean} */
    this.enableProfiling = !!config.enableProfiling;
    if (this.enableProfiling && typeof window !== 'undefined') {
      window.__avenx_enable_profiling = true;
    }
    initInspector(this);

    /** @type {'respect'|'ignore'} */
    this.reducedMotion = config.reducedMotion !== undefined ? config.reducedMotion : 'respect';
    setReducedMotion(this.reducedMotion);

    const keepAliveLimit = config.keepAliveLimit !== undefined ? config.keepAliveLimit : 5;
    this.#pageCache = createPageCache(keepAliveLimit);
  }

  /**
   * Registers a plugin with the application. Supports synchronous plugins, async installer functions,
   * dynamic import loader functions, or Promises.
   * @param {object | Function | Promise} plugin - The plugin to install or async loader function.
   * @param {object} [options] - Optional configurations for the plugin.
   * @returns {AvenxApp | Promise<AvenxApp>} The app instance or a Promise resolving to the app instance.
   */
  use(plugin, options = {}) {
    if (this.#installedPlugins.has(plugin)) {
      logger.warn('Plugin already installed.');
      return this;
    }

    const installResolved = (resolvedPlugin) => {
      const target = unwrapPluginTarget(resolvedPlugin);
      if (!target) return this;
      if (this.#installedPlugins.has(target)) {
        logger.warn('Plugin already installed.');
        return this;
      }
      this.#installedPlugins.add(target);

      if (typeof target === 'function') {
        return invokePlugin(target, () => target(this, options));
      }
      if (target && typeof target.install === 'function') {
        return invokePlugin(target, () => target.install(this, options));
      }
      throw new Error('Plugin must be a function or an object with an install method.');
    };

    const finishAsync = (out) => (out && typeof out.then === 'function' ? out.then(() => this) : this);

    if (plugin && typeof plugin.then === 'function') {
      this.#installedPlugins.add(plugin);
      return invokePlugin(plugin, () => plugin.then((res) => finishAsync(installResolved(res))));
    }

    if (typeof plugin === 'function') {
      this.#installedPlugins.add(plugin);
      // The plugin is invoked exactly once so a partial failure never replays side effects.
      return invokePlugin(plugin, () => {
        const res = plugin(this, options);
        if (res && typeof res.then === 'function') {
          return res.then((resolved) =>
            resolved !== undefined && resolved !== null ? finishAsync(installResolved(resolved)) : this,
          );
        }
        return this;
      });
    }

    if (plugin && typeof plugin.install === 'function') {
      this.#installedPlugins.add(plugin);
      const res = invokePlugin(plugin, () => plugin.install(this, options));
      return res && typeof res.then === 'function' ? res.then(() => this) : this;
    }

    throw new Error('Plugin must be a function or an object with an install method.');
  }

  /**
   * Registers a global mixin.
   * @param {object} mixin - The mixin definition.
   * @returns {AvenxApp} The app instance.
   */
  mixin(mixin) {
    AvenxComponent.mixin(mixin);
    return this;
  }

  /**
   * Registers an application-wide error handler.
   * @param {function(Error, AvenxComponent, string): void} callback - The error callback.
   * @returns {AvenxApp} The app instance.
   */
  onError(callback) {
    if (typeof callback === 'function') {
      this.#errorHandlers.push(callback);
    }
    return this;
  }

  /**
   * Invokes all registered error handlers safely, and reports what none claimed.
   *
   * This method used to be the loop alone. An application that registers no
   * handler is the default -- `avenx init` writes no `onError` call and nothing
   * requires one -- so the loop body never ran and the error was discarded.
   * What the developer saw was a component that mounted and rendered nothing:
   * no exception, no console output, no warning. A rendering path can break
   * completely and look exactly like an application with nothing to show.
   *
   * So an error that reaches here unclaimed is reported. `logger.error` rather
   * than a rethrow, deliberately: this is called from inside a `catch` that has
   * already decided the component cannot render, and throwing again from there
   * would tear down the rest of the flush -- turning one blank component into a
   * blank page. Reporting keeps the failure local and visible.
   *
   * "Unclaimed" is the precise condition. An application that registered a
   * handler has said it will deal with its own errors, and an
   * `onErrorCaptured` hook that stopped propagation never reaches this method
   * at all.
   * @param {Error} error - The error that occurred.
   * @param {AvenxComponent} component - The component instance where the error occurred.
   * @param {string} origin - Description of the origin/lifecycle/event.
   * @param {boolean} [logged] - Whether the call site already reported this
   *   error with a diagnostic of its own. A failing lifecycle hook is already
   *   AVX_R12 and a failing handler already AVX_R09; repeating them as AVX_R33
   *   would print the same failure twice under two codes.
   * @private
   */
  _handleError(error, component, origin, logged = false) {
    if (this.#errorHandlers.length === 0 && !logged) {
      logger.error(
        formatMessage(
          AvenxErrorCodes.COMPONENT_RENDER_ABORTED,
          (component && component.constructor && component.constructor.name) || 'component',
          origin || 'render',
          (error && (error.stack || error.message)) || String(error),
        ),
      );
      return;
    }

    for (const handler of this.#errorHandlers) {
      try {
        handler(error, component, origin);
      } catch (e) {
        logger.error(`Error in global error handler: ${e.message || e}`);
      }
    }
  }

  /**
   * Registers an application-wide warning handler.
   * @param {function(string, AvenxComponent, string): void} callback - The warning callback.
   * @returns {AvenxApp} The app instance.
   */
  onWarn(callback) {
    if (typeof callback === 'function') {
      this.#warnHandlers.push(callback);
      logger.configure({
        warnHandler: (msg, context) => {
          this._handleWarn(msg, context);
        },
      });
    }
    return this;
  }

  /**
   * Invokes all registered warning handlers safely.
   * @param {string} msg - The warning message.
   * @param {object} context - Context metadata or component instance.
   * @private
   */
  _handleWarn(msg, context) {
    const comp = context && (context.component || (context instanceof AvenxComponent ? context : null));
    const codeMatch = msg && typeof msg === 'string' ? msg.match(/\[(AVX_[A-Z0-9]+)\]/) : null;
    const code = codeMatch ? codeMatch[1] : undefined;
    for (const handler of this.#warnHandlers) {
      try {
        handler(msg, comp, code);
      } catch (e) {
        logger.error(`Error in global warning handler: ${e.message || e}`);
      }
    }
  }

  /**
   * Registers a component with the application.
   * @param {string} name - The name of the component.
   * @param {Function} compClass - The component class.
   */
  register(name, compClass) {
    registerComponent(this.components, name, compClass);
  }

  /**
   * Removes a component registration, the inverse of {@link register}.
   * A component instance that is already mounted keeps working — it holds its
   * class directly; the registration only governs what future mounts resolve
   * by name, so after this a template referencing `name` resolves to nothing.
   * @param {string} name - The component name to remove.
   * @returns {boolean} True when a registration was removed; false when `name`
   * was not registered.
   */
  unregister(name) {
    return unregisterFromMap(this.components, name);
  }

  /**
   * Registers a page with the application.
   * Supports synchronous page classes or asynchronous loader functions.
   * @param {string} name - The name of the page.
   * @param {Function} pageClass - The page class or async loader function.
   */
  registerPage(name, pageClass) {
    registerAppPage(this.pages, name, pageClass);
  }

  /**
   * Removes a page registration, the inverse of {@link registerPage}.
   * A page that is currently displayed keeps working; the router resolves pages
   * by name on each navigation, so after this, navigating to a route that
   * resolved to `name` is a miss and behaves like any other unknown page.
   * @param {string} name - The page name to remove.
   * @returns {boolean} True when a registration was removed; false when `name`
   * was not registered.
   */
  unregisterPage(name) {
    return unregisterFromMap(this.pages, name);
  }

  /**
   * Registers a guard with the application, by name.
   *
   * A guard given as a name string in a route (`guards: ['AuthGuard']`) is
   * looked up here when the route is entered. The compiler registers every
   * guard file a route names by string, so a project that only ever writes
   * the string form never calls this by hand; it exists for guards built at
   * run time and for tests.
   * @param {string} name - The name of the guard.
   * @param {Function} guardClass - The guard class or function.
   */
  registerGuard(name, guardClass) {
    registerAppGuard(this.guards, name, guardClass);
  }

  /**
   * Removes a guard registration, the inverse of {@link registerGuard}.
   * A route that names `name` by string resolves it on entry, so after this
   * that lookup misses; a navigation already in progress is unaffected.
   * @param {string} name - The guard name to remove.
   * @returns {boolean} True when a registration was removed; false when `name`
   * was not registered.
   */
  unregisterGuard(name) {
    return unregisterFromObject(this.guards, name);
  }

  /**
   * Checks whether a registered page is an unresolved async loader function.
   * @param {string} name - The page identifier.
   * @returns {boolean} True if registered as an async loader function.
   */
  isPageLoader(name) {
    return isAppPageLoader(this.pages, name);
  }

  /**
   * Asynchronously resolves a page component class, calling its loader if lazy.
   * @param {string} name - The page identifier.
   * @returns {Promise<Function>} The resolved page component class.
   */
  resolvePage(name) {
    return resolveAppPage(this.pages, name);
  }

  /**
   * The main application container element.
   * @returns {Element|null}
   */
  get target() {
    return this.#target;
  }

  /**
   * Returns the names of all registered components.
   * @returns {string[]} Registered component names.
   */
  getRegisteredComponents() {
    return Array.from(this.components.keys());
  }

  /**
   * Returns the names of all registered pages.
   * @returns {string[]} Registered page names.
   */
  getRegisteredPages() {
    return Array.from(this.pages.keys());
  }

  /**
   * Retrieves all currently active top-level components (e.g. active layout and page).
   * @returns {AvenxComponent[]}
   */
  get activeComponents() {
    return [...this.#activeComponents];
  }

  /**
   * Retrieves the currently active page component instance.
   * @returns {AvenxComponent|null}
   */
  get activePage() {
    return this.#activeComponents[this.#activeComponents.length - 1] || null;
  }

  /**
   * Registers a custom directive with the application.
   * @param {string} name - The name of the directive.
   * @param {object} definition - The directive definition with lifecycle hooks.
   * @returns {AvenxApp} The app instance.
   */
  directive(name, definition) {
    registerDirective(this.directives, name, definition);
    return this;
  }

  /**
   * Removes a custom directive registration, the inverse of {@link directive}.
   * Elements already bound keep the behaviour their directive installed; the
   * registration governs only what future renders resolve for `data-ax-${name}`.
   * @param {string} name - The directive name to remove.
   * @returns {boolean} True when a registration was removed; false when `name`
   * was not registered.
   */
  unregisterDirective(name) {
    return unregisterFromMap(this.directives, name);
  }

  /**
   * Initializes the router for the application.
   *
   * Replacing an existing router destroys it first. Without that, each call
   * left the previous router subscribed to navigation events and registered
   * with the delegate: the listeners accumulated one per call, and every
   * abandoned router went on handling hash changes and mounting pages into the
   * same target, so a second navigation ran the route twice. Re-initialising
   * routes is ordinary -- a hot reload does it, and so does an application that
   * installs different routes once a session is known.
   * @param {Object<string, string>} routes - Route mapping.
   * @param {object} [options] - Router options.
   * @returns {AvenxRouter} The router instance.
   */
  initRouter(routes, options = {}) {
    const Router = requireRouter();
    if (this.router && typeof this.router.destroy === 'function') {
      this.router.destroy();
    }
    this.router = new Router(this, routes, options);
    this.router.start();
    return this.router;
  }

  /**
   * Registers a bridge with the application.
   * Bridges provide shared state and logic across components.
   * @param {string} name - The name of the bridge.
   * @param {object} bridgeData - A bridge() instance or a plain reactive object.
   */
  registerBridge(name, bridgeData) {
    registerAppBridge(this.bridges, name, bridgeData);
  }

  /**
   * Removes a bridge registration, the inverse of {@link registerBridge}.
   * This un-indexes the name only: the bridge instance is not torn down, so
   * modules that imported it keep their reference. Releasing the name lets it
   * be registered again without AVX_R10.
   * @param {string} name - The bridge name to remove.
   * @returns {boolean} True when a registration was removed; false when `name`
   * was not registered.
   */
  unregisterBridge(name) {
    return unregisterFromObject(this.bridges, name);
  }

  /**
   * Checks whether a bridge is registered under a name, so code that registers
   * ad-hoc shared state can check before registerBridge() throws AVX_R10.
   * Only the registry is read: a bridge() instance's setup() does not run.
   * @param {string} name - The name of the bridge.
   * @returns {boolean} True when a bridge is registered under `name`; false
   * otherwise, including for a name that is not a string.
   */
  hasBridge(name) {
    return hasAppBridge(this.bridges, name);
  }

  /**
   * Returns the names of all registered bridges.
   * @returns {string[]} Registered bridge names.
   */
  getRegisteredBridges() {
    return Object.keys(this.bridges);
  }

  /**
   * Updates all active components in the application.
   */
  updateAll() {
    this.#activeComponents.forEach((comp) => comp.update());
  }

  /**
   * Mounts a page to the main application container.
   * @param {string} name - The name of the page to mount.
   * @param {object} [params] - Dynamic route parameters to inject.
   * @param {object} [options] - Mount options, e.g., transition options.
   * @returns {Promise<void>|void}
   */
  mountPage(name, params = {}, options = {}) {
    const resolved = resolvePageTargets(this.pages, name, options, (pageName) => this.isPageLoader(pageName));
    if (resolved.needsResolve) {
      return this.resolvePage(resolved.needsResolve).then(() => this.mountPage(name, params, options));
    }
    if (!this.#target) return;

    this.#cancelPageLeave?.();
    const { PageClass, LayoutClass, layoutName } = resolved;
    const attachApp = (instance) => {
      instance.$app = this;
    };
    const reuse = reuseActivePage(this.#activeComponents, PageClass, LayoutClass, params, options, attachApp);
    if (reuse.handled) return;

    const { isSameLayout, activeLayout, activeChild } = reuse;
    const incomingTopName = LayoutClass && !isSameLayout ? layoutName : !LayoutClass ? name : null;
    const reserved = reserveKeepAliveEntry(this.#pageCache, incomingTopName);
    if (reserved) {
      this.#reservedPage = reserved;
    }

    const unmountPromise = deactivateOrUnmountOutgoing({
      target: this.#target,
      pageCache: this.#pageCache,
      activeLayout,
      activeChild,
      isSameLayout,
    });

    const proceed = () => {
      if (this.#reservedPage === reserved) this.#reservedPage = null;
      this.#activeComponents = isSameLayout ? [activeLayout] : [];
      this.#activeComponents = mountResolvedPages({
        target: this.#target,
        isSameLayout,
        activeLayout,
        LayoutClass,
        PageClass,
        name,
        params,
        options,
        bridges: this.bridges,
        components: this.components,
        reserved,
        attachApp,
      });
    };

    const restoreReserved = () => {
      if (reserved && this.#reservedPage === reserved) {
        this.#reservedPage = null;
        if (!reserved.cancelled && this.#pageCache) this.#pageCache.set(reserved.name, reserved.entry);
      }
    };

    const mode = options.mode ?? this.router?.options?.transitionMode ?? this.router?.options?.mode;
    if (mode === 'out-in' && options.transition) {
      this.#activeComponents = isSameLayout ? [activeLayout] : [];
      let pending;
      const cancel = () => {
        this.#cancelPageLeave = null;
        pending?.finish();
        restoreReserved();
      };
      this.#cancelPageLeave = cancel;
      const start = async () => {
        if (unmountPromise) await unmountPromise;
        if (this.#cancelPageLeave !== cancel) return;
        pending = leaveBeforeMount(this.#target, isSameLayout ? activeLayout : null, options.transition);
        if (pending) await pending.finished;
        if (this.#cancelPageLeave !== cancel) return;
        this.#cancelPageLeave = null;
        proceed();
      };
      return start().catch((err) => {
        if (this.#cancelPageLeave === cancel) cancel();
        throw err;
      });
    }

    if (unmountPromise) {
      unmountPromise.then(proceed, (err) => {
        restoreReserved();
        throw err;
      });
    } else {
      proceed();
    }
  }
  /**
   * Mounts a component to a target element.
   * @param {string} name - The name of the component to mount.
   * @param {string|null} [targetSelector] - Optional selector for the mount target.
   */
  mount(name, targetSelector = null) {
    const Comp = this.components.get(name);
    if (!Comp) {
      const registeredList = Array.from(this.components.keys()).join(', ');
      throw new AvenxError(AvenxErrorCodes.COMPONENT_NOT_FOUND, name, registeredList);
    }
    const target = targetSelector ? document.querySelector(targetSelector) : this.#target;
    if (!target) {
      throw new AvenxError(AvenxErrorCodes.MOUNT_TARGET_NOT_FOUND, targetSelector || 'default target');
    }
    const compInstance = new Comp(this.bridges);
    compInstance.$app = this;
    compInstance.mount(target);
    mountNestedComponents(target, compInstance, {
      components: this.components,
      bridges: this.bridges,
      attachApp: (instance) => {
        instance.$app = this;
      },
    });
    this.#activeComponents.push(compInstance);
  }

  /**
   * Schedules nested-component reconciliation for a root component mounted via `app.mount()`,
   * ensuring child components rendered inside dynamic `<@portal>` blocks mount, update props, and clean up.
   * @param {AvenxComponent} comp - Component notifying of child host or portal changes.
   */
  __onChildPropsChanged(comp) {
    if (!comp || comp.$isUnmounted) return;
    this.#pendingNestedSync.add(comp);
    if (this.#nestedSyncQueued) return;
    this.#nestedSyncQueued = true;
    queueFlushCallback(() => {
      this.#nestedSyncQueued = false;
      const comps = Array.from(this.#pendingNestedSync);
      this.#pendingNestedSync.clear();
      for (const targetComp of comps) {
        if (targetComp.$isUnmounted) continue;
        const el = typeof targetComp._getElement === 'function' ? targetComp._getElement() : null;
        if (el) {
          this.#mountNestedComponents(el, targetComp);
        }
      }
    });
  }

  /**
   * Finds the owning component instance for a nested mount point element.
   * @param {Element} el - Mount point element.
   * @param {Element} root - Root mount element.
   * @param {AvenxComponent|null} rootComp - Root component instance.
   * @returns {AvenxComponent|null} The owning component instance.
   * @private
   */
  #findNestedOwner(el, root, rootComp) {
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
   * Instantiates components nested inside a root mounted with `mount()`.
   *
   * Mounting a component renders its template, which can add mount points of
   * its own. Each pass mounts the hosts present so far, and repeats until a
   * pass finds none it has not seen, so every depth is reached.
   * @param {Element} root - The element the root component was mounted into.
   * @param {AvenxComponent|null} [rootComp] - Root component instance owning `root`.
   * @returns {Array} The nested component instances that were created.
   * @private
   */
  #mountNestedComponents(root, rootComp = null) {
    const seen = new WeakSet();
    const instances = [];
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
          if (!seen.has(el)) {
            out.push(el);
          }
        }
      }
    };

    for (let depth = 0; depth < 50; depth += 1) {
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
        if (el.__avenx_comp_instance) {
          trackComp(el.__avenx_comp_instance);
          if (el.__axProps && typeof el.__avenx_comp_instance.setProps === 'function') {
            el.__avenx_comp_instance.setProps({ ...el.__axProps });
          }
          continue;
        }

        const owner = this.#findNestedOwner(el, root, rootComp);
        let name = null;
        let Nested = null;

        if (el.hasAttribute('data-avenx-comp')) {
          name = el.getAttribute('data-avenx-comp');
          Nested = this.components.get(name);
        } else if (el.hasAttribute('data-avenx-comp-dynamic')) {
          const dynamicExpr = el.getAttribute('data-avenx-comp-dynamic');
          if (owner && typeof owner._evaluate === 'function') {
            try {
              let resolvedVal = owner._evaluate(dynamicExpr);
              if (resolvedVal && resolvedVal[Symbol.for('rawTarget')]) {
                resolvedVal = resolvedVal[Symbol.for('rawTarget')];
              }
              if (typeof resolvedVal === 'string') {
                name = resolvedVal;
                Nested = this.components.get(resolvedVal);
              } else if (typeof resolvedVal === 'function') {
                Nested = resolvedVal;
                name = resolvedVal.name;
              }
            } catch (e) {
              logger.warn(formatMessage(AvenxErrorCodes.PAGE_PROP_EVALUATION_FAILED, dynamicExpr, e.message || e));
            }
          }
        }

        if (!Nested) {
          if (name) {
            logger.warn(`Nested component "${name}" is not registered, so its mount point stays empty.`);
          }
          continue;
        }

        const props = el.__axProps ? { ...el.__axProps } : {};
        if (!el.__axProps && owner && typeof owner._evaluate === 'function' && el.attributes) {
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

        const nested = Object.keys(props).length > 0 ? new Nested(this.bridges, props) : new Nested(this.bridges);
        nested.$app = this;
        if (owner) {
          nested.$parent = owner;
          nested.__axOwner = owner;
        }
        nested.mount(el);
        trackComp(nested);
        instances.push(nested);
      }
    }
    return instances;
  }

  /**
   * Programmatically clears cached KeepAlive component instances.
   * If componentName is specified, invalidates only that cached instance.
   * If omitted, purges all cached entries.
   * Unmounts cached instances and destroys their cached DOM trees.
   * @param {string} [componentName] - Optional name of component/page to clear from cache.
   * @returns {boolean} True if cache entries were evicted, false otherwise.
   */
  clearKeepAliveCache(componentName) {
    return clearAppKeepAliveCache(componentName, this.#pageCache, this.#reservedPage);
  }
}
