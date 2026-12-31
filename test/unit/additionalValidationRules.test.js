import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { parseValidationRules, validateValue } from '../../lib/core/validation/validator.js';

function testAdditionalValidationRules() {
  const state = { oldPassword: 'preset' };
  const form = { state, $validateElement: AvenxComponent.prototype.$validateElement };
  const cases = [
    ['minLength:3', 'ab', 'abc', 'Must be at least 3 characters long'],
    ['maxLength:3', 'abcd', 'abc', 'Must be at most 3 characters long'],
    ['integer', '3.5', ' -3 ', 'Must be a whole number'],
    ['between: -2, 3.5', '4', '3.5', 'Must be between -2 and 3.5'],
    ['in:small, extra large', 'medium', 'extra large', 'Must be one of: small, extra large'],
    ['different:oldPassword', 'preset', 'new', 'Must differ from oldPassword'],
    ['accepted', false, true, 'Must be accepted'],
  ];

  for (const [rule, invalid, valid, message] of cases) {
    const name = parseValidationRules(rule)[0].name;
    const attrs = new Map([['name', name], ['data-ax-validate', rule]]);
    const input = {
      type: name === 'accepted' ? 'checkbox' : 'text',
      getAttribute: (key) => attrs.get(key) ?? null,
      hasAttribute: (key) => attrs.has(key),
      setAttribute: (key, value) => attrs.set(key, value),
    };
    const setValue = (value) => {
      if (input.type === 'checkbox') input.checked = value;
      else input.value = value;
    };

    setValue(invalid);
    assert.deepStrictEqual(form.$validateElement(input), [message], rule);
    assert.deepStrictEqual(Array.from(form.state.$validation.errors[name]), [message], rule);
    assert.equal(form.state.$validation.fields[name].isValid, false, rule);
    assert.equal(form.state.$validation.isValid, false, rule);

    input.setAttribute('data-ax-validate-messages', JSON.stringify({ [name]: 'Try again' }));
    assert.deepStrictEqual(form.$validateElement(input), ['Try again'], rule);
    input.setAttribute('data-ax-validate', `${rule}:Choose another`);
    assert.deepStrictEqual(form.$validateElement(input), ['Choose another'], rule);

    setValue(valid);
    assert.deepStrictEqual(form.$validateElement(input), [], rule);
    assert.equal(form.state.$validation.fields[name].isValid, true, rule);
    assert.equal(form.state.$validation.isValid, true, rule);
  }

  const check = (value, rule) => validateValue(value, parseValidationRules(rule));
  assert.deepStrictEqual(check('-2', 'between:-2, 3.5'), []);
  assert.deepStrictEqual(check('x', 'between:-2, 3.5'), ['Must be between -2 and 3.5']);
  assert.equal(check('0', 'between:1, -1').length, 1);
  assert.deepStrictEqual(check('A|B', 'in:A\\|B,C'), []);
  assert.deepStrictEqual(check('true', 'accepted'), ['Must be accepted']);
  for (const rule of ['minLength:2', 'maxLength:8', 'integer', 'between:1,2', 'in:a,b']) {
    assert.deepStrictEqual(check('', rule), [], rule);
  }
}

