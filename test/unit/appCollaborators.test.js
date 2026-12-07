import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import '../helpers/register-interpreter.js';
import '../../lib/core/renderer/installStringRenderer.js';

import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { AvenxError, AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { bridge } from '../../lib/core/runtime/bridge.js';
import {
  withHookAliases,
  registerComponent,
  registerPage,
  registerGuard,
  isPageLoader,
  resolvePage,
  registerDirective,
  registerBridge,
} from '../../lib/core/runtime/app/registries.js';
import { findNestedOwner, mountNestedComponents } from '../../lib/core/runtime/app/nestedMounting.js';
import {
  createPageCache,
  resolvePageTargets,
  reuseActivePage,
  reserveKeepAliveEntry,
  deactivateOrUnmountOutgoing,
  mountResolvedPages,
  clearKeepAliveCache,
} from '../../lib/core/runtime/app/pageMounting.js';

const DOM_KEYS = [
  'window',
  'document',
  'DOMParser',
  'Node',
  'HTMLElement',
  'HTMLTemplateElement',
  'DocumentFragment',
  'CustomEvent',
  'Event',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'getComputedStyle',
];

async function withDom(fn) {
  const win = new Window({ url: 'http://localhost/' });
  const saved = new Map();
  for (const key of DOM_KEYS) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    if (win[key] !== undefined) {
      globalThis[key] =
        typeof win[key] === 'function' && win[key].prototype === undefined ? win[key].bind(win) : win[key];
    }
  }
  try {
    return await fn(win);
  } finally {
    for (const [key, desc] of saved.entries()) {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete globalThis[key];
      }
    }
    await win.happyDOM.close();
  }
}

function captureWarnings(fn) {
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.map(String).join(' '));
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return result.finally(() => {
        console.warn = origWarn;
      });
    }
    console.warn = origWarn;
    return { result, warnings };
  } catch (err) {
    console.warn = origWarn;
    throw err;
  }
}

test('app/registries: withHookAliases preserves shorthand functions and maps legacy aliases', () => {
  const shorthand = () => {};
  assert.equal(withHookAliases(shorthand), shorthand);
  assert.equal(withHookAliases(null), null);

  const legacy = {
    bind() {
      return 'bound';
    },
    update() {
      return 'updated';
    },
    unbind() {
      return 'unbound';
    },
  };
  const wrapped = withHookAliases(legacy);
  assert.notEqual(wrapped, legacy);
  assert.equal(Object.getPrototypeOf(wrapped), legacy);
  assert.equal('mounted' in legacy, false);
  assert.equal(wrapped.mounted(), 'bound');
  assert.equal(wrapped.updated(), 'updated');
  assert.equal(wrapped.unmounted(), 'unbound');

  const both = {
    mounted: () => 'standard',
    bind: () => 'legacy',
  };
  const wrappedBoth = withHookAliases(both);
  assert.equal(wrappedBoth.mounted(), 'standard');
});

test('app/registries: registerComponent validates names, classes, and duplicates', () => {
  const components = new Map();
  class Card extends AvenxComponent {}

  registerComponent(components, 'Card', Card);
  assert.equal(components.get('Card'), Card);

  captureWarnings(() => {
    assert.throws(() => registerComponent(components, '', Card), /non-empty string/);
    assert.throws(() => registerComponent(components, 'Bad', () => {}), /extending AvenxComponent/);
    assert.throws(
      () => registerComponent(components, 'Card', Card),
      (err) => err instanceof AvenxError && err.code === AvenxErrorCodes.COMPILER_DUPLICATE_COMPONENT_NAME,
    );
  });
});

