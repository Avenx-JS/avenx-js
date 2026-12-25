import { NavigationDelegate } from './NavigationDelegate.js';

/**
 * Reports whether a click on a `data-ax-link` element is the browser's to
 * handle rather than the router's.
 *
 * A click another handler has already prevented, or one made with a button
 * other than the primary one, is not a request to navigate. On a link with an
 * `href`, a held modifier key (new tab, new window, download) and a `download`
 * attribute or a `target` other than `_self` ask the browser for something the
 * router cannot do in place, so the browser keeps those clicks. An element with
 * no browser default, such as a `<button>`, still navigates on a modified click.
 * @param {MouseEvent} event - The click.
 * @param {Element} element - The element carrying `data-ax-link`.
 * @returns {boolean} True when the router must leave the click alone.
 */
function isLeftToBrowser(event, element) {
  if (event.defaultPrevented || (event.button !== undefined && event.button !== 0)) {
    return true;
  }
  const isLink = (element.localName === 'a' || element.localName === 'area') && element.hasAttribute('href');
  if (!isLink) {
    return false;
  }
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || element.hasAttribute('download')) {
    return true;
  }
  const target = element.getAttribute('target');
  return Boolean(target) && target.toLowerCase() !== '_self';
}

/**
 * The key under which the delegate keeps a history entry's position in
 * `history.state`. A hash change gives the new entry a `null` state, while an
 * entry reached with Back or Forward still carries what was stored on it, so
 * the key tells a new entry from a visited one and says how far away it is.
 * @type {string}
 */
const HISTORY_INDEX_KEY = '__avenxHistoryIndex';

/**
 * The key under which the delegate keeps the routers' scroll positions in
 * `history.state`, by router prefix. Beside them, `#native` is what
 * `history.scrollRestoration` was before a router took it over: the browser
 * remembers `'manual'` across a reload, but not whose choice it was.
 * @type {string}
 */
const SCROLL_KEY = '__avenxScrollPositions';

/**
 * How long scrolling must pause before the positions are stored, in
 * milliseconds. Browsers limit how often `history.replaceState` may be called.
 * @type {number}
 */
const SCROLL_SAVE_DELAY = 200;

/**
 * Reports whether this environment has a session history the delegate can
 * read and annotate.
 * @returns {boolean}
 */
function hasHistoryState() {
  return typeof window !== 'undefined' && !!window.history && typeof window.history.replaceState === 'function';
}

/**
 * Reads the position stored on the current history entry.
 * @returns {number|null} The position, or `null` when the entry has none.
 */
function readHistoryIndex() {
  const state = window.history.state;
  if (state && typeof state === 'object' && Number.isInteger(state[HISTORY_INDEX_KEY])) {
    return state[HISTORY_INDEX_KEY];
  }
  return null;
}

/**
 * Stores a value on the current history entry, keeping whatever the
 * application stored there. A state that is not a plain object cannot take
 * the key without being changed, so it is left alone.
 * @param {string} key - The key to store it under.
 * @param {*} value - The value.
 * @returns {boolean} True when the value was stored.
 */
function writeHistoryState(key, value) {
  const state = window.history.state;
  if (state !== null && (typeof state !== 'object' || Array.isArray(state))) {
    return false;
  }
  try {
    window.history.replaceState({ ...state, [key]: value }, '');
    return true;
  } catch {
    return false;
  }
}

/**
 * Browser navigation delegate interacting with window, location, document.title,
 * and hashchange/click events.
 * @augments NavigationDelegate
 */
export class BrowserNavigationDelegate extends NavigationDelegate {
  /**
   * Position of the current history entry, or `null` when it is not known.
   * @type {number|null}
   */
  #historyIndex = null;

  /**
   * The key and snapshot function `trackScroll` was last given.
   * @type {{ key: string, snapshot: function(): object } | null}
   */
  #scroll = null;

  /** Timer of the next store of the scroll positions. */
  #scrollSaveTimer = null;

