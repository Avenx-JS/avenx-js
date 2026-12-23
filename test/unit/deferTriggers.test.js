import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import { compileComponent } from '../../benches/support/compileFixture.js';
import { parseDeferTriggers } from '../../lib/compiler/utils/deferTriggers.js';
import { buildTemplateIR } from '../../lib/compiler/ir/build.js';
import { lowerToProgram } from '../../lib/compiler/ir/lower.js';
import { processDefer } from '../../lib/compiler/parser/directives/defer.js';
import { DeferBinding } from '../../lib/core/renderer/program/blocks.js';
import { DeferManager } from '../../lib/core/renderer/deferManager.js';
import { tracer } from '../../lib/core/trace/tracer.js';
import { TraceRecorder } from '../../lib/core/trace/recorder.js';
import { TraceNodeType } from '../../lib/core/trace/schema.js';
import { formatNode, formatTrace } from '../../lib/core/trace/format.js';

assert.deepEqual(parseDeferTriggers('VISIBLE; interaction; 200 ms'), ['visible', 'interaction', 'timer(200)']);
for (const value of ['ready', "text.includes(';')", '(() => { return ready; })()', 'count &gt; 0']) {
  assert.equal(parseDeferTriggers(value), null, 'semicolons inside an expression are not trigger separators');
}
for (const value of ['idle', 'visible', 'hover', 'click', 'interaction', 'timer(5)', '5ms', 'media(min-width: 1024px)']) {
  assert.deepEqual(parseDeferTriggers(value), [value]);
}
assert.deepEqual(parseDeferTriggers('visible; MEDIA(min-width: 1024px)'), ['visible', 'media(min-width: 1024px)']);

const source = '<@defer when="visible; interaction; 20 ms"><span>Loaded</span></@defer>';
const built = buildTemplateIR(source);
assert.equal(built.refusal, null);
assert.deepEqual(built.ir.children[0].when, ['visible', 'interaction', 'timer(20)']);
const lowered = lowerToProgram(built.ir);
assert.equal(lowered.refusal, null);
assert.deepEqual(lowered.program.ops[0].when, ['visible', 'interaction', 'timer(20)']);
assert.equal(lowered.expressions.length, 0, 'a trigger list is never compiled as an expression');
assert.match(processDefer(source), /data-ax-defer-when="visible; interaction; timer\(20\)"/);
assert.match(processDefer('<@defer when="text.includes(\';\')"><p>yes</p></@defer>'), /includes/);
for (const value of [
  'visible; rows.length',
  'visible; VISIBLE',
  'timer(20); 20 ms',
  'idle;',
  ';click',
  'click; timer(delay)',
  'click; media()',
  'media(min-width: 1024px); MEDIA(min-width: 1024px)',
]) {
  for (const compile of [
    parseDeferTriggers,
    (when) => buildTemplateIR(`<@defer when="${when}"><p>x</p></@defer>`),
    (when) => processDefer(`<@defer when="${when}"><p>x</p></@defer>`),
  ]) {
    assert.throws(
      () => compile(value),
      (error) => error.code === 'AVX_C34' && error.message.includes(value),
    );
  }
}

/**
 * Runs a lifecycle scenario with deterministic subscription callbacks.
 * @param {Function} run - Scenario using the subscriptions.
 * @param {boolean} [synchronous] - Whether observing immediately reports visible.
 */
