/**
 * @file expressionEmitters.test.js
 * @description Direct tests for the per-node emitters in `lib/compiler/codegen/emit.js`.
 *
 * `emitChain`, `emitAssignment` and `emitUpdate` carry the most edge cases in
 * the generator -- short-circuiting, receivers, evaluate-once temporaries and
 * the compound and increment forms -- and are otherwise reachable only by
 * compiling a whole expression. Each is called here on a parsed node and
 * checked twice: the exact source it emits, because the generator's contract
 * is byte-identical output, and what that source does when run.
 *
 * As in `expressionCodegen.test.js`, generated source is made callable with
 * `new Function` -- in a real build the bundler writes it into a module.
 */

import assert from 'assert';
import { emitAssignment, emitChain, emitUpdate } from '../../lib/compiler/codegen/emit.js';
import { Bound, ExpressionCodegenError, withAmbientMode } from '../../lib/compiler/codegen/scope.js';
import { parseExpression } from '../../lib/core/expression/parser.js';
import * as ops from '../../lib/core/expression/ops.js';

const RUNTIME = {
  axRead: ops.readMember,
  axWrite: ops.writeMember,
  axCall: ops.callFunction,
  axGet: ops.readIdentifier,
  axSet: ops.writeIdentifier,
};

/**
 * Runs one emitted node against a scope.
 * @param {string} code - The emitted source for a single node.
 * @param {object} scope - The scope `$s` resolves against.
 * @returns {any} The node's value.
 */
function run(code, scope) {
  const factory = new Function(...Object.keys(RUNTIME), `return ($s) => (${code});`);
  return factory(...Object.values(RUNTIME))(scope);
}

/**
 * Parses a chain and returns the node `emitChain` is handed: the chain's body.
 * @param {string} source - An expression whose root is an optional chain.
 * @returns {object} The outermost link of the chain.
 */
function chainOf(source) {
  const node = parseExpression(source);
  assert.strictEqual(node.type, 'Chain', `${source} did not parse as a chain`);
  return node.expression;
}

console.log('🧪 Testing emitChain...');
{
  const pins = {
    'user?.profile.name':
      '(() => { let $v = axGet($s, "user"); if ($v === null || $v === undefined) return undefined; ' +
      '$v = axRead($v, "profile", true); $v = axRead($v, "name", false); return $v; })()',
    'f?.(x)':
      '(() => { let $v = axGet($s, "f"); if ($v === null || $v === undefined) return undefined; ' +
      '$v = axCall($v, undefined, [axGet($s, "x")], "f"); return $v; })()',
    'o?.m(1)':
      '(() => { let $v = axGet($s, "o"); if ($v === null || $v === undefined) return undefined; ' +
      '{ const $o = $v; const $f = axRead($o, "m", true); $v = axCall($f, $o, [1], "o.m"); } return $v; })()',
    'o.m?.()':
      '(() => { let $v = axGet($s, "o"); { const $o = $v; const $f = axRead($o, "m", false); ' +
      'if ($f === null || $f === undefined) return undefined; $v = axCall($f, $o, [], "o.m"); } return $v; })()',
    'o?.[k]':
      '(() => { let $v = axGet($s, "o"); if ($v === null || $v === undefined) return undefined; ' +
      '$v = axRead($v, axGet($s, "k"), true); return $v; })()',
  };
  for (const [source, expected] of Object.entries(pins)) {
    assert.strictEqual(emitChain(chainOf(source), null, source), expected, `emitChain(${source})`);
  }

  // `?.` short-circuits the whole chain: the links after it never run.
  const code = emitChain(chainOf('user?.profile.name'), null, '');
  assert.strictEqual(run(code, { user: null }), undefined);
  assert.strictEqual(run(code, { user: { profile: { name: 'Ada' } } }), 'Ada');
  assert.throws(() => run(code, { user: {} }), TypeError, 'a non-optional link after a present value must still throw');

  // Arguments of a skipped call are not evaluated.
  let evaluated = 0;
  const skipped = emitChain(chainOf('f?.(touch())'), null, '');
  assert.strictEqual(run(skipped, { f: undefined, touch: () => ++evaluated }), undefined);
  assert.strictEqual(evaluated, 0, 'an argument of a short-circuited call was evaluated');

  // A method call keeps its receiver as `this`, read once.
  let reads = 0;
  const receiver = { n: 2, m() { return this.n * 10; } };
  const scope = { get o() { reads++; return receiver; } };
  assert.strictEqual(run(emitChain(chainOf('o?.m()'), null, ''), scope), 20);
  assert.strictEqual(reads, 1, 'the receiver was evaluated more than once');
  assert.strictEqual(run(emitChain(chainOf('o.missing?.()'), null, ''), { o: {} }), undefined);

  // A bound arrow parameter is the bare name, not a scope read.
  assert.ok(emitChain(chainOf('p?.x'), new Bound(null, ['p']), '').startsWith('(() => { let $v = p;'));

  // A forbidden static key anywhere in the chain is refused.
  assert.throws(() => emitChain(chainOf('a?.b.constructor'), null, 'a?.b.constructor'), ExpressionCodegenError);
  assert.throws(() => emitChain(chainOf('a?.__proto__()'), null, 'a?.__proto__()'), ExpressionCodegenError);
  console.log(`  ✅ ${Object.keys(pins).length} chains pinned; short-circuit, receiver and refusals hold`);
}

