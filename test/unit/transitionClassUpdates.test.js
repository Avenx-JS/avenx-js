/**
 * @file transitionClassUpdates.test.js
 * @description Updating an element's attributes while a transition runs on it.
 *
 * The author's classes and the transition's classes share one `class` attribute. An update
 * applies the new classes of the author and leaves the transition's until it ends.
 *
 * Every case runs on both render paths. The string path is reached with a dynamic component
 * tag, which the compiler refuses, because `<@for>` is only rewritten for the string renderer
 * when the whole template falls back. Durations are 20 s, longer than any machine takes: each
 * phase is ended by the test.
 */
import assert from 'assert';
import '../helpers/register-happy-dom.js';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadComponent } from '../../lib/core/tooling/loadComponent.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { enter, leave, move } from '../../lib/core/renderer/transitions.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-transition-class-'));
const LONG = 'style="transition-duration: 20s"';
let seq = 0;

/** Lets queued updates run. */
async function settle() {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * @param {Element} el - An element.
 * @returns {string} Its classes, sorted.
 */
const classes = (el) => [...el.classList].sort().join(' ');

/**
 * Waits until a transition phase has reached its `-to` class.
 * @param {Element} el - The animating element.
 * @param {'enter'|'leave'} phase - The phase.
 */
async function started(el, phase) {
  for (let i = 0; i < 400 && !el.classList.contains(`fade-${phase}-to`); i++) await settle();
  assert.ok(el.classList.contains(`fade-${phase}-to`), `${phase} never started: ${el.className}`);
}

/**
 * Ends the running transition as the browser does.
 * @param {Element} el - The animating element.
 */
async function end(el) {
  el.dispatchEvent(new window.Event('transitionend'));
  await settle();
}

/**
 * Compiles one file and returns its class.
 * @param {string} name - Kebab-case file name.
 * @param {string} source - Avenx source.
 * @param {'component'|'page'} kind - File kind.
 * @returns {Function} The class.
 */
function load(name, source, kind) {
  const file = path.join(dir, `${name}.${kind}.js`);
  fs.writeFileSync(file, source);
  return loadComponent(file, { config: { logging: { silent: true } } });
}

/**
 * Mounts a page whose template sits in one root element.
 * @param {boolean} compiled - Which render path to use.
 * @param {string} state - Attributes of `<state>`.
 * @param {string} template - What the root element holds.
 * @param {string} [styles] - The page's stylesheet.
 * @returns {Promise<object>} The app, the page state and a query helper.
 */
async function mount(compiled, state, template, styles = '') {
  document.body.innerHTML = '<div id="app"></div>';
  const app = new AvenxApp({ target: '#app' });
  app.register('ChildBox', load('child-box', '<i>{{ props.id }}</i>', 'component'));
  const fallback = compiled ? '' : '<Component :is="none" />';
  const source = `<state none="null" ${state} /><div>${fallback}${template}</div>`;
  const name = `transition-class${seq++}`;
  if (styles) fs.writeFileSync(path.join(dir, `${name}.page.css`), styles);
  const Page = load(name, source, 'page');
  assert.strictEqual(Boolean(Page.__axProgram), compiled, 'the template must take the path under test');
  app.registerPage('Page', Page);
  app.mountPage('Page');
  await settle();
  return { app, state: app.activePage.state, all: (selector) => [...document.querySelectorAll(selector)] };
}

const SHOW = `<transition name="fade"><p data-ax-show="on" class="box c{{ n }}" ${LONG}>x</p></transition>`;

/** @type {Array<[string, function(boolean): Promise<void>]>} */
const cases = [
  [
    'an interpolated class changes during enter and leave',
    async (compiled) => {
      const t = await mount(compiled, 'on="false" n="0"', SHOW);
      const [el] = t.all('p');
      t.state.on = true;
      await started(el, 'enter');
      t.state.n = 1;
      await settle();
      assert.strictEqual(classes(el), 'box c1 fade-enter-active fade-enter-to');
      t.state.n = 2;
      await settle();
      assert.strictEqual(classes(el), 'box c2 fade-enter-active fade-enter-to');
      await end(el);
      assert.strictEqual(classes(el), 'box c2');

      t.state.on = false;
      await started(el, 'leave');
      t.state.n = 3;
      await settle();
      assert.strictEqual(classes(el), 'box c3 fade-leave-active fade-leave-to');
      assert.notStrictEqual(el.style.display, 'none');
      await end(el);
      assert.strictEqual(classes(el), 'box c3');
      assert.strictEqual(el.style.display, 'none');
      assert.strictEqual(el._transitionClasses, undefined, 'nothing is kept once it ended');
      t.app.unmount();
    },
  ],
  [
    'an update in the same flush as the start keeps the first classes',
    async (compiled) => {
      const t = await mount(compiled, 'on="false" n="0"', SHOW);
      const [el] = t.all('p');
      t.state.on = true;
      t.state.n = 1;
      await started(el, 'enter');
      assert.strictEqual(classes(el), 'box c1 fade-enter-active fade-enter-to');
      t.app.unmount();
    },
  ],
  [
    'a hidden element stays hidden, and one that is leaving stays one element',
    async (compiled) => {
      const t = await mount(compiled, 'on="true" n="0"', SHOW + '<b>{{ n }}</b>');
      const [el] = t.all('p');
      t.state.on = false;
      await started(el, 'leave');
      t.state.n = 1;
      await settle();
      assert.deepStrictEqual(t.all('p'), [el]);
      await end(el);
      t.state.n = 2;
      await settle();
      assert.deepStrictEqual(t.all('p'), [el]);
      assert.strictEqual(el.style.display, 'none');
      assert.strictEqual(classes(el), 'box c2', 'it does not leave a second time');
      t.app.unmount();
    },
  ],
  [
    'a leave turned into an enter',
    async (compiled) => {
      const t = await mount(compiled, 'on="true" n="0"', SHOW);
      const [el] = t.all('p');
      t.state.on = false;
      await started(el, 'leave');
      t.state.n = 1;
      t.state.on = true;
      await started(el, 'enter');
      assert.strictEqual(classes(el), 'box c1 fade-enter-active fade-enter-to');
      assert.notStrictEqual(el.style.display, 'none', 'the interrupted leave does not hide it');
      t.state.on = false;
      await started(el, 'leave');
      assert.strictEqual(classes(el), 'box c1 fade-leave-active fade-leave-to');
      await end(el);
      assert.strictEqual(classes(el), 'box c1');
      assert.strictEqual(el.style.display, 'none');
      t.app.unmount();
    },
  ],
  [
    'data-ax-class with a string or an object',
    async (compiled) => {
      const t = await mount(
        compiled,
        'on="false" value="\'a\'"',
        `<transition name="fade"><p data-ax-show="on" class="box" data-ax-class="value" ${LONG}>x</p></transition>`,
      );
      const [el] = t.all('p');
      t.state.on = true;
      await started(el, 'enter');
      t.state.value = 'b fade-enter-active';
      await settle();
      assert.strictEqual(classes(el), 'b box fade-enter-active fade-enter-to');
      t.state.value = { c: true, b: false };
      await settle();
      assert.strictEqual(classes(el), 'box c fade-enter-active fade-enter-to', 'the transition still needs the class');
      t.state.value = { d: true, 'fade-enter-to': true };
      await settle();
      await end(el);
      assert.strictEqual(classes(el), 'box d fade-enter-to', 'the author has this one as well');
      t.state.value = '';
      await settle();
      assert.strictEqual(classes(el), 'box');
      t.app.unmount();
    },
  ],
  [
    'an author class with the name of a transition class',
    async (compiled) => {
      const t = await mount(
        compiled,
        'on="false" n="0"',
        `<transition name="fade"><p data-ax-show="on" class="fade-enter-active c{{ n }}" ${LONG}>x</p></transition>`,
      );
      const [el] = t.all('p');
      t.state.on = true;
      await started(el, 'enter');
      await end(el);
      assert.strictEqual(classes(el), 'c0 fade-enter-active');
      t.app.unmount();
    },
  ],
  [
    'a generated @css class',
    async (compiled) => {
      const t = await mount(
        compiled,
        'on="false" n="0"',
        `<transition name="fade"><p data-ax-show="on" class="c{{ n }}" @css card ${LONG}>x</p></transition>`,
        '<@css>card { color: red; }</@css>',
      );
      const [el] = t.all('p');
      const generated = [...el.classList].filter((name) => name !== 'c0');
      assert.strictEqual(generated.length, 1, el.className);
      t.state.on = true;
      await started(el, 'enter');
      t.state.n = 1;
      await settle();
      assert.strictEqual(classes(el), ['c1', ...generated, 'fade-enter-active', 'fade-enter-to'].sort().join(' '));
      await end(el);
      assert.strictEqual(classes(el), ['c1', ...generated].sort().join(' '));
      t.app.unmount();
    },
  ],
  [
    'an element without a class of its own',
    async (compiled) => {
      const t = await mount(
        compiled,
        'on="false" n="0"',
        `<transition name="fade"><p data-ax-show="on" title="{{ n }}" ${LONG}>x</p></transition>`,
      );
      const [el] = t.all('p');
      t.state.on = true;
      await started(el, 'enter');
      t.state.n = 1;
      await settle();
      assert.strictEqual(el.title, '1');
      assert.strictEqual(classes(el), 'fade-enter-active fade-enter-to');
      await end(el);
      assert.strictEqual(classes(el), '');
      t.app.unmount();
    },
  ],
  [
    'rows of a list that enter and move',
    async (compiled) => {
      const t = await mount(
        compiled,
        "items=\"[{ id: 1, c: 'a' }, { id: 2, c: 'a' }]\"",
        `<ul><@for item in items key="item.id" transition="fade"><li class="{{ item.c }}" ${LONG}>{{ item.id }}</li></@for></ul>`,
      );
      // The string renderer also animates the first rows in.
      for (const row of t.all('li')) row._cleanupTransition?.();
      const [first, second] = t.all('li');
      t.state.items = [
        { id: 2, c: 'b' },
        { id: 1, c: 'b' },
        { id: 3, c: 'b' },
      ];
      await settle();
      assert.deepStrictEqual(t.all('li').slice(0, 2), [second, first]);
      const third = t.all('li')[2];
      await started(third, 'enter');
      const moving = [first, second].filter((row) => row.classList.contains('fade-move'));
      assert.ok(moving.length > 0, 'a row moved');
      t.state.items = [
        { id: 2, c: 'd' },
        { id: 1, c: 'd' },
        { id: 3, c: 'd' },
      ];
      await settle();
      assert.strictEqual(classes(third), 'd fade-enter-active fade-enter-to');
      for (const row of moving) assert.strictEqual(classes(row), 'd fade-move');
      for (const row of t.all('li')) await end(row);
      assert.deepStrictEqual(t.all('li').map(classes), ['d', 'd', 'd']);
      t.app.unmount();
    },
  ],
  [
    'the host of a component whose key changed',
    async (compiled) => {
      const t = await mount(
        compiled,
        'sel="1" n="0"',
        '<transition name="fade"><ChildBox :id="sel" :key="sel" class="c{{ n }}" /></transition><b>{{ n }}</b>',
      );
      const [host] = t.all('[data-avenx-comp="ChildBox"]');
      // Only the string path puts `class` on the host. The compiled one passes it as a prop.
      const author = (name) => (compiled ? [] : [name]);
      classes(host)
        .replace(/\bc\d\b/, '')
        .trim();
      // happy-dom reads the duration from the inline style, which a parent render resets.
      const computed = window.getComputedStyle;
      window.getComputedStyle = (el, ...rest) =>
        el === host ? { transitionDuration: '20s' } : computed.call(window, el, ...rest);
      try {
        t.state.sel = 2;
        await started(host, 'leave');
        t.state.n = 1;
        await settle();
        assert.strictEqual(classes(host), [...author('c1'), 'fade-leave-active fade-leave-to'].join(' '));
        await end(host);
        await started(host, 'enter');
        t.state.n = 2;
        await settle();
        assert.strictEqual(classes(host), [...author('c2'), 'fade-enter-active fade-enter-to'].join(' '));
        await end(host);
        assert.strictEqual(classes(host), author('c2').join(' '));
      } finally {
        window.getComputedStyle = computed;
      }
      t.app.unmount();
    },
  ],
];

/** Author classes and styles around `enter`, `leave` and `move` called directly. */
function testDriver() {
  const el = document.createElement('p');
  document.body.appendChild(el);

  el.className = 'fade-leave box';
  enter(el, 'fade');
  leave(el, 'fade', () => {});
  assert.strictEqual(classes(el), 'box fade-leave fade-leave-active', 'the interrupted enter leaves nothing behind');
  el._cleanupTransition();
  assert.strictEqual(classes(el), 'box fade-leave');

  const matchMedia = window.matchMedia;
  window.matchMedia = () => ({ matches: true });
  try {
    leave(el, 'fade', () => {});
    assert.strictEqual(classes(el), 'box fade-leave', 'reduced motion takes no class of the author');
  } finally {
    window.matchMedia = matchMedia;
  }

  el.style.transitionDuration = '20s';
  el.style.transform = 'scale(1)';
  move(el, 'fade', { dx: 5, dy: 0 });
  assert.strictEqual(el.style.transform, 'translate(5px, 0px)');
  el._cleanupMoveTransition();
  assert.strictEqual(el.style.transform, 'scale(1)');
  assert.strictEqual(el.style.transitionDuration, '20s');

  move(el, 'fade', { dx: 5, dy: 0 });
  el.setAttribute('style', 'transform: scale(2); transition-duration: 10s');
  el._cleanupMoveTransition();
  assert.strictEqual(el.style.transform, 'scale(2)', 'a style written during the move is the one that stays');
  assert.strictEqual(el.style.transitionDuration, '10s');
}

let failed = 0;
for (const [name, run] of cases) {
  for (const compiled of [true, false]) {
    try {
      await run(compiled);
      console.log(`  ✅ ${name} (${compiled ? 'compiled' : 'string'})`);
    } catch (error) {
      failed++;
      console.error(`  ❌ ${name} (${compiled ? 'compiled' : 'string'})\n`, error);
    }
  }
}
testDriver();
fs.rmSync(dir, { recursive: true, force: true });
assert.strictEqual(failed, 0, `${failed} transition class case(s) failed`);
console.log('✅ transition class update tests passed');
