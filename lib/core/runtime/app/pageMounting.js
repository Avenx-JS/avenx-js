/**
 * @file pageMounting.js
 * @description Phased page mounting, keep-alive caching, and route transitions.
 */

import { AvenxComponent } from '../AvenxComponent.js';
import { AvenxError, AvenxErrorCodes } from '../AvenxError.js';
import { logger } from '../AvenxLogger.js';
import { suspendChecks } from '../component/asyncValidation.js';
import { enter, leave } from '../../renderer/transitions.js';
import { LruCache } from '../../utils/LruCache.js';

/**
 * @typedef {object} ReservedKeepAliveEntry
 * @property {string} name - Cache key of the reserved page.
 * @property {{pageInstance: object, domFragment: DocumentFragment}} entry - Cached page record.
 * @property {boolean} cancelled - Whether cache invalidation cancelled restoration.
 */

/**
 * Keep-alive priorities, ranked: a lower rank is evicted first.
 * @type {Readonly<Record<string, number>>}
 */
export const KEEP_ALIVE_PRIORITIES = Object.freeze({ low: 0, normal: 1, high: 2 });

/**
 * Ranks a cached entry's priority; anything unrecognised ranks as `normal`.
 * @param {string|undefined} priority - The entry's priority.
 * @returns {number} Its rank in {@link KEEP_ALIVE_PRIORITIES}.
 */
function priorityRank(priority) {
  return Object.hasOwn(KEEP_ALIVE_PRIORITIES, priority)
    ? KEEP_ALIVE_PRIORITIES[priority]
    : KEEP_ALIVE_PRIORITIES.normal;
}

/**
 * Picks the page to evict from a full cache: the least recently used among
 * the lowest-priority entries. With every entry at one priority this is plain
 * least-recently-used order, which is what `keepAlive: true` has always meant.
 * @param {Map<string, {priority: (string|undefined)}>} entries - Cached pages, least recently used first.
 * @returns {string} The key to evict.
 */
export function selectPageToEvict(entries) {
  let victim;
  let lowest = Infinity;
  for (const [key, cached] of entries) {
    const rank = priorityRank(cached && cached.priority);
    if (rank < lowest) {
      lowest = rank;
      victim = key;
    }
  }
  return victim;
}

/**
 * Creates the application's keep-alive page cache.
 *
 * It holds at most `keepAliveLimit` pages whatever their priorities. When it
 * is full, the least recently used page of the lowest priority present is
 * evicted, so a `high` page is evicted only once no `normal` or `low` page is
 * left to evict.
 * @param {number} keepAliveLimit - Maximum cached top-level pages before eviction.
 * @returns {LruCache} Configured cache that unmounts evicted page instances.
 */
export function createPageCache(keepAliveLimit) {
  return new LruCache(
    keepAliveLimit,
    (_pageName, cachedVal) => {
      if (cachedVal && cachedVal.pageInstance && typeof cachedVal.pageInstance.unmount === 'function') {
        cachedVal.pageInstance.unmount();
      }
    },
    selectPageToEvict,
  );
}

/**
 * Resolves page and optional layout classes, or flags lazy loaders that must resolve first.
 * @param {Map<string, Function>} pages - Registered page classes and lazy loaders.
 * @param {string} name - Target page name.
 * @param {object} [options] - Mount options.
 * @param {string|Function} [options.layout] - Optional layout page name or class.
 * @param {function(string): boolean} isPageLoaderFn - Checks whether a page name is an unresolved loader.
 * @returns {{needsResolve: string|null, PageClass: (Function|undefined), LayoutClass: (Function|null|undefined), layoutName: (string|undefined)}}
 *   Resolution result or pending loader name.
 */
