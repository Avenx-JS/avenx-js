import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import '../helpers/register-happy-dom.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { loadComponent } from '../../lib/core/tooling/loadComponent.js';

/**
 * Tests this.$slots.has() against transcluded default and named slot content.
 */
function testSlotsHasDefaultAndNamed() {
  console.log('🧪 Testing $slots.has()...');

  const component = new AvenxComponent(
    {},
    {},
    {},
    '<div><slot></slot><slot name="footer"></slot></div>',
  );
  const root = document.createElement('div');
  const defaultNode = document.createElement('span');
  defaultNode.textContent = 'body';
  const footerNode = document.createElement('span');
  footerNode.setAttribute('slot', 'footer');
  footerNode.textContent = 'footer';
  root.appendChild(defaultNode);
  root.appendChild(footerNode);

  component.__setMountTarget(root);

  assert.strictEqual(component.$slots.has('default'), true, 'default slot should be present');
  assert.strictEqual(component.$slots.has(), true, 'has() with no args should check default');
  assert.strictEqual(component.$slots.has('footer'), true, 'named footer slot should be present');
  assert.strictEqual(component.$slots.has('missing'), false, 'missing named slot should be false');

  console.log('  ✅ $slots.has() reports default and named slot presence.');
}

function testSlotsHasEmpty() {
  console.log('🧪 Testing $slots.has() with no slot content...');

  const component = new AvenxComponent({}, {}, {}, '<div><slot></slot></div>');
  const root = document.createElement('div');
  component.__setMountTarget(root);

  assert.strictEqual(component.$slots.has('default'), false);
  assert.strictEqual(component.$slots.has('footer'), false);

  console.log('  ✅ $slots.has() is false when no content was passed.');
}

/**
 * Mounts a compiled parent that passes content to a child.
 * @param {string} child - The child's template.
 * @param {string} content - What the parent passes, as markup.
 * @param {boolean} [compiled] - False puts the child on the string renderer.
 * @returns {{root: AvenxComponent, card: function(): AvenxComponent, outlets: function(): Element[], shown: function(): string, app: AvenxApp}}
 *   The mount. `shown` gives the text of each outlet, separated by `|`.
 */
function mountWithContent(child, content, compiled = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-slot-content-'));
  const load = (name, source) => {
    fs.writeFileSync(path.join(dir, name), source);
    const Class = loadComponent(path.join(dir, name), { config: { logging: { silent: true } } });
    assert.ok(Class.__axProgram, `${name} must compile, or this does not test the compiled path`);
    return Class;
  };
  document.body.innerHTML = '<div id="app"></div>';
  const app = new AvenxApp({ target: '#app' });
  const SlotCard = load('slot-card.component.js', child);
  if (!compiled) delete SlotCard.__axProgram;
  app.register('SlotCard', SlotCard);
  app.register('SlotItem', load('slot-item.component.js', '<b>{{ props.n }}</b>'));
  app.register(
    'SlotParent',
    load(
      'slot-parent.component.js',
      `<state list="[]" rows="[{ id: 1, n: 'a', slot: 'title' }, { id: 2, n: 'b', slot: 'foot' }]" on="false" text="" blank="' '" id="1" />\n<main><SlotCard :key="id">${content}</SlotCard></main>`,
    ),
  );
  fs.rmSync(dir, { recursive: true, force: true });
  app.mount('SlotParent');
  const outlets = () => [...document.querySelectorAll('slot')];
  return {
    root: app.activeComponents[0],
    card: () => document.querySelector('[data-avenx-comp="SlotCard"]').__avenx_comp_instance,
    outlets,
    shown: () =>
      outlets()
        .map((el) => el.textContent.trim())
        .join('|'),
    app,
  };
}

/**
 * Changes state and lets the updates and mounts that follow run.
 * @param {AvenxComponent} component - The component.
 * @param {object|function(object): void} state - The new values, or what changes them.
 */
