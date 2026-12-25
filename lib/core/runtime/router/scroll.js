import { logger } from '../AvenxLogger.js';
import { afterLayout } from './presentation.js';

/**
 * A scroll position, as handed to `scrollBehavior` in `saved`.
 * @typedef {object} ScrollPosition
 * @property {number} left - Horizontal offset in pixels.
 * @property {number} top - Vertical offset in pixels.
 */

/**
 * What a `scrollBehavior` returns: an offset, an element, or nothing.
 * @typedef {{ top: (number|undefined), left: (number|undefined), el: (string|Element|undefined), behavior: (string|undefined) } | false | null | undefined} ScrollTarget
 */

/** @type {ScrollPosition} */
const TOP = { left: 0, top: 0 };

/**
 * The policy used when the application gives none: back to the recorded
 * position on Back, Forward and reload, to the element a fragment names, and
 * to the top otherwise. A fragment that names nothing on the page already
 * shown leaves the scroll alone, as a browser does.
 * @param {{ hash: string, fragment: string }} to - The route navigated to.
 * @param {{ hash: string } | null} from - The route left.
 * @param {ScrollPosition|null} saved - The position recorded for the entry.
 * @returns {ScrollTarget} Where to scroll.
 */
function defaultScrollBehavior(to, from, saved) {
  const el = !saved && to.fragment && document.getElementById(to.fragment);
  if (el) return { el };
  return saved || (to.fragment && from?.hash === to.hash ? null : TOP);
}

/**
 * The scroll policy of one router: records the position of each history entry
 * and applies `scrollBehavior` after a navigation has mounted.
 *
 * Positions are kept in memory under the position of their history entry,
 * because by the time a hash change is reported `history.state` already
 * belongs to the entry reached and the one left can no longer be written. The
 * delegate stores all of them on the current entry from time to time, so that a
 * reload does not lose them.
 */
export class RouterScroll {
  /** @type {import('../AvenxRouter.js').AvenxRouter} */
  #router;

  /**
   * Positions by the position of their history entry.
   * @type {Record<number, ScrollPosition>}
   */
  #positions = {};

  /**
   * Positions by route hash, for `scrollRestoration: 'auto'`.
   * @type {Record<string, ScrollPosition>}
   */
  #byHash = {};

  /**
   * Position of the history entry whose page is on screen, or `null` when it
   * is unknown or that entry no longer exists.
   * @type {number|null}
   */
  #entry = null;

  /** Counts the navigations started, refused ones included. */
  #arrivals = 0;

  /** Identifies the last committed navigation that scrolls. */
  #run = 0;

  /**
   * False from the mount of a page until its scroll has been applied. In that
   * time the window still has the offset of the page before it, which must not
   * be recorded for the new one.
   */
  #settled = false;

  /**
   * @param {import('../AvenxRouter.js').AvenxRouter} router - The router to scroll for. Its options are read on use.
   */
  constructor(router) {
    this.#router = router;
  }

