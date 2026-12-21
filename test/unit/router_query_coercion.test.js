/**
 * @file router_query_coercion.test.js
 * @description Query values are converted only when no data is lost (#2522).
 *
 * The router used to turn every value matching `/^\d+$/` into a number, so
 * `?zip=01234` became `1234` and a 17-digit ID lost its last digits. Negative
 * and decimal numbers stayed strings, and a repeated key kept only its last
 * value. A value is now converted only when `String(Number(value))` gives the
 * original text back, and repeated keys collect their values into an array.
 */

import assert from 'assert';
import { RouteMatcher } from '../../lib/core/runtime/RouteMatcher.js';
import { AvenxMock } from '../../lib/core/testing/mock.js';

console.log('Testing router query coercion...');

const ROUTES = { '/search': 'Search' };

/**
 * Parses the query of a `#/search?...` hash with the real route matcher.
 * @param {string} queryString - The query string without the leading `?`.
 * @returns {object} The parsed query object.
 */
function parse(queryString) {
  const result = RouteMatcher.matchRoute(ROUTES, `#/search?${queryString}`, {});
  assert.strictEqual(result.matchedRoute?.definition, 'Search');
  assert.deepStrictEqual(result.params.query, result.query);
  return result.query;
}

// --- the reproduction from the issue ---------------------------------------
{
  const query = parse('zip=01234&order=0042&id=9007199254740993&price=1.5&offset=-1&tag=a&tag=b&code=00');
  assert.deepStrictEqual(query, {
    zip: '01234',
    order: '0042',
    id: '9007199254740993',
    price: 1.5,
    offset: -1,
    tag: ['a', 'b'],
    code: '00',
  });
  console.log('  ok issue reproduction keeps every value');
}

// --- values that would change are kept as strings --------------------------
{
  assert.strictEqual(parse('zip=01234').zip, '01234', 'leading zero');
  assert.strictEqual(parse('order=0042').order, '0042', 'leading zeros');
  assert.strictEqual(parse('code=00').code, '00', 'all zeros');
  assert.strictEqual(parse('id=9007199254740993').id, '9007199254740993', 'past 2^53');
  assert.strictEqual(parse('n=-0').n, '-0', 'negative zero');
  assert.strictEqual(parse('n=1.50').n, '1.50', 'trailing zero');
  assert.strictEqual(parse('n=.5').n, '.5', 'no leading digit');
  assert.strictEqual(parse('n=1e3').n, '1e3', 'exponent');
  assert.strictEqual(parse('n=0x10').n, '0x10', 'hex');
  assert.strictEqual(parse('n=%201').n, ' 1', 'leading space');
  assert.strictEqual(parse('n=').n, '', 'empty value');
  assert.strictEqual(parse('n=NaN').n, 'NaN', 'NaN');
  assert.strictEqual(parse('n=Infinity').n, 'Infinity', 'Infinity');
  assert.strictEqual(parse('n=-Infinity').n, '-Infinity', '-Infinity');
  assert.strictEqual(parse('flag=True').flag, 'True', 'only lower-case booleans');
  console.log('  ok lossy values stay strings');
}

// --- values that round-trip are converted ----------------------------------
{
  assert.strictEqual(parse('n=16').n, 16);
  assert.strictEqual(parse('n=0').n, 0);
  assert.strictEqual(parse('n=-1').n, -1);
  assert.strictEqual(parse('n=1.5').n, 1.5);
  assert.strictEqual(parse('n=-0.25').n, -0.25);
  assert.strictEqual(parse('n=9007199254740991').n, 9007199254740991);
  assert.strictEqual(parse('flag=true').flag, true);
  assert.strictEqual(parse('flag=false').flag, false);
  assert.strictEqual(parse('theme=blue').theme, 'blue');
  console.log('  ok lossless numbers and booleans are converted');
}

// --- repeated keys collect every value -------------------------------------
{
  assert.deepStrictEqual(parse('tag=a&tag=b').tag, ['a', 'b']);
  assert.deepStrictEqual(parse('tag=a&x=1&tag=b&tag=c').tag, ['a', 'b', 'c']);
  assert.deepStrictEqual(parse('n=1&n=01&n=true').n, [1, '01', true], 'each value coerced');
  assert.deepStrictEqual(parse('tag=a&tag=a').tag, ['a', 'a'], 'duplicates kept');
  assert.strictEqual(parse('tag=a').tag, 'a', 'a single value is not wrapped');
  console.log('  ok repeated keys become arrays');
}

// --- the mock router parses the same way -----------------------------------
{
  const router = AvenxMock.createMockRouter({ hash: '#/search?zip=01234&offset=-1&tag=a&tag=b' });
  assert.deepStrictEqual(router.currentRoute.query, { zip: '01234', offset: -1, tag: ['a', 'b'] });
  router.push('/search?id=9007199254740993&price=1.5');
  assert.deepStrictEqual(router.currentRoute.query, { id: '9007199254740993', price: 1.5 });
  console.log('  ok mock router matches the real router');
}

console.log('✅ Router query coercion tests passed!');
