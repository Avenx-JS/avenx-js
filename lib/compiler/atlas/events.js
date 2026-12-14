/**
 * @file events.js
 * @description Emitted and listened-for component event names, for AVX_W82.
 *
 * A component offers events to its callers through `$emit('name')`, which
 * dispatches a bubbling DOM event from the component's root element, and a
 * caller subscribes with `<Child @name="…">`. Avenx has no event declaration
 * on either side, so a misspelled name compiles, registers and never fires.
 * These helpers give Atlas both halves of that comparison.
 *
 * Because the event bubbles, a listener on a component tag also hears every
 * DOM event raised inside the component and everything emitted by the
 * components it renders. The emitted set read here is therefore a lower bound,
 * and the diagnostic built on it must stay quiet whenever it cannot be sure the
 * set is complete.
 * @module lib/compiler/atlas/events
 */

import { findTagEnd } from '../../core/utils/markupLexer.js';
import { getClosestKey } from '../../config.js';

/**
 * Standard DOM event names.
 *
 * A listener on a component tag is a listener on the component's root
 * element, so `<Child @click="…">` hears a native click anywhere inside the
 * child. None of these names is ever reported as an event the component does
 * not emit, whether or not the component also `$emit`s it.
 * @type {ReadonlySet<string>}
 */
export const DOM_EVENT_NAMES = new Set([
  // Mouse and pointer
  'auxclick',
  'click',
  'contextmenu',
  'dblclick',
  'mousedown',
  'mouseenter',
  'mouseleave',
  'mousemove',
  'mouseout',
  'mouseover',
  'mouseup',
  'wheel',
  'pointercancel',
  'pointerdown',
  'pointerenter',
  'pointerleave',
  'pointermove',
  'pointerout',
  'pointerover',
  'pointerup',
  'pointerrawupdate',
  'gotpointercapture',
  'lostpointercapture',
  // Touch
  'touchcancel',
  'touchend',
  'touchmove',
  'touchstart',
  // Keyboard and text input
  'keydown',
  'keypress',
  'keyup',
  'beforeinput',
  'input',
  'compositionend',
  'compositionstart',
  'compositionupdate',
  // Focus
  'blur',
  'focus',
  'focusin',
  'focusout',
  // Forms
  'change',
  'formdata',
  'invalid',
  'reset',
  'search',
  'select',
  'selectionchange',
  'selectstart',
  'submit',
  // Drag and drop
  'drag',
  'dragend',
  'dragenter',
  'dragleave',
  'dragover',
  'dragstart',
  'drop',
  // Clipboard
  'copy',
  'cut',
  'paste',
  // Scroll and layout
  'scroll',
  'scrollend',
  'resize',
  // Animation and transition
  'animationcancel',
  'animationend',
  'animationiteration',
  'animationstart',
  'transitioncancel',
  'transitionend',
  'transitionrun',
  'transitionstart',
  // Media
  'abort',
  'canplay',
  'canplaythrough',
  'durationchange',
  'emptied',
  'ended',
  'loadeddata',
  'loadedmetadata',
  'loadstart',
  'pause',
  'play',
  'playing',
  'progress',
  'ratechange',
  'seeked',
  'seeking',
  'stalled',
  'suspend',
  'timeupdate',
  'volumechange',
  'waiting',
  // Resources, dialogs, popovers and details
  'error',
  'load',
  'beforetoggle',
  'cancel',
  'close',
  'toggle',
  'slotchange',
  'fullscreenchange',
  'fullscreenerror',
]);

/**
 * Finds `$emit(` and `emit(` calls. The lookbehind keeps `reemit(` and
 * `submit(` out; `this.emit(`, `this.$emit(` and a bare `$emit(` in a template
 * expression all match.
 * @type {RegExp}
 */
const EMIT_CALL = /(?<![\w$])\$?emit\s*\(\s*/g;

/**
 * Reads the events a component or page emits from its source.
 *
 * Only a literal first argument names an event. Anything else (a variable, a
 * template literal with a substitution) makes the set incomplete, and so does
 * any `dispatchEvent` call, which can raise an event of any name from inside
 * the component.
 * @param {string} content - The component source, declarations included:
 *   `$emit` is usually called from an action body.
 * @returns {{events: string[], dynamic: string|null, dynamicIndex: number}} The
 *   emitted names, sorted; the first expression that made the set incomplete,
 *   or null; and its offset in `content` (-1 when there is none).
 */
export function collectEmittedEvents(content) {
  const events = new Set();
  let dynamic = null;
  let dynamicIndex = -1;
  if (!content) return { events: [], dynamic, dynamicIndex };

  for (const match of content.matchAll(EMIT_CALL)) {
    const start = match.index + match[0].length;
    const quote = content[start];
    if (quote === "'" || quote === '"' || quote === '`') {
      const end = content.indexOf(quote, start + 1);
      const name = end === -1 ? '' : content.slice(start + 1, end);
      if (name && !name.includes('\n') && !(quote === '`' && name.includes('${'))) {
        events.add(name);
        continue;
      }
    }
    if (!dynamic) {
      dynamic = content
        .slice(match.index, Math.min(content.length, start + 24))
        .split('\n')[0]
        .trim();
      dynamicIndex = match.index;
    }
  }

  if (!dynamic) {
    const dispatch = /\bdispatchEvent\s*\(/.exec(content);
    if (dispatch) {
      dynamic = 'dispatchEvent(…)';
      dynamicIndex = dispatch.index;
    }
  }

  return { events: [...events].sort(), dynamic, dynamicIndex };
}

/**
 * Reads the `@event` listeners written on one component tag.
 * @param {string} source - The (masked) template source.
 * @param {number} openIndex - Offset of the tag's `<`.
 * @returns {Array<{event: string, offset: number}>} Each listener's event name,
 *   modifiers removed, and the offset of its `@`.
 */
export function collectTagListeners(source, openIndex) {
  const openEnd = findTagEnd(source, openIndex);
  if (openEnd === -1) return [];
  const tag = source.slice(openIndex, openEnd);
  const listeners = [];
  for (const match of tag.matchAll(/\s@([A-Za-z_][\w:-]*)((?:\.[\w-]+)*)/g)) {
    listeners.push({ event: match[1], offset: openIndex + match.index + 1 });
  }
  return listeners;
}

/**
 * Picks the emitted event closest to a listened-for name, for the message.
 * @param {string} event - The name the caller listens for.
 * @param {string[]} emitted - What the component emits.
 * @returns {string|null} The closest emitted name, or null when none is near.
 */
export function suggestEvent(event, emitted) {
  if (emitted.length === 0) return null;
  return getClosestKey(event, emitted) || null;
}