test('app/registries: registerPage, registerGuard, isPageLoader, and resolvePage handle sync and lazy entries', async () => {
  const pages = new Map();
  const guards = {};
  class HomePage extends AvenxComponent {}
  class AltPage extends AvenxComponent {}

  registerPage(pages, 'Home', HomePage);
  assert.equal(isPageLoader(pages, 'Home'), false);
  assert.equal(await resolvePage(pages, 'Home'), HomePage);

  // Identical re-registration stays silent; different class warns with AVX_W07
  const silent = captureWarnings(() => registerPage(pages, 'Home', HomePage));
  assert.equal(silent.warnings.length, 0);
  const overwrite = captureWarnings(() => registerPage(pages, 'Home', AltPage));
  assert.equal(overwrite.warnings.length, 1);
  assert.match(overwrite.warnings[0], /AVX_W07/);

  // Lazy loader unpacking and caching
  let calls = 0;
  registerPage(pages, 'Lazy', async () => {
    calls += 1;
    return { default: HomePage };
  });
  assert.equal(isPageLoader(pages, 'Lazy'), true);
  const resolved = await resolvePage(pages, 'Lazy');
  assert.equal(resolved, HomePage);
  assert.equal(calls, 1);
  assert.equal(isPageLoader(pages, 'Lazy'), false);
  assert.equal(await resolvePage(pages, 'Lazy'), HomePage);
  assert.equal(calls, 1);

  // Named export fallback and invalid resolution
  registerPage(pages, 'Named', async () => ({ Named: AltPage }));
  assert.equal(await resolvePage(pages, 'Named'), AltPage);

  registerPage(pages, 'Broken', async () => ({ default: 'not-a-component' }));
  await captureWarnings(async () => {
    await assert.rejects(
      () => resolvePage(pages, 'Missing'),
      (err) => err instanceof AvenxError && err.code === AvenxErrorCodes.PAGE_NOT_FOUND,
    );
    await assert.rejects(() => resolvePage(pages, 'Broken'), /extending AvenxComponent/);
  });

  // Guards
  const authGuard = () => true;
  const otherGuard = () => false;
  registerGuard(guards, 'Auth', authGuard);
  assert.equal(guards.Auth, authGuard);
  const guardSilent = captureWarnings(() => registerGuard(guards, 'Auth', authGuard));
  assert.equal(guardSilent.warnings.length, 0);
  const guardWarn = captureWarnings(() => registerGuard(guards, 'Auth', otherGuard));
  assert.equal(guardWarn.warnings.length, 1);
  captureWarnings(() => {
    assert.throws(() => registerGuard(guards, ' ', authGuard), /non-empty string/);
    assert.throws(() => registerGuard(guards, 'Bad', {}), /extending AvenxGuard/);
  });
});

test('app/registries: registerDirective and registerBridge validate, alias, and preserve bridge instances', () => {
  const directives = new Map();
  const custom = { bind: () => 'ok' };
  registerDirective(directives, 'focus', custom);
  assert.equal(directives.get('focus').mounted(), 'ok');

  const reservedWarn = captureWarnings(() => registerDirective(directives, 'if', {}));
  assert.equal(reservedWarn.warnings.length, 1);
  assert.match(reservedWarn.warnings[0], /reserved/);

  const bridges = {};
  const authBridge = bridge({ state: { user: 'ada' } });
  registerBridge(bridges, 'auth', authBridge);
  assert.equal(bridges.auth, authBridge);

  registerBridge(bridges, 'prefs', { theme: 'dark' });
  assert.equal(bridges.prefs.theme, 'dark');

  assert.throws(
    () => registerBridge(bridges, 'auth', authBridge),
    (err) =>
      err instanceof AvenxError &&
      err.code === AvenxErrorCodes.BRIDGE_ALREADY_EXISTS &&
      err.message.includes('Available bridges: prefs'),
  );
  captureWarnings(() => {
    assert.throws(() => registerBridge(bridges, '', {}), /non-empty string/);
  });
});

test('app/nestedMounting: findNestedOwner resolves ancestor, root, fallback, and null', async () => {
  await withDom(() => {
    const root = document.createElement('div');
    const parent = document.createElement('div');
    const middle = document.createElement('div');
    const leaf = document.createElement('div');
    root.appendChild(parent);
    parent.appendChild(middle);
    middle.appendChild(leaf);

    const parentInst = { id: 'parent' };
    const rootInst = { id: 'root' };
    const fallbackComp = { id: 'fallback' };

    assert.equal(findNestedOwner(leaf, root, null), null);
    assert.equal(findNestedOwner(leaf, root, fallbackComp), fallbackComp);

    root.__avenx_comp_instance = rootInst;
    assert.equal(findNestedOwner(leaf, root, fallbackComp), rootInst);

    parent.__avenx_comp_instance = parentInst;
    assert.equal(findNestedOwner(leaf, root, fallbackComp), parentInst);
  });
});

