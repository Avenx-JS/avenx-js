/**
 * @file expressionRefusals.test.js
 * @description Every refusal the expression boundary documents still refuses,
 * with the message a developer reads.
 *
 * `core-concepts/template-expressions.md` promises that an expression cannot
 * reach a restricted global, cannot read or write `constructor`, `prototype` or
 * `__proto__` however the key is spelled -- including keys assembled at
 * runtime -- and cannot reach a built-in prototype object. Part of that is
 * decided by the code generator at build time (an ExpressionCodegenError,
 * reported as AVX_C21) and part by the runtime primitives the generated code
 * calls (AVX_R15). This file pins both halves, so a change
 * to the generator that quietly widens what compiles fails here as the
 * security regression it is.
 *
 * Messages are asserted exactly: they are the reason AVX_C21 and AVX_C27
 * print, and `codegen/table.js` tells a security refusal from an unsupported
 * construct by their wording.
 *
 * As in `expressionCodegen.test.js`, generated source is made callable with
 * `new Function` -- in a real build the bundler writes it into a module.
 */

import assert from 'assert';
import {
  compileExpressionToSource,
  compileStatementsToSource,
  ExpressionCodegenError,
} from '../../lib/compiler/codegen/expression.js';
import * as ops from '../../lib/core/expression/ops.js';

const { FORBIDDEN_KEYS, RESTRICTED_GLOBALS, DYNAMIC_CODE_GLOBALS } = ops;

const RUNTIME = {
  axRead: ops.readMember,
  axWrite: ops.writeMember,
  axCall: ops.callFunction,
  axNew: ops.construct,
  axGet: ops.readIdentifier,
  axSet: ops.writeIdentifier,
  axTypeof: ops.typeofIdentifier,
  axKey: ops.guardKey,
  axIn: ops.hasIn,
};

/**
 * Turns generated source into a callable closure.
 * @param {string} code - The generated arrow-function source.
 * @returns {function(object): any} The closure.
 */
function instantiate(code) {
  const factory = new Function(...Object.keys(RUNTIME), `return ${code};`);
  return factory(...Object.values(RUNTIME));
}

/**
 * Asserts that compiling fails at build time with exactly this message.
 * @param {function(): string} compile - The compile call.
 * @param {string} message - The expected message.
 * @param {string} label - What is being refused, for the failure message.
 */
function assertBuildRefusal(compile, message, label) {
  assert.throws(
    compile,
    (error) => {
      assert.ok(error instanceof ExpressionCodegenError, `${label}: refused with ${error && error.name}`);
      assert.strictEqual(error.message, message, `${label}: message changed`);
      return true;
    },
    `${label} compiled; it must be refused at build time`,
  );
}

/**
 * Whether an error is the runtime boundary's refusal, for this reason.
 * @param {unknown} error - What was thrown.
 * @param {string|RegExp} reason - The expected reason.
 * @returns {boolean} True when it is an AVX_R15 carrying that reason.
 */
function isRuntimeRefusal(error, reason) {
  if (!error || error.code !== 'AVX_R15' || !Array.isArray(error.details)) return false;
  return error.details.some((detail) => (typeof reason === 'string' ? detail === reason : reason.test(detail)));
}

console.log('🧪 Testing forbidden keys are refused at build time in every position...');
{
  // Each position a static key can occupy reaches its own check in the
  // emitter, so each is listed: a refusal that holds for `o.k` but not for
  // `o.k()` or `o.k += 1` is an escape.
  const positions = [
    { shape: (key) => `target.${key}`, verb: 'Access to' },
    { shape: (key) => `target?.${key}`, verb: 'Access to' },
    { shape: (key) => `target?.inner.${key}`, verb: 'Access to' },
    { shape: (key) => `target.${key}()`, verb: 'Access to' },
    { shape: (key) => `target?.${key}()`, verb: 'Access to' },
    { shape: (key) => `target.${key} = 1`, verb: 'Writing to' },
    { shape: (key) => `target.${key} += 1`, verb: 'Writing to' },
    { shape: (key) => `target.${key} ??= 1`, verb: 'Writing to' },
    { shape: (key) => `target.${key}++`, verb: 'Writing to' },
    { shape: (key) => `--target.${key}`, verb: 'Writing to' },
    { shape: (key) => `({ ${key}: 1 })`, verb: 'Defining' },
    { shape: (key) => `items.map(i => i.${key})`, verb: 'Access to' },
  ];

  let count = 0;
  for (const key of FORBIDDEN_KEYS) {
    for (const { shape, verb } of positions) {
      const source = shape(key);
      const message = `${verb} property "${key}" is blocked for security reasons.`;
      assertBuildRefusal(() => compileExpressionToSource(source), message, source);
      assertBuildRefusal(() => compileStatementsToSource(source), message, `${source} (statements)`);
      assertBuildRefusal(
        () => compileStatementsToSource(source, { ambient: true }),
        message,
        `${source} (action body)`,
      );
      count++;
    }
  }
  assert.deepStrictEqual([...FORBIDDEN_KEYS].sort(), ['__proto__', 'constructor', 'prototype']);
  console.log(`  ✅ constructor, prototype and __proto__ refused in ${count} forms, in all three modes`);
}