export function resolvePageTargets(pages, name, options = {}, isPageLoaderFn) {
  const pageOrLoader = pages.get(name);
  if (!pageOrLoader) {
    throw new AvenxError(AvenxErrorCodes.PAGE_NOT_FOUND, name);
  }
  if (isPageLoaderFn(name)) {
    return { needsResolve: name };
  }

  const layoutRef = options.layout;
  const layoutName = typeof layoutRef === 'string' ? layoutRef : layoutRef?.name || '__inline_layout__';
  const LayoutOrLoader = typeof layoutRef === 'string' ? pages.get(layoutRef) : layoutRef;
  const isLayoutClass =
    typeof LayoutOrLoader === 'function' &&
    (LayoutOrLoader === AvenxComponent || LayoutOrLoader.prototype instanceof AvenxComponent);
  if (layoutRef && (!LayoutOrLoader || (typeof layoutRef !== 'string' && !isLayoutClass))) {
    throw new AvenxError(AvenxErrorCodes.PAGE_NOT_FOUND, layoutName || String(layoutRef));
  }
  if (typeof layoutRef === 'string' && isPageLoaderFn(layoutRef)) {
    return { needsResolve: layoutRef };
  }

  return {
    needsResolve: null,
    PageClass: pageOrLoader,
    LayoutClass: isLayoutClass ? LayoutOrLoader : null,
    layoutName,
  };
}

/**
 * Whether two sets of route params differ in anything but the query string.
 * @param {Record<string, any>} [previous] - The params the page was mounted with or last given.
 * @param {Record<string, any>} next - The incoming params.
 * @returns {boolean} True when a path parameter was added, removed or changed.
 */
function pathParamsDiffer(previous = {}, next) {
  return Object.keys({ ...previous, ...next }).some((key) => key !== 'query' && previous[key] !== next[key]);
}

/**
 * Reuses the active layout or page instance when navigating within the same component class.
 * @param {Array<object>} activeComponents - Currently active top-level instances.
 * @param {Function} PageClass - Target page component class.
 * @param {Function|null} LayoutClass - Target layout component class, if any.
 * @param {Record<string, any>} params - Incoming route parameters.
 * @param {object} options - Mount options.
 * @param {function(object): void} [attachApp] - Associates the owning app instance.
 * @returns {{handled: boolean, isSameLayout: boolean, activeLayout: object|undefined, activeChild: object|undefined}}
 *   Reuse outcome and active component classification.
 */
export function reuseActivePage(activeComponents, PageClass, LayoutClass, params, options, attachApp) {
  const activeLayout = activeComponents[0];
  const activeChild = activeComponents[1];

  const isSameLayout = Boolean(activeLayout && LayoutClass && activeLayout instanceof LayoutClass);
  const isSamePage = Boolean(!options.layout && activeLayout && activeLayout instanceof PageClass);

  const targetToUpdate = isSameLayout
    ? activeChild && activeChild instanceof PageClass
      ? activeChild
      : null
    : isSamePage
      ? activeLayout
      : null;

  const rebuild =
    options.remountOnParams && !options.keepAlive && targetToUpdate && pathParamsDiffer(targetToUpdate.params, params);
  if (!targetToUpdate || rebuild) {
    return { handled: false, isSameLayout, activeLayout, activeChild };
  }

  if (attachApp) {
    attachApp(targetToUpdate);
  }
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

  // A navigation that changed route parameters re-renders the page even if its
  // template reads none of them, so onUpdate still runs as part of the contract.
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

  return { handled: true, isSameLayout, activeLayout, activeChild };
}

/**
 * Extracts a cached keep-alive entry before outgoing pages are cached so LRU
 * eviction cannot evict the page being navigated to.
 * @param {LruCache|null} pageCache - Application keep-alive page cache.
 * @param {string|null} incomingTopName - Top-level page or layout name to reserve.
 * @returns {ReservedKeepAliveEntry|null} The reserved entry record, or null.
 */
export function reserveKeepAliveEntry(pageCache, incomingTopName) {
  if (!incomingTopName || !pageCache || !pageCache.has(incomingTopName)) {
    return null;
  }
  const reserved = { name: incomingTopName, entry: pageCache.get(incomingTopName), cancelled: false };
  pageCache.delete(incomingTopName);
  return reserved;
}

