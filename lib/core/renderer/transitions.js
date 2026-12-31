let reducedMotionMode = 'respect';

/**
 * Configures how transitions respond to the user's `prefers-reduced-motion` media preference.
 * @param {'respect'|'ignore'} [mode] - `'respect'` skips animations when reduced motion is preferred; `'ignore'` always animates.
 */
export function setReducedMotion(mode = 'respect') {
  if (mode !== 'respect' && mode !== 'ignore') {
    throw new TypeError(`reducedMotion must be 'respect' or 'ignore'`);
  }
  reducedMotionMode = mode;
}

/**
 * Returns the active reduced-motion handling mode.
 * @returns {'respect'|'ignore'} Current reduced-motion mode.
 */
export function getReducedMotion() {
  return reducedMotionMode;
}

/**
 * Reports whether animations should be suppressed under the current reduced-motion policy.
 * @returns {boolean} True when reduced motion is respected and active.
 */
export function prefersReducedMotion() {
  return (
    reducedMotionMode === 'respect' &&
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches)
  );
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
 * Adds a class for a running transition. `el._transitionClasses` holds each such class
 * with whether the author has it as well, and exists only while a transition runs.
 * @param {Element} el - The animated element.
 * @param {string} name - The class.
 */
function addTransitionClass(el, name) {
  const own = (el._transitionClasses ??= new Map());
  if (!own.has(name)) own.set(name, el.classList.contains(name));
  el.classList.add(name);
}

/**
 * Takes classes of a transition off again, except those the author has as well.
 * @param {Element} el - The animated element.
 * @param {...string} names - The classes.
 */
function removeTransitionClasses(el, ...names) {
  const own = el._transitionClasses;
  if (!own) return;
  for (const name of names) {
    if (own.get(name) === false) el.classList.remove(name);
    own.delete(name);
  }
  if (own.size === 0) delete el._transitionClasses;
}

/**
 * The value to write for an attribute the author changed. For `class` on an element that
 * is animating, that is the author's classes and those of the transition. The value has to
 * be written in one go: taking a transition class off and adding it back restarts it.
 * @param {Element} el - The element being updated.
 * @param {string} name - The attribute name.
 * @param {string} value - The author's value.
 * @returns {string} The value to write.
 */
export function keepTransitionClasses(el, name, value) {
  const own = name === 'class' && el._transitionClasses;
  if (!own) return value;
  const classes = new Set(value.split(/\s+/).filter(Boolean));
  for (const cls of own.keys()) {
    own.set(cls, classes.has(cls));
    classes.add(cls);
  }
  return [...classes].join(' ');
}

/**
 * Adds or removes one class of the author. A class that a running transition holds as well
 * stays until the transition ends.
 * @param {Element} el - The element being updated.
 * @param {string} name - The class.
 * @param {boolean} on - Whether the author wants it.
 */
export function setAuthorClass(el, name, on) {
  const own = el._transitionClasses;
  if (own?.has(name)) own.set(name, on);
  else if (on) el.classList.add(name);
  else el.classList.remove(name);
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

  if (el._cleanupMoveTransition) {
    el._cleanupMoveTransition();
  }
  if (el._cleanupTransition) {
    el._cleanupTransition();
  }

  if (prefersReducedMotion()) return;

  addTransitionClass(el, enterClass);
  addTransitionClass(el, enterActiveClass);

  let resolved = false;
  let timeoutId = null;
  let last = null;

  const onEnd = (event) => {
    if (last && endsSequence(el, event, last)) done();
  };

  const done = () => {
    if (resolved) return;
    resolved = true;
    removeTransitionClasses(el, enterClass, enterActiveClass, enterToClass);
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
      removeTransitionClasses(el, enterClass);
      addTransitionClass(el, enterToClass);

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

  if (el._cleanupMoveTransition) {
    el._cleanupMoveTransition();
  }
  if (el._cleanupTransition) {
    el._cleanupTransition();
  }

  if (prefersReducedMotion()) {
    delete el._isLeaving;
    if (removeCallback) removeCallback();
    return;
  }

  el._isLeaving = true;

  addTransitionClass(el, leaveClass);
  addTransitionClass(el, leaveActiveClass);

  let resolved = false;
  let timeoutId = null;
  let last = null;

  const onEnd = (event) => {
    if (last && endsSequence(el, event, last)) done();
  };

  const done = () => {
    if (resolved) return;
    resolved = true;
    removeTransitionClasses(el, leaveClass, leaveActiveClass, leaveToClass);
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
      removeTransitionClasses(el, leaveClass);
      addTransitionClass(el, leaveToClass);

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
 * Applies the move transition class (`<name>-move`) to a repositioned list row,
 * running a FLIP transform when the caller supplies a non-zero layout delta,
 * and removes the class when the transition ends.
 * @param {Element} el - The moved element.
 * @param {string} transitionName - The transition name (e.g. 'slide').
 * @param {{dx?: number, dy?: number}|null} [delta] - Offset from previous to new layout position.
 */
export function move(el, transitionName, delta = null) {
  if (el.nodeType !== Node.ELEMENT_NODE) return;
  const name = transitionName || 'ax';
  const moveClass = `${name}-move`;

  if (el._cleanupMoveTransition) {
    el._cleanupMoveTransition();
  }

  if (prefersReducedMotion()) return;

  const dx = delta ? delta.dx || 0 : 0;
  const dy = delta ? delta.dy || 0 : 0;
  const hasFlip = dx !== 0 || dy !== 0;
  let undoFlip = null;

  if (hasFlip) {
    const { transform, transitionDuration } = el.style;
    el.style.transform = `translate(${dx}px, ${dy}px)`;
    el.style.transitionDuration = '0s';
    const offset = el.style.transform;
    // Once, and only what still holds the offset: the author may have written a new style since.
    undoFlip = () => {
      if (el.style.transform === offset) el.style.transform = transform;
      if (el.style.transitionDuration === '0s') el.style.transitionDuration = transitionDuration;
      undoFlip = null;
    };
    // Force reflow so the browser commits the starting offset before animating.
    void el.offsetHeight;
  }

  addTransitionClass(el, moveClass);

  let resolved = false;
  let timeoutId = null;
  let last = null;

  const onEnd = (event) => {
    if (last && endsSequence(el, event, last)) done();
  };

  const done = () => {
    if (resolved) return;
    resolved = true;
    removeTransitionClasses(el, moveClass);
    undoFlip?.();
    el.removeEventListener('transitionend', onEnd);
    el.removeEventListener('animationend', onEnd);
    if (timeoutId) clearTimeout(timeoutId);
    delete el._cleanupMoveTransition;
  };

  el._cleanupMoveTransition = done;

  el.addEventListener('transitionend', onEnd);
  el.addEventListener('animationend', onEnd);

  const scheduleEnd = () => {
    if (resolved) return;
    undoFlip?.();
    const duration = getTransitionDuration(el);
    if (duration === 0) {
      done();
    } else {
      last = getLastEntries(el);
      timeoutId = setTimeout(done, duration + 50);
    }
  };

  if (hasFlip) {
    requestAnimationFrame(() => {
      if (resolved) return;
      scheduleEnd();
    });
  } else {
    const duration = getTransitionDuration(el);
    if (duration === 0) {
      done();
    } else {
      last = getLastEntries(el);
      timeoutId = setTimeout(done, duration + 50);
    }
  }
}

