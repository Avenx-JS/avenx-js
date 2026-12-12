import assert from 'assert';
import '../helpers/register-happy-dom.js';

import { enter, leave, setReducedMotion, getReducedMotion } from '../../lib/core/renderer/transitions.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';

/**
 * A transition ends with the property that finishes last (#2236). A `transitionend` for a
 * faster property, or one that bubbles up from a child element, leaves the classes on.
 */
console.log('Testing transitions that end with the property that finishes last...');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitForRaf = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

const NO_MOTION = {
  transitionProperty: 'all',
  transitionDuration: '0s',
  transitionDelay: '0s',
  animationName: 'none',
  animationDuration: '0s',
  animationDelay: '0s',
};
const FADE_AND_SLIDE = { transitionProperty: 'opacity, transform', transitionDuration: '0.1s, 0.8s' };

// happy-dom does not compute transition styles, so each element's computed style is given here.
const computed = new Map();
const realGetComputedStyle = window.getComputedStyle;
window.getComputedStyle = (el) => computed.get(el) || realGetComputedStyle.call(window, el);

function element(style) {
  const el = document.createElement('p');
  const child = document.createElement('span');
  el.appendChild(child);
  document.body.appendChild(el);
  computed.set(el, { ...NO_MOTION, ...style });
  return { el, child };
}

const transitionEnd = (target, propertyName) => {
  const event = new window.TransitionEvent('transitionend', { propertyName, bubbles: true });
  // happy-dom drops propertyName from the init dictionary, so it is set as a browser sets it.
  Object.defineProperty(event, 'propertyName', { value: propertyName });
  return target.dispatchEvent(event);
};
const animationEnd = (target, animationName) =>
  target.dispatchEvent(new window.AnimationEvent('animationend', { animationName, bubbles: true }));
const classes = (el) => [...el.classList].sort().join(' ');

