import { parseQuery } from './router/query.js';

/**
 * Decodes a URI component, returning the original value when it is malformed.
 * @param {string} value - Encoded value.
 * @returns {string} Decoded value, or the original when decoding fails.
 */
function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** A path segment that captures one parameter, e.g. `:id`. */
const PARAM_SEGMENT = /^:([a-zA-Z0-9_$]+)$/;

/**
 * How specific a pattern segment is. Higher ranks first. `END` stands for a
 * pattern that has run out of segments: when two patterns match the same path
 * and one is longer, the extra segment can only be a `*` that matched nothing,
 * so the pattern that ends there is the exact match and must win.
 */
const RANK_STATIC = 3;
const RANK_PARAM = 2;
const RANK_END = 1;
const RANK_WILDCARD = 0;

/**
 * Strips a single trailing slash from a normalized `#/...` path longer than `#/`.
 * Preserves `#/` as root and avoids collapsing `#//` into `#/`.
 * @param {string} path - Normalized `#/...` path without query string.
 * @returns {string} Path with at most one trailing slash removed.
 */
function stripTrailingSlash(path) {
  if (path.length > 2 && path.endsWith('/') && !path.endsWith('//')) {
    return path.slice(0, -1);
  }
  return path;
}

/**
 * Pure environment-agnostic module for compiling route patterns and matching URLs.
 */
export class RouteMatcher {
  /**
   * Brings a declared route pattern into the form a normalized hash has.
   *
   * A hash is normalized to `#/path` before matching, but the pattern used to
   * be compiled exactly as written -- so only a pattern spelled `#/...`
   * could ever match. `''`, `'/'` and `'/about'` compiled to regexes
   * (`^$`, `^/$`, `^/about$`) that no normalized hash can satisfy, and the
   * route was silently dead: no match, no error, an empty container.
   *
   * The scaffolded routing template hid this by declaring the root twice,
   * `'': 'Home'` next to `'#/': 'Home'`, so the working spelling carried the
   * dead one. The compiler already treats all four forms as the same route
   * (`normalizeRoute` in lib/compiler/atlas/routes.js), so this is also what
   * makes Atlas's model and the runtime agree about what a route table says.
   * @param {string} routePattern - The pattern as declared.
   * @returns {string} The pattern in `#/path` form.
   */
  static normalizePattern(routePattern) {
    let path = String(routePattern);
    if (path.startsWith('#')) path = path.slice(1);
    if (!path.startsWith('/')) path = '/' + path;
    return stripTrailingSlash('#' + path);
  }

  /**
   * Compiles a route pattern into a regular expression, tracking parameter names.
   * @param {string} routePattern - The route pattern (e.g. '/user/:id').
   * @returns {{regex: RegExp, paramNames: string[]}}
   */
  static compileRoute(routePattern) {
    const paramNames = [];
    const escaped = routePattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');

    const regexStr = escaped.replace(/(:[a-zA-Z0-9_$]+)|(\*)/g, (_match, param) => {
      if (param) {
        paramNames.push(param.slice(1));
        return '([^/]+)';
      }
      paramNames.push('wildcard');
      return '(.*)';
    });

    return { regex: new RegExp(`^${regexStr}$`), paramNames };
  }

  /**
   * Normalizes a hash string with an optional namespace prefix.
   * @param {string} hash - Raw hash string (e.g. '#/app1/home').
   * @param {string} [prefix] - Namespace prefix (e.g. '/app1').
   * @returns {string|null} Normalized hash (e.g. '#/home'), or null if prefix does not match.
   */
  static normalizeHash(hash, prefix) {
    let normalized = hash || '#/';
    const secondHashIndex = normalized.indexOf('#', 1);
    if (secondHashIndex !== -1) {
      normalized = normalized.substring(0, secondHashIndex);
    }

    // A bare '#' is what every `<a href="#">` in a page puts in the URL, and
    // what a browser leaves behind when a hash is cleared. It means the root,
    // so it has to normalize to the root rather than to a path of its own that
    // no pattern can match.
    if (normalized === '#') {
      normalized = '#/';
    }

    if (prefix) {
      const expectedStart = '#' + prefix;
      if (!normalized.startsWith(expectedStart)) {
        return null;
      }
      // The prefix names a path segment, so it only owns a hash that ends
      // there or continues with a separator. Matching on the string alone made
      // `/widget` claim `#/widgets/list`: the router stripped seven characters
      // off an unrelated host route, matched the remainder against its own
      // table and, finding nothing, mounted its `*` fallback over a page it
      // does not own.
      const rest = normalized.substring(expectedStart.length);
      if (!expectedStart.endsWith('/') && rest !== '' && !rest.startsWith('/') && !rest.startsWith('?')) {
        return null;
      }
      normalized = '#' + rest;
      if (!normalized.startsWith('#/')) {
        normalized = '#/' + normalized.substring(1);
      }
    }
    return normalized;
  }

