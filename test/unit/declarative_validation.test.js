import assert from 'assert';
import '../helpers/register-happy-dom.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import {
  parseValidationRules,
  validateValue,
  updateValidationState,
} from '../../lib/core/validation/validator.js';

function testRuleParsing() {
  console.log('🧪 Testing validation rule parsing...');

  const rules1 = parseValidationRules('required|email|min:8|max:20');
  assert.strictEqual(rules1.length, 4);
  assert.deepStrictEqual(rules1[0], { name: 'required', arg: null, customMsg: null });
  assert.deepStrictEqual(rules1[1], { name: 'email', arg: null, customMsg: null });
  assert.deepStrictEqual(rules1[2], { name: 'min', arg: '8', customMsg: null });
  assert.deepStrictEqual(rules1[3], { name: 'max', arg: '20', customMsg: null });

  const rules2 = parseValidationRules('required:Field is mandatory|same:password');
  assert.strictEqual(rules2.length, 2);
  assert.deepStrictEqual(rules2[0], { name: 'required', arg: null, customMsg: 'Field is mandatory' });
  assert.deepStrictEqual(rules2[1], { name: 'same', arg: 'password', customMsg: null });

  for (const name of ['required', 'email', 'numeric', 'number', 'alpha', 'alphanumeric', 'url']) {
    for (const text of [`${name}:My message`, `${name}::My message`]) {
      assert.deepStrictEqual(parseValidationRules(text), [{ name, arg: null, customMsg: 'My message' }]);
    }
  }
  assert.deepStrictEqual(parseValidationRules('min:8:Too short'), [{ name: 'min', arg: '8', customMsg: 'Too short' }]);
  for (const name of ['pattern', 'regex']) {
    assert.deepStrictEqual(parseValidationRules(`${name}:^a:b+c$`), [{ name, arg: '^a:b+c$', customMsg: null }]);
  }

  console.log('  ✅ Validation rule parsing tests passed!');
}

function testRuleValidation() {
  console.log('🧪 Testing rule evaluation logic...');

  // required
  assert.deepStrictEqual(validateValue('', [{ name: 'required', arg: null, customMsg: null }]), ['Field is required']);
  assert.deepStrictEqual(validateValue('hello', [{ name: 'required', arg: null, customMsg: null }]), []);

  // email
  assert.deepStrictEqual(validateValue('invalid', [{ name: 'email', arg: null, customMsg: null }]), ['Invalid email address']);
  assert.deepStrictEqual(validateValue('user@example.com', [{ name: 'email', arg: null, customMsg: null }]), []);

  // min / max
  assert.deepStrictEqual(validateValue('ab', [{ name: 'min', arg: '3', customMsg: null }]), ['Minimum length/value is 3']);
  assert.deepStrictEqual(validateValue('abcd', [{ name: 'max', arg: '3', customMsg: null }]), ['Maximum length/value is 3']);

  // numeric / alpha / alphanumeric
  assert.deepStrictEqual(validateValue('abc', [{ name: 'numeric', arg: null, customMsg: null }]), ['Must be a number']);
  assert.deepStrictEqual(validateValue('123a', [{ name: 'alpha', arg: null, customMsg: null }]), ['Must contain only letters']);

  // same
  const context = { state: { password: 'secret123' } };
  assert.deepStrictEqual(
    validateValue('wrong', [{ name: 'same', arg: 'password', customMsg: null }], context),
    ['Must match password']
  );
  assert.deepStrictEqual(
    validateValue('secret123', [{ name: 'same', arg: 'password', customMsg: null }], context),
    []
  );

  console.log('  ✅ Rule evaluation tests passed!');
}

