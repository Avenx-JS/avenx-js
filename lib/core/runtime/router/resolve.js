import { AvenxError, AvenxErrorCodes } from '../AvenxError.js';
import { logger } from '../AvenxLogger.js';

/**
 * Turns a navigation target into the hash the delegate is given: `#`-prefixed
 * and placed under `options.prefix` when the router has one. The hash is kept
 * in its encoded form; parsing/decoding happens per segment and query value.
 * Shared by `navigate()` and route-level redirects so both spell targets alike.
 * @param {string} hash - Target such as `'#/about'`, `'/about'` or `'about'`.
 * @param {{ prefix: (string|undefined)}|null|undefined} options - Router options.
 * @returns {string} The hash to set.
 */
export function normalizeTargetHash(hash, options) {
  let targetHash = hash.startsWith('#') ? hash : '#' + hash;

  if (options && options.prefix) {
    const prefix = options.prefix;
    if (targetHash.startsWith('#/')) {
      targetHash = '#' + prefix + targetHash.substring(1);
    } else if (targetHash.startsWith('#')) {
      targetHash = '#' + prefix + '/' + targetHash.substring(1);
    }
  }
  return targetHash;
}

/*
 * The functions below are called in this order by the router, which keeps the
 * order the route definition has always been read in: meta, then (unless the
 * route redirects) page and layout, then -- after any inline loader has been
 * registered -- guards, then the target route.
 */

/**
 * Walks a matched route's `parent` links and returns the chain ordered from
 * the outermost ancestor to the matched leaf.
 * @param {{ pattern?: string, definition: *, parent?: object }|null|undefined} matchedRoute - The matched route.
 * @returns {Array<{ pattern?: string, definition: *, parent?: object }>} Matched chain, outermost first.
 */
export function getMatchedChain(matchedRoute) {
  const chain = [];
  let current = matchedRoute;
  while (current && typeof current === 'object') {
    chain.push(current);
    current = current.parent;
  }
  chain.reverse();
  return chain;
}

/**
 * A route's merged `meta` from outermost ancestor inward (child overrides parent),
 * or `{}` when no route in the chain defines object metadata.
 * @param {string|object|Function} def - The matched route definition.
 * @param {Array<*>} [ancestorDefs] - Ancestor route definitions, outermost first.
 * @returns {object} The merged route meta.
 */
export function routeMeta(def, ancestorDefs = []) {
  const hasAncestors = Array.isArray(ancestorDefs) && ancestorDefs.length > 0;
  if (!hasAncestors) {
    return typeof def === 'object' && def && def.meta && typeof def.meta === 'object' ? def.meta : {};
  }
  const merged = {};
  for (const anc of ancestorDefs) {
    if (anc && typeof anc === 'object' && anc.meta && typeof anc.meta === 'object') {
      Object.assign(merged, anc.meta);
    }
  }
  if (typeof def === 'object' && def && def.meta && typeof def.meta === 'object') {
    Object.assign(merged, def.meta);
  }
  return merged;
}

/**
 * The page and layout chain a matched route mounts.
 * @typedef {object} ResolvedPage
 * @property {Array<{ pattern?: string, definition: * }>} ancestors - Ancestor matched routes, outermost first.
 * @property {Array<string|object|Function>} layouts - Ancestor layout refs, outermost first.
 * @property {*} parentRouteDef - The immediate parent route's definition, if the route is nested.
 * @property {string|object|Function|null} layoutRef - The immediate parent route's layout (or page), if nested.
 * @property {string|null} pageName - The page to mount; a generated name for an unnamed inline loader.
 * @property {Function|null} inlineLoader - A loader to register under `pageName`, if the route has one.
 */

/**
 * Resolves the page and layout chain of a matched route. Pure: registering an
 * inline loader is left to the caller.
 * @param {{ pattern?: string, definition?: *, parent?: object }} matchedRoute - The matched route.
 * @param {string|object|Function} def - Its definition.
 * @param {number} navigationId - This navigation's id, used to name an unnamed inline loader.
 * @returns {ResolvedPage} The page, layouts and loader.
 */
export function resolvePage(matchedRoute, def, navigationId) {
  const chain = getMatchedChain(matchedRoute);
  const ancestors = chain.slice(0, -1);
  const layouts = [];
  for (const node of ancestors) {
    const aDef = node.definition;
    const ref = aDef && typeof aDef === 'object' ? (aDef.layout ?? aDef.page ?? null) : null;
    if (ref !== null) layouts.push(ref);
  }
  const parentRouteDef = ancestors.length > 0 ? ancestors[ancestors.length - 1].definition : null;
  const layoutRef = layouts.length > 0 ? layouts[layouts.length - 1] : null;
  let pageName = typeof def === 'string' ? def : def ? def.page : null;
  const inlineLoader =
    typeof def === 'function' && !def.prototype?.render
      ? def
      : typeof def === 'object' && def !== null && typeof def.loader === 'function'
        ? def.loader
        : null;
  if (inlineLoader) {
    pageName = pageName || `__lazy_page_${navigationId}`;
  }
  return { ancestors, layouts, parentRouteDef, layoutRef, pageName, inlineLoader };
}

