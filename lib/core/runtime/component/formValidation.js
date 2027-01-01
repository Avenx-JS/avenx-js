import {
  parseValidationRules, validateValue, getFieldName, ensureValidationState, updateValidationState,
  pruneValidationFields, refreshValidity,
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
 * Tracks per-component validation interaction state (`touched`, baseline values
 * for `dirty`, `submitted`, and bound DOM listeners).
 * @type {WeakMap<object, {touched: Set<string>, baselines: Map<string, any>, submitted: boolean, boundBlur: WeakSet<Element>, boundForms: WeakSet<Element>, abort: AbortController, disposed: boolean}>}
 */
const interactionByComponent = new WeakMap();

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

const cloneVal = (v) => (Array.isArray(v) ? [...v] : v);

const sameVal = (a, b) =>
  Object.is(a, b) || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

/**
 * Checkboxes, radios, and selects mark `touched` on `change`; text-like and
 * other controls mark `touched` on `blur`.
 * @param {Element} element
 * @returns {boolean}
 */
export function isChangeTouchedControl(element) {
  return Boolean(element && (isCheckable(element) || element.tagName === 'SELECT'));
}

/**
 * Returns or initializes the interaction tracker for a component.
 * @param {object} component
 * @returns {{touched: Set<string>, baselines: Map<string, any>, submitted: boolean, boundBlur: WeakSet<Element>, boundForms: WeakSet<Element>, abort: AbortController, disposed: boolean}}
 */
export function getInteractionState(component) {
  let tracker = interactionByComponent.get(component);
  if (!tracker) {
    tracker = {
      touched: new Set(),
      baselines: new Map(),
      submitted: false,
      boundBlur: new WeakSet(),
      boundForms: new WeakSet(),
      abort: new AbortController(),
      disposed: false,
    };
    interactionByComponent.set(component, tracker);
    component._scope?.add?.(() => {
      tracker.disposed = true;
      tracker.abort.abort();
      interactionByComponent.delete(component);
    });
  }
  return tracker;
}

/**
 * Binds direct `blur` and form-level `submit`/`reset` listeners once per
 * element/form, ahead of `asyncValidation`'s listeners.
 * @param {object} component
 * @param {object} tracker
 * @param {Element} el
 * @param {string} fieldName
 * @param {function(Element): void} onBlurValidate
 * @param {function(Element): void} onReset
 */
export function bindInteractionListeners(component, tracker, el, fieldName, onBlurValidate, onReset) {
  if (tracker.disposed) return;
  const { signal } = tracker.abort;

  if (!isChangeTouchedControl(el) && !tracker.boundBlur.has(el) && el.addEventListener) {
    tracker.boundBlur.add(el);
    el.addEventListener('blur', () => {
      if (tracker.disposed) return;
      tracker.touched.add(fieldName);
      onBlurValidate(el);
    }, { signal });
  }

  const { form } = el;
  if (form && !tracker.boundForms.has(form) && form.addEventListener) {
    tracker.boundForms.add(form);
    form.addEventListener('submit', () => !tracker.disposed && setFormSubmitted(component, true), { capture: true, signal });
    form.addEventListener('reset', (event) => {
      // Wait two tasks: native reset mutates controls after the event, and
      // EventBinder writes bound state back on the first task.
      setTimeout(() => setTimeout(() => {
        if (!tracker.disposed && !event.defaultPrevented && component.$element?.contains?.(form)) onReset(form);
      }));
    }, { signal });
  }
}

/**
 * Records the field's baseline on first observation and returns its interaction flags.
 * @param {object} tracker
 * @param {string} fieldName
 * @param {any} value
 * @returns {{touched: boolean, dirty: boolean, submitted: boolean}}
 */
export function recordFieldInteraction(tracker, fieldName, value) {
  if (!tracker.baselines.has(fieldName)) tracker.baselines.set(fieldName, cloneVal(value));
  return {
    touched: tracker.touched.has(fieldName),
    dirty: !sameVal(value, tracker.baselines.get(fieldName)),
    submitted: tracker.submitted,
  };
}

/**
 * Updates the component's form-level `submitted` flag.
 * @param {object} component
 * @param {boolean} submitted
 */
export function setFormSubmitted(component, submitted) {
  const tracker = getInteractionState(component);
  if (tracker.disposed) return;
  tracker.submitted = Boolean(submitted);
  if (!component.state) return;
  ensureValidationState(component.state);
  if (component.state.$validation.submitted !== tracker.submitted) {
    component.state.$validation.submitted = tracker.submitted;
  }
}

/**
 * Drops tracked interaction state for fields no longer owned by validation.
 * @param {object} component
 * @param {Set<string>} previous
 * @param {Set<string>} current
 */
export function dropInteraction(component, previous, current) {
  const tracker = interactionByComponent.get(component);
  if (!tracker) return;
  for (const name of previous) {
    if (current.has(name)) continue;
    tracker.touched.delete(name);
    tracker.baselines.delete(name);
  }
}

/**
 * Clears `touched`, `dirty`, and `submitted` and re-baselines fields to their
 * current control values. When `form` is given, only fields inside that form
 * are reset.
 * @param {object} component
 * @param {function(): void} revalidate - Runs validation to re-baseline live controls.
 * @param {Element|null} [form] - Optional `<form>` element from a native reset event.
 */
export function resetValidationState(component, revalidate, form = null) {
  const tracker = getInteractionState(component);
  if (tracker.disposed) return;

  tracker.submitted = false;
  let scoped = null;
  if (form?.elements) {
    scoped = new Set();
    for (const control of form.elements) {
      if (!control?.hasAttribute?.('data-ax-validate')) continue;
      const name = getFieldName(control);
      scoped.add(name);
      tracker.touched.delete(name);
      tracker.baselines.delete(name);
    }
  } else {
    tracker.touched.clear();
    tracker.baselines.clear();
  }

  if (component.state) {
    ensureValidationState(component.state);
    component.state.$validation.submitted = false;
  }
  revalidate();

  const fields = component.state?.$validation?.fields;
  if (!fields) return;
  for (const name of Object.keys(fields)) {
    if (scoped && !scoped.has(name)) continue;
    const f = fields[name];
    if (f && (f.touched || f.dirty)) fields[name] = { ...f, touched: false, dirty: false };
  }
  refreshValidity(component.state);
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
 * Extracts the validated value for a form control based on its type.
 * @param {Element} el
 * @param {Element|null} [root]
 * @returns {any}
 */
export function readControlValue(el, root = null) {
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
  return value;
}

/**
 * Evaluates validation rules for an element and updates state.$validation.
 * @param {Element} el - The element to validate.
 * @param {object} state - Reactive validation state.
 * @param {Element|null} [root] - Optional component host for scoping form-less radio groups.
 * @param {object} [custom] - Registered rules, supplied by `validateField`.
 * @param {function(string): object|undefined} custom.rule - Looks up a registered rule.
 * @param {function(string, any, object, string[]): object|undefined} custom.resolve - Adds the state of asynchronous rules.
 * @param {function(string, any): {touched: boolean, dirty: boolean, submitted: boolean}} [custom.interaction] - Records and returns interaction flags.
 * @returns {string[]} Validation errors for the field.
 */
export function validateElement(el, state, root = null, custom = undefined) {
  if (!el || typeof el.getAttribute !== 'function' || !el.hasAttribute('data-ax-validate')) {
    return [];
  }
  const ruleStr = el.getAttribute('data-ax-validate');
  const rules = parseValidationRules(ruleStr);
  const fieldName = getFieldName(el);
  const value = readControlValue(el, root);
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
  const check = custom?.resolve(fieldName, value, context, errors);
  const interaction = custom?.interaction?.(fieldName, value);
  updateValidationState(state, fieldName, errors, check, interaction);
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
