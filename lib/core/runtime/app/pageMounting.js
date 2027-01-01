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
 * Maps each mounted layout instance to the outlet element hosting its direct child route.
 * @type {WeakMap<object, Element>}
 */
const layoutOutlets = new WeakMap();

/**
 * Resolves a single layout reference to its component class and display name.
 * @param {Map<string, Function>} pages - Registered page classes and lazy loaders.
 * @param {string|Function} ref - Layout page name or component class.
 * @param {function(string): boolean} isPageLoaderFn - Checks whether a page name is an unresolved loader.
 * @returns {{needsResolve?: string, LayoutClass?: Function, layoutName?: string}}
 */
function resolveSingleLayout(pages, ref, isPageLoaderFn) {
  const layoutName = typeof ref === 'string' ? ref : ref?.name || '__inline_layout__';
  const LayoutOrLoader = typeof ref === 'string' ? pages.get(ref) : ref;
  const isLayoutClass =
    typeof LayoutOrLoader === 'function' &&
    (LayoutOrLoader === AvenxComponent || LayoutOrLoader.prototype instanceof AvenxComponent);
  if (!LayoutOrLoader || (typeof ref !== 'string' && !isLayoutClass)) {
    throw new AvenxError(AvenxErrorCodes.PAGE_NOT_FOUND, layoutName || String(ref));
  }
  if (typeof ref === 'string' && isPageLoaderFn(ref)) {
    return { needsResolve: ref };
  }
  return { LayoutClass: isLayoutClass ? LayoutOrLoader : null, layoutName };
}

/**
 * Resolves page and optional layout classes (single or chained), or flags lazy loaders that must resolve first.
 * @param {Map<string, Function>} pages - Registered page classes and lazy loaders.
 * @param {string} name - Target page name.
 * @param {object} [options] - Mount options.
 * @param {string|Function} [options.layout] - Optional single layout page name or class.
 * @param {Array<string|Function>} [options.layouts] - Optional layout chain, outermost first.
 * @param {function(string): boolean} isPageLoaderFn - Checks whether a page name is an unresolved loader.
 * @returns {{needsResolve: string|null, PageClass: (Function|undefined), LayoutClass: (Function|null|undefined), layoutName: (string|undefined), layouts: (Array<{LayoutClass: Function|null, layoutName: string}>|undefined)}}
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

  const refs = Array.isArray(options.layouts) ? options.layouts : options.layout ? [options.layout] : [];
  const layouts = [];
  for (const ref of refs) {
    const res = resolveSingleLayout(pages, ref, isPageLoaderFn);
    if (res.needsResolve) return { needsResolve: res.needsResolve };
    if (res.LayoutClass) layouts.push({ LayoutClass: res.LayoutClass, layoutName: res.layoutName });
  }
  const last = layouts.length > 0 ? layouts[layouts.length - 1] : null;

  return {
    needsResolve: null,
    PageClass: pageOrLoader,
    LayoutClass: last ? last.LayoutClass : null,
    layoutName: last ? last.layoutName : undefined,
    layouts,
  };
}

/**
 * Builds the normalized mount chain (layouts outermost-first, leaf last) with chain-scoped cache keys.
 * @param {Array<{LayoutClass: Function, layoutName: string}>|null|undefined} resolvedLayouts - Resolved layouts.
 * @param {Function|null} LayoutClass - Legacy single layout class.
 * @param {Function} PageClass - Leaf page class.
 * @param {string} name - Leaf page name.
 * @param {object} options - Mount options.
 * @returns {Array<{Class: Function, name: string, cacheKey: string, isLeaf: boolean, keepAlive: boolean, keepAlivePriority: string, remountOnParams: boolean, paramNames: (string[]|null)}>}
 */
