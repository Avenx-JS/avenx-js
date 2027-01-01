/**
 * @file asyncValidation.js
 * @description Runs the asynchronous rules of `data-ax-validate` fields.
 *
 * A synchronous rule is evaluated on every pass. An asynchronous one costs a
 * request, so it starts only when a field is committed (`change`, `blur`), when
 * its form is submitted or when `$validate()` is called. In between, a pass only
 * looks up what is known about the value the control holds at that moment: a
 * verdict, a running check, a failure or nothing. Every lookup compares the
 * value, so an edit drops an old verdict at once and a late answer to an
 * earlier value has nowhere to go.
 * @module lib/core/runtime/component/asyncValidation
 */

import { belongsToComponent } from '../../events/bindEvents.js';
import { getFieldName, readVerdict, describeRuleError } from '../../validation/validator.js';
import { AvenxErrorCodes, formatMessage } from '../AvenxError.js';
import { logger } from '../AvenxLogger.js';
import {
  bindInteractionListeners,
  getInteractionState,
  isChangeTouchedControl,
  recordFieldInteraction,
  resetValidationState,
  validateElement,
} from './formValidation.js';

/** @type {WeakMap<object, FieldChecks>} Checks by component; empty for a form without asynchronous rules. */
const checksByComponent = new WeakMap();

/** @type {Set<FieldChecks>} Components with a check in flight. */
const busy = new Set();

/** @type {WeakMap<object, number>} Identities of values JSON cannot tell apart, such as files. */
const objectIds = new WeakMap();
let nextObjectId = 1;

/**
 * Identifies the rules and the value a verdict is about.
 * @param {Array<{rule: object, arg: string|null}>} rules - Asynchronous rules of the field.
 * @param {any} value - The field value.
 * @returns {string} A key that differs whenever the rules, an argument or the value differ.
 */
function keyFor(rules, value) {
  return JSON.stringify([rules.map(({ rule, arg }) => [rule.name, arg]), value], (_, entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
    if (!objectIds.has(entry)) objectIds.set(entry, nextObjectId++);
    return ['object', objectIds.get(entry)];
  });
}

/**
 * Whether a value is one the `required` rule would reject.
 * @param {any} value - The field value.
 * @returns {boolean} True when there is nothing to ask a server about.
 */
function isBlank(value) {
  return value === false || String(value ?? '').trim() === '';
}

/**
 * Reports a rule that gave no verdict.
 * @param {object} component - The component owning the field.
 * @param {string} rule - The rule name.
 * @param {string} name - The field name.
 * @param {string} message - What went wrong.
 */
function reportFailure(component, rule, name, message) {
  logger.warn(formatMessage(AvenxErrorCodes.VALIDATION_RULE_FAILED, rule, name, message), component.$logContext);
}

/**
 * The asynchronous checks of one component, one entry per field name.
 */
class FieldChecks {
  /** @type {Map<string, {el: Element|null, key: string, run: AbortController|null, error: string|null, done: Map<string, Array>}>} */
  fields = new Map();

  /** @type {WeakSet<Element>} Controls and forms already listened to. */
  #bound = new WeakSet();

  /** @type {Function[]} Callers of `$validate()` waiting for a check to end. */
  #waiting = [];

  /** @param {object} component - The component owning the fields. */
  constructor(component) {
    this.component = component;
    component._scope.add(() => {
      checksByComponent.delete(component);
      this.component = null;
      for (const field of this.fields.values()) this.cancel(field);
    });
  }