function testDateRuleAndParsing() {
  assert.deepStrictEqual(
    parseValidationRules('DATE|BEFORE:2026-05-01|AFTER:2026-04-01|BEFOREOREQUAL:endDate|afterorequal:startDate'),
    [
      { name: 'date', arg: null, customMsg: null },
      { name: 'before', arg: '2026-05-01', customMsg: null },
      { name: 'after', arg: '2026-04-01', customMsg: null },
      { name: 'beforeOrEqual', arg: 'endDate', customMsg: null },
      { name: 'afterOrEqual', arg: 'startDate', customMsg: null },
    ],
  );
  assert.deepStrictEqual(parseValidationRules('date:Enter a date'), [
    { name: 'date', arg: null, customMsg: 'Enter a date' },
  ]);
  assert.deepStrictEqual(parseValidationRules('date:2026-05-10'), [
    { name: 'date', arg: null, customMsg: '2026-05-10' },
  ]);
  assert.deepStrictEqual(parseValidationRules('date::Enter A\\|B'), [
    { name: 'date', arg: null, customMsg: 'Enter A|B' },
  ]);
  assert.deepStrictEqual(parseValidationRules('before:2026-05-10T00:00:00Z'), [
    { name: 'before', arg: '2026-05-10T00', customMsg: '00:00Z' },
  ]);
  assert.deepStrictEqual(parseValidationRules('beforeOrEqual:today:Too late'), [
    { name: 'beforeOrEqual', arg: 'today', customMsg: 'Too late' },
  ]);
  assert.deepStrictEqual(parseValidationRules('MINLENGTH:3|MAXLENGTH:8'), [
    { name: 'minLength', arg: '3', customMsg: null },
    { name: 'maxLength', arg: '8', customMsg: null },
  ]);

  const check = (value, rule, context) => validateValue(value, parseValidationRules(rule), context);

  // Strict YYYY-MM-DD calendar dates including leap years.
  for (const validDate of ['2026-01-01', '2026-02-28', '2024-02-29', '2000-02-29', '2026-12-31', '0001-01-01']) {
    assert.deepStrictEqual(check(validDate, 'date'), [], validDate);
  }

  // Impossible calendar dates, non-leap Feb 29, datetimes, non-ISO, whitespace and non-strings.
  for (const invalidDate of [
    '2026-02-31',
    '2026-02-30',
    '2026-02-29',
    '1900-02-29',
    '2100-02-29',
    '2026-04-31',
    '2026-06-31',
    '2026-09-31',
    '2026-11-31',
    '2026-00-10',
    '2026-13-01',
    '2026-01-00',
    '2026-01-32',
    '0000-01-01',
    '2026-05-01T00:00:00Z',
    '2026-05-01T12:30',
    '2026-05-01 12:30:00',
    '2026-5-1',
    '2026/05/01',
    '05-01-2026',
    '20260501',
    ' 2026-05-01 ',
    'not-a-date',
    new Date(2026, 4, 1),
    20260501,
    true,
  ]) {
    assert.deepStrictEqual(check(invalidDate, 'date'), ['Must be a valid date'], String(invalidDate));
  }

  // Optional blanks pass without required; required reports only Field is required.
  for (const blank of ['', '   ', null, undefined]) {
    for (const rule of ['date', 'before:2026-05-10', 'after:2026-05-10', 'beforeOrEqual:today', 'afterOrEqual:startDate']) {
      assert.deepStrictEqual(check(blank, rule), [], `${String(blank)} with ${rule}`);
    }
    assert.deepStrictEqual(
      check(blank, 'required|date|after:startDate', { state: { startDate: '' } }),
      ['Field is required'],
      `required blank ${String(blank)}`,
    );
  }

  // Standalone comparison rejects impossible dates, datetimes and whitespace; combined with `date` avoids duplicates.
  assert.deepStrictEqual(check('2026-02-31', 'before:2026-06-01'), ['Must be before 2026-06-01']);
  assert.deepStrictEqual(check('2026-05-09T00:00:00Z', 'beforeOrEqual:2026-06-01'), ['Must be on or before 2026-06-01']);
  assert.deepStrictEqual(check(' 2026-05-09 ', 'after:2026-05-01'), ['Must be after 2026-05-01']);
  assert.deepStrictEqual(check('2026-02-31', 'date|before:2026-06-01'), ['Must be a valid date']);
  assert.deepStrictEqual(check('2026-02-31', 'before:2026-06-01|date'), ['Must be a valid date']);

  // Existing built-in rules remain unchanged.
  assert.deepStrictEqual(check('user@example.com', 'required|email'), []);
  assert.deepStrictEqual(check('100', 'number|min:18'), []);
  assert.deepStrictEqual(check('secret', 'same:password', { state: { password: 'secret' } }), []);
  assert.deepStrictEqual(check('https://example.com', 'url'), []);
}

