/**
 * @file fileInputBinding.test.js
 * @description `data-ax-bind` on `<input type="file">`, on both render paths.
 *
 * A test cannot open the browser's file picker, so `pick()` stands in for it:
 * it assigns `input.files` and dispatches the `input` and `change` events a
 * browser sends. happy-dom supplies `File`, clears the selection on
 * `value = ''` and throws for any other value, as browsers do.
 */
import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import { cleanup, compileComponent } from '../../benches/support/compileFixture.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { syncControlValue } from '../../lib/core/renderer/controlValue.js';
import { processBindDirectives } from '../../lib/core/utils/templateUtils.js';

const { File, FormData } = window;
const report = new File(['quarterly'], 'report.txt', { type: 'text/plain' });
const photo = new File(['pixels'], 'photo.png', { type: 'image/png' });
const other = new File(['other'], 'other.txt', { type: 'text/plain' });

const warnings = [];
logger.configure({ level: 'warn', warnHandler: (...args) => warnings.push(args.map(String).join(' ')) });

/** @returns {string[]} The refusals logged since the last call. */
function takeRefusals() {
  return warnings.splice(0).filter((text) => text.includes('AVX_R41'));
}

/**
 * Builds a FileList-like object: indexed and sized, but not an Array.
 * @param {File[]} files - The selected files.
 * @returns {object} The stand-in for a browser's FileList.
 */
function fileList(files) {
  const list = { length: files.length, item: (index) => files[index] ?? null, [Symbol.iterator]: () => files.values() };
  files.forEach((file, index) => (list[index] = file));
  return list;
}

/**
 * Selects files the way the picker does.
 * @param {HTMLInputElement} input - The file input.
 * @param {...File} files - The chosen files.
 * @returns {Promise<void>} Resolves once both events were handled.
 */
