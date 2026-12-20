import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../helpers/register-happy-dom.js';
import { loadComponent } from '../../lib/core/tooling/loadComponent.js';
import { mountTestComponent } from '../../lib/core/testing.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-validation-lifecycle-'));
let wrapper;
try {
  const file = path.join(root, 'form.component.js');
  fs.writeFileSync(file, `<state rows='[{"id":1},{"id":2}]' />
<form>
  <@for item="row" in="rows" key="row.id">
    <input aria-label="Guest" name="guest{{ row.id }}" data-ax-validate="required" />
  </@for>
  <p>{{ state.$validation?.isValid }}</p>
</form>`);
  wrapper = await mountTestComponent(loadComponent(file));
  const { instance, element } = wrapper;
  const { state } = instance;
  const validation = state.$validation;
  const second = element.querySelector('[name="guest2"]');
  second.value = 'Ada';
  second.dispatchEvent(new Event('input', { bubbles: true }));
  await instance.$nextTick();
  assert.equal(validation.fields.guest1.isValid, false);
  assert.equal(validation.fields.guest2.isValid, true);

  state.rows = [{ id: 2 }];
  await instance.$nextTick();
  assert.equal(element.querySelectorAll('input').length, 1);
  assert.ok(!('guest1' in validation.errors));
  assert.ok(!('guest1' in validation.fields));
  assert.equal(validation.isValid, true);
  assert.equal(element.querySelector('p').textContent, 'true');

  const retained = validation.fields.guest2;
  wrapper.update();
  await instance.$nextTick();
  assert.equal(validation.fields.guest2, retained);
  state.rows = [{ id: 1 }, { id: 2 }];
  await instance.$nextTick();
  assert.equal(validation.fields.guest1.isValid, false);
  assert.equal(validation.isValid, false);

  const external = document.createElement('input');
  external.name = 'external';
  external.setAttribute('data-ax-validate', 'required');
  instance.$validateElement(external);
  state.rows = [];
  await instance.$nextTick();
  assert.deepEqual(Object.keys(validation.fields), ['external']);
  assert.equal(validation.isValid, false);
  wrapper.unmount();

  const disabledFile = path.join(root, 'disabled.component.js');
  fs.writeFileSync(disabledFile, `<state locked="true" />
<form>
  <input name="company" aria-label="Company" disabled="{{ locked }}" data-ax-validate="required" />
</form>`);
  wrapper = await mountTestComponent(loadComponent(disabledFile));
  const company = wrapper.element.querySelector('input');
  const form = wrapper.instance;
  assert.equal(company.disabled, true);
  assert.equal(form.state.$validation.isValid, true);
  assert.ok(!('company' in form.state.$validation.fields));

  form.state.locked = false;
  await form.$nextTick();
  assert.equal(company.disabled, false);
  assert.equal(form.state.$validation.isValid, false);
  form.state.locked = true;
  await form.$nextTick();
  assert.ok(!('company' in form.state.$validation.fields));
  assert.ok(!('company' in form.state.$validation.errors));
  assert.equal(form.state.$validation.isValid, true);
  wrapper.unmount();

  // A field whose own error disables it must not stop unrelated renders.
  const cyclicFile = path.join(root, 'cyclic.component.js');
  fs.writeFileSync(cyclicFile, `<state name="" address="" n="0" />
<action name="tick"> state.n = state.n + 1; </action>
<form>
  <label>Name <input name="name" data-ax-bind="name" data-ax-validate="required" /></label>
  <label>Address <input name="address" data-ax-bind="address" disabled="{{ !state.$validation?.isValid }}" data-ax-validate="required" /></label>
  <button type="button" @click="tick()">{{ n }}</button>
</form>`);
  wrapper = await mountTestComponent(loadComponent(cyclicFile));
  const cyclic = wrapper.instance;
  const name = wrapper.element.querySelector('[name="name"]');
  name.value = 'Ada';
  name.dispatchEvent(new Event('input', { bubbles: true }));
  await cyclic.$nextTick();
  assert.equal(cyclic.state.$validation.isValid, false);
  const counter = wrapper.element.querySelector('button');
  counter.click();
  await cyclic.$nextTick();
  assert.equal(counter.textContent, '1');
  cyclic.state.address = 'Main Street';
  await cyclic.$nextTick();
  assert.equal(cyclic.state.$validation.isValid, true);
  assert.equal(wrapper.element.querySelector('[name="address"]').disabled, false);
} finally {
  wrapper?.unmount();
  fs.rmSync(root, { recursive: true, force: true });
}