function subscriptions(run, synchronous = false) {
  const timers = new Map();
  const idles = new Map();
  const observers = [];
  const callbacks = [];
  const listeners = new Set();
  let serial = 0;
  const saved = {
    timer: globalThis.setTimeout,
    clear: globalThis.clearTimeout,
    idle: globalThis.requestIdleCallback,
    cancel: globalThis.cancelIdleCallback,
    observer: globalThis.IntersectionObserver,
    windowIdle: window.requestIdleCallback,
    windowCancel: window.cancelIdleCallback,
    add: window.EventTarget.prototype.addEventListener,
    remove: window.EventTarget.prototype.removeEventListener,
  };
  globalThis.setTimeout = (callback) => {
    callbacks.push(callback);
    timers.set(++serial, callback);
    return serial;
  };
  globalThis.clearTimeout = (handle) => timers.delete(handle);
  globalThis.requestIdleCallback = window.requestIdleCallback = (callback) => {
    callbacks.push(callback);
    idles.set(++serial, callback);
    return serial;
  };
  globalThis.cancelIdleCallback = window.cancelIdleCallback = (handle) => idles.delete(handle);
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.active = true;
      observers.push(this);
    }
    observe(target) {
      this.target = target;
      if (synchronous) this.callback([{ isIntersecting: true }]);
    }
    disconnect() {
      this.active = false;
    }
  };
  window.EventTarget.prototype.addEventListener = function (type, listener, ...rest) {
    if (type === 'click' || type === 'mouseenter') listeners.add(listener);
    return saved.add.call(this, type, listener, ...rest);
  };
  window.EventTarget.prototype.removeEventListener = function (type, listener, ...rest) {
    listeners.delete(listener);
    return saved.remove.call(this, type, listener, ...rest);
  };
  try {
    run({ timers, idles, observers, callbacks, listeners });
  } finally {
    globalThis.setTimeout = saved.timer;
    globalThis.clearTimeout = saved.clear;
    globalThis.requestIdleCallback = saved.idle;
    globalThis.cancelIdleCallback = saved.cancel;
    globalThis.IntersectionObserver = saved.observer;
    window.requestIdleCallback = saved.windowIdle;
    window.cancelIdleCallback = saved.windowCancel;
    window.EventTarget.prototype.addEventListener = saved.add;
    window.EventTarget.prototype.removeEventListener = saved.remove;
  }
}

/**
 * Creates the same placeholder/content lifecycle on each rendering path.
 * @param {string} engine - Compiled or fallback.
 * @param {string[]} triggers - Subscriptions to arm.
 * @returns {object} The fixture and its lifecycle operations.
 */
function fixture(engine, triggers) {
  const root = document.createElement('section');
  document.body.appendChild(root);
  let update;
  let dispose;
  if (engine === 'compiled') {
    const anchor = document.createTextNode('');
    root.appendChild(anchor);
    const binding = new DeferBinding(
      anchor,
      (block) => ({
        usable: true,
        create() {
          const fragment = document.createDocumentFragment();
          const span = document.createElement('span');
          span.className = block.name;
          span.textContent = block.name;
          fragment.appendChild(span);
          return fragment;
        },
        dispose() {},
      }),
      [{ name: 'loaded' }, { name: 'waiting' }],
      null,
    );
    update = () => binding.update({ when: triggers, b: 0, ph: 1 }, () => false);
    dispose = () => binding.dispose();
  } else {
    root.innerHTML = processDefer(
      `<@defer when="${triggers.join('; ')}"><@placeholder><span class="waiting">waiting</span></@placeholder><span class="loaded">loaded</span></@defer>`,
    );
    const manager = new DeferManager(null, { render: (markup) => markup });
    update = () => manager.process(root, {}, {});
    dispose = () => manager.destroy();
  }
  return { root, update, dispose };
}

for (const engine of ['compiled', 'fallback']) {
  for (const winner of ['visible', 'interaction', 'timer', 'idle', 'unmount']) {
    subscriptions((api) => {
      const { root, update, dispose } = fixture(engine, ['visible', 'interaction', 'timer(4000)', 'idle']);
      try {
        update();
        update();
        assert.equal(root.querySelector('.loaded'), null);
        assert.equal(api.observers.length, 1, 'an update cannot rearm existing subscriptions');
        assert.equal(api.timers.size, 1);
        assert.equal(api.idles.size, 1);
        const observer = api.observers[0];
        if (winner === 'unmount') dispose();
        else if (winner === 'visible') observer.callback([{ isIntersecting: true }]);
        else if (winner === 'interaction') observer.target.dispatchEvent(new window.Event('click', { bubbles: true }));
        else if (winner === 'timer') [...api.timers.values()][0]();
        else [...api.idles.values()][0]();
        assert.equal(api.timers.size, 0, `${engine}: all timers are cancelled on ${winner}`);
        assert.equal(api.idles.size, 0, `${engine}: all idle callbacks are cancelled on ${winner}`);
        assert.equal(api.listeners.size, 0, `${engine}: all listeners are removed on ${winner}`);
        assert.equal(observer.active, false);
        for (const callback of api.callbacks) callback();
        observer.callback([{ isIntersecting: true }]);
        assert.equal(
          root.querySelectorAll('.loaded').length,
          winner === 'unmount' ? 0 : 1,
          'late callbacks cannot mount twice',
        );
        if (winner !== 'unmount') assert.equal(root.querySelector('.waiting'), null);
      } finally {
        dispose();
        root.remove();
      }
    });
  }
  subscriptions((api) => {
    const { root, update, dispose } = fixture(engine, ['visible', 'timer(4000)', 'idle']);
    try {
      update();
      assert.equal(root.querySelectorAll('.loaded').length, 1);
      assert.equal(api.observers[0].active, false, 'a synchronous observer is also released');
      assert.equal(api.timers.size + api.idles.size, 0, 'a synchronous winner prevents later subscriptions');
    } finally {
      dispose();
      root.remove();
    }
  }, true);
}