  /**
   * Compares a field with what is known about its value, starting a check when asked to.
   * @param {Element} el - The control.
   * @param {string} name - The field name.
   * @param {any} value - The value it holds.
   * @param {object} context - What the synchronous rules left behind; see `validateValue`.
   * @param {string[]} errors - Messages of the synchronous rules. A failed check adds its own.
   * @param {boolean} start - Whether an unanswered value may be checked now.
   * @returns {{isValid: boolean, pending: boolean, error: string|null}} The asynchronous state of the field.
   */
  resolve(el, name, value, context, errors, start) {
    let field = this.fields.get(name);
    if (!field) this.fields.set(name, (field = { key: '', run: null, error: null, done: new Map() }));
    field.el = el;
    this.#listen(el);

    const { checks } = context;
    const key = checks.length && !errors.length && !context.error && !isBlank(value) ? keyFor(checks, value) : '';
    if (field.key !== key) {
      field.key = key;
      field.error = null;
      this.cancel(field);
    }
    if (!key) return { isValid: !context.error, pending: false, error: context.error };

    const verdict = field.done.get(key);
    if (!verdict && !field.run && start && this.component) this.#start(name, field, checks, value);
    // An empty verdict is a pass; otherwise it names the rule that failed.
    if (verdict?.length) {
      const { rule, customMsg } = checks[verdict[0]];
      errors.push(customMsg || context.customMessages?.[rule.name] || verdict[1]);
    }
    return { isValid: !!verdict, pending: !!field.run, error: field.error };
  }

  /**
   * Runs a field's asynchronous rules in pipe order, up to the first that fails.
   * @param {string} name - The field name.
   * @param {object} field - The field's entry.
   * @param {Array<{rule: object, arg: string|null}>} checks - The rules.
   * @param {any} value - The value to check.
   */
  #start(name, field, checks, value) {
    const run = new AbortController();
    field.run = run;
    field.error = null;
    busy.add(this);

