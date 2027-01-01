/**
 * @file Asynchronous `data-ax-validate` rules on both render paths (#2586).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../helpers/register-happy-dom.js';
import { compileComponent } from '../../benches/support/compileFixture.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { loadComponent } from '../../lib/core/tooling/loadComponent.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';

let seq = 0;
const warnings = [];
logger.configure({ transports: [(level, formatted) => warnings.push(String(formatted[0]))] });
const unhandled = [];
process.on('unhandledRejection', (error) => unhandled.push(error));

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * A rule whose answers the test gives by hand.
 * @returns {{rule: Function, calls: Array<object>}} The rule and its calls.
 */
function manualRule() {
  const calls = [];
  const rule = (value, arg, { field, signal }) =>
    new Promise((resolve, reject) => calls.push({ value, arg, field, signal, resolve, reject }));
  return { rule, calls };
}

/**
 * Mounts a component in an application.
 * @param {string} source - Component source.
 * @param {boolean} compiled - Render with the compiled program, or with the string renderer.
 * @param {function(AvenxApp): void} register - Registers rules.
 * @returns {Promise<object>} Handles for the test.
 */
async function mount(source, compiled, register) {
  const ComponentClass = compileComponent(source, `AsyncValidation${seq++}`);
  assert.ok(ComponentClass.__axProgram, 'the fixture must compile');
  if (!compiled) delete ComponentClass.__axProgram;
  const host = document.createElement('div');
  host.id = `async-validation-${seq}`;
  document.body.appendChild(host);
  const app = new AvenxApp({ target: `#${host.id}` });
  register(app);
  const component = new ComponentClass({}, {});
  component.$app = app;
  component.mount(host);
  await tick();
  assert.equal(component.$compiled, compiled);
  return {
    app,
    host,
    component,
    find: (selector) => host.querySelector(selector),
    field: (name = 'username') => component.state.$validation.fields[name],
    valid: () => component.state.$validation.isValid,
    unmount() {
      component.unmount();
      host.remove();
    },
  };
}

/**
 * @param {Element} el - The control.
 * @param {string} type - Event type.
 * @returns {Promise<void>} After the resulting updates.
 */
async function fire(el, type) {
  el.dispatchEvent(new Event(type, { bubbles: type !== 'blur', cancelable: true }));
  await tick();
}

/**
 * @param {Element} el - The control.
 * @param {string} value - What is typed.
 * @returns {Promise<void>} After the resulting updates.
 */
async function type(el, value) {
  el.value = value;
  await fire(el, 'input');
}

const FORM = `<state username="" n="0" seen="" />
<action name="submit">seen = JSON.stringify(state.$validation.fields.username);</action>
<form @submit.prevent="submit()">
  <input name="username" aria-label="Name" data-ax-bind="username" data-ax-validate="required|minLength:3|unique:users" />
  <i>{{ n }}</i>
  <p>{{ state.$validation?.fields?.username?.pending ? 'checking' : state.$validation?.fields?.username?.error || state.$validation?.errors?.username?.[0] || '' }}</p>
</form>`;

/**
 * Typing, triggers, verdicts and the memory of checked values.
 * @param {boolean} compiled - Render path.
 */
async function testTriggersAndVerdicts(compiled) {
  const { rule, calls } = manualRule();
  const form = await mount(FORM, compiled, (app) => app.validationRule('unique', rule, { async: true }));
  const input = form.find('input');
  const text = () => form.find('p').textContent;

  await fire(input, 'blur');
  await type(input, 'ab');
  await fire(input, 'change');
  await fire(input, 'blur');
  assert.equal(calls.length, 0, 'no request while an earlier rule fails');
  assert.equal(text(), 'Must be at least 3 characters long');

  await type(input, 'ada');
  assert.equal(calls.length, 0, 'typing alone sends nothing');
  assert.equal(form.valid(), false, 'an unchecked value is not valid');
  assert.deepEqual(JSON.parse(JSON.stringify(form.field())), {
    isValid: false,
    errors: [],
    touched: true,
    dirty: true,
    pending: false,
    error: null,
  });

  await fire(input, 'change');
  await fire(input, 'blur');
  assert.equal(calls.length, 1, 'change followed by blur is one check');
  assert.deepEqual([calls[0].value, calls[0].arg, calls[0].field], ['ada', 'users', 'username']);
  assert.equal(form.field().pending, true);
  assert.equal(form.valid(), false, 'pending is not submittable');
  assert.equal(text(), 'checking');

  calls[0].resolve(true);
  await tick();
  assert.equal(form.valid(), true);
  assert.equal(form.field().pending, false);
  assert.equal(text(), '');

  form.component.state.n = 1;
  await tick();
  await fire(input, 'blur');
  assert.equal(calls.length, 1, 'a checked value is not checked again');

  input.value = 'bob';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  assert.equal(form.valid(), false, 'an edit makes the verdict stale at once');
  await fire(input, 'blur');
  calls[1].resolve('That name is taken.');
  await tick();
  assert.deepEqual([...form.component.state.$validation.errors.username], ['That name is taken.']);
  assert.equal(form.field().isValid, false);
  assert.equal(form.field().error, null);
  assert.equal(text(), 'That name is taken.');

  await type(input, 'ada');
  assert.equal(form.valid(), true, 'the verdict for an earlier value is remembered');
  await fire(input, 'blur');
  assert.equal(calls.length, 2);

  form.component.state.username = 'cyd';
  await tick();
  assert.equal(form.valid(), false, 'a programmatic change makes the verdict stale');
  form.unmount();
}

