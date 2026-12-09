/**
 * @file parentChildLifecycleOrder.test.js
 * @description Pins parent-child mount and update lifecycle hook order across
 * both the string-renderer path and the compiled render-program path.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Window } from 'happy-dom';

import AvenxCompiler from '../../lib/compiler.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { nextTick, resetScheduler } from '../../lib/core/reactive/scheduler.js';
import { runtimeImportStatement } from '../../lib/core/tooling/index.js';

const avenxComponentUrl = pathToFileURL(path.resolve('lib/core/runtime/AvenxComponent.js')).href;
const avenxPageUrl = pathToFileURL(path.resolve('lib/core/runtime/AvenxPage.js')).href;
const avenxRuntimeUrl = pathToFileURL(path.resolve('lib/core/index.js')).href;

let moduleSeq = 0;

/**
 * Installs a happy-dom Window on `global` and returns a cleanup callback.
 * @returns {Function} Restores globals and closes the window.
 */
function setupDom() {
  const win = new Window({
    url: 'http://localhost',
    settings: {
      disableJavaScriptFileLoading: true,
      disableJavaScriptEvaluation: false,
      disableCSSFileLoading: true,
      disableIframePageLoading: true,
    },
  });
  const keys = [
    'window',
    'document',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLTemplateElement',
    'SVGElement',
    'DocumentFragment',
    'CustomEvent',
    'Event',
    'MouseEvent',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ];
  const saved = new Map();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(global, key));
  }

  global.window = win;
  global.document = win.document;
  global.Node = win.Node;
  global.Element = win.Element;
  global.HTMLElement = win.HTMLElement;
  global.HTMLTemplateElement = win.HTMLTemplateElement;
  global.SVGElement = win.SVGElement;
  global.DocumentFragment = win.DocumentFragment;
  global.CustomEvent = win.CustomEvent;
  global.Event = win.Event;
  global.MouseEvent = win.MouseEvent;
  global.requestAnimationFrame = win.requestAnimationFrame.bind(win);
  global.cancelAnimationFrame = win.cancelAnimationFrame.bind(win);

  return () => {
    for (const [key, desc] of saved.entries()) {
      if (desc) Object.defineProperty(global, key, desc);
      else delete global[key];
    }
    win.close();
  };
}

/**
 * Compiles and imports a component or page SFC.
 * @param {string} source - SFC source.
 * @param {string} name - Class name.
 * @param {'component'|'page'} kind - Unit kind.
 * @returns {Promise<{ComponentClass: Function, cleanup: Function}>}
 */
