/**
 * @file eventTiming.test.js
 * @description `.debounce(ms)` and `.throttle(ms)` on event bindings (#2581).
 *
 * Every behaviour runs on both render paths, because each has its own binder:
 * a compiled element keeps the listener it was created with, while the string
 * renderer rebinds its listeners on every update.
 */
import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import { cleanup, compileComponent } from '../../benches/support/compileFixture.js';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { parseAttributes } from '../../lib/compiler/parser/htmlTree.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';

const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
const clock = { now: 0, timers: new Map(), nextId: 1 };

/**
 * Puts the delays these tests use on a clock they control. Shorter timers belong
 * to the framework and the DOM, and keep running on the real one.
 */
function installClock() {
  globalThis.setTimeout = (run, delay = 0, ...args) => {
    if (delay < 50) return real.setTimeout(run, delay, ...args);
    const id = `fake-${clock.nextId++}`;
    clock.timers.set(id, { run, at: clock.now + delay });
    return id;
  };
  globalThis.clearTimeout = (id) => (clock.timers.delete(id) ? undefined : real.clearTimeout(id));
}

/**
 * Moves the clock, running each due timer in order.
 * @param {number} ms - How far to move.
 */
function advance(ms) {
  const end = clock.now + ms;
  for (;;) {
    const [id, next] = [...clock.timers].sort((a, b) => a[1].at - b[1].at)[0] || [];
    if (!next || next.at > end) break;
    clock.timers.delete(id);
    clock.now = next.at;
    next.run();
  }
  clock.now = end;
}

// Only events the string renderer delegates are used here. It leaves any other
// one in an "@event" attribute, and happy-dom, unlike a browser, ends an
// attribute's name at "(". The parity e2e suite covers those.
const SOURCE = `<state q="''" log="[]" parent="0" shown="true" rows="[{ id: 'a' }, { id: 'b' }]" />
<action name="note"> state.log = [...state.log, args[0]]; </action>
<section @click="parent = parent + 1">
  <form>
    <input id="search" data-ax-bind="q" @input.debounce(300)="note(q)" />
  </form>
  <input id="live" @input.throttle(100)="note(event.target.value)" />
  <a id="link" href="#x" @click.prevent.stop.debounce(300)="note('link')"><b>link</b></a>
  <div id="self" @click.self.debounce(300)="note('self')"><i>inner</i></div>
  <input id="keys" @keydown.enter.debounce(300)="note('enter')" />
  <button id="once-debounce" @click.once.debounce(300)="note('once')">once</button>
  <button id="once-throttle" @click.once.throttle(100)="note('once')">once</button>
  <p id="panel" @change.outside.debounce(300)="note('outside')">panel</p>
  <@switch shown>
    <@case true><button id="conditional" @click.debounce(300)="note('conditional')">shown</button></@case>
    <@default><b>hidden</b></@default>
  </@switch>
  <ul>
    <@for row in rows key="row.id"><li><button class="row" @click.debounce(300)="note(row.id)">{{ row.id }}</button></li></@for>
  </ul>
  <p id="log">{{ log.join(',') }}</p>
</section>`;

let sequence = 0;

/**
 * Mounts a component on one render path.
 * @param {boolean} compiled - Whether to keep the render program.
 * @param {string} [source] - Component source.
 * @returns {object} The component, its state and helpers.
 */
function mount(compiled, source = SOURCE) {
  const ComponentClass = compileComponent(source, `EventTiming${sequence++}`);
  assert.ok(ComponentClass.__axProgram, 'the template must compile');
  if (!compiled) delete ComponentClass.__axProgram;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const component = new ComponentClass({}, {});
  component.mount(host);
  return {
    component,
    state: component.state,
    log: () => Array.from(component.state.log),
    find: (selector) => host.querySelector(selector),
    findAll: (selector) => [...host.querySelectorAll(selector)],
    unmount() {
      component.unmount();
      host.remove();
    },
  };
}

/**
 * Dispatches a bubbling, cancelable event.
 * @param {Element} element - The target.
 * @param {string} type - The event name.
 * @param {object} [init] - Extra event fields.
 * @returns {Event} The dispatched event.
 */
function fire(element, type, init = {}) {
  const EventClass = type.startsWith('key') ? KeyboardEvent : Event;
  const event = new EventClass(type, { bubbles: true, cancelable: true, ...init });
  element.dispatchEvent(event);
  return event;
}

/**
 * Types a value the way a keystroke does.
 * @param {HTMLInputElement} input - The input.
 * @param {string} value - Its new value.
 */
function type(input, value) {
  input.value = value;
  fire(input, 'input');
}