function testUrlRule() {
  console.log('🧪 Testing the url rule (#2529)...');

  const url = [{ name: 'url', arg: null, customMsg: null }];
  const invalid = ['Invalid URL format'];

  // Every row of the table in #2529.
  assert.deepStrictEqual(validateValue('https://example.com', url), []);
  assert.deepStrictEqual(validateValue('javascript:alert(1)', url), invalid);
  assert.deepStrictEqual(validateValue('localhost:3000', url), invalid);
  assert.deepStrictEqual(validateValue('hello:world', url), invalid);
  assert.deepStrictEqual(validateValue('mailto:a@b.c', url), invalid);
  assert.deepStrictEqual(validateValue('www.example.com', url), []);

  // Acceptance criteria: http(s) addresses with a host pass.
  for (const value of ['http://localhost:3000', 'https://example.com/a?b=c#d', 'HTTPS://EXAMPLE.COM', 'http://127.0.0.1:8080/x']) {
    assert.deepStrictEqual(validateValue(value, url), [], value);
  }

  // A bare host passes when it names a domain; the value is not rewritten.
  for (const value of ['example.com', 'www.example.com/path?q=1', 'sub.example.co.uk', 'example.com.', 'münchen.de', '例え.テスト']) {
    assert.deepStrictEqual(validateValue(value, url), [], value);
  }

  // Other schemes and things that are not web addresses fail.
  for (const value of [
    'JavaScript:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'ftp://example.com',
    'file:///etc/passwd',
    'tel:+123',
    'http://',
    'https:',
    'localhost',
    'hello',
    'not a url',
    'www.exa mple.com',
    'user@example.com',
    '//example.com',
    '/relative/path',
    // The URL parser reads a numeric host as an IPv4 address (42 is 0.0.0.42).
    '42',
    '2125551234',
    '3.14',
    '192.168.0.1',
    'hello.',
    '...',
  ]) {
    assert.deepStrictEqual(validateValue(value, url), invalid, value);
  }

  // An empty value still passes; required covers that.
  assert.deepStrictEqual(validateValue('', url), []);
  assert.deepStrictEqual(validateValue('   ', url), []);
  assert.deepStrictEqual(validateValue('', [{ name: 'required', arg: null, customMsg: null }, ...url]), ['Field is required']);

  // A custom message still replaces the default.
  assert.deepStrictEqual(validateValue('hello:world', [{ name: 'url', arg: null, customMsg: 'Enter a website' }]), ['Enter a website']);

  console.log('  ✅ url rule tests passed!');
}

