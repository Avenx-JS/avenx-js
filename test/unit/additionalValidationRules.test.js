import assert from 'node:assert/strict';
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

testAdditionalValidationRules();
