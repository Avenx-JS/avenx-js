/**
 * @file componentKey.test.js
 * @description `key` on a component tag: a new value rebuilds the instance (#2603).
 *
 * Every case runs on both render paths. The string path is reached as in
 * renderPathParity.test.js, by removing the compiled program from the classes.
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadComponent } from '../../lib/core/tooling/loadComponent.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { bridge } from '../../lib/core/runtime/bridge.js';
import { onScopeDispose } from '../../lib/core/reactive/scope.js';
import { ProxyHandlerFactory } from '../../lib/core/reactive/proxyHandler.js';
import { depMap } from '../../lib/core/reactive/watcher.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-component-key-'));
const log = [];
globalThis.__keyLog = log;
globalThis.__keyDispose = onScopeDispose;
let seq = 0;

/**
 * Compiles one file and returns its class.
 * @param {string} name - Kebab-case file name.
 * @param {string} source - Avenx source.
 * @param {boolean} compiled - False removes the render program, for the string path.
 * @param {'component'|'page'} [kind] - File kind.
 * @returns {Function} The class.
 */
function load(name, source, compiled, kind = 'component') {
  const file = path.join(dir, `${name}.${kind}.js`);
  fs.writeFileSync(file, source);
  const Class = loadComponent(file, { config: { logging: { silent: true } } });
  if (compiled) assert.ok(Class.__axProgram, `${name} must compile, or the two paths are not compared`);
  if (!compiled) delete Class.__axProgram;
  return Class;
}

/**
 * Lets queued updates run.
 * @param {number} [ms] - Extra time to wait.
 */
async function settle(ms = 0) {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
}

const HOOKS = ['onBeforeMount', 'onMount', 'onBeforeUpdate', 'onUnmount']
  .map((hook) => `<action name="${hook}"> globalThis.__keyLog.push('${hook} ' + this.props.id); </action>`)
  .join('\n');

const CHILD = `<state open="false" />
${HOOKS}
<div><b class="id">{{ props.id }}</b><i class="open">{{ open }}</i><slot></slot></div>`;

const INNER = `<state n="0" />
<action name="onMount"> globalThis.__keyLog.push('inner mount'); </action>
<action name="onUnmount"> globalThis.__keyLog.push('inner unmount'); </action>
<em class="inner">{{ n }}</em>`;

/**
 * Mounts a page with children.
 * @param {boolean} compiled - Which render path to use.
 * @param {string} template - The page source.
 * @param {Object<string, string>} [extra] - Further component sources by class name.
 * @returns {Promise<object>} The app, page and query helpers.
 */
async function mount(compiled, template, extra = {}) {
  document.body.innerHTML = '<div id="app"></div><div id="overlay"></div>';
  const app = new AvenxApp({ target: '#app' });
  for (const [name, source] of Object.entries({ ChildBox: CHILD, InnerBox: INNER, ...extra })) {
    const file = name.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
    app.register(name, load(file, source, compiled));
  }
  const Page = load(`key-page${seq++}`, template, compiled, 'page');
  app.registerPage('Page', Page);
  log.length = 0;
  app.mountPage('Page');
  await settle();
  const page = app.activePage;
  assert.strictEqual(page.$compiled, compiled);
  const all = (selector) => [...document.querySelectorAll(selector)];
  return {
    app,
    page,
    all,
    texts: (selector) => all(selector).map((el) => el.textContent.trim()),
    host: (name = 'ChildBox', at = 0) => all(`[data-avenx-comp="${name}"]`)[at],
    child: (name = 'ChildBox', at = 0) => all(`[data-avenx-comp="${name}"]`)[at].__avenx_comp_instance,
  };
}