  /**
   * The policy in force: `scrollBehavior`, else what the older
   * `scrollRestoration` option asks for, else the default.
   * @returns {Function|null|undefined|false} The policy, or a falsy value when this router does not scroll.
   */
  get #policy() {
    const { scrollBehavior, scrollRestoration: mode, scrollElement, prefix } = this.#router.options;
    if (!globalThis.window?.scrollTo) return null;
    if (scrollBehavior !== undefined || mode === 'manual') return scrollBehavior;
    if (mode) return (to, from) => from?.hash !== to.hash && ((mode === 'auto' && this.#byHash[to.hash]) || TOP);
    // A prefixed router that shares the page is an embedded one: the window
    // is not its to move unless the application says so.
    const isEmbedded = prefix && !scrollElement && this.#router.delegate.getActiveRouters()?.size > 1;
    return isEmbedded ? null : defaultScrollBehavior;
  }

  /**
   * Takes note of the history entry a navigation reached. Runs before
   * anything about the navigation is decided.
   * @param {number|null} index - The entry's position.
   * @returns {ScrollPosition|null} The position recorded for the entry when it was visited before.
   */
  arrive(index) {
    const { delegate, options } = this.#router;
    const policy = this.#policy;
    // On every navigation, because the browser keeps its setting per entry.
    const stored = delegate.trackScroll?.(
      options.prefix || '',
      policy && (() => this.#record()),
      policy && !options.scrollElement,
    );
    if (!this.#arrivals++) Object.assign(this.#positions, stored);

    const { navigationType: type } = delegate;
    if (type === 'traverse') return this.#positions[index] || null;
    // A new entry removes the ones ahead, and a replaced entry is another
    // page: neither may inherit what was recorded there.
    const isGone = (entry) => entry === index || (type === 'new' && entry > index);
    for (const entry in this.#positions) {
      if (isGone(+entry)) delete this.#positions[entry];
    }
    if (isGone(this.#entry)) this.#entry = null;
    return null;
  }

  /**
   * Moves to another history entry, recording the position of the one left.
   * Called while the page left is still on screen.
   * @param {number|null} index - Position of the entry moved to.
   * @returns {void}
   */
  moveTo(index) {
    if (index === null || index !== this.#entry) this.#record();
    this.#entry = index;
  }

  /**
   * Marks that a page is about to mount and will be scrolled. Drops any scroll
   * still pending for the page before it.
   * @returns {number} Identifies the scroll, for `apply`.
   */
  begin() {
    this.#settled = false;
    return ++this.#run;
  }

  /**
   * Asks the policy where to scroll once the mounted page has been laid out,
   * and scrolls there. Skipped when another page has started to mount since.
   * @param {number|null} run - What `begin` returned, or `null` to do nothing.
   * @param {object} to - The route navigated to.
   * @param {object|null} from - The route left.
   * @param {ScrollPosition|null} saved - The position recorded for the entry.
   * @returns {void}
   */
  apply(run, to, from, saved) {
    if (!this.#policy) return;
    afterLayout(async () => {
      if (run !== this.#run) return;
      const arrivals = this.#arrivals;
      try {
        const policy = this.#policy;
        let target = policy && policy(to, from, saved);
        // Only a promise is awaited, so that nothing is painted in between otherwise.
        if (target?.then) target = await target;
        // Unless the reader has moved on while the policy was waiting.
        if (target && run === this.#run && arrivals === this.#arrivals) this.#scrollTo(target);
      } catch (err) {
        logger.error('Error in scrollBehavior:', err);
      }
      if (run === this.#run) this.#settled = true;
    });
  }

  /**
   * Scrolls to what the policy returned.
   * @param {ScrollTarget} target - The policy's result.
   * @returns {void}
   */
  #scrollTo({ el, left, top, behavior }) {
    const box = this.#box;
    if (!box) return;
    if (typeof el === 'string') {
      // As an id first, because a fragment such as `2-setup` is a valid id but
      // not a valid selector.
      el = (el[0] === '#' && document.getElementById(el.slice(1))) || document.querySelector(el);
      if (!el) return;
    }
    if (el && box === window) {
      el.scrollIntoView({ behavior });
      return;
    }
    // Not scrollIntoView, which would move the window around the box too.
    if (el) top = box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top;
    // An axis that is undefined keeps its offset.
    box.scrollTo({ left, top, behavior });
  }

  /**
   * What this router scrolls: `scrollElement`, or the window.
   * @returns {Window|Element|null} The scrolling box, or `null` when `scrollElement` is not in the page.
   */
  get #box() {
    const { scrollElement = window } = this.#router.options;
    return typeof scrollElement === 'string' ? document.querySelector(scrollElement) : scrollElement;
  }

  /**
   * Records the current offset for the page on screen.
   * @returns {Record<number, ScrollPosition>} The positions by history entry, for the delegate to store.
   */
  #record() {
    const box = this.#settled && this.#policy && this.#box;
    if (box) {
      const { scrollX = 0, scrollY = 0, scrollLeft: left = scrollX, scrollTop: top = scrollY } = box;
      this.#byHash[this.#router.currentRoute?.hash] = { left, top };
      if (this.#entry !== null) this.#positions[this.#entry] = { left, top };
    }
    return this.#positions;
  }
}