function buildMountChain(resolvedLayouts, LayoutClass, PageClass, name, options) {
  const layouts = Array.isArray(resolvedLayouts)
    ? resolvedLayouts
    : LayoutClass
      ? [{ LayoutClass, layoutName: typeof options.layout === 'string' ? options.layout : options.layout?.name || '__inline_layout__' }]
      : [];
  const cfgs = Array.isArray(options.layoutConfigs) ? options.layoutConfigs : null;
  const chain = [];
  const keys = [];
  for (let i = 0; i < layouts.length; i++) {
    const { LayoutClass: LClass, layoutName } = layouts[i];
    keys.push(layoutName);
    const cfg = cfgs ? cfgs[i] : options;
    chain.push({
      Class: LClass,
      name: layoutName,
      cacheKey: keys.join('>'),
      isLeaf: false,
      keepAlive: Boolean(cfg?.keepAlive),
      keepAlivePriority: cfg?.keepAlivePriority || 'normal',
      remountOnParams: Boolean(cfgs ? cfgs[i]?.remountOnParams : false),
      paramNames: Array.isArray(cfg?.paramNames) ? cfg.paramNames : null,
    });
  }
  keys.push(name);
  chain.push({
    Class: PageClass,
    name,
    cacheKey: keys.join('>'),
    isLeaf: true,
    keepAlive: Boolean(options.keepAlive),
    keepAlivePriority: options.keepAlivePriority || 'normal',
    remountOnParams: Boolean(options.remountOnParams),
    paramNames: null,
  });
  return chain;
}

/**
 * Whether two sets of route params differ in anything but the query string (optionally scoped to `paramNames`).
 * @param {Record<string, any>} [previous] - The params the page was mounted with or last given.
 * @param {Record<string, any>} next - The incoming params.
 * @param {string[]|null} [paramNames] - Optional subset of parameter names owned by this segment.
 * @returns {boolean} True when a path parameter was added, removed or changed.
 */
function pathParamsDiffer(previous = {}, next, paramNames = null) {
  const keys = paramNames || Object.keys({ ...previous, ...next });
  return keys.some((key) => key !== 'query' && previous[key] !== next[key]);
}

/**
 * Syncs incoming route params onto a mounted or restored instance's `params` and `state`.
 * @param {object} target - Component instance.
 * @param {Record<string, any>} params - Incoming route params.
 * @returns {boolean} True if any param changed.
 */
function syncInstanceParams(target, params) {
  let paramsChanged = false;
  if (target.params) {
    for (const key of Object.keys(target.params)) {
      if (!(key in params)) {
        delete target.state[key];
        delete target.params[key];
        paramsChanged = true;
      }
    }
  } else {
    target.params = {};
  }
  for (const [key, val] of Object.entries(params)) {
    if (target.params[key] !== val) paramsChanged = true;
    target.state[key] = val;
    target.params[key] = val;
  }
  return paramsChanged;
}

/**
 * Reuses the unchanged prefix of active layout/page instances when navigating within matching classes.
 * @param {Array<object>} activeComponents - Currently active instances, outermost first.
 * @param {Function} PageClass - Target page component class.
 * @param {Function|null} LayoutClass - Target single layout component class, if any.
 * @param {Record<string, any>} params - Incoming route parameters.
 * @param {object} options - Mount options.
 * @param {function(object): void} [attachApp] - Associates the owning app instance.
 * @param {Array<{LayoutClass: Function, layoutName: string}>|null} [resolvedLayouts] - Full resolved layout chain.
 * @returns {{handled: boolean, reuseCount: number, isSameLayout: boolean, activeLayout: object|undefined, activeChild: object|undefined}}
 *   Reuse outcome and active component classification.
 */
export function reuseActivePage(
  activeComponents,
  PageClass,
  LayoutClass,
  params,
  options,
  attachApp,
  resolvedLayouts = null,
) {
  const activeLayout = activeComponents[0];
  const activeChild = activeComponents[1];
  const chain = buildMountChain(resolvedLayouts, LayoutClass, PageClass, '__leaf__', options);

  let reuseCount = 0;
  while (reuseCount < activeComponents.length && reuseCount < chain.length) {
    const inst = activeComponents[reuseCount];
    const entry = chain[reuseCount];
    if (!inst || !(inst instanceof entry.Class)) break;
    if (entry.remountOnParams && !entry.keepAlive && pathParamsDiffer(inst.params, params, entry.paramNames)) {
      break;
    }
    reuseCount++;
  }

  const isSameLayout = Boolean(reuseCount > 0 && chain.length > 1);
  const fullMatch = reuseCount === chain.length && activeComponents.length === chain.length;
  if (!fullMatch) {
    return { handled: false, reuseCount, isSameLayout, activeLayout, activeChild };
  }

  const targetToUpdate = activeComponents[reuseCount - 1];
  if (attachApp) attachApp(targetToUpdate);
  // Sync params onto reused layouts silently (no forced re-render unless a param they hold changed).
  for (let i = 0; i < reuseCount - 1; i++) {
    const inst = activeComponents[i];
    if (attachApp) attachApp(inst);
    if (syncInstanceParams(inst, params) && typeof inst.scheduleUpdate === 'function') {
      inst.scheduleUpdate();
    }
  }
  const paramsChanged = syncInstanceParams(targetToUpdate, params);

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

  return { handled: true, reuseCount, isSameLayout, activeLayout, activeChild };
}