console.log('🧪 Testing keys assembled at runtime reach the runtime gate...');
{
  // A computed key cannot be checked from source, so it must compile to a
  // guarded primitive and be refused when the resolved string arrives.
  const cases = [
    { source: "target['const' + 'ructor']", message: 'Access to property "constructor" is blocked for security reasons.' },
    { source: "target['__pro' + 'to__']", message: 'Access to property "__proto__" is blocked for security reasons.' },
    { source: 'target[name]', message: 'Access to property "prototype" is blocked for security reasons.' },
    { source: 'target?.[name]', message: 'Access to property "prototype" is blocked for security reasons.' },
    { source: "target['proto' + 'type']()", message: 'Access to property "prototype" is blocked for security reasons.' },
    { source: "target['const' + 'ructor'] = 1", message: 'Writing to property "constructor" is blocked for security reasons.' },
    { source: 'target[name] += 1', message: 'Access to property "prototype" is blocked for security reasons.' },
    { source: 'target[name]++', message: 'Access to property "prototype" is blocked for security reasons.' },
    { source: "({ ['__pro' + 'to__']: 1 })", message: 'Defining property "__proto__" is blocked for security reasons.' },
  ];

  for (const { source, message } of cases) {
    const code = compileExpressionToSource(source);
    assert.ok(!/\[\s*["'`]/.test(code), `${source} compiled to a bare computed access: ${code}`);
    assert.throws(
      () => instantiate(code)({ target: {}, name: 'prototype' }),
      (error) => isRuntimeRefusal(error, message),
      `${source} was not refused at runtime with ${JSON.stringify(message)}`,
    );
  }
  console.log(`  ✅ ${cases.length} runtime-assembled keys refused when they resolve`);
}

console.log('🧪 Testing restricted globals are refused in templates...');
{
  for (const name of RESTRICTED_GLOBALS) {
    // `import` is a keyword, so the parser refuses it before the emitter sees it.
    if (name === 'import') continue;
    const message =
      `"${name}" is a restricted global and cannot be used in a template expression. ` +
      'Move the browser API into a component action and call that instead.';
    assertBuildRefusal(() => compileExpressionToSource(name), message, name);
    assertBuildRefusal(() => compileExpressionToSource(`${name}.x`), message, `${name}.x`);
    assertBuildRefusal(() => compileExpressionToSource(`${name}()`), message, `${name}()`);
    assertBuildRefusal(() => compileStatementsToSource(`a = ${name}`), message, `a = ${name}`);
  }

  // A lambda parameter that shadows a restricted name is the developer's own
  // binding, not the global.
  assert.doesNotThrow(() => compileExpressionToSource('items.map(window => window.n)'));
  console.log(`  ✅ ${RESTRICTED_GLOBALS.size - 1} restricted globals refused`);
}

console.log('🧪 Testing action bodies refuse only the dynamic-code globals...');
{
  for (const name of DYNAMIC_CODE_GLOBALS) {
    assertBuildRefusal(
      () => compileStatementsToSource(`${name}('1')`, { ambient: true }),
      `"${name}" constructs code from a string and cannot be used in an action body.`,
      `${name} in an action body`,
    );
  }
  // The rest of the browser is ordinary JavaScript in an action body.
  for (const name of ['window', 'document', 'fetch', 'localStorage']) {
    assert.doesNotThrow(() => compileStatementsToSource(`${name}.x`, { ambient: true }), name);
  }
  console.log('  ✅ eval and Function refused; other page globals allowed');
}

console.log('🧪 Testing built-in prototypes cannot be reached...');
{
  const builtIns = [Object.prototype, Array.prototype, Function.prototype, Promise.prototype];
  for (const proto of builtIns) {
    assert.throws(
      () => instantiate(compileExpressionToSource('holder.value'))({ holder: { value: proto } }),
      (error) => isRuntimeRefusal(error, 'Access to built-in prototypes is blocked for security reasons.'),
      'a built-in prototype was returned from a member read',
    );
    assert.throws(
      () => instantiate(compileExpressionToSource('pass(holder)'))({ holder: proto, pass: (x) => x }),
      (error) => isRuntimeRefusal(error, /built-in prototype/),
      'a built-in prototype was reachable through a scope name',
    );
  }
  console.log(`  ✅ ${builtIns.length} built-in prototypes refused`);
}

console.log('\n✅ All expression refusal tests passed.');
