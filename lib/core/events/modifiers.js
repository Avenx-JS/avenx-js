/**
 * Key definitions shared by both the compiled and string renderers.
 * @type {Array<[string, string]>}
 */
const keyDefinitions = [
  ['enter', 'Enter'],
  ['escape', 'Escape'],
  ['esc', 'Escape'],
  ['tab', 'Tab'],
  ['space', ' '],
  ['delete', 'Delete'],
  ['up', 'ArrowUp'],
  ['down', 'ArrowDown'],
  ['left', 'ArrowLeft'],
  ['right', 'ArrowRight'],
  ['backspace', 'Backspace'],
];

/**
 * Key names accepted by both event renderers.
 * @type {Map<string, string>}
 */
export const KEY_MODIFIERS = new Map(keyDefinitions);

/**
 * System modifiers and their event properties.
 * @type {object}
 */
export const SYSTEM_MODIFIERS = {
  ctrl: 'ctrlKey',
  alt: 'altKey',
  shift: 'shiftKey',
  meta: 'metaKey',
  cmd: 'metaKey',
};

/**
 * The accepted event modifier vocabulary across both renderers.
 * @type {Set<string>}
 */
export const EVENT_MODIFIERS = new Set([
  'prevent',
  'stop',
  'self',
  'once',
  'passive',
  'capture',
  ...KEY_MODIFIERS.keys(),
  ...Object.keys(SYSTEM_MODIFIERS),
  'exact',
]);

/**
 * The distinct event properties behind the system modifiers. `.meta` and
 * `.cmd` share `metaKey`, so it appears once.
 * @type {string[]}
 */
const SYSTEM_KEY_PROPERTIES = [...new Set(Object.values(SYSTEM_MODIFIERS))];

/**
 * Returns whether an event satisfies all system-key modifiers and at least one
 * key modifier (when any key modifiers are present).
 *
 * A system modifier only requires its key to be held; it says nothing about
 * the others, so `.enter` also runs for Shift+Enter. `.exact` adds that second
 * half: every system key the binding does not list must be released. That
 * makes `@keydown.enter.exact` plain Enter only, `@click.ctrl.exact` Ctrl and
 * nothing else, and `@click.exact` a click with no system key at all.
 * @param {string[]} modifiers - Modifier names on the binding.
 * @param {Event|object|null|undefined} event - The DOM event.
 * @returns {boolean} True when the event passes the system and key filters.
 */
export function matchesKeyAndSystemModifiers(modifiers, event) {
  let hasKeyModifier = false;
  let keyMatched = false;
  let exact = false;
  /** @type {Set<string>} */
  const listedKeys = new Set();

  for (const modifier of modifiers) {
    if (modifier === 'exact') {
      exact = true;
      continue;
    }

    if (Object.hasOwn(SYSTEM_MODIFIERS, modifier)) {
      if (!event || event[SYSTEM_MODIFIERS[modifier]] !== true) {
        return false;
      }
      listedKeys.add(SYSTEM_MODIFIERS[modifier]);
      continue;
    }

    const expectedKey = KEY_MODIFIERS.get(modifier);
    if (expectedKey !== undefined) {
      hasKeyModifier = true;
      if (event && typeof event.key === 'string' && event.key === expectedKey) {
        keyMatched = true;
      }
    }
  }

  // Listed keys were checked above; with `.exact`, any other held system key
  // rejects the event. An event with no such property counts as released.
  if (exact && event) {
    for (const property of SYSTEM_KEY_PROPERTIES) {
      if (!listedKeys.has(property) && event[property] === true) {
        return false;
      }
    }
  }

  return !hasKeyModifier || keyMatched;
}