/**
 * Late, superseded and abandoned answers.
 * @param {boolean} compiled - Render path.
 */
async function testRaces(compiled) {
  const { rule, calls } = manualRule();
  const form = await mount(FORM, compiled, (app) => app.validationRule('unique', rule, { async: true }));
  const input = form.find('input');
  const commit = async (value) => {
    await type(input, value);
    await fire(input, 'blur');
  };

  // A, then B, with A answering last.
  await commit('aaa');
  await commit('bbb');
  assert.equal(calls[0].signal.aborted, true, 'the superseded request can be cancelled');
  calls[1].resolve(true);
  await tick();
  calls[0].resolve('taken');
  await tick();
  assert.equal(form.valid(), true, 'the earlier answer must not overwrite the later one');
  assert.deepEqual([...form.field().errors], []);

  // A, B, and A again: the first answer to A was abandoned.
  await commit('ccc');
  await commit('ddd');
  await commit('ccc');
  assert.equal(calls.length, 5);
  calls[2].resolve('stale');
  calls[3].resolve(true);
  await tick();
  assert.equal(form.field().pending, true);
  calls[4].resolve('fresh');
  await tick();
  assert.deepEqual([...form.field().errors], ['fresh']);

  // Synchronously invalid while the request runs.
  await commit('eee');
  await type(input, 'e');
  assert.equal(calls[5].signal.aborted, true);
  assert.equal(form.field().pending, false);
  calls[5].resolve(true);
  await tick();
  assert.deepEqual([...form.field().errors], ['Must be at least 3 characters long']);

  // Reset.
  await commit('fff');
  form.find('form').reset();
  for (let i = 0; i < 4; i++) await tick();
  assert.equal(calls[6].signal.aborted, true);
  calls[6].resolve(true);
  await tick();
  assert.equal(form.valid(), false);
  assert.deepEqual([...form.field().errors], ['Field is required']);

  // State written by the application while the request runs.
  await commit('ggg');
  form.component.state.username = 'hhh';
  await tick();
  calls[7].resolve(true);
  await tick();
  assert.equal(form.valid(), false);
  assert.equal(form.field().pending, false);

  // Unmount.
  await commit('iii');
  const { state } = form.component;
  form.unmount();
  assert.equal(calls[8].signal.aborted, true);
  const before = JSON.stringify(state.$validation);
  calls[8].reject(new Error('late'));
  await tick();
  assert.equal(JSON.stringify(state.$validation), before);
}

/**
 * A rule that breaks, and trying again.
 * @param {boolean} compiled - Render path.
 */
async function testFailure(compiled) {
  const { rule, calls } = manualRule();
  const form = await mount(FORM, compiled, (app) => app.validationRule('unique', rule, { async: true }));
  const input = form.find('input');
  warnings.length = 0;
  await type(input, 'ada');
  await fire(input, 'blur');
  calls[0].reject(new Error('offline'));
  await tick();
  assert.equal(form.field().error, 'offline');
  assert.deepEqual([...form.field().errors], [], 'a failed request is not a failed validation');
  assert.equal(form.field().pending, false);
  assert.equal(form.valid(), false);
  assert.equal(form.find('p').textContent, 'offline');
  assert.equal(warnings.filter((entry) => entry.includes('AVX_R45') && entry.includes('unique')).length, 1);

  form.component.state.n = 5;
  await tick();
  assert.equal(calls.length, 1, 'a render does not retry');
  await fire(input, 'blur');
  assert.equal(calls.length, 2, 'the user can retry the same value');
  assert.equal(form.field().error, null);
  calls[1].resolve(undefined);
  await tick();
  assert.match(form.field().error, /received undefined/, 'a missing return is not a pass');

  const retried = form.component.$validate();
  await tick();
  calls[2].resolve(false);
  assert.equal(await retried, false);
  assert.deepEqual([...form.field().errors], ['Invalid value']);
  assert.equal(form.field().error, null);
  form.unmount();
}

