/**
 * @file eventTiming.js
 * @description Reads the `.debounce(ms)` and `.throttle(ms)` event modifiers for the build-time checks.
 */

const TIMING_MODIFIERS = new Set(['debounce', 'throttle']);

/**
 * The longest delay `setTimeout` accepts. A longer one overflows and fires at once.
 * @type {number}
 */
const MAX_DELAY_MS = 2147483647;

/**
 * Splits an event binding's modifiers, keeping a dot inside an argument.
 * @param {string} eventSpec - The attribute name without its `@`, e.g. `input.debounce(300)`.
 * @returns {string[]} The modifiers, each with its argument.
 */
export function splitEventModifiers(eventSpec) {
  return eventSpec.split(/\.(?![^(]*\))/).slice(1);
}

/**
 * Returns a modifier's name without its argument.
 * @param {string} modifier - A modifier, e.g. `debounce(300)`.
 * @returns {string} The name, e.g. `debounce`.
 */
export function eventModifierName(modifier) {
  return modifier.split('(')[0];
}

/**
 * Returns whether a modifier delays its handler, whatever its argument looks like.
 * @param {string} modifier - A modifier, with or without its argument.
 * @returns {boolean} True for `.debounce` and `.throttle`.
 */
export function isTimingModifier(modifier) {
  return TIMING_MODIFIERS.has(eventModifierName(modifier));
}

/**
 * Finds what is wrong with the timing modifiers on one event binding.
 * @param {string} eventSpec - The attribute name without its `@`.
 * @returns {{modifier: string, reason: string}|null} The first problem, or null.
 */
export function findTimingProblem(eventSpec) {
  const timing = splitEventModifiers(eventSpec).filter(isTimingModifier);
  for (const modifier of timing) {
    const name = eventModifierName(modifier);
    if (modifier === name || modifier === `${name}()`) return { modifier, reason: 'it has no delay' };

    const argument = /^\w+\((.*)\)$/s.exec(modifier)?.[1];
    if (argument === undefined) {
      return { modifier, reason: 'its delay is not written as one closed pair of parentheses without spaces' };
    }
    const delay = /^\d+$/.test(argument) ? Number(argument) : 0;
    if (delay < 1 || delay > MAX_DELAY_MS) {
      return { modifier, reason: `"${argument}" is not a whole number of milliseconds from 1 to ${MAX_DELAY_MS}` };
    }
  }
  if (timing.length > 1) {
    return { modifier: timing[1], reason: `the binding already has .${timing[0]}, and only one of them can apply` };
  }
  return null;
}