test('app/nestedMounting: mountNestedComponents mounts static, dynamic, multi-pass, props, and skips mounted/unregistered', async () => {
  await withDom(() => {
    class Leaf extends AvenxComponent {
      constructor(bridges, props) {
        super({}, {}, bridges, '<span data-leaf>{{ props.label }}:{{ store.tag }}</span>', {}, props, {}, {}, {});
      }
    }

    class Branch extends AvenxComponent {
      constructor(bridges, props) {
        super(
          { leafLabel: props.initial || 'from-branch' },
          {},
          bridges,
          '<div data-branch><div data-avenx-comp="Leaf" data-props-label="leafLabel"></div></div>',
          {},
          props,
          {},
          {},
          {},
        );
      }
    }

    class RootComp extends AvenxComponent {
      constructor(bridges) {
        super(
          { view: 'Leaf', dynLabel: 'dyn' },
          {},
          bridges,
          '<section>' +
            '<div data-avenx-comp="Branch" data-props-initial="\'hello\'"></div>' +
            '<div data-avenx-comp-dynamic="view" data-props-label="dynLabel"></div>' +
            '<div data-avenx-comp="Missing"></div>' +
            '<div id="pre-mounted" data-avenx-comp="Leaf"></div>' +
            '</section>',
          {},
          {},
          {},
          {},
          {},
        );
      }
    }

    const root = document.createElement('div');
    document.body.appendChild(root);
    const bridges = { store: { tag: 'B' } };
    const components = new Map([
      ['Branch', Branch],
      ['Leaf', Leaf],
    ]);

    const rootInst = new RootComp(bridges);
    rootInst.mount(root);
    const preMounted = root.querySelector('#pre-mounted');
    const sentinel = { existing: true };
    preMounted.__avenx_comp_instance = sentinel;

    // Also verify __axProps takes precedence over data-props-*
    const dynEl = root.querySelector('[data-avenx-comp-dynamic]');
    dynEl.__axProps = { label: 'compiled-prop' };

    const attached = [];
    const { result: instances, warnings } = captureWarnings(() =>
      mountNestedComponents(root, rootInst, {
        components,
        bridges,
        attachApp: (inst) => {
          inst.$app = { marker: true };
          attached.push(inst);
        },
      }),
    );

    assert.equal(instances.length, 3);
    assert.equal(attached.length, 3);
    assert.equal(preMounted.__avenx_comp_instance, sentinel);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Missing/);

    const leaves = root.querySelectorAll('[data-leaf]');
    assert.equal(leaves.length, 2);
    assert.equal(leaves[0].textContent, 'hello:B');
    assert.equal(leaves[1].textContent, 'compiled-prop:B');

    const branchInst = root.querySelector('[data-avenx-comp="Branch"]').__avenx_comp_instance;
    const nestedLeafInst = branchInst.$element.querySelector('[data-avenx-comp="Leaf"]').__avenx_comp_instance;
    assert.equal(branchInst.$parent, rootInst);
    assert.equal(branchInst.__axOwner, rootInst);
    assert.equal(nestedLeafInst.$parent, branchInst);
    assert.equal(nestedLeafInst.__axOwner, branchInst);
    assert.equal(nestedLeafInst.$app.marker, true);

    for (const inst of instances) inst.unmount();
    rootInst.unmount();
  });
});

test('app/pageMounting: createPageCache, reserveKeepAliveEntry, and clearKeepAliveCache handle eviction and reservation', async () => {
  await withDom(() => {
    const unmounted = [];
    const cache = createPageCache(1);
    const makeEntry = (name) => ({
      pageInstance: {
        $pageName: name,
        constructor: { name: `${name}Class` },
        unmount() {
          unmounted.push(name);
        },
      },
      domFragment: document.createDocumentFragment(),
    });

    cache.set('PageA', makeEntry('PageA'));
    cache.set('PageB', makeEntry('PageB'));
    assert.deepEqual(unmounted, ['PageA']);

    const reserved = reserveKeepAliveEntry(cache, 'PageB');
    assert.equal(reserved.name, 'PageB');
    assert.equal(reserved.cancelled, false);
    assert.equal(cache.has('PageB'), false);
    assert.equal(reserveKeepAliveEntry(cache, 'PageB'), null);

    // Clearing reserved entry marks cancelled and unmounts it
    assert.equal(clearKeepAliveCache('PageB', cache, reserved), true);
    assert.equal(reserved.cancelled, true);
    assert.deepEqual(unmounted, ['PageA', 'PageB']);

    // Clearing by $pageName and full clear on a multi-slot cache
    const multiCache = createPageCache(2);
    multiCache.set('key-c', makeEntry('PageC'));
    multiCache.set('key-d', makeEntry('PageD'));
    assert.equal(clearKeepAliveCache('PageC', multiCache, null), true);
    assert.equal(clearKeepAliveCache('NonExistent', multiCache, null), false);
    assert.equal(clearKeepAliveCache(undefined, multiCache, null), true);
    assert.deepEqual(unmounted, ['PageA', 'PageB', 'PageC', 'PageD']);
    assert.equal(clearKeepAliveCache('PageA', null, null), false);
  });
});

