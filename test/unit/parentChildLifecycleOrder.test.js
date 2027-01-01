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
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import '../../lib/core/runtime/installVirtualList.js';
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

const KID = `
<state n="0" />
<action name="onMount">globalThis.__lcOrder.push('+' + this.props.id);</action>
<action name="onUnmount">globalThis.__lcOrder.push('-' + this.props.id);</action>
<b>{{ props.id }}</b>
`;

/** Components used by the tests below. Each logs when it is unmounted. */
const PARTS = {
  Kid: KID,
  Outer: `<state n="0" />\n<action name="onUnmount">globalThis.__lcOrder.push('-outer');</action>\n<u><Kid id="inner" /></u>`,
  Panel: `<state n="0" />\n<action name="onUnmount">globalThis.__lcOrder.push('-panel');</action>\n<u><@if props.on><Kid id="a" /></@if></u>`,
  Modal: `<state n="0" />\n<action name="onUnmount">globalThis.__lcOrder.push('-modal');</action>\n<u><@if props.on><section><slot></slot></section></@if></u>`,
  Telling: `<state n="0" />\n<action name="onUnmount">this.$parent.state.gone = this.$parent.state.gone + 1;</action>\n<i>telling</i>`,
  Slow: `<state n="0" />\n<action name="onBeforeLeave">return new Promise((resolve) => setTimeout(resolve, 20));</action>\n<action name="onUnmount">globalThis.__lcOrder.push('-slow');</action>\n<i>slow</i>`,
  Holder: '<u><Failing /></u>',
  Failing: `<state n="0" />\n<action name="onBeforeLeave">return Promise.reject(new Error('stuck'));</action>\n<action name="onUnmount">globalThis.__lcOrder.push('-failing');</action>\n<i>failing</i>`,
};

/** Lets queued updates, and the passes they queue, run. */
async function settle() {
  for (let i = 0; i < 4; i++) await nextTick();
}

/**
 * Collects the errors logged while a callback runs.
 * @param {function(): Promise<void>} run - The callback.
 * @returns {Promise<string[]>} The messages.
 */
async function reportedWhile(run) {
  const messages = [];
  const { error } = logger;
  logger.error = (...args) => messages.push(args.join(' '));
  try {
    await run();
  } finally {
    logger.error = error;
  }
  return messages;
}

/**
 * Mounts a compiled parent with the components in its template.
 * @param {string} source - Parent source.
 * @param {'page'|'component'|'layout'} as - How the app mounts the parent.
 * @param {function(object): Promise<void>} run - Receives the app, the parent instance and the lifecycle log.
 * @param {object} [options] - Mount options of a layout.
 */
async function withParent(source, as, run, options = {}) {
  const teardownDom = setupDom();
  resetScheduler();
  const log = [];
  globalThis.__lcOrder = log;
  const units = [];
  const load = async (...args) => {
    const unit = await loadCompiledUnit(...args);
    units.push(unit);
    return unit.ComponentClass;
  };
  let app = null;

  try {
    document.body.innerHTML = '<div id="app"></div><div id="overlay"></div>';
    app = new AvenxApp({ target: '#app' });
    for (const [name, part] of Object.entries(PARTS)) app.register(name, await load(part, name, 'component'));
    const Parent = await load(source, 'Parent', as === 'page' ? 'page' : 'component');

    if (as === 'page') {
      app.registerPage('Parent', Parent);
      app.mountPage('Parent');
    } else if (as === 'component') {
      app.register('Parent', Parent);
      app.mount('Parent');
    } else {
      const inner = '<state more="false" />\n<i><Kid id="page" /><@if more><Kid id="late" /></@if></i>';
      app.registerPage('Inner', await load(inner, 'Inner', 'page'));
      app.registerPage('Other', await load('<state n="0" />\n<i>other</i>', 'Other', 'page'));
      app.mountPage('Inner', {}, { ...options, layout: Parent });
    }
    await settle();
    await run({ app, parent: app.activeComponents[0], log });
  } finally {
    await app?.unmount();
    delete globalThis.__lcOrder;
    units.forEach((unit) => unit.cleanup());
    teardownDom();
  }
}