    let current;
    const check = async () => {
      for (let i = 0; i < checks.length && field.run === run; i++) {
        current = checks[i].rule;
        const message = readVerdict(await current.run(value, checks[i].arg, { field: name, signal: run.signal }));
        if (message !== null) return [i, message];
      }
      return [];
    };
    const settle = (verdict, error) => {
      // An edit, a removed field or an unmount has already replaced this run.
      if (field.run !== run) return;
      field.run = null;
      if (verdict) field.done.set(field.key, verdict);
      else field.error = error;
      const { component } = this;
      validateField(component, field.el);
      this.#release();
      if (error) reportFailure(component, current.name, name, error);
    };
    check().then(settle, (error) => settle(null, describeRuleError(error)));
  }

  /**
   * Abandons a field's running check. Its answer is ignored from here on.
   * @param {object} field - The field's entry.
   */
  cancel(field) {
    const { run } = field;
    if (!run) return;
    field.run = null;
    run.abort();
    this.#release();
  }

  /** Wakes callers waiting for a check to end; they look again at what is still running. */
  #release() {
    if (!this.running) busy.delete(this);
    for (const wake of this.#waiting.splice(0)) wake();
  }

  /** @returns {boolean} Whether any field has a check in flight. */
  get running() {
    return [...this.fields.values()].some((field) => field.run);
  }

  /** @returns {Promise<void>} Resolves when no check is in flight. */
  async idle() {
    while (this.running) await new Promise((resolve) => this.#waiting.push(resolve));
  }

  /**
   * Looks again at the fields whose current control matches.
   * @param {function(Element): boolean} matches - Selects controls.
   * @param {boolean} start - Whether unanswered values may be checked now.
   */
  #revisit(matches, start) {
    for (const { el } of [...this.fields.values()]) {
      if (this.component && el && matches(el)) validateField(this.component, el, start);
    }
  }

  /**
   * Listens on a control and its form. `change` is not among the events here:
   * the component's own handling of it calls {@link validateField}, before a
   * binding writes to state.
   * @param {Element} el - The control.
   */
  #listen(el) {
    const { form } = el;
    if (!this.#bound.has(el)) {
      this.#bound.add(el);
      el.addEventListener('blur', () => this.#revisit((control) => control === el, true));
    }
    if (form && !this.#bound.has(form)) {
      this.#bound.add(form);
      const inForm = (control) => control.form === form;
      // Capturing, so that a submit handler sees the checks as pending.
      form.addEventListener('submit', () => this.#revisit(inForm, true), true);
      // The controls change after the event, and without one of their own. A
      // binding writes them to state in the next task (EventBinder), and a
      // render before that would put the old values back: wait for one more.
      form.addEventListener('reset', () => setTimeout(() => setTimeout(() => this.#revisit(inForm, false))));
    }
  }
}

/**
 * Validates a control and updates `state.$validation`.
 * @param {object} component - The component whose state receives the result.
 * @param {Element} el - The control.
 * @param {boolean} [start] - Whether asynchronous rules may start a check now.
 * @param {string} [eventName] - Originating DOM event name, when validated from an event.
 * @returns {string[]} The messages of the rules that failed.
 */
export function validateField(component, el, start = false, eventName = undefined) {
  if (!el || typeof el.getAttribute !== 'function' || !el.hasAttribute('data-ax-validate')) {
    return [];
  }
  const fieldName = getFieldName(el);
  const tracker = getInteractionState(component);
  // Register blur/submit/reset listeners before `validateElement` so interaction
  // state updates ahead of `FieldChecks`'s own listeners on the same element/form.
  bindInteractionListeners(
    component,
    tracker,
    el,
    fieldName,
    (control) => validateField(component, control, false, 'blur'),
    (form) => {
      if (!form?.elements) return;
      resetValidationState(
        component,
        () => {
          for (const control of form.elements) {
            if (!control?.disabled && !control?.matches?.(':disabled') && control?.hasAttribute?.('data-ax-validate')) {
              validateField(component, control, false);
            }
          }
        },
        form,
      );
    },
  );
  if (eventName === 'change' && isChangeTouchedControl(el)) {
    tracker.touched.add(fieldName);
  }
  return validateElement(el, component.state, component.$element, {
    rule: (name) => component.$app?.validationRules?.get(name.toLowerCase()),
    interaction: (name, value) => recordFieldInteraction(tracker, name, value),
    resolve(name, value, context, errors) {
      let checks = checksByComponent.get(component);
      const known = checks?.fields.has(name);
      const failed = context.error;
      if (failed && component.state.$validation?.fields?.[name]?.error !== failed) {
        reportFailure(component, context.brokenRule, name, failed);
      }
      // A nested component's control appears in this component's scan as well.
      // Its own component runs the check, or every request would be sent twice.
      if (!known && !(context.checks.length && belongsToComponent(el, component.$element))) {
        return failed ? { isValid: false, pending: false, error: failed } : undefined;
      }
      if (!checks) checksByComponent.set(component, (checks = new FieldChecks(component)));
      const result = checks.resolve(el, name, value, context, errors, start);
      if (result.pending && !(tracker.touched.has(name) || tracker.submitted)) {
        return { ...result, pending: false };
      }
      return result;
    },
  });
}

/**
 * Abandons the checks of fields that are no longer validated.
 * @param {object} component - The component.
 * @param {Set<string>} previous - Field names of the previous pass.
 * @param {Set<string>} current - Field names of this pass.
 */
export function dropChecks(component, previous, current) {
  const checks = checksByComponent.get(component);
  if (!checks) return;
  for (const name of previous) {
    const field = !current.has(name) && checks.fields.get(name);
    if (!field) continue;
    field.el = null;
    field.key = '';
    checks.cancel(field);
  }
}

/**
 * Abandons every check under a page that is about to be kept alive off screen.
 * The fields go back to unchecked, so nothing is written while it is cached.
 * @param {Node} root - The page's nodes.
 */
export function suspendChecks(root) {
  for (const checks of [...busy]) {
    if (!root.contains(checks.component.$element)) continue;
    for (const field of checks.fields.values()) {
      if (!field.run) continue;
      checks.cancel(field);
      validateField(checks.component, field.el);
    }
  }
}

/**
 * Waits for a component's checks.
 * @param {object} component - The component.
 * @returns {Promise<void>|undefined} Resolves when no check is in flight.
 */
export function checksIdle(component) {
  return checksByComponent.get(component)?.idle();
}
