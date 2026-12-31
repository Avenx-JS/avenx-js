/**
 * Declarative Form Validation Engine for Avenx
 */

/** Rules whose first colon is followed by an argument; for all others it is the message. */
const ARGUMENT_RULES = new Set([
  'min', 'max', 'pattern', 'regex', 'same', 'minLength', 'maxLength', 'between', 'in', 'different',
  'before', 'after', 'beforeOrEqual', 'afterOrEqual',
]);

export const VALIDATION_RULE_NAMES = new Set([
  'required', 'email', 'min', 'max', 'pattern', 'regex', 'numeric',
  'number', 'alpha', 'alphanumeric', 'url', 'same',
  'minLength', 'maxLength', 'integer', 'between', 'in', 'different', 'accepted',
  'date', 'before', 'after', 'beforeOrEqual', 'afterOrEqual',
]);

/** Maps lower-case built-in rule names to their canonical spelling. */
const CANONICAL_RULE_NAMES = new Map(
  [...VALIDATION_RULE_NAMES].map((ruleName) => [ruleName.toLowerCase(), ruleName]),
);

/**
 * Splits a rule string on pipe (|) delimiters, but respects:
 * - Parentheses () and brackets [] for grouping only inside `pattern:`/`regex:` rules
 * - Backslash escapes: | preceded by odd number of \\ is escaped (not split)
 * - Only splits on | at the top level (parenDepth === 0 && bracketDepth === 0)
 * Escaped \|| still works across all rules as literal pipe in inline messages.
 * @param {string} ruleString
 * @returns {string[]}
 */
function smartSplitOnPipe(ruleString) {
  const parts = [];
  let current = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let i = 0;

  while (i < ruleString.length) {
    const ch = ruleString[i];
    const inPattern = /^\s*(?:pattern|regex)\s*:/i.test(current);

    if (ch === '(') {
      // Only track parentheses inside pattern/regex rules
      if (inPattern) {
        // When inside a character class, ( and ) must NOT change parenDepth
        if (bracketDepth > 0) {
          current += ch;
          i++;
          continue;
        }
        parenDepth++;
        current += ch;
        i++;
        continue;
      }
      // Outside pattern/regex: treat as literal character
      current += ch;
      i++;
      continue;
    }

    if (ch === ')') {
      // Only track parentheses inside pattern/regex rules
      // Clamp parenDepth to 0 so unmatched ) never makes depth negative
      if (inPattern) {
        // When inside a character class, ) must NOT change parenDepth
        if (bracketDepth > 0) {
          current += ch;
          i++;
          continue;
        }
        parenDepth = Math.max(0, parenDepth - 1);
        current += ch;
        i++;
        continue;
      }
      // Outside pattern/regex: treat as literal character
      current += ch;
      i++;
      continue;
    }

    if (ch === '[') {
      // Only track brackets inside pattern/regex rules
      if (inPattern) {
        // In JS regex character classes, '[' is literal (no nesting). Only enter
        // a char class when we are not already inside one.
        if (bracketDepth === 0) {
          bracketDepth = 1;
        }
      }
      // Outside pattern/regex: treat as literal character, no depth tracking
      current += ch;
      i++;
      continue;
    }

    if (ch === ']') {
      // Only track brackets inside pattern/regex rules
      if (inPattern) {
        // Clamp bracketDepth to 0 so unmatched ] never makes depth negative
        bracketDepth = Math.max(0, bracketDepth - 1);
      }
      // Outside pattern/regex: treat as literal character, no depth tracking
      current += ch;
      i++;
      continue;
    }

    if (ch === '\\') {
      // Count consecutive backslashes
      let backslashCount = 1;
      i++;
      while (i < ruleString.length && ruleString[i] === '\\') {
        backslashCount++;
        i++;
      }
      // i now points to the character after the backslashes
      // If that character exists and backslashCount is odd, the character is escaped
      // (regardless of whether it is |, (, ), [, ], or any other char)
      if (i < ruleString.length && backslashCount % 2 === 1) {
        // Escaped character: consume the escaped character too
        current += '\\'.repeat(backslashCount) + ruleString[i];
        i++;
        continue;
      }
      // Not an escaped character (even backslashes or not followed by any char)
      // Add all the backslashes to current, and the next iteration will handle the char (if any)
      current += '\\'.repeat(backslashCount);
      continue;
    }

    if (ch === '|' && parenDepth === 0 && bracketDepth === 0) {
      // Top-level pipe: split here
      parts.push(current);
      current = '';
      i++;
      continue;
    }

    current += ch;
    i++;
  }

  parts.push(current);
  return parts;
}

