import {
  parseValidationRules, validateValue, getFieldName, updateValidationState, pruneValidationFields,
} from '../../validation/validator.js';
import { convertTypedText, hasBindModifier, syncControlValue } from '../../renderer/controlValue.js';

/**
 * Tracks elements already validated for a given DOM Event so a compiled direct
 * listener (`attachEvent`) and the component's delegated `EventBinder` do not
 * validate the same control twice for one event dispatch.
 * @type {WeakMap<Event, WeakSet<Element>>}
 */
const validatedForEvent = new WeakMap();

/**
 * A checkbox or radio toggles before `click` and `input`, but its binding
 * writes state on `change`. Validating it on the earlier events re-renders
 * with the old state, which unchecks the control before `change` reads it.
 * @param {Element} element
 * @returns {boolean}
 */
export function isCheckable(element) {
  return Boolean(element && element.tagName === 'INPUT' && (element.type === 'checkbox' || element.type === 'radio'));
}

/**
 * Whether a compiled render program contains declarative form validation in its
 * root skeleton or any control-flow block.
 * @param {object|null} program - Compiled render program.
 * @returns {boolean}
 */
export function programHasValidation(program) {
  if (!program || typeof program !== 'object') return false;
  if (program.val) return true;
  const checkBlock = (block) => {
    if (!block) return false;
    if (typeof block.html === 'string' && block.html.includes('data-ax-validate')) return true;
    if (Array.isArray(block.ops) && block.ops.some((op) => op.a === 'data-ax-validate')) return true;
    return false;
  };
  if (checkBlock(program)) return true;
  if (Array.isArray(program.blocks)) {
    return program.blocks.some(checkBlock);
  }
  return false;
}

/**
 * Validates `el` (or its validated radio-group peers) in response to a DOM event,
 * skipping checkable controls on non-`change` events and deduplicating per event.
 * @param {Element} el - The event element.
 * @param {Element|null} root - Component host element.
 * @param {Function} validate - Validation callback (`(target, eventName) => void`).
 * @param {string} eventName - DOM event type name.
 * @param {Event|null} [event] - Originating DOM event for deduplication.
 */
export function validateEventTarget(el, root, validate, eventName, event = null) {
  if (!el || typeof validate !== 'function' || typeof el.hasAttribute !== 'function') return;
  // A `.lazy` control writes on `change` as well, so it is validated then.
  if (eventName !== 'change' && (isCheckable(el) || hasBindModifier(el, 'lazy'))) return;

  if (event && typeof event === 'object') {
    let seen = validatedForEvent.get(event);
    if (seen && seen.has(el)) return;
    if (!seen) {
      seen = new WeakSet();
      validatedForEvent.set(event, seen);
    }
    seen.add(el);
  }

  if (el.hasAttribute('data-ax-validate')) {
    validate(el, eventName);
    return;
  }

  if (el.tagName === 'INPUT' && el.type === 'radio' && el.name && root) {
    const peers =
      el.form && el.form.elements
        ? Array.from(el.form.elements)
        : Array.from(root.querySelectorAll('input[type="radio"]')).filter((node) => !node.form);
    for (const peer of peers) {
      if (
        peer &&
        peer.tagName === 'INPUT' &&
        peer.type === 'radio' &&
        peer.name === el.name &&
        peer.hasAttribute &&
        peer.hasAttribute('data-ax-validate')
      ) {
        validate(peer, eventName);
      }
    }
  }
}

/**
 * Returns all radio buttons belonging to the same radio group as `el`.
 * Uses `el.form.elements` when inside a `<form>`, otherwise scopes to `root`
 * (or the element's root node/document) excluding inputs owned by a `<form>`.
 * @param {HTMLInputElement} el
 * @param {Element|null} [root]
 * @returns {HTMLInputElement[]}
 */
function getRadioGroupElements(el, root = null) {
  if (!el.name) return [el];
  if (el.form && el.form.elements) {
    return Array.from(el.form.elements).filter(
      (node) => node && node.tagName === 'INPUT' && node.type === 'radio' && node.name === el.name
    );
  }
  const scope =
    root ||
    (typeof el.getRootNode === 'function' ? el.getRootNode() : null) ||
    el.ownerDocument;
  if (!scope || typeof scope.querySelectorAll !== 'function') return [el];
  return Array.from(scope.querySelectorAll('input[type="radio"]')).filter(
    (node) => node.name === el.name && !node.form
  );
}

