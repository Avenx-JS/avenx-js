import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import {
  triggerLifecycle,
  setMountTarget,
  beforeMount,
  afterMount,
  unmountComponent,
  performTeardown,
  mountComponent,
  onBeforeLeave,
  onEnter,
  onLeave,
} from '../../lib/core/runtime/component/mountLifecycle.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';

// 1. triggerLifecycle
{
  const calls = [];
  const globalMixins = [
    {
      onMount() {
        calls.push('mixin1:onMount');
      },
    },
    {
      methods: {
        onMount() {
          calls.push('mixin2:onMount');
        },
      },
    },
  ];

  const instance = {
    constructor: { name: 'TestComponent' },
    onMount() {
      calls.push('instance:onMount');
    },
  };

  triggerLifecycle(instance, 'onMount', globalMixins, {}, {
    scope: null,
    reportError: () => {},
  });

  assert.deepEqual(calls, ['mixin1:onMount', 'mixin2:onMount', 'instance:onMount']);

  // Error handling in lifecycle hook
  let reportedError = null;
  const failingInstance = {
    constructor: { name: 'FailComponent' },
    onMount() {
      throw new Error('mount explosion');
    },
  };
  triggerLifecycle(failingInstance, 'onMount', [], {}, {
    scope: null,
    reportError: (err, hook, msg) => {
      reportedError = { err, hook, msg };
    },
  });
  assert.ok(reportedError !== null);
  assert.equal(reportedError.hook, 'onMount');
  assert.equal(reportedError.err.message, 'mount explosion');

  // Rethrow STATE_MUTATION_IN_UPDATE
  const mutationError = new Error('mutation in update');
  mutationError.code = AvenxErrorCodes.STATE_MUTATION_IN_UPDATE;
  const mutatingInstance = {
    constructor: { name: 'MutatingComponent' },
    onUpdate() {
      throw mutationError;
    },
  };
  assert.throws(
    () => triggerLifecycle(mutatingInstance, 'onUpdate', [], {}, {}),
    (err) => err.code === AvenxErrorCodes.STATE_MUTATION_IN_UPDATE,
  );
}

// 2. setMountTarget
{
  const root = document.createElement('div');
  const span = document.createElement('span');
  span.textContent = 'child';
  root.appendChild(span);

  let elementAssigned = null;
  let isUnmountedVal = true;
  let provideInitialized = false;
  let injectionInitialized = false;
  let transcludedGroups = null;

  const instance = {
    _scope: { disposed: false },
  };

  setMountTarget(instance, root, false, {
    initProvide: () => { provideInitialized = true; },
    initInjection: () => { injectionInitialized = true; },
    setElement: (el) => { elementAssigned = el; },
    setIsUnmounted: (val) => { isUnmountedVal = val; },
    resetDisposalScope: () => {},
    setTranscludedGroups: (groups) => { transcludedGroups = groups; },
  });

  assert.equal(elementAssigned, root);
  assert.equal(isUnmountedVal, false);
  assert.equal(provideInitialized, true);
  assert.equal(injectionInitialized, true);
  assert.equal(root.__avenx_comp_instance, instance);
  assert.ok(transcludedGroups !== null);
  assert.equal(root.innerHTML, ''); // cleared after grouping
}

// 3. beforeMount
{
  let mountingFlag = false;
  let triggeredHook = null;
  const instance = {};

  beforeMount(instance, {
    triggerLifecycle: (hook) => {
      triggeredHook = hook;
      assert.equal(mountingFlag, true);
    },
    reportError: () => {},
    setIsBeforeMounting: (val) => { mountingFlag = val; },
  });

  assert.equal(triggeredHook, 'onBeforeMount');
  assert.equal(mountingFlag, false); // finally set back to false
}

// 4. afterMount
{
  const target = document.createElement('div');
  let refsResolved = false;
  let mountedFlag = false;
  let triggeredHook = null;
  let eventDispatched = false;

  target.addEventListener('avenx:mount', () => {
    eventDispatched = true;
  });

  const instance = {};

  afterMount(instance, {
    triggerLifecycle: (hook) => { triggeredHook = hook; },
    reportError: () => {},
    resolveRefs: () => { refsResolved = true; },
    getElement: () => target,
    getId: () => 'comp-1',
    setIsMounted: (val) => { mountedFlag = val; },
  });

  assert.equal(mountedFlag, true);
  assert.equal(refsResolved, true);
  assert.equal(triggeredHook, 'onMount');
  assert.equal(eventDispatched, true);
}

// 5. unmountComponent and performTeardown
{
  const target = document.createElement('div');
  let unmountCalled = false;
  let teardownCalled = false;
  let teardownHook = null;
  let clearedElement = false;
  let flagsReset = false;

  const mockLifecycle = {
    async unmount(comp) {
      unmountCalled = true;
      comp.__performTeardown();
    },
  };

  const instance = {
    __performTeardown() {
      teardownCalled = true;
      performTeardown(instance, {
        eventBinder: { unbind: () => {}, teardown: () => {} },
        eventExecutor: { teardown: () => {} },
        element: target,
        getId: () => 'comp-1',
        triggerLifecycle: (hook) => { teardownHook = hook; },
        renderWatcher: { teardown: () => {} },
        resetRenderFlags: () => {},
        injectedAncestors: [],
        clearInjectedAncestors: () => {},
        watchers: [],
        clearWatchers: () => {},
        scope: { dispose: () => {} },
        stateHandler: { teardown: () => {} },
        propsHandler: { teardown: () => {} },
        resources: {},
        refs: { clear: () => {} },
        patcher: { clear: () => {} },
        reportError: () => {},
        clearElement: () => { clearedElement = true; },
        resetMountFlags: () => { flagsReset = true; },
      });
    },
  };

  let unmountingState = false;
  let promiseState = null;

  await unmountComponent(instance, {
    isUnmounted: false,
    isUnmounting: false,
    unmountPromise: null,
    lifecycle: mockLifecycle,
    setIsUnmounting: (v) => { unmountingState = v; },
    setUnmountPromise: (p) => { promiseState = p; },
  });

  assert.equal(unmountingState, true);
  assert.ok(promiseState instanceof Promise);
  assert.equal(unmountCalled, true);
  assert.equal(teardownCalled, true);
  assert.equal(teardownHook, 'onUnmount');
  assert.equal(clearedElement, true);
  assert.equal(flagsReset, true);
}

// 6. mountComponent
{
  let mountedTarget = null;
  const mockLifecycle = {
    mount(comp, target) {
      mountedTarget = target;
    },
  };
  const targetEl = document.createElement('div');
  mountComponent({}, mockLifecycle, targetEl);
  assert.equal(mountedTarget, targetEl);
}

// 7. Transition hooks default stubs
{
  assert.equal(onBeforeLeave(), undefined);
  assert.equal(onEnter(), undefined);
  assert.equal(onLeave(), undefined);
}

console.log('✅ All component/mountLifecycle.js tests passed!');