/**
 * Unescapes \| to | in a string, used for inline error messages.
 * @param {string} str
 * @returns {string}
 */
function unescapePipeInMessage(str) {
  return str.split('\\|').join('|');
}

/**
 * Parses a data-ax-validate rule string (e.g. "required|email|min:8").
 * @param {string} ruleString - Raw directive value.
 * @returns {Array<{name: string, arg: string|null, customMsg: string|null}>}
 */
export function parseValidationRules(ruleString) {
  return parseRules(ruleString);
}

export const visitValidationRuleNames = (ruleString, onRule) => {
  parseRules(ruleString, onRule);
};

const parseRules = (ruleString, onRule) => {
  if (!ruleString || typeof ruleString !== 'string') return [];
  const rules = [];

  let offset = 0;
  for (const rawPart of smartSplitOnPipe(ruleString)) {
    const start = offset;
    offset += rawPart.length + 1;
    const part = rawPart.trim();
    if (!part) continue;

    const colonIdx = part.indexOf(':');
    const rawName = (colonIdx < 0 ? part : part.slice(0, colonIdx)).trimEnd();
    const lowerName = rawName.toLowerCase();
    const name = CANONICAL_RULE_NAMES.get(lowerName) ?? lowerName;
    if (onRule) {
      if (rawName) onRule(name, start + rawPart.length - rawPart.trimStart().length, rawName.length);
      continue;
    }
    if (colonIdx === -1) {
      rules.push({ name, arg: null, customMsg: null });
    } else {
      const rest = part.slice(colonIdx + 1).trim();

      const secondColonIdx = rest.indexOf(':');
      // An application's own rule takes an argument, like `min`.
      const custom = !VALIDATION_RULE_NAMES.has(name);
      if (!custom && !ARGUMENT_RULES.has(name)) {
        // A leading colon is the empty-argument form (`required::message`).
        rules.push({ name, arg: null, customMsg: unescapePipeInMessage(rest.replace(/^:/, '').trim()) || null });
      } else if (secondColonIdx !== -1 && name !== 'pattern' && name !== 'regex') {
        const arg = unescapePipeInMessage(rest.slice(0, secondColonIdx).trim());
        const customMsg = unescapePipeInMessage(rest.slice(secondColonIdx + 1).trim());
        rules.push({ name, arg, customMsg });
      } else {
        // For pattern/regex rules, preserve \|| as a literal pipe regex escape
        rules.push({ name, arg: custom || name === 'in' ? unescapePipeInMessage(rest) : rest, customMsg: null });
      }
    }
  }

  return rules;
};

/**
 * Extracts field name from an HTML element.
 * @param {Element} el
 * @returns {string}
 */
export function getFieldName(el) {
  if (!el || typeof el.getAttribute !== 'function') return 'field';
  return (
    el.getAttribute('name') ||
    el.getAttribute('data-ax-bind') ||
    el.getAttribute('id') ||
    'field'
  );
}

/** A string the `number` and `numeric` rules accept, once trimmed. */
const NUMBER_FORMAT = /^-?\d+(\.\d+)?$/;

const WEB_PROTOCOLS = new Set(['http:', 'https:']);

/**
 * A dotted host whose last label has a letter. The URL parser turns a numeric
 * host into an IPv4 address (`42` becomes `0.0.0.42`), so a dot alone would let
 * plain numbers through.
 */
const DOMAIN_WITH_DOT = /[^.]\.[^.]*[a-z][^.]*\.?$/;

