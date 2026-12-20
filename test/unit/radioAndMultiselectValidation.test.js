import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../helpers/register-happy-dom.js';
import { loadComponent } from '../../lib/core/tooling/loadComponent.js';
import { mountTestComponent } from '../../lib/core/testing.js';
import { validateElement } from '../../lib/core/runtime/component/formValidation.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-radio-multiselect-validation-'));
let wrapper;
try {
  const file = path.join(root, 'form.component.js');
  fs.writeFileSync(file, `<state plan="" tags='[]' ship="" />
<form>
  <input type="radio" name="plan" aria-label="Free" value="free"
    data-ax-bind="plan" data-ax-validate="required" />
  <input type="radio" name="plan" aria-label="Pro" value="pro"
    data-ax-bind="plan" data-ax-validate="required" />
  <input type="radio" name="ship" aria-label="Post" value="post"
    data-ax-bind="ship" data-ax-validate="required" />
  <input type="radio" name="ship" aria-label="Courier" value="courier" />
  <select multiple name="tags" aria-label="Topics"
    data-ax-bind="tags" data-ax-validate="min:2">
    <option value="news">News</option>
    <option value="jobs">Jobs</option>
  </select>
</form>`);
  wrapper = await mountTestComponent(loadComponent(file));
  const { $validation } = wrapper.instance.state;
  const radios = wrapper.element.querySelectorAll('input[type="radio"]');
  const select = wrapper.element.querySelector('select');

  // Nothing chosen yet: the required radio group and the min:2 multiple select are invalid.
  assert.deepEqual(Array.from($validation.errors.plan), ['Field is required']);
  assert.deepEqual(Array.from($validation.errors.tags), ['Minimum length/value is 2']);

  // Only the first button of the "ship" group carries the rule. Choosing the second
  // button, which has none, must still clear the required error.
  assert.deepEqual(Array.from($validation.errors.ship), ['Field is required']);
  radios[3].checked = true;
  radios[3].dispatchEvent(new Event('change', { bubbles: true }));
  await wrapper.instance.$nextTick();
  assert.deepEqual(Array.from(wrapper.instance.state.$validation.errors.ship), []);

  // Choosing a radio button satisfies required.
  radios[1].checked = true;
  radios[1].dispatchEvent(new Event('change', { bubbles: true }));
  await wrapper.instance.$nextTick();
  assert.deepEqual(Array.from(wrapper.instance.state.$validation.errors.plan), []);

  // A user selection on the multiple select re-runs validation, with no state change.
  select.options[0].selected = true;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await wrapper.instance.$nextTick();
  assert.deepEqual(Array.from(wrapper.instance.state.$validation.errors.tags), ['Minimum length/value is 2']);
  select.options[1].selected = true;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await wrapper.instance.$nextTick();
  assert.deepEqual(Array.from(wrapper.instance.state.$validation.errors.tags), []);

  // One selected option is still below min:2; two options pass when driven by state.
  wrapper.instance.state.tags = ['news'];
  await wrapper.instance.$nextTick();
  assert.equal(select.options[0].selected, true);
  assert.deepEqual(Array.from(wrapper.instance.state.$validation.errors.tags), ['Minimum length/value is 2']);
  wrapper.instance.state.tags = ['news', 'jobs'];
  await wrapper.instance.$nextTick();
  assert.deepEqual(Array.from(wrapper.instance.state.$validation.errors.tags), []);
} finally {
  wrapper?.unmount();
  fs.rmSync(root, { recursive: true, force: true });
}

// Radio groups are scoped to their form: a checked button in one form does not satisfy
// a same-named group in another form.
const ownerDocument = globalThis.document;
ownerDocument.body.innerHTML = `
  <form id="a">
    <input type="radio" name="plan" value="free" checked />
  </form>
  <form id="b">
    <input type="radio" name="plan" value="pro" />
  </form>
  <select id="multi" multiple>
    <option value="news" selected>News</option>
    <option value="jobs">Jobs</option>
  </select>`;
try {
  const state = { $validation: { errors: {} } };
  const formA = ownerDocument.querySelector('#a input');
  const formB = ownerDocument.querySelector('#b input');
  formA.setAttribute('data-ax-validate', 'required');
  formB.setAttribute('data-ax-validate', 'required');
  assert.deepEqual(validateElement(formA, state), []);
  assert.deepEqual(validateElement(formB, state), ['Field is required']);

  // The value that reaches the rules is the array of selected options, not the first one.
  const multi = ownerDocument.querySelector('#multi');
  multi.setAttribute('data-ax-validate', 'min:2');
  assert.deepEqual(validateElement(multi, state), ['Minimum length/value is 2']);
  multi.options[1].selected = true;
  assert.deepEqual(validateElement(multi, state), []);
} finally {
  ownerDocument.body.innerHTML = '';
}