/**
 * Deactivates keep-alive outgoing pages into the cache or unmounts outgoing components.
 * @param {object} context - Outgoing teardown inputs.
 * @param {Element} context.target - Root mount element.
 * @param {LruCache|null} context.pageCache - Application keep-alive page cache.
 * @param {object|undefined} context.activeLayout - Currently mounted top-level layout or page.
 * @param {object|undefined} context.activeChild - Currently mounted nested layout child page.
 * @param {boolean} context.isSameLayout - Whether the active layout stays mounted.
 * @returns {Promise<any[]>|null} Combined async unmount promise, or null if synchronous.
 */
export function deactivateOrUnmountOutgoing({ target, pageCache, activeLayout, activeChild, isSameLayout }) {
  const activeLayoutName = activeLayout ? activeLayout.$pageName : null;
  const toUnmount = [];
  if (isSameLayout) {
    if (activeChild) toUnmount.push(activeChild);
  } else {
    if (activeChild) toUnmount.push(activeChild);
    if (activeLayout) toUnmount.push(activeLayout);
  }

  const unmountPromises = [];
  for (const comp of toUnmount) {
    if (comp === activeLayout && comp._isKeepAlive && pageCache && activeLayoutName) {
      const domFragment = document.createDocumentFragment();
      const children = Array.from(target.childNodes);
      children.forEach((child) => domFragment.appendChild(child));

      delete target.__avenx_comp_instance;
      comp.__setMountTarget(domFragment, true);
      suspendChecks(domFragment);

      if (typeof comp.onDeactivate === 'function') {
        try {
          comp.onDeactivate();
        } catch (err) {
          logger.error('Error in onDeactivate hook:', err);
        }
      }

      pageCache.set(activeLayoutName, {
        pageInstance: comp,
        domFragment,
        priority: comp._keepAlivePriority || 'normal',
      });
    } else if (typeof comp.unmount === 'function') {
      const res = comp.unmount();
      if (res instanceof Promise) {
        unmountPromises.push(res);
      }
    }
  }

  return unmountPromises.length > 0 ? Promise.all(unmountPromises) : null;
}

/**
 * Resolves the router-view outlet inside an active layout, creating a fallback if missing.
 * @param {object} activeLayout - Active layout component instance.
 * @returns {Element} The router-view wrapper element.
 */
function resolveLayoutOutlet(activeLayout) {
  const existing = activeLayout.$element ? activeLayout.$element.querySelector('[data-ax-router-view]') : null;
  if (existing) return existing;

  const wrapper = document.createElement('div');
  wrapper.setAttribute('data-ax-router-view', 'true');
  activeLayout.$element.appendChild(wrapper);
  return wrapper;
}

/**
 * Restores a reserved keep-alive page or mounts a fresh page/layout instance.
 * @param {object} context - Instance creation/restoration context.
 * @param {Function} context.PClass - Page or layout component class.
 * @param {string} context.pName - Page or layout name.
 * @param {Record<string, any>} context.pParams - Route parameters.
 * @param {Element} context.mTarget - DOM element to mount into.
 * @param {boolean} context.isTopLevel - Whether this entry is the top-level page/layout.
 * @param {string|null} context.incomingTopName - Top-level name eligible for keep-alive restoration.
 * @param {ReservedKeepAliveEntry|null} context.reserved - Reserved keep-alive entry, if any.
 * @param {Record<string, any>} context.bridges - Registered bridges.
 * @param {Map<string, Function>} context.components - Registered components.
 * @param {object} context.options - Mount options.
 * @param {function(object): void} [context.attachApp] - Associates the owning app instance.
 * @param {Array<object>} context.nextActive - Accumulator for active top-level instances.
 * @returns {object} The mounted or restored instance.
 */
