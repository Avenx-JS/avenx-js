import assert from 'node:assert/strict';
import {
  eventHandlerOrigin,
  observeAsyncFailure,
  createScope,
  buildScope,
  resolveTemplateExpression,
  evaluate,
  evaluateProgram,
  runProgramStatement,
  runEventHandler,
  getScopeValue,
  computedKeys,
  methodValues,
  bridgeValues,
  importValues,
  resourceNames,
  readResource,
} from '../../lib/core/runtime/component/scope.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';

// 1. eventHandlerOrigin
{
  assert.equal(eventHandlerOrigin('submitForm()'), 'eventHandler:submitForm');
  assert.equal(eventHandlerOrigin('  handleClick ($event)'), 'eventHandler:handleClick');
  assert.equal(eventHandlerOrigin('_customAction_123()'), 'eventHandler:_customAction_123');
  assert.equal(eventHandlerOrigin('count++'), 'eventHandler');
  assert.equal(eventHandlerOrigin(''), 'eventHandler');
  assert.equal(eventHandlerOrigin(null), 'eventHandler');
}

// 2. observeAsyncFailure
{
  let reported = null;
  const reportError = (err, origin, message) => {
    reported = { err, origin, message };
  };

  // Sync return value - no report
  observeAsyncFailure('sync-val', AvenxErrorCodes.LIFECYCLE_HOOK_ERROR, ['Comp', 'onMount'], 'onMount', reportError);
  assert.equal(reported, null);

  // Resolving Promise - no report
  const resolved = Promise.resolve('ok');
  observeAsyncFailure(resolved, AvenxErrorCodes.LIFECYCLE_HOOK_ERROR, ['Comp', 'onMount'], 'onMount', reportError);
  await resolved;
  assert.equal(reported, null);

  // Rejecting Promise - reported
  const rejectionError = new Error('async hook failed');
  const rejected = Promise.reject(rejectionError);
  observeAsyncFailure(rejected, AvenxErrorCodes.LIFECYCLE_HOOK_ERROR, ['Comp', 'onMount'], 'onMount', reportError);
  try {
    await rejected;
  } catch {
    // rejected handled
  }
  // Allow promise microtask to run
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(reported !== null);
  assert.equal(reported.err, rejectionError);
  assert.equal(reported.origin, 'onMount');
}

// 3. createScope and buildScope
{
  const mockComponentScope = {
    resolve(methods, extraScope) {
      return { fromScope: true, ...methods, ...extraScope };
    },
  };

  const methods = { doWork: () => 42 };
  const extra = { extraVar: 'hello' };

  const scope1 = createScope(mockComponentScope, methods, extra);
  assert.equal(scope1.fromScope, true);
  assert.equal(scope1.doWork(), 42);
  assert.equal(scope1.extraVar, 'hello');

  const built = buildScope(mockComponentScope, methods);
  assert.equal(built.fromScope, true);
  assert.equal(built.doWork(), 42);
}

// 4. resolveTemplateExpression and evaluate
{
  const mockEvaluator = {
    evaluateExpression(expr, scope, state) {
      return `evaluated:${expr}:${scope.testKey}:${state.count}`;
    },
  };
  const mockComponentScope = {
    resolve(methods, extraScope) {
      return { testKey: 'val', ...methods, ...extraScope };
    },
  };
  const state = { count: 10 };

  const res1 = resolveTemplateExpression(mockEvaluator, mockComponentScope, {}, state, 'item.name');
  assert.equal(res1, 'evaluated:item.name:val:10');

  const res2 = evaluate(mockEvaluator, mockComponentScope, {}, state, 'x + y', { extra: 1 });
  assert.equal(res2, 'evaluated:x + y:val:10');
}