// --- Issue #2043: interaction and visible without <@placeholder> must not widen to parent ---

let deferSeq = 0;

/**
 * Mounts a compiled component on either the compiled or fallback rendering path.
 * @param {string} source - Component `.avenx` source.
 * @param {boolean} compiled - Whether to keep `__axProgram`.
 * @returns {{host: Element, component: object}} The mount.
 */
function mountDeferComponent(source, compiled) {
  const ComponentClass = compileComponent(source, `DeferScope${deferSeq++}`);
  const program = ComponentClass.__axProgram;
  if (!compiled) {
    delete ComponentClass.__axProgram;
  }
  const host = document.createElement('div');
  document.body.appendChild(host);
  const component = new ComponentClass({}, {});
  component.mount(host);
  ComponentClass.__axProgram = program;
  assert.equal(component.$compiled, compiled);
  return { host, component };
}

for (const compiled of [true, false]) {
  const engine = compiled ? 'compiled' : 'fallback';

  for (const trigger of ['interaction', 'click', 'hover']) {
    const source = `
      <state n="0" />
      <action name="bump">
        this.state.n = this.state.n + 1;
      </action>
      <div id="wrap">
        <p id="count">{{ n }}</p>
        <button id="far" @click="bump()">unrelated button</button>
        <@defer when="${trigger}">
          <p id="inter">interaction content</p>
        </@defer>
      </div>
    `;
    const { host, component } = mountDeferComponent(source, compiled);
    try {
      assert.equal(host.querySelector('#inter'), null, `${engine} (${trigger}, no placeholder): withheld initially`);
      const far = host.querySelector('#far');
      far.dispatchEvent(new window.Event('click', { bubbles: true }));
      far.dispatchEvent(new window.Event('mouseenter', { bubbles: true }));
      await component.$nextTick();
      assert.equal(
        host.querySelector('#count').textContent.trim(),
        '1',
        `${engine} (${trigger}): unrelated button still works`,
      );
      assert.equal(
        host.querySelector('#inter'),
        null,
        `${engine} (${trigger}, no placeholder): interacting with unrelated sibling must not reveal defer block`,
      );
    } finally {
      component.unmount();
      host.remove();
    }
  }

  {
    const withPlaceholderSource = `
      <state n="0" />
      <action name="bump">
        this.state.n = this.state.n + 1;
      </action>
      <div id="wrap">
        <p id="count">{{ n }}</p>
        <button id="far" @click="bump()">unrelated button</button>
        <@defer when="interaction">
          <@placeholder><p id="ph">hover or click me</p></@placeholder>
          <p id="inter">interaction content</p>
        </@defer>
      </div>
    `;
    const { host, component } = mountDeferComponent(withPlaceholderSource, compiled);
    try {
      assert.ok(host.querySelector('#ph'), `${engine} (interaction, with placeholder): placeholder shown`);
      assert.equal(host.querySelector('#inter'), null, `${engine} (interaction, with placeholder): content withheld`);
      const far = host.querySelector('#far');
      far.dispatchEvent(new window.Event('click', { bubbles: true }));
      await component.$nextTick();
      assert.equal(host.querySelector('#count').textContent.trim(), '1');
      assert.equal(
        host.querySelector('#inter'),
        null,
        `${engine} (interaction, with placeholder): unrelated button does not reveal`,
      );
      if (compiled) {
        host.querySelector('#ph').dispatchEvent(new window.Event('click', { bubbles: true }));
        assert.ok(
          host.querySelector('#inter'),
          `${engine} (interaction, with placeholder): clicking placeholder reveals content`,
        );
        assert.equal(host.querySelector('#ph'), null, `${engine} (interaction, with placeholder): placeholder removed`);
      }
    } finally {
      component.unmount();
      host.remove();
    }
  }

  subscriptions((api) => {
    const noPlaceholderVisible = `
      <div id="wrap">
        <p id="above">above</p>
        <@defer when="visible">
          <p id="vis">visible content</p>
        </@defer>
      </div>
    `;
    const { host, component } = mountDeferComponent(noPlaceholderVisible, compiled);
    try {
      const wrap = host.querySelector('#wrap');
      assert.equal(host.querySelector('#vis'), null, `${engine} (visible, no placeholder): withheld initially`);
      assert.equal(api.observers.length, 1);
      const target = api.observers[0].target;
      assert.ok(
        target && target !== wrap && target !== host,
        `${engine} (visible, no placeholder): observes block anchor, not parent`,
      );
      assert.equal(
        target.parentNode,
        wrap,
        `${engine} (visible, no placeholder): anchor lives inside parent at block position`,
      );
      api.observers[0].callback([{ isIntersecting: true }]);
      assert.ok(host.querySelector('#vis'), `${engine} (visible, no placeholder): reveals when anchor intersects`);
      assert.equal(api.observers[0].active, false);
      if (compiled) {
        assert.equal(
          target.parentNode,
          null,
          'compiled (visible, no placeholder): marker element is removed on reveal',
        );
      }
    } finally {
      component.unmount();
      host.remove();
    }
  });

  subscriptions((api) => {
    const withPlaceholderVisible = `
      <div id="wrap">
        <p id="above">above</p>
        <@defer when="visible">
          <@placeholder><p id="ph">waiting for visible</p></@placeholder>
          <p id="vis">visible content</p>
        </@defer>
      </div>
    `;
    const { host, component } = mountDeferComponent(withPlaceholderVisible, compiled);
    try {
      assert.ok(host.querySelector('#ph'));
      assert.equal(host.querySelector('#vis'), null);
      assert.equal(api.observers.length, 1);
      const ph = host.querySelector('#ph');
      if (compiled) {
        assert.equal(api.observers[0].target, ph, 'compiled (visible, with placeholder): observes placeholder element');
      } else {
        assert.ok(
          api.observers[0].target.contains(ph),
          'fallback (visible, with placeholder): observes defer container',
        );
      }
      api.observers[0].callback([{ isIntersecting: true }]);
      assert.ok(host.querySelector('#vis'));
      assert.equal(host.querySelector('#ph'), null);
    } finally {
      component.unmount();
      host.remove();
    }
  });
}

