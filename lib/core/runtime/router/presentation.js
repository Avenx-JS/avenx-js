import { AvenxErrorCodes, formatMessage } from '../AvenxError.js';
import { logger } from '../AvenxLogger.js';
import { announce, manageFocus } from '../navigation/A11yManager.js';

/**
 * Picks how to wait for the next frame: `requestAnimationFrame` when the
 * window has it, the next macrotask otherwise. The choice is made once, when
 * called, and the returned scheduler keeps it.
 * @returns {function(Function): void} Schedules a callback.
 */
function frameScheduler() {
  return typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
    ? (cb) => window.requestAnimationFrame(cb)
    : (cb) => setTimeout(cb, 0);
}

/**
 * Runs a callback two frames from now, when a page that has just mounted has
 * been laid out.
 * @param {Function} callback - What to run.
 * @returns {void}
 */
export function afterLayout(callback) {
  const schedule = frameScheduler();
  schedule(() => schedule(callback));
}

/**
 * Resolves a route's `title` and hands it, wrapped in `titlePrefix` and
 * `titleSuffix`, to `setTitle`. A function title is called with the route
 * params; one that throws warns (`ROUTE_TITLE_EVALUATION_FAILED`). A title that
 * does not resolve to a string leaves the current title alone.
 * @param {string|object|Function} def - The matched route definition.
 * @param {object} params - Parsed route parameters.
 * @param {{ titlePrefix: (string|undefined), titleSuffix: (string|undefined)}} options - Router options.
 * @param {function(string): void} setTitle - Writes the document title.
 * @returns {void}
 */
export function applyTitle(def, params, options, setTitle) {
  const rawTitle = typeof def === 'object' ? def.title : undefined;
  if (rawTitle === undefined) return;

  let resolved;
  if (typeof rawTitle === 'function') {
    try {
      resolved = rawTitle(params);
    } catch (err) {
      logger.warn(formatMessage(AvenxErrorCodes.ROUTE_TITLE_EVALUATION_FAILED, err));
      return;
    }
  } else {
    resolved = rawTitle;
  }

  if (typeof resolved !== 'string') return;

  const prefix = options.titlePrefix || '';
  const suffix = options.titleSuffix || '';
  setTitle(prefix + resolved + suffix);
}

/**
 * Announces the new document title and, after the initial load, moves focus
 * into the page on the next frame. The focus root is the active page's
 * container (`app.activePage.$element`), then `main`, then `body`;
 * within it `manageFocus` looks for `a11y.focusTarget`.
 * @param {object} env - Read on every use, so its properties may be getters onto live state.
 * @param {{ announceRouteChanges: (boolean|undefined), focusOnNavigate: (boolean|undefined), focusTarget: (string|undefined)}} env.a11y - Router a11y settings.
 * @param {{ activePage: ({ $element: (Element|null|undefined)}|null|undefined)}|null|undefined} env.app - The application, consulted when focus moves.
 * @param {boolean} isInitialLoad - Whether this is the first navigation to land.
 * @returns {boolean} The initial-load flag for the next navigation: unchanged without a `document`, otherwise `false`.
 */
export function applyA11y(env, isInitialLoad) {
  if (typeof document === 'undefined') return isInitialLoad;

  if (env.a11y.announceRouteChanges) {
    if (document.title) {
      announce(document.title);
    }
  }

  if (env.a11y.focusOnNavigate && !isInitialLoad) {
    frameScheduler()(() => {
      if (typeof document === 'undefined') return;
      const pageRoot =
        (env.app && env.app.activePage && env.app.activePage.$element) ||
        (typeof document.querySelector === 'function'
          ? document.querySelector('main') || document.body
          : document.body || null);

      if (pageRoot) {
        manageFocus(pageRoot, env.a11y.focusTarget);
      }
    });
  }

  return false;
}