// 5. evaluateProgram and runProgramStatement
{
  const mockEvaluator = {
    evaluateExpression(expr, scope, state) {
      return { expr, stateVal: state.val, scopeVar: scope.myVar };
    },
    evaluateIndexed(index, scope, state) {
      return { index, stateVal: state.val, scopeVar: scope.myVar };
    },
    executeIndexed(index, scope, state) {
      state.val += index;
      return state.val;
    },
  };
  const mockComponentScope = {
    resolve(methods, extraScope) {
      return { myVar: 'scoped', ...methods, ...extraScope };
    },
  };
  const instance = {
    constructor: {
      __axProgramStmtSrc: { 4: 'count += 4' },
    },
    state: { val: 5 },
  };

  const strRes = evaluateProgram(mockEvaluator, mockComponentScope, {}, instance.state, 'foo', {});
  assert.deepEqual(strRes, { expr: 'foo', stateVal: 5, scopeVar: 'scoped' });

  const numRes = evaluateProgram(mockEvaluator, mockComponentScope, {}, instance.state, 3, {});
  assert.deepEqual(numRes, { index: 3, stateVal: 5, scopeVar: 'scoped' });

  const stmtRes = runProgramStatement(instance, {
    evaluator: mockEvaluator,
    scope: mockComponentScope,
    methods: {},
    index: 4,
    event: { type: 'click' },
    reportError: () => {},
  });
  assert.equal(stmtRes, 9);
  assert.equal(instance.state.val, 9);
}

// 6. runEventHandler
{
  const mockEvaluator = {
    executeStatement(stmt, scope, state) {
      state.clicks++;
      return scope.event.type;
    },
  };
  const mockComponentScope = {
    resolve(methods, extraScope) {
      return { ...methods, ...extraScope };
    },
  };
  const instance = {
    constructor: { name: 'TestComponent' },
    state: { clicks: 0 },
  };

  const res = runEventHandler(instance, {
    evaluator: mockEvaluator,
    scope: mockComponentScope,
    methods: {},
    source: 'doClick()',
    event: { type: 'click', target: {} },
    slotScope: { item: 'apple' },
    reportError: () => {},
  });

  assert.equal(instance.state.clicks, 1);
  assert.equal(res, 'click');
}

// 7. getScopeValue priority
{
  const instance = {
    state: { a: 'from-state', b: 'from-state' },
    props: { b: 'from-props', c: 'from-props' },
    instanceProp: 'from-instance',
  };
  const methods = { c: () => 'from-methods', d: () => 'from-methods' };
  const bridges = { d: 'from-bridges', e: 'from-bridges' };

  // state takes priority over props, methods, bridges
  assert.equal(getScopeValue(instance, 'a', methods, bridges), 'from-state');
  assert.equal(getScopeValue(instance, 'b', methods, bridges), 'from-state');
  // props takes priority over methods and bridges
  assert.equal(getScopeValue(instance, 'c', methods, bridges), 'from-props');
  // methods takes priority over bridges when not in state/props
  assert.equal(typeof getScopeValue(instance, 'd', methods, bridges), 'function');
  // bridges takes priority over instance
  assert.equal(getScopeValue(instance, 'e', methods, bridges), 'from-bridges');
  // instance fallback
  assert.equal(getScopeValue(instance, 'instanceProp', methods, bridges), 'from-instance');
  // unknown key
  assert.equal(getScopeValue(instance, 'nonexistent', methods, bridges), undefined);
}

// 8. computedKeys, methodValues, bridgeValues, importValues, resourceNames, readResource
{
  const mockComputed = {
    keys() {
      return ['fullTitle', 'total'];
    },
  };
  assert.deepEqual(computedKeys(mockComputed), ['fullTitle', 'total']);
  assert.deepEqual(computedKeys(null), []);

  const methods = { save: () => {} };
  assert.deepEqual(methodValues(methods), methods);
  assert.deepEqual(methodValues(null), {});

  const bridges = { auth: {} };
  assert.deepEqual(bridgeValues(bridges), bridges);
  assert.deepEqual(bridgeValues(null), {});

  const imports = { format: () => {} };
  assert.deepEqual(importValues(imports), imports);
  assert.deepEqual(importValues(null), {});

  const resources = {
    user: { read: () => ({ name: 'Alice' }) },
    posts: { read: () => [1, 2, 3] },
  };
  assert.deepEqual(resourceNames(resources), ['user', 'posts']);
  assert.deepEqual(resourceNames(null), []);

  assert.deepEqual(readResource(resources, 'user'), { name: 'Alice' });
  assert.equal(readResource(resources, 'unknown'), undefined);
  assert.equal(readResource(null, 'user'), undefined);
}

console.log('✅ All component/scope.js tests passed!');