/**
 * Submitting, and waiting for the answer.
 * @param {boolean} compiled - Render path.
 */
async function testSubmit(compiled) {
  const { rule, calls } = manualRule();
  const form = await mount(FORM, compiled, (app) => app.validationRule('unique', rule, { async: true }));
  const { component } = form;
  component.state.username = 'ada';
  await tick();
  assert.equal(calls.length, 0);
  await fire(form.find('form'), 'submit');
  assert.equal(calls.length, 1, 'submit starts the outstanding check');
  assert.equal(JSON.parse(component.state.seen).pending, true, 'the handler sees it as pending');

  let answer;
  component.$validate().then((valid) => (answer = valid));
  await tick();
  assert.equal(calls.length, 1, 'waiting does not repeat a running check');
  assert.equal(answer, undefined);
  calls[0].resolve(true);
  await tick();
  assert.equal(answer, true);
  assert.equal(await component.$validate(), true);
  assert.equal(calls.length, 1);

  // A state write made just before is part of what is checked.
  component.state.username = 'bob';
  const edited = component.$validate();
  await tick();
  assert.equal(calls[1].value, 'bob');
  await type(form.find('input'), 'bobby');
  assert.equal(await edited, false, 'an edit during the wait is not covered by the answer');

  const abandoned = component.$validate();
  await tick();
  form.unmount();
  assert.equal(await abandoned, false, 'unmounting ends the wait');
}

/**
 * Registered rules that answer at once, inline messages and rule order.
 * @param {boolean} compiled - Render path.
 */
async function testRules(compiled) {
  const { rule, calls } = manualRule();
  let plain = 0;
  let broken = 'boom';
  const form = await mount(
    `<state a="1" b="x" c="" d="q" e="1" />
<div>
  <input name="a" aria-label="A" data-ax-bind="a" data-ax-validate="evenLength:2:Even please" />
  <input name="b" aria-label="B" data-ax-bind="b" data-ax-validate="first|second:2" data-ax-validate-messages='{"First":"Not first"}' />
  <input name="c" aria-label="C" data-ax-bind="c" data-ax-validate="first" />
  <input name="d" aria-label="D" data-ax-bind="d" data-ax-validate="plain" />
  <input name="e" aria-label="E" data-ax-bind="e" data-ax-validate="broken" />
</div>`,
    compiled,
    (app) => {
      app.validationRule('evenLength', (value, arg) => value.length % Number(arg) === 0 || 'odd');
      app.validationRule('First', rule, { async: true });
      app.validationRule(
        'second',
        async (value, arg) => (await rule(value, arg, { field: 's', signal: null })) || 'no',
      );
      app.validationRule('plain', () => {
        plain++;
        return Promise.reject(new Error('dropped'));
      });
      app.validationRule('broken', () => {
        if (broken) throw new Error(broken);
        return true;
      });
    },
  );
  assert.deepEqual([...form.field('a').errors], ['Even please'], 'a synchronous rule runs on the first pass');
  await type(form.find('[name="a"]'), '12');
  assert.equal(form.field('a').isValid, true);
  assert.equal('pending' in form.field('a'), false);

  assert.equal(form.field('c').isValid, true, 'an optional blank field is not sent to the server');

  const b = form.find('[name="b"]');
  await fire(b, 'blur');
  assert.equal(calls.length, 1, 'asynchronous rules run one after the other');
  calls[0].resolve(true);
  await tick();
  assert.deepEqual([calls.length, calls[1].arg, form.field('b').pending], [2, '2', true]);
  calls[1].resolve(true);
  await tick();
  assert.equal(form.field('b').isValid, true);
  await type(b, 'y');
  await fire(b, 'blur');
  calls[2].resolve('ignored in favour of the custom message');
  await tick();
  assert.deepEqual([...form.field('b').errors], ['Not first']);
  assert.equal(calls.length, 3, 'the second rule does not run after the first failed');

  assert.equal(plain, 1, 'a plain function is recognised by its first promise');
  assert.equal(form.field('d').isValid, false);
  form.component.state.c = '';
  form.component.update();
  await tick();
  assert.equal(plain, 1, 'and then waits for its trigger');

  assert.equal(form.field('e').error, 'boom', 'a throwing synchronous rule does not break the render');
  assert.equal(form.field('e').isValid, false);
  broken = '';
  await type(form.find('[name="e"]'), '2');
  assert.equal(form.field('e').isValid, true);
  form.unmount();
}