async function pick(input, ...files) {
  input.files = fileList(files);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  // Browsers run microtasks, and so a pending render, between the two events.
  await new Promise((resolve) => setTimeout(resolve, 0));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

let sequence = 0;

/**
 * Mounts a component on one render path.
 * @param {string} source - Component source.
 * @param {boolean} compiled - Whether to keep the render program.
 * @returns {object} The component, its host and helpers.
 */
function mount(source, compiled) {
  const ComponentClass = compileComponent(source, `FileInput${sequence++}`);
  assert.ok(ComponentClass.__axProgram, 'the template must compile');
  if (!compiled) delete ComponentClass.__axProgram;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const component = new ComponentClass({}, {});
  component.mount(host);
  return {
    component,
    state: component.state,
    find: (selector) => host.querySelector(selector),
    unmount() {
      component.unmount();
      host.remove();
    },
  };
}

const FORM = `<state files="[]" ticks="0" />
<form>
  <input type="file" value="" name="upload" multiple data-ax-bind="files" data-ax-validate="required|max:2" />
  <p id="count">{{ files?.length }}</p>
  <ul><@for file in files><li>{{ file.name }}</li></@for></ul>
  <p id="valid">{{ state.$validation?.isValid }}</p>
  <i @input="ticks = ticks + 1">{{ ticks }}</i>
</form>`;

/** @param {boolean} compiled - The render path. */
async function testPickClearAndRepick(compiled) {
  const view = mount(FORM, compiled);
  const { component, state } = view;
  const input = view.find('input');
  await component.$nextTick();
  assert.equal(state.$validation.isValid, false, 'an empty required field is invalid');

  await pick(input, report, photo);
  await component.$nextTick();
  assert.ok(Array.isArray(state.files));
  assert.equal(state.files.length, 2);
  assert.equal(view.find('#count').textContent, '2');
  assert.equal(view.find('ul').textContent.replace(/\s+/g, ''), 'report.txtphoto.png');
  assert.equal(input.files.length, 2, 'rendering the picked array must not clear the input');
  assert.equal(state.$validation.isValid, true);
  assert.deepEqual(Array.from(state.$validation.errors.upload), []);

  // A File read back from state is the native object, not a proxy.
  const file = state.files[0];
  assert.equal(file, report);
  assert.equal(file.size, 9);
  assert.equal(await file.slice(0, 4).text(), 'quar');
  const body = new FormData();
  body.append('file', file);
  assert.equal(body.get('file').name, 'report.txt');

  state.ticks++;
  await component.$nextTick();
  assert.equal(input.files.length, 2, 'an unrelated render must not clear the input');

  for (const empty of [[], null]) {
    state.files = empty;
    await component.$nextTick();
    assert.equal(input.files.length, 0, 'an empty value clears the input');
    assert.equal(input.value, '');
    if (empty) assert.equal(state.$validation.isValid, false, 'clearing makes a required field invalid');

    await pick(input, report);
    await component.$nextTick();
    assert.equal(state.files[0], report, 'the same file can be picked again');
    assert.equal(input.files.length, 1);
  }

  state.files.splice(0);
  await component.$nextTick();
  assert.equal(input.files.length, 0, 'emptying the array in place clears the input');

  // Some browsers clear the selection and fire change when the picker is cancelled.
  await pick(input, report);
  await component.$nextTick();
  await pick(input);
  await component.$nextTick();
  assert.equal(state.files.length, 0);
  assert.equal(view.find('#count').textContent, '0');
  assert.deepEqual(takeRefusals(), []);
  view.unmount();
}

/** @param {boolean} compiled - The render path. */
async function testClearBeforeRender(compiled) {
  const view = mount(
    '<state files="null" n="0" /><div><input type="file" data-ax-bind="files" />{{ n }}</div>',
    compiled,
  );
  const input = view.find('input');
  await pick(input, report);
  assert.equal(view.state.files.length, 1, 'without multiple, state still gets an array');
  await view.component.$nextTick();

  view.state.files = null;
  await view.component.$nextTick();
  input.files = fileList([report]);
  input.dispatchEvent(new Event('change', { bubbles: true }));
  view.state.files = null;
  await view.component.$nextTick();
  assert.equal(input.files.length, 0, 'a value restored before the render still clears the input');
  assert.deepEqual(takeRefusals(), []);
  view.unmount();
}

/** @param {boolean} compiled - The render path. */
async function testRenderBetweenInputAndChange(compiled) {
  const view = mount(
    '<state files="[]" n="0" /><div @input="n = n + 1"><input type="file" data-ax-bind="files" /><b>{{ n }}</b></div>',
    compiled,
  );
  await pick(view.find('input'), report);
  await view.component.$nextTick();
  assert.equal(view.find('b').textContent, '1');
  assert.equal(view.state.files.length, 1, 'a render on input must not clear the files before change');
  assert.equal(view.find('input').files.length, 1);
  view.unmount();
}

/** @param {boolean} compiled - The render path. */
async function testRefusedWrites(compiled) {
  const view = mount(
    '<state files="[]" n="0" /><div><input type="file" data-ax-bind="files" />{{ n }}</div>',
    compiled,
  );
  const input = view.find('input');
  await pick(input, report);
  await view.component.$nextTick();

  for (const value of ['report.txt', other, [other], [report, other]]) {
    view.state.files = value;
    await view.component.$nextTick();
    const refusals = takeRefusals();
    assert.equal(refusals.length, 1, `expected one refusal, got: ${refusals.join('\n')}`);
    assert.ok(refusals[0].includes('bound to "files"'), refusals[0]);
    assert.equal(input.files[0], report, 'a refused write leaves the selection alone');

    view.state.n++;
    await view.component.$nextTick();
    view.component.update();
    await view.component.$nextTick();
    assert.deepEqual(takeRefusals(), [], 'later renders do not repeat the warning');
  }

  view.state.files = [];
  await view.component.$nextTick();
  assert.equal(input.files.length, 0, 'an empty array still clears after a refusal');
  assert.deepEqual(takeRefusals(), []);
  view.unmount();
}

/**
 * A list row stands in for any block that removes and recreates the input,
 * because `<@if>` exists on the compiled path only.
 * @param {boolean} compiled - The render path.
 */
async function testRemount(compiled) {
  const view = mount(
    '<state files="[]" steps="[1]" /><div><@for step in steps><input type="file" data-ax-bind="files" /></@for></div>',
    compiled,
  );
  await pick(view.find('input'), report);
  await view.component.$nextTick();
  view.state.steps = [];
  await view.component.$nextTick();
  assert.ok(!view.find('input'), 'emptying the list removes the input');
  view.state.steps = [2];
  await view.component.$nextTick();
  // The string renderer reuses the row's node, and so its selection.
  assert.equal(view.find('input').files.length, compiled ? 0 : 1, 'a new input cannot be refilled');
  assert.equal(view.state.files[0], report, 'state keeps the files');
  assert.deepEqual(takeRefusals(), [], 'an earlier pick is not a refused write');
  view.unmount();
}

/** @param {boolean} compiled - The render path. */
async function testFormReset(compiled) {
  const view = mount(FORM, compiled);
  const input = view.find('input');
  await pick(input, report);
  await view.component.$nextTick();
  // happy-dom's reset() leaves a file selection in place; a browser empties it.
  view.find('form').dispatchEvent(new Event('reset', { bubbles: true, cancelable: true }));
  input.value = '';
  await new Promise((resolve) => setTimeout(resolve, 5));
  await view.component.$nextTick();
  assert.equal(view.state.files.length, 0);
  assert.equal(view.state.$validation.isValid, false);
  view.unmount();
}

/** @param {boolean} compiled - The render path. */
async function testRows(compiled) {
  const view = mount(
    '<state rows="[{ files: [] }, { files: [] }]" /><div><@for row in rows><input type="file" data-ax-bind="row.files" /></@for><p>{{ rows[1].files.length }}</p></div>',
    compiled,
  );
  await view.component.$nextTick();
  const input = view.find('div').querySelectorAll('input')[1];
  await pick(input, report);
  await view.component.$nextTick();
  assert.equal(view.state.rows[0].files.length, 0);
  assert.equal(view.state.rows[1].files[0], report);
  assert.equal(view.find('p').textContent, '1');
  view.state.rows[1].files = [];
  await view.component.$nextTick();
  assert.equal(input.files.length, 0);
  view.unmount();
}

/** The expansion, and the guard for a control that only becomes a file input at runtime. */
function testExpansion() {
  for (const tag of [
    '<input type="file" data-ax-bind="files" />',
    '<input TYPE=\'File\' value="x" data-ax-bind="files" />',
  ]) {
    const expanded = processBindDirectives(tag);
    assert.ok(expanded.includes('@change="files = Array.from(event.target.files)"'), expanded);
    assert.ok(!/\svalue=/.test(expanded), 'a file input has no value binding');
  }

  const input = document.createElement('input');
  input.type = 'file';
  input.files = fileList([report]);
  syncControlValue(input, 'report.txt');
  assert.equal(input.files.length, 1);
  syncControlValue(input, '');
  assert.equal(input.files.length, 0);
}

try {
  assert.equal(AvenxErrorCodes.FILE_INPUT_REFUSED, 'AVX_R41');
  testExpansion();
  for (const compiled of [true, false]) {
    console.log(`🧪 Testing file input binding on the ${compiled ? 'compiled' : 'string'} path...`);
    await testPickClearAndRepick(compiled);
    await testClearBeforeRender(compiled);
    await testRenderBetweenInputAndChange(compiled);
    await testRefusedWrites(compiled);
    await testRemount(compiled);
    await testFormReset(compiled);
    await testRows(compiled);
  }
  console.log('  ✅ File input binding tests passed!');
} finally {
  cleanup();
}