/**
 * Extracts a cached keep-alive entry before outgoing pages are cached so LRU
 * eviction cannot evict the page being navigated to.
 * @param {LruCache|null} pageCache - Application keep-alive page cache.
 * @param {string|null} incomingKey - Cache key to reserve.
 * @returns {ReservedKeepAliveEntry|null} The reserved entry record, or null.
 */
export function reserveKeepAliveEntry(pageCache, incomingKey) {
  if (!incomingKey || !pageCache || !pageCache.has(incomingKey)) {
    return null;
  }
  const reserved = { name: incomingKey, entry: pageCache.get(incomingKey), cancelled: false };
  pageCache.delete(incomingKey);
  return reserved;
}

/**
 * Reserves all cached keep-alive entries for the incoming suffix before outgoing
 * entries are deactivated into the cache.
 * @param {LruCache|null} pageCache - Application keep-alive page cache.
 * @param {Array<{cacheKey: string}>} incomingChain - Incoming chain entries to mount/restore.
 * @returns {ReservedKeepAliveEntry[]} Reserved entries in order.
 */
export function reserveKeepAliveEntries(pageCache, incomingChain) {
  const reserved = [];
  if (!pageCache || !Array.isArray(incomingChain)) return reserved;
  for (const item of incomingChain) {
    const entry = reserveKeepAliveEntry(pageCache, item.cacheKey);
    if (entry) reserved.push(entry);
  }
  return reserved;
}

/**
 * Deactivates keep-alive outgoing pages into the cache (innermost first) or unmounts outgoing components.
 * @param {object} context - Outgoing teardown inputs.
 * @param {Element} context.target - Root mount element.
 * @param {LruCache|null} context.pageCache - Application keep-alive page cache.
 * @param {object|undefined} [context.activeLayout] - Currently mounted top-level layout or page.
 * @param {object|undefined} [context.activeChild] - Currently mounted nested layout child page.
 * @param {boolean} [context.isSameLayout] - Whether the active layout stays mounted.
 * @param {Array<object>} [context.activeComponents] - Full active component chain, outermost first.
 * @param {number} [context.reuseCount] - Number of prefix instances kept mounted.
 * @returns {Promise<any[]>|null} Combined async unmount promise, or null if synchronous.
 */
