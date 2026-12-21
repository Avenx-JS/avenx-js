// @avenx-no-dev-runtime
/**
 * @file compiledDeadlock.test.js
 * @description Verifies compiled `<@deadlock>` compilation and runtime behavior without the string renderer installed.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Window } from 'happy-dom';

import AvenxCompiler from '../../lib/compiler.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { hasStringRenderer } from '../../lib/core/renderer/stringRenderer.js';
import { nextTick, resetScheduler, setSchedulerMaxFlushCount } from '../../lib/core/reactive/scheduler.js';
import { runtimeImportStatement } from '../../lib/core/tooling/index.js';

const avenxComponentUrl = pathToFileURL(path.resolve('lib/core/runtime/AvenxComponent.js')).href;
const avenxPageUrl = pathToFileURL(path.resolve('lib/core/runtime/AvenxPage.js')).href;
const avenxRuntimeUrl = pathToFileURL(path.resolve('lib/core/index.js')).href;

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

let moduleSeq = 0;

/**
 * Compiles and dynamically imports a component or page in production mode.
 * @param {string} source - Component/page source.
 * @param {string} name - Class name.
 * @param {object} [options] - Compile options.
 * @param {'component'|'page'} [options.kind] - Unit kind.
 * @param {boolean} [options.production] - Production flag.
 * @returns {Promise<{ComponentClass: Function, body: string, fallbacks: object[], cleanup: Function}>}
 */