/**
 * Evaluates validation rules for an element and updates state.$validation.
 * @param {Element} el - The element to validate.
 * @param {object} state - Reactive validation state.
 * @param {Element|null} [root] - Optional component host for scoping form-less radio groups.
 * @param {object} [custom] - Registered rules, supplied by `validateField`.
 * @param {function(string): object|undefined} custom.rule - Looks up a registered rule.
 * @param {function(string, any, object, string[]): object|undefined} custom.resolve - Adds the state of asynchronous rules.
 * @returns {string[]} Validation errors for the field.
 */
export function validateElement(el, state, root = null, custom = undefined) {
  if (!el || typeof el.getAttribute !== 'function' || !el.hasAttribute('data-ax-validate')) {
    return [];
  }
  const ruleStr = el.getAttribute('data-ax-validate');
  const rules = parseValidationRules(ruleStr);
  const fieldName = getFieldName(el);
  let value = el.value;
  if (el.type === 'checkbox') {
    value = el.checked;
  } else if (el.type === 'radio') {
    const checked = getRadioGroupElements(el, root).find((node) => node.checked);
    value = checked ? checked.value : '';
  } else if (el.type === 'file') {
    // `value` is a fake path to the first file only.
    value = [...el.files];
  } else if (el.tagName === 'SELECT' && el.multiple) {
    const selected =
      el.selectedOptions && el.selectedOptions.length > 0
        ? Array.from(el.selectedOptions)
        : Array.from(el.options || []).filter((option) => option.selected);
    value = selected.map((option) => option.value);
  } else if ((el.type === 'number' || el.type === 'range') && el.value !== '' && !Number.isNaN(el.valueAsNumber)) {
    value = el.valueAsNumber;
  } else if (typeof value === 'string') {
    // What `.trim` and `.number` write. Text that is no number stays, for the rules to refuse.
    value = convertTypedText(el, value) ?? value;
  }
  let customMessages = {};
  if (el.hasAttribute('data-ax-validate-messages')) {
    try {
      customMessages = JSON.parse(el.getAttribute('data-ax-validate-messages'));
    } catch {
      // Ignored
    }
  }
  const context = { state: state, customMessages, fieldName, rule: custom?.rule, checks: [], error: null };
  const errors = validateValue(value, rules, context);
  updateValidationState(state, fieldName, errors, custom?.resolve(fieldName, value, context, errors));
  return errors;
}

/**
 * Validates all form input elements in the component that have data-ax-validate.
 * @param {Element|null} element - Component host.
 * @param {Function} validate - Public per-field validation callback.
 * @param {object} state - Reactive component state.
 * @param {Set<string>} previous - Fields from the last automatic pass.
 * @param {Set<string>} pruned - Invalid fields removed in this flush.
 * @returns {Set<string>} Fields owned by the automatic pass.
 */
export function validateFormElements(element, validate, state, previous, pruned) {
  if (!element || typeof element.querySelectorAll !== 'function') return previous;
  const elements = Array.from(element.querySelectorAll('[data-ax-validate]'));
  if (element.hasAttribute && element.hasAttribute('data-ax-validate')) {
    elements.unshift(element);
  }
  if (!elements.length && !previous.size) return previous;

  const current = new Set();
  for (const el of elements) {
    if (el.disabled || el.matches?.(':disabled')) continue;
    current.add(getFieldName(el));
    validate(el);
  }

  pruneValidationFields(state, previous, current, pruned);
  return current;
}

/**
 * Syncs the value property of select elements to match their value attribute
 * after child nodes and lists are fully patched/rendered.
 * @param {Element|null} element - Component host.
 */
export function syncSelectElements(element) {
  if (!element || typeof element.querySelectorAll !== 'function') return;
  const selects = element.querySelectorAll('select') || [];
  const isSelect = typeof element.getAttribute === 'function' && element.tagName === 'SELECT';
  const allSelects = isSelect ? [element, ...selects] : selects;
  for (const select of allSelects) {
    if (typeof select.getAttribute === 'function') {
      const valueAttr = select.getAttribute('value');
      if (valueAttr !== null) {
        syncControlValue(select, valueAttr);
      }
    }
  }
}