/** @type {Array<[string, function(boolean): Promise<void>]>} */
const cases = [
  [
    'a new key rebuilds the instance, an unchanged one updates it',
    async (compiled) => {
      const t = await mount(
        compiled,
        '<state sel="1" other="a" /><div><p>before</p><ChildBox :id="sel + other" :key="sel" /><p>after</p></div>',
      );
      const [host, first] = [t.host(), t.child()];
      first.state.open = true;
      t.page.state.other = 'b';
      await settle();
      assert.strictEqual(t.child(), first, 'an unchanged key keeps the instance');
      assert.deepStrictEqual(t.texts('.id, .open'), ['1b', 'true']);

      log.length = 0;
      t.page.state.sel = 2;
      t.page.state.other = 'c';
      t.page.state.sel = 3;
      await settle();
      assert.deepStrictEqual(
        log,
        ['onUnmount 1b', 'onBeforeMount 3c', 'onMount 3c'],
        'one rebuild, and the old instance never saw the new props',
      );
      assert.notStrictEqual(t.child(), first);
      assert.ok(first.$isUnmounted);
      assert.strictEqual(t.host(), host, 'the host stays where it was');
      assert.deepStrictEqual(t.texts('.id, .open'), ['3c', 'false']);
      assert.strictEqual(t.child().props.key, 3, 'key still arrives as a prop');
      t.app.unmount();
    },
  ],
  [
    'data-ax-key on a component tag stays inert',
    async (compiled) => {
      const t = await mount(compiled, '<state sel="1" /><div><ChildBox :id="sel" data-ax-key="sel" /></div>');
      const first = t.child();
      t.page.state.sel = 2;
      await settle();
      assert.strictEqual(t.child(), first);
      t.app.unmount();
    },
  ],
  [
    'nothing of the old instance stays subscribed',
    async (compiled) => {
      const raw = { n: 0 };
      globalThis.__keyShared = new Proxy(raw, new ProxyHandlerFactory().create());
      const news = bridge({
        state: { sent: 0 },
        send() {
          this.emit('news');
        },
      });
      globalThis.__keyNews = news;
      const t = await mount(compiled, '<state sel="1" /><div><Watcher :id="sel" :key="sel" /></div>', {
        Watcher: `<state local="0" />
<action name="onMount">
  const id = this.props.id;
  this.$watch(() => globalThis.__keyShared.n, () => globalThis.__keyLog.push('watch ' + id));
  globalThis.__keyNews.on('news', () => globalThis.__keyLog.push('news ' + id));
  globalThis.__keyDispose(() => globalThis.__keyLog.push('dispose ' + id));
</action>
<action name="hit"> globalThis.__keyLog.push('click ' + this.props.id); </action>
<button @click="hit()">{{ props.id }}</button>`,
      });
      const subscribers = () => {
        let count = 0;
        for (const deps of depMap.get(raw).values()) count += deps.size;
        return count;
      };
      const before = subscribers();
      assert.ok(before > 0, 'the watcher is counted');
      for (const sel of [2, 3, 4]) {
        t.page.state.sel = sel;
        await settle();
      }
      assert.deepStrictEqual(log, ['dispose 1', 'dispose 2', 'dispose 3']);
      assert.strictEqual(subscribers(), before, 'three rebuilds leave as many subscriptions as one mount');
      log.length = 0;
      globalThis.__keyShared.n++;
      news.send();
      await settle();
      assert.deepStrictEqual(log, ['watch 4', 'news 4'], 'only the live instance hears either');
      log.length = 0;
      t.all('button')[0].click();
      assert.deepStrictEqual(log, ['click 4']);
      t.app.unmount();
    },
  ],
  [
    'parent refs, host listeners and focus',
    async (compiled) => {
      const t = await mount(
        compiled,
        `<state sel="1" pings="0" />
<action name="ping"> state.pings++; </action>
<div><input class="outside"><ChildBox :id="sel" :key="sel" data-ax-ref="box" @ping="ping()" /><u>{{ pings }}</u></div>`,
      );
      const first = t.child();
      assert.strictEqual(t.page.$refs.box, first);
      t.all('.outside')[0].focus();
      t.page.state.sel = 2;
      await settle();
      assert.strictEqual(t.page.$refs.box, t.child());
      assert.notStrictEqual(t.page.$refs.box, first);
      assert.strictEqual(document.activeElement, t.all('.outside')[0], 'focus elsewhere is not moved');
      t.child().$emit('ping');
      await settle();
      assert.deepStrictEqual(t.texts('u'), ['1'], 'the listener on the tag fires once');
      t.app.unmount();
    },
  ],
  [
    'slot content survives, and components in it are rebuilt too',
    async (compiled) => {
      const t = await mount(
        compiled,
        `<state sel="1" word="x" />
<div><ChildBox :id="sel" :key="sel"><span class="word">{{ word }}</span><InnerBox /></ChildBox></div>`,
      );
      const inner = t.child('InnerBox');
      inner.state.n = 5;
      t.page.state.word = 'y';
      await settle();
      log.length = 0;
      t.page.state.sel = 2;
      await settle();
      assert.deepStrictEqual(log, ['onUnmount 1', 'inner unmount', 'onBeforeMount 2', 'onMount 2', 'inner mount']);
      assert.deepStrictEqual(t.texts('.word, .inner'), ['y', '0']);
      assert.notStrictEqual(t.child('InnerBox'), inner);
      t.page.state.word = 'z';
      await settle();
      assert.deepStrictEqual(t.texts('.word'), ['z'], 'the parent still drives the projected nodes');
      t.app.unmount();
    },
  ],
  [
    'a component in the child template goes with it',
    async (compiled) => {
      const t = await mount(compiled, '<state sel="1" /><div><OuterBox :key="sel" /></div>', {
        OuterBox: '<section><InnerBox /></section>',
      });
      t.page.state.sel = 2;
      await settle();
      assert.deepStrictEqual(log, ['inner mount', 'inner unmount', 'inner mount']);
      assert.strictEqual(t.all('.inner').length, 1);
      t.app.unmount();
    },
  ],
  [
    'a keyed component inside another component, not the page',
    async (compiled) => {
      const t = await mount(compiled, '<state sel="1" /><div><MiddleBox :pick="sel" /></div>', {
        MiddleBox: '<section><ChildBox :id="props.pick" :key="props.pick" data-ax-ref="box" /></section>',
      });
      const middle = t.child('MiddleBox');
      log.length = 0;
      t.page.state.sel = 2;
      await settle();
      assert.strictEqual(t.child('MiddleBox'), middle);
      assert.deepStrictEqual(log, ['onUnmount 1', 'onBeforeMount 2', 'onMount 2']);
      assert.strictEqual(middle.$refs.box, t.child());
      t.app.unmount();
    },
  ],
  [
    'rows: the loop key moves a row, the component key rebuilds it',
    async (compiled) => {
      const t = await mount(
        compiled,
        `<state users='[{"id":1,"v":1},{"id":2,"v":1}]' />
<div><@for u in users key="u.id"><ChildBox :id="u.id" :key="u.v">v{{ u.v }}</ChildBox></@for></div>`,
      );
      assert.deepStrictEqual(t.texts('.id'), ['1', '2']);
      const [one, two] = [t.child('ChildBox', 0), t.child('ChildBox', 1)];
      log.length = 0;
      t.page.state.users = [...t.page.state.users].reverse();
      await settle();
      assert.deepStrictEqual([t.child('ChildBox', 0), t.child('ChildBox', 1)], [two, one], 'moved, not rebuilt');
      assert.ok(!log.some((line) => /Mount|Unmount/.test(line)), log.join());

      log.length = 0;
      t.page.state.users[1].v = 2;
      await settle();
      assert.deepStrictEqual(log, ['onUnmount 1', 'onBeforeMount 1', 'onMount 1']);
      assert.strictEqual(t.child('ChildBox', 0), two);
      assert.deepStrictEqual(t.texts('slot'), ['v1', 'v2']);

      t.page.state.users = [{ id: 3, v: 1 }];
      await settle();
      assert.deepStrictEqual(t.texts('.id'), ['3'], 'a removed row does not lend its instance to another item');
      assert.ok(two.$isUnmounted);
      t.app.unmount();
    },
  ],
  [
    'inside @if and @switch',
    async (compiled) => {
      // <@if> has no string-path implementation, so that half is compiled only.
      const conditional = compiled ? '<@if (show)><ChildBox :id="sel" :key="sel" /></@if>' : '';
      const t = await mount(
        compiled,
        `<state sel="1" show="true" />
<div>${conditional}
<@switch show><@case true><ChildBox :id="'s' + sel" :key="sel" /></@case><@default><p>off</p></@default></@switch></div>`,
      );
      log.length = 0;
      t.page.state.sel = 2;
      await settle();
      assert.deepStrictEqual(log.filter((line) => line.startsWith('onUnmount')).sort(), [
        ...(compiled ? ['onUnmount 1'] : []),
        'onUnmount s1',
      ]);
      assert.deepStrictEqual(t.texts('.id'), compiled ? ['2', 's2'] : ['s2']);
      log.length = 0;
      t.page.state.show = false;
      t.page.state.sel = 3;
      await settle();
      assert.ok(!log.some((line) => /onMount/.test(line)), `a component on its way out is not rebuilt: ${log.join()}`);
      assert.strictEqual(t.all('.id').length, 0);
      t.app.unmount();
    },
  ],
  [
    'inside a portal',
    async (compiled) => {
      const t = await mount(
        compiled,
        '<state sel="1" /><div><@portal to="#overlay"><ChildBox :id="sel" :key="sel" /></@portal></div>',
      );
      assert.deepStrictEqual(t.texts('#overlay .id'), ['1']);
      log.length = 0;
      t.page.state.sel = 2;
      await settle();
      assert.deepStrictEqual(log, ['onUnmount 1', 'onBeforeMount 2', 'onMount 2']);
      assert.deepStrictEqual(t.texts('#overlay .id'), ['2']);
      t.app.unmount();
    },
  ],
  [
    'under a transition the old instance leaves, then the new one enters',
    async (compiled) => {
      const t = await mount(
        compiled,
        '<state sel="1" /><div><transition name="fade"><ChildBox :id="sel" :key="sel" style="transition-duration: 20s" /></transition></div>',
      );
      const host = t.host();
      // Longer than any machine takes to get here: the test ends each phase itself.
      host.style.transitionDuration = '20s';
      const started = async (phase) => {
        for (let i = 0; i < 200 && !host.classList.contains(`fade-${phase}-to`); i++) await settle(5);
        assert.ok(host.classList.contains(`fade-${phase}-to`), `${phase} never started: ${host.className}`);
      };
      const end = async () => {
        host.dispatchEvent(new window.Event('transitionend'));
        await settle();
      };
      const first = t.child();
      log.length = 0;
      t.page.state.sel = 2;
      await settle();
      assert.ok(host.classList.contains('fade-leave-active'));
      assert.deepStrictEqual(t.texts('.id'), ['1'], 'the leaving instance keeps its props');
      await started('leave');
      t.page.state.sel = 3;
      await settle();
      assert.strictEqual(t.child(), first);
      assert.deepStrictEqual(log, []);
      await end();
      assert.deepStrictEqual(log, ['onUnmount 1', 'onBeforeMount 3', 'onMount 3']);
      assert.deepStrictEqual(t.texts('.id'), ['3']);
      assert.strictEqual(t.host(), host);
      assert.strictEqual(t.all('[data-avenx-comp="ChildBox"]').length, 1);
      await started('enter');
      await end();
      assert.ok(!/fade-/.test(host.className), host.className);

      t.page.state.sel = 4;
      await settle();
      t.app.unmount();
      log.length = 0;
      host.dispatchEvent(new window.Event('transitionend'));
      await settle(150);
      assert.deepStrictEqual(log, [], 'a page that goes away mid-leave mounts nothing');
    },
  ],
  [
    'an async onBeforeLeave delays the rebuild',
    async (compiled) => {
      let release;
      globalThis.__keyGate = () => new Promise((resolve) => (release = resolve));
      const t = await mount(compiled, '<state sel="1" /><div><SlowBox :id="sel" :key="sel" /></div>', {
        SlowBox: `${HOOKS}<p class="slow">{{ props.id }}</p>`,
      });
      const first = t.child('SlowBox');
      first.onBeforeLeave = () => globalThis.__keyGate();
      log.length = 0;
      t.page.state.sel = 2;
      await settle();
      assert.deepStrictEqual(t.texts('.slow'), ['1']);
      release();
      await settle();
      assert.deepStrictEqual(log, ['onUnmount 1', 'onBeforeMount 2', 'onMount 2']);
      assert.deepStrictEqual(t.texts('.slow'), ['2']);

      const second = t.child('SlowBox');
      second.onBeforeLeave = () => Promise.reject(new Error('no'));
      const error = logger.error;
      const errors = [];
      logger.error = (...args) => errors.push(args.join(' '));
      try {
        t.page.state.sel = 3;
        await settle();
      } finally {
        logger.error = error;
      }
      assert.ok(second.$isUnmounted, 'a rejected hook does not keep the old instance');
      assert.deepStrictEqual(t.texts('.slow'), ['3']);
      assert.strictEqual(errors.length, 1);
      t.app.unmount();
    },
  ],
  [
    'which keys are the same',
    async (compiled) => {
      const t = await mount(compiled, '<state k="1" n="0" /><div><ChildBox :id="n" :key="k" /></div>');
      const rebuiltBy = async (value) => {
        const before = t.child();
        t.page.state.k = value;
        t.page.state.n++;
        await settle();
        return t.child() !== before;
      };
      assert.strictEqual(await rebuiltBy('1'), true, '1 and "1" differ');
      assert.strictEqual(await rebuiltBy(NaN), true);
      assert.strictEqual(await rebuiltBy(NaN), false, 'NaN equals itself');
      assert.strictEqual(await rebuiltBy(null), true);
      assert.strictEqual(await rebuiltBy(undefined), true, 'null and undefined differ');
      assert.strictEqual(await rebuiltBy(0), true);
      assert.strictEqual(await rebuiltBy(-0), false);
      t.app.unmount();
    },
  ],
  [
    'an object key is reported and never rebuilds',
    async (compiled) => {
      const warn = logger.warn;
      const warnings = [];
      logger.warn = (message) => warnings.push(String(message));
      try {
        const t = await mount(compiled, '<state n="0" /><div><ChildBox :id="n" :key="{ id: n }" /></div>');
        const first = t.child();
        for (let i = 0; i < 3; i++) {
          t.page.state.n++;
          await settle();
        }
        assert.strictEqual(t.child(), first);
        assert.deepStrictEqual(t.texts('.id'), ['3']);
        assert.strictEqual(warnings.filter((line) => line.includes('AVX_W101')).length, 1, warnings.join('\n'));
        t.app.unmount();
      } finally {
        logger.warn = warn;
      }
    },
  ],
  [
    'a key inside an error boundary',
    async (compiled) => {
      const warn = logger.warn;
      const error = logger.error;
      logger.warn = logger.error = () => {};
      try {
        const t = await mount(
          compiled,
          `<state sel="1" /><div><@errorBoundary><ChildBox :id="sel" :key="sel" /><@fallback><p class="fell">fell</p></@fallback></@errorBoundary></div>`,
        );
        const first = t.child();
        log.length = 0;
        t.page.state.sel = 2;
        await settle();
        assert.notStrictEqual(t.child(), first);
        assert.deepStrictEqual(log, ['onUnmount 1', 'onBeforeMount 2', 'onMount 2']);
        assert.deepStrictEqual(t.texts('.id'), ['2']);
        assert.strictEqual(t.all('.fell').length, 0);
        t.app.unmount();
      } finally {
        logger.warn = warn;
        logger.error = error;
      }
    },
  ],
  [
    'a rebuilt component loads its resource again, showing its fallback meanwhile',
    async (compiled) => {
      let load;
      globalThis.__keyGate = () => new Promise((resolve) => (load = resolve));
      const t = await mount(compiled, '<state sel="1" /><div><LoadBox :id="sel" :key="sel" /></div>', {
        LoadBox: `<resource name="item"> const id = this.props.id; await globalThis.__keyGate(); return 'item ' + id; </resource>
<div><@suspense><b class="item">{{ item }}</b><@fallback><p class="wait">wait</p></@fallback></@suspense></div>`,
      });
      load();
      await settle();
      assert.deepStrictEqual(t.texts('.item'), ['item 1']);
      const first = t.child('LoadBox');
      t.page.state.sel = 2;
      await settle();
      assert.notStrictEqual(t.child('LoadBox'), first);
      assert.deepStrictEqual(t.texts('.item, .wait'), ['wait']);
      load();
      await settle();
      assert.deepStrictEqual(t.texts('.item, .wait'), ['item 2']);
      t.app.unmount();
    },
  ],
];