console.log('🧪 Testing emitAssignment...');
{
  const pins = {
    'n = 1': 'axSet($s, "n", 1)',
    'n += 2': 'axSet($s, "n", (axGet($s, "n") + 2))',
    'n &&= v': '(($c) => $c ? axSet($s, "n", axGet($s, "v")) : $c)(axGet($s, "n"))',
    'n ||= v': '(($c) => $c ? $c : axSet($s, "n", axGet($s, "v")))(axGet($s, "n"))',
    'n ??= v': '(($c) => $c !== null && $c !== undefined ? $c : axSet($s, "n", axGet($s, "v")))(axGet($s, "n"))',
    'o.k = 1': '(($o, $k) => axWrite($o, $k, 1))(axGet($s, "o"), "k")',
    'o[k] -= 1': '(($o, $k) => axWrite($o, $k, (axRead($o, $k, false) - 1)))(axGet($s, "o"), axGet($s, "k"))',
    'o.k ??= v':
      '(($o, $k) => { const $c = axRead($o, $k, false); return $c !== null && $c !== undefined ? $c : ' +
      'axWrite($o, $k, axGet($s, "v")); })(axGet($s, "o"), "k")',
  };
  for (const [source, expected] of Object.entries(pins)) {
    assert.strictEqual(emitAssignment(parseExpression(source), null, source), expected, `emitAssignment(${source})`);
  }
  assert.strictEqual(emitAssignment(parseExpression('n *= 2'), new Bound(null, ['n']), ''), '(n *= 2)');
  assert.strictEqual(
    withAmbientMode(true, () => emitAssignment(parseExpression('n = 1'), null, '')),
    'axSetAmbient($s, "n", 1)',
  );

  // Logical assignment writes only when JavaScript would.
  const cases = [
    ['n &&= v', { n: 0, v: 9 }, 0, 0],
    ['n &&= v', { n: 1, v: 9 }, 9, 9],
    ['n ||= v', { n: 1, v: 9 }, 1, 1],
    ['n ||= v', { n: 0, v: 9 }, 9, 9],
    ['n ??= v', { n: 0, v: 9 }, 0, 0],
    ['n ??= v', { n: null, v: 9 }, 9, 9],
    ['n **= 2', { n: 3 }, 9, 9],
  ];
  for (const [source, scope, value, after] of cases) {
    assert.strictEqual(run(emitAssignment(parseExpression(source), null, source), scope), value, source);
    assert.strictEqual(scope.n, after, `${source} left n at ${scope.n}`);
  }

  // Object and key are evaluated once: `o[i++] += 1` advances `i` once.
  const scope = { o: [10, 20], i: 0 };
  assert.strictEqual(run(emitAssignment(parseExpression('o[i++] += 1'), null, ''), scope), 11);
  assert.deepStrictEqual(scope, { o: [11, 20], i: 1 });

  for (const source of ['o.constructor = 1', 'o.prototype += 1', 'o.__proto__ ||= v']) {
    assert.throws(() => emitAssignment(parseExpression(source), null, source), ExpressionCodegenError, source);
  }
  console.log(`  ✅ ${Object.keys(pins).length} assignments pinned; operators, evaluate-once and refusals hold`);
}

console.log('🧪 Testing emitUpdate...');
{
  const pins = {
    'n++': '(($c) => { const $n = $c + 1; axSet($s, "n", $n); return $c; })(Number(axGet($s, "n")))',
    '++n': '(($c) => { const $n = $c + 1; axSet($s, "n", $n); return $n; })(Number(axGet($s, "n")))',
    'o.k--':
      '(($o, $k) => { const $c = Number(axRead($o, $k, false)); const $n = $c - 1; axWrite($o, $k, $n); ' +
      'return $c; })(axGet($s, "o"), "k")',
    '--o[k]':
      '(($o, $k) => { const $c = Number(axRead($o, $k, false)); const $n = $c - 1; axWrite($o, $k, $n); ' +
      'return $n; })(axGet($s, "o"), axGet($s, "k"))',
  };
  for (const [source, expected] of Object.entries(pins)) {
    assert.strictEqual(emitUpdate(parseExpression(source), null, source), expected, `emitUpdate(${source})`);
  }
  assert.strictEqual(emitUpdate(parseExpression('i++'), new Bound(null, ['i']), ''), '(i++)');
  assert.strictEqual(emitUpdate(parseExpression('--i'), new Bound(null, ['i']), ''), '(--i)');
  assert.strictEqual(
    withAmbientMode(true, () => emitUpdate(parseExpression('++n'), null, '')),
    '(($c) => { const $n = $c + 1; axSetAmbient($s, "n", $n); return $n; })(Number(axGetAmbient($s, "n")))',
  );

  // Postfix returns the old value, prefix the new; both coerce like JavaScript.
  const cases = [
    ['n++', { n: 1 }, 1, 2],
    ['++n', { n: 1 }, 2, 2],
    ['n--', { n: '5' }, 5, 4],
    ['--n', { n: '5' }, 4, 4],
  ];
  for (const [source, scope, value, after] of cases) {
    assert.strictEqual(run(emitUpdate(parseExpression(source), null, source), scope), value, source);
    assert.strictEqual(scope.n, after, `${source} left n at ${scope.n}`);
  }
  const scope = { o: { k: 3 }, key: 'k' };
  assert.strictEqual(run(emitUpdate(parseExpression('o[key]++'), null, ''), scope), 3);
  assert.strictEqual(run(emitUpdate(parseExpression('--o.k'), null, ''), scope), 3);
  assert.strictEqual(scope.o.k, 3);

  for (const source of ['o.constructor++', '--o.prototype', 'o.__proto__--']) {
    assert.throws(() => emitUpdate(parseExpression(source), null, source), ExpressionCodegenError, source);
  }
  console.log(`  ✅ ${Object.keys(pins).length} updates pinned; prefix, postfix, coercion and refusals hold`);
}

console.log('\n✅ All expression emitter tests passed.');