/**
 * The control types `data-ax-validate` supports.
 * @param {boolean} compiled - Render path.
 */
async function testControls(compiled) {
  const { rule, calls } = manualRule();
  const form = await mount(
    `<state ok="false" size="s" plan="a" tags='["x"]' docs="[]" />
<form>
  <input type="checkbox" name="ok" aria-label="Ok" data-ax-bind="ok" data-ax-validate="ask" />
  <input type="radio" name="size" value="s" aria-label="S" data-ax-bind="size" data-ax-validate="ask" />
  <input type="radio" name="size" value="m" aria-label="M" data-ax-bind="size" />
  <select name="plan" aria-label="Plan" data-ax-bind="plan" data-ax-validate="ask"><option value="a">a</option><option value="b">b</option></select>
  <select multiple name="tags" aria-label="Tags" data-ax-bind="tags" data-ax-validate="ask"><option value="x">x</option><option value="y">y</option></select>
  <input type="file" name="docs" aria-label="Docs" data-ax-validate="ask" />
  <textarea name="bio" aria-label="Bio" data-ax-validate="ask"></textarea>
</form>`,
    compiled,
    (app) => app.validationRule('ask', rule, { async: true }),
  );
  assert.equal(calls.length, 0);
  assert.equal(form.field('ok').isValid, true, 'an unchecked box is blank');
  const last = () => calls[calls.length - 1];

  const box = form.find('[name="ok"]');
  box.checked = true;
  await fire(box, 'change');
  assert.deepEqual([last().field, last().value], ['ok', true]);
  assert.equal(form.component.state.ok, true, 'the binding still writes back');
  assert.equal(box.checked, true);

  const medium = form.find('[value="m"]');
  medium.checked = true;
  await fire(medium, 'change');
  assert.deepEqual([last().field, last().value], ['size', 'm']);
  assert.equal(form.component.state.size, 'm');

  const plan = form.find('[name="plan"]');
  plan.value = 'b';
  await fire(plan, 'change');
  assert.deepEqual([last().field, last().value], ['plan', 'b']);

  const tags = form.find('[name="tags"]');
  for (const option of tags.options) option.selected = true;
  // happy-dom caches selectedOptions across writes to `option.selected`.
  Object.defineProperty(tags, 'selectedOptions', { value: [...tags.options] });
  await fire(tags, 'change');
  assert.deepEqual([last().field, [...last().value]], ['tags', ['x', 'y']]);

  const docs = form.find('[name="docs"]');
  const choose = async (file) => {
    Object.defineProperty(docs, 'files', { configurable: true, value: [file] });
    await fire(docs, 'change');
  };
  const file = new window.File(['1'], 'a.txt', { lastModified: 1 });
  await choose(file);
  assert.equal(last().value[0], file);
  last().resolve(true);
  await tick();
  assert.equal(form.field('docs').isValid, true);
  const count = calls.length;
  await choose(file);
  assert.equal(calls.length, count, 'the same file is not checked again');
  await choose(new window.File(['2'], 'a.txt', { lastModified: 1 }));
  assert.equal(calls.length, count + 1, 'another file with the same name is');

  const bio = form.find('textarea');
  await type(bio, 'hi');
  await fire(bio, 'blur');
  assert.deepEqual([last().field, last().value], ['bio', 'hi']);
  last().resolve(true);
  await tick();
  assert.equal(form.field('bio').isValid, true);
  form.find('form').reset();
  for (let i = 0; i < 4; i++) await tick();
  bio.value = 'bye';
  form.find('form').dispatchEvent(new Event('reset'));
  for (let i = 0; i < 4; i++) await tick();
  assert.equal(form.field('bio').isValid, false, 'a reset is noticed on a control without a binding too');
  form.unmount();
}

/**
 * Fields that leave a list or a condition, and nested components.
 * @param {boolean} compiled - Render path.
 */