// Combined visible; interaction without placeholder reuses one marker and cleans it up on unmount.
subscriptions((api) => {
  const root = document.createElement('section');
  const unrelated = document.createElement('button');
  root.appendChild(unrelated);
  const anchor = document.createTextNode('');
  root.appendChild(anchor);
  document.body.appendChild(root);
  const binding = new DeferBinding(
    anchor,
    () => ({
      usable: true,
      create() {
        const fragment = document.createDocumentFragment();
        const span = document.createElement('span');
        span.className = 'loaded';
        fragment.appendChild(span);
        return fragment;
      },
      dispose() {},
    }),
    [{ name: 'loaded' }],
    null,
  );
  try {
    binding.update({ when: ['visible', 'interaction'], b: 0 }, () => false);
    assert.equal(api.observers.length, 1);
    const marker = api.observers[0].target;
    assert.notEqual(marker, root);
    assert.equal(marker.parentNode, root);
    unrelated.dispatchEvent(new window.Event('click', { bubbles: true }));
    assert.equal(root.querySelector('.loaded'), null);
    binding.dispose();
    assert.equal(marker.parentNode, null, 'marker element is removed on dispose');
    assert.equal(api.observers[0].active, false);
    assert.equal(api.listeners.size, 0);
  } finally {
    binding.dispose();
    root.remove();
  }
});

// --- Issue #2289: media(...) trigger on both compiled and fallback paths ---