  /**
   * Creates an instance of BrowserNavigationDelegate.
   */
  constructor() {
    super();
    this.hashListeners = new Set();
    this.linkClickListeners = new Set();

    this.onWindowHashChange = () => {
      // An entry without a position is a new one, one past the last.
      this.#syncHistoryIndex(this.#historyIndex === null ? null : this.#historyIndex + 1, 'new');
      for (const listener of this.hashListeners) {
        listener(this.getHash());
      }
      // The new entry has to carry the positions of the ones before it.
      if (this.#scroll) this.onWindowScroll();
    };

    // Stored while the page is in use, because on a reload the browser ignores
    // what is written once the document is going away. `pagehide` still catches
    // the last moments before the reader leaves for another document.
    this.onWindowScroll = () => {
      clearTimeout(this.#scrollSaveTimer);
      this.#scrollSaveTimer = setTimeout(this.onWindowPageHide, SCROLL_SAVE_DELAY);
    };

    this.onWindowPageHide = () => {
      clearTimeout(this.#scrollSaveTimer);
      if (!this.#scroll) return;
      const { key, snapshot } = this.#scroll;
      writeHistoryState(SCROLL_KEY, {
        ...window.history.state?.[SCROLL_KEY],
        '#native': window.__avenxScroll?.native,
        [key]: snapshot(),
      });
    };

    this.onWindowClick = (e) => {
      if (typeof window === 'undefined' || !e || !e.target || typeof e.target.closest !== 'function') {
        return;
      }
      const target = e.target.closest('[data-ax-link]');
      if (target && !isLeftToBrowser(e, target)) {
        e.preventDefault();
        const route = target.getAttribute('data-ax-link');
        if (route) {
          for (const listener of this.linkClickListeners) {
            listener(route);
          }
        }
      }
    };

    if (typeof window !== 'undefined') {
      this.#syncHistoryIndex(0, 'new');
      window.addEventListener('hashchange', this.onWindowHashChange);
      window.addEventListener('click', this.onWindowClick);
      if (!window.__avenx_routers) {
        window.__avenx_routers = new Set();
      }
    }
  }

  /** @override */
  getHash() {
    if (typeof window !== 'undefined' && window.location) {
      return window.location.hash || '#/';
    }
    return '#/';
  }

  /** @override */
  setHash(hash, options = {}) {
    if (typeof window !== 'undefined' && window.location) {
      // window.location.hash = hash;
      if (options.replace) {
        window.location.replace(hash);
      } else {
        window.location.hash = hash;
      }
      // A hash change is synchronous, so the entry it made or replaced is
      // the current one now, ahead of its hashchange event.
      if (this.#historyIndex !== null) {
        this.#syncHistoryIndex(this.#historyIndex + (options.replace ? 0 : 1), options.replace ? 'replace' : 'new');
      }
    }
  }

  /** @override */
  getHistoryIndex() {
    return this.#historyIndex;
  }

  /**
   * How the current history entry was reached: `'new'` for an entry just
   * added, `'replace'` for one put in place of another, `'traverse'` for one
   * that existed before (Back, Forward, `go()` or a reload). Kept on the
   * window, because the first delegate of a page to see a new entry writes its
   * position, and to the others it would then look like one visited before.
   * @returns {'new'|'replace'|'traverse'|undefined} The type, or `undefined` when it is not known.
   */
  get navigationType() {
    return globalThis.window?.__avenxEntry?.type;
  }

  /**
   * Told about the router's scroll policy on every navigation. Stores the
   * router's positions on the entry the user is on, whenever scrolling pauses
   * and when the document goes away.
   * @param {string} key - The router's prefix.
   * @param {(function(): object)|null} snapshot - Returns the router's positions, or `null` when it does not scroll.
   * @param {boolean} ownsWindow - Whether the router scrolls the window.
   * @returns {object|undefined} The positions stored under `key` earlier, if any.
   */
  trackScroll(key, snapshot, ownsWindow) {
    this.#scroll = snapshot && hasHistoryState() ? { key, snapshot } : null;
    this.#ownWindowScroll(this.#scroll && ownsWindow);
    if (!this.#scroll) return undefined;
    window.addEventListener('pagehide', this.onWindowPageHide);
    // Capturing, because the scroll event of an element does not bubble.
    window.addEventListener('scroll', this.onWindowScroll, true);
    return window.history.state?.[SCROLL_KEY]?.[key];
  }

  /**
   * Sets `history.scrollRestoration` to `'manual'` while any router on the
   * page scrolls the window, and back to what it was when none does.
   * @param {boolean} owns - Whether this delegate's router scrolls the window.
   * @private
   */
  #ownWindowScroll(owns) {
    try {
      const { history } = window;
      const native = history.state?.[SCROLL_KEY]?.['#native'] || history.scrollRestoration;
      const control = (window.__avenxScroll ??= { native, owners: new Set() });
      if (owns) {
        control.owners.add(this);
        history.scrollRestoration = 'manual';
      } else if (control.owners.delete(this) && !control.owners.size) {
        history.scrollRestoration = control.native;
      }
    } catch {
      // No window, or a document that is no longer active and refuses the change.
    }
  }

  /**
   * Takes the position stored on the current history entry, or stores
   * `position` there when it has none.
   * @param {number|null} position - The position of the entry if it is new.
   * @param {string} type - How an entry without a position was reached (see `navigationType`).
   * @private
   */
  #syncHistoryIndex(position, type) {
    if (!hasHistoryState()) {
      return;
    }
    const stored = readHistoryIndex();
    if (stored !== null) {
      this.#historyIndex = stored;
      // The same position as last time is the same entry, seen again.
      if (window.__avenxEntry?.index === stored) return;
      type = 'traverse';
    } else {
      this.#historyIndex = position !== null && writeHistoryState(HISTORY_INDEX_KEY, position) ? position : null;
    }
    window.__avenxEntry = { index: this.#historyIndex, type };
  }

  /** @override */
  back() {
    if (typeof window !== 'undefined' && window.history && typeof window.history.back === 'function') {
      window.history.back();
    }
  }

  /** @override */
  forward() {
    if (typeof window !== 'undefined' && window.history && typeof window.history.forward === 'function') {
      window.history.forward();
    }
  }

  /** @override */
  go(delta) {
    if (typeof window !== 'undefined' && window.history && typeof window.history.go === 'function') {
      window.history.go(delta);
    }
  }

  /** @override */
  onHashChange(callback) {
    this.hashListeners.add(callback);
    return () => this.hashListeners.delete(callback);
  }

  /** @override */
  onLinkClick(callback) {
    this.linkClickListeners.add(callback);
    return () => this.linkClickListeners.delete(callback);
  }

  /** @override */
  setTitle(title) {
    if (typeof document !== 'undefined') {
      document.title = title;
    }
  }

  /** @override */
  registerRouter(router) {
    if (typeof window !== 'undefined') {
      if (!window.__avenx_routers) {
        window.__avenx_routers = new Set();
      }
      window.__avenx_routers.add(router);
    }
  }

  /** @override */
  unregisterRouter(router) {
    if (typeof window !== 'undefined' && window.__avenx_routers) {
      window.__avenx_routers.delete(router);
    }
  }

  /** @override */
  getActiveRouters() {
    if (typeof window !== 'undefined' && window.__avenx_routers) {
      return window.__avenx_routers;
    }
    return new Set();
  }

  /** @override */
  destroy() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('hashchange', this.onWindowHashChange);
      window.removeEventListener('click', this.onWindowClick);
      window.removeEventListener('pagehide', this.onWindowPageHide);
      window.removeEventListener('scroll', this.onWindowScroll, true);
      clearTimeout(this.#scrollSaveTimer);
      this.#ownWindowScroll(false);
    }
    this.hashListeners.clear();
    this.linkClickListeners.clear();
  }
}
