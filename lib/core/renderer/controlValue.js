/**
 * @file controlValue.js
 * @description Synchronises bound form controls and editable text in both renderers.
 *
 * For a form control the `value` attribute is the *default* value: once the
 * user has typed, the property and the attribute are independent, and setting
 * the attribute alone leaves what the user sees unchanged. Two-way binding
 * depends on this -- a state change made in code has to reach the control the
 * user has already touched. Both render paths sync the live property, even
 * when the initial attribute must stay in place for a native form reset.
 */

import { AvenxErrorCodes, formatMessage } from '../runtime/AvenxError.js';
import { logger } from '../runtime/AvenxLogger.js';

/**
 * Elements whose `value` attribute stops driving their value once a user has
 * typed into them.
 * @type {Set<string>}
 */
export const VALUE_PROPERTY_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * Input types whose binding writes a number rather than the typed string.
 * @type {Set<string>}
 */
const NUMERIC_INPUT_TYPES = new Set(['number', 'range']);

// What each bound file input last saw in state, so a render that did not
// change it neither touches the input nor repeats a warning. It also marks the
// files a user has picked: an input that is mounted again starts out empty and
// cannot be refilled, so state still holding those is not a bad write.
const fileRecords = new WeakMap();

// The native reset algorithm reads a different default for each control.
// Remember which part of the first render belongs to the browser. A new
// element, including one mounted later by a conditional, gets its own default.
const resetDefaults = new WeakMap();

// A compiled control has a direct handler rather than data-ax-event metadata.
export const compiledWriteBack = new WeakMap();

// An empty radio group has no checked event target after the reset.
export const emptyRadioTarget = new WeakMap();

/**
 * Records native defaults once the control and its options are in the form.
 * @param {Element} control - A two-way bound form control.
 */
export function rememberResetDefault(control) {
  if (resetDefaults.has(control)) return;
  if (control.nodeName === 'SELECT') {
    syncControlValue(control, control.getAttribute('value') ?? '');
    for (const option of control.options) {
      option.defaultSelected = option.selected;
      resetDefaults.set(option, 'selected');
    }
    resetDefaults.set(control, null);
  } else if (control.nodeName === 'TEXTAREA') {
    control.defaultValue = control.getAttribute('value') ?? '';
    resetDefaults.set(control, 'textContent');
  } else {
    resetDefaults.set(control, control.type === 'checkbox' || control.type === 'radio' ? 'checked' : 'value');
    if (control.type === 'radio') {
      const empty = control.getAttribute('data-avenx-radio-empty');
      if (empty === 'null' || empty === '""') emptyRadioTarget.set(control, { value: JSON.parse(empty) });
    }
  }
}

/**
 * @param {Element} element - Node being patched.
 * @param {string} name - Attribute or text property being patched.
 * @returns {boolean} Whether this is the native default, not the live value.
 */
export function isResetDefault(element, name) {
  return resetDefaults.get(element) === name;
}

// What a `.lazy` control last rendered, and whether the user has typed since the
// last `change`. Until that event the field holds a draft state knows nothing of.
const drafts = new WeakMap();

/**
 * @param {Element} element - A bound element.
 * @param {string} modifier - A `data-ax-bind` modifier.
 * @returns {boolean} Whether the binding has the modifier, and it applies to this element.
 */
export function hasBindModifier(element, modifier) {
  return !!element.getAttribute?.('data-avenx-modifiers')?.split(' ').includes(modifier);
}

/**
 * Reads typed text as `.number` does: a finite decimal number, or null. Both
 * conversions have to agree, because `Number` alone reads "" as 0 and accepts
 * "0x10", and `parseFloat` alone reads "5x" as 5. Infinity minus itself is NaN.
 * @param {string} text - The text in the control.
 * @returns {number|null} The number, or null when the text is not one.
 */
const numberFromText = (text) => (Number.parseFloat(text) - Number(text) === 0 ? Number(text) : null);

/**
 * Reads what a binding with modifiers writes for the text now in the element.
 * @param {Element} element - A bound text control or editable element.
 * @param {string} text - Its current text.
 * @returns {string|number|null} The converted value; the text itself without `.number` or `.trim`.
 */
export function convertTypedText(element, text) {
  if (hasBindModifier(element, 'number')) return numberFromText(text);
  return hasBindModifier(element, 'trim') ? text.trim() : text;
}

/**
 * Starts following the user's edits of a `.lazy` control. Called when the control
 * is bound, because the string renderer does not synchronise a first render.
 * @param {Element} element - Any element; one without `.lazy` is ignored.
 * @returns {{text: string|null, dirty: boolean}|undefined} The control's record.
 */
export function trackDraft(element) {
  if (!hasBindModifier(element, 'lazy')) return undefined;
  let draft = drafts.get(element);
  if (!draft) {
    drafts.set(element, (draft = { text: element.getAttribute('value'), dirty: false }));
    const follow = (event) => (draft.dirty = event.type === 'input');
    element.addEventListener('input', follow);
    element.addEventListener('change', follow);
  }
  return draft;
}