for (const compiled of [true, false]) {
  const engine = compiled ? 'compiled' : 'fallback';
  const mediaSource = `
    <@defer when="media(min-width: 1024px)">
      <@placeholder><p id="ph">narrow placeholder</p></@placeholder>
      <p id="wide">wide content</p>
    </@defer>
  `;

  // 1. Matches at mount
  {
    const savedMatchMedia = window.matchMedia;
    let listenerCount = 0;
    window.matchMedia = () => ({
      matches: true,
      addEventListener() {
        listenerCount++;
      },
      removeEventListener() {},
    });
    try {
      const { host, component } = mountDeferComponent(mediaSource, compiled);
      try {
        assert.ok(host.querySelector('#wide'), `${engine} (media): loads immediately when matching at mount`);
        assert.equal(host.querySelector('#ph'), null, `${engine} (media): placeholder replaced when matching at mount`);
        assert.equal(listenerCount, 0, `${engine} (media): no listener attached when already matching`);
      } finally {
        component.unmount();
        host.remove();
      }
    } finally {
      window.matchMedia = savedMatchMedia;
    }
  }

  // 2. Starts matching later and stays loaded when it stops matching
  {
    const savedMatchMedia = window.matchMedia;
    const listeners = new Set();
    window.matchMedia = () => ({
      matches: false,
      addEventListener(type, fn) {
        if (type === 'change') listeners.add(fn);
      },
      removeEventListener(type, fn) {
        if (type === 'change') listeners.delete(fn);
      },
    });
    try {
      const { host, component } = mountDeferComponent(mediaSource, compiled);
      try {
        assert.ok(host.querySelector('#ph'), `${engine} (media): placeholder shown while unmatched`);
        assert.equal(host.querySelector('#wide'), null, `${engine} (media): content withheld while unmatched`);
        assert.equal(listeners.size, 1, `${engine} (media): attaches one change listener`);

        for (const fn of [...listeners]) fn({ matches: true });
        assert.ok(host.querySelector('#wide'), `${engine} (media): loads once query matches`);
        assert.equal(host.querySelector('#ph'), null, `${engine} (media): placeholder removed on match`);
        assert.equal(listeners.size, 0, `${engine} (media): detaches listener after load`);
      } finally {
        component.unmount();
        host.remove();
      }
    } finally {
      window.matchMedia = savedMatchMedia;
    }
  }

  // 3. Teardown removes listener before match
  {
    const savedMatchMedia = window.matchMedia;
    const listeners = new Set();
    let captured = null;
    window.matchMedia = () => ({
      matches: false,
      addEventListener(type, fn) {
        if (type === 'change') {
          listeners.add(fn);
          captured = fn;
        }
      },
      removeEventListener(type, fn) {
        if (type === 'change') listeners.delete(fn);
      },
    });
    try {
      const { host, component } = mountDeferComponent(mediaSource, compiled);
      assert.equal(listeners.size, 1);
      component.unmount();
      assert.equal(listeners.size, 0, `${engine} (media): unmount removes change listener`);
      assert.doesNotThrow(() => captured({ matches: true }));
      assert.equal(host.querySelector('#wide'), null, `${engine} (media): late change after unmount does not mount`);
      host.remove();
    } finally {
      window.matchMedia = savedMatchMedia;
    }
  }

  // 4. Environment without matchMedia stays deferred without throwing
  {
    const savedMatchMedia = window.matchMedia;
    window.matchMedia = undefined;
    try {
      const { host, component } = mountDeferComponent(mediaSource, compiled);
      try {
        assert.ok(host.querySelector('#ph'), `${engine} (media, no matchMedia): keeps placeholder`);
        assert.equal(host.querySelector('#wide'), null, `${engine} (media, no matchMedia): stays deferred`);
      } finally {
        component.unmount();
        host.remove();
      }
    } finally {
      window.matchMedia = savedMatchMedia;
    }
  }
}

// --- Issue #2305: @load event and name attribute on <@defer> ---