function testDateComparisonsAndReferences() {
  const check = (value, rule, context) => validateValue(value, parseValidationRules(rule), context);

  // Both directions and equality against a literal date.
  assert.deepStrictEqual(check('2026-05-09', 'before:2026-05-10'), []);
  assert.deepStrictEqual(check('2026-05-10', 'before:2026-05-10'), ['Must be before 2026-05-10']);
  assert.deepStrictEqual(check('2026-05-11', 'before:2026-05-10'), ['Must be before 2026-05-10']);

  assert.deepStrictEqual(check('2026-05-09', 'beforeOrEqual:2026-05-10'), []);
  assert.deepStrictEqual(check('2026-05-10', 'beforeOrEqual:2026-05-10'), []);
  assert.deepStrictEqual(check('2026-05-11', 'beforeOrEqual:2026-05-10'), ['Must be on or before 2026-05-10']);

  assert.deepStrictEqual(check('2026-05-09', 'after:2026-05-10'), ['Must be after 2026-05-10']);
  assert.deepStrictEqual(check('2026-05-10', 'after:2026-05-10'), ['Must be after 2026-05-10']);
  assert.deepStrictEqual(check('2026-05-11', 'after:2026-05-10'), []);

  assert.deepStrictEqual(check('2026-05-09', 'afterOrEqual:2026-05-10'), ['Must be on or after 2026-05-10']);
  assert.deepStrictEqual(check('2026-05-10', 'afterOrEqual:2026-05-10'), []);
  assert.deepStrictEqual(check('2026-05-11', 'afterOrEqual:2026-05-10'), []);

  // Leap-day ordering and equality.
  assert.deepStrictEqual(check('2024-02-28', 'before:2024-02-29'), []);
  assert.deepStrictEqual(check('2024-02-29', 'before:2024-02-29'), ['Must be before 2024-02-29']);
  assert.deepStrictEqual(check('2024-02-29', 'beforeOrEqual:2024-02-29'), []);
  assert.deepStrictEqual(check('2024-02-29', 'afterOrEqual:2024-02-29'), []);
  assert.deepStrictEqual(check('2024-02-29', 'after:2024-02-29'), ['Must be after 2024-02-29']);
  assert.deepStrictEqual(check('2024-03-01', 'after:2024-02-29'), []);

  // Cross-field references (valid, equal, and reversed range).
  const ordered = { state: { startDate: '2026-05-10', endDate: '2026-05-15' } };
  assert.deepStrictEqual(check('2026-05-10', 'before:endDate', ordered), []);
  assert.deepStrictEqual(check('2026-05-15', 'after:startDate', ordered), []);

  const equal = { state: { startDate: '2026-05-10', endDate: '2026-05-10' } };
  assert.deepStrictEqual(check('2026-05-10', 'before:endDate', equal), ['Must be before endDate']);
  assert.deepStrictEqual(check('2026-05-10', 'after:startDate', equal), ['Must be after startDate']);
  assert.deepStrictEqual(check('2026-05-10', 'beforeOrEqual:endDate', equal), []);
  assert.deepStrictEqual(check('2026-05-10', 'afterOrEqual:startDate', equal), []);

  const reversed = { state: { startDate: '2026-05-15', endDate: '2026-05-10' } };
  assert.deepStrictEqual(check('2026-05-15', 'before:endDate', reversed), ['Must be before endDate']);
  assert.deepStrictEqual(check('2026-05-15', 'beforeOrEqual:endDate', reversed), ['Must be on or before endDate']);
  assert.deepStrictEqual(check('2026-05-10', 'after:startDate', reversed), ['Must be after startDate']);
  assert.deepStrictEqual(check('2026-05-10', 'afterOrEqual:startDate', reversed), ['Must be on or after startDate']);

  // Invalid and missing references fail closed.
  assert.deepStrictEqual(check('2026-05-10', 'before'), ['Must be before a valid date']);
  assert.deepStrictEqual(check('', 'before'), ['Must be before a valid date']);
  assert.deepStrictEqual(check('2026-05-10', 'after:'), ['Must be after a valid date']);
  assert.deepStrictEqual(check('', 'after:'), ['Must be after a valid date']);
  assert.deepStrictEqual(check('2026-05-10', 'beforeOrEqual:'), ['Must be on or before a valid date']);
  assert.deepStrictEqual(check('2026-05-10', 'afterOrEqual'), ['Must be on or after a valid date']);
  assert.deepStrictEqual(check('2026-02-10', 'before:2026-02-31'), ['Must be before 2026-02-31']);
  assert.deepStrictEqual(check('', 'before:2026-02-31'), ['Must be before 2026-02-31']);
  assert.deepStrictEqual(check('2026-02-10', 'after:2026-02-29'), ['Must be after 2026-02-29']);
  assert.deepStrictEqual(check('2026-05-01', 'before:2026/05/10'), ['Must be before 2026/05/10']);
  assert.deepStrictEqual(check('', 'before:2026/05/10'), ['Must be before 2026/05/10']);
  assert.deepStrictEqual(check('2026-05-01', 'before:2026-5-10'), ['Must be before 2026-5-10']);
  // Colon syntax splits datetime literals after the second colon into invalid arg + custom message.
  assert.deepStrictEqual(check('2026-05-01', 'before:2026-05-10T00:00:00Z'), ['00:00Z']);
  assert.deepStrictEqual(check('', 'before:2026-05-10T00:00:00Z'), ['00:00Z']);
  assert.deepStrictEqual(check('2026-05-01', 'before:2026-05-10T00'), ['Must be before 2026-05-10T00']);
  assert.deepStrictEqual(check('', 'after:startDate', { state: { startDate: '' } }), []);
  assert.deepStrictEqual(check('', 'after:missingField', { state: {} }), []);
  assert.deepStrictEqual(check('2026-05-10', 'after:startDate'), ['Must be after startDate']);
  assert.deepStrictEqual(check('2026-05-10', 'after:missingField', ordered), ['Must be after missingField']);
  assert.deepStrictEqual(check('2026-05-10', 'after:toString', { state: {} }), ['Must be after toString']);
  const inheritedState = Object.create({ startDate: '2026-05-01' });
  assert.deepStrictEqual(check('2026-05-10', 'after:startDate', { state: inheritedState }), ['Must be after startDate']);
  assert.deepStrictEqual(check('2026-05-10', 'after:startDate', { state: { startDate: '' } }), ['Must be after startDate']);
  assert.deepStrictEqual(
    check('2026-05-10', 'after:startDate', { state: { startDate: '2026-02-31' } }),
    ['Must be after startDate'],
  );
  assert.deepStrictEqual(
    check('2026-05-10', 'after:startDate', { state: { startDate: '2026-05-01T00:00:00Z' } }),
    ['Must be after startDate'],
  );

  // Inline and customMessages overrides (including case-insensitive rule spellings and date:x).
  assert.deepStrictEqual(check('2026-02-31', 'date:Bad date'), ['Bad date']);
  assert.deepStrictEqual(check('2026-02-31', 'date:2026-05-10'), ['2026-05-10']);
  assert.deepStrictEqual(check('2026-05-10', 'before:2026-05-10:Too late'), ['Too late']);
  assert.deepStrictEqual(check('2026-05-11', 'BEFOREOREQUAL:2026-05-10', {
    customMessages: { beforeOrEqual: 'No later than deadline' },
  }), ['No later than deadline']);
  assert.deepStrictEqual(check('2026-05-09', 'AFTEROREQUAL:startDate', {
    state: { startDate: '2026-05-10' },
    customMessages: { afterOrEqual: 'Too early for range' },
  }), ['Too early for range']);
}