/**
 * The guards a navigation runs: global, then ancestor routes outermost inward,
 * then the matched leaf route.
 * @param {string|object|Function} def - The matched route definition.
 * @param {*|Array<*>} parentRouteDef - Ancestor route definition(s), outermost first.
 * @param {Array<Function|object>} beforeHooks - Global guards; copied, so later registrations do not apply.
 * @returns {Array<Function|object|string>} The guards in execution order.
 */
export function collectGuards(def, parentRouteDef, beforeHooks) {
  const childGuards = typeof def === 'object' && def !== null ? def.guards || [] : [];
  const parents = Array.isArray(parentRouteDef)
    ? parentRouteDef
    : parentRouteDef && typeof parentRouteDef === 'object'
      ? [parentRouteDef]
      : [];
  const parentGuards = parents.flatMap((p) => (p && typeof p === 'object' ? p.guards || [] : []));
  return [...beforeHooks, ...parentGuards, ...childGuards];
}

/**
 * The target route handed to guards and hooks.
 * @param {{ params: object, query: (object|undefined), path: (string|undefined), fragment: (string|undefined), normalizedHash: string }} match - The `RouteMatcher.matchRoute` result.
 * @param {string|null} pageName - The page to mount.
 * @param {object} meta - The route meta.
 * @returns {{ hash: string, path: string, fragment: string, page: string|null, params: object, query: object, meta: object }} The target route.
 */
export function buildTargetRoute(match, pageName, meta) {
  return {
    hash: match.normalizedHash,
    path: match.path || '',
    fragment: match.fragment || '',
    page: pageName,
    params: match.params,
    query: match.query || {},
    meta,
  };
}

/**
 * Copies the current route into the plain `from` object handed to guards and
 * hooks, so they cannot reach the router's reactive route through it.
 * @param {{ hash: string, path: string, fragment: (string|undefined), page: string, params: object, query: object, meta: (object|undefined)}|null} currentRoute - The router's current route.
 * @returns {{ hash: string, path: string, fragment: string, page: string, params: object, query: object, meta: object }|null} A detached copy, or `null` before the first navigation.
 */
export function snapshotRoute(currentRoute) {
  if (!currentRoute) return null;
  return {
    hash: currentRoute.hash,
    path: currentRoute.path,
    fragment: currentRoute.fragment,
    page: currentRoute.page,
    params: { ...currentRoute.params },
    query: { ...currentRoute.query },
    meta: { ...(currentRoute.meta || {}) },
  };
}

/**
 * The transition for a route: its own `transition`, else the router default.
 * @param {string|object|Function} def - The matched route definition.
 * @param {{ transition: (string|undefined)}} options - Router options.
 * @returns {string|undefined} The transition name, if any.
 */
export function resolveTransition(def, options) {
  return (typeof def === 'object' && def.transition) || options.transition;
}

/**
 * Whether a route's page instance is kept alive: its own `keepAlive` when set,
 * else the router default.
 * @param {string|object|Function} def - The matched route definition.
 * @param {{ keepAlive: (boolean|undefined)}} options - Router options.
 * @returns {boolean} True to keep the page alive.
 */
export function resolveKeepAlive(def, options) {
  return typeof def === 'object' && def.keepAlive !== undefined ? !!def.keepAlive : !!options.keepAlive;
}

/**
 * Refuses a route table in which a page is both rebuilt when its parameters
 * change and kept alive: one says to discard the instance, the other to keep it.
 * @param {Object<string, *>|Array<object>} routes - Route definitions, or a parent route's children.
 * @param {{ keepAlive: (boolean|undefined)}} options - Router options.
 * @throws {AvenxError} AVX_R43 for the first such route.
 */
export function refuseKeptAliveRemounts(routes, options) {
  for (const [pattern, def] of Object.entries(routes)) {
    if (!def || typeof def !== 'object') continue;
    if (def.remountOnParams && resolveKeepAlive(def, options)) {
      throw new AvenxError(AvenxErrorCodes.ROUTE_REMOUNT_KEEP_ALIVE, def.path ?? pattern);
    }
    if (def.children) refuseKeptAliveRemounts(def.children, options);
  }
}

/**
 * Keep-alive priorities a route can name.
 * @type {ReadonlySet<string>}
 */
const KEEP_ALIVE_PRIORITY_NAMES = new Set(['low', 'normal', 'high']);

/**
 * The keep-alive priority of a route's page: `keepAlive: { priority }` on the
 * route, else on the router options, else `normal`. `keepAlive: true` is
 * `normal`, so an application that never names a priority evicts in plain
 * least-recently-used order.
 * @param {string|object|Function} def - The matched route definition.
 * @param {{ keepAlive: (boolean|{ priority: (string|undefined)}|undefined)}} options - Router options.
 * @returns {'low'|'normal'|'high'} The priority.
 */
export function resolveKeepAlivePriority(def, options) {
  const own = typeof def === 'object' && def.keepAlive !== undefined ? def.keepAlive : options.keepAlive;
  const priority = own && typeof own === 'object' ? own.priority : undefined;
  if (priority === undefined) return 'normal';
  if (KEEP_ALIVE_PRIORITY_NAMES.has(priority)) return priority;
  logger.warn(`keepAlive priority "${priority}" is not one of "low", "normal" or "high"; using "normal".`);
  return 'normal';
}