// State, template, the change, what it removes, what stays.
const REMOVALS = {
  'an <@if>': [
    'on="true"',
    '<@if on><section><Kid id="a" /></section></@if><Kid id="b" />',
    { on: false },
    ['-a'],
    ['-b'],
  ],
  'an <@if> with an <@else>': ['on="true"', '<@if on><Kid id="a" /><@else><i>off</i></@if>', { on: false }, ['-a'], []],
  'a <@switch>': ['v="1"', '<@switch v><@case 1><Kid id="a" /></@case></@switch>', { v: 2 }, ['-a'], []],
  'a <@for> row': [
    'list="[1, 2, 3]"',
    '<@for x in list key="x"><Kid :id="x" /></@for>',
    { list: [3, 1] },
    ['-2'],
    ['-1', '-3'],
  ],
  'a row without a key': ['list="[1, 2]"', '<@for x in list><Kid :id="x" /></@for>', { list: [1] }, ['-2'], ['-1']],
  'all rows': ['list="[1, 2]"', '<@for x in list key="x"><Kid :id="x" /></@for>', { list: [] }, ['-1', '-2'], []],
  'a block with a <@for> in it': [
    'on="true"',
    '<@if on><@for x in [1, 2] key="x"><Kid :id="x" /></@for></@if>',
    { on: false },
    ['-1', '-2'],
    [],
  ],
  'a block in a <@portal>': [
    'on="true"',
    '<@portal to="#overlay"><i><Kid id="b" /></i><@if on><Kid id="a" /></@if></@portal>',
    { on: false },
    ['-a'],
    ['-b'],
  ],
  'a <@portal>': [
    'on="true"',
    '<@if on><@portal to="#overlay"><Outer /></@portal></@if>',
    { on: false },
    ['-outer', '-inner'],
    [],
  ],
  'a component with a component in it': [
    'on="true"',
    '<@if on><Outer /></@if>',
    { on: false },
    ['-outer', '-inner'],
    [],
  ],
  'the block of a child component': ['on="true"', '<Panel :on="on" />', { on: false }, ['-a'], ['-panel']],
  'a row of a <VirtualList>': [
    'list="[1, 2]"',
    '<VirtualList :item-height="20" :items="list"><template data-ax-as="x"><div><Kid :id="x" /></div></template></VirtualList>',
    { list: [1] },
    ['-2'],
    ['-1'],
  ],
  'the slot of a child component': [
    'on="true"',
    '<Modal :on="on"><Kid id="a" /></Modal>',
    { on: false },
    ['-a'],
    ['-modal'],
  ],
};

