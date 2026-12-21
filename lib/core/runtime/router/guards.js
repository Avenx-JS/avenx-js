import { AvenxErrorCodes, formatMessage, AvenxError } from '../AvenxError.js';
import { GuardContext } from '../AvenxGuard.js';
import { logger } from '../AvenxLogger.js';

/** Default time a guard may take before the navigation fails, in milliseconds. */
const DEFAULT_GUARD_TIMEOUT = 5000;

/**
 * Returned by `invokeGuard` for a guard name nothing registered. Module-private,
 * so no guard can return it; a sentinel rather than a wrapper object keeps the
 * per-guard call free of allocation.
 */
const UNREGISTERED_GUARD = Symbol('unregistered guard');

/** Settles the race in `runResolveHooks` when a hook outlives `guardTimeout`. */
const HOOK_TIMED_OUT = Symbol('hook timed out');

/**
 * Builds the capabilities handed to a guard for one navigation.
 *
 * A guard used to receive nothing but the route, which made "is this visitor
 * signed in?" unanswerable: it had no supported route to shared state. The
 * context carries the application's bridges and the router asking, and
 * deliberately carries no browser globals -- a guard that needs one reads it
 * through a bridge, like everything else.
 * @param {object|null|undefined} app - The application the router belongs to.
 * @param {object} router - The router running the guard.
 * @returns {GuardContext} The context for this navigation.
 */
export function createGuardContext(app, router) {
  return new GuardContext({
    bridges: app ? app.bridges : {},
    app: app || null,
    router,
  });
}

/**
 * Whether a guard result is a control object: `{ cancel: true }` or
 * `{ redirect: '<hash>' }`. Such a result stops the guard chain.
 * @param {*} result - A guard's resolved return value.
 * @returns {boolean} True for a cancel or redirect control object.
 */
export function isGuardControlObject(result) {
  return (
    typeof result === 'object' && result !== null && (result.cancel === true || typeof result.redirect === 'string')
  );
}

/**
 * Builds the hash a `{ redirect }` guard result navigates to, appending its
 * `state` and `query` entries (nullish values skipped) as query parameters.
 * @param {{ redirect: string, state: (object|undefined), query: (object|undefined)}} result - The redirect control object.
 * @returns {string} The redirect target with any extra query parameters.
 */
export function buildGuardRedirectPath(result) {
  let redirectPath = result.redirect;
  const paramsToAppend = { ...result.state, ...result.query };
  if (Object.keys(paramsToAppend).length > 0) {
    const [pathPart, queryPart] = redirectPath.split('?');
    const searchParams = new URLSearchParams(queryPart || '');
    for (const [key, value] of Object.entries(paramsToAppend)) {
      if (value !== undefined && value !== null) {
        searchParams.set(key, String(value));
      }
    }
    redirectPath = pathPart + '?' + searchParams.toString();
  }
  return redirectPath;
}

/**
 * Calls one guard and returns its raw result. A string resolves through
 * `lookupGuard`; a name nothing registered denies the navigation, because a
 * route that looks guarded must be guarded, never silently open.
 * @param {Function|object|string} guard - Guard class, function, instance or registered name.
 * @param {object} to - The target route.
 * @param {object|null} from - The route being left.
 * @param {GuardContext} context - The context handed to the guard.
 * @param {function(string): (Function|object|undefined)} lookupGuard - Resolves a guard name.
 * @returns {*} The guard's result, or `UNREGISTERED_GUARD` for an unknown name.
 */
function invokeGuard(guard, to, from, context, lookupGuard) {
  let resolvedGuard = guard;
  if (typeof resolvedGuard === 'string') {
    resolvedGuard = lookupGuard(resolvedGuard);
    if (!resolvedGuard) {
      logger.error(
        `Route guard "${guard}" for "${to.hash}" is a string and is not registered. Register it with app.registerGuard("${guard}", ...) or pass the guard class directly. Navigation denied.`,
      );
      return UNREGISTERED_GUARD;
    }
  }
  if (typeof resolvedGuard === 'function') {
    if (resolvedGuard.prototype && typeof resolvedGuard.prototype.canActivate === 'function') {
      const instance = new resolvedGuard(context);
      return instance.canActivate(to, from, context);
    }
    return resolvedGuard(to, from, context);
  }
  if (resolvedGuard && typeof resolvedGuard.canActivate === 'function') {
    return resolvedGuard.canActivate(to, from, context);
  }
  return true;
}

/**
 * Sequentially executes guards for a route transition.
 *
 * The chain stops at the first guard that returns `false`, a string or a
 * control object, and resolves with that result; it resolves `true` when every
 * guard allows. `undefined` warns (`ROUTER_GUARD_UNDEFINED_RETURN`) and
 * continues. A guard that throws or rejects is logged (`ROUTER_GUARD_ERROR`)
 * and denies the navigation. A guard that outlives `options.guardTimeout`
 * (default 5000 ms) rejects the returned promise with `ROUTER_GUARD_TIMEOUT`.
 * @param {Array<Function|object|string>} guards - Guards, in execution order.
 * @param {object} to - The target route.
 * @param {object|null} from - The route being left.
 * @param {object} env - What the guards run against. `env.options` is read
 *   again for every guard, so it may be a getter onto live state.
 * @param {function(): GuardContext} env.createContext - Builds a fresh context per guard.
 * @param {function(string): (Function|object|undefined)} env.lookupGuard - Resolves a guard registered by name.
 * @param {{ guardTimeout: (number|undefined)}|null} [env.options] - Router options, for `guardTimeout`.
 * @returns {Promise<boolean|string|object>} Result of the guard checks.
 */