async function loadCompiledUnit(source, name, { kind = 'component', production = true } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-dl-')));
  const ext = kind === 'page' ? 'page.js' : 'component.js';
  const srcFile = path.join(dir, `${name}.${ext}`);
  fs.writeFileSync(srcFile, source);

  const compiler = new AvenxCompiler({ production, rootDir: dir });
  compiler.init();
  compiler.componentParser.renderFallbacks = [];
  const body = kind === 'page' ? compiler.compilePage(srcFile) : compiler.compileComponent(srcFile);
  const fallbacks = [...compiler.componentParser.renderFallbacks];

  if (!/__axProgram\s*=/.test(body)) {
    return {
      ComponentClass: null,
      body,
      fallbacks,
      cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
    };
  }

  const modPath = path.join(dir, `${name}_${moduleSeq++}.mjs`);
  const baseImport =
    kind === 'page'
      ? `import { AvenxPage } from ${JSON.stringify(avenxPageUrl)};\n${runtimeImportStatement('AvenxComponent', avenxComponentUrl, avenxRuntimeUrl)}`
      : runtimeImportStatement('AvenxComponent', avenxComponentUrl, avenxRuntimeUrl);
  fs.writeFileSync(modPath, `${baseImport}\n${body}\nexport default ${name};\n`);
  const mod = await import(pathToFileURL(modPath).href);

  return {
    ComponentClass: mod.default,
    body,
    fallbacks,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

const teardownDom = setupDom();

try {
  assert.strictEqual(
    hasStringRenderer(),
    false,
    'test must run with @avenx-no-dev-runtime and no string renderer installed',
  );

  // AC #1: Issue #2210 reproduction page compiles cleanly with zero AVX_W47.
  {
    const reproPage = `
<state label="'metrics'" />
<div>
  <p id="outside">{{ label }}</p>
  <@deadlock name="metrics-panel" maxDepth="50" action="fallback" isolated="true">
    <p id="inside">inside {{ label }}</p>
    <@fallback as="err">
      <p id="fb">{{ name }}: {{ err.message }}</p>
    </@fallback>
  </@deadlock>
</div>
`;
    const warnings = [];
    const origWarn = logger.warn;
    logger.warn = (msg) => warnings.push(String(msg));
    const { ComponentClass, fallbacks, cleanup } = await loadCompiledUnit(reproPage, 'ReproDeadlockPage', {
      kind: 'page',
      production: true,
    });
    logger.warn = origWarn;
    try {
      assert.ok(ComponentClass?.__axProgram, 'repro page must compile to __axProgram');
      assert.strictEqual(fallbacks.length, 0, 'repro page must have zero renderFallbacks');
      assert.ok(
        !warnings.some((w) => w.includes('AVX_W47')),
        `must emit zero AVX_W47 warnings, got: ${warnings.join('\n')}`,
      );
    } finally {
      cleanup();
    }
  }
  console.log('  ✅ AC #1: Issue #2210 page compiles to render program with zero AVX_W47');

  // AC #3 (1, 2): Automatic action="fallback" on child watcher cycle + isolated="true" containment.
  {
    resetScheduler();
    setSchedulerMaxFlushCount(25);
    const errors = [];
    const origError = logger.error;
    logger.error = (msg) => errors.push(String(msg));

    const loopSource = `
<state a="0" />
<action name="onUpdate">if (a > 0) { a = a + 1; }</action>
<div>
  <span id="loop-val">{{ a }}</span>
</div>
`;
    const hostSource = `
<state outsideCount="10" hostTag="'metrics'" />
<action name="bumpOutside">outsideCount = outsideCount + 1;</action>
<div>
  <p id="outside">out:{{ outsideCount }}</p>
  <button id="bump" @click="bumpOutside()">bump</button>
  <@deadlock name="metrics-panel" maxDepth="50" action="fallback" isolated="true">
    <Loop />
    <@fallback as="err">
      <div class="fb-content">
        <span id="fb-name">{{ name }}</span>
        <span id="fb-alias">{{ err.message }}</span>
        <span id="fb-host">{{ hostTag }}</span>
      </div>
    </@fallback>
  </@deadlock>
</div>
`;

    const loopUnit = await loadCompiledUnit(loopSource, 'Loop', { kind: 'component', production: true });
    const hostUnit = await loadCompiledUnit(hostSource, 'HostIsolatedPage', { kind: 'page', production: true });

    const root = document.createElement('div');
    document.body.appendChild(root);
    const page = new hostUnit.ComponentClass({}, new Map([['Loop', loopUnit.ComponentClass]]));
    page.mount(root);

    try {
      const loopComp = root.querySelector('[data-avenx-comp="Loop"]')?.__avenx_comp_instance;
      assert.ok(loopComp, 'Loop child component must mount inside compiled <@deadlock>');
      assert.strictEqual(root.querySelector('#outside').textContent, 'out:10');

      // Schedule both an outside update and a reactive cycle inside the isolated boundary.
      page.state.outsideCount = 11;
      loopComp.state.a = 1;
      await nextTick();
      await nextTick();

      assert.ok(
        errors.some((e) => e.includes(AvenxErrorCodes.REACTIVE_DEADLOCK_DETECTED)),
        'AVX_R18 should be logged on cycle detection',
      );
      assert.ok(root.querySelector('.ax-deadlock-fallback'), 'action="fallback" should render .ax-deadlock-fallback');
      assert.strictEqual(root.querySelector('#fb-name').textContent, 'metrics-panel');
      assert.ok(root.querySelector('#fb-alias').textContent.length > 0, 'custom alias err.message should render');
      assert.strictEqual(root.querySelector('#fb-host').textContent, 'metrics');
      assert.strictEqual(root.querySelector('[data-avenx-comp="Loop"]'), null, 'deadlocked child should be unmounted');
      assert.strictEqual(loopComp.$isUnmounted, true, 'deadlocked child instance should be unmounted');

      // Outside region remains intact and continues updating reactively.
      assert.strictEqual(root.querySelector('#outside').textContent, 'out:11');
      root.querySelector('#bump').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await nextTick();
      assert.strictEqual(root.querySelector('#outside').textContent, 'out:12');
    } finally {
      logger.error = origError;
      page.unmount();
      root.remove();
      loopUnit.cleanup();
      hostUnit.cleanup();
    }
  }
  console.log(
    '  ✅ AC #3 (1,2): automatic action="fallback", fallback scope, child unmount & isolated="true" verified',
  );

  // AC #3 (3): maxDepth overrides global scheduler flush budget.
  {
    resetScheduler();
    setSchedulerMaxFlushCount(25);
    const errors = [];
    const origError = logger.error;
    logger.error = (msg) => errors.push(String(msg));

    const unit = await loadCompiledUnit(
      `
<state count="0" />
<action name="onUpdate">if (count > 0 && count < 20) { count = count + 1; }</action>
<div>
  <@deadlock name="tight" maxDepth="5" action="fallback">
    <p id="cnt">{{ count }}</p>
    <@fallback as="err"><p id="tight-fb">{{ name }}:{{ err.message }}</p></@fallback>
  </@deadlock>
</div>
`,
      'MaxDepthComp',
    );
    const host = document.createElement('div');
    const comp = new unit.ComponentClass();
    try {
      comp.mount(host);
      comp.state.count = 1;
      await nextTick();
      assert.ok(host.querySelector('#tight-fb'), 'maxDepth="5" must trip before global limit 25');
      assert.ok(errors.some((e) => e.includes(AvenxErrorCodes.REACTIVE_DEADLOCK_DETECTED)));
    } finally {
      logger.error = origError;
      comp.unmount();
      unit.cleanup();
    }
  }
  console.log('  ✅ AC #3 (3): maxDepth per-boundary budget override verified');

  // AC #3 (4, 5, 7): Manual named/unnamed trip, repeated-trip guard, reset(), default `error` binding, and unmount disposal.
  {
    const unit = await loadCompiledUnit(
      `
<state hostVal="'ok'" />
<div>
  <@deadlock name="panel">
    <p id="body">active {{ hostVal }}</p>
    <@fallback>
      <p id="fb">{{ name }}|{{ error.message }}|{{ hostVal }}</p>
    </@fallback>
  </@deadlock>
</div>
`,
      'ManualTripComp',
    );
    const host = document.createElement('div');
    const comp = new unit.ComponentClass();
    try {
      comp.mount(host);
      assert.strictEqual(host.querySelector('#body').textContent, 'active ok');

      // Named trip
      comp.$tripDeadlockBoundary('panel', new Error('first trip'));
      assert.strictEqual(host.querySelector('#body'), null);
      assert.strictEqual(host.querySelector('#fb').textContent, 'panel|first trip|ok');

      // Repeated trip ignored until reset
      comp.$tripDeadlockBoundary('panel', new Error('second trip'));
      assert.strictEqual(host.querySelector('#fb').textContent, 'panel|first trip|ok');

      // Reset clears internal tripped marker without removing .ax-deadlock-fallback DOM
      comp.$resetDeadlockBoundary('panel');
      assert.ok(host.querySelector('.ax-deadlock-fallback'), 'reset must preserve .ax-deadlock-fallback DOM');
      assert.strictEqual(host.querySelector('#body'), null);

      // Unnamed trip after reset updates fallback error
      comp.$tripDeadlockBoundary(undefined, { message: 'after reset' });
      assert.strictEqual(host.querySelector('#fb').textContent, 'panel|after reset|ok');

      comp.unmount();
      assert.strictEqual(comp.$isUnmounted, true);
    } finally {
      comp.unmount();
      unit.cleanup();
    }
  }
  console.log('  ✅ AC #3 (4,5,7): named/unnamed manual trip, repeated-trip guard, reset, and unmount verified');

  // AC #3 (6): action="throw" propagates to an enclosing compiled <@errorBoundary>.
  {
    resetScheduler();
    setSchedulerMaxFlushCount(25);
    const errors = [];
    const origError = logger.error;
    logger.error = (msg) => errors.push(String(msg));

    const unit = await loadCompiledUnit(
      `
<state count="0" />
<action name="onUpdate">if (count > 0 && count < 20) { count = count + 1; }</action>
<div>
  <@errorBoundary>
    <@fallback as="ebErr"><p id="eb-caught">{{ ebErr.code }}</p></@fallback>
    <@deadlock name="thrower" maxDepth="4" action="throw">
      <p>{{ count }}</p>
    </@deadlock>
  </@errorBoundary>
</div>
`,
      'ActionThrowComp',
    );
    const host = document.createElement('div');
    const comp = new unit.ComponentClass();
    try {
      comp.mount(host);
      comp.state.count = 1;
      await nextTick();
      assert.strictEqual(
        host.querySelector('#eb-caught')?.textContent,
        AvenxErrorCodes.REACTIVE_DEADLOCK_DETECTED,
        'action="throw" should propagate to enclosing compiled <@errorBoundary>',
      );
    } finally {
      logger.error = origError;
      comp.unmount();
      unit.cleanup();
    }
  }
  console.log('  ✅ AC #3 (6): action="throw" propagation to compiled <@errorBoundary> verified');

  // AC #4: Invalid maxDepth / action / isolated still emit AVX_W35 while compiling cleanly.
  {
    const warnings = [];
    const origWarn = logger.warn;
    logger.warn = (msg) => warnings.push(String(msg));
    const unit = await loadCompiledUnit(
      `
<state n="1" />
<div>
  <@deadlock name="bad" maxDepth="-2" action="explode" isolated="maybe">
    <p>{{ n }}</p>
  </@deadlock>
</div>
`,
      'InvalidAttrsComp',
    );
    logger.warn = origWarn;
    try {
      assert.ok(unit.ComponentClass?.__axProgram, 'boundary with invalid attrs should still compile');
      const w35 = warnings.filter((w) => w.includes('AVX_W35'));
      assert.strictEqual(w35.length, 3, `expected 3 AVX_W35 warnings, got ${w35.length}`);
    } finally {
      unit.cleanup();
    }
  }
  console.log('  ✅ AC #4: AVX_W35 warnings preserved for invalid <@deadlock> attributes');

  // AC #5: Unmodelled construct inside <@deadlock> or <@fallback> reports its own AVX_W47 cause.
  {
    const bodyRefusal = await loadCompiledUnit(
      `
<state attr="'data-x'" v="" />
<div>
  <@deadlock name="inner-refusal">
    <div :[attr]="v"></div>
  </@deadlock>
</div>
`,
      'InnerRefusalBodyComp',
    );
    const fbRefusal = await loadCompiledUnit(
      `
<state attr="'data-x'" v="" />
<div>
  <@deadlock name="fb-refusal">
    <p>ok</p>
    <@fallback><div :[attr]="v"></div></@fallback>
  </@deadlock>
</div>
`,
      'InnerRefusalFbComp',
    );
    try {
      assert.strictEqual(bodyRefusal.fallbacks.length, 1);
      assert.ok(bodyRefusal.fallbacks[0].reason.includes('dynamic attribute'));
      assert.ok(!bodyRefusal.fallbacks[0].reason.includes('deadlock'));

      assert.strictEqual(fbRefusal.fallbacks.length, 1);
      assert.ok(fbRefusal.fallbacks[0].reason.includes('dynamic attribute'));
      assert.ok(!fbRefusal.fallbacks[0].reason.includes('deadlock'));
    } finally {
      bodyRefusal.cleanup();
      fbRefusal.cleanup();
    }
  }
  console.log('  ✅ AC #5: inner unmodelled construct reports its own AVX_W47 cause');

  console.log('🎉 All compiled <@deadlock> tests passed without string renderer!');
} finally {
  teardownDom();
}