const BEHAVIOURS = {
  async 'debounce runs once after the last event, and data-ax-bind writes every one'({ view }) {
    const input = view.find('#search');
    for (const value of ['a', 'ab', 'abc']) {
      type(input, value);
      assert.equal(view.state.q, value, 'state must not wait for the debounce');
      // The render rebinds the string path's listeners while the handler waits.
      await view.component.$nextTick();
      advance(200);
    }
    assert.deepEqual(view.log(), []);
    advance(99);
    assert.deepEqual(view.log(), []);
    advance(1);
    assert.deepEqual(view.log(), ['abc']);
    advance(1000);
    assert.deepEqual(view.log(), ['abc']);
  },

  async 'a form reset still writes the bound state back'({ view }) {
    type(view.find('#search'), 'typed');
    advance(300);
    await view.component.$nextTick();
    view.find('form').reset();
    await new Promise((resolve) => real.setTimeout(resolve, 5));
    await view.component.$nextTick();
    assert.equal(view.state.q, '');
    advance(300);
    assert.deepEqual(view.log(), ['typed'], 'a reset is not an input event');
  },

  async 'throttle runs the first event at once and the latest when the time is up'({ view }) {
    const input = view.find('#live');
    type(input, '1');
    assert.deepEqual(view.log(), ['1']);
    await view.component.$nextTick();
    advance(30);
    type(input, '2');
    advance(30);
    type(input, '3');
    advance(39);
    assert.deepEqual(view.log(), ['1']);
    advance(1);
    assert.deepEqual(view.log(), ['1', '3']);

    // The trailing run starts a wait of its own.
    advance(20);
    type(input, '4');
    assert.deepEqual(view.log(), ['1', '3']);
    advance(80);
    assert.deepEqual(view.log(), ['1', '3', '4']);

    advance(500);
    assert.deepEqual(view.log(), ['1', '3', '4'], 'nothing runs without a new event');
    type(input, '5');
    assert.deepEqual(view.log(), ['1', '3', '4', '5']);
    advance(500);
    assert.deepEqual(view.log(), ['1', '3', '4', '5'], 'a single event runs once');
  },

  '.prevent and .stop act on every event, not after the delay'({ view }) {
    const link = view.find('#link');
    for (let i = 0; i < 3; i++) assert.equal(fire(link, 'click').defaultPrevented, true);
    assert.equal(view.state.parent, 0, '.stop must keep the event from the parent');
    assert.deepEqual(view.log(), []);
    advance(300);
    assert.deepEqual(view.log(), ['link']);
  },

  'an event a filter rejects neither runs the handler nor restarts its delay'({ view }) {
    fire(view.find('#self i'), 'click');
    advance(300);
    assert.deepEqual(view.log(), []);
    fire(view.find('#self'), 'click');
    advance(200);
    fire(view.find('#self i'), 'click');
    advance(100);
    assert.deepEqual(view.log(), ['self']);

    fire(view.find('#keys'), 'keydown', { key: 'Enter' });
    advance(200);
    fire(view.find('#keys'), 'keydown', { key: 'a' });
    advance(100);
    assert.deepEqual(view.log(), ['self', 'enter']);
  },

  '.once counts handler runs'({ view }) {
    // The second event restarts the delay, so the first did not use up `.once`.
    fire(view.find('#once-debounce'), 'click');
    advance(200);
    fire(view.find('#once-debounce'), 'click');
    advance(200);
    assert.deepEqual(view.log(), []);
    advance(100);
    assert.deepEqual(view.log(), ['once']);
    fire(view.find('#once-debounce'), 'click');
    advance(300);
    assert.deepEqual(view.log(), ['once']);

    view.state.log = [];
    fire(view.find('#once-throttle'), 'click');
    fire(view.find('#once-throttle'), 'click');
    advance(100);
    fire(view.find('#once-throttle'), 'click');
    assert.deepEqual(view.log(), ['once']);
  },

  '.outside can be debounced'({ view }) {
    fire(view.find('#panel'), 'change');
    advance(300);
    assert.deepEqual(view.log(), []);
    fire(document.body, 'change');
    fire(document.body, 'change');
    advance(300);
    assert.deepEqual(view.log(), ['outside']);
  },

  async 'removing an element cancels its waiting handler'({ view }) {
    fire(view.find('#conditional'), 'click');
    view.state.shown = false;
    await view.component.$nextTick();
    assert.ok(!view.find('#conditional'));
    advance(300);
    assert.deepEqual(view.log(), []);
  },

  async 'each list row waits on its own, and a removed row is cancelled'({ view }) {
    const [a, b] = view.findAll('.row');
    fire(a, 'click');
    fire(b, 'click');
    view.state.rows = view.state.rows.filter((row) => row.id !== 'a');
    await view.component.$nextTick();
    assert.equal(view.findAll('.row').length, 1);
    advance(300);
    assert.deepEqual(view.log(), ['b']);
  },

  'unmounting cancels every waiting handler'({ view }) {
    const { state } = view;
    type(view.find('#search'), 'abc');
    type(view.find('#live'), '1');
    type(view.find('#live'), '2');
    fire(view.findAll('.row')[0], 'click');
    fire(document.body, 'change');
    assert.deepEqual(Array.from(state.log), ['1']);
    const search = view.find('#search');
    view.unmount();
    assert.equal(clock.timers.size, 0, 'no timer may outlive the component');
    // A browser fires blur and change on a focused control as it is removed.
    fire(search, 'input');
    fire(document.body, 'change');
    assert.doesNotThrow(() => advance(1000));
    assert.deepEqual(Array.from(state.log), ['1']);
  },
};

