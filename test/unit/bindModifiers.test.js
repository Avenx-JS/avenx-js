/**
 * @file bindModifiers.test.js
 * @description `.number`, `.trim` and `.lazy` on `data-ax-bind` (#2287).
 *
 * Everything that reaches the DOM runs on both render paths. The compiled one
 * attaches the write-back to the control, the string renderer delegates it, and
 * each has its own way of putting state back into a control the user is editing.
 */
import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import { cleanup, compileComponent } from '../../benches/support/compileFixture.js';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { collectTemplateEvents } from '../../lib/compiler/templateEvents.js';
import { extractTemplateLocations } from '../../lib/compiler/templateLocations.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { processBindDirectives } from '../../lib/core/utils/templateUtils.js';

let sequence = 0;

/**
 * Mounts a component on one render path.
 * @param {string} source - Component source.
 * @param {boolean} compiled - Whether to keep the render program.
 * @returns {object} The component, its state and helpers.
 */
function mount(source, compiled) {
  const ComponentClass = compileComponent(source, `BindModifiers${sequence++}`);
  assert.ok(ComponentClass.__axProgram, 'the template must compile');
  if (!compiled) delete ComponentClass.__axProgram;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const component = new ComponentClass({}, {});
  component.mount(host);
  assert.equal(component.$compiled, compiled);
  return {
    state: component.state,
    render: () => component.$nextTick(),
    find: (selector) => host.querySelector(selector),
    unmount() {
      component.unmount();
      host.remove();
    },
  };
}

/**
 * Dispatches a bubbling event.
 * @param {Element} element - The target.
 * @param {string} type - The event name.
 */
function fire(element, type) {
  element.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
}

/**
 * Replaces a control's text as one keystroke would.
 * @param {Element} element - The control.
 * @param {string} text - The whole new text.
 */
function type(element, text) {
  element.value = text;
  fire(element, 'input');
}

const FIELDS = `<state age="7" name="'Ada'" query="'old'" note="''" amount="1" plain="''" title="'Draft'" ticks="0" log="[]" />
<section data-ticks="{{ ticks }}">
  <input id="age" data-ax-bind.number="age" />
  <textarea id="name" data-ax-bind.trim="name"></textarea>
  <input id="query" data-ax-bind.lazy="query" />
  <input id="note" data-ax-bind.trim.lazy="note" @change="log = [...log, note]" @input="log = [...log, 'typing']" />
  <input id="amount" data-ax-bind.LAZY.number="amount" />
  <input id="spinner" type="number" data-ax-bind.lazy="amount" />
  <input id="plain" data-ax-bind="plain" />
  <h1 id="title" contenteditable data-ax-bind.trim="title"></h1>
  <p id="sum">{{ typeof age }} {{ age + 1 }}</p>
</section>`;

/** @param {boolean} compiled - The render path. */
async function testNumber(compiled) {
  const view = mount(FIELDS, compiled);
  const input = view.find('#age');
  assert.equal(input.value, '7');

  for (const [text, expected] of [
    ['42', 42],
    ['-1.5', -1.5],
    ['.5', 0.5],
    ['1e3', 1000],
    [' 42 ', 42],
    ['0', 0],
    ['1.0', 1],
    ['1.', 1],
    ['', null],
    ['  ', null],
    ['-', null],
    ['1e', null],
    ['5x', null],
    ['abc', null],
    ['0x10', null],
    ['Infinity', null],
    ['1e999', null],
    ['1,5', null],
  ]) {
    type(input, text);
    assert.strictEqual(view.state.age, expected, `${JSON.stringify(text)} writes ${expected}`);
    // Both the write itself and an unrelated update render over the field.
    view.state.ticks++;
    await view.render();
    assert.equal(input.value, text, `${JSON.stringify(text)} stays in the field`);
  }

  type(input, '42');
  await view.render();
  assert.equal(view.find('#sum').textContent, 'number 43');

  view.state.age = 9;
  await view.render();
  assert.equal(input.value, '9', 'a new value from state is rendered');
  view.state.age = null;
  await view.render();
  assert.equal(input.value, '', 'null empties the field');
  view.unmount();
}

