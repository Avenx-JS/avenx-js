/**
 * @file expressionTokenizer.test.js
 * @description Direct unit tests for the split expression tokenizer, parser,
 * and error position/message contracts.
 */
import assert from 'node:assert/strict';
import * as parserMod from '../../lib/core/expression/parser.js';
import * as tokenizerMod from '../../lib/core/expression/tokenizer.js';
import {
  ExpressionParseError,
  tokenize,
  escapeLength,
  unescapeChar,
  findHoleEnd,
} from '../../lib/core/expression/tokenizer.js';
import { Parser } from '../../lib/core/expression/parse.js';
import { parseExpression, parseExpressionProgram } from '../../lib/core/expression/parser.js';

console.log('🧪 Testing expression tokenizer and parser errors...');

/* -------------------------------------------------------------------------
 * Export & identity pins
 * ---------------------------------------------------------------------- */

{
  assert.strictEqual(
    tokenizerMod.tokenize,
    parserMod.tokenize,
    'parser.js must re-export the exact tokenize function from tokenizer.js',
  );
  assert.strictEqual(
    tokenizerMod.ExpressionParseError,
    parserMod.ExpressionParseError,
    'parser.js must re-export the exact ExpressionParseError class from tokenizer.js',
  );
  assert.deepStrictEqual(
    Object.keys(parserMod).sort(),
    ['ExpressionParseError', 'parseExpression', 'parseExpressionProgram', 'tokenize'],
    'parser.js must keep its exact named export surface',
  );
}

console.log('  ✅ Export surface and identity pins hold.');

/* -------------------------------------------------------------------------
 * Whitespace and comments
 * ---------------------------------------------------------------------- */

{
  assert.deepStrictEqual(tokenize(' \t\r\n '), [{ type: 'eof', value: null, start: 5 }]);

  const lineCommentSrc = 'a // skip to newline\n+ b';
  assert.deepStrictEqual(tokenize(lineCommentSrc), [
    { type: 'name', value: 'a', start: 0 },
    { type: 'punct', value: '+', start: 21 },
    { type: 'name', value: 'b', start: 23 },
    { type: 'eof', value: null, start: lineCommentSrc.length },
  ]);

  const blockCommentSrc = 'x /* inline */ * /* multi\nline */ y';
  assert.deepStrictEqual(tokenize(blockCommentSrc), [
    { type: 'name', value: 'x', start: 0 },
    { type: 'punct', value: '*', start: 15 },
    { type: 'name', value: 'y', start: 34 },
    { type: 'eof', value: null, start: blockCommentSrc.length },
  ]);

  const unterminatedCommentSrc = 'x /* runs to eof';
  assert.deepStrictEqual(tokenize(unterminatedCommentSrc), [
    { type: 'name', value: 'x', start: 0 },
    { type: 'eof', value: null, start: unterminatedCommentSrc.length },
  ]);
}

console.log('  ✅ Whitespace and comments tokenize cleanly.');

/* -------------------------------------------------------------------------
 * Numeric literals
 * ---------------------------------------------------------------------- */

{
  const src = '0 42 3.14 .5 1e3 1E-2 1e+2 0xff 0o77 0b101 1_000_000';
  const tokens = tokenize(src);
  assert.deepStrictEqual(
    tokens.slice(0, -1).map((t) => [t.type, t.value]),
    [
      ['number', 0],
      ['number', 42],
      ['number', 3.14],
      ['number', 0.5],
      ['number', 1000],
      ['number', 0.01],
      ['number', 100],
      ['number', 255],
      ['number', 63],
      ['number', 5],
      ['number', 1000000],
    ],
  );
  assert.deepStrictEqual(tokens.at(-1), { type: 'eof', value: null, start: src.length });
}

console.log('  ✅ Numeric literals (decimals, exponents, radices, separators) tokenize.');

/* -------------------------------------------------------------------------
 * String literals, escapes, escapeLength, unescapeChar
 * ---------------------------------------------------------------------- */