function testNegativeOffsetTodayBoundary() {
  const RealDate = globalThis.Date;
  const check = (value, rule, context) => validateValue(value, parseValidationRules(rule), context);

  const runWithNegativeOffsetClock = (localParts, utcParts, fn) => {
    let zeroArgConstructs = 0;
    class NegativeOffsetDate {
      constructor(...args) {
        if (args.length > 0) {
          throw new Error(`Date constructor must not be called with arguments: ${JSON.stringify(args)}`);
        }
        zeroArgConstructs += 1;
      }
      getFullYear() {
        return localParts.year;
      }
      getMonth() {
        return localParts.month - 1;
      }
      getDate() {
        return localParts.day;
      }
      getUTCFullYear() {
        return utcParts.year;
      }
      getUTCMonth() {
        return utcParts.month - 1;
      }
      getUTCDate() {
        return utcParts.day;
      }
      getTimezoneOffset() {
        return 300;
      }
      toISOString() {
        const y = String(utcParts.year).padStart(4, '0');
        const m = String(utcParts.month).padStart(2, '0');
        const d = String(utcParts.day).padStart(2, '0');
        return `${y}-${m}-${d}T04:30:00.000Z`;
      }
      static parse() {
        throw new Error('Date.parse must not be called');
      }
      static now() {
        return RealDate.UTC(utcParts.year, utcParts.month - 1, utcParts.day, 4, 30, 0);
      }
    }

    globalThis.Date = NegativeOffsetDate;
    try {
      fn(() => zeroArgConstructs);
    } finally {
      globalThis.Date = RealDate;
    }
  };

  // Local 2026-12-31 23:30-05:00 when UTC is already 2027-01-01T04:30Z.
  runWithNegativeOffsetClock(
    { year: 2026, month: 12, day: 31 },
    { year: 2027, month: 1, day: 1 },
    (getConstructs) => {
      // Non-today rules do not construct Date at all.
      assert.deepStrictEqual(check('2026-12-31', 'date'), []);
      assert.deepStrictEqual(check('2026-12-30', 'before:2026-12-31'), []);
      assert.deepStrictEqual(check('2026-12-31', 'after:startDate', { state: { startDate: '2026-12-30' } }), []);
      assert.equal(getConstructs(), 0);

      assert.deepStrictEqual(check('2026-12-30', 'before:today'), []);
      assert.deepStrictEqual(check('2026-12-31', 'before:today'), ['Must be before today']);
      assert.deepStrictEqual(check('2027-01-01', 'before:today'), ['Must be before today']);

      assert.deepStrictEqual(check('2026-12-30', 'beforeOrEqual:today'), []);
      assert.deepStrictEqual(check('2026-12-31', 'beforeOrEqual:today'), []);
      assert.deepStrictEqual(check('2027-01-01', 'beforeOrEqual:today'), ['Must be on or before today']);

      assert.deepStrictEqual(check('2026-12-30', 'after:today'), ['Must be after today']);
      assert.deepStrictEqual(check('2026-12-31', 'after:today'), ['Must be after today']);
      assert.deepStrictEqual(check('2027-01-01', 'after:today'), []);

      assert.deepStrictEqual(check('2026-12-30', 'afterOrEqual:TODAY'), ['Must be on or after TODAY']);
      assert.deepStrictEqual(check('2026-12-31', 'afterOrEqual:TODAY'), []);
      assert.deepStrictEqual(check('2027-01-01', 'afterOrEqual:TODAY'), []);
      // Reserved `today` keyword takes precedence over a state property named `today`.
      assert.deepStrictEqual(check('2026-12-31', 'before:today', { state: { today: '2030-01-01' } }), [
        'Must be before today',
      ]);
      assert.ok(getConstructs() > 0);
    },
  );

  // Local leap day 2024-02-29 22:00-05:00 when UTC is already 2024-03-01T03:00Z.
  runWithNegativeOffsetClock(
    { year: 2024, month: 2, day: 29 },
    { year: 2024, month: 3, day: 1 },
    () => {
      assert.deepStrictEqual(check('2024-02-29', 'beforeOrEqual:today'), []);
      assert.deepStrictEqual(check('2024-02-29', 'afterOrEqual:today'), []);
      assert.deepStrictEqual(check('2024-02-29', 'before:today'), ['Must be before today']);
      assert.deepStrictEqual(check('2024-02-29', 'after:today'), ['Must be after today']);
      assert.deepStrictEqual(check('2024-03-01', 'beforeOrEqual:today'), ['Must be on or before today']);
      assert.deepStrictEqual(check('2024-03-01', 'after:today'), []);
    },
  );
}

