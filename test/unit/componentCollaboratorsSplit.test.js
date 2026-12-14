/**
 * @file componentCollaboratorsSplit.test.js
 * @description Direct unit tests for the component collaborator modules under
 * `lib/core/runtime/component/` (`construct.js`, `errorReporting.js`,
 * `extend.js`, `renderProgram.js`, `provideInject.js`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import '../../lib/core/expression/interpreter.js';

import {
  resolveComponentOptions,
  mergeComponentMixins,
  createComponentState,
  initComponentMethods,
  initComponentResources,
  initDeclarativeWatchers,
} from '../../lib/core/runtime/component/construct.js';
import {
  handleComponentError,
  suspendRendering,
  collectErrorCapturedHooks,
  resetDeadlockBoundary,
} from '../../lib/core/runtime/component/errorReporting.js';
import { extendComponent } from '../../lib/core/runtime/component/extend.js';
import { createProgramInstance, mountProgramFragment } from '../../lib/core/runtime/component/renderProgram.js';
import { normalizeInjectMap, parseInjectEntry } from '../../lib/core/runtime/component/provideInject.js';
import { registerDeadlockBinding, unregisterDeadlockBinding } from '../../lib/core/renderer/deadlockManager.js';
import { ComputedRegistry } from '../../lib/core/reactive/createComputed.js';
import { ComponentScope } from '../../lib/core/runtime/ComponentScope.js';
import { DynamicEvaluator } from '../../lib/core/security/evaluator.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';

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
    'DocumentFragment',
    'CustomEvent',
    'Event',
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
  global.DocumentFragment = win.DocumentFragment;
  global.CustomEvent = win.CustomEvent;
  global.Event = win.Event;

  return () => {
    for (const [key, desc] of saved.entries()) {
      if (desc) Object.defineProperty(global, key, desc);
      else delete global[key];
    }
    win.close();
  };
}

test('construct.js: resolveComponentOptions extracts templateDeps, validates program, and processes bind directives', () => {
  const validProgram = { v: 2, html: '<div><!--axt:0--></div>', ops: [], elements: 0, texts: 1 };
  const resolved = resolveComponentOptions(
    {
      contracts: ['isolated'],
      imports: { fmt: (x) => x },
      atomic: { save: true },
      program: validProgram,
    },
    '<input data-ax-bind="name" /><span>{{ count }}</span>',
  );

  assert.ok(resolved.contracts.has('isolated'));
  assert.ok(resolved.templateDeps instanceof Set);
  assert.ok(resolved.templateDeps.has('count'));
  assert.strictEqual(resolved.hasImports, true);
  assert.strictEqual(typeof resolved.imports.fmt, 'function');
  assert.deepStrictEqual(resolved.atomicActions, { save: true });
  assert.strictEqual(resolved.program, validProgram);
  assert.ok(resolved.processedTemplate.includes('value="{{ name }}"'));
  assert.ok(resolved.processedTemplate.includes('@input="name = event.target.value"'));

  const invalid = resolveComponentOptions({ program: { v: 99, html: '', ops: [] } }, '<div>static</div>');
  assert.strictEqual(invalid.program, null);
});

test('construct.js: mergeComponentMixins fast-path and multi-mixin precedence', () => {
  const empty = mergeComponentMixins(
    [],
    { initialState: { a: 1 }, computed: {}, methods: {}, props: {}, styles: {} },
    ['onMount'],
    () => {
      throw new Error('should not be called on empty mixins');
    },
    (fn) => fn,
    () => false,
    () => {},
  );
  assert.deepStrictEqual(empty.mergedState, { a: 1 });
  assert.deepStrictEqual(empty.mixinProps, {});

  const instanceBag = { existing: 'keep' };
  const mixins = [
    {
      state: () => ({ a: 1, b: 10 }),
      methods: { m: () => 'm1' },
      customFn() {
        return this.existing;
      },
      existing: 'overwrite-attempt',
    },
    {
      data: { b: 20, c: 30 },
      props: { p: 1 },
    },
  ];

  const merged = mergeComponentMixins(
    mixins,
    {
      initialState: { c: 99 },
      computed: {},
      methods: { m: () => 'comp' },
      props: {},
      styles: {},
    },
    ['onMount'],
    (fn) => fn.call(instanceBag),
    (fn) => fn.bind(instanceBag),
    (k) => k in instanceBag,
    (k, v) => {
      instanceBag[k] = v;
    },
  );

  assert.deepStrictEqual(merged.mergedState, { a: 1, b: 20, c: 99 });
  assert.strictEqual(merged.mergedMethods.m(), 'comp');
  assert.deepStrictEqual(merged.mergedProps, { p: 1 });
  assert.strictEqual(instanceBag.existing, 'keep');
  assert.strictEqual(instanceBag.customFn(), 'keep');
  assert.strictEqual(typeof merged.mixinProps.customFn, 'function');
});

test('construct.js: createComponentState, initComponentMethods, initComponentResources, and initDeclarativeWatchers', async (t) => {
  const warnings = [];
  t.mock.method(logger, 'warn', (msg) => warnings.push(String(msg)));

  const owner = { constructor: { name: 'UnitComp' } };
  let methodsMap = {};
  const scopeOwner = {
    __computedKeys: () => ['doubled'],
    __methods: () => methodsMap,
    __isIsolated: () => false,
    __bridgeValues: () => ({}),
    __hasImports: () => false,
    __importValues: () => ({}),
    __resourceNames: () => [],
    get state() {
      return reactiveState;
    },
    props: {},
    styles: {},
    $route: {},
    $router: null,
    $emit: () => {},
    $watch: () => {},
    $watchEffect: () => {},
    $nextTick: () => {},
    $refs: {},
    $element: null,
    $slots: {},
    $app: null,
    $resources: {},
  };
  const scope = new ComponentScope(scopeOwner);
  const computedRegistry = new ComputedRegistry({ doubled: 'count * 2' });
  const evaluator = new DynamicEvaluator({});
  const changes = [];
  let keysInvalidated = 0;

  const stateSetup = createComponentState(
    { count: 2 },
    false,
    'UnitComp',
    computedRegistry,
    evaluator,
    scope,
    new Set(),
    new Set(),
    'UnitComp',
    owner,
    () => methodsMap,
    () => false,
    (key) => changes.push(key),
    () => {
      keysInvalidated++;
    },
    () => ({ componentName: 'UnitComp' }),
    (fn) => fn.call(owner),
  );
  const reactiveState = stateSetup.reactiveState;
  Object.defineProperty(owner, 'state', stateSetup.stateDescriptor);

  reactiveState.count = 3;
  reactiveState.extra = 'hi';
  assert.ok(changes.includes('count'));
  assert.ok(keysInvalidated >= 1);
  assert.strictEqual(reactiveState.doubled, 6);

  await Promise.resolve();
  assert.throws(
    () => {
      owner.state = {};
    },
    (err) => err && err.code === AvenxErrorCodes.STATE_DIRECT_REASSIGNMENT,
  );

  // initComponentMethods: actionThis binding, AVX_W26 warning, lifecycle hook replacement
  const stub = () => {};
  owner.onMount = stub;
  methodsMap = initComponentMethods(
    reactiveState,
    {
      bump: 'count = count + 1',
      mount: 'count = 0',
      onMount() {
        return this.count;
      },
    },
    evaluator,
    scope,
    'UnitComp',
    new Set(),
    undefined,
    null,
    ['mount', 'unmount', 'update', 'destroy', 'scheduleUpdate'],
    ['onMount'],
    () => owner.$resources,
    () => ({ componentName: 'UnitComp' }),
    (name) => owner[name] === stub,
    (name) => name in owner,
    (name, fn) => {
      owner[name] = fn;
    },
  );

  assert.ok(warnings.some((w) => w.includes(AvenxErrorCodes.COMPONENT_METHOD_RESERVED_KEY_COLLISION)));
  owner.bump();
  assert.strictEqual(reactiveState.count, 4);
  assert.strictEqual(owner.onMount(), 4);

  // initComponentResources
  const resSetup = initComponentResources(
    { user: () => 'Alice' },
    evaluator,
    scope,
    methodsMap,
    'UnitComp',
    new Set(),
    undefined,
    () => owner.state,
    owner,
    undefined,
    (name, getter) => Object.defineProperty(owner, name, { get: getter, enumerable: true, configurable: true }),
  );
  owner.$resources = resSetup.publicResources;
  assert.ok(resSetup.resourcesMap.user);
  assert.strictEqual(owner.user, 'Alice');

  // initDeclarativeWatchers (mixins + initialState.watch, and options.watch fallback)
  const watched = [];
  initDeclarativeWatchers(
    [{ watch: { a: () => {} } }],
    { watch: { b: { handler: () => {}, deep: true } } },
    {},
    (k, fn, opts) => watched.push({ k, fn, opts }),
    (n) => owner[n],
  );
  initDeclarativeWatchers(
    [],
    {},
    { watch: { c: 'onMount' } },
    (k, fn, opts) => watched.push({ k, fn, opts }),
    (n) => owner[n],
  );
  assert.deepStrictEqual(
    watched.map((w) => w.k),
    ['a', 'b', 'c'],
  );
  assert.deepStrictEqual(watched[1].opts, { deep: true });
  assert.strictEqual(watched[2].fn, owner.onMount);
});

test('errorReporting.js: handleComponentError, suspendRendering, collectErrorCapturedHooks, and resetDeadlockBoundary', () => {
  const teardownDom = setupDom();
  try {
    // 1. Compiled handleComponentError: local boundary -> ancestor boundary -> AVX_R33 reportError
    const err = new Error('boom');
    let handledLocally = null;
    handleComponentError(
      null,
      '',
      err,
      {
        isCompiled: true,
        findCompiledBoundary: () => ({ handleError: (e) => (handledLocally = e) }),
        parentBoundary: () => null,
        reportError: () => {
          throw new Error('should not report');
        },
      },
      document.createElement('div'),
    );
    assert.strictEqual(handledLocally, err);

    let ancestorHandled = null;
    handleComponentError(document.createElement('div'), '', err, {
      isCompiled: true,
      findCompiledBoundary: () => null,
      parentBoundary: () => ({
        hasFallback: () => false,
        next: () => ({
          hasFallback: () => true,
          handle: (e) => {
            ancestorHandled = e;
          },
          next: () => null,
        }),
      }),
      reportError: () => {},
    });
    assert.strictEqual(ancestorHandled, err);

    let reported = null;
    handleComponentError(null, '', err, {
      isCompiled: true,
      findCompiledBoundary: () => null,
      parentBoundary: () => null,
      reportError: (e, origin) => {
        reported = { e, origin };
      },
    });
    assert.deepStrictEqual(reported, { e: err, origin: 'runUpdate' });

    // 2. String handleComponentError: enclosing [data-ax-error-boundary]
    const host = document.createElement('div');
    host.innerHTML =
      '<div data-ax-error-boundary="true" data-ax-error-as="boom"><template data-ax-error-fallback="true">{{ boom.message }}</template><span id="src"></span></div>';
    const srcEl = host.querySelector('#src');
    let scopedScope = null;
    handleComponentError(
      host,
      host.innerHTML,
      err,
      {
        renderScopedFallback: (_el, _html, scope) => {
          scopedScope = scope;
        },
        parentBoundary: () => null,
        reportError: () => {},
      },
      srcEl,
    );
    assert.strictEqual(scopedScope.boom, err);

    // 3. suspendRendering (compiled): local boundary -> suspendParent -> scheduleUpdate
    const pending = Promise.resolve('ok');
    let suspendedBoundary = null;
    suspendRendering(
      null,
      '',
      pending,
      {
        isCompiled: true,
        findCompiledBoundary: () => ({ handleSuspend: (p) => (suspendedBoundary = p) }),
        suspendParent: () => false,
        scheduleUpdate: () => {},
      },
      document.createElement('div'),
    );
    assert.strictEqual(suspendedBoundary, pending);

    let scheduled = null;
    suspendRendering(null, '', pending, {
      isCompiled: true,
      findCompiledBoundary: () => null,
      suspendParent: () => false,
      scheduleUpdate: (p) => {
        scheduled = p;
      },
    });
    assert.strictEqual(scheduled, pending);

    // 4. collectErrorCapturedHooks preserves original failing `source` instance
    const failingChild = { name: 'child' };
    const boundaryOwner = { name: 'parent' };
    const seen = [];
    const hooks = collectErrorCapturedHooks(
      [
        {
          onErrorCaptured(e, src, origin) {
            seen.push({ ctx: this, e, src, origin, from: 'mixin' });
          },
        },
      ],
      {},
      function (e, src, origin) {
        seen.push({ ctx: this, e, src, origin, from: 'self' });
        return false;
      },
      (fn) => fn.bind(boundaryOwner),
      failingChild,
    );
    assert.strictEqual(hooks.length, 2);
    hooks[0](err, 'onMount');
    assert.strictEqual(hooks[1](err, 'onMount'), false);
    assert.strictEqual(seen[0].src, failingChild);
    assert.strictEqual(seen[0].ctx, boundaryOwner);
    assert.strictEqual(seen[1].src, failingChild);

    // 5. resetDeadlockBoundary: compiled binding vs legacy manager
    const dlHost = document.createElement('div');
    const dlEl = document.createElement('div');
    dlEl.setAttribute('data-ax-deadlock', '');
    dlEl.setAttribute('data-ax-deadlock-name', 'panel');
    dlHost.appendChild(dlEl);

    let compiledReset = false;
    const compiledBinding = { trip: () => {}, reset: () => (compiledReset = true) };
    registerDeadlockBinding(dlEl, compiledBinding);
    resetDeadlockBoundary(dlHost, 'panel', () => {
      throw new Error('legacy manager should not be called');
    });
    assert.strictEqual(compiledReset, true);
    unregisterDeadlockBinding(dlEl, compiledBinding);

    const legacyCalls = [];
    resetDeadlockBoundary(dlHost, 'panel', () => ({
      findBoundaries: (root) => legacyCalls.push(['find', root]),
      reset: (target) => legacyCalls.push(['reset', target]),
    }));
    assert.strictEqual(legacyCalls.length, 2);
    assert.strictEqual(legacyCalls[0][0], 'find');
    assert.strictEqual(legacyCalls[0][1], dlHost);
    assert.strictEqual(legacyCalls[1][0], 'reset');
    assert.strictEqual(legacyCalls[1][1], dlEl);
  } finally {
    teardownDom();
  }
});

test('extend.js: extendComponent preserves metadata, merged options, and both constructor forms', () => {
  class Base {
    constructor(state, computed, bridges, template, methods, props, styles, resources, options) {
      this._init = { state, computed, bridges, template, methods, props, styles, resources, options };
    }
  }
  const Sub = extendComponent(Base, {
    name: 'CustomSub',
    state: () => ({ count: 1 }),
    computed: { double: 'count * 2' },
    methods: { inc() {} },
    provide: { theme: 'dark' },
    inject: ['appTitle'],
    extraTag: 'meta',
  });

  assert.strictEqual(Sub.name, 'CustomSub');
  assert.strictEqual(Sub.__isExtendedComponent, true);
  assert.strictEqual(Sub.__options.name, 'CustomSub');
  assert.strictEqual(Sub.prototype.extraTag, 'meta');
  assert.strictEqual(typeof Sub.prototype.inc, 'function');

  const shortInst = new Sub({ bridgeA: 1 }, { propA: 2 });
  assert.deepStrictEqual(shortInst._init.state, { count: 1 });
  assert.deepStrictEqual(shortInst._init.bridges, { bridgeA: 1 });
  assert.deepStrictEqual(shortInst._init.props, { propA: 2 });

  const fullInst = new Sub({ count: 9 }, {}, { b: 2 }, '<p/>', {}, { p: 3 }, {}, {}, {});
  assert.deepStrictEqual(fullInst._init.state, { count: 9 });
  assert.strictEqual(fullInst._init.template, '<p/>');
});

test('renderProgram.js: createProgramInstance logs AVX_R08 when unusable and mountProgramFragment wires DOM', (t) => {
  const teardownDom = setupDom();
  const warnings = [];
  t.mock.method(logger, 'warn', (msg) => warnings.push(String(msg)));

  try {
    const unusableProgram = { v: 2, html: '<div></div>', ops: [], elements: 5, texts: 0 };
    const bad = createProgramInstance(
      unusableProgram,
      {
        program: unusableProgram,
        app: null,
        component: {},
        jobId: 1,
        describeExpression: () => '',
        evaluate: () => {},
        runStatement: () => {},
        onSuspend: () => {},
        onBoundaryStateChange: () => {},
        onRendered: () => {},
        onChildProps: () => {},
        onBeforeRender: () => {},
      },
      'BadComp',
      { componentName: 'BadComp' },
    );
    assert.strictEqual(bad.usable, false);
    assert.strictEqual(bad.instance, null);
    assert.ok(warnings.some((w) => w.includes(AvenxErrorCodes.TEMPLATE_RENDER_ERROR)));

    const validProgram = { v: 2, html: '<p>ok</p>', ops: [], elements: 0, texts: 0 };
    const good = createProgramInstance(
      validProgram,
      {
        program: validProgram,
        app: null,
        component: {},
        jobId: 2,
        describeExpression: () => '',
        evaluate: () => {},
        runStatement: () => {},
        onSuspend: () => {},
        onBoundaryStateChange: () => {},
        onRendered: () => {},
        onChildProps: () => {},
        onBeforeRender: () => {},
      },
      'GoodComp',
      { componentName: 'GoodComp' },
    );
    assert.strictEqual(good.usable, true);
    assert.ok(good.instance);

    const host = document.createElement('div');
    const calls = [];
    mountProgramFragment(host, good.instance, {
      fillSlots: () => calls.push('fillSlots'),
      invalidateRefs: () => calls.push('invalidateRefs'),
      bindEvents: (el) => calls.push(['bindEvents', el]),
    });
    assert.strictEqual(host.innerHTML, '<p>ok</p>');
    assert.deepStrictEqual(calls, ['fillSlots', 'invalidateRefs', ['bindEvents', host]]);
  } finally {
    teardownDom();
  }
});

test('provideInject.js: normalizeInjectMap and parseInjectEntry support array, object, and function forms', () => {
  assert.deepStrictEqual(
    normalizeInjectMap(['theme', 'user'], (fn) => fn()),
    { theme: 'theme', user: 'user' },
  );
  assert.deepStrictEqual(
    normalizeInjectMap(
      () => ({ title: { from: 'appTitle', default: 'Home' } }),
      (fn) => fn(),
    ),
    {
      title: { from: 'appTitle', default: 'Home' },
    },
  );
  assert.deepStrictEqual(
    normalizeInjectMap(null, (fn) => fn()),
    {},
  );

  assert.deepStrictEqual(parseInjectEntry('theme', 'appTheme'), {
    provideKey: 'appTheme',
    hasDefault: false,
    defaultValue: undefined,
  });
  assert.deepStrictEqual(parseInjectEntry('title', { from: 'appTitle', default: 'Default' }), {
    provideKey: 'appTitle',
    hasDefault: true,
    defaultValue: 'Default',
  });
  assert.deepStrictEqual(parseInjectEntry('count', { default: 0 }), {
    provideKey: 'count',
    hasDefault: true,
    defaultValue: 0,
  });
});
