import test from 'node:test';
import assert from 'node:assert';
import '../helpers/register-happy-dom.js';

import { DeferManager } from '../../lib/core/renderer/deferManager.js';
import { TemplateRenderer } from '../../lib/core/renderer/renderTemplate.js';
import { DynamicEvaluator } from '../../lib/core/security/evaluator.js';
import { EventBinder } from '../../lib/core/events/bindEvents.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { installStringRenderer } from '../../lib/core/renderer/stringRenderer.js';
import { DomPatcher } from '../../lib/core/renderer/domPatch.js';
import { ListManager } from '../../lib/core/renderer/listManager.js';

test('DeferManager runtime deferred loading', async (t) => {
  const evaluator = new DynamicEvaluator();
  const renderer = new TemplateRenderer();
  const eventBinder = new EventBinder();

  await t.test('initializes placeholder and swaps on interaction trigger', () => {
    const deferManager = new DeferManager(evaluator, renderer, eventBinder);
    const root = document.createElement('div');
    root.innerHTML = `
      <div data-ax-defer="true" data-ax-defer-when="interaction" id="container">
        <template data-ax-defer-placeholder><span id="ph">Placeholder Content</span></template>
        <template data-ax-defer-content><div id="real">Real Content</div></template>
      </div>
    `.trim();

    deferManager.process(root, {}, {});

    const container = root.querySelector('#container');
    assert.strictEqual(container.querySelector('#ph') !== null, true, 'Placeholder should be initially rendered');
    assert.strictEqual(container.querySelector('#real'), null, 'Deferred content should not be rendered yet');
    assert.strictEqual(deferManager.isLoaded(container), false);

    // Simulate click interaction
    container.dispatchEvent(new Event('click'));

    assert.strictEqual(deferManager.isLoaded(container), true);
    assert.strictEqual(container.querySelector('#real') !== null, true, 'Real content should be mounted');
    assert.strictEqual(container.querySelector('#ph'), null, 'Placeholder should be removed');
  });

  await t.test('loads deferred content on timer trigger', async () => {
    const deferManager = new DeferManager(evaluator, renderer, eventBinder);
    const root = document.createElement('div');
    root.innerHTML = `
      <div data-ax-defer="true" data-ax-defer-when="timer(20)" id="container">
        <template data-ax-defer-placeholder><span id="ph">Waiting...</span></template>
        <template data-ax-defer-content><div id="real">Timer Loaded</div></template>
      </div>
    `.trim();

    deferManager.process(root, {}, {});

    const container = root.querySelector('#container');
    assert.strictEqual(container.querySelector('#ph') !== null, true);
    assert.strictEqual(deferManager.isLoaded(container), false);

    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.strictEqual(deferManager.isLoaded(container), true);
    assert.strictEqual(container.querySelector('#real') !== null, true);
  });

  await t.test('loads deferred content on reactive condition trigger', () => {
    const deferManager = new DeferManager(evaluator, renderer, eventBinder);
    const root = document.createElement('div');
    root.innerHTML = `
      <div data-ax-defer="true" data-ax-defer-when="state.isReady" id="container">
        <template data-ax-defer-placeholder><span id="ph">Not Ready</span></template>
        <template data-ax-defer-content><div id="real">Ready Now</div></template>
      </div>
    `.trim();

    // First process with isReady = false
    deferManager.process(root, {}, { isReady: false });
    const container = root.querySelector('#container');
    assert.strictEqual(container.querySelector('#ph') !== null, true);
    assert.strictEqual(deferManager.isLoaded(container), false);

    // Second process with isReady = true
    deferManager.process(root, {}, { isReady: true });
    assert.strictEqual(deferManager.isLoaded(container), true);
    assert.strictEqual(container.querySelector('#real') !== null, true);
  });

  await t.test('destroy cancels a pending timer trigger so content never renders after teardown', async () => {
    const deferManager = new DeferManager(evaluator, renderer, eventBinder);
    const root = document.createElement('div');
    root.innerHTML = `
      <div data-ax-defer="true" data-ax-defer-when="timer(20)" id="container">
        <template data-ax-defer-placeholder><span id="ph">Waiting...</span></template>
        <template data-ax-defer-content><div id="real">Timer Loaded</div></template>
      </div>
    `.trim();

    deferManager.process(root, {}, {});
    const container = root.querySelector('#container');

    deferManager.destroy();

    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.strictEqual(deferManager.isLoaded(container), false, 'Destroyed manager must not load content');
    assert.strictEqual(container.querySelector('#real'), null, 'Deferred content must not render after destroy');
  });

  await t.test('a late trigger callback after destroy is a no-op and does not throw', () => {
    const deferManager = new DeferManager(evaluator, renderer, eventBinder);
    const root = document.createElement('div');
    root.innerHTML = `
      <div data-ax-defer="true" data-ax-defer-when="interaction" id="container">
        <template data-ax-defer-placeholder><span id="ph">Click</span></template>
        <template data-ax-defer-content><div id="real">Late Loaded</div></template>
      </div>
    `.trim();

    deferManager.process(root, {}, {});
    const container = root.querySelector('#container');
    deferManager.destroy();

    assert.doesNotThrow(() => deferManager.loadDeferredContent(container, {}));
    assert.strictEqual(deferManager.isLoaded(container), false, 'Late trigger must not mark content loaded');
    assert.strictEqual(container.querySelector('#real'), null, 'Late trigger must not render into the container');
  });

  await t.test('unmounting a fallback-rendered component disconnects its visible-trigger observer', async () => {
    const observers = [];
    const savedObserver = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class {
      constructor(callback) {
        this.callback = callback;
        this.disconnectCount = 0;
        observers.push(this);
      }
      observe() {}
      disconnect() {
        this.disconnectCount++;
      }
    };

    try {
      installStringRenderer({ DomPatcher, ListManager, DeferManager, TemplateRenderer });
      const Comp = AvenxComponent.extend({
        name: 'DeferTeardownComp',
        template: `<div><div data-ax-defer="true" data-ax-defer-when="visible" id="c">
          <template data-ax-defer-placeholder><span>Wait</span></template>
          <template data-ax-defer-content><span id="heavy">Heavy</span></template>
        </div></div>`,
        state: {},
      });
      const host = document.createElement('div');
      document.body.appendChild(host);
      const inst = new Comp();
      inst.mount(host);

      assert.strictEqual(observers.length, 1, 'Visible trigger should create one observer');
      inst.unmount();
      assert.strictEqual(observers[0].disconnectCount, 1, 'Unmount must disconnect the visible observer');

      assert.doesNotThrow(() => observers[0].callback([{ isIntersecting: true }]), 'Late intersection must not throw');
      assert.strictEqual(host.querySelector('#heavy'), null, 'Late intersection must not render content');
      host.remove();
    } finally {
      globalThis.IntersectionObserver = savedObserver;
      installStringRenderer(null);
    }
  });

  await t.test('loads deferred content on idle trigger', async () => {
    const deferManager = new DeferManager(evaluator, renderer, eventBinder);
    const root = document.createElement('div');
    root.innerHTML = `
      <div data-ax-defer="true" data-ax-defer-when="idle" id="container">
        <template data-ax-defer-content><div id="real">Idle Loaded</div></template>
      </div>
    `.trim();

    deferManager.process(root, {}, {});
    const container = root.querySelector('#container');

    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.strictEqual(deferManager.isLoaded(container), true);
    assert.strictEqual(container.querySelector('#real') !== null, true);
  });

  await t.test('media trigger loads immediately when query matches at mount', () => {
    const savedMatchMedia = window.matchMedia;
    const queries = [];
    let addCalls = 0;
    window.matchMedia = (query) => {
      queries.push(query);
      return {
        matches: true,
        addEventListener() {
          addCalls++;
        },
        removeEventListener() {},
      };
    };

    try {
      const deferManager = new DeferManager(evaluator, renderer, eventBinder);
      const root = document.createElement('div');
      root.innerHTML = `
        <div data-ax-defer="true" data-ax-defer-when="media(min-width: 1024px)" id="container">
          <template data-ax-defer-placeholder><span id="ph">Skeleton</span></template>
          <template data-ax-defer-content><div id="real">Desktop Table</div></template>
        </div>
      `.trim();

      deferManager.process(root, {}, {});
      const container = root.querySelector('#container');

      assert.deepStrictEqual(queries, ['(min-width: 1024px)']);
      assert.strictEqual(deferManager.isLoaded(container), true);
      assert.strictEqual(container.querySelector('#real') !== null, true);
      assert.strictEqual(container.querySelector('#ph'), null);
      assert.strictEqual(addCalls, 0, 'Already-matching query should not attach a change listener');
    } finally {
      window.matchMedia = savedMatchMedia;
    }
  });

  await t.test('media trigger loads when query starts matching later, detaches listener, and stays loaded', () => {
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
      const deferManager = new DeferManager(evaluator, renderer, eventBinder);
      const root = document.createElement('div');
      root.innerHTML = `
        <div data-ax-defer="true" data-ax-defer-when="media(min-width: 1024px)" id="container">
          <template data-ax-defer-placeholder><span id="ph">Skeleton</span></template>
          <template data-ax-defer-content><div id="real">Desktop Table</div></template>
        </div>
      `.trim();

      deferManager.process(root, {}, {});
      const container = root.querySelector('#container');

      assert.strictEqual(deferManager.isLoaded(container), false);
      assert.strictEqual(container.querySelector('#ph') !== null, true);
      assert.strictEqual(listeners.size, 1);

      // Non-matching change event keeps content deferred
      for (const fn of [...listeners]) fn({ matches: false });
      assert.strictEqual(deferManager.isLoaded(container), false);
      assert.strictEqual(listeners.size, 1);

      // Matching change event loads content and removes listener
      for (const fn of [...listeners]) fn({ matches: true });
      assert.strictEqual(deferManager.isLoaded(container), true);
      assert.strictEqual(container.querySelector('#real') !== null, true);
      assert.strictEqual(container.querySelector('#ph'), null);
      assert.strictEqual(listeners.size, 0, 'Listener must detach once loaded');

      // One-way: stopping match does not unload content
      assert.strictEqual(container.querySelector('#real') !== null, true);
    } finally {
      window.matchMedia = savedMatchMedia;
    }
  });

  await t.test('destroy removes pending media change listener before match', () => {
    const savedMatchMedia = window.matchMedia;
    const listeners = new Set();
    let capturedListener = null;
    window.matchMedia = () => ({
      matches: false,
      addEventListener(type, fn) {
        if (type === 'change') {
          listeners.add(fn);
          capturedListener = fn;
        }
      },
      removeEventListener(type, fn) {
        if (type === 'change') listeners.delete(fn);
      },
    });

    try {
      const deferManager = new DeferManager(evaluator, renderer, eventBinder);
      const root = document.createElement('div');
      root.innerHTML = `
        <div data-ax-defer="true" data-ax-defer-when="media(min-width: 1024px)" id="container">
          <template data-ax-defer-placeholder><span id="ph">Skeleton</span></template>
          <template data-ax-defer-content><div id="real">Desktop Table</div></template>
        </div>
      `.trim();

      deferManager.process(root, {}, {});
      const container = root.querySelector('#container');
      assert.strictEqual(listeners.size, 1);

      deferManager.destroy();
      assert.strictEqual(listeners.size, 0, 'destroy() must remove media change listener');

      assert.doesNotThrow(() => capturedListener({ matches: true }));
      assert.strictEqual(deferManager.isLoaded(container), false);
      assert.strictEqual(container.querySelector('#real'), null);
    } finally {
      window.matchMedia = savedMatchMedia;
    }
  });

  await t.test('media trigger stays deferred without throwing when matchMedia is unavailable', () => {
    const savedMatchMedia = window.matchMedia;
    window.matchMedia = undefined;

    try {
      const deferManager = new DeferManager(evaluator, renderer, eventBinder);
      const root = document.createElement('div');
      root.innerHTML = `
        <div data-ax-defer="true" data-ax-defer-when="media(min-width: 1024px)" id="container">
          <template data-ax-defer-placeholder><span id="ph">Skeleton</span></template>
          <template data-ax-defer-content><div id="real">Desktop Table</div></template>
        </div>
      `.trim();

      assert.doesNotThrow(() => deferManager.process(root, {}, {}));
      const container = root.querySelector('#container');
      assert.strictEqual(deferManager.isLoaded(container), false);
      assert.strictEqual(container.querySelector('#ph') !== null, true);
      assert.strictEqual(container.querySelector('#real'), null);
    } finally {
      window.matchMedia = savedMatchMedia;
    }
  });

  await t.test('dispatches load event with name and trigger when @load is present and stays silent otherwise', () => {
    const deferManager = new DeferManager(evaluator, renderer, eventBinder);
    const root = document.createElement('div');
    root.innerHTML = `
      <div data-ax-defer="true" data-ax-defer-when="click" data-ax-defer-name="panel" @load="onLoad(event.detail)" id="with-load">
        <template data-ax-defer-placeholder><button id="btn">Load</button></template>
        <template data-ax-defer-content><span id="loaded">Done</span></template>
      </div>
      <div data-ax-defer="true" data-ax-defer-when="click" id="without-load">
        <template data-ax-defer-placeholder><button id="btn2">Load 2</button></template>
        <template data-ax-defer-content><span id="loaded2">Done 2</span></template>
      </div>
    `.trim();

    deferManager.process(root, {}, {});
    const withLoad = root.querySelector('#with-load');
    const withoutLoad = root.querySelector('#without-load');
    const received = [];
    let silentCount = 0;

    withLoad.addEventListener('load', (event) => {
      received.push({
        detail: event.detail,
        contentPresent: withLoad.querySelector('#loaded') !== null,
      });
    });
    withoutLoad.addEventListener('load', () => {
      silentCount++;
    });

    withLoad.dispatchEvent(new Event('click'));
    withLoad.dispatchEvent(new Event('click'));
    withoutLoad.dispatchEvent(new Event('click'));

    assert.deepStrictEqual(received, [{ detail: { name: 'panel', trigger: 'click' }, contentPresent: true }]);
    assert.strictEqual(silentCount, 0);
  });
});