async function testDateValidationComponentApis() {
  class DateRangeForm extends AvenxComponent {
    constructor() {
      super(
        { startDate: '2026-05-10', endDate: '2026-05-15', cutoffDate: '' },
        {},
        {},
        `<form>
          <input type="date" name="startDate" value="{{ startDate }}" data-ax-validate="required|date|beforeOrEqual:endDate" />
          <input type="date" name="endDate" value="{{ endDate }}" data-ax-validate="required|date|afterOrEqual:startDate" />
          <input type="date" name="cutoffDate" value="{{ cutoffDate }}" data-ax-validate="date|before:2026-12-31" data-ax-validate-messages='{"before":"Must finish before year end"}' />
        </form>`,
      );
    }
  }

  const container = document.createElement('div');
  document.body.appendChild(container);
  const comp = new DateRangeForm();
  try {
    comp.__setMountTarget(container);
    comp.runUpdate();

    assert.equal(comp.state.$validation.isValid, true);
    assert.deepStrictEqual(Array.from(comp.state.$validation.errors.startDate), []);
    assert.deepStrictEqual(Array.from(comp.state.$validation.errors.endDate), []);
    assert.deepStrictEqual(Array.from(comp.state.$validation.errors.cutoffDate), []);
    assert.equal(await comp.$validate(), true);

    // Inclusive equality passes across both fields.
    comp.state.startDate = '2026-05-15';
    assert.equal(await comp.$validate(), true);
    assert.equal(comp.state.$validation.isValid, true);

    // Reversed range fails both fields and $validate().
    comp.state.startDate = '2026-05-20';
    assert.equal(await comp.$validate(), false);
    assert.equal(comp.state.$validation.isValid, false);
    assert.deepStrictEqual(Array.from(comp.state.$validation.errors.startDate), ['Must be on or before endDate']);
    assert.deepStrictEqual(Array.from(comp.state.$validation.errors.endDate), ['Must be on or after startDate']);
    assert.equal(comp.state.$validation.fields.startDate.isValid, false);
    assert.equal(comp.state.$validation.fields.endDate.isValid, false);

    // Custom JSON message via DOM input event and $validateElement, plus optional blank recovery.
    const cutoffInput = container.querySelector('input[name="cutoffDate"]');
    cutoffInput.value = '2026-12-31';
    cutoffInput.dispatchEvent(new Event('input', { bubbles: true }));
    assert.deepStrictEqual(Array.from(comp.state.$validation.errors.cutoffDate), ['Must finish before year end']);
    assert.equal(comp.state.$validation.fields.cutoffDate.isValid, false);
    assert.deepStrictEqual(comp.$validateElement(cutoffInput), ['Must finish before year end']);
    cutoffInput.value = '';
    cutoffInput.dispatchEvent(new Event('input', { bubbles: true }));
    assert.deepStrictEqual(Array.from(comp.state.$validation.errors.cutoffDate), []);
    assert.deepStrictEqual(comp.$validateElement(cutoffInput), []);

    // Recover ordered range.
    comp.state.endDate = '2026-05-25';
    assert.equal(await comp.$validate(), true);
    assert.equal(comp.state.$validation.isValid, true);

    // External text input validated through $validateElement rejects impossible Feb 31.
    const manualInput = document.createElement('input');
    manualInput.type = 'text';
    manualInput.name = 'manualDate';
    manualInput.setAttribute('data-ax-validate', 'date');
    manualInput.value = '2026-02-31';
    assert.deepStrictEqual(comp.$validateElement(manualInput), ['Must be a valid date']);
    assert.equal(comp.state.$validation.fields.manualDate.isValid, false);
    assert.equal(comp.state.$validation.isValid, false);

    manualInput.value = '2024-02-29';
    assert.deepStrictEqual(comp.$validateElement(manualInput), []);
    assert.equal(comp.state.$validation.fields.manualDate.isValid, true);
    assert.equal(comp.state.$validation.isValid, true);
  } finally {
    comp.unmount();
    container.remove();
  }

  // Exclusive cross-field range rejects equal dates and passes strictly ordered dates.
  class ExclusiveRangeForm extends AvenxComponent {
    constructor() {
      super(
        { startDate: '2026-05-15', endDate: '2026-05-15' },
        {},
        {},
        `<form>
          <input type="date" name="startDate" value="{{ startDate }}" data-ax-validate="required|date|before:endDate" />
          <input type="date" name="endDate" value="{{ endDate }}" data-ax-validate="required|date|after:startDate" />
        </form>`,
      );
    }
  }

  const exclusiveContainer = document.createElement('div');
  document.body.appendChild(exclusiveContainer);
  const exclusiveComp = new ExclusiveRangeForm();
  try {
    exclusiveComp.__setMountTarget(exclusiveContainer);
    exclusiveComp.runUpdate();

    assert.equal(exclusiveComp.state.$validation.isValid, false);
    assert.deepStrictEqual(Array.from(exclusiveComp.state.$validation.errors.startDate), ['Must be before endDate']);
    assert.deepStrictEqual(Array.from(exclusiveComp.state.$validation.errors.endDate), ['Must be after startDate']);
    assert.equal(await exclusiveComp.$validate(), false);

    exclusiveComp.state.endDate = '2026-05-16';
    assert.equal(await exclusiveComp.$validate(), true);
    assert.equal(exclusiveComp.state.$validation.isValid, true);
  } finally {
    exclusiveComp.unmount();
    exclusiveContainer.remove();
  }
}