/**
 * A component mounted with `app.mount()` has no page to reconcile its children.
 */
async function testStandaloneRoot() {
  document.body.innerHTML = '<div id="app"></div>';
  const app = new AvenxApp({ target: '#app' });
  app.register('ChildBox', load('child-box', CHILD, true));
  app.register('InnerBox', load('inner-box', INNER, true));
  app.register(
    'RootBox',
    load(
      'root-box',
      '<state sel="1" /><div><ChildBox :id="sel" :key="sel" data-ax-ref="box"><InnerBox /></ChildBox></div>',
      true,
    ),
  );
  app.mount('RootBox');
  const root = app.activeComponents[0];
  log.length = 0;
  root.state.sel = 2;
  await settle();
  assert.deepStrictEqual(log, ['onUnmount 1', 'inner unmount', 'onBeforeMount 2', 'onMount 2', 'inner mount']);
  assert.strictEqual(root.$refs.box.props.id, 2);
  assert.ok(root.$refs.box instanceof AvenxComponent);
  assert.strictEqual(document.querySelectorAll('.inner').length, 1);
  app.unmount();
}

/**
 * Constructs only the string renderer has: a dynamic tag, and a scoped slot
 * whose template the new instance has to render again.
 */
async function testStringOnly() {
  const t = await mount(
    false,
    `<state sel="1" view="ChildBox" />
<div><Component :is="view" :id="sel" :key="sel"><InnerBox /></Component>
<RowBox :key="sel"><template data-slot-props="row"><q>{{ row.name }}</q></template></RowBox></div>`,
    { RowBox: '<state n="0" /><div><slot :name="\'n\' + n"></slot></div>', OtherBox: '<p class="other">other</p>' },
  );
  const dynamic = () => t.all('[data-avenx-comp-dynamic]')[0].__avenx_comp_instance;
  const [first, row] = [dynamic(), t.child('RowBox')];
  assert.deepStrictEqual(t.texts('q'), ['n0']);
  t.page.state.sel = 2;
  await settle();
  assert.notStrictEqual(dynamic(), first);
  assert.notStrictEqual(t.child('RowBox'), row);
  assert.deepStrictEqual(t.texts('.id, .inner, q'), ['2', '0', 'n0']);
  t.page.state.view = 'OtherBox';
  t.page.state.sel = 3;
  await settle();
  assert.deepStrictEqual(t.texts('.other'), ['other'], 'the key and the class can change together');
  t.app.unmount();
}

/**
 * A key that is a new primitive on every evaluation rebuilds once per update.
 * The compiled path evaluates it only when something it reads changes.
 */
async function testUnstableKey() {
  let calls = 0;
  globalThis.__keyNext = () => ++calls;
  const t = await mount(
    false,
    `<state n="0" /><action name="next"> return globalThis.__keyNext(); </action>
<div><p>{{ n }}</p><ChildBox :id="n" :key="next()" /></div>`,
  );
  log.length = 0;
  t.page.state.n = 1;
  await settle();
  assert.strictEqual(log.filter((line) => line.startsWith('onMount')).length, 1, log.join());
  t.app.unmount();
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
await testStandaloneRoot();
await testStringOnly();
await testUnstableKey();
fs.rmSync(dir, { recursive: true, force: true });
assert.strictEqual(failed, 0, `${failed} component key case(s) failed`);
console.log('✅ component key tests passed');