export function runGuards(guards, to, from, env) {
  const { createContext, lookupGuard } = env;
  return new Promise((resolve, reject) => {
    const nextGuard = (index) => {
      if (index >= guards.length) {
        resolve(true);
        return;
      }
      let canActivateResult;
      // Built per guard rather than per navigation so a guard that runs
      // after an earlier one mutated a bridge sees the current registry.
      const context = createContext();
      try {
        canActivateResult = invokeGuard(guards[index], to, from, context, lookupGuard);
        if (canActivateResult === UNREGISTERED_GUARD) {
          resolve(false);
          return;
        }
      } catch (err) {
        canActivateResult = Promise.reject(err);
      }

      const options = env.options;
      const guardTimeout = options && options.guardTimeout !== undefined ? options.guardTimeout : DEFAULT_GUARD_TIMEOUT;

      let timeoutId;
      const timeoutPromise = new Promise((_, reqReject) => {
        timeoutId = setTimeout(() => {
          reqReject(new AvenxError(AvenxErrorCodes.ROUTER_GUARD_TIMEOUT, guardTimeout, to.hash));
        }, guardTimeout);
      });

      Promise.race([Promise.resolve(canActivateResult), timeoutPromise])
        .then((result) => {
          clearTimeout(timeoutId);
          if (result === undefined) {
            logger.warn(formatMessage(AvenxErrorCodes.ROUTER_GUARD_UNDEFINED_RETURN, to.hash));
            nextGuard(index + 1);
            return;
          }
          if (result === false || typeof result === 'string' || isGuardControlObject(result)) {
            resolve(result);
          } else {
            nextGuard(index + 1);
          }
        })
        .catch((err) => {
          clearTimeout(timeoutId);
          if (err.code === AvenxErrorCodes.ROUTER_GUARD_TIMEOUT) {
            reject(err);
          } else {
            logger.error(formatMessage(AvenxErrorCodes.ROUTER_GUARD_ERROR, to.hash, err));
            resolve(false);
          }
        });
    };
    nextGuard(0);
  });
}

/**
 * Executes `beforeResolve` hooks in registration order, awaiting each one.
 *
 * The hooks run once the guards have allowed a navigation and before its page
 * mounts. They can delay the mount but not change its outcome: the return
 * value is ignored, and a hook that throws or rejects is logged
 * (`ROUTER_GUARD_ERROR`) without stopping the others or the navigation. A hook
 * still pending after `options.guardTimeout` (default 5000 ms) is logged
 * (`ROUTER_GUARD_TIMEOUT`) and no longer waited for, so a hook that never
 * settles cannot stall navigation.
 * @param {Array<Function>} hooks - The registered hooks, snapshotted by the caller.
 * @param {object} to - The route being navigated to.
 * @param {object|null} from - The route being left.
 * @param {object} env - What the hooks run against.
 * @param {function(): boolean} env.isStale - True once a newer navigation has
 *   started; the remaining hooks are then skipped.
 * @param {{ guardTimeout: (number|undefined)}|null} [env.options] - Router options, for `guardTimeout`.
 * @returns {Promise<void>} Settles when every hook has settled or timed out.
 */
export async function runResolveHooks(hooks, to, from, env) {
  for (const hook of hooks) {
    if (env.isStale()) return;
    const options = env.options;
    const timeout = options && options.guardTimeout !== undefined ? options.guardTimeout : DEFAULT_GUARD_TIMEOUT;
    let timeoutId;
    const timedOut = new Promise((resolve) => {
      timeoutId = setTimeout(() => resolve(HOOK_TIMED_OUT), timeout);
    });
    try {
      const outcome = await Promise.race([Promise.resolve().then(() => hook(to, from)), timedOut]);
      if (outcome === HOOK_TIMED_OUT) {
        logger.warn(formatMessage(AvenxErrorCodes.ROUTER_GUARD_TIMEOUT, timeout, to.hash));
      }
    } catch (err) {
      logger.error(formatMessage(AvenxErrorCodes.ROUTER_GUARD_ERROR, to.hash, err));
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

/**
 * Executes after-navigation hooks in registration order. A hook that throws
 * or rejects is logged (`ROUTER_GUARD_ERROR`) and does not stop the others.
 * @param {Iterable<Function>} hooks - The registered after hooks.
 * @param {object} to - The route navigated to.
 * @param {object|null} from - The route left.
 * @returns {void}
 */
export function runAfterHooks(hooks, to, from) {
  for (const hook of hooks) {
    try {
      const res = hook(to, from);
      if (res && typeof res.catch === 'function') {
        res.catch((err) => {
          logger.error(formatMessage(AvenxErrorCodes.ROUTER_GUARD_ERROR, to.hash, err));
        });
      }
    } catch (err) {
      logger.error(formatMessage(AvenxErrorCodes.ROUTER_GUARD_ERROR, to.hash, err));
    }
  }
}