try {
  // Entering: only the slower property's end takes the classes off.
  {
    const { el, child } = element(FADE_AND_SLIDE);
    enter(el, 'fade');
    await waitForRaf();
    assert.strictEqual(classes(el), 'fade-enter-active fade-enter-to');
    transitionEnd(el, 'opacity');
    assert.strictEqual(classes(el), 'fade-enter-active fade-enter-to', 'opacity ends first and the enter goes on');
    transitionEnd(child, 'transform');
    assert.strictEqual(classes(el), 'fade-enter-active fade-enter-to', "a child's transitionend does not end it");
    transitionEnd(el, 'transform');
    assert.strictEqual(classes(el), '', 'the enter ends with transform');
    assert.strictEqual(el._cleanupTransition, undefined);
  }

  // Leaving: the element is removed only after the slower property.
  {
    const { el } = element(FADE_AND_SLIDE);
    let removed = 0;
    leave(el, 'fade', () => removed++);
    await waitForRaf();
    transitionEnd(el, 'opacity');
    assert.strictEqual(classes(el), 'fade-leave-active fade-leave-to', 'opacity ends first and the leave goes on');
    assert.strictEqual(removed, 0, 'the element is not removed while transform runs');
    assert.strictEqual(el._isLeaving, true);
    transitionEnd(el, 'transform');
    assert.strictEqual(classes(el), '');
    assert.strictEqual(removed, 1, 'the leave ends with transform');
    assert.strictEqual(el._isLeaving, undefined);
  }

  // A delay counts: the property that finishes last ends it, not the longest duration.
  {
    const { el } = element({
      transitionProperty: 'opacity, transform',
      transitionDuration: '0.6s, 0.1s',
      transitionDelay: '0s, 0.7s',
    });
    enter(el, 'fade');
    await waitForRaf();
    transitionEnd(el, 'opacity');
    assert.strictEqual(classes(el), 'fade-enter-active fade-enter-to', 'transform finishes at 800ms, after opacity');
    transitionEnd(el, 'transform');
    assert.strictEqual(classes(el), '');
  }

  // One property, or several of the same length: the first end event ends it, as before.
  for (const style of [
    { transitionProperty: 'opacity', transitionDuration: '0.3s' },
    { transitionProperty: 'opacity, transform', transitionDuration: '0.3s' },
    { transitionProperty: 'opacity, transform', transitionDuration: '0.3s, 300ms' },
  ]) {
    const { el } = element(style);
    enter(el, 'fade');
    await waitForRaf();
    transitionEnd(el, 'opacity');
    assert.strictEqual(classes(el), '', `${style.transitionDuration} ends on the first transitionend`);
  }

  // A shorthand covers its longhands, and `all` covers every property.
  {
    const { el } = element({ transitionProperty: 'margin, opacity', transitionDuration: '0.8s, 0.1s' });
    enter(el, 'fade');
    await waitForRaf();
    transitionEnd(el, 'opacity');
    assert.strictEqual(classes(el), 'fade-enter-active fade-enter-to');
    transitionEnd(el, 'margin-top');
    assert.strictEqual(classes(el), '', 'margin-top ends a margin transition');
  }
  {
    const { el } = element({ transitionProperty: 'all', transitionDuration: '0.5s' });
    enter(el, 'fade');
    await waitForRaf();
    transitionEnd(el, 'background-color');
    assert.strictEqual(classes(el), '', 'any property ends an `all` transition');
  }

  // Animations: animationend still ends the sequence when the animation finishes last.
  {
    const { el, child } = element({
      transitionProperty: 'opacity',
      transitionDuration: '0.1s',
      animationName: 'spin',
      animationDuration: '0.8s',
    });
    enter(el, 'fade');
    await waitForRaf();
    transitionEnd(el, 'opacity');
    animationEnd(child, 'spin');
    assert.strictEqual(classes(el), 'fade-enter-active fade-enter-to', 'neither ends the 800ms animation');
    animationEnd(el, 'spin');
    assert.strictEqual(classes(el), '', 'the animation ends it');
  }
  {
    const { el } = element({
      transitionProperty: 'transform',
      transitionDuration: '0.8s',
      animationName: 'pulse',
      animationDuration: '0.1s',
    });
    enter(el, 'fade');
    await waitForRaf();
    animationEnd(el, 'pulse');
    assert.strictEqual(classes(el), 'fade-enter-active fade-enter-to', 'a shorter animation does not end it');
    transitionEnd(el, 'transform');
    assert.strictEqual(classes(el), '');
  }

  // The fallback timeout still ends a sequence whose last event never arrives.
  {
    const { el } = element({ transitionProperty: 'opacity, transform', transitionDuration: '20ms, 40ms' });
    let removed = 0;
    leave(el, 'fade', () => removed++);
    await waitForRaf();
    transitionEnd(el, 'opacity');
    assert.strictEqual(removed, 0);
    await sleep(150);
    assert.strictEqual(classes(el), '', 'the timeout ends it');
    assert.strictEqual(removed, 1);
  }

  // Rapid toggling: a leave tears down the running enter, and the leave ends with its own last property.
  {
    const { el } = element(FADE_AND_SLIDE);
    enter(el, 'fade');
    await waitForRaf();
    let removed = 0;
    leave(el, 'fade', () => removed++);
    assert.strictEqual(classes(el), 'fade-leave fade-leave-active', 'the enter classes are gone at once');
    await waitForRaf();
    transitionEnd(el, 'opacity');
    assert.strictEqual(removed, 0);
    transitionEnd(el, 'transform');
    assert.strictEqual(removed, 1);
    assert.strictEqual(classes(el), '');
  }

  // No CSS at all: cleanup still runs as soon as the -to class is applied.
  {
    const { el } = element({});
    let removed = 0;
    enter(el, 'fade');
    await waitForRaf();
    assert.strictEqual(classes(el), '');
    leave(el, 'fade', () => removed++);
    await waitForRaf();
    assert.strictEqual(removed, 1);
  }

  // prefers-reduced-motion (#2339)
  {
    const origMatchMedia = window.matchMedia;
    const makeMatchMedia = (initialMatches) => {
      let matches = initialMatches;
      const listeners = new Set();
      const mql = {
        get matches() {
          return matches;
        },
        media: '(prefers-reduced-motion: reduce)',
        addEventListener(type, fn) {
          if (type === 'change') listeners.add(fn);
        },
        removeEventListener(type, fn) {
          if (type === 'change') listeners.delete(fn);
        },
        setMatches(next) {
          matches = next;
          for (const fn of listeners) fn({ matches: next });
        },
      };
      return { fn: () => mql, mql };
    };

    try {
      // 1. Preference set: enter and leave apply final state immediately without animating
      const reduced = makeMatchMedia(true);
      window.matchMedia = reduced.fn;
      setReducedMotion('respect');
      {
        const { el } = element(FADE_AND_SLIDE);
        enter(el, 'fade');
        assert.strictEqual(classes(el), '', 'reduced motion enter leaves no transition classes');
        assert.strictEqual(el._cleanupTransition, undefined, 'no pending cleanup or timeout');

        let removed = 0;
        leave(el, 'fade', () => removed++);
        assert.strictEqual(removed, 1, 'reduced motion leave invokes callback immediately');
        assert.strictEqual(classes(el), '', 'reduced motion leave leaves no transition classes');
        assert.strictEqual(el._isLeaving, undefined);
      }

      // 2. Runtime preference change: toggling reduce off -> on -> off takes effect without reload
      reduced.mql.setMatches(false);
      {
        const { el } = element(FADE_AND_SLIDE);
        let removed = 0;
        leave(el, 'fade', () => removed++);
        await waitForRaf();
        assert.strictEqual(classes(el), 'fade-leave-active fade-leave-to', 'animates when preference turns off');
        assert.strictEqual(removed, 0);
        transitionEnd(el, 'transform');
        assert.strictEqual(removed, 1);
      }

      reduced.mql.setMatches(true);
      {
        const { el } = element(FADE_AND_SLIDE);
        let removed = 0;
        leave(el, 'fade', () => removed++);
        assert.strictEqual(removed, 1, 'skips animation immediately when preference turns back on');
      }

      // 3. AvenxApp reducedMotion: 'ignore' reproduces always-animate behaviour; default is 'respect'
      const mount = document.createElement('div');
      mount.id = 'reduced-motion-app';
      document.body.appendChild(mount);

      assert.throws(
        () => new AvenxApp({ target: '#reduced-motion-app', reducedMotion: 'never' }),
        TypeError,
        'invalid reducedMotion throws TypeError',
      );

      const appIgnore = new AvenxApp({ target: '#reduced-motion-app', reducedMotion: 'ignore' });
      assert.strictEqual(appIgnore.reducedMotion, 'ignore');
      assert.strictEqual(getReducedMotion(), 'ignore');
      {
        const { el } = element(FADE_AND_SLIDE);
        enter(el, 'fade');
        await waitForRaf();
        assert.strictEqual(classes(el), 'fade-enter-active fade-enter-to', 'ignore mode animates even with reduce set');
        transitionEnd(el, 'transform');
        assert.strictEqual(classes(el), '');
      }

      // 4. Page transition with default reducedMotion: 'respect' completes and removes outgoing page
      class PageA extends AvenxPage {
        render() {
          return '<section class="page-a">Page A</section>';
        }
      }
      class PageB extends AvenxPage {
        render() {
          return '<section class="page-b">Page B</section>';
        }
      }
      const appRespect = new AvenxApp({ target: '#reduced-motion-app' });
      assert.strictEqual(appRespect.reducedMotion, 'respect');
      appRespect.registerPage('PageA', PageA);
      appRespect.registerPage('PageB', PageB);
      await appRespect.mountPage('PageA');
      assert.ok(mount.querySelector('.page-a'));
      await appRespect.mountPage('PageB', {}, { transition: 'fade' });
      assert.ok(mount.querySelector('.page-b'), 'incoming page mounted');
      assert.strictEqual(mount.querySelector('.page-a'), null, 'outgoing page removed immediately under reduced motion');
      assert.strictEqual(mount.querySelector('.ax-page-exit-wrapper'), null, 'exit wrapper removed');
      mount.remove();

      // 5. Missing matchMedia behaves as "no preference"
      window.matchMedia = undefined;
      {
        const { el } = element(FADE_AND_SLIDE);
        enter(el, 'fade');
        await waitForRaf();
        assert.strictEqual(classes(el), 'fade-enter-active fade-enter-to', 'missing matchMedia animates normally');
        transitionEnd(el, 'transform');
        assert.strictEqual(classes(el), '');
      }
    } finally {
      window.matchMedia = origMatchMedia;
      setReducedMotion('respect');
    }
  }

  console.log('✅ Transitions end with the property that finishes last.');
} finally {
  window.getComputedStyle = realGetComputedStyle;
}
