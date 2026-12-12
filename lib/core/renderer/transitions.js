const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** @type {'respect'|'ignore'} */
let reducedMotionMode = 'respect';
/** @type {Function|null} */
let observedMatchMedia = null;
/** @type {MediaQueryList|null} */
let mediaQueryList = null;
/** @type {Function|null} */
let mediaQueryListener = null;
let prefersReduced = false;

function detachMediaQuery() {
  if (mediaQueryList && mediaQueryListener) {
    if (typeof mediaQueryList.removeEventListener === 'function') {
      mediaQueryList.removeEventListener('change', mediaQueryListener);
    } else if (typeof mediaQueryList.removeListener === 'function') {
      mediaQueryList.removeListener(mediaQueryListener);
    }
  }
  mediaQueryList = null;
  mediaQueryListener = null;
  observedMatchMedia = null;
  prefersReduced = false;
}

function observeReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    if (observedMatchMedia !== null) detachMediaQuery();
    return false;
  }
  if (observedMatchMedia !== window.matchMedia) {
    detachMediaQuery();
    observedMatchMedia = window.matchMedia;
    const mql = window.matchMedia(REDUCED_MOTION_QUERY);
    if (!mql) return false;
    mediaQueryList = mql;
    prefersReduced = Boolean(mql.matches);
    mediaQueryListener = (event) => {
      prefersReduced = Boolean(event.matches);
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', mediaQueryListener);
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(mediaQueryListener);
    }
  }
  return prefersReduced;
}

/**
 * Configures how the transition runtime responds to `prefers-reduced-motion: reduce`.
 * @param {'respect'|'ignore'} [mode='respect']
 */
export function setReducedMotion(mode = 'respect') {
  if (mode !== 'respect' && mode !== 'ignore') {
    throw new TypeError(`reducedMotion must be 'respect' or 'ignore', received ${JSON.stringify(mode)}`);
  }
  reducedMotionMode = mode;
}

/**
 * Returns the active reduced-motion policy (`'respect'` or `'ignore'`).
 * @returns {'respect'|'ignore'}
 */
export function getReducedMotion() {
  return reducedMotionMode;
}

/**
 * Returns true when transitions should skip animation and apply their final state immediately.
 * @returns {boolean}
 */
export function prefersReducedMotion() {
  return reducedMotionMode === 'respect' && observeReducedMotion();
}

/**
 * Milliseconds for each entry of a computed time list such as `0.1s, 800ms`.
 * @param {string} timeStr
 * @returns {number[]}
 */
function parseTimes(timeStr) {
  return (timeStr || '').split(',').map((t) => {
    const match = t.trim().match(/^([0-9.]+)(s|ms)$/i);
    if (!match) return 0;
    const val = parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    return unit === 'ms' ? val : val * 1000;
  });
}

/**
 * Helper to compute transition/animation duration from element computed styles.
 * @param {Element} el
 * @returns {number} duration in ms
 */
function getTransitionDuration(el) {
  if (!el || typeof window === 'undefined' || !window.getComputedStyle) return 0;
  const styles = window.getComputedStyle(el);
  const transitionDelay = styles.transitionDelay || '';
  const transitionDuration = styles.transitionDuration || '';
  const animationDelay = styles.animationDelay || '';
  const animationDuration = styles.animationDuration || '';

  const parseTime = (timeStr) => Math.max(...parseTimes(timeStr), 0);

  const tDuration = parseTime(transitionDuration);
  const tDelay = parseTime(transitionDelay);
  const aDuration = parseTime(animationDuration);
  const aDelay = parseTime(animationDelay);

  return Math.max(tDuration + tDelay, aDuration + aDelay);
}

/**
 * The transition properties and animation names on an element that finish last, by delay
 * plus duration. The name list sets how many entries there are and a shorter duration or
 * delay list repeats, as in CSS. A missing `transition-property` reads as its initial `all`.
 * @param {Element} el
 * @returns {{ transitions: string[], animations: string[] }}
 */
function getLastEntries(el) {
  const styles = window.getComputedStyle(el);
  const entries = (names, durations, delays, missing) => {
    const times = parseTimes(durations);
    const waits = parseTimes(delays);
    return (names || '').split(',').map((name, i) => ({
      name: name.trim() || missing,
      total: times[i % times.length] + waits[i % waits.length],
    }));
  };
  const transitions = entries(styles.transitionProperty, styles.transitionDuration, styles.transitionDelay, 'all');
  const animations = entries(styles.animationName, styles.animationDuration, styles.animationDelay, '');
  const longest = Math.max(0, ...transitions.map((entry) => entry.total), ...animations.map((entry) => entry.total));
  const endingLast = (list) =>
    list.filter((entry) => entry.total > 0 && longest - entry.total < 1).map((entry) => entry.name);
  return { transitions: endingLast(transitions), animations: endingLast(animations) };
}