function testDateRuleDiagnosticsAndCollisions() {
  const warningsFor = (template) => {
    const warnings = [];
    const warn = console.warn;
    console.warn = (message) => warnings.push(String(message));
    try {
      const parser = new ComponentParser(new StyleProcessor());
      parser.extractTemplate(template, {}, 'Example', 'example.component.js', {}, {}, {});
    } finally {
      console.warn = warn;
    }
    return warnings;
  };

  for (const rule of [
    'date',
    'DATE',
    'before:2026-05-01',
    'BEFORE:today',
    'after:startDate',
    'beforeOrEqual:endDate',
    'beforeorequal:endDate',
    'BEFOREOREQUAL:today',
    'afterOrEqual:startDate',
    'afterorequal:startDate',
    'AFTEROREQUAL:2026-01-01',
  ]) {
    assert.deepStrictEqual(
      warningsFor(`<input aria-label="Date" data-ax-validate="${rule}" />`),
      [],
      rule,
    );
  }

  const typoBefore = warningsFor('<input aria-label="Date" data-ax-validate="beforeOrEqul:today" />');
  assert.equal(typoBefore.length, 1);
  assert.match(typoBefore[0], /AVX_W90/);
  assert.match(typoBefore[0], /Did you mean "beforeOrEqual"/);

  const typoDate = warningsFor('<input aria-label="Date" data-ax-validate="dte" />');
  assert.equal(typoDate.length, 1);
  assert.match(typoDate[0], /AVX_W90/);
  assert.match(typoDate[0], /Did you mean "date"/);

  const host = document.createElement('div');
  host.id = 'date-rule-collision-registry';
  document.body.appendChild(host);
  try {
    const app = new AvenxApp({ target: '#date-rule-collision-registry' });
    const fn = () => true;
    for (const name of [
      'date',
      'DATE',
      'before',
      'BEFORE',
      'after',
      'AFTER',
      'beforeOrEqual',
      'beforeorequal',
      'BEFOREOREQUAL',
      'afterOrEqual',
      'afterorequal',
      'AFTEROREQUAL',
    ]) {
      assert.throws(
        () => app.validationRule(name, fn),
        (error) => error.code === 'AVX_R44' && /built-in/.test(error.message),
        name,
      );
    }
  } finally {
    host.remove();
  }
}

testAdditionalValidationRules();
testDateRuleAndParsing();
testDateComparisonsAndReferences();
testNegativeOffsetTodayBoundary();
await testDateValidationComponentApis();
testDateRuleDiagnosticsAndCollisions();