async function testRemoval(compiled) {
  const { rule, calls } = manualRule();
  const form = await mount(
    `<state rows='[{"id":1},{"id":2}]' />
<form>
  <@for item="row" in="rows" key="row.id">
    <input name="guest{{ row.id }}" aria-label="Guest" data-ax-validate="ask" />
  </@for>
</form>`,
    compiled,
    (app) => app.validationRule('ask', rule, { async: true }),
  );
  for (const id of [1, 2]) {
    const input = form.find(`[name="guest${id}"]`);
    await type(input, `n${id}`);
    await fire(input, 'blur');
  }
  assert.equal(calls.length, 2, 'fields are sequenced one by one, not per component');
  assert.equal(calls[0].signal.aborted, false);
  form.component.state.rows = [{ id: 2 }];
  await tick();
  assert.equal(calls[0].signal.aborted, true);
  calls[0].resolve('taken');
  calls[1].resolve(true);
  await tick();
  assert.deepEqual(Object.keys(form.component.state.$validation.fields), ['guest2']);
  assert.equal(form.valid(), true);
  form.unmount();

  if (!compiled) return; // `<@if>` needs a compiled program.
  const toggled = await mount(
    `<state open="true" />
<form><@if open><input name="secret" aria-label="Secret" data-ax-validate="ask" /></@if></form>`,
    compiled,
    (app) => app.validationRule('ask', rule, { async: true }),
  );
  await type(toggled.find('input'), 'x');
  await fire(toggled.find('input'), 'blur');
  toggled.component.state.open = false;
  await tick();
  assert.equal(calls[2].signal.aborted, true);
  calls[2].resolve('late');
  await tick();
  assert.equal('secret' in toggled.component.state.$validation.fields, false);
  assert.equal(toggled.valid(), true);
  toggled.unmount();
}

/**
 * @param {string} name - File name without its suffix.
 * @param {string} source - Page source.
 * @returns {Function} The page class.
 */