/**
 * Whether an end event ends the whole sequence: it fired on the element itself, for one of
 * the entries that finish last. A shorthand such as `margin` covers its longhands
 * (`margin-top`), and `all` covers every property.
 * @param {Element} el
 * @param {TransitionEvent|AnimationEvent} event
 * @param {{ transitions: string[], animations: string[] }} last
 * @returns {boolean}
 */
function endsSequence(el, event, last) {
  if (event.target !== el) return false;
  if (event.type === 'animationend') {
    return last.animations.some((name) => name === '' || name === event.animationName);
  }
  const property = event.propertyName || '';
  return last.transitions.some((name) => name === 'all' || name === property || property.startsWith(`${name}-`));
}


/**
 * Applies the enter transition classes and triggers animation/transition.
 * @param {Element} el - The element to animate.
 * @param {string} transitionName - The transition name (e.g. 'fade').
 */
export function enter(el, transitionName) {
  if (el.nodeType !== Node.ELEMENT_NODE) return;
  const name = transitionName || 'ax';
  const enterClass = `${name}-enter`;
  const enterActiveClass = `${name}-enter-active`;
  const enterToClass = `${name}-enter-to`;

  if (el._cleanupTransition) {
    el._cleanupTransition();
  }

  if (prefersReducedMotion()) {
    el.classList.remove(enterClass, enterActiveClass, enterToClass);
    return;
  }

  el.classList.add(enterClass);
  el.classList.add(enterActiveClass);

  let resolved = false;
  let timeoutId = null;
  let last = null;

  const onEnd = (event) => {
    if (last && endsSequence(el, event, last)) done();
  };

  const done = () => {
    if (resolved) return;
    resolved = true;
    el.classList.remove(enterClass);
    el.classList.remove(enterActiveClass);
    el.classList.remove(enterToClass);
    el.removeEventListener('transitionend', onEnd);
    el.removeEventListener('animationend', onEnd);
    if (timeoutId) clearTimeout(timeoutId);
    delete el._cleanupTransition;
  };

  el._cleanupTransition = done;

  el.addEventListener('transitionend', onEnd);
  el.addEventListener('animationend', onEnd);

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (resolved) return;
      el.classList.remove(enterClass);
      el.classList.add(enterToClass);

      const duration = getTransitionDuration(el);
      if (duration === 0) {
        done();
      } else {
        last = getLastEntries(el);
        timeoutId = setTimeout(done, duration + 50);
      }
    });
  });
}

/**
 * Applies the leave transition classes, triggers animation, and cleans up when complete.
 * @param {Element} el - The element to animate.
 * @param {string} transitionName - The transition name (e.g. 'fade').
 * @param {function(): void} removeCallback - Callback invoked when the leave transition completes.
 */
export function leave(el, transitionName, removeCallback) {
  if (el.nodeType !== Node.ELEMENT_NODE) {
    if (removeCallback) removeCallback();
    return;
  }
  const name = transitionName || 'ax';
  const leaveClass = `${name}-leave`;
  const leaveActiveClass = `${name}-leave-active`;
  const leaveToClass = `${name}-leave-to`;

  if (el._cleanupTransition) {
    el._cleanupTransition();
  }

  if (prefersReducedMotion()) {
    el.classList.remove(leaveClass, leaveActiveClass, leaveToClass);
    delete el._isLeaving;
    if (removeCallback) removeCallback();
    return;
  }

  el._isLeaving = true;

  el.classList.add(leaveClass);
  el.classList.add(leaveActiveClass);

  let resolved = false;
  let timeoutId = null;
  let last = null;

  const onEnd = (event) => {
    if (last && endsSequence(el, event, last)) done();
  };

  const done = () => {
    if (resolved) return;
    resolved = true;
    el.classList.remove(leaveClass);
    el.classList.remove(leaveActiveClass);
    el.classList.remove(leaveToClass);
    el.removeEventListener('transitionend', onEnd);
    el.removeEventListener('animationend', onEnd);
    if (timeoutId) clearTimeout(timeoutId);
    delete el._cleanupTransition;
    delete el._isLeaving;
    if (removeCallback) removeCallback();
  };

  el._cleanupTransition = done;

  el.addEventListener('transitionend', onEnd);
  el.addEventListener('animationend', onEnd);

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (resolved) return;
      el.classList.remove(leaveClass);
      el.classList.add(leaveToClass);

      const duration = getTransitionDuration(el);
      if (duration === 0) {
        done();
      } else {
        last = getLastEntries(el);
        timeoutId = setTimeout(done, duration + 50);
      }
    });
  });
}