function testMinMaxInNumberField() {
  console.log('🧪 Testing min and max in a number field (#2562)...');

  const check = (value, rules) => validateValue(value, parseValidationRules(rules));
  const under18 = ['Minimum length/value is 18'];
  const over10 = ['Maximum length/value is 10'];

  // Every row of the table in #2562.
  assert.deepStrictEqual(check('100', 'number|min:18'), []);
  assert.deepStrictEqual(check('17', 'number|min:18'), under18);
  assert.deepStrictEqual(check('12', 'number|max:10'), over10);
  assert.deepStrictEqual(check('999999999', 'number|max:10'), over10);

  // numeric does the same, and the rules can come in any order.
  for (const name of ['number', 'numeric']) {
    for (const [min, max] of [
      [`${name}|min:18`, `${name}|max:10`],
      [`min:18|${name}`, `max:10|${name}`],
    ]) {
      assert.deepStrictEqual(check('100', min), [], min);
      assert.deepStrictEqual(check('17', min), under18, min);
      assert.deepStrictEqual(check('9', max), [], max);
      assert.deepStrictEqual(check('12', max), over10, max);
    }
  }

  // The bounds themselves pass. Signs, decimals and outer spaces are part of the number.
  for (const [value, rules, expected] of [
    ['18', 'number|min:18', []],
    ['10', 'number|max:10', []],
    ['-5', 'number|min:0', ['Minimum length/value is 0']],
    ['-50', 'number|max:-10', []],
    ['0.5', 'number|min:0.5', []],
    ['0.4', 'number|min:0.5', ['Minimum length/value is 0.5']],
    ['10.5', 'number|max:10', over10],
    [' 17 ', 'number|min:18', under18],
    [' 12 ', 'number|max:10', over10],
    ['007', 'number|max:6', ['Maximum length/value is 6']],
  ]) {
    assert.deepStrictEqual(check(value, rules), expected, `${value} with ${rules}`);
  }

  // A string that is not a number gets the number error and nothing else.
  for (const value of ['abc', '1e3', '1,000', '12 345']) {
    for (const rules of ['number|min:18', 'min:18|number', 'number|max:2', 'max:2|number']) {
      assert.deepStrictEqual(check(value, rules), ['Must be a number'], `${value} with ${rules}`);
    }
  }

  // An empty value still passes; required covers that. Only spaces is empty too, as for the number rule.
  for (const value of ['', '   ', null, undefined]) {
    assert.deepStrictEqual(check(value, 'number|min:18'), [], `${value} with min`);
    assert.deepStrictEqual(check(value, 'number|max:2'), [], `${value} with max`);
    assert.deepStrictEqual(check(value, 'required|number|min:18'), ['Field is required'], `${value} with required`);
  }

  // A custom message still replaces the default.
  assert.deepStrictEqual(check('17', 'number|min:18:Adults only'), ['Adults only']);

  // Without number or numeric a string still counts characters, digits included.
  assert.deepStrictEqual(check('secret12', 'required|min:8'), []);
  assert.deepStrictEqual(check('1234', 'required|min:8'), ['Minimum length/value is 8']);
  assert.deepStrictEqual(check('999999999', 'max:10'), []);

  // Numbers and arrays compare as before, with the number rule too.
  assert.deepStrictEqual(check(100, 'number|min:18'), []);
  assert.deepStrictEqual(check(17, 'number|min:18'), under18);
  assert.deepStrictEqual(check(['7'], 'number|min:2'), ['Minimum length/value is 2']);
  assert.deepStrictEqual(check(['7'], 'number|max:2'), []);

  // The form from #2562: numeric entry in a text input.
  class NumericTextForm extends AvenxComponent {
    constructor() {
      super(
        { age: '', quantity: '' },
        {},
        {},
        `<form>
          <input type="text" inputmode="numeric" name="age" data-ax-bind="age" data-ax-validate="required|number|min:18" />
          <input type="text" inputmode="numeric" name="quantity" data-ax-bind="quantity" data-ax-validate="number|max:10" />
        </form>`,
      );
    }
  }

  const container = document.createElement('div');
  document.body.appendChild(container);

  const comp = new NumericTextForm();
  comp.__setMountTarget(container);
  comp.runUpdate();

  const errorsAfterTyping = (name, text) => {
    const input = container.querySelector(`input[name="${name}"]`);
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return Array.from(comp.state.$validation.errors[name]);
  };

  assert.deepStrictEqual(errorsAfterTyping('age', '17'), under18);
  assert.deepStrictEqual(errorsAfterTyping('age', '100'), []);
  assert.deepStrictEqual(errorsAfterTyping('quantity', '999999999'), over10);
  assert.deepStrictEqual(errorsAfterTyping('quantity', '10'), []);
  assert.strictEqual(comp.state.$validation.isValid, true);

  comp.unmount();
  document.body.removeChild(container);
  console.log('  ✅ min and max in a number field tests passed!');
}

function testValidationStateUpdate() {
  console.log('🧪 Testing validation state helper...');

  const state = {};
  updateValidationState(state, 'email', ['Invalid email']);

  assert.strictEqual(state.$validation.isValid, false);
  assert.deepStrictEqual(state.$validation.errors.email, ['Invalid email']);
  assert.strictEqual(state.$validation.fields.email.isValid, false);

  updateValidationState(state, 'email', []);
  assert.strictEqual(state.$validation.isValid, true);
  assert.deepStrictEqual(state.$validation.errors.email, []);
  assert.strictEqual(state.$validation.fields.email.isValid, true);

  console.log('  ✅ Validation state helper tests passed!');
}

function testComponentValidationDirective() {
  console.log('🧪 Testing Component data-ax-validate directive integration...');

  class FormComponent extends AvenxComponent {
    constructor() {
      super(
        { email: '' },
        {},
        {},
        `<div>
          <input name="email" data-ax-bind="email" data-ax-validate="required|email" />
        </div>`
      );
    }
  }

  const container = document.createElement('div');
  document.body.appendChild(container);

  const comp = new FormComponent();
  comp.__setMountTarget(container);
  comp.runUpdate();

  const inputEl = container.querySelector('input');
  assert.ok(inputEl, 'Input element should be rendered');

  // Initial validation check
  assert.ok(comp.state.$validation, '$validation property should be present on state');
  assert.strictEqual(comp.state.$validation.isValid, false);
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.email), ['Field is required']);

  // Simulate user typing invalid email
  inputEl.value = 'invalid-email';
  const inputEvent = new Event('input', { bubbles: true });
  inputEl.dispatchEvent(inputEvent);

  assert.strictEqual(comp.state.$validation.isValid, false);
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.email), ['Invalid email address']);

  // Simulate typing valid email
  inputEl.value = 'user@example.com';
  inputEl.dispatchEvent(new Event('input', { bubbles: true }));

  assert.strictEqual(comp.state.$validation.isValid, true);
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.email), []);

  comp.unmount();
  console.log('  ✅ Component data-ax-validate directive integration tests passed!');
}