/**
 * Synchronises an element whose binding is not an attribute: the text of an
 * editing host, or the selection of a file input. The browser may have replaced
 * the text nodes; writing matching text after input would reset the selection.
 * @param {Element} element - The contenteditable element or file input.
 * @param {any} value - Bound state.
 * @param {string} [expr] - The bound expression, for diagnostics.
 * @param {object} [context] - Component log context.
 */
export function syncBinding(element, value, expr, context) {
  if (element.type === 'file') return syncFileInput(element, value, expr, context);
  const text = String(value ?? '');
  if (convertTypedText(element, element.textContent) !== text) element.textContent = text;
}

/**
 * @param {any[]|null|undefined} a - One list, if there is one.
 * @param {ArrayLike<any>} b - The other list.
 * @returns {boolean} Whether both hold the same items in the same order.
 */
const sameItems = (a, b) => a?.length === b.length && a.every((item, index) => item === b[index]);

/**
 * Applies bound state to a file input. A page cannot choose files for the user,
 * so an empty array, `null` or `undefined` clears the input, the files that are
 * already selected leave it alone, and any other value is refused with
 * `AVX_R41`. The input keeps its selection in that case.
 *
 * An unchanged value is skipped before the input is read. The browser fires
 * `input` before `change`, and a render in between still sees the old state:
 * comparing it with the new selection would clear the files before the binding
 * has read them.
 * @param {Element} element - The `<input type="file">`.
 * @param {any} value - Bound state.
 * @param {string} expr - The bound expression, for the diagnostic.
 * @param {object} [context] - Component log context.
 */
function syncFileInput(element, value, expr, context) {
  // Copied through the reactive proxy, so an in-place `splice` is tracked too.
  const items = Array.isArray(value) ? [...value] : value == null ? [] : null;
  const previous = fileRecords.get(element);
  const record = [value, ...(items || [])];
  if (sameItems(previous, record)) return;
  fileRecords.set(element, record);
  if (!previous) {
    element.addEventListener('change', () => {
      for (const file of element.files) fileRecords.set(file, []);
      // State may go straight back to the value seen before the pick, for
      // example when a watcher clears it, and that has to clear the input.
      fileRecords.set(element, []);
    });
    if (items?.[0] && items.every((item) => fileRecords.has(item))) return;
  }
  if (sameItems(items, element.files)) return;
  if (items?.length === 0) element.value = '';
  else logger.warn(formatMessage(AvenxErrorCodes.FILE_INPUT_REFUSED, expr), context);
}

/**
 * Writes a rendered `value` attribute onto the control's `value` property.
 *
 * A `<select multiple>` is the exception. Its `value` property addresses one
 * option, so each option's `selected` follows membership in the bound array.
 * JSON keeps commas inside values. Handwritten attributes still use a
 * comma-separated list.
 *
 * A number or range input is left alone while it already reads as the number
 * the attribute holds. Its binding writes a number, which renders back as that
 * number's canonical string: a typed "1.0" becomes 1 in state and "1" in the
 * attribute. Writing "1" over the control would discard the "0" the user is
 * about to follow with a digit, and "1e3" would turn into "1000" under their
 * cursor. A single select, a textarea and every other input assign the string
 * as before.
 *
 * The same holds for a text control with `.number` or `.trim`: text that already
 * converts to the rendered value stays as typed, so "1." and the space between
 * two words survive a render. With `.lazy`, a render that brings no new value
 * keeps the text the user has not committed yet.
 * @param {Element} element - An `<input>`, `<textarea>` or `<select>`.
 * @param {string} value - The attribute value just rendered.
 * @returns {void}
 */
export function syncControlValue(element, value) {
  const isSelect = element.nodeName === 'SELECT';
  const selection =
    isSelect && value !== '' && element.hasAttribute('data-avenx-select-array') ? JSON.parse(value) : value;

  if (isSelect && element.multiple) {
    let selected = [];
    if (Array.isArray(selection)) {
      selected = selection.map((item) => String(item ?? ''));
    } else if (selection != null && selection !== '') {
      selected = String(selection).split(',');
    }
    for (const option of Array.from(element.options)) {
      const shouldSelect = selected.includes(option.value);
      if (option.selected !== shouldSelect) {
        option.selected = shouldSelect;
      }
    }
    return;
  }
  const text = isSelect ? String(selection ?? '') : value;
  const draft = trackDraft(element);
  if (draft) {
    const unchanged = draft.dirty && draft.text === text;
    draft.text = text;
    if (unchanged) return;
  }
  if (element.value === text || String(convertTypedText(element, element.value) ?? '') === text) {
    return;
  }
  if (text !== '' && NUMERIC_INPUT_TYPES.has(element.type) && element.valueAsNumber === Number(text)) {
    return;
  }
  // A browser throws when a page sets a file input to anything but ''.
  if (text && element.type === 'file') return;
  element.value = text;
}