test('app/pageMounting: resolvePageTargets validates pages/layouts and detects lazy loaders', () => {
  class SyncPage extends AvenxComponent {}
  class LayoutComp extends AvenxComponent {}
  const pages = new Map([
    ['Home', SyncPage],
    ['Layout', LayoutComp],
    ['LazyPage', async () => SyncPage],
    ['LazyLayout', async () => LayoutComp],
  ]);
  const isLoader = (name) => isPageLoader(pages, name);

  assert.throws(
    () => resolvePageTargets(pages, 'Unknown', {}, isLoader),
    (err) => err instanceof AvenxError && err.code === AvenxErrorCodes.PAGE_NOT_FOUND,
  );
  assert.throws(
    () => resolvePageTargets(pages, 'Home', { layout: 'MissingLayout' }, isLoader),
    (err) => err instanceof AvenxError && err.code === AvenxErrorCodes.PAGE_NOT_FOUND,
  );
  assert.deepEqual(resolvePageTargets(pages, 'LazyPage', {}, isLoader), { needsResolve: 'LazyPage' });
  assert.deepEqual(resolvePageTargets(pages, 'Home', { layout: 'LazyLayout' }, isLoader), {
    needsResolve: 'LazyLayout',
  });

  const resolved = resolvePageTargets(pages, 'Home', { layout: 'Layout' }, isLoader);
  assert.equal(resolved.needsResolve, null);
  assert.equal(resolved.PageClass, SyncPage);
  assert.equal(resolved.LayoutClass, LayoutComp);
  assert.equal(resolved.layoutName, 'Layout');
});

test('app/pageMounting: reuseActivePage syncs params/state and triggers update only on change', () => {
  class PageA extends AvenxComponent {}
  class PageB extends AvenxComponent {}
  class LayoutA extends AvenxComponent {}

  let updates = 0;
  const activations = [];
  const page = new PageA();
  page.params = { id: '1', stale: 'x' };
  page.state.id = '1';
  page.state.stale = 'x';
  page.scheduleUpdate = () => {
    updates += 1;
  };
  page.onActivate = (p) => {
    activations.push({ ...p });
  };

  const miss = reuseActivePage([page], PageB, null, { id: '2' }, {}, () => {});
  assert.equal(miss.handled, false);

  const attached = [];
  const hit = reuseActivePage([page], PageA, null, { id: '2' }, {}, (inst) => attached.push(inst));
  assert.equal(hit.handled, true);
  assert.equal(attached[0], page);
  assert.equal(page.state.id, '2');
  assert.equal('stale' in page.state, false);
  assert.equal('stale' in page.params, false);
  assert.ok(updates > 0);
  assert.deepEqual(activations, [{ id: '2' }]);

  // Identical params must not trigger another scheduleUpdate
  const updatesBeforeNoop = updates;
  reuseActivePage([page], PageA, null, { id: '2' }, {}, () => {});
  assert.equal(updates, updatesBeforeNoop);

  // Same-layout reuse targets activeChild
  const layout = new LayoutA();
  const hitLayout = reuseActivePage([layout, page], PageA, LayoutA, { id: '3' }, { layout: LayoutA }, () => {});
  assert.equal(hitLayout.handled, true);
  assert.ok(updates > updatesBeforeNoop);
});