function testCustomMessagesAndMultiFields() {
  console.log('🧪 Testing custom messages and multiple fields...');

  class MultiFieldForm extends AvenxComponent {
    constructor() {
      super(
        { username: '', bio: '' },
        {},
        {},
        `<div>
          <input name="username" data-ax-bind="username" data-ax-validate="required|min:4" data-ax-validate-messages='{"required": "Username required!", "min": "Too short!"}' />
          <textarea name="bio" data-ax-bind="bio" data-ax-validate="max:10"></textarea>
        </div>`
      );
    }
  }

  const container = document.createElement('div');
  document.body.appendChild(container);

  const comp = new MultiFieldForm();
  comp.__setMountTarget(container);
  comp.runUpdate();

  const userInput = container.querySelector('input[name="username"]');
  const bioInput = container.querySelector('textarea[name="bio"]');

  assert.strictEqual(comp.state.$validation.isValid, false);
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.username), ['Username required!']);

  userInput.value = 'abc';
  userInput.dispatchEvent(new Event('input', { bubbles: true }));

  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.username), ['Too short!']);

  userInput.value = 'alex';
  userInput.dispatchEvent(new Event('input', { bubbles: true }));
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.username), []);
  assert.strictEqual(comp.state.$validation.isValid, true);

  bioInput.value = '123456789012345';
  bioInput.dispatchEvent(new Event('input', { bubbles: true }));

  assert.strictEqual(comp.state.$validation.isValid, false);
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.bio), ['Maximum length/value is 10']);

  comp.unmount();
  console.log('  ✅ Custom messages and multiple fields test passed!');
}

function testNumberInputValidation() {
  console.log('🧪 Testing number input validation...');

  class ControlsForm extends AvenxComponent {
    constructor() {
      super(
        { age: null, pin: 1234, confirmPin: null },
        {},
        {},
        `<div>
          <input type="number" name="age" data-ax-bind="age" data-ax-validate="min:18|max:120" />
          <input type="number" name="confirmPin" data-ax-bind="confirmPin" data-ax-validate="same:pin" />
        </div>`
      );
    }
  }

  const container = document.createElement('div');
  document.body.appendChild(container);

  const comp = new ControlsForm();
  comp.__setMountTarget(container);
  comp.runUpdate();

  const age = container.querySelector('input[name="age"]');
  age.value = '25';
  age.dispatchEvent(new Event('input', { bubbles: true }));
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.age), []);

  age.value = '5';
  age.dispatchEvent(new Event('input', { bubbles: true }));
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.age), ['Minimum length/value is 18']);

  age.value = '150';
  age.dispatchEvent(new Event('input', { bubbles: true }));
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.age), ['Maximum length/value is 120']);

  const confirmPin = container.querySelector('input[name="confirmPin"]');
  confirmPin.value = '1234';
  confirmPin.dispatchEvent(new Event('input', { bubbles: true }));
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.confirmPin), []);

  comp.unmount();
  console.log('  ✅ Number input validation tests passed!');
}