for (const as of ['page', 'component']) {
  for (const [name, [state, template, change, removed, rest]] of Object.entries(REMOVALS)) {
    test(`Removing ${name} unmounts the components in it (${as})`, () =>
      withParent(`<state ${state} />\n<main>${template}</main>`, as, async ({ app, parent, log }) => {
        assert.ok(log.length > 0 && log.every((entry) => entry.startsWith('+')), `mounted first, got ${log}`);

        const before = Object.fromEntries(Object.keys(change).map((key) => [key, parent.state[key]]));
        log.length = 0;
        Object.assign(parent.state, change);
        await settle();
        assert.deepStrictEqual(log, removed);
        const kept = [...parent.__axMounted.keys()];
        assert.ok(
          kept.every((el) => el.isConnected),
          'nothing that is gone is kept',
        );

        // And back: only what is new is mounted.
        log.length = 0;
        Object.assign(parent.state, before);
        await settle();
        assert.ok(
          log.every((entry) => entry.startsWith('+')),
          `nothing else goes, got ${log}`,
        );
        Object.assign(parent.state, change);
        await settle();

        log.length = 0;
        app.unmount();
        assert.deepStrictEqual([...log].sort(), rest, `unmounted with the ${as}`);
        assert.strictEqual(parent.__axMounted.size, 0);
      }));
  }

  test(`A component stays mounted while the transition around it runs (${as})`, async () => {
    const fading = '<section style="transition-duration: 0.02s"><Kid :id="x" /></section>';
    const shapes = [
      ['x="2"', `<@if x === 2><transition name="fade">${fading}</transition></@if>`, { x: 1 }],
      ['list="[1, 2]"', `<@for x in list key="x" transition="fade">${fading}</@for>`, { list: [1] }],
    ];
    for (const [state, template, change] of shapes) {
      await withParent(`<state ${state} />\n<main>${template}</main>`, as, async ({ parent, log }) => {
        log.length = 0;
        Object.assign(parent.state, change);
        await settle();
        assert.deepStrictEqual(log, [], 'still leaving');
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.deepStrictEqual(log, ['-2']);
      });
    }
  });

  test(`Removing a block leaves every other component alone (${as})`, () =>
    withParent(
      '<state on="true" />\n<main><div class="spot"></div><Kid id="b" /><div class="out"><Kid id="c" /></div><@if on><Kid id="a" /></@if></main>',
      as,
      async ({ app, parent, log }) => {
        // Another root in this one, a child whose element is out of the document for a moment,
        // and one that was destroyed by hand.
        app.mount('Outer', '.spot');
        const out = document.querySelector('.out');
        const main = out.parentNode;
        out.remove();
        for (const el of document.querySelectorAll('[data-avenx-comp="Kid"]')) {
          if (el.textContent.trim() === 'b') el.__avenx_comp_instance.destroy();
        }
        assert.deepStrictEqual(log.slice(-2), ['+inner', '-b']);

        log.length = 0;
        parent.state.on = false;
        await settle();
        main.appendChild(out);
        assert.deepStrictEqual(log, ['-a']);
      },
    ));

  test(`A tripped <@deadlock> unmounts the components in it (${as})`, () =>
    withParent(
      '<state n="0" />\n<main><@deadlock name="d"><Outer /><Holder /><@fallback as="e"><i>{{ e.message }}</i></@fallback></@deadlock></main>',
      as,
      async ({ parent, log }) => {
        log.length = 0;
        const reported = await reportedWhile(async () => {
          parent.$tripDeadlockBoundary('d', { message: 'tripped' });
          await settle();
        });
        assert.deepStrictEqual(log, ['-outer', '-inner', '-failing']);
        assert.ok(reported.includes('Error in onBeforeLeave hook: Error: stuck'), `reported ${reported}`);
        assert.strictEqual(document.querySelector('#app').textContent.trim(), 'tripped');
      },
    ));

  test(`onUnmount can write the state of a parent that is updating (${as})`, () =>
    withParent(
      '<state on="true" gone="0" />\n<main><b>{{ gone }}</b><@if on><Telling /></@if></main>',
      as,
      async ({ parent }) => {
        const reported = await reportedWhile(async () => {
          parent.state.on = false;
          parent.update();
          await settle();
        });
        assert.deepStrictEqual(reported, []);
        assert.strictEqual(document.querySelector('#app').textContent.trim(), '1');
      },
    ));

  test(`app.unmount() waits for a component whose block is gone already (${as})`, () =>
    withParent('<state on="true" />\n<main><@if on><Slow /></@if></main>', as, async ({ app, parent, log }) => {
      parent.state.on = false;
      await settle();
      assert.deepStrictEqual(log, [], 'still leaving');
      await app.unmount();
      assert.deepStrictEqual(log, ['-slow']);
    }));

  test(`A component with a failing onBeforeLeave is unmounted with its block (${as})`, async () => {
    for (const block of ['<Failing />', '<@portal to="#overlay"><Holder /></@portal>']) {
      await withParent(`<state on="true" />\n<main><@if on>${block}</@if></main>`, as, async ({ parent, log }) => {
        const reported = await reportedWhile(async () => {
          parent.state.on = false;
          await settle();
        });
        assert.deepStrictEqual(log, ['-failing'], block);
        assert.deepStrictEqual(reported, ['Error in onBeforeLeave hook: Error: stuck'], block);
      });
    }
  });
}

test('app.unmount() unmounts the components in a mounted root, parent first, and waits for them', () => {
  const source = `
<state n="0" />
<action name="onUnmount">globalThis.__lcOrder.push('-parent');</action>
<main><Slow /><Failing /><Outer /></main>`;
  return withParent(source, 'component', async ({ app, log }) => {
    log.length = 0;
    const reported = await reportedWhile(async () => {
      const pending = app.unmount();
      assert.deepStrictEqual(log, ['-parent', '-outer', '-inner']);
      await pending;
    });
    assert.deepStrictEqual(log, ['-parent', '-outer', '-inner', '-failing', '-slow']);
    assert.deepStrictEqual(reported, ['Error in onBeforeLeave hook: Error: stuck']);
  });
});