/** Runs every behaviour on both render paths. */
async function testBehaviours() {
  for (const compiled of [true, false]) {
    for (const [name, run] of Object.entries(BEHAVIOURS)) {
      const view = mount(compiled);
      try {
        await view.component.$nextTick();
        await run({ view });
      } catch (error) {
        error.message = `${compiled ? 'compiled' : 'string'} path: ${name}\n${error.message}`;
        throw error;
      }
      if (view.component.$isMounted) view.unmount();
      assert.equal(clock.timers.size, 0, `${name}: a timer was left behind`);
    }
  }
}

/** `<@if>` exists only on the compiled path. */
async function testConditionalRemoval() {
  const view = mount(
    true,
    `<state shown="true" runs="0" />
<div><@if shown><button @click.debounce(300)="runs = runs + 1">Go</button></@if></div>`,
  );
  await view.component.$nextTick();
  fire(view.find('button'), 'click');
  view.state.shown = false;
  await view.component.$nextTick();
  assert.ok(!view.find('button'));
  assert.equal(clock.timers.size, 0, 'removing the element must clear its timer');
  advance(300);
  assert.equal(view.state.runs, 0);
  view.unmount();
}

/**
 * Compiles a template and collects what the build says about it.
 * @param {string} modifiers - What follows `@click`.
 * @returns {{error: Error|null, warnings: string[]}} The build error and warnings.
 */
function build(modifiers) {
  const warnings = [];
  const { warn } = console;
  console.warn = (message) => warnings.push(String(message));
  let error = null;
  try {
    const parser = new ComponentParser(new StyleProcessor());
    parser.config = {};
    const template = `<button @click${modifiers}="bump()">Go</button>`;
    parser.extractTemplate(template, {}, 'Example', 'example.component.js', {}, {}, { bump: '' });
  } catch (thrown) {
    error = thrown;
  } finally {
    console.warn = warn;
  }
  return { error, warnings };
}

/** A delay the runtime could not use fails the build and says why. */
function testDiagnostics() {
  const invalid = {
    '.debounce': /it has no delay/,
    '.throttle()': /it has no delay/,
    '.debounce(abc)': /"abc" is not a whole number of milliseconds/,
    '.debounce(-1)': /"-1" is not a whole number/,
    '.throttle(1.5)': /"1\.5" is not a whole number/,
    '.debounce(0)': /"0" is not a whole number/,
    '.debounce(300ms)': /"300ms" is not a whole number/,
    '.debounce({{ 300 }})': /is not a whole number/,
    // setTimeout overflows above this and would run the handler at once.
    '.debounce(2147483648)': /from 1 to 2147483647/,
    '.debounce(300': /closed pair of parentheses/,
    '.debounce( 300 )': /closed pair of parentheses without spaces/,
    '.debounce(300)x': /closed pair of parentheses/,
    '.debounce(300).throttle(100)': /already has \.debounce\(300\)/,
    '.debounce(100).stop.debounce(200)': /already has \.debounce\(100\)/,
  };
  for (const [modifiers, reason] of Object.entries(invalid)) {
    const { error, warnings } = build(modifiers);
    assert.equal(error?.code, AvenxErrorCodes.COMPILER_INVALID_EVENT_TIMING, modifiers);
    assert.match(error.message, reason, modifiers);
    assert.deepEqual(warnings, [], `${modifiers} must be reported once`);
  }

  for (const modifiers of ['.debounce(1)', '.throttle(2147483647)', '.stop.debounce(300).prevent.once']) {
    assert.deepEqual(build(modifiers), { error: null, warnings: [] }, modifiers);
  }

  const { error, warnings } = build('.debounc(300)');
  assert.equal(error, null);
  assert.match(warnings.join('\n'), /AVX_W61.*Did you mean "\.debounce"\?/);
}

/** A component tag keeps the argument in its listener's name. */
function testComponentTags() {
  assert.deepEqual(parseAttributes('@change.debounce(50).stop="save()" title="a (b)" plain'), {
    '@change.debounce(50).stop': 'save()',
    title: 'a (b)',
    plain: 'true',
  });
}

console.log('🧪 Testing .debounce and .throttle event modifiers...');
installClock();
try {
  testDiagnostics();
  testComponentTags();
  await testBehaviours();
  await testConditionalRemoval();
  console.log('  ✅ Event timing tests passed!');
} finally {
  Object.assign(globalThis, real);
  cleanup();
}
