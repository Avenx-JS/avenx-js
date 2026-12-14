import test from 'node:test';
import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import AvenxCompiler from '../../lib/compiler.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { runtimeImportStatement } from '../../lib/core/tooling/index.js';

const avenxComponentUrl = pathToFileURL(path.resolve('lib/core/runtime/AvenxComponent.js')).href;
const avenxPageUrl = pathToFileURL(path.resolve('lib/core/runtime/AvenxPage.js')).href;
const avenxRuntimeUrl = pathToFileURL(path.resolve('lib/core/index.js')).href;

let moduleSeq = 0;

/**
 * Compiles and dynamically imports a component or page class in the requested mode.
 * @param {string} source - Component SFC source.
 * @param {string} name - Component class name.
 * @param {boolean} production - Whether to compile in production mode.
 * @param {'component'|'page'} [kind] - Whether to compile as a component or a page.
 * @returns {Promise<{ComponentClass: Function, cleanup: Function}>}
 */
async function loadCompiledComponent(source, name, production, kind = 'component') {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-bound-')));
  const ext = kind === 'page' ? 'page.js' : 'component.js';
  const srcFile = path.join(dir, `${name}.${ext}`);
  fs.writeFileSync(srcFile, source);

  const compiler = new AvenxCompiler({ production });
  compiler.init();
  compiler.componentParser.renderFallbacks = [];
  const body = kind === 'page' ? compiler.compilePage(srcFile) : compiler.compileComponent(srcFile);

  assert.strictEqual(
    compiler.componentParser.renderFallbacks.length,
    0,
    `${name} (production=${production}) must compile without AVX_W47 fallback: ${JSON.stringify(compiler.componentParser.renderFallbacks)}`,
  );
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

test('Compiled <@suspense> and <@errorBoundary> runtime behavior', async (t) => {
  for (const production of [false, true]) {
    const mode = production ? 'production' : 'development';

    await t.test(`[${mode}] <@suspense> transitions pending -> resolved and preserves fine-grained DOM identity`, async () => {
      const source = `
<state count="0" />
<resource name="greeting">
  return new Promise((resolve) => setTimeout(() => resolve('Hello World'), 20));
</resource>
<action name="inc">count = count + 1;</action>

<div>
  <h1 id="outside">out:{{ count }}</h1>
  <@suspense>
    <@fallback><span id="fb">loading...</span></@fallback>
    <div id="box">
      <p id="sib">static sibling</p>
      <p id="res">{{ greeting }}</p>
      <p id="cnt">{{ count }}</p>
      <button id="inc" @click="inc()">+</button>
    </div>
  </@suspense>
</div>
`;
      const { ComponentClass, cleanup } = await loadCompiledComponent(source, 'CompiledSuspMode', production);
      t.after(cleanup);

      const host = document.createElement('div');
      const comp = new ComponentClass();
      t.after(() => comp.unmount());
      comp.mount(host);

      assert.ok(host.querySelector('#fb'), 'fallback shown while pending');
      assert.strictEqual(host.querySelector('#box'), null, 'body hidden while pending');
      assert.strictEqual(host.querySelector('#outside').textContent, 'out:0');

      await new Promise((r) => setTimeout(r, 45));
      await comp.nextTick();

      assert.strictEqual(host.querySelector('#fb'), null, 'fallback removed on resolve');
      assert.strictEqual(host.querySelector('#res').textContent, 'Hello World');
      assert.strictEqual(host.querySelector('#cnt').textContent, '0');

      const sibBefore = host.querySelector('#sib');
      host.querySelector('#inc').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await comp.nextTick();

      assert.strictEqual(host.querySelector('#cnt').textContent, '1');
      assert.strictEqual(host.querySelector('#outside').textContent, 'out:1');
      assert.strictEqual(
        host.querySelector('#sib'),
        sibBefore,
        'fine-grained update inside <@suspense> must keep sibling DOM node intact',
      );
    });

    await t.test(`[${mode}] <@errorBoundary> catches render errors, binds alias or default "error", and recovers on state change`, async () => {
      const source = `
<state obj="null" label="'initial'" />
<action name="recover">obj = { text: 'recovered' };</action>

<div>
  <span id="out">{{ label }}</span>
  <@errorBoundary>
    <@fallback as="err">
      <div id="eb-fb">
        <span id="msg">{{ err.message }}</span>
        <button id="fix" @click="recover()">Fix</button>
      </div>
    </@fallback>
    <p id="ok">{{ obj.text }}</p>
  </@errorBoundary>
  <@errorBoundary>
    <@fallback><span id="default-err">{{ error.message }}</span></@fallback>
    <p id="ok2">{{ obj.text }}</p>
  </@errorBoundary>
</div>
`;
      const { ComponentClass, cleanup } = await loadCompiledComponent(source, 'CompiledEbRecover', production);
      t.after(cleanup);

      const host = document.createElement('div');
      const comp = new ComponentClass();
      t.after(() => comp.unmount());
      comp.mount(host);

      assert.ok(host.querySelector('#eb-fb'), 'custom alias fallback mounted');
      assert.ok(host.querySelector('#msg').textContent.length > 0, 'caught error message rendered via alias');
      assert.ok(host.querySelector('#default-err').textContent.length > 0, 'default error alias rendered');
      assert.strictEqual(host.querySelector('#ok'), null);
      assert.strictEqual(host.querySelector('#out').textContent, 'initial');

      host.querySelector('#fix').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await comp.nextTick();

      assert.strictEqual(host.querySelector('#eb-fb'), null, 'fallback removed after state recovery');
      assert.strictEqual(host.querySelector('#default-err'), null);
      assert.strictEqual(host.querySelector('#ok').textContent, 'recovered');
      assert.strictEqual(host.querySelector('#ok2').textContent, 'recovered');
    });

    await t.test(`[${mode}] <@errorBoundary> wrapping <@suspense> handles pending -> rejected -> refetch recovery`, async () => {
      const source = `
<state shouldFail="true" />
<resource name="data">
  if (shouldFail) {
    return new Promise((_, reject) => setTimeout(() => reject(new Error('boom-500')), 15));
  }
  return new Promise((resolve) => setTimeout(() => resolve('clean-ok'), 15));
</resource>
<action name="retry">
  shouldFail = false;
  this.$resources.data.refetch();
</action>

<div>
  <@errorBoundary>
    <@fallback as="err">
      <div id="err-box">
        <span id="err-msg">{{ err.message }}</span>
        <button id="retry" @click="retry()">Retry</button>
      </div>
    </@fallback>
    <@suspense>
      <@fallback><div id="susp-box">Loading...</div></@fallback>
      <div id="ok-box">{{ data }}</div>
    </@suspense>
  </@errorBoundary>
</div>
`;
      const { ComponentClass, cleanup } = await loadCompiledComponent(source, 'NestedBoundaries', production);
      t.after(cleanup);

      const host = document.createElement('div');
      const comp = new ComponentClass();
      t.after(() => comp.unmount());
      comp.mount(host);

      assert.ok(host.querySelector('#susp-box'), 'initially suspended');
      assert.strictEqual(host.querySelector('#err-box'), null);

      await new Promise((r) => setTimeout(r, 40));
      await comp.nextTick();

      assert.strictEqual(host.querySelector('#susp-box'), null, 'suspense cleared on rejection');
      assert.strictEqual(host.querySelector('#err-msg')?.textContent, 'boom-500');

      host.querySelector('#retry').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
      await comp.nextTick();

      assert.strictEqual(host.querySelector('#err-box'), null, 'error fallback removed after recovery');
      assert.strictEqual(host.querySelector('#ok-box')?.textContent, 'clean-ok');
    });

    await t.test(`[${mode}] <@errorBoundary> catches child component render and resource errors`, async () => {
      const pageSource = `
<div>
  <h1 id="title">Host</h1>
  <@errorBoundary>
    <@fallback as="err"><div id="child-err">caught: {{ err.message }}</div></@fallback>
    <BrokenChild />
  </@errorBoundary>
</div>
`;
      const { ComponentClass: HostPage, cleanup } = await loadCompiledComponent(pageSource, 'HostPage', production, 'page');
      t.after(cleanup);

      class BrokenChild extends AvenxComponent {
        render() {
          throw new Error('child exploded');
        }
      }

      document.body.innerHTML = '<div id="app"></div>';
      const app = new AvenxApp({ target: '#app' });
      app.register('BrokenChild', BrokenChild);
      app.register('HostPage', HostPage);
      app.mount('HostPage');
      const root = document.querySelector('#app');
      t.after(() => root.__avenx_comp_instance?.unmount());

      assert.strictEqual(root.querySelector('#title').textContent, 'Host');
      assert.strictEqual(root.querySelector('#child-err')?.textContent, 'caught: child exploded');
    });
  }

  await t.test('<@suspense> unmounted mid-flight ignores late promise resolution without errors', async () => {
    const source = `
<resource name="late">
  return new Promise((resolve) => { globalThis.__lateResolve = resolve; });
</resource>
<div>
  <@suspense>
    <@fallback><span id="wait">waiting</span></@fallback>
    <span id="done">{{ late }}</span>
  </@suspense>
</div>
`;
    const { ComponentClass, cleanup } = await loadCompiledComponent(source, 'MidFlightUnmount', true);
    t.after(() => {
      delete globalThis.__lateResolve;
      cleanup();
    });

    const host = document.createElement('div');
    const comp = new ComponentClass();
    comp.mount(host);
    const resolveLate = globalThis.__lateResolve;

    assert.ok(host.querySelector('#wait'));
    comp.unmount();
    resolveLate('too late');
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(host.innerHTML, '');
  });

  await t.test('<@errorBoundary> does not swallow STATE_MUTATION_IN_UPDATE', async () => {
    const source = `
<state n="0" />
<computed name="illegal" value="(n = n + 1)" />
<div>
  <@errorBoundary>
    <@fallback as="err"><span id="caught">{{ err.message }}</span></@fallback>
    <span>{{ illegal }}</span>
  </@errorBoundary>
</div>
`;
    const { ComponentClass, cleanup } = await loadCompiledComponent(source, 'StateMutationBoundary', true);
    t.after(cleanup);

    const host = document.createElement('div');
    const comp = new ComponentClass();
    t.after(() => comp.unmount());

    assert.throws(
      () => comp.mount(host),
      (err) => err && err.code === AvenxErrorCodes.STATE_MUTATION_IN_UPDATE,
    );
  });
});
