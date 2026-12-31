import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../helpers/register-happy-dom.js';
import { compileComponent } from '../../benches/support/compileFixture.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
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
  wrapper.unmount();

  const waitTask = () => new Promise((resolve) => setTimeout(resolve, 0));
  const fireEvent = async (el, type) => {
    el.dispatchEvent(new Event(type, { bubbles: type !== 'blur', cancelable: true }));
    await waitTask();
  };
  let seq = 0;
  const mountInteraction = async (source, compiled, register = () => {}) => {
    const ComponentClass = compileComponent(source, `ValidationInteraction${seq++}`);
    assert.ok(ComponentClass.__axProgram, 'the fixture must compile');
    if (!compiled) delete ComponentClass.__axProgram;
    const host = document.createElement('div');
    host.id = `validation-interaction-${seq}`;
    document.body.appendChild(host);
    const app = new AvenxApp({ target: `#${host.id}` });
    register(app);
    const component = new ComponentClass({}, {});
    component.$app = app;
    component.mount(host);
    await waitTask();
    assert.equal(component.$compiled, compiled);
    return {
      host,
      component,
      find: (selector) => host.querySelector(selector),
      unmount() {
        component.unmount();
        host.remove();
      },
    };
  };

  for (const compiled of [true, false]) {
    // 1. Every control type: touched timing, dirty baseline, restoring initial value, rollups.
    const controls = await mountInteraction(
      `<state text="" email="" password="" age="10" bio="" agree="false" plan="" role="user" tags='["a"]' />
<form>
  <input type="text" name="text" data-ax-bind="text" data-ax-validate="required" />
  <input type="email" name="email" data-ax-bind="email" data-ax-validate="required|email" />
  <input type="password" name="password" data-ax-bind="password" data-ax-validate="required|min:6" />
  <input type="number" name="age" data-ax-bind="age" data-ax-validate="min:1" />
  <textarea name="bio" data-ax-bind="bio" data-ax-validate="max:20"></textarea>
  <input type="file" name="avatar" data-ax-validate="required" />
  <input type="checkbox" name="agree" data-ax-bind="agree" data-ax-validate="required" />
  <input type="radio" name="plan" value="free" data-ax-bind="plan" data-ax-validate="required" />
  <input type="radio" name="plan" value="pro" data-ax-bind="plan" />
  <select name="role" data-ax-bind="role" data-ax-validate="required">
    <option value="user">User</option>
    <option value="admin">Admin</option>
  </select>
  <select multiple name="tags" data-ax-bind="tags" data-ax-validate="required">
    <option value="a">A</option>
    <option value="b">B</option>
  </select>
</form>`,
      compiled,
    );
    const v = () => controls.component.state.$validation;
    assert.equal(v().touched, false);
    assert.equal(v().dirty, false);
    assert.equal(v().submitted, false);
    for (const key of ['text', 'email', 'password', 'age', 'bio', 'avatar', 'agree', 'plan', 'role', 'tags']) {
      assert.equal(v().fields[key].touched, false, `${key} starts untouched`);
      assert.equal(v().fields[key].dirty, false, `${key} starts clean`);
    }

    // Text-like controls: input/change sets dirty only; blur sets touched.
    for (const [name, next, restore] of [
      ['text', 'Ada', ''],
      ['email', 'ada@example.com', ''],
      ['password', 'secret123', ''],
      ['age', '25', '10'],
      ['bio', 'Hello', ''],
    ]) {
      const el = controls.find(`[name="${name}"]`);
      el.value = next;
      await fireEvent(el, 'input');
      await fireEvent(el, 'change');
      assert.equal(v().fields[name].dirty, true, `${name} dirty after input`);
      assert.equal(v().fields[name].touched, false, `${name} stays untouched before blur`);
      await fireEvent(el, 'blur');
      assert.equal(v().fields[name].touched, true, `${name} touched on blur`);
      el.value = restore;
      await fireEvent(el, 'input');
      assert.equal(v().fields[name].dirty, false, `${name} clean after restoring initial value`);
      assert.equal(v().fields[name].touched, true, `${name} stays touched after restore`);
    }

    // File input: change marks dirty only; blur marks touched.
    const avatar = controls.find('[name="avatar"]');
    const picked = new window.File(['x'], 'a.png', { lastModified: 1 });
    Object.defineProperty(avatar, 'files', { configurable: true, value: [picked] });
    await fireEvent(avatar, 'change');
    assert.equal(v().fields.avatar.dirty, true);
    assert.equal(v().fields.avatar.touched, false);
    await fireEvent(avatar, 'blur');
    assert.equal(v().fields.avatar.touched, true);
    Object.defineProperty(avatar, 'files', { configurable: true, value: [] });
    await fireEvent(avatar, 'change');
    assert.equal(v().fields.avatar.dirty, false);

    // Checkbox: blur alone does not touch; change marks touched & dirty.
    const agree = controls.find('[name="agree"]');
    await fireEvent(agree, 'blur');
    assert.equal(v().fields.agree.touched, false);
    agree.checked = true;
    await fireEvent(agree, 'change');
    assert.equal(v().fields.agree.touched, true);
    assert.equal(v().fields.agree.dirty, true);
    agree.checked = false;
    await fireEvent(agree, 'change');
    assert.equal(v().fields.agree.dirty, false);

    // Radio group (change on unvalidated peer marks group touched & dirty).
    const planFree = controls.find('[name="plan"][value="free"]');
    const planPro = controls.find('[name="plan"][value="pro"]');
    await fireEvent(planFree, 'blur');
    assert.equal(v().fields.plan.touched, false);
    planPro.checked = true;
    await fireEvent(planPro, 'change');
    assert.equal(v().fields.plan.touched, true);
    assert.equal(v().fields.plan.dirty, true);

    // Single select: blur does not touch; change marks touched & dirty.
    const role = controls.find('[name="role"]');
    await fireEvent(role, 'blur');
    assert.equal(v().fields.role.touched, false);
    role.value = 'admin';
    await fireEvent(role, 'change');
    assert.equal(v().fields.role.touched, true);
    assert.equal(v().fields.role.dirty, true);
    role.value = 'user';
    await fireEvent(role, 'change');
    assert.equal(v().fields.role.dirty, false);

    // Multiple select: blur does not touch; change marks touched & dirty.
    const tags = controls.find('[name="tags"]');
    await fireEvent(tags, 'blur');
    assert.equal(v().fields.tags.touched, false);
    for (const option of tags.options) option.selected = true;
    Object.defineProperty(tags, 'selectedOptions', { configurable: true, value: [...tags.options] });
    await fireEvent(tags, 'change');
    assert.equal(v().fields.tags.touched, true);
    assert.equal(v().fields.tags.dirty, true);
    tags.options[1].selected = false;
    Object.defineProperty(tags, 'selectedOptions', { configurable: true, value: [tags.options[0]] });
    await fireEvent(tags, 'change');
    assert.equal(v().fields.tags.dirty, false);

    // Form-level rollups reflect touched/dirty and $validate() marks submitted.
    assert.equal(v().touched, true);
    assert.equal(v().dirty, true);
    assert.equal(v().submitted, false);
    assert.equal(await controls.component.$validate(), false);
    assert.equal(v().submitted, true);

    // $resetValidation() clears all three and re-baselines to current values.
    controls.component.$resetValidation();
    assert.equal(v().touched, false);
    assert.equal(v().dirty, false);
    assert.equal(v().submitted, false);
    assert.equal(v().fields.plan.touched, false);
    assert.equal(v().fields.plan.dirty, false);
    planPro.checked = false;
    await fireEvent(planPro, 'change');
    assert.equal(v().fields.plan.dirty, true, 'dirty compares against re-baselined value');

    // Native form.reset() clears all three.
    await controls.component.$validate();
    assert.equal(v().submitted, true);
    controls.find('form').reset();
    for (let i = 0; i < 4; i++) await waitTask();
    assert.equal(v().touched, false);
    assert.equal(v().dirty, false);
    assert.equal(v().submitted, false);
    controls.unmount();

    // 2. Asynchronously populated form re-baselining.
    const asyncForm = await mountInteraction(
      `<state email="" />
<form>
  <input type="email" name="email" data-ax-bind="email" data-ax-validate="required|email" />
</form>`,
      compiled,
    );
    assert.equal(asyncForm.component.state.$validation.dirty, false);
    asyncForm.component.state.email = 'loaded@example.com';
    await asyncForm.component.$nextTick();
    assert.equal(asyncForm.component.state.$validation.fields.email.dirty, true);
    asyncForm.component.$resetValidation();
    assert.equal(asyncForm.component.state.$validation.fields.email.dirty, false);
    assert.equal(asyncForm.component.state.$validation.dirty, false);
    const loadedInput = asyncForm.find('[name="email"]');
    loadedInput.value = 'changed@example.com';
    await fireEvent(loadedInput, 'input');
    assert.equal(asyncForm.component.state.$validation.fields.email.dirty, true);
    loadedInput.value = 'loaded@example.com';
    await fireEvent(loadedInput, 'input');
    assert.equal(asyncForm.component.state.$validation.fields.email.dirty, false);
    asyncForm.unmount();

    // 3. Field removal rolls back form-level touched/dirty.
    const dynamic = await mountInteraction(
      `<state rows='[{"id":1}]' />
<form>
  <@for item="row" in="rows" key="row.id">
    <input name="note{{ row.id }}" data-ax-validate="required" />
  </@for>
</form>`,
      compiled,
    );
    const note = dynamic.find('[name="note1"]');
    note.value = 'draft';
    await fireEvent(note, 'input');
    await fireEvent(note, 'blur');
    assert.equal(dynamic.component.state.$validation.touched, true);
    assert.equal(dynamic.component.state.$validation.dirty, true);
    dynamic.component.state.rows = [];
    await dynamic.component.$nextTick();
    assert.equal(dynamic.component.state.$validation.touched, false);
    assert.equal(dynamic.component.state.$validation.dirty, false);
    dynamic.component.state.rows = [{ id: 1 }];
    await dynamic.component.$nextTick();
    assert.equal(dynamic.component.state.$validation.fields.note1.touched, false);
    assert.equal(dynamic.component.state.$validation.fields.note1.dirty, false);
    dynamic.unmount();

    // 4. Pending async rule stays hidden while touched is false (and form unsubmitted).
    const calls = [];
    const asyncPending = await mountInteraction(
      `<state username="" />
<form>
  <input name="username" data-ax-bind="username" data-ax-validate="required|unique" />
  <span id="status">{{ state.$validation?.fields?.username?.pending ? 'checking' : '' }}</span>
</form>`,
      compiled,
      (app) => app.validationRule('unique', () => new Promise((resolve) => calls.push(resolve)), { async: true }),
    );
    const username = asyncPending.find('[name="username"]');
    username.value = 'ada';
    await fireEvent(username, 'input');
    await fireEvent(username, 'change');
    assert.equal(calls.length, 1, 'async rule started on change');
    assert.equal(asyncPending.component.state.$validation.fields.username.touched, false);
    assert.equal(asyncPending.component.state.$validation.fields.username.pending, false,
      'pending must stay hidden while touched is false and form is unsubmitted');
    assert.equal(asyncPending.find('#status').textContent, '');
    assert.equal(asyncPending.component.state.$validation.isValid, false);
    await fireEvent(username, 'blur');
    assert.equal(asyncPending.component.state.$validation.fields.username.touched, true);
    assert.equal(asyncPending.component.state.$validation.fields.username.pending, true);
    assert.equal(asyncPending.find('#status').textContent, 'checking');
    calls[0](true);
    await waitTask();
    assert.equal(asyncPending.component.state.$validation.fields.username.pending, false);
    assert.equal(asyncPending.component.state.$validation.isValid, true);
    asyncPending.unmount();
  }
} finally {
  wrapper?.unmount();
  fs.rmSync(root, { recursive: true, force: true });
}