// ---- Behavior tests via parseValidationRules and validateValue ----
function testRuleParsingAndValidation() {
  console.log('🧪 Testing rule parsing and validation...');

  // pattern with alternation - | inside () is not a splitter
  const rules1 = parseValidationRules('pattern:^(cat|dog)$');
  assert.strictEqual(rules1.length, 1);
  assert.strictEqual(rules1[0].name, 'pattern');
  assert.strictEqual(rules1[0].arg, '^(cat|dog)$');

  // required|pattern:^(a|b)$|max:5 parses as three rules
  const rules2 = parseValidationRules('required|pattern:^(a|b)$|max:5');
  assert.strictEqual(rules2.length, 3);
  assert.deepStrictEqual(rules2[0], { name: 'required', arg: null, customMsg: null });
  assert.deepStrictEqual(rules2[1], { name: 'pattern', arg: '^(a|b)$', customMsg: null });
  assert.deepStrictEqual(rules2[2], { name: 'max', arg: '5', customMsg: null });

  // | inside a character class like [|,;] stays in the pattern
  const rules3 = parseValidationRules('pattern:[|,;]');
  assert.strictEqual(rules3.length, 1);
  assert.deepStrictEqual(rules3[0], { name: 'pattern', arg: '[|,;]', customMsg: null });

  // Escaped pipe in inline message: one literal backslash before | in the string
  // (JS source 'A\\|B' => string value A\|B) means "escaped pipe", not a split.
  const rules4 = parseValidationRules('required:Choose A\\|B');
  assert.strictEqual(rules4.length, 1);
  assert.deepStrictEqual(rules4[0], { name: 'required', arg: null, customMsg: 'Choose A|B' });

  // Escaped pipe in message followed by another rule
  const rules4b = parseValidationRules('required:Choose A\\|B|min:2');
  assert.strictEqual(rules4b.length, 2);
  assert.deepStrictEqual(rules4b[0], { name: 'required', arg: null, customMsg: 'Choose A|B' });
  assert.deepStrictEqual(rules4b[1], { name: 'min', arg: '2', customMsg: null });

  // Double backslash before pipe in the string (JS source '\\\\|') is an escaped
  // backslash, so the pipe is a real top-level delimiter and the rule splits.
  const rules4c = parseValidationRules('required:Choose A\\\\|B');
  assert.strictEqual(rules4c.length, 2);
  assert.strictEqual(rules4c[0].name, 'required');
  assert.strictEqual(rules4c[1].name, 'b');

  // Rule strings without nested | parse unchanged
  const rules5 = parseValidationRules('min:8|max:20');
  assert.strictEqual(rules5.length, 2);
  assert.deepStrictEqual(rules5[0], { name: 'min', arg: '8', customMsg: null });
  assert.deepStrictEqual(rules5[1], { name: 'max', arg: '20', customMsg: null });

  // validateValue with pattern
  const context = { fieldName: 'email', customMessages: {} };
  assert.deepStrictEqual(
    validateValue('hello', [{ name: 'pattern', arg: '^hello$', customMsg: null }], context),
    []
  );
  assert.deepStrictEqual(
    validateValue('world', [{ name: 'pattern', arg: '^hello$', customMsg: null }], context),
    ['Field format is invalid']
  );

  // validateValue with regex
  assert.deepStrictEqual(
    validateValue('hello', [{ name: 'regex', arg: '^hello$', customMsg: null }], context),
    []
  );

  // pattern with | inside a character class: parses as one rule and validates
  const rulesCharClass = parseValidationRules('pattern:[|,;]');
  assert.strictEqual(rulesCharClass.length, 1);
  assert.deepStrictEqual(rulesCharClass[0], { name: 'pattern', arg: '[|,;]', customMsg: null });
  assert.deepStrictEqual(validateValue(',', rulesCharClass, { fieldName: 'sep', customMessages: {} }), []);
  assert.deepStrictEqual(validateValue('|', rulesCharClass, { fieldName: 'sep', customMessages: {} }), []);
  assert.deepStrictEqual(validateValue(';', rulesCharClass, { fieldName: 'sep', customMessages: {} }), []);
  assert.deepStrictEqual(validateValue('x', rulesCharClass, { fieldName: 'sep', customMessages: {} }), ['Field format is invalid']);

  // pattern with alternation via validateValue
  const rulesAlt = parseValidationRules('pattern:^(cat|dog)$');
  assert.deepStrictEqual(validateValue('cat', rulesAlt, { fieldName: 'pet', customMessages: {} }), []);
  assert.deepStrictEqual(validateValue('dog', rulesAlt, { fieldName: 'pet', customMessages: {} }), []);
  assert.deepStrictEqual(validateValue('bird', rulesAlt, { fieldName: 'pet', customMessages: {} }), ['Field format is invalid']);

  // Invalid regex: warns with rule name and field name, returns invalid
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const invalid = validateValue('abc', [{ name: 'pattern', arg: '[unclosed', customMsg: null }], { fieldName: 'zip', customMessages: {} });
    assert.deepStrictEqual(invalid, ['Field format is invalid']);
    assert.strictEqual(warnings.length, 1);
    assert.ok(warnings[0].includes('pattern'), `warning should include rule name: ${warnings[0]}`);
    assert.ok(warnings[0].includes('zip'), `warning should include field name: ${warnings[0]}`);
  } finally {
    console.warn = originalWarn;
  }

  // Pattern containing ( | ) inside a char class followed by another rule
  const rulesMixed = parseValidationRules('pattern:[(|)]|max:5');
  assert.strictEqual(rulesMixed.length, 2);
  assert.deepStrictEqual(rulesMixed[0], { name: 'pattern', arg: '[(|)]', customMsg: null });
  assert.deepStrictEqual(rulesMixed[1], { name: 'max', arg: '5', customMsg: null });

  // Regression: unescaped ( or [ in inline messages (non-pattern rules) should not
  // affect pipe splitting or bracket tracking
  const rulesReqMsg = parseValidationRules('required:Name (as on card|min:8');
  assert.strictEqual(rulesReqMsg.length, 2);
  assert.deepStrictEqual(rulesReqMsg[0], { name: 'required', arg: null, customMsg: 'Name (as on card' });
  assert.deepStrictEqual(rulesReqMsg[1], { name: 'min', arg: '8', customMsg: null });

  const rulesPickMsg = parseValidationRules('required:Pick one :(|min:8');
  assert.strictEqual(rulesPickMsg.length, 2);
  assert.deepStrictEqual(rulesPickMsg[0], { name: 'required', arg: null, customMsg: 'Pick one :(' });
  assert.deepStrictEqual(rulesPickMsg[1], { name: 'min', arg: '8', customMsg: null });

  const rulesBracketMsg = parseValidationRules('required:Item [1|min:8');
  assert.strictEqual(rulesBracketMsg.length, 2);
  assert.deepStrictEqual(rulesBracketMsg[0], { name: 'required', arg: null, customMsg: 'Item [1' });
  assert.deepStrictEqual(rulesBracketMsg[1], { name: 'min', arg: '8', customMsg: null });

  // Verify validateValue works with the regression rules
  const ctx = { fieldName: 'test', customMessages: {} };
  assert.deepStrictEqual(validateValue('abc', rulesReqMsg, ctx), ['Minimum length/value is 8']);
  assert.deepStrictEqual(validateValue('abc', rulesPickMsg, ctx), ['Minimum length/value is 8']);
  assert.deepStrictEqual(validateValue('abc', rulesBracketMsg, ctx), ['Minimum length/value is 8']);

  console.log('  ✅ Rule parsing and validation tests passed!');
}

