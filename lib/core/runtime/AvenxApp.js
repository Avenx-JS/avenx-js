import { requireRouter } from './routerCapability.js';
import { AvenxError, AvenxErrorCodes, formatMessage } from './AvenxError.js';
import { initInspector } from '../tooling/inspect.js';
import { ProxyHandlerFactory } from '../reactive/proxyHandler.js';
import { isBridge } from './bridge.js';
import { getBuiltins } from './builtins.js';
import { AvenxComponent } from './AvenxComponent.js';
import { enter, leave } from '../renderer/transitions.js';
import { LruCache } from '../utils/LruCache.js';

import { logger } from './AvenxLogger.js';
import { RESERVED_DIRECTIVE_NAMES } from '../renderer/constants.js';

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

const DIRECTIVE_HOOK_ALIASES = { mounted: 'bind', updated: 'update', unmounted: 'unbind' };

/**
 * Exposes the documented `bind` / `update` / `unbind` aliases under the names the
 * renderer calls. A standard hook wins over its alias.
 * @param {object|Function} definition - The directive definition.
 * @returns {object|Function} The definition, or an object inheriting from it.
 */
function withHookAliases(definition) {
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
  /** @type {LruCache|null} */
  #pageCache = null;
  /**
   * The cached page a navigation is about to restore. It is held outside the
   * cache while the outgoing page is cached, so that cache cannot evict it.
   * @type {{name: string, entry: any, cancelled: boolean}|null}
   */
  #reservedPage = null;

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

    const keepAliveLimit = config.keepAliveLimit !== undefined ? config.keepAliveLimit : 5;
    this.#pageCache = new LruCache(keepAliveLimit, (pageName, cachedVal) => {
      if (cachedVal && cachedVal.pageInstance && typeof cachedVal.pageInstance.unmount === 'function') {
        cachedVal.pageInstance.unmount();
      }
    });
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
      let target = resolvedPlugin;
      if (target && target.__esModule && target.default !== undefined) {
        target = target.default;
      } else if (
        target &&
        typeof target === 'object' &&
        'default' in target &&
        (typeof target.default === 'function' || (target.default && typeof target.default.install === 'function'))
      ) {
        target = target.default;
      }

      if (!target) return this;

      if (this.#installedPlugins.has(target)) {
        logger.warn('Plugin already installed.');
        return this;
      }
      this.#installedPlugins.add(target);

      if (typeof target === 'function') {
        return invokePlugin(target, () => target(this, options));
      } else if (target && typeof target.install === 'function') {
        return invokePlugin(target, () => target.install(this, options));
      } else {
        throw new Error('Plugin must be a function or an object with an install method.');
      }
    };

    if (plugin && typeof plugin.then === 'function') {
      this.#installedPlugins.add(plugin);
      return invokePlugin(plugin, () =>
        plugin.then((res) => {
          const out = installResolved(res);
          return out && typeof out.then === 'function' ? out.then(() => this) : this;
        }),
      );
    }

    if (typeof plugin === 'function') {
      this.#installedPlugins.add(plugin);

      // The plugin is invoked exactly once. Retrying it after a failure — which
      // this previously did — replayed whatever side effects it had already
      // performed (registered directives, components, bridges) and discarded
      // the original error, leaving no way to debug a broken plugin.
      return invokePlugin(plugin, () => {
        const res = plugin(this, options);
        if (res && typeof res.then === 'function') {
          return res.then((resolved) => {
            if (resolved !== undefined && resolved !== null) {
              const out = installResolved(resolved);
              return out && typeof out.then === 'function' ? out.then(() => this) : this;
            }
            return this;
          });
        }
        return this;
      });
    }

    if (plugin && typeof plugin.install === 'function') {
      this.#installedPlugins.add(plugin);
      const res = invokePlugin(plugin, () => plugin.install(this, options));
      if (res && typeof res.then === 'function') {
        return res.then(() => this);
      }
      return this;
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
    if (typeof name !== 'string' || name.trim().length === 0) {
      const msg = `Component name must be a non-empty string. received: "${JSON.stringify(name)}"`;
      logger.warn(msg);
      throw new Error(msg);
    }

    const isFunction = typeof compClass === 'function';
    const extendsBase = isFunction && (compClass === AvenxComponent || compClass.prototype instanceof AvenxComponent);

    if (!isFunction || !extendsBase) {
      const receivedType = isFunction ? compClass.name || 'anonymous function' : typeof compClass;
      const msg = `Component "${name}" must be a class extending AvenxComponent. received: "${receivedType}"`;
      logger.warn(msg);
      throw new Error(msg);
    }

    if (this.components.has(name)) {
      throw new AvenxError(AvenxErrorCodes.COMPILER_DUPLICATE_COMPONENT_NAME, `  "${name}"`);
    }
    this.components.set(name, compClass);
  }

  /**
   * Registers a page with the application.
   * Supports synchronous page classes or asynchronous loader functions.
   * @param {string} name - The name of the page.
   * @param {Function} pageClass - The page class or async loader function.
   */
  registerPage(name, pageClass) {
    if (typeof name !== 'string' || name.trim().length === 0) {
      const msg = `Page name must be a non-empty string. received: "${JSON.stringify(name)}"`;
      logger.warn(msg);
      throw new Error(msg);
    }

    const isFunction = typeof pageClass === 'function';
    if (!isFunction) {
      const receivedType = typeof pageClass;
      const msg = `Page "${name}" must be a class extending AvenxComponent or an async loader function. received: "${receivedType}"`;
      logger.warn(msg);
      throw new Error(msg);
    }

    // Only a *different* class is an overwrite. The compiler auto-registers
    // every page under src/pages, and an application may register the same
    // page again by hand -- the routing tutorial tells the reader to do exactly
    // that, and the result was four AVX_W07 warnings in the console on every
    // page load, each claiming an overwrite that does not happen. Re-registering
    // the identical class changes nothing, so there is nothing to report.
    if (this.pages.has(name) && this.pages.get(name) !== pageClass) {
      logger.warn(formatMessage(AvenxErrorCodes.PAGE_ALREADY_REGISTERED, name));
    }

    this.pages.set(name, pageClass);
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
    if (typeof name !== 'string' || name.trim().length === 0) {
      const msg = `Guard name must be a non-empty string. received: "${JSON.stringify(name)}"`;
      logger.warn(msg);
      throw new Error(msg);
    }

    const isFunction = typeof guardClass === 'function';
    if (!isFunction) {
      const receivedType = typeof guardClass;
      const msg = `Guard "${name}" must be a class extending AvenxGuard or a function. received: "${receivedType}"`;
      logger.warn(msg);
      throw new Error(msg);
    }

    // Only a *different* guard is an overwrite. The compiler auto-registers
    // every guard a route names by string, and an application may register the
    // same guard again by hand; re-registering the identical guard changes
    // nothing, so there is nothing to report.
    if (this.guards[name] && this.guards[name] !== guardClass) {
      logger.warn(`Guard "${name}" is already registered with a different guard.`);
    }

    this.guards[name] = guardClass;
  }

  /**
   * Checks whether a registered page is an unresolved async loader function.
   * @param {string} name - The page identifier.
   * @returns {boolean} True if registered as an async loader function.
   */
  isPageLoader(name) {
    const pageOrLoader = this.pages.get(name);
    return (
      typeof pageOrLoader === 'function' &&
      !(pageOrLoader === AvenxComponent || pageOrLoader.prototype instanceof AvenxComponent)
    );
  }

  /**
   * Asynchronously resolves a page component class, calling its loader if lazy.
   * @param {string} name - The page identifier.
   * @returns {Promise<Function>} The resolved page component class.
   */
  async resolvePage(name) {
    const pageOrLoader = this.pages.get(name);
    if (!pageOrLoader) {
      throw new AvenxError(AvenxErrorCodes.PAGE_NOT_FOUND, name);
    }

    const isComponent =
      pageOrLoader === AvenxComponent || (pageOrLoader.prototype && pageOrLoader.prototype instanceof AvenxComponent);

    if (isComponent) {
      return pageOrLoader;
    }

    const loaded = await pageOrLoader();
    const PageClass =
      loaded?.default ||
      loaded?.[name] ||
      (typeof loaded === 'function' ? loaded : Object.values(loaded || {}).find((v) => typeof v === 'function'));

    const valid =
      typeof PageClass === 'function' &&
      (PageClass === AvenxComponent || (PageClass.prototype && PageClass.prototype instanceof AvenxComponent));

    if (!valid) {
      const received = typeof PageClass === 'function' ? PageClass.name || 'anonymous function' : typeof PageClass;
      const msg = `Page "${name}" must be a class extending AvenxComponent. received: "${received}"`;
      logger.warn(msg);
      throw new Error(msg);
    }

    this.pages.set(name, PageClass);
    return PageClass;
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
    if (RESERVED_DIRECTIVE_NAMES.has(name)) {
      logger.warn(
        `"data-ax-${name}" is reserved by the framework, so directive "${name}" will never run. Register it under another name.`,
      );
    }
    this.directives.set(name, withHookAliases(definition));
    return this;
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
    if (typeof name !== 'string' || name.trim().length === 0) {
      const msg = `Bridge name must be a non-empty string. received: "${JSON.stringify(name)}"`;
      logger.warn(msg);
      throw new Error(msg);
    }

    if (Object.prototype.hasOwnProperty.call(this.bridges, name)) {
      const availableBridges = Object.keys(this.bridges)
        .filter((key) => key !== name)
        .join(',');
      const isSameBridge = this.bridges[name] === bridgeData;
      const suggestion = isSameBridge
        ? 'this bridge is already registered; the compiler emits registerBridge for every imported bridge, so remove the hand-written call'
        : 'Please use a unique name';
      throw new AvenxError(AvenxErrorCodes.BRIDGE_ALREADY_EXISTS, name, availableBridges || 'none', suggestion);
    }

    // A bridge() instance is already reactive and already read-only for
    // consumers. Wrapping it again would defeat both, so it is indexed as-is;
    // registration exists only so devtools can enumerate bridges.
    if (isBridge(bridgeData)) {
      this.bridges[name] = bridgeData;
      return;
    }

    const handlerFactory = new ProxyHandlerFactory({
      onChange: () => {},
    });
    const reactiveState = new Proxy(bridgeData, handlerFactory.create());
    this.bridges[name] = reactiveState;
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
   */
  mountPage(name, params = {}, options = {}) {
    const pageOrLoader = this.pages.get(name);
    if (!pageOrLoader) {
      throw new AvenxError(AvenxErrorCodes.PAGE_NOT_FOUND, name);
    }
    if (this.isPageLoader(name)) {
      return this.resolvePage(name).then(() => this.mountPage(name, params, options));
    }
    const layoutRef = options.layout;
    const layoutName = typeof layoutRef === 'string' ? layoutRef : layoutRef?.name || '__inline_layout__';
    const LayoutOrLoader = typeof layoutRef === 'string' ? this.pages.get(layoutRef) : layoutRef;
    const isLayoutClass =
      typeof LayoutOrLoader === 'function' &&
      (LayoutOrLoader === AvenxComponent || LayoutOrLoader.prototype instanceof AvenxComponent);
    if (layoutRef && (!LayoutOrLoader || (typeof layoutRef !== 'string' && !isLayoutClass))) {
      throw new AvenxError(AvenxErrorCodes.PAGE_NOT_FOUND, layoutName || String(layoutRef));
    }
    if (typeof layoutRef === 'string' && this.isPageLoader(layoutRef)) {
      return this.resolvePage(options.layout).then(() => this.mountPage(name, params, options));
    }
    const PageClass = pageOrLoader;
    const LayoutClass = isLayoutClass ? LayoutOrLoader : null;

    if (this.#target) {
      const activeLayout = this.#activeComponents[0];
      const activeLayoutName = activeLayout ? activeLayout.$pageName : null;
      const activeChild = this.#activeComponents[1];

      const isSameLayout = activeLayout && LayoutClass && activeLayout instanceof LayoutClass;
      const isSamePage = !options.layout && activeLayout && activeLayout instanceof PageClass;

      const targetToUpdate = isSameLayout
        ? activeChild && activeChild instanceof PageClass
          ? activeChild
          : null
        : isSamePage
          ? activeLayout
          : null;

      if (targetToUpdate) {
        targetToUpdate.$app = this;
        let paramsChanged = false;
        if (targetToUpdate.params) {
          for (const key of Object.keys(targetToUpdate.params)) {
            if (!(key in params)) {
              delete targetToUpdate.state[key];
              delete targetToUpdate.params[key];
              paramsChanged = true;
            }
          }
        } else {
          targetToUpdate.params = {};
        }

        for (const [key, val] of Object.entries(params)) {
          if (targetToUpdate.params[key] !== val) {
            paramsChanged = true;
          }
          targetToUpdate.state[key] = val;
          targetToUpdate.params[key] = val;
        }

        // A navigation that changed the route parameters re-renders the page it
        // lands on, whether or not the page's template reads any of them: its
        // lifecycle hooks are part of the contract, and onUpdate must run for
        // the route now being shown. This used to happen implicitly, because
        // every state write scheduled a render regardless of what observed it.
        // Now that writes nothing depends on are skipped, the navigation has to
        // say so -- and only when something actually changed, or a re-entry on
        // identical parameters would start reporting an update that never used
        // to happen.
        if (paramsChanged && typeof targetToUpdate.scheduleUpdate === 'function') {
          targetToUpdate.scheduleUpdate();
        }

        if (typeof targetToUpdate.onActivate === 'function') {
          try {
            targetToUpdate.onActivate(params);
          } catch (err) {
            logger.error('Error in onActivate hook:', err);
          }
        }
        return;
      }

      const transitionName = options.transition;
      let unmountPromise = null;
      const toUnmount = [];
      if (isSameLayout) {
        if (activeChild) toUnmount.push(activeChild);
      } else {
        if (activeChild) toUnmount.push(activeChild);
        if (activeLayout) toUnmount.push(activeLayout);
      }

      // Take the incoming top-level page out of the keep-alive cache before the
      // outgoing page is cached. Otherwise caching the outgoing page can push the
      // cache over its limit and evict the very page being navigated to.
      let reserved = null;
      const incomingTopName = LayoutClass && !isSameLayout ? layoutName : !LayoutClass ? name : null;
      if (incomingTopName && this.#pageCache && this.#pageCache.has(incomingTopName)) {
        reserved = { name: incomingTopName, entry: this.#pageCache.get(incomingTopName), cancelled: false };
        this.#pageCache.delete(incomingTopName);
        this.#reservedPage = reserved;
      }

      const unmountPromises = [];
      for (const comp of toUnmount) {
        if (comp === activeLayout && comp._isKeepAlive && this.#pageCache && activeLayoutName) {
          const domFragment = document.createDocumentFragment();
          const children = Array.from(this.#target.childNodes);
          children.forEach((child) => domFragment.appendChild(child));

          delete this.#target.__avenx_comp_instance;
          comp.__setMountTarget(domFragment, true);

          if (typeof comp.onDeactivate === 'function') {
            try {
              comp.onDeactivate();
            } catch (err) {
              logger.error('Error in onDeactivate hook:', err);
            }
          }

          this.#pageCache.set(activeLayoutName, {
            pageInstance: comp,
            domFragment: domFragment,
          });
        } else {
          if (typeof comp.unmount === 'function') {
            const res = comp.unmount();
            if (res instanceof Promise) {
              unmountPromises.push(res);
            }
          }
        }
      }

      if (unmountPromises.length > 0) {
        unmountPromise = Promise.all(unmountPromises);
      }

      const proceed = () => {
        if (this.#reservedPage === reserved) this.#reservedPage = null;
        if (!isSameLayout) {
          this.#activeComponents = [];
        } else {
          this.#activeComponents = [activeLayout];
        }

        let mountTarget = this.#target;
        let wrapper = null;

        if (isSameLayout) {
          wrapper = activeLayout.$element ? activeLayout.$element.querySelector('[data-ax-router-view]') : null;
          if (wrapper) {
            mountTarget = wrapper;
          } else {
            // Fallback if slot wasn't rendered yet
            wrapper = document.createElement('div');
            wrapper.setAttribute('data-ax-router-view', 'true');
            activeLayout.$element.appendChild(wrapper);
            mountTarget = wrapper;
          }
        }

        let exitWrapper = null;
        if (transitionName && mountTarget.childNodes.length > 0 && mountTarget.parentNode) {
          exitWrapper = document.createElement('div');
          exitWrapper.className = 'ax-page-exit-wrapper';
          const children = Array.from(mountTarget.childNodes);
          children.forEach((child) => exitWrapper.appendChild(child));
          mountTarget.parentNode.insertBefore(exitWrapper, mountTarget);
        }

        if (!isSameLayout) {
          mountTarget.innerHTML = '';
        }

        const setupPage = (PClass, pName, pParams, mTarget, isTopLevel) => {
          let inst;
          const cached = isTopLevel && reserved && !reserved.cancelled && pName === incomingTopName ? reserved.entry : null;
          const isCached = !!cached;
          if (isCached) {
            inst = cached.pageInstance;
            const domFragment = cached.domFragment;

            mTarget.appendChild(domFragment);
            inst.__setMountTarget(mTarget, true);
          } else {
            inst = new PClass(this.bridges, this.components);
            inst.$app = this;
            inst.$pageName = pName;
            inst._isKeepAlive = !!options.keepAlive;

            inst.params = pParams;
            for (const [key, val] of Object.entries(pParams)) {
              inst.state[key] = val;
            }

            inst.mount(mTarget);
          }

          if (isCached) {
            inst.params = pParams;
            for (const [key, val] of Object.entries(pParams)) {
              inst.state[key] = val;
            }
          }

          if (typeof inst.onActivate === 'function') {
            try {
              inst.onActivate(pParams);
            } catch (err) {
              logger.error('Error in onActivate hook:', err);
            }
          }
          this.#activeComponents.push(inst);
          return inst;
        };

        if (LayoutClass && !isSameLayout) {
          wrapper = document.createElement('div');
          wrapper.setAttribute('data-ax-router-view', 'true');
          this.#target.appendChild(wrapper);
          const layoutInst = setupPage(LayoutClass, layoutName, params, this.#target, true);

          // Re-find wrapper in case it moved to slot
          wrapper = layoutInst.$element ? layoutInst.$element.querySelector('[data-ax-router-view]') : wrapper;
          setupPage(PageClass, name, params, wrapper, false);
        } else if (LayoutClass && isSameLayout) {
          wrapper.innerHTML = '';
          setupPage(PageClass, name, params, wrapper, false);
        } else {
          setupPage(PageClass, name, params, this.#target, true);
        }

        if (transitionName) {
          // Page transitions operate on existing DOM nodes, so they do not
          // need a template renderer or the DOM diffing machinery.
          if (exitWrapper) {
            leave(exitWrapper, transitionName, () => {
              if (exitWrapper.parentNode) {
                exitWrapper.parentNode.removeChild(exitWrapper);
              }
            });
          }
          const targetForTransition = wrapper || this.#target;
          const newPageChildren = Array.from(targetForTransition.childNodes).filter(
            (node) => node.nodeType === Node.ELEMENT_NODE,
          );
          newPageChildren.forEach((child) => {
            enter(child, transitionName);
          });
        }
      };

      if (unmountPromise) {
        unmountPromise.then(proceed, (err) => {
          // The navigation is abandoned: put the reserved page back so it keeps its state.
          if (reserved && this.#reservedPage === reserved) {
            this.#reservedPage = null;
            if (!reserved.cancelled && this.#pageCache) this.#pageCache.set(reserved.name, reserved.entry);
          }
          throw err;
        });
      } else {
        proceed();
      }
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
    this.#mountNestedComponents(target, compInstance);
    this.#activeComponents.push(compInstance);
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
    for (let depth = 0; depth < 50; depth += 1) {
      const hosts = [
        ...Array.from(root.querySelectorAll('[data-avenx-comp]')),
        ...Array.from(root.querySelectorAll('[data-avenx-comp-dynamic]')),
      ].filter((el) => !seen.has(el));
      if (hosts.length === 0) return instances;
      for (const el of hosts) {
        seen.add(el);
        // A page already mounts the children it renders; skip those hosts.
        if (el.__avenx_comp_instance) continue;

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
    if (!this.#pageCache) return false;

    let evicted = false;
    // A page reserved by an in-flight navigation is still part of the cache as far as callers can tell.
    const reserved = this.#reservedPage;
    if (reserved && !reserved.cancelled) {
      const inst = reserved.entry && reserved.entry.pageInstance;
      const matches =
        componentName === undefined ||
        componentName === null ||
        componentName === '' ||
        reserved.name === componentName ||
        (inst && (inst.$pageName === componentName || inst.constructor?.name === componentName));
      if (matches) {
        reserved.cancelled = true;
        if (inst && typeof inst.unmount === 'function') inst.unmount();
        evicted = true;
        if (componentName !== undefined && componentName !== null && componentName !== '') return true;
      }
    }
    if (componentName !== undefined && componentName !== null && componentName !== '') {
      let keyToRemove = null;
      if (this.#pageCache.has(componentName)) {
        keyToRemove = componentName;
      } else {
        for (const [key, cached] of this.#pageCache.cache.entries()) {
          if (
            cached &&
            cached.pageInstance &&
            (cached.pageInstance.$pageName === componentName || cached.pageInstance.constructor?.name === componentName)
          ) {
            keyToRemove = key;
            break;
          }
        }
      }

      if (keyToRemove) {
        const cached = this.#pageCache.get(keyToRemove);
        this.#pageCache.delete(keyToRemove);
        if (cached && cached.pageInstance && typeof cached.pageInstance.unmount === 'function') {
          cached.pageInstance.unmount();
        }
        evicted = true;
      }
    } else {
      const entries = Array.from(this.#pageCache.cache.entries());
      if (entries.length > 0) {
        evicted = true;
      }
      for (const [key, cached] of entries) {
        this.#pageCache.delete(key);
        if (cached && cached.pageInstance && typeof cached.pageInstance.unmount === 'function') {
          cached.pageInstance.unmount();
        }
      }
      this.#pageCache.clear();
    }
    return evicted;
  }
}