async function loadCompiledUnit(source, name, kind) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-lc-order-')));
  const ext = kind === 'page' ? 'page.js' : 'component.js';
  const srcFile = path.join(dir, `${name}.${ext}`);
  fs.writeFileSync(srcFile, source);

  const compiler = new AvenxCompiler({ production: false, rootDir: dir });
  compiler.init();
  compiler.componentParser.renderFallbacks = [];
  const body = kind === 'page' ? compiler.compilePage(srcFile) : compiler.compileComponent(srcFile);

  assert.strictEqual(compiler.componentParser.renderFallbacks.length, 0, `${name} must compile without AVX_W47`);
  assert.match(body, /__axProgram\s*=/, `${name} must emit __axProgram`);

  const modPath = path.join(dir, `${name}_${moduleSeq++}.mjs`);
  const baseImport =
    kind === 'page'
      ? `import { AvenxPage } from ${JSON.stringify(avenxPageUrl)};\n${runtimeImportStatement('AvenxComponent', avenxComponentUrl, avenxRuntimeUrl)}`
      : runtimeImportStatement('AvenxComponent', avenxComponentUrl, avenxRuntimeUrl);
  fs.writeFileSync(modPath, `${baseImport}\n${body}\nexport default ${name};\n`);
  const mod = await import(pathToFileURL(modPath).href);
  return {
    ComponentClass: mod.default,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('Parent-child mount and update lifecycle hook order (string path)', async () => {
  const teardownDom = setupDom();
  resetScheduler();
  const order = [];

  try {
    document.body.innerHTML = '<div id="app"></div>';

    let childInstance = null;
    class ChildComp extends AvenxComponent {
      constructor(bridges, props) {
        super(
          { local: 'a' },
          {},
          bridges,
          '<span>{{ props.label }}:{{ local }}</span>',
          {
            onBeforeMount() {
              order.push('child:onBeforeMount');
            },
            onMount() {
              order.push('child:onMount');
            },
            onEnter() {
              order.push('child:onEnter');
            },
            onBeforeUpdate() {
              order.push('child:onBeforeUpdate');
            },
            onUpdate() {
              order.push('child:onUpdate');
            },
          },
          props,
        );
        childInstance = this;
      }
    }

    const registry = new Map([['ChildComp', ChildComp]]);

    class ParentPage extends AvenxPage {
      constructor(bridges) {
        super(
          { msg: 'v1', count: 0 },
          {},
          bridges,
          '<div><p>{{ msg }}:{{ count }}</p><div data-avenx-comp="ChildComp" data-props-label="msg"></div></div>',
          {
            onBeforeMount() {
              order.push('parent:onBeforeMount');
            },
            onMount() {
              order.push('parent:onMount');
            },
            onEnter() {
              order.push('parent:onEnter');
            },
            onActivate() {
              order.push('parent:onActivate');
            },
            onBeforeUpdate() {
              order.push('parent:onBeforeUpdate');
            },
            onUpdate() {
              order.push('parent:onUpdate');
            },
          },
          registry,
        );
      }
    }

    const app = new AvenxApp({ target: '#app' });
    app.register('ChildComp', ChildComp);
    app.registerPage('ParentPage', ParentPage);
    app.mountPage('ParentPage');
    await nextTick();

    const page = document.querySelector('#app').__avenx_comp_instance;
    try {
      assert.deepStrictEqual(order, [
        'parent:onBeforeMount',
        'child:onBeforeMount',
        'child:onMount',
        'child:onEnter',
        'parent:onMount',
        'parent:onEnter',
        'parent:onActivate',
      ]);

      // 1. Prop-driven parent update
      order.length = 0;
      page.state.msg = 'v2';
      await nextTick();
      await nextTick();

      assert.deepStrictEqual(order, [
        'parent:onBeforeUpdate',
        'parent:onUpdate',
        'child:onBeforeUpdate',
        'child:onUpdate',
      ]);
      assert.strictEqual(document.querySelector('span').textContent, 'v2:a');

      // 2. Simultaneous parent + child state mutation in one tick
      order.length = 0;
      childInstance.state.local = 'b';
      page.state.count = 1;
      await nextTick();

      assert.deepStrictEqual(order, [
        'parent:onBeforeUpdate',
        'parent:onUpdate',
        'child:onBeforeUpdate',
        'child:onUpdate',
      ]);
      assert.strictEqual(document.querySelector('span').textContent, 'v2:b');
    } finally {
      app.router?.destroy();
      page?.unmount();
    }
  } finally {
    teardownDom();
  }
});

test('Parent-child mount and update lifecycle hook order (compiled program path)', async () => {
  const teardownDom = setupDom();
  resetScheduler();
  globalThis.__lcOrder = [];

  const childSource = `
<state local="'a'" />
<prop name="label" />
<action name="onBeforeMount">globalThis.__lcOrder.push('child:onBeforeMount');</action>
<action name="onMount">globalThis.__lcOrder.push('child:onMount');</action>
<action name="onEnter">globalThis.__lcOrder.push('child:onEnter');</action>
<action name="onBeforeUpdate">globalThis.__lcOrder.push('child:onBeforeUpdate');</action>
<action name="onUpdate">globalThis.__lcOrder.push('child:onUpdate');</action>
<span>{{ props.label }}:{{ local }}</span>
`;

  const parentSource = `
<state msg="'v1'" count="0" />
<action name="onBeforeMount">globalThis.__lcOrder.push('parent:onBeforeMount');</action>
<action name="onMount">globalThis.__lcOrder.push('parent:onMount');</action>
<action name="onEnter">globalThis.__lcOrder.push('parent:onEnter');</action>
<action name="onActivate">globalThis.__lcOrder.push('parent:onActivate');</action>
<action name="onBeforeUpdate">globalThis.__lcOrder.push('parent:onBeforeUpdate');</action>
<action name="onUpdate">globalThis.__lcOrder.push('parent:onUpdate');</action>
<div>
  <p>{{ msg }}:{{ count }}</p>
  <ChildComp :label="msg" />
</div>
`;

  let childUnit = null;
  let parentUnit = null;

  try {
    childUnit = await loadCompiledUnit(childSource, 'ChildComp', 'component');
    parentUnit = await loadCompiledUnit(parentSource, 'ParentPage', 'page');

    document.body.innerHTML = '<div id="app"></div>';
    const app = new AvenxApp({ target: '#app' });
    app.register('ChildComp', childUnit.ComponentClass);
    app.registerPage('ParentPage', parentUnit.ComponentClass);
    app.mountPage('ParentPage');
    await nextTick();

    const page = document.querySelector('#app').__avenx_comp_instance;
    const child = document.querySelector('[data-avenx-comp="ChildComp"]')?.__avenx_comp_instance;
    assert.ok(page?.$compiled, 'parent must run on compiled path');
    assert.ok(child?.$compiled, 'child must run on compiled path');

    try {
      assert.deepStrictEqual(globalThis.__lcOrder, [
        'parent:onBeforeMount',
        'child:onBeforeMount',
        'child:onMount',
        'child:onEnter',
        'parent:onMount',
        'parent:onEnter',
        'parent:onActivate',
      ]);

      // 1. Prop-driven parent update
      globalThis.__lcOrder.length = 0;
      page.state.msg = 'v2';
      await nextTick();
      await nextTick();

      assert.deepStrictEqual(globalThis.__lcOrder, [
        'parent:onBeforeUpdate',
        'parent:onUpdate',
        'child:onBeforeUpdate',
        'child:onUpdate',
      ]);
      assert.strictEqual(document.querySelector('span').textContent, 'v2:a');

      // 2. Simultaneous parent + child state mutation in one tick
      globalThis.__lcOrder.length = 0;
      child.state.local = 'b';
      page.state.count = 1;
      await nextTick();

      assert.deepStrictEqual(globalThis.__lcOrder, [
        'parent:onBeforeUpdate',
        'child:onBeforeUpdate',
        'child:onUpdate',
        'parent:onUpdate',
      ]);
      assert.strictEqual(document.querySelector('span').textContent, 'v2:b');
    } finally {
      app.router?.destroy();
      page?.unmount();
    }
  } finally {
    delete globalThis.__lcOrder;
    childUnit?.cleanup();
    parentUnit?.cleanup();
    teardownDom();
  }
});