/**
 * Parse a string as an absolute URL.
 * @param {string} text - The string to parse.
 * @returns {URL|null} The parsed URL, or null when it does not parse.
 */
function parseUrl(text) {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/**
 * Whether a value is an http(s) address with a host, for the `url` rule.
 * A value with its own scheme must use http: or https:. A value without one,
 * such as `www.example.com`, passes when `https://` plus the value names a
 * domain with a dot and no user name. The value itself is not rewritten.
 * @param {string} text - The field value.
 * @returns {boolean} True when the value is a web address.
 */
function isWebAddress(text) {
  const absolute = parseUrl(text);
  if (absolute) {
    return WEB_PROTOCOLS.has(absolute.protocol) && absolute.hostname !== '';
  }
  const bare = text.trim();
  if (bare.startsWith('/') || bare.startsWith('\\')) return false;
  const withScheme = parseUrl(`https://${bare}`);
  return !!withScheme
    && DOMAIN_WITH_DOT.test(withScheme.hostname)
    && withScheme.username === ''
    && withScheme.password === '';
}

/** Strict `YYYY-MM-DD` calendar date pattern with no time or timezone suffix. */
const CALENDAR_DATE_FORMAT = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Calendar days per month (1-indexed; February adjusted for leap years). */
const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Whether a four-digit Gregorian year is a leap year.
 * @param {number} year - Calendar year.
 * @returns {boolean} True when February has 29 days in that year.
 */
function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Parses a strict `YYYY-MM-DD` Gregorian calendar date without calling `Date(string)`.
 * @param {any} value - Candidate date value.
 * @returns {string|null} The valid `YYYY-MM-DD` string, or null.
 */
function parseCalendarDate(value) {
  if (typeof value !== 'string') return null;
  const match = CALENDAR_DATE_FORMAT.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12) return null;
  const maxDay = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month];
  return day >= 1 && day <= maxDay ? value : null;
}

/**
 * Formats the local calendar date (`YYYY-MM-DD`) using local `Date` getters so
 * negative UTC offsets never roll onto the next UTC day.
 * @returns {string} Local calendar date in `YYYY-MM-DD` format.
 */
