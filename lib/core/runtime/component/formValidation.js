import { parseValidationRules, validateValue, getFieldName, updateValidationState } from '../../validation/validator.js';
import { syncControlValue } from '../../renderer/controlValue.js';

/**
 * Returns every radio button in the same group as `el` (same name, same form).
 * A radio without a name is a group of its own.
 * @param {HTMLInputElement} el - A radio button of the group.
 * @returns {HTMLInputElement[]} The group, including `el`.
 */
export function getRadioGroup(el) {
  if (!el.name) return [el];
  const scope = el.form || (typeof el.getRootNode === 'function' ? el.getRootNode() : el.ownerDocument);
  // JSON string literals are valid CSS strings, so this quotes the name safely.
  return Array.from(scope.querySelectorAll(`input[type="radio"][name=${JSON.stringify(el.name)}]`));
}

/**
 * Returns the value of the checked radio button in the same group, or an empty string when none is checked.
 * @param {HTMLInputElement} el - A radio button of the group.
 * @returns {string}
 */
function getRadioGroupValue(el) {
  const checked = getRadioGroup(el).find((radio) => radio.checked);
  return checked ? checked.value : '';
}

/**
 * Evaluates validation rules for an element and updates state.$validation.
 * @param {Element} el - The element to validate.
 * @param {object} state - Reactive validation state.
 * @returns {string[]} Validation errors for the field.
 */
export function validateElement(el, state) {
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
    value = getRadioGroupValue(el);
  } else if (el.type === 'select-multiple') {
    value = Array.from(el.options).filter((option) => option.selected).map((option) => option.value);
  } else if ((el.type === 'number' || el.type === 'range') && el.value !== '' && !Number.isNaN(el.valueAsNumber)) {
    value = el.valueAsNumber;
  }
  let customMessages = {};
  if (el.hasAttribute('data-ax-validate-messages')) {
    try {
      customMessages = JSON.parse(el.getAttribute('data-ax-validate-messages'));
    } catch {
      // Ignored
    }
  }
  const errors = validateValue(value, rules, { state: state, customMessages, fieldName });
  updateValidationState(state, fieldName, errors);
  return errors;
}

/**
 * Validates all form input elements in the component that have data-ax-validate.
 * @param {Element|null} element - Component host.
 * @param {Function} validate - Public per-field validation callback.
 */
export function validateFormElements(element, validate) {
  if (!element || typeof element.querySelectorAll !== 'function') return;
  const elements = Array.from(element.querySelectorAll('[data-ax-validate]'));
  if (element.hasAttribute && element.hasAttribute('data-ax-validate')) {
    elements.unshift(element);
  }
  for (const el of elements) {
    validate(el);
  }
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