{
  const src = `'a\\n\\t\\r\\b\\f\\v\\0\\'\\\\' "\\x41\\u0042\\u{1F600}\\""`;
  const tokens = tokenize(src);
  assert.strictEqual(tokens.length, 3);
  assert.deepStrictEqual(tokens[0], {
    type: 'string',
    value: "a\n\t\r\b\f\v\0'\\",
    start: 0,
  });
  assert.deepStrictEqual(tokens[1], {
    type: 'string',
    value: 'AB\u{1F600}"',
    start: 22,
  });
  assert.deepStrictEqual(tokens[2], { type: 'eof', value: null, start: src.length });

  assert.strictEqual(escapeLength('\\n', 0), 2);
  assert.strictEqual(escapeLength('\\x41', 0), 4);
  assert.strictEqual(escapeLength('\\u0042', 0), 6);
  assert.strictEqual(escapeLength('\\u{1F600}', 0), 9);

  assert.strictEqual(unescapeChar('\\n', 0), '\n');
  assert.strictEqual(unescapeChar('\\t', 0), '\t');
  assert.strictEqual(unescapeChar('\\r', 0), '\r');
  assert.strictEqual(unescapeChar('\\b', 0), '\b');
  assert.strictEqual(unescapeChar('\\f', 0), '\f');
  assert.strictEqual(unescapeChar('\\v', 0), '\v');
  assert.strictEqual(unescapeChar('\\0', 0), '\0');
  assert.strictEqual(unescapeChar('\\x41', 0), 'A');
  assert.strictEqual(unescapeChar('\\u0042', 0), 'B');
  assert.strictEqual(unescapeChar('\\u{1F600}', 0), '\u{1F600}');
}

console.log('  ✅ String literals and escape helpers behave identically.');

/* -------------------------------------------------------------------------
 * Template literals and findHoleEnd
 * ---------------------------------------------------------------------- */

{
  const plain = '`hello`';
  assert.deepStrictEqual(tokenize(plain), [
    { type: 'template', value: 'hello', start: 0 },
    { type: 'eof', value: null, start: plain.length },
  ]);

  const withHole = '`hi ${name}!`';
  assert.deepStrictEqual(tokenize(withHole), [
    { type: 'template', value: 'hi ${name}!', start: 0 },
    { type: 'eof', value: null, start: withHole.length },
  ]);

  const nestedBraces = '`${({ a: 1 }).a}`';
  assert.deepStrictEqual(tokenize(nestedBraces), [
    { type: 'template', value: '${({ a: 1 }).a}', start: 0 },
    { type: 'eof', value: null, start: nestedBraces.length },
  ]);

  const quotedBrace = '`${ok ? "}" : ""}`';
  assert.deepStrictEqual(tokenize(quotedBrace), [
    { type: 'template', value: '${ok ? "}" : ""}', start: 0 },
    { type: 'eof', value: null, start: quotedBrace.length },
  ]);

  const escaped = '`\\`\\${x}`';
  assert.deepStrictEqual(tokenize(escaped), [
    { type: 'template', value: '\\`\\${x}', start: 0 },
    { type: 'eof', value: null, start: escaped.length },
  ]);

  const nestedTemplate = '`${`inner ${x}`}`';
  assert.deepStrictEqual(tokenize(nestedTemplate), [
    { type: 'template', value: '${`inner ${x}`}', start: 0 },
    { type: 'eof', value: null, start: nestedTemplate.length },
  ]);

  assert.strictEqual(findHoleEnd('a + { b: 1 } } tail', 0), 13);
  assert.strictEqual(findHoleEnd('ok ? "}" : ""}', 0), 13);
  assert.strictEqual(findHoleEnd('`inner ${x}` }', 0), 13);
  assert.strictEqual(findHoleEnd('unclosed { hole', 0), -1);
}

console.log('  ✅ Template literals and findHoleEnd handle nesting and quotes.');

/* -------------------------------------------------------------------------
 * Identifiers, punctuator precedence, offsets, and EOF
 * ---------------------------------------------------------------------- */

{
  const src = '$foo _bar a1_$ >>>= >>> >> === == = ... . ?. => ??=';
  const tokens = tokenize(src);
  assert.deepStrictEqual(tokens, [
    { type: 'name', value: '$foo', start: 0 },
    { type: 'name', value: '_bar', start: 5 },
    { type: 'name', value: 'a1_$', start: 10 },
    { type: 'punct', value: '>>>=', start: 15 },
    { type: 'punct', value: '>>>', start: 20 },
    { type: 'punct', value: '>>', start: 24 },
    { type: 'punct', value: '===', start: 27 },
    { type: 'punct', value: '==', start: 31 },
    { type: 'punct', value: '=', start: 34 },
    { type: 'punct', value: '...', start: 36 },
    { type: 'punct', value: '.', start: 40 },
    { type: 'punct', value: '?.', start: 42 },
    { type: 'punct', value: '=>', start: 45 },
    { type: 'punct', value: '??=', start: 48 },
    { type: 'eof', value: null, start: src.length },
  ]);
}