function getLocalToday() {
  const now = new Date();
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Whether a date comparison rule argument is non-empty and, when digit-led,
 * a valid strict `YYYY-MM-DD` calendar date.
 * @param {string|null} arg - Rule argument.
 * @returns {boolean} True when the argument is syntactically usable.
 */
function isValidDateArg(arg) {
  if (typeof arg !== 'string' || arg === '') return false;
  return !/^\d/.test(arg) || parseCalendarDate(arg) !== null;
}

/**
 * Resolves a date comparison target: a strict `YYYY-MM-DD` literal, local `today`,
 * or an own state property holding a strict `YYYY-MM-DD` calendar date.
 * @param {string|null} arg - Rule argument.
 * @param {object|undefined} state - Component state for cross-field references.
 * @returns {string|null} The resolved `YYYY-MM-DD` date, or null when missing or invalid.
 */
function resolveDateReference(arg, state) {
  if (typeof arg !== 'string' || arg === '') return null;
  if (/^\d/.test(arg)) return parseCalendarDate(arg);
  if (arg.toLowerCase() === 'today') return getLocalToday();
  if (!state || typeof state !== 'object' || !Object.prototype.hasOwnProperty.call(state, arg)) {
    return null;
  }
  return parseCalendarDate(state[arg]);
}

/**
 * Reads what an application's rule returned.
 * @param {any} result - `true` for a pass, a message or `false` for a failure.
 * @returns {string|null} The failure message, or null for a pass.
 * @throws {TypeError} For anything else. A forgotten `return` is not a verdict.
 */
export function readVerdict(result) {
  if (result === true) return null;
  if (result === false || typeof result === 'string') return result || 'Invalid value';
  throw new TypeError(`expected true, false or a message, received ${result === null ? 'null' : typeof result}`);
}

/**
 * Describes why a rule gave no verdict. Text rather than the error itself, so
 * that a rule failing the same way on every pass does not write new state.
 * @param {any} error - What it threw or rejected with.
 * @returns {string} The text stored as the field's `error`.
 */
export function describeRuleError(error) {
  return String(error?.message || error) || 'Unknown error';
}

/**
 * Evaluates a field value against parsed rules.
 * @param {any} value - The input value.
 * @param {Array<{name: string, arg: string|null, customMsg: string|null}>} rules - Parsed rules.
 * @param {object} [context] - Additional scope/context (state, customMessages). With a `rule` lookup, the
 *   application's rules run too: asynchronous ones are collected in `checks`, and `error` is set when one breaks.
 * @returns {string[]} Array of validation error messages.
 */
export function validateValue(value, rules, context = {}) {
  const errors = [];
  const customMessages = context.customMessages || {};

  const strVal = value === undefined || value === null ? '' : String(value);

  // In a field with the number rule, min and max compare a string as the number
  // it holds. A string that is not a number is left for that rule to report.
  const isNumberField = rules.some(({ name }) => name === 'number' || name === 'numeric');

  // In a field with the date rule, date comparisons leave an invalid date string
  // for `date` to report so it is not reported twice.
  const hasDateRule = rules.some(({ name }) => name === 'date');

  for (const rule of rules) {
    const { name, arg, customMsg } = rule;
    let isValid = true;
    let defaultMsg = '';
    let messageKey = name;

    switch (name) {
      case 'required': {
        if (typeof value === 'boolean') {
          isValid = value === true;
        } else if (Array.isArray(value)) {
          isValid = value.length > 0;
        } else {
          isValid = strVal.trim().length > 0;
        }
        defaultMsg = 'Field is required';
        break;
      }

      case 'email': {
        if (strVal.trim() === '') {
          isValid = true;
        } else {
          const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
          isValid = emailRegex.test(strVal);
        }
        defaultMsg = 'Invalid email address';
        break;
      }

      case 'min': {
        const minVal = parseFloat(arg);
        if (!isNaN(minVal)) {
          if (typeof value === 'number') {
            isValid = value >= minVal;
          } else if (Array.isArray(value)) {
            isValid = value.length >= minVal;
          } else if (isNumberField) {
            isValid = !NUMBER_FORMAT.test(strVal.trim()) || Number(strVal) >= minVal;
          } else if (strVal !== '') {
            isValid = strVal.length >= minVal;
          }
        }
        defaultMsg = `Minimum length/value is ${arg}`;
        break;
      }

      case 'max': {
        const maxVal = parseFloat(arg);
        if (!isNaN(maxVal)) {
          if (typeof value === 'number') {
            isValid = value <= maxVal;
          } else if (Array.isArray(value)) {
            isValid = value.length <= maxVal;
          } else if (isNumberField) {
            isValid = !NUMBER_FORMAT.test(strVal.trim()) || Number(strVal) <= maxVal;
          } else if (strVal !== '') {
            isValid = strVal.length <= maxVal;
          }
        }
        defaultMsg = `Maximum length/value is ${arg}`;
        break;
      }

      case 'minLength':
      case 'maxLength': {
        const limit = /^\d+$/.test(arg ?? '') ? Number(arg) : NaN;
        const minimum = name === 'minLength';
        isValid = Number.isSafeInteger(limit) && (strVal.trim() === '' ||
          (typeof value === 'string' && (minimum ? value.length >= limit : value.length <= limit)));
        defaultMsg = `Must be ${minimum ? 'at least' : 'at most'} ${arg} characters long`;
        break;
      }

      case 'integer': {
        const text = strVal.trim();
        isValid = text === '' || ((typeof value === 'number' || (typeof value === 'string' && NUMBER_FORMAT.test(text))) &&
          Number.isInteger(Number(value)));
        defaultMsg = 'Must be a whole number';
        break;
      }

      case 'between': {
        const bounds = (arg ?? '').split(',').map((bound) => bound.trim());
        const [min, max] = bounds.map(Number);
        const text = strVal.trim();
        isValid = bounds.length === 2 && bounds.every((bound) => NUMBER_FORMAT.test(bound) && Number.isFinite(Number(bound))) &&
          min <= max && (text === '' || ((typeof value === 'number' || (typeof value === 'string' && NUMBER_FORMAT.test(text))) &&
            Number(value) >= min && Number(value) <= max));
        defaultMsg = `Must be between ${bounds[0] ?? ''} and ${bounds[1] ?? ''}`;
        break;
      }

      case 'in': {
        const choices = (arg ?? '').split(',').map((choice) => choice.trim()).filter(Boolean);
        isValid = choices.length > 0 && (strVal.trim() === '' || (typeof value === 'string' && choices.includes(value)));
        defaultMsg = `Must be one of: ${choices.join(', ')}`;
        break;
      }

      case 'different': {
        if (arg && context.state) {
          isValid = value !== context.state[arg];
        }
        defaultMsg = `Must differ from ${arg}`;
        break;
      }

      case 'accepted': {
        isValid = value === true;
        defaultMsg = 'Must be accepted';
        break;
      }

      case 'date': {
        isValid = strVal.trim() === '' || parseCalendarDate(value) !== null;
        defaultMsg = 'Must be a valid date';
        break;
      }

      case 'before':
      case 'after':
      case 'beforeOrEqual':
      case 'afterOrEqual': {
        const refLabel = arg || 'a valid date';
        if (!isValidDateArg(arg)) {
          isValid = false;
        } else if (strVal.trim() === '') {
          isValid = true;
        } else {
          const parsedValue = parseCalendarDate(value);
          if (parsedValue === null) {
            isValid = hasDateRule;
          } else {
            const target = resolveDateReference(arg, context.state);
            if (target === null) {
              isValid = false;
            } else if (name === 'before') {
              isValid = parsedValue < target;
            } else if (name === 'after') {
              isValid = parsedValue > target;
            } else if (name === 'beforeOrEqual') {
              isValid = parsedValue <= target;
            } else {
              isValid = parsedValue >= target;
            }
          }
        }
        if (name === 'before') defaultMsg = `Must be before ${refLabel}`;
        else if (name === 'after') defaultMsg = `Must be after ${refLabel}`;
        else if (name === 'beforeOrEqual') defaultMsg = `Must be on or before ${refLabel}`;
        else defaultMsg = `Must be on or after ${refLabel}`;
        break;
      }

      case 'pattern':
      case 'regex': {
        if (strVal.trim() === '' || !arg) {
          isValid = true;
        } else {
          try {
            const re = new RegExp(arg);
            isValid = re.test(strVal);
          } catch (e) {
            // Log warning for invalid regex, naming the rule and field
            const fieldName = context.fieldName || 'field';
            console.warn(`AvenxValidation: Invalid regular expression for rule "${name}" on field "${fieldName}": ${e.message}`);
            isValid = false;
          }
        }
        defaultMsg = 'Field format is invalid';
        break;
      }

      case 'numeric':
      case 'number': {
        if (strVal.trim() === '') {
          isValid = true;
        } else {
          isValid = NUMBER_FORMAT.test(strVal.trim());
        }
        defaultMsg = 'Must be a number';
        break;
      }

      case 'alpha': {
        if (strVal.trim() === '') {
          isValid = true;
        } else {
          isValid = /^[a-zA-Z]+$/.test(strVal);
        }
        defaultMsg = 'Must contain only letters';
        break;
      }

      case 'alphanumeric': {
        if (strVal.trim() === '') {
          isValid = true;
        } else {
          isValid = /^[a-zA-Z0-9]+$/.test(strVal);
        }
        defaultMsg = 'Must contain only letters and numbers';
        break;
      }

      case 'url': {
        if (strVal.trim() === '') {
          isValid = true;
        } else {
          isValid = isWebAddress(strVal);
        }
        defaultMsg = 'Invalid URL format';
        break;
      }

      case 'same': {
        if (arg && context.state) {
          const targetValue = context.state[arg];
          isValid = value === targetValue;
        }
        defaultMsg = `Must match ${arg}`;
        break;
      }

      default: {
        // An application's rule runs only once everything before it passes.
        const rule = context.rule?.(name);
        if (!rule || errors.length || context.error) break;
        messageKey = rule.name;
        if (!rule.async) {
          try {
            const result = rule.run(value, arg || null, { field: context.fieldName });
            if (typeof result?.then !== 'function') {
              const message = readVerdict(result);
              isValid = message === null;
              defaultMsg = message;
              break;
            }
            // A plain function that returns a promise. This answer is dropped,
            // and from now on the rule waits for its trigger like any other.
            rule.async = true;
            result.then(null, () => {});
          } catch (error) {
            context.error = describeRuleError(error);
            context.brokenRule = rule.name;
            break;
          }
        }
        context.checks.push({ rule, arg: arg || null, customMsg });
        break;
      }
    }

    if (!isValid) {
      const msg = customMsg || customMessages[messageKey] || defaultMsg;
      errors.push(msg);
    }
  }

  return errors;
}

/**
 * Initialize validation even when every control starts disabled.
 * @param {object} state - Reactive component state.
 */
function ensureValidationState(state) {
  if (!state.$validation) {
    state.$validation = {
      isValid: true,
      errors: {},
      fields: {},
    };
  }

  if (!state.$validation.errors) {
    state.$validation.errors = {};
  }
  if (!state.$validation.fields) {
    state.$validation.fields = {};
  }
}

/**
 * Forget only fields owned by the automatic pass. An external field registered
 * through $validateElement can still affect the form's validity.
 * @param {object} state - Reactive component state.
 * @param {Set<string>} previous - Fields from the previous pass.
 * @param {Set<string>} current - Fields owned by the current pass.
 * @param {Set<string>} pruned - Invalid fields removed in this flush.
 */
export function pruneValidationFields(state, previous, current, pruned) {
  ensureValidationState(state);
  let removed = false;
  for (const name of previous) {
    if (current.has(name)) continue;
    if (state.$validation.fields[name]?.isValid === false) {
      // A field disabled by !isValid can re-enable itself when its error
      // disappears. Keep the recurring error until the next independent update.
      if (pruned.has(name)) {
        current.add(name);
        continue;
      }
      pruned.add(name);
    }
    delete state.$validation.fields[name];
    delete state.$validation.errors[name];
    removed = true;
  }
  if (removed) refreshValidity(state);
}

/**
 * Initializes or updates component state.$validation structure.
 * @param {object} state - Reactive component state.
 * @param {string} fieldName - Target field name.
 * @param {string[]} errors - List of validation errors for field.
 * @param {{isValid: boolean, pending: boolean, error: string|null}} [check] - State of the application's rules.
 *   Without it the entry has no `pending` or `error`.
 */
export function updateValidationState(state, fieldName, errors, check = undefined) {
  if (!state) return;
  ensureValidationState(state);

  const isFieldValid = errors.length === 0 && check?.isValid !== false;

  const previous = state.$validation.errors[fieldName];
  const sameErrors = Array.isArray(previous) && previous.length === errors.length &&
    previous.every((error, index) => error === errors[index]);
  const field = state.$validation.fields[fieldName];
  const sameCheck = field?.pending === check?.pending && field?.error === check?.error &&
    (!check || field?.isValid === isFieldValid);
  if (!sameErrors || !field || !sameCheck) {
    state.$validation.errors[fieldName] = errors;
    state.$validation.fields[fieldName] = {
      isValid: isFieldValid,
      errors,
      ...(check && { pending: check.pending, error: check.error }),
    };
  }

  refreshValidity(state);
}

/**
 * Recompute overall validity after adding, changing or removing a field.
 * @param {object} state - Reactive component state.
 */
function refreshValidity(state) {
  let allValid = true;
  for (const fieldKey of Object.keys(state.$validation.fields)) {
    const f = state.$validation.fields[fieldKey];
    if (f && f.isValid === false) {
      allValid = false;
      break;
    }
  }
  state.$validation.isValid = allValid;
}