/** @param {boolean} compiled - The render path. */
async function testTrim(compiled) {
  const view = mount(FIELDS, compiled);
  const input = view.find('#name');
  // Every write to `value` moves the caret, so count them.
  const { get, set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value');
  let writes = 0;
  Object.defineProperty(input, 'value', {
    configurable: true,
    get() {
      return get.call(this);
    },
    set(text) {
      writes++;
      set.call(this, text);
    },
  });

  for (const [text, expected] of [
    ['Grace', 'Grace'],
    ['Grace ', 'Grace'],
    ['Grace H', 'Grace H'],
    ['  Grace H ', 'Grace H'],
  ]) {
    type(input, text);
    writes = 0;
    assert.equal(view.state.name, expected);
    view.state.ticks++;
    await view.render();
    assert.equal(input.value, text, 'the spaces being typed stay');
    assert.equal(writes, 0, 'the caret is left alone');
  }
  view.state.name = 'Lin';
  await view.render();
  assert.equal(input.value, 'Lin');

  const heading = view.find('#title');
  assert.equal(heading.textContent, 'Draft');
  heading.textContent = 'Two ';
  const [node] = heading.childNodes;
  fire(heading, 'input');
  assert.equal(view.state.title, 'Two');
  view.state.ticks++;
  await view.render();
  assert.equal(heading.firstChild, node, 'the text node holding the caret is kept');
  assert.equal(heading.textContent, 'Two ');
  view.state.title = 'Final';
  await view.render();
  assert.equal(heading.textContent, 'Final');
  view.unmount();
}

/** @param {boolean} compiled - The render path. */
async function testLazy(compiled) {
  const view = mount(FIELDS, compiled);
  const input = view.find('#query');
  assert.equal(input.value, 'old');

  type(input, 'new');
  assert.equal(view.state.query, 'old', 'input does not write');
  view.state.ticks++;
  await view.render();
  assert.equal(input.value, 'new', 'an unrelated render keeps the draft');
  fire(input, 'change');
  assert.equal(view.state.query, 'new', 'change writes');
  await view.render();
  assert.equal(input.value, 'new');

  // Committing the same value renders nothing, and must not expose the next draft.
  fire(input, 'change');
  type(input, 'newer');
  view.state.ticks++;
  await view.render();
  assert.equal(input.value, 'newer');

  view.state.query = 'code';
  await view.render();
  assert.equal(input.value, 'code', 'a new value from state replaces the draft');

  // A value put straight back after the write has to reach the field.
  type(input, 'rejected');
  fire(input, 'change');
  view.state.query = 'code';
  await view.render();
  assert.equal(input.value, 'code');

  const spinner = view.find('#spinner');
  type(spinner, '12');
  view.state.ticks++;
  await view.render();
  assert.equal(spinner.value, '12');
  assert.equal(view.state.amount, 1);
  fire(spinner, 'change');
  assert.strictEqual(view.state.amount, 12);
  view.unmount();
}

/** @param {boolean} compiled - The render path. */
async function testCombinations(compiled) {
  const view = mount(FIELDS, compiled);
  const note = view.find('#note');
  type(note, '  two words ');
  assert.equal(view.state.note, '');
  await view.render();
  assert.equal(note.value, '  two words ');
  fire(note, 'change');
  assert.equal(view.state.note, 'two words');
  assert.deepEqual([...view.state.log], ['typing', 'two words'], "the author's handler runs after the write");
  await view.render();
  assert.equal(note.value, '  two words ');

  const amount = view.find('#amount');
  type(amount, '2.50');
  assert.strictEqual(view.state.amount, 1);
  fire(amount, 'change');
  assert.strictEqual(view.state.amount, 2.5);
  await view.render();
  assert.equal(amount.value, '2.50');

  // Without modifiers nothing is converted or delayed.
  const plain = view.find('#plain');
  type(plain, ' 42 ');
  assert.strictEqual(view.state.plain, ' 42 ');
  view.unmount();
}

/** @param {boolean} compiled - The render path. */
async function testReset(compiled) {
  const view = mount(
    `<state age="7" name="'Ada'" query="'old'" /><form>
      <input id="age" data-ax-bind.number="age" />
      <input id="name" data-ax-bind.trim="name" />
      <input id="query" data-ax-bind.lazy="query" @change="query = query + '!'" />
    </form>`,
    compiled,
  );
  await view.render();
  const form = view.find('form');
  type(view.find('#age'), '8');
  type(view.find('#name'), 'Grace ');
  type(view.find('#query'), 'new');
  fire(view.find('#query'), 'change');
  assert.equal(view.state.query, 'new!');
  await view.render();
  assert.equal(view.find('#query').value, 'new!');

  form.reset();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await view.render();
  assert.strictEqual(view.state.age, 7);
  assert.equal(view.state.name, 'Ada');
  assert.equal(view.state.query, 'old', "only the binding runs, not the author's handler");
  assert.equal(view.find('#query').value, 'old');
  view.unmount();
}

/** @param {boolean} compiled - The render path. */
async function testValidation(compiled) {
  const view = mount(
    `<state name="'Ada'" age="50" code="'abcd'" /><form>
      <input id="name" name="name" data-ax-bind.trim="name" data-ax-validate="minLength:3" />
      <input id="age" name="age" data-ax-bind.number="age" data-ax-validate="number|min:18" />
      <input id="code" name="code" data-ax-bind.lazy="code" data-ax-validate="minLength:4" />
    </form><p>{{ state.$validation?.isValid }}</p>`,
    compiled,
  );
  await view.render();
  const errors = (field) => [...(view.state.$validation.errors[field] || [])].length;
  assert.equal(view.state.$validation.isValid, true);

  type(view.find('#name'), ' a ');
  assert.equal(errors('name'), 1, 'the trimmed text is validated, as state holds it');
  type(view.find('#name'), ' Lin ');
  assert.equal(errors('name'), 0);
  type(view.find('#age'), '9');
  assert.equal(errors('age'), 1, 'the number is compared, not the length of its text');
  type(view.find('#age'), ' 20 ');
  assert.equal(errors('age'), 0);
  type(view.find('#age'), '20x');
  assert.ok(errors('age') > 0, 'text that is no number is not valid');
  type(view.find('#age'), '20');
  await view.render();

  const code = view.find('#code');
  type(code, 'ab');
  assert.equal(errors('code'), 0, 'not validated before it is written');
  fire(code, 'change');
  assert.equal(view.state.code, 'ab');
  assert.equal(errors('code'), 1);
  view.unmount();
}

/** The modifiers that change nothing, and the markup of a plain binding. */
function testExpansion() {
  const same = (tag, modifiers) =>
    assert.equal(
      processBindDirectives(tag.replace('data-ax-bind', `data-ax-bind${modifiers}`)),
      processBindDirectives(tag),
      `${modifiers} does nothing on ${tag}`,
    );
  for (const tag of [
    '<select data-ax-bind="x"></select>',
    '<select multiple data-ax-bind="x"></select>',
    '<input type="checkbox" value="a" data-ax-bind="x">',
    '<input type="radio" value="a" data-ax-bind="x">',
    '<input type="file" data-ax-bind="x">',
  ]) {
    same(tag, '.lazy');
    same(tag, '.trim');
  }
  same('<input type="number" data-ax-bind="x">', '.number.trim');
  assert.equal(
    processBindDirectives('<input data-ax-bind="x">'),
    '<input @input="x = event.target.value" value="{{ x }}" data-avenx-bound="input">',
  );
  const lazy = processBindDirectives('<input data-ax-bind.lazy="x" @change="save()">');
  assert.ok(lazy.indexOf('@change.bound="x = event.target.value"') < lazy.indexOf('@change="save()"'), lazy);
  assert.equal(
    processBindDirectives('<input data-ax-bind.number.trim.lazy="x">'),
    processBindDirectives('<input data-ax-bind.lazy.trim.number="x">'),
  );
  // Either quote stays available to the bound expression.
  processBindDirectives(`<input data-ax-bind.number.trim='user["age"]'>`);
}

/** Unknown and refused modifiers fail the build. */
function testDiagnostics() {
  const compile = (markup) => {
    const parser = new ComponentParser(new StyleProcessor());
    parser.config = { warnings: { AVX_W68: 'off' } };
    const source = `<state x="''" />\n${markup}`;
    return parser.extractTemplate(source, {}, 'Demo', 'demo.component.js', { x: '' }, {}, {});
  };
  const refuse = (markup, pattern) =>
    assert.throws(
      () => compile(markup),
      (error) => {
        assert.equal(error.code, AvenxErrorCodes.COMPILER_INVALID_BIND_MODIFIER, `${markup}: ${error.message}`);
        assert.match(error.message, pattern);
        assert.equal(error.line, 2);
        return true;
      },
    );

  refuse('<input data-ax-bind.trmi="x" />', /"\.trmi".*Did you mean "\.trim"\?/);
  refuse('<input data-ax-bind.trim.prevent="x" />', /"\.prevent".*not a data-ax-bind modifier/);
  refuse('<input data-ax-bind.="x" />', /not a data-ax-bind modifier/);
  refuse('<select data-ax-bind.number="x"></select>', /<select>.*option values are strings/);
  refuse('<select multiple data-ax-bind.lazy.number="x"></select>', /option values/);
  for (const kind of ['checkbox', 'radio', 'file', 'date', 'time', 'email']) {
    refuse(`<input type="${kind}" data-ax-bind.number="x" />`, new RegExp(`type="${kind}"`));
  }
  refuse('<p contenteditable data-ax-bind.number="x"></p>', /editable element/);
  refuse('<p contenteditable data-ax-bind.lazy="x"></p>', /no change event/);
  assert.throws(
    () => compile('<p data-ax-bind.trim="x"></p>'),
    (e) => e.code === 'AVX_C36',
  );
  for (const markup of [
    '<input type="{{ x }}" data-ax-bind.number="x" />',
    '<input type="tel" data-ax-bind.number.lazy="x" />',
    '<textarea data-ax-bind.number="x"></textarea>',
    '<select data-ax-bind.lazy="x"></select>',
  ]) {
    compile(markup);
  }
}

/** The walks over authored markup know the binding by its name with modifiers too. */
function testTemplateWalks() {
  const [event] = collectTemplateEvents('<input data-ax-bind.trim.lazy="user">');
  assert.equal(event.name, 'data-ax-bind');
  assert.equal(event.expr, 'user');
  const { locations } = extractTemplateLocations('<h1 contenteditable data-ax-bind.trim="title"></h1>');
  assert.deepEqual(
    locations.map((loc) => [loc.type, loc.expr]),
    [['editable', 'title']],
  );
}

testExpansion();
testDiagnostics();
testTemplateWalks();
for (const compiled of [true, false]) {
  await testNumber(compiled);
  await testTrim(compiled);
  await testLazy(compiled);
  await testCombinations(compiled);
  await testReset(compiled);
  await testValidation(compiled);
}
cleanup();
console.log('data-ax-bind modifiers behave the same on both render paths.');