// 1. IR and lowering preserve optional name, @load statement index, and expression source.
{
  const withNamed = buildTemplateIR(
    '<@defer when="visible" name="chart" @load="onDeferLoaded(event.detail)"><p>Chart</p></@defer>',
  );
  assert.equal(withNamed.refusal, null);
  assert.equal(withNamed.ir.children[0].name, 'chart');
  assert.equal(withNamed.ir.children[0].onLoad, 'onDeferLoaded(event.detail)');
  const loweredNamed = lowerToProgram(withNamed.ir);
  assert.equal(loweredNamed.refusal, null);
  assert.equal(loweredNamed.program.ops[0].n, 'chart');
  assert.equal(typeof loweredNamed.program.ops[0].l, 'number');
  assert.equal(loweredNamed.statements[loweredNamed.program.ops[0].l], 'onDeferLoaded(event.detail)');

  // Omitting `when` when `name` and `@load` are present defaults to `idle`.
  const implicitIdle = buildTemplateIR('<@defer name="late" @load="onDeferLoaded(event.detail)"><p>Late</p></@defer>');
  assert.equal(implicitIdle.refusal, null);
  assert.equal(implicitIdle.ir.children[0].when, 'idle');
  assert.equal(implicitIdle.ir.children[0].name, 'late');
  assert.equal(implicitIdle.ir.children[0].onLoad, 'onDeferLoaded(event.detail)');

  // Expression trigger keeps source in `op.s` when `@load` is attached.
  const exprWithLoad = buildTemplateIR(
    '<@defer when="state.ready" name="panel" @load="onDeferLoaded(event.detail)"><p>Panel</p></@defer>',
  );
  const loweredExpr = lowerToProgram(exprWithLoad.ir);
  assert.equal(loweredExpr.program.ops[0].s, 'state.ready');
  assert.equal(loweredExpr.program.ops[0].n, 'panel');

  // Blocks without `name` or `@load` omit extra op fields.
  const plain = lowerToProgram(buildTemplateIR('<@defer when="state.ready"><p>Plain</p></@defer>').ir);
  assert.equal(plain.program.ops[0].n, undefined);
  assert.equal(plain.program.ops[0].l, undefined);
  assert.equal(plain.program.ops[0].s, undefined);
}