function testRadioGroupAndMultiSelectValidation() {
  console.log('🧪 Testing radio group and <select multiple> validation...');

  class ChoiceComponent extends AvenxComponent {
    constructor() {
      super(
        { plan: '', tags: [], singleChoice: '', agree: false },
        {},
        {},
        `<div>
          <form id="form-a">
            <input id="plan-free" type="radio" name="plan" value="free"
              data-ax-bind="plan" data-ax-validate="required" />
            <input id="plan-pro" type="radio" name="plan" value="pro"
              data-ax-bind="plan" />

            <select id="tags" multiple name="tags"
              data-ax-bind="tags" data-ax-validate="required|min:2|max:3">
              <option value="news">News</option>
              <option value="jobs">Jobs</option>
              <option value="tech">Tech</option>
              <option value="art">Art</option>
            </select>

            <select id="single" name="singleChoice"
              data-ax-bind="singleChoice" data-ax-validate="required">
              <option value="">Choose...</option>
              <option value="a">A</option>
            </select>

            <input id="agree" type="checkbox" name="agree"
              data-ax-bind="agree" data-ax-validate="required" />
          </form>

          <form id="form-b">
            <input id="other-plan-free" type="radio" name="plan" value="free" checked />
          </form>
        </div>`
      );
    }
  }

  const container = document.createElement('div');
  document.body.appendChild(container);

  const comp = new ChoiceComponent();
  comp.__setMountTarget(container);
  comp.runUpdate();

  // Before interaction: form-b's checked radio named "plan" must NOT satisfy form-a's group
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.plan), ['Field is required']);
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.tags), [
    'Field is required',
    'Minimum length/value is 2',
  ]);
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.singleChoice), ['Field is required']);
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.agree), ['Field is required']);

  // Picking the second radio (which itself does not carry data-ax-validate) validates the group
  const proRadio = container.querySelector('#plan-pro');
  proRadio.checked = true;
  proRadio.dispatchEvent(new Event('change', { bubbles: true }));
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.plan), []);

  // Multi-select: 1 selected option ("news" has 4 chars, but only 1 item -> min:2 must fail)
  const tagsSelect = container.querySelector('#tags');
  tagsSelect.options[0].selected = true;
  tagsSelect.dispatchEvent(new Event('change', { bubbles: true }));
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.tags), ['Minimum length/value is 2']);

  // Multi-select: 2 selected options -> valid
  tagsSelect.options[1].selected = true;
  tagsSelect.dispatchEvent(new Event('change', { bubbles: true }));
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.tags), []);

  // Multi-select: 4 selected options -> max:3 fails
  tagsSelect.options[2].selected = true;
  tagsSelect.options[3].selected = true;
  tagsSelect.dispatchEvent(new Event('change', { bubbles: true }));
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.tags), ['Maximum length/value is 3']);

  // Single select and checkbox continue working as before
  const singleSelect = container.querySelector('#single');
  singleSelect.value = 'a';
  singleSelect.dispatchEvent(new Event('change', { bubbles: true }));
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.singleChoice), []);

  const agreeCheckbox = container.querySelector('#agree');
  agreeCheckbox.checked = true;
  agreeCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.agree), []);

  document.body.removeChild(container);
  console.log('  ✅ Radio group and <select multiple> validation tests passed!');
}