function compilePage(name, source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-async-validation-'));
  try {
    fs.writeFileSync(path.join(dir, `${name}.page.js`), source);
    return loadComponent(path.join(dir, `${name}.page.js`), { config: {} });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** A page put away by keep-alive while a check runs. */
async function testKeepAlive() {
  const { rule, calls } = manualRule();
  const Form = compilePage(
    'form',
    `<state username="" />
<form><input name="username" aria-label="Name" data-ax-bind="username" data-ax-validate="ask" /></form>`,
  );
  assert.ok(Form.prototype instanceof AvenxPage, 'the fixture is a page');
  const Other = compilePage('other', '<p>other</p>');
  const host = document.createElement('div');
  host.id = 'async-validation-pages';
  document.body.appendChild(host);
  const app = new AvenxApp({ target: '#async-validation-pages' });
  app.validationRule('ask', rule, { async: true });
  app.registerPage('Form', Form);
  app.registerPage('Other', Other);
  await app.mountPage('Form', {}, { keepAlive: true });
  await tick();
  const page = app.activePage;
  await type(host.querySelector('input'), 'ada');
  await fire(host.querySelector('input'), 'blur');
  assert.equal(calls.length, 1);

  await app.mountPage('Other');
  await tick();
  assert.equal(calls[0].signal.aborted, true);
  const cached = JSON.stringify(page.state.$validation);
  assert.match(cached, /"pending":false/);
  calls[0].resolve(true);
  await tick();
  assert.equal(JSON.stringify(page.state.$validation), cached, 'nothing is written while cached');

  await app.mountPage('Form', {}, { keepAlive: true });
  await tick();
  assert.equal(app.activePage, page);
  assert.equal(host.querySelector('input').value, 'ada');
  await fire(host.querySelector('input'), 'blur');
  assert.equal(calls.length, 2, 'the field can be checked again after returning');
  calls[1].resolve(true);
  await tick();
  assert.equal(page.state.$validation.isValid, true);
  page.unmount();
  host.remove();
}

/**
 * An argument that changes, and a rule list without asynchronous rules any more.
 * @param {boolean} compiled - Render path.
 */
async function testInterpolatedArgument(compiled) {
  const { rule, calls } = manualRule();
  const form = await mount(
    `<state name="ada" rules="unique:one" />
<div><input name="name" aria-label="Name" data-ax-bind="name" data-ax-validate="{{ rules }}" /></div>`,
    compiled,
    (app) => app.validationRule('unique', rule, { async: true }),
  );
  await fire(form.find('input'), 'blur');
  calls[0].resolve(true);
  await tick();
  assert.equal(form.valid(), true);
  form.component.state.rules = 'unique:two';
  await tick();
  assert.equal(form.valid(), false, 'a verdict belongs to the argument it was given for');
  form.component.state.rules = 'required';
  await tick();
  assert.equal(form.valid(), true);
  form.unmount();
}

/** A field of a nested component is checked by that component alone. */
async function testNestedComponent() {
  const { rule, calls } = manualRule();
  const Field = compileComponent(
    `<state username="" />
<div><input name="username" aria-label="Name" data-ax-bind="username" data-ax-validate="ask" /></div>`,
    'NestedField',
  );
  const Page = compilePage(
    'nesting',
    `<state title="t" />
<form><input name="title" aria-label="Title" data-ax-bind="title" data-ax-validate="required" /><NestedField /></form>`,
  );
  const host = document.createElement('div');
  host.id = 'async-validation-nested';
  document.body.appendChild(host);
  const app = new AvenxApp({ target: '#async-validation-nested' });
  app.validationRule('ask', rule, { async: true });
  app.register('NestedField', Field);
  app.registerPage('Nesting', Page);
  await app.mountPage('Nesting');
  await tick();
  const input = host.querySelector('[name="username"]');
  const child = input.closest('[data-avenx-comp]').__avenx_comp_instance;
  await type(input, 'ada');
  await fire(input, 'blur');
  app.activePage.$validate();
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(child.state.$validation.fields.username.pending, true);
  calls[0].resolve('taken');
  await tick();
  assert.deepEqual([...child.state.$validation.errors.username], ['taken']);
  app.activePage.unmount();
  host.remove();
}

/** What `app.validationRule()` refuses. */
function testRegistration() {
  const host = document.createElement('div');
  host.id = 'async-validation-registry';
  document.body.appendChild(host);
  const app = new AvenxApp({ target: '#async-validation-registry' });
  const rule = () => true;
  assert.equal(app.validationRule('unique', rule), app);
  app.validationRule('Unique', rule);
  assert.equal(app.validationRules.size, 1, 'the same function may be registered twice');
  for (const [name, fn, reason] of [
    ['', rule, /non-empty string/],
    [null, rule, /non-empty string/],
    ['a b', rule, /without spaces/],
    ['a:b', rule, /without spaces/],
    ['a|b', rule, /without spaces/],
    ['required', rule, /built-in/],
    ['MINLENGTH', rule, /built-in/],
    ['other', null, /must be a function/],
    ['UNIQUE', () => true, /another rule/],
  ]) {
    assert.throws(
      () => app.validationRule(name, fn),
      (error) => error.code === 'AVX_R44' && reason.test(error.message),
      String(name),
    );
  }
  host.remove();
}

/**
 * A form without registered rules keeps the state it always had.
 * @param {boolean} compiled - Render path.
 */
async function testSynchronousForms(compiled) {
  const form = await mount(
    `<state email="" />
<div><input name="email" aria-label="Email" data-ax-bind="email" data-ax-validate="required|email|nosuchrule:x" /></div>`,
    compiled,
    () => {},
  );
  let updates = 0;
  form.host.addEventListener('avenx:update', () => updates++);
  await type(form.find('input'), 'a@b.co');
  assert.deepEqual(JSON.parse(JSON.stringify(form.component.state.$validation)), {
    isValid: true,
    touched: false,
    dirty: true,
    submitted: false,
    errors: { email: [] },
    fields: { email: { isValid: true, errors: [], touched: false, dirty: true } },
  });
  const field = form.field('email');
  const settled = updates;
  assert.equal(await form.component.$validate(), true);
  assert.equal(form.field('email'), field);
  assert.equal(updates, settled, 'validating again renders nothing');
  form.unmount();
}

for (const compiled of [true, false]) {
  await testTriggersAndVerdicts(compiled);
  await testRaces(compiled);
  await testFailure(compiled);
  await testSubmit(compiled);
  await testRules(compiled);
  await testControls(compiled);
  await testRemoval(compiled);
  await testInterpolatedArgument(compiled);
  await testSynchronousForms(compiled);
}
await testKeepAlive();
await testNestedComponent();
testRegistration();
await tick();
assert.deepEqual(unhandled, [], 'no rejection may go unhandled');
console.log('Asynchronous validation tests passed.');