  /**
   * Matches a normalized route pattern against a path segment by segment.
   * Literal segments compare in decoded form; param segments capture one raw
   * segment and decode it once; `*` captures the rest.
   * @param {string} pattern - Normalized pattern (`#/...`).
   * @param {string} pathPart - Encoded path part (`#/...`, no query).
   * @returns {{ params: object, paramNames: string[] } | null}
   */
  static _matchSegments(pattern, pathPart) {
    const patternSegs = pattern.split('/');
    const pathSegs = pathPart.split('/');
    const params = {};
    const paramNames = [];

    let pi = 0;
    let si = 0;
    while (pi < patternSegs.length) {
      const pSeg = patternSegs[pi];

      if (pSeg === '*') {
        paramNames.push('wildcard');
        params.wildcard = pathSegs.slice(si).map((s) => safeDecode(s)).join('/');
        return { params, paramNames };
      }

      if (si >= pathSegs.length) return null;

      const pathSeg = pathSegs[si];
      if (PARAM_SEGMENT.test(pSeg)) {
        if (pathSeg === '') return null;
        const name = pSeg.slice(1);
        paramNames.push(name);
        params[name] = safeDecode(pathSeg);
      } else if (safeDecode(pSeg) !== safeDecode(pathSeg)) {
        return null;
      }

      pi++;
      si++;
    }

    if (si !== pathSegs.length) return null;
    return { params, paramNames };
  }

  /**
   * Scores a normalized pattern segment by segment: a static segment ranks
   * above a `:param`, and a `:param` above a `*`. Segments after a `*` are
   * never compared by the matcher, so they are not scored either.
   * @param {string} pattern - Normalized pattern (`#/...`).
   * @returns {number[]} One score per segment, up to and including a `*`.
   */
  static _rankPattern(pattern) {
    const ranks = [];
    for (const seg of pattern.split('/')) {
      if (seg === '*') {
        ranks.push(RANK_WILDCARD);
        break;
      }
      ranks.push(PARAM_SEGMENT.test(seg) ? RANK_PARAM : RANK_STATIC);
    }
    return ranks;
  }