async function testCheckableControlsSurviveTheClickSequence() {
  console.log('🧪 Testing a checkbox and a radio toggled by a real click...');

  class TermsComponent extends AvenxComponent {
    constructor() {
      super(
        { agree: false, plan: '' },
        {},
        {},
        `<div>
          <input id="agree" type="checkbox" name="agree" data-ax-bind="agree" data-ax-validate="required" />
          <span id="agree-error">{{ state.$validation?.errors?.agree?.[0] }}</span>
          <input id="plan-free" type="radio" name="plan" value="free" data-ax-bind="plan" data-ax-validate="required" />
          <input id="plan-pro" type="radio" name="plan" value="pro" data-ax-bind="plan" />
          <span id="plan-error">{{ state.$validation?.errors?.plan?.[0] }}</span>
        </div>`
      );
    }
  }

  const container = document.createElement('div');
  document.body.appendChild(container);

  const comp = new TermsComponent();
  comp.__setMountTarget(container);
  comp.runUpdate();

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  // A browser toggles the control first, then fires click, input and change as
  // separate dispatches, with a microtask checkpoint after each.
  const userToggle = async (control) => {
    control.checked = !control.checked;
    for (const type of ['click', 'input', 'change']) {
      control.dispatchEvent(new Event(type, { bubbles: true }));
      await flush();
    }
  };

  // Let the render from the first validation pass finish.
  await flush();

  const agree = container.querySelector('#agree');
  await userToggle(agree);
  assert.strictEqual(agree.checked, true);
  assert.strictEqual(comp.state.agree, true);
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.agree), []);

  await userToggle(agree);
  assert.strictEqual(agree.checked, false);
  assert.strictEqual(comp.state.agree, false);
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.agree), ['Field is required']);

  const pro = container.querySelector('#plan-pro');
  await userToggle(pro);
  assert.strictEqual(pro.checked, true);
  assert.strictEqual(comp.state.plan, 'pro');
  assert.deepStrictEqual(Array.from(comp.state.$validation.errors.plan), []);

  document.body.removeChild(container);
  console.log('  ✅ Checkbox and radio click sequence tests passed!');
}

(async () => {
  try {
    testRuleParsingAndValidation();
    testRuleParsing();
    testRuleValidation();
    testUrlRule();
    testMinMaxInNumberField();
    testValidationStateUpdate();
    testComponentValidationDirective();
    testCustomMessagesAndMultiFields();
    testNumberInputValidation();
    testRadioGroupAndMultiSelectValidation();
    await testCheckableControlsSurviveTheClickSequence();
    console.log('🎉 All declarative validation tests passed successfully!');
    process.exit(0);
  } catch (error) {
    console.error('❌ Declarative validation tests failed!');
    console.error(error);
    process.exit(1);
  }
})();