export function deactivateOrUnmountOutgoing({
  target,
  pageCache,
  activeLayout,
  activeChild,
  isSameLayout,
  activeComponents,
  reuseCount,
}) {
  const chain = Array.isArray(activeComponents)
    ? activeComponents
    : [activeLayout, activeChild].filter(Boolean);
  const keepCount = typeof reuseCount === 'number' ? reuseCount : isSameLayout ? 1 : 0;

  const unmountPromises = [];
  // Tear down or cache innermost first so each child detaches from its parent's
  // outlet before the parent layout itself is deactivated or unmounted.
  for (let i = chain.length - 1; i >= keepCount; i--) {
    const comp = chain[i];
    if (!comp) continue;
    const cacheKey = comp._cacheKey || comp.$pageName;
    if (comp._isKeepAlive && pageCache && cacheKey) {
      const mTarget = i === 0 ? target : comp.$element || resolveLayoutOutlet(chain[i - 1]);
      const domFragment = document.createDocumentFragment();
      if (mTarget) {
        const children = Array.from(mTarget.childNodes);
        children.forEach((child) => domFragment.appendChild(child));
        delete mTarget.__avenx_comp_instance;
      }
      comp.__setMountTarget(domFragment, true);
      suspendChecks(domFragment);

      if (typeof comp.onDeactivate === 'function') {
        try {
          comp.onDeactivate();
        } catch (err) {
          logger.error('Error in onDeactivate hook:', err);
        }
      }

      pageCache.set(cacheKey, {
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
 * Resolves the router-view outlet owned by an active layout, creating a fallback if missing.
 * @param {object} activeLayout - Active layout component instance.
 * @returns {Element} The router-view wrapper element.
 */
function resolveLayoutOutlet(activeLayout) {
  const saved = layoutOutlets.get(activeLayout);
  if (saved && activeLayout.$element?.contains?.(saved)) return saved;

  const existing = activeLayout.$element ? activeLayout.$element.querySelector('[data-ax-router-view]') : null;
  if (existing) {
    layoutOutlets.set(activeLayout, existing);
    return existing;
  }

  const wrapper = document.createElement('div');
  wrapper.setAttribute('data-ax-router-view', 'true');
  activeLayout.$element.appendChild(wrapper);
  layoutOutlets.set(activeLayout, wrapper);
  return wrapper;
}

/**
 * Restores a reserved keep-alive page or mounts a fresh page/layout instance.
 * @param {object} context - Instance creation/restoration context.
 * @param {Function} context.PClass - Page or layout component class.
 * @param {string} context.pName - Page or layout name.
 * @param {string} context.cacheKey - Chain-scoped cache key.
 * @param {Record<string, any>} context.pParams - Route parameters.
 * @param {Element} context.mTarget - DOM element to mount into.
 * @param {boolean} context.keepAlive - Whether this segment is kept alive.
 * @param {string} context.keepAlivePriority - Eviction priority for this segment.
 * @param {Map<string, ReservedKeepAliveEntry>} context.reservedMap - Reserved keep-alive entries keyed by cache key.
 * @param {Record<string, any>} context.bridges - Registered bridges.
 * @param {Map<string, Function>} context.components - Registered components.
 * @param {function(object): void} [context.attachApp] - Associates the owning app instance.
 * @param {Array<object>} context.nextActive - Accumulator for active instances.
 * @returns {object} The mounted or restored instance.
 */
function setupPageInstance({
  PClass,
  pName,
  cacheKey,
  pParams,
  mTarget,
  keepAlive,
  keepAlivePriority,
  reservedMap,
  bridges,
  components,
  attachApp,
  nextActive,
}) {
  const reserved = reservedMap.get(cacheKey);
  const cached = reserved && !reserved.cancelled ? reserved.entry : null;
  let inst;

  if (cached) {
    inst = cached.pageInstance;
    mTarget.appendChild(cached.domFragment);
    inst.__setMountTarget(mTarget, true);
    inst.params = pParams;
    for (const [key, val] of Object.entries(pParams)) {
      inst.state[key] = val;
    }
  } else {
    inst = new PClass(bridges, components);
    if (attachApp) attachApp(inst);
    inst.$pageName = pName;
    inst._cacheKey = cacheKey;
    inst._isKeepAlive = Boolean(keepAlive);
    inst._keepAlivePriority = keepAlivePriority || 'normal';
    inst.params = pParams;
    for (const [key, val] of Object.entries(pParams)) {
      inst.state[key] = val;
    }
    inst.mount(mTarget);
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
 * @param {object|null} layout - Deepest retained layout, if any.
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
 * Mounts resolved layout/page instances (to arbitrary nesting depth) into the
 * target container and runs page transitions.
 * @param {object} context - Incoming mount inputs.
 * @param {Element} context.target - Root application container element.
 * @param {boolean} [context.isSameLayout] - Legacy flag: whether the active layout is reused.
 * @param {object|undefined} [context.activeLayout] - Legacy single active layout instance.
 * @param {Array<object>} [context.activeComponents] - Currently active component chain, outermost first.
 * @param {number} [context.reuseCount] - Number of prefix instances kept mounted.
 * @param {Array<{LayoutClass: Function, layoutName: string}>|null} [context.resolvedLayouts] - Full resolved layout chain.
 * @param {Function|null} context.LayoutClass - Legacy single layout class, if any.
 * @param {Function} context.PageClass - Leaf page class to mount.
 * @param {string} context.name - Leaf page name.
 * @param {Record<string, any>} context.params - Route parameters.
 * @param {object} context.options - Mount options (`layout`, `layouts`, `transition`, `keepAlive`).
 * @param {Record<string, any>} context.bridges - Registered bridges.
 * @param {Map<string, Function>} context.components - Registered components.
 * @param {ReservedKeepAliveEntry|ReservedKeepAliveEntry[]|null} context.reserved - Reserved keep-alive entry or entries.
 * @param {function(object): void} [context.attachApp] - Associates the owning app instance.
 * @returns {Array<object>} Updated active component chain, outermost first.
 */
export function mountResolvedPages({
  target,
  isSameLayout,
  activeLayout,
  activeComponents,
  reuseCount,
  resolvedLayouts,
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
  const existingChain = Array.isArray(activeComponents)
    ? activeComponents
    : activeLayout
      ? [activeLayout]
      : [];
  const keepCount = typeof reuseCount === 'number' ? reuseCount : isSameLayout ? 1 : 0;
  const nextActive = existingChain.slice(0, keepCount);
  for (let i = 0; i < nextActive.length; i++) {
    if (syncInstanceParams(nextActive[i], params) && typeof nextActive[i].scheduleUpdate === 'function') {
      nextActive[i].scheduleUpdate();
    }
  }
  const transitionName = options.transition;
  const chain = buildMountChain(resolvedLayouts, LayoutClass, PageClass, name, options);

  const reservedMap = new Map();
  if (Array.isArray(reserved)) {
    for (const item of reserved) {
      if (item && item.name) reservedMap.set(item.name, item);
    }
  } else if (reserved && reserved.name) {
    reservedMap.set(reserved.name, reserved);
  }

  let mountTarget = keepCount > 0 ? resolveLayoutOutlet(nextActive[keepCount - 1]) : target;
  const exitWrapper = wrapOutgoing(mountTarget, transitionName);
  mountTarget.innerHTML = '';

  let transitionTarget = mountTarget;

  for (let i = keepCount; i < chain.length; i++) {
    const entry = chain[i];
    const isLayout = i < chain.length - 1;
    const isCached = Boolean(reservedMap.get(entry.cacheKey) && !reservedMap.get(entry.cacheKey).cancelled);

    let wrapper = null;
    if (isLayout && !isCached) {
      wrapper = document.createElement('div');
      wrapper.setAttribute('data-ax-router-view', 'true');
      mountTarget.appendChild(wrapper);
    }

    const inst = setupPageInstance({
      PClass: entry.Class,
      pName: entry.name,
      cacheKey: entry.cacheKey,
      pParams: params,
      mTarget: mountTarget,
      keepAlive: entry.keepAlive,
      keepAlivePriority: entry.keepAlivePriority,
      reservedMap,
      bridges,
      components,
      attachApp,
      nextActive,
    });

    if (isLayout) {
      const outlet = isCached
        ? resolveLayoutOutlet(inst)
        : (inst.$element?.querySelector?.('[data-ax-router-view]') || wrapper);
      if (outlet) {
        layoutOutlets.set(inst, outlet);
        mountTarget = outlet;
        transitionTarget = outlet;
      }
    }
  }

  if (transitionName) {
    if (exitWrapper) {
      leave(exitWrapper, transitionName, () => {
        if (exitWrapper.parentNode) {
          exitWrapper.parentNode.removeChild(exitWrapper);
        }
      });
    }
    const newPageChildren = Array.from(transitionTarget.childNodes).filter(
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
 * Cancels and unmounts any matching in-flight reserved entries as well.
 * @param {string|undefined|null} componentName - Target page/component name, or omitted to clear all.
 * @param {LruCache|null} pageCache - Application keep-alive page cache.
 * @param {ReservedKeepAliveEntry|ReservedKeepAliveEntry[]|null} reservedPage - Currently reserved keep-alive entry or entries.
 * @returns {boolean} True if at least one cached or reserved entry was evicted.
 */
export function clearKeepAliveCache(componentName, pageCache, reservedPage) {
  if (!pageCache) return false;

  const hasName = componentName !== undefined && componentName !== null && componentName !== '';
  const reservedList = Array.isArray(reservedPage) ? reservedPage : reservedPage ? [reservedPage] : [];
  let evicted = false;

  for (const res of reservedList) {
    if (!res || res.cancelled) continue;
    const inst = res.entry && res.entry.pageInstance;
    const matches =
      !hasName ||
      res.name === componentName ||
      (inst && (inst.$pageName === componentName || inst.constructor?.name === componentName));
    if (matches) {
      res.cancelled = true;
      if (inst && typeof inst.unmount === 'function') inst.unmount();
      evicted = true;
    }
  }

  if (hasName) {
    const keysToRemove = [];
    if (pageCache.has(componentName)) {
      keysToRemove.push(componentName);
    } else {
      for (const [key, cached] of pageCache.cache.entries()) {
        if (
          cached &&
          cached.pageInstance &&
          (cached.pageInstance.$pageName === componentName || cached.pageInstance.constructor?.name === componentName)
        ) {
          keysToRemove.push(key);
        }
      }
    }

    for (const key of keysToRemove) {
      const cached = pageCache.get(key);
      pageCache.delete(key);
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