async function change(component, state) {
  if (typeof state === 'function') state(component.state);
  else Object.assign(component.state, state);
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Plays steps on a mount and compares what the outlets show after each.
 * @param {string} label - What is tested.
 * @param {string} child - The child's template.
 * @param {string} content - What the parent passes.
 * @param {string} first - What is shown after the mount.
 * @param {Array<[object|function(object): void, string]>} steps - A change, and what is shown then.
 */
async function play(label, child, content, first, steps) {
  const { root, shown, app } = mountWithContent(child, content);
  assert.strictEqual(shown(), first, `${label}: after the mount`);
  for (const [index, [state, expected]] of steps.entries()) {
    await change(root, state);
    assert.strictEqual(shown(), expected, `${label}: step ${index + 1}`);
  }
  app.unmount();
}

const ON_OFF = [
  [{ on: true }, 'yes'],
  [{ on: false }, ''],
  [{ on: true }, 'yes'],
];

/**
 * Content that shows nothing when the component mounts has to show what the parent renders later.
 */
async function testContentThatRendersLater() {
  const typed = [
    [{ text: 'a' }, 'a'],
    [{ text: '' }, ''],
    [{ text: 'b' }, 'b'],
  ];
  const rows = [
    [{ list: [1] }, '1'],
    [{ list: [1, 2] }, '12'],
    [{ list: [] }, ''],
    [{ list: [3] }, '3'],
  ];
  const cases = [
    ['a list', '<@for n in list key="n"><i>{{ n }}</i></@for>', rows],
    ['a list of components', '<@for n in list key="n"><SlotItem :n="n" /></@for>', rows],
    ['an if', '<@if on><i>yes</i></@if>', ON_OFF],
    ['an if between white space and a comment', '\n  <!-- x -->\n  <@if on><i>yes</i></@if>\n', ON_OFF],
    ['an if in an if', '<@if id><@if on><i>yes</i></@if></@if>', ON_OFF],
    ['a switch', '<@switch on><@case true><i>yes</i></@case></@switch>', ON_OFF],
    ['a binding', '{{ text }}', typed],
    ['a raw binding', '{{{ text }}}', typed],
    ['a binding that starts with a blank', '{{ blank }}', [[{ blank: 'x' }, 'x']]],
    ['an if, the key changes before', '<@if on><i>yes</i></@if>', [[{ id: 2 }, ''], ...ON_OFF]],
    ['an if, the key changes after', '<@if on><i>yes</i></@if>', [...ON_OFF, [{ id: 2 }, 'yes'], ...ON_OFF.slice(1)]],
  ];
  for (const slot of ['<slot></slot>', '<slot>\n  <!-- nothing -->\n</slot>']) {
    for (const [label, content, steps] of cases) await play(label, `<section>${slot}</section>`, content, '', steps);
  }
  console.log('  ✅ content that renders after the mount shows in a slot without a fallback.');
}

/**
 * A fallback is shown while the passed content shows nothing, and content that never will
 * leaves the outlet as it is.
 */
async function testContentThatShowsNothing() {
  const withIf = '<@if on><i>yes</i></@if>';
  for (const [slot, content, expected, compiled] of [
    ['<slot>none</slot>', withIf, 'none'],
    ['<slot>none</slot>', withIf, 'none', false],
    ['<slot><em>none</em></slot>', withIf, 'none'],
    ['<slot><SlotItem :n="0" /></slot>', withIf, '0'],
    ['<slot>none</slot>', '\n  <!-- x -->\n', 'none'],
    ['<slot></slot>', '\n  <!-- x -->\n', ''],
    ['<slot></slot>', '', ''],
    ['<slot></slot>', withIf, '', false],
  ]) {
    const { root, outlets, shown, app } = mountWithContent(`<section>${slot}</section>`, content, compiled);
    await change(root, {});
    assert.strictEqual(shown(), expected, `${slot} with ${JSON.stringify(content)}`);
    assert.ok(!outlets()[0].hasAttribute('data-avenx-transcluded'), `${slot} holds no passed content`);
    app.unmount();
  }

  // The fallback can show nothing yet, too. It is still the one the outlet keeps.
  for (const fallback of ['<@if hint><em>{{ hint }}</em></@if>', '{{ hint }}', '{{ hint || " " }}']) {
    const { card, shown, app } = mountWithContent(
      `<state hint="" /><section><slot>${fallback}</slot></section>`,
      withIf,
    );
    await change(card(), { hint: 'hint' });
    assert.strictEqual(shown(), 'hint', fallback);
    app.unmount();
  }
  console.log('  ✅ content that shows nothing leaves the fallback in the outlet.');
}

/**
 * A block around elements for a named slot belongs to that slot, whatever it shows at the mount.
 */
async function testBlocksForNamedSlots() {
  const child = '<section><slot name="title"></slot><slot></slot><slot name="foot"></slot></section>';
  const each = (list, body) => `<@for x in ${list} key="x.id">${body}</@for>`;
  const heads = each('rows', '<h2 slot="title">{{ x.n }}</h2>');
  const edit = (state) => {
    state.rows[0].n = 'A';
  };
  const copy = (state) => {
    state.rows = state.rows.map((x) => ({ ...x }));
  };
  const other = { rows: [{ id: 3, n: 'c' }] };

  const steps = [
    [edit, 'Ab||'],
    [copy, 'Ab||'],
    [other, 'c||'],
    [{ rows: [] }, '||'],
    [other, 'c||'],
  ];
  await play('a list', child, heads, 'ab||', steps);
  await play('a list, the key changes', child, heads, 'ab||', [[{ id: 2 }, 'ab||'], ...steps]);
  await play('a list that is empty at first', child, heads.replace('rows', 'list'), '||', [
    [{ list: other.rows }, 'c||'],
  ]);
  await play('a list next to text', child, `body${heads}`, 'ab|body|', [
    [edit, 'Ab|body|'],
    [copy, 'Ab|body|'],
    [other, 'c|body|'],
  ]);
  const moving = heads.replace('key="x.id"', 'key="x.id" transition="fade"').replace('</@for>', '\n</@for>');
  await play('a list with transitions', child, `${moving}<p>body</p>`, 'a\nb|body|', [
    [(state) => state.rows.push({ id: 3, n: 'c' }), 'a\nb\nc|body|'],
    [edit, 'A\nb\nc|body|'],
  ]);
  await play('a list in an if', child, `<@if on>\n  ${heads}\n</@if>`, '||', [
    [{ on: true }, 'ab||'],
    [other, 'c||'],
    [{ on: false }, '||'],
  ]);
  await play(
    'a switch between two elements',
    child,
    '<@switch on><@case true><h2 slot="foot">yes</h2></@case><@default><h3 slot="foot">no</h3></@default></@switch>',
    '||no',
    [
      [{ on: true }, '||yes'],
      [{ on: false }, '||no'],
    ],
  );
  await play(
    'a title and a list for the default slot',
    child,
    `<h2 slot="title">T</h2>${each('list', '<i>{{ x.n }}</i>')}`,
    'T||',
    [[{ list: other.rows }, 'T|c|']],
  );

  for (const name of ['slot="default"', 'slot', 'slot=""']) {
    await play(name, child, `body<@if on><p ${name}>yes</p></@if>`, '|body|', [[{ on: true }, '|bodyyes|']]);
  }

  // Without a single slot, the rows stay where they were put at the mount, also next to
  // something for the default slot that shows nothing yet.
  const both = each('rows', '<h2 slot="title">{{ x.n }}</h2><p slot="foot">{{ x.n }}</p>');
  const details = each('rows', '<h2 slot="title">{{ x.n }}</h2><@if x.more><p>more</p></@if>');
  for (const [label, content, first, edited] of [
    ['rows for two slots', both, 'ab||ab', 'Ab||Ab'],
    ['rows for two slots after a binding', `{{ text }}${both}`, 'ab||ab', 'Ab||Ab'],
    ['rows for two slots after an if', `<@if on><p>yes</p></@if>${both}`, 'ab||ab', 'Ab||Ab'],
    ['titles with details', details, 'ab||', 'Ab||'],
    ['a bound slot name', each('rows', '<p slot="{{ x.slot }}">{{ x.n }}</p>'), 'a||b', 'A||b'],
  ]) {
    await play(label, child, content, first, [
      [edit, edited],
      [copy, edited],
    ]);
  }

  const mixed = each('rows', '<p>{{ x.n }}</p><@if id><h2 slot="title">{{ x.n }}</h2></@if>');
  await play('rows with something for each slot', child, mixed, 'ab|ab|', []);

  // $slots.has() doesn't count the place of a block that shows nothing.
  for (const on of [true, false]) {
    const { card, app } = mountWithContent(child, `<@if ${on ? 'id' : 'on'}><h2 slot="title">T</h2></@if>`);
    assert.strictEqual(card().$slots.has('title'), on);
    assert.strictEqual(card().$slots.has('foot'), false);
    assert.strictEqual(card().$slots.has(), false, 'nothing is passed to the default slot');
    app.unmount();
  }
  console.log('  ✅ a block around elements for a named slot keeps rendering into that slot.');
}

testSlotsHasDefaultAndNamed();
testSlotsHasEmpty();
await testContentThatRendersLater();
await testContentThatShowsNothing();
await testBlocksForNamedSlots();

console.log('✅ All slot content tests passed.');