  /**
   * Compares two pattern ranks lexicographically.
   * @param {number[]} a - Rank of the first pattern.
   * @param {number[]} b - Rank of the second pattern.
   * @returns {number} Negative when `a` is more specific, positive when `b` is, 0 on a tie.
   */
  static _compareRanks(a, b) {
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i++) {
      const ra = i < a.length ? a[i] : RANK_END;
      const rb = i < b.length ? b[i] : RANK_END;
      if (ra !== rb) return rb - ra;
    }
    return 0;
  }

  /**
   * Joins a child route pattern to its parent's pattern.
   * @param {string} basePath - The parent's normalized pattern, or '' at the root.
   * @param {string} routePattern - The pattern as declared.
   * @returns {string} The full pattern, normalized.
   */
  static _joinPattern(basePath, routePattern) {
    let fullPattern = routePattern;
    if (basePath) {
      if (basePath.endsWith('/') && routePattern.startsWith('/')) {
        fullPattern = basePath + routePattern.slice(1);
      } else if (!basePath.endsWith('/') && !routePattern.startsWith('/')) {
        fullPattern = basePath + '/' + routePattern;
      } else {
        fullPattern = basePath + routePattern;
      }
    }

    // Normalized here rather than per declared pattern, so a nested child
    // joins to its parent as written and the join is normalized once.
    return RouteMatcher.normalizePattern(fullPattern);
  }

  /**
   * Walks a route table depth-first in declaration order and reports every
   * route whose pattern matches the path, nested routes included.
   * @param {Object} routes - The routes configuration
   * @param {string} pathPart - The encoded path to match against (no query)
   * @param {string} basePath - The accumulated base path
   * @param {Object|null} parentDef - The parent route definition, if any
   * @param {(match: Object) => void} visit - Called with each match.
   */
  static _collectMatches(routes, pathPart, basePath, parentDef, visit) {
    for (const [routePattern, routeDef] of Object.entries(routes)) {
      // The root `*` is the router's fallback: matchRoute uses it only after
      // no route matched and no other active router claims the hash. A `*`
      // among a parent's children is that parent's fallback instead: it joins
      // to `<parent>/*` and ranks like any other wildcard, so it is tried
      // before the root `*`.
      if (routePattern === '*' && !basePath) continue;

      const fullPattern = RouteMatcher._joinPattern(basePath, routePattern);

      const segmentMatch = RouteMatcher._matchSegments(fullPattern, pathPart);
      if (segmentMatch) {
        visit({
          pattern: fullPattern,
          definition: routeDef,
          parent: parentDef,
          params: segmentMatch.params,
          paramNames: segmentMatch.paramNames,
        });
      }

      if (routeDef && typeof routeDef === 'object' && routeDef.children) {
        let childRoutes = routeDef.children;
        if (Array.isArray(childRoutes)) {
          childRoutes = childRoutes.reduce((acc, child) => {
            acc[child.path] = child;
            return acc;
          }, {});
        }

        const nextParent = parentDef
          ? { pattern: fullPattern, definition: routeDef, parent: parentDef }
          : { pattern: fullPattern, definition: routeDef };
        RouteMatcher._collectMatches(childRoutes, pathPart, fullPattern, nextParent, visit);
      }
    }
  }

  /**
   * Finds the most specific route that matches a path.
   *
   * Routes used to be tried in declaration order and the first match won, so
   * `/users/:id` declared before `/users/new` captured `#/users/new` as
   * `{ id: 'new' }` and the static route could never be reached (#2559).
   * Every matching route is now ranked segment by segment -- static above
   * `:param` above `*` -- and the highest rank wins. Patterns of equal rank
   * keep declaration order (depth-first, a parent before its children).
   * @param {Object} routes - The routes configuration
   * @param {string} pathPart - The encoded path to match against (no query)
   * @param {string} basePath - The accumulated base path
   * @param {Object|null} parentDef - The parent route definition, if any
   * @returns {Object|null} The match result or null if not found
   */
  static _findMatch(routes, pathPart, basePath = '', parentDef = null) {
    let best = null;
    let bestRank = null;
    RouteMatcher._collectMatches(routes, pathPart, basePath, parentDef, (match) => {
      const rank = RouteMatcher._rankPattern(match.pattern);
      // Strictly more specific only: on a tie the earlier declaration stays.
      if (!best || RouteMatcher._compareRanks(rank, bestRank) < 0) {
        best = match;
        bestRank = rank;
      }
    });
    return best;
  }

  /**
   * Checks if the route definitions have a non-fallback match for the given hash.
   * @param {Object<string, any>} routes - Map of route patterns.
   * @param {string} hash - The URL hash.
   * @param {object} [options] - Router options (e.g. prefix).
   * @returns {boolean} True if a non-fallback route matches.
   */
  static matches(routes, hash, options = {}) {
    const normalizedHash = RouteMatcher.normalizeHash(hash, options.prefix);
    if (normalizedHash === null) {
      return false;
    }

    const qIdx = normalizedHash.indexOf('?');
    const pathPart = stripTrailingSlash(qIdx === -1 ? normalizedHash : normalizedHash.slice(0, qIdx));

    return !!this._findMatch(routes, pathPart);
  }

  /**
   * Matches a hash string against a collection of routes.
   * @param {Object<string, any>} routes - Map of route patterns to definitions.
   * @param {string} hash - The URL hash.
   * @param {object} [options] - Router options (e.g. prefix).
   * @param {Iterable<object>} [activeRouters] - Active router instances to check for fallback wildcard resolution.
   * @param {object} [currentRouter] - The current router instance.
   * @returns {object}
   */
  static matchRoute(routes, hash, options = {}, activeRouters = [], currentRouter = null) {
    const normalizedHash = RouteMatcher.normalizeHash(hash, options.prefix);
    if (normalizedHash === null) {
      return { matchedRoute: null, params: {}, otherRouterMatches: false, normalizedHash: null };
    }

    let matchedRoute = null;
    const params = {};

    const qIdx = normalizedHash.indexOf('?');
    const pathPart = stripTrailingSlash(qIdx === -1 ? normalizedHash : normalizedHash.slice(0, qIdx));
    const queryPart = qIdx === -1 ? '' : normalizedHash.slice(qIdx + 1);
    const query = parseQuery(queryPart);

    const found = this._findMatch(routes, pathPart);
    if (found) {
      matchedRoute = { pattern: found.pattern, definition: found.definition };
      if (found.parent) {
        matchedRoute.parent = found.parent;
      }

      Object.assign(params, found.params);

      // Always install `query` on matched params, even when the URL has no
      // `?` segment (value then stays `undefined`). Page state only tracks keys
      // that exist at first mount; omitting the key here meant a page opened
      // without a query string never observed later query changes (#1524).
      params.query = Object.keys(query).length > 0 ? { ...query } : undefined;
    }

    // `#/docs/routing#keep-alive`: normalizeHash leaves out what follows the
    // second `#`, so it takes no part in matching.
    const fragment = safeDecode(hash?.split('#').slice(2).join('#') || '');

    let otherRouterMatches = false;
    if (!matchedRoute) {
      const rawHash = hash || '#/';
      otherRouterMatches = Array.from(activeRouters || []).some(
        (r) => r !== currentRouter && typeof r.matches === 'function' && r.matches(rawHash),
      );

      if (!otherRouterMatches && routes['*']) {
        matchedRoute = { pattern: '*', definition: routes['*'] };
      }
    }

    return { matchedRoute, params, query, path: pathPart, fragment, otherRouterMatches, normalizedHash };
  }
}