console.log('  ✅ Identifiers, longest-match punctuators, and offsets verified.');

/* -------------------------------------------------------------------------
 * Tokenizer ExpressionParseError pins
 * ---------------------------------------------------------------------- */

/**
 * Asserts that `fn()` throws `ExpressionParseError` with exact metadata.
 * @param {Function} fn - Operation expected to throw.
 * @param {string} message - Expected error message.
 * @param {number} position - Expected character offset.
 * @param {string} source - Expected source string.
 */
function assertParseError(fn, message, position, source) {
  let caught = null;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof ExpressionParseError, `Expected ExpressionParseError for ${JSON.stringify(source)}`);
  assert.ok(
    caught instanceof parserMod.ExpressionParseError,
    'Error must also be instanceof parser.ExpressionParseError',
  );
  assert.strictEqual(caught.name, 'ExpressionParseError');
  assert.strictEqual(caught.message, message);
  assert.strictEqual(caught.position, position);
  assert.strictEqual(caught.source, source);
}

{
  assertParseError(() => tokenize("'abc"), 'Unterminated string literal', 0, "'abc");
  assertParseError(() => tokenize('0x'), 'Invalid number "0x"', 0, '0x');
  assertParseError(() => tokenize('a @ b'), 'Unexpected character "@"', 2, 'a @ b');
  assertParseError(() => tokenize('`unterminated'), 'Unterminated template literal', 0, '`unterminated');
  assertParseError(() => tokenize('`${`nested`'), 'Unterminated template literal', 0, '`${`nested`');
  assertParseError(() => tokenize('`${`nested}'), 'Unterminated template literal', 3, '`${`nested}');
}

console.log('  ✅ Tokenizer ExpressionParseError positions and messages pinned.');

/* -------------------------------------------------------------------------
 * Malformed-expression ExpressionParseError pins on parser entry points
 * ---------------------------------------------------------------------- */

{
  assertParseError(() => parseExpression('(1 + 2'), 'Expected ")" but found end of expression', 6, '(1 + 2');
  assertParseError(() => parseExpression('1 + 2 3'), 'Unexpected "3"', 6, '1 + 2 3');
  assertParseError(() => parseExpression('1 = 2'), 'Invalid assignment target', 2, '1 = 2');
  assertParseError(() => parseExpression('a?.b = 1'), 'Invalid assignment target', 5, 'a?.b = 1');
  assertParseError(() => parseExpression('++1'), 'Invalid update target', 0, '++1');
  assertParseError(() => parseExpression('a?.b++'), 'Invalid update target', 4, 'a?.b++');
  assertParseError(() => parseExpression('obj.'), 'Expected a property name after "."', 4, 'obj.');
  assertParseError(() => parseExpression('obj?.'), 'Expected a property name after "?."', 5, 'obj?.');
  assertParseError(() => parseExpression('return 1'), 'Unexpected keyword "return"', 0, 'return 1');
  assertParseError(() => parseExpression('{ +: 1 }'), 'Expected a property name', 2, '{ +: 1 }');
  assertParseError(
    () => parseExpression('() => { const x = 1; }'),
    'An arrow function body must be an expression or a single return statement',
    8,
    '() => { const x = 1; }',
  );
  assertParseError(() => parseExpressionProgram('a = 1; b = )'), 'Unexpected ")"', 11, 'a = 1; b = )');
}

console.log('  ✅ Parser ExpressionParseError positions and messages pinned.');

/* -------------------------------------------------------------------------
 * Direct Parser class smoke check
 * ---------------------------------------------------------------------- */

{
  const parser = new Parser('a + b * c');
  const ast = parser.parseExpressionStatement();
  parser.expectEnd();

  assert.deepStrictEqual(ast, {
    type: 'Binary',
    operator: '+',
    left: { type: 'Identifier', name: 'a', start: 0 },
    right: {
      type: 'Binary',
      operator: '*',
      left: { type: 'Identifier', name: 'b', start: 4 },
      right: { type: 'Identifier', name: 'c', start: 8 },
    },
  });
}

console.log('  ✅ Direct Parser smoke check passed.');
console.log('✅ Expression tokenizer and parser error tests passed!');