test('A mounted root that leaves asynchronously keeps its components until it has left', () => {
  const source = `
<state n="0" />
<action name="onBeforeLeave">return new Promise((resolve) => setTimeout(resolve, 20));</action>
<action name="onUnmount">globalThis.__lcOrder.push('-parent');</action>
<main><Kid id="a" /><Slow /></main>`;
  return withParent(source, 'component', async ({ app, log }) => {
    log.length = 0;
    const pending = app.unmount();
    await settle();
    assert.deepStrictEqual(log, []);
    assert.strictEqual(document.querySelector('#app').textContent.trim(), 'aslow');
    await pending;
    assert.deepStrictEqual(log, ['-parent', '-a', '-slow']);
  });
});

const LAYOUT = '<state on="true" />\n<main><Kid id="bar" /><@if on><Kid id="a" /></@if><slot></slot></main>';

test('Components in a layout are unmounted with their block', () =>
  withParent(LAYOUT, 'layout', async ({ app, parent, log }) => {
    assert.deepStrictEqual([...log].sort(), ['+a', '+bar', '+page']);

    log.length = 0;
    parent.state.on = false;
    // The page mounts a component in the same update.
    app.activeComponents[1].state.more = true;
    await settle();
    assert.deepStrictEqual(log, ['-a', '+late']);

    log.length = 0;
    parent.state.on = true;
    await settle();
    assert.deepStrictEqual(log, ['+a']);

    log.length = 0;
    app.mountPage('Other');
    assert.deepStrictEqual(log, ['-page', '-late', '-bar', '-a']);
  }));

test('Components in a cached layout are unmounted with their block', () =>
  withParent(
    LAYOUT,
    'layout',
    async ({ app, parent, log }) => {
      app.mountPage('Other');
      log.length = 0;
      parent.state.on = false;
      await settle();
      parent.state.on = true;
      await settle();
      assert.deepStrictEqual(log, ['-a', '+a']);

      log.length = 0;
      app.unmount();
      assert.deepStrictEqual(
        log.filter((entry) => entry !== '-page'),
        ['-bar', '-a'],
      );
    },
    { keepAlive: true },
  ));

test('A mounted root lets go of a component that was destroyed by hand', () =>
  withParent(
    '<state on="false" />\n<main><Kid id="b" /><@if on><Kid id="a" /></@if></main>',
    'component',
    async ({ parent }) => {
      const [[el, kid]] = parent.__axMounted;
      kid.destroy();
      el.remove();
      parent.state.on = true;
      await settle();
      assert.deepStrictEqual(
        [...parent.__axMounted.values()].map((component) => component.props.id),
        ['a'],
      );
    },
  ));

for (const as of ['page', 'component']) {
  test(`A component in a <@portal> stays when the block its target is in is removed (${as})`, () =>
    withParent(
      '<state on="true" to="#overlay" />\n<main><@if on><div id="spot"></div></@if><@portal :to="to"><i><Kid id="a" /></i></@portal></main>',
      as,
      async ({ parent, log }) => {
        parent.state.to = '#spot';
        await settle();
        assert.strictEqual(document.querySelector('#spot').textContent.trim(), 'a');

        log.length = 0;
        parent.state.on = false;
        await settle();
        parent.state.to = '#overlay';
        await settle();
        assert.strictEqual(document.querySelector('#overlay').textContent.trim(), 'a');
        assert.deepStrictEqual(log, []);
      },
    ));
}

test('A page keeps its components when its layout hides it', () =>
  withParent(
    '<state on="true" />\n<main><Kid id="bar" /><@if on><section><slot></slot></section></@if></main>',
    'layout',
    async ({ app, parent, log }) => {
      log.length = 0;
      parent.state.on = false;
      await settle();
      assert.deepStrictEqual(log, []);
      app.unmount();
      assert.deepStrictEqual(log, ['-page', '-bar']);
    },
  ));

test('A component in a layout does not hold up the next page', () =>
  withParent(
    '<state on="true" />\n<main><@if on><Slow /><Failing /></@if><slot></slot></main>',
    'layout',
    async ({ app, log }) => {
      log.length = 0;
      await reportedWhile(async () => {
        app.mountPage('Other');
        assert.strictEqual(document.querySelector('#app').textContent.trim(), 'other');
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
      assert.deepStrictEqual(log, ['-page', '-failing', '-slow']);
    },
  ));
