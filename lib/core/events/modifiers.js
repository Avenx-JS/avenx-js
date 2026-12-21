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
  'exact',
  ...KEY_MODIFIERS.keys(),
  ...Object.keys(SYSTEM_MODIFIERS),
]);

/**
 * Returns whether an event satisfies all system-key modifiers and at least one
 * key modifier (when any key modifiers are present).
 * @param {string[]} modifiers - Modifier names on the binding.
 * @param {Event|object|null|undefined} event - The DOM event.
 * @returns {boolean} True when the event passes the system and key filters.
 */
export function matchesKeyAndSystemModifiers(modifiers, event) {
  if (event && modifiers.includes('exact')) {
    // Compare event properties so .cmd and .meta count as the same key.
    const allowed = new Set(modifiers.map((name) => SYSTEM_MODIFIERS[name]));
    for (const property of Object.values(SYSTEM_MODIFIERS)) {
      if (event[property] && !allowed.has(property)) {
        return false;
      }
    }
  }

  let hasKeyModifier = false;
  let keyMatched = false;

  for (const modifier of modifiers) {
    if (Object.hasOwn(SYSTEM_MODIFIERS, modifier)) {
      if (!event || event[SYSTEM_MODIFIERS[modifier]] !== true) {
        return false;
      }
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

  return !hasKeyModifier || keyMatched;
}
