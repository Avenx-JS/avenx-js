/**
 * @file stateUnbracketedInitialiser.test.js
 * @description A `<state>` initialiser that is code but does not start with `[`
 * or `{` is diagnosed (AVX_W51), not silently kept as its own source text.
 * Plain text stays silent.
 */
import assert from 'node:assert';
import { readStateValue } from '../../lib/compiler/parser/declarations.js';

try {
  console.log('🧪 State initialisers: unbracketed code is diagnosed');

  const codeInitialisers = [
    ['Array.from({ length: 5 }, (_, i) => ({ id: i }))', /function call/],
    ['Array.from({ length: 5 })', /function call/],
    ['Object.keys({ x: 1, y: 2 })', /function call/],
    ['new Array(4).fill(0)', /function call/],
    ['new Date()', /function call/],
    ['getDefaults()', /function call/],
    ['crypto.randomUUID()', /function call/],
    ['(x) => x * 2', /a function/],
    ['items[0]', /a property access/],
    ['a + b', /an expression \(BinaryExpression\)/],
    ['count * 2', /an expression \(BinaryExpression\)/],
    ['x ? y : z', /an expression \(ConditionalExpression\)/],
  ];
  for (const [raw, reason] of codeInitialisers) {
    const read = readStateValue(raw);
    assert.strictEqual(read.value, raw, `${JSON.stringify(raw)} keeps its current string value`);
    assert.match(read.notLiteral || '', reason, `${JSON.stringify(raw)} is diagnosed as a non-constant initialiser`);
  }

  console.log('🧪 State initialisers: plain text stays silent');

  for (const raw of [
    'Alice',
    'Guest',
    '3 of 5',
    '[beta] feature',
    'Hello, world',
    "'Alice'",
    'a > b',
    'Node.js',
    'Vue.js',
    'github.com',
  ]) {
    assert.strictEqual(readStateValue(raw).notLiteral, null, `${JSON.stringify(raw)} is not diagnosed`);
  }

  console.log('  ✅ Unbracketed state initialiser tests passed!');
} catch (error) {
  console.error('❌ Unbracketed state initialiser tests failed:', error);
  process.exit(1);
}