test('app/pageMounting: deactivateOrUnmountOutgoing and mountResolvedPages handle keep-alive, async unmount, layouts, and transitions', async () => {
  await withDom(async () => {
    const events = [];

    class LayoutShell extends AvenxComponent {
      constructor(bridges) {
        super({}, {}, bridges, '<div data-shell><main data-ax-router-view="true"></main></div>', {}, {}, {}, {}, {});
      }
    }

    class PageOne extends AvenxComponent {
      constructor(bridges) {
        super({}, {}, bridges, '<p class="one">One:{{ id }}</p>', {}, {}, {}, {}, {});
      }
      onActivate(params) {
        events.push(`one:activate:${params.id}`);
      }
      onDeactivate() {
        events.push('one:deactivate');
      }
    }

    class PageTwo extends AvenxComponent {
      constructor(bridges) {
        super({}, {}, bridges, '<p class="two">Two</p>', {}, {}, {}, {}, {});
      }
      onActivate() {
        events.push('two:activate');
      }
      unmount() {
        const res = super.unmount();
        return Promise.resolve(res).then(() => {
          events.push('two:async-unmount');
        });
      }
    }

    const target = document.createElement('div');
    document.body.appendChild(target);
    const cache = createPageCache(5);
    const bridges = {};
    const components = new Map();
    const attachApp = (inst) => {
      inst.$app = { marker: 'app' };
    };

    // 1. Fresh top-level keep-alive mount
    let active = mountResolvedPages({
      target,
      isSameLayout: false,
      activeLayout: undefined,
      LayoutClass: null,
      PageClass: PageOne,
      name: 'PageOne',
      params: { id: '1' },
      options: { keepAlive: true },
      bridges,
      components,
      reserved: null,
      attachApp,
    });
    assert.equal(active.length, 1);
    assert.equal(active[0].$app.marker, 'app');
    assert.equal(target.querySelector('.one').textContent, 'One:1');

    // 2. Deactivate keep-alive PageOne into cache
    const pageOneInst = active[0];
    const outgoingPromise = deactivateOrUnmountOutgoing({
      target,
      pageCache: cache,
      activeLayout: pageOneInst,
      activeChild: undefined,
      isSameLayout: false,
    });
    assert.equal(outgoingPromise, null);
    assert.equal(cache.has('PageOne'), true);
    assert.equal(target.childNodes.length, 0);

    // 3. Mount PageTwo with transition
    active = mountResolvedPages({
      target,
      isSameLayout: false,
      activeLayout: undefined,
      LayoutClass: null,
      PageClass: PageTwo,
      name: 'PageTwo',
      params: {},
      options: { transition: 'fade' },
      bridges,
      components,
      reserved: null,
      attachApp,
    });
    assert.equal(target.querySelector('.two').textContent, 'Two');

    // 4. Async unmount of PageTwo while restoring reserved PageOne
    const reserved = reserveKeepAliveEntry(cache, 'PageOne');
    const unmountP = deactivateOrUnmountOutgoing({
      target,
      pageCache: cache,
      activeLayout: active[0],
      activeChild: undefined,
      isSameLayout: false,
    });
    assert.ok(unmountP instanceof Promise);
    await unmountP;

    active = mountResolvedPages({
      target,
      isSameLayout: false,
      activeLayout: undefined,
      LayoutClass: null,
      PageClass: PageOne,
      name: 'PageOne',
      params: { id: '9' },
      options: { keepAlive: true },
      bridges,
      components,
      reserved,
      attachApp,
    });
    assert.equal(active[0], pageOneInst);
    assert.equal(active[0].params.id, '9');
    assert.ok(events.includes('two:async-unmount'));
    assert.ok(events.includes('one:deactivate'));
    assert.ok(events.includes('one:activate:9'));

    // 5. Layout + child mounting and same-layout child swap
    pageOneInst.unmount();
    active = mountResolvedPages({
      target,
      isSameLayout: false,
      activeLayout: undefined,
      LayoutClass: LayoutShell,
      PageClass: PageOne,
      name: 'PageOne',
      params: { id: '5' },
      options: { layout: LayoutShell },
      bridges,
      components,
      reserved: null,
      attachApp,
    });
    assert.equal(active.length, 2);
    const shellEl = target.querySelector('[data-shell]');
    assert.ok(shellEl.querySelector('.one'));

    active = mountResolvedPages({
      target,
      isSameLayout: true,
      activeLayout: active[0],
      LayoutClass: LayoutShell,
      PageClass: PageTwo,
      name: 'PageTwo',
      params: {},
      options: { layout: LayoutShell },
      bridges,
      components,
      reserved: null,
      attachApp,
    });
    assert.equal(active.length, 2);
    assert.equal(target.querySelector('[data-shell]'), shellEl);
    assert.ok(shellEl.querySelector('.two'));

    for (const inst of active) inst.unmount();
  });
});