// 2. Full component lifecycle on both compiled and fallback paths for every trigger.
for (const compiled of [true, false]) {
  const engine = compiled ? 'compiled' : 'fallback';

  const makeComp = (deferMarkup, extraState = '') => `
    <state events="[]" ready="false" ${extraState} />
    <action name="onDeferLoaded">
      const [detail] = args;
      const present = Boolean(this.$element && this.$element.querySelector('[data-loaded]'));
      this.state.events = [...this.state.events, { name: detail.name, trigger: detail.trigger, present }];
    </action>
    ${deferMarkup}
  `;

  const plain = (arr) => arr.map((e) => ({ name: e.name, trigger: e.trigger, present: e.present }));

  // idle trigger
  subscriptions((api) => {
    const { host, component } = mountDeferComponent(
      makeComp('<@defer when="idle" name="idleBlock" @load="onDeferLoaded(event.detail)"><span data-loaded="1">Idle</span></@defer>'),
      compiled,
    );
    try {
      assert.equal(component.state.events.length, 0, `${engine} (idle): does not fire before idle callback`);
      for (const cb of [...api.idles.values()]) cb();
      assert.equal(component.state.events.length, 1, `${engine} (idle): fires once`);
      assert.deepEqual(plain(component.state.events)[0], { name: 'idleBlock', trigger: 'idle', present: true });
      for (const cb of api.callbacks) cb();
      assert.equal(component.state.events.length, 1, `${engine} (idle): never fires twice`);
    } finally {
      component.unmount();
      host.remove();
    }
  });

  // visible trigger with <@placeholder>
  subscriptions((api) => {
    const { host, component } = mountDeferComponent(
      makeComp(
        '<@defer when="visible" name="chart" @load="onDeferLoaded(event.detail)"><@placeholder><p id="ph">Wait</p></@placeholder><span data-loaded="1">Chart</span></@defer>',
      ),
      compiled,
    );
    try {
      assert.equal(component.state.events.length, 0);
      assert.ok(host.querySelector('#ph'));
      api.observers[0].callback([{ isIntersecting: true }]);
      assert.equal(host.querySelector('#ph'), null);
      assert.equal(component.state.events.length, 1, `${engine} (visible): fires once`);
      assert.deepEqual(plain(component.state.events)[0], { name: 'chart', trigger: 'visible', present: true });
      api.observers[0].callback([{ isIntersecting: true }]);
      assert.equal(component.state.events.length, 1, `${engine} (visible): never fires twice`);
    } finally {
      component.unmount();
      host.remove();
    }
  });

  // click, hover, interaction triggers
  for (const [when, evtType] of [
    ['click', 'click'],
    ['hover', 'mouseenter'],
    ['interaction', 'click'],
  ]) {
    subscriptions(() => {
      const { host, component } = mountDeferComponent(
        makeComp(
          `<@defer when="${when}" name="${when}Block" @load="onDeferLoaded(event.detail)"><@placeholder><button id="trigger">Open</button></@placeholder><span data-loaded="1">Open</span></@defer>`,
        ),
        compiled,
      );
      try {
        const btn = host.querySelector('#trigger');
        assert.ok(btn);
        assert.equal(component.state.events.length, 0);
        const target = compiled ? btn : btn.parentElement;
        target.dispatchEvent(new window.Event(evtType, { bubbles: true }));
        assert.equal(component.state.events.length, 1, `${engine} (${when}): fires once`);
        assert.deepEqual(plain(component.state.events)[0], { name: `${when}Block`, trigger: when, present: true });
        target.dispatchEvent(new window.Event(evtType, { bubbles: true }));
        assert.equal(component.state.events.length, 1, `${engine} (${when}): never fires twice`);
      } finally {
        component.unmount();
        host.remove();
      }
    });
  }

  // timer trigger
  subscriptions((api) => {
    const { host, component } = mountDeferComponent(
      makeComp(
        '<@defer when="timer(250)" name="banner" @load="onDeferLoaded(event.detail)"><span data-loaded="1">Banner</span></@defer>',
      ),
      compiled,
    );
    try {
      assert.equal(component.state.events.length, 0);
      for (const cb of [...api.timers.values()]) cb();
      assert.equal(component.state.events.length, 1, `${engine} (timer): fires once`);
      assert.deepEqual(plain(component.state.events)[0], { name: 'banner', trigger: 'timer(250)', present: true });
      for (const cb of api.callbacks) cb();
      assert.equal(component.state.events.length, 1, `${engine} (timer): never fires twice`);
    } finally {
      component.unmount();
      host.remove();
    }
  });

  // media trigger (starts non-matching, then matches)
  {
    const savedMatchMedia = window.matchMedia;
    const listeners = new Set();
    window.matchMedia = () => ({
      matches: false,
      addEventListener(type, fn) {
        if (type === 'change') listeners.add(fn);
      },
      removeEventListener(type, fn) {
        if (type === 'change') listeners.delete(fn);
      },
    });
    try {
      const { host, component } = mountDeferComponent(
        makeComp(
          '<@defer when="media(min-width: 1024px)" name="desktop" @load="onDeferLoaded(event.detail)"><span data-loaded="1">Desktop</span></@defer>',
        ),
        compiled,
      );
      try {
        assert.equal(component.state.events.length, 0);
        for (const fn of [...listeners]) fn({ matches: true });
        assert.equal(component.state.events.length, 1, `${engine} (media): fires once`);
        assert.deepEqual(plain(component.state.events)[0], {
          name: 'desktop',
          trigger: 'media(min-width: 1024px)',
          present: true,
        });
      } finally {
        component.unmount();
        host.remove();
      }
    } finally {
      window.matchMedia = savedMatchMedia;
    }
  }

  // expression trigger (never fires when false)
  {
    const { host, component } = mountDeferComponent(
      makeComp(
        '<span>{{ ready }}</span><@defer when="state.ready" name="exprBlock" @load="onDeferLoaded(event.detail)"><span data-loaded="1">Ready</span></@defer>',
      ),
      compiled,
    );
    try {
      assert.equal(component.state.events.length, 0, `${engine} (expr): does not fire while false`);
      component.state.ready = true;
      await component.$nextTick();
      await Promise.resolve();
      assert.equal(component.state.events.length, 1, `${engine} (expr): fires once when true`);
      assert.deepEqual(plain(component.state.events)[0], { name: 'exprBlock', trigger: 'state.ready', present: true });
      component.state.ready = false;
      await component.$nextTick();
      component.state.ready = true;
      await component.$nextTick();
      await Promise.resolve();
      assert.equal(component.state.events.length, 1, `${engine} (expr): never fires twice`);
    } finally {
      component.unmount();
      host.remove();
    }
  }

  // expression trigger already true at mount
  {
    const { host, component } = mountDeferComponent(
      `
        <state events="[]" ready="true" />
        <action name="onDeferLoaded">
          const [detail] = args;
          const present = Boolean(this.$element && this.$element.querySelector('[data-loaded]'));
          this.state.events = [...this.state.events, { name: detail.name, trigger: detail.trigger, present }];
        </action>
        <@defer when="state.ready" name="syncExpr" @load="onDeferLoaded(event.detail)">
          <span data-loaded="1">Sync</span>
        </@defer>
      `,
      compiled,
    );
    try {
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(component.state.events.length, 1, `${engine} (sync expr): fires once at mount`);
      assert.deepEqual(plain(component.state.events)[0], { name: 'syncExpr', trigger: 'state.ready', present: true });
    } finally {
      component.unmount();
      host.remove();
    }
  }

  // block that never loads (unmounted before trigger fires)
  subscriptions((api) => {
    const { host, component } = mountDeferComponent(
      makeComp(
        '<@defer when="timer(500)" name="never" @load="onDeferLoaded(event.detail)"><span data-loaded="1">Never</span></@defer>',
      ),
      compiled,
    );
    component.unmount();
    host.remove();
    for (const cb of api.callbacks) cb();
    assert.equal(component.state.events.length, 0, `${engine} (never loads): never fires after unmount`);
  });

  // multiple deferred blocks report independently + omitted name yields undefined
  subscriptions((api) => {
    const { host, component } = mountDeferComponent(
      makeComp(
        `
          <@defer when="visible" name="first" @load="onDeferLoaded(event.detail)"><@placeholder><p id="p1">1</p></@placeholder><span data-loaded="1">A</span></@defer>
          <@defer when="timer(100)" @load="onDeferLoaded(event.detail)"><span data-loaded="2">B</span></@defer>
          <@defer when="visible"><span id="silent">Silent</span></@defer>
        `,
      ),
      compiled,
    );
    try {
      api.observers[0].callback([{ isIntersecting: true }]);
      assert.equal(component.state.events.length, 1, `${engine} (multi): only fired block reports`);
      assert.deepEqual(plain(component.state.events)[0], { name: 'first', trigger: 'visible', present: true });

      for (const cb of [...api.timers.values()]) cb();
      assert.equal(component.state.events.length, 2, `${engine} (multi): second block reports independently`);
      assert.deepEqual(plain(component.state.events)[1], { name: undefined, trigger: 'timer(100)', present: true });

      // Silent block without @load emits nothing when it loads.
      api.observers[1].callback([{ isIntersecting: true }]);
      assert.ok(host.querySelector('#silent'));
      assert.equal(component.state.events.length, 2, `${engine} (multi): block without @load emits nothing`);
    } finally {
      component.unmount();
      host.remove();
    }
  });

  // <@loading> continues working alongside @load
  if (compiled) {
    subscriptions((api) => {
      const { host, component } = mountDeferComponent(
        makeComp(
          '<@defer when="visible" name="withLoading" @load="onDeferLoaded(event.detail)"><@loading><p id="ld">Loading…</p></@loading><span data-loaded="1">Loaded</span></@defer>',
        ),
        true,
      );
      try {
        assert.ok(host.querySelector('#ld'));
        api.observers[0].callback([{ isIntersecting: true }]);
        assert.equal(host.querySelector('#ld'), null);
        assert.equal(component.state.events.length, 1);
        assert.deepEqual(plain(component.state.events)[0], { name: 'withLoading', trigger: 'visible', present: true });
      } finally {
        component.unmount();
        host.remove();
      }
    });
  }

  // Trace records a defer node when tracing is active
  subscriptions((api) => {
    const recorder = new TraceRecorder({ id: `defer-${engine}` });
    tracer.attach(recorder);
    const { host, component } = mountDeferComponent(
      makeComp(
        '<@defer when="visible" name="tracedChart" @load="onDeferLoaded(event.detail)"><@placeholder><p id="tp">Wait</p></@placeholder><span data-loaded="1">Chart</span></@defer>',
      ),
      compiled,
    );
    try {
      api.observers[0].callback([{ isIntersecting: true }]);
      recorder.stop();
      const trace = recorder.toJSON();
      const deferNode = trace.nodes.find((node) => node.type === TraceNodeType.DEFER);
      assert.ok(deferNode, `${engine} (trace): records a defer trace node`);
      assert.equal(deferNode.name, 'tracedChart');
      assert.equal(deferNode.trigger, 'visible');
      assert.match(formatNode(deferNode), /defer tracedChart.*\[visible\]/);
      assert.match(formatTrace(trace), /defer tracedChart.*\[visible\]/);
      const childAction = trace.nodes.find(
        (node) => node.type === TraceNodeType.ACTION && node.name === 'onDeferLoaded',
      );
      assert.ok(childAction, `${engine} (trace): records @load action inside trace`);
    } finally {
      tracer.detach();
      component.unmount();
      host.remove();
    }
  });
}

console.log('Combined defer compiler, first-trigger wins and teardown tests passed on both renderers.');