function setupPageInstance({
  PClass,
  pName,
  pParams,
  mTarget,
  isTopLevel,
  incomingTopName,
  reserved,
  bridges,
  components,
  options,
  attachApp,
  nextActive,
}) {
  let inst;
  const cached = isTopLevel && reserved && !reserved.cancelled && pName === incomingTopName ? reserved.entry : null;
  const isCached = Boolean(cached);

  if (isCached) {
    inst = cached.pageInstance;
    mTarget.appendChild(cached.domFragment);
    inst.__setMountTarget(mTarget, true);
  } else {
    inst = new PClass(bridges, components);
    if (attachApp) {
      attachApp(inst);
    }
    inst.$pageName = pName;
    inst._isKeepAlive = Boolean(options.keepAlive);
    inst._keepAlivePriority = options.keepAlivePriority || 'normal';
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

  nextActive.push(inst);
  return inst;
}

/**
 * Move the outgoing nodes into a sibling so the outlet can be reused.
 * @param {Element} mountTarget - Page or layout outlet.
 * @param {string} transitionName - Animation name.
 * @returns {Element|null} Outgoing wrapper, if there is content to animate.
 */
function wrapOutgoing(mountTarget, transitionName) {
  let exitWrapper = null;
  if (transitionName && mountTarget.childNodes.length > 0 && mountTarget.parentNode) {
    exitWrapper = document.createElement('div');
    exitWrapper.className = 'ax-page-exit-wrapper';
    const children = Array.from(mountTarget.childNodes);
    children.forEach((child) => exitWrapper.appendChild(mountTarget.removeChild(child)));
    mountTarget.parentNode.insertBefore(exitWrapper, mountTarget);
  }
  return exitWrapper;
}

/**
 * Start a sequential leave using the standard timeout and reduced-motion handling.
 * @param {Element} target - App target.
 * @param {object|null} layout - Retained layout, if any.
 * @param {string} transition - Animation name.
 * @returns {{finished: Promise<void>, finish: Function}|null} Cancellable leave.
 */
export function leaveBeforeMount(target, layout, transition) {
  const wrapper = wrapOutgoing(layout ? resolveLayoutOutlet(layout) : target, transition);
  if (!wrapper) return null;
  const finished = new Promise((resolve) => {
    leave(wrapper, transition, () => {
      if (wrapper.parentNode) wrapper.parentNode.removeChild(wrapper);
      resolve();
    });
  });
  return { finished, finish: () => wrapper._cleanupTransition?.() };
}

/**
 * Mounts resolved layout/page instances into the target container and runs page transitions.
 * @param {object} context - Incoming mount inputs.
 * @param {Element} context.target - Root application container element.
 * @param {boolean} context.isSameLayout - Whether the active layout is reused.
 * @param {object|undefined} context.activeLayout - Currently active layout instance when `isSameLayout`.
 * @param {Function|null} context.LayoutClass - Layout class, if any.
 * @param {Function} context.PageClass - Page class to mount.
 * @param {string} context.name - Page name.
 * @param {Record<string, any>} context.params - Route parameters.
 * @param {object} context.options - Mount options (`layout`, `transition`, `keepAlive`).
 * @param {Record<string, any>} context.bridges - Registered bridges.
 * @param {Map<string, Function>} context.components - Registered components.
 * @param {ReservedKeepAliveEntry|null} context.reserved - Reserved keep-alive entry, if any.
 * @param {function(object): void} [context.attachApp] - Associates the owning app instance.
 * @returns {Array<object>} Updated active top-level component instances.
 */
export function mountResolvedPages({
  target,
  isSameLayout,
  activeLayout,
  LayoutClass,
  PageClass,
  name,
  params,
  options,
  bridges,
  components,
  reserved,
  attachApp,
}) {
  const nextActive = isSameLayout ? [activeLayout] : [];
  const transitionName = options.transition;
  const layoutRef = options.layout;
  const layoutName = typeof layoutRef === 'string' ? layoutRef : layoutRef?.name || '__inline_layout__';
  const incomingTopName = LayoutClass && !isSameLayout ? layoutName : !LayoutClass ? name : null;

  let mountTarget = target;
  let wrapper = null;

  if (isSameLayout) {
    wrapper = resolveLayoutOutlet(activeLayout);
    mountTarget = wrapper;
  }

  const exitWrapper = wrapOutgoing(mountTarget, transitionName);

  if (!isSameLayout) {
    mountTarget.innerHTML = '';
  }

  if (LayoutClass && !isSameLayout) {
    wrapper = document.createElement('div');
    wrapper.setAttribute('data-ax-router-view', 'true');
    target.appendChild(wrapper);
    const layoutInst = setupPageInstance({
      PClass: LayoutClass,
      pName: layoutName,
      pParams: params,
      mTarget: target,
      isTopLevel: true,
      incomingTopName,
      reserved,
      bridges,
      components,
      options,
      attachApp,
      nextActive,
    });

    // Re-find wrapper in case it moved into a slot
    wrapper = layoutInst.$element ? layoutInst.$element.querySelector('[data-ax-router-view]') : wrapper;
    setupPageInstance({
      PClass: PageClass,
      pName: name,
      pParams: params,
      mTarget: wrapper,
      isTopLevel: false,
      incomingTopName,
      reserved,
      bridges,
      components,
      options,
      attachApp,
      nextActive,
    });
  } else if (LayoutClass && isSameLayout) {
    wrapper.innerHTML = '';
    setupPageInstance({
      PClass: PageClass,
      pName: name,
      pParams: params,
      mTarget: wrapper,
      isTopLevel: false,
      incomingTopName,
      reserved,
      bridges,
      components,
      options,
      attachApp,
      nextActive,
    });
  } else {
    setupPageInstance({
      PClass: PageClass,
      pName: name,
      pParams: params,
      mTarget: target,
      isTopLevel: true,
      incomingTopName,
      reserved,
      bridges,
      components,
      options,
      attachApp,
      nextActive,
    });
  }

  if (transitionName) {
    if (exitWrapper) {
      leave(exitWrapper, transitionName, () => {
        if (exitWrapper.parentNode) {
          exitWrapper.parentNode.removeChild(exitWrapper);
        }
      });
    }
    const targetForTransition = wrapper || target;
    const newPageChildren = Array.from(targetForTransition.childNodes).filter(
      (node) => node.nodeType === Node.ELEMENT_NODE,
    );
    newPageChildren.forEach((child) => {
      enter(child, transitionName);
    });
  }

  return nextActive;
}

/**
 * Clears one cached keep-alive entry (by cache key, `$pageName`, or class name) or all entries.
 * Cancels and unmounts any matching in-flight reserved entry as well.
 * @param {string|undefined|null} componentName - Target page/component name, or omitted to clear all.
 * @param {LruCache|null} pageCache - Application keep-alive page cache.
 * @param {ReservedKeepAliveEntry|null} reservedPage - Currently reserved keep-alive entry.
 * @returns {boolean} True if at least one cached or reserved entry was evicted.
 */
export function clearKeepAliveCache(componentName, pageCache, reservedPage) {
  if (!pageCache) return false;

  const hasName = componentName !== undefined && componentName !== null && componentName !== '';
  let evicted = false;

  if (reservedPage && !reservedPage.cancelled) {
    const inst = reservedPage.entry && reservedPage.entry.pageInstance;
    const matches =
      !hasName ||
      reservedPage.name === componentName ||
      (inst && (inst.$pageName === componentName || inst.constructor?.name === componentName));
    if (matches) {
      reservedPage.cancelled = true;
      if (inst && typeof inst.unmount === 'function') inst.unmount();
      evicted = true;
      if (hasName) return true;
    }
  }

  if (hasName) {
    let keyToRemove = null;
    if (pageCache.has(componentName)) {
      keyToRemove = componentName;
    } else {
      for (const [key, cached] of pageCache.cache.entries()) {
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
      const cached = pageCache.get(keyToRemove);
      pageCache.delete(keyToRemove);
      if (cached && cached.pageInstance && typeof cached.pageInstance.unmount === 'function') {
        cached.pageInstance.unmount();
      }
      evicted = true;
    }
  } else {
    const entries = Array.from(pageCache.cache.entries());
    if (entries.length > 0) {
      evicted = true;
    }
    for (const [key, cached] of entries) {
      pageCache.delete(key);
      if (cached && cached.pageInstance && typeof cached.pageInstance.unmount === 'function') {
        cached.pageInstance.unmount();
      }
    }
    pageCache.clear();
  }

  return evicted;
}
