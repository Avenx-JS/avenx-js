import test from 'node:test';
import assert from 'node:assert/strict';
import { AvenxError } from '../../lib/core/runtime/AvenxError.js';

test('componentName is null when {2} is not a component name', () => {
  const cases = [
    ['AVX_R10', ['cart', 'cart', 'Please use a unique name']],
    ['AVX_W01', ['bundle.js', 600, '988.20']],
    ['AVX_R05', ['total', 'a + b', 'b is not defined']],
    ['AVX_R12', ['UserCard', 'onMount', 'fetch failed']],
    ['AVX_W44', ['cart.addQty', 'Home.good', 'cart.revision', 'src/x.js:10']],
    ['AVX_W40', ['Home.n', 'declared but', 'src/pages/home.page.js:1']],
  ];
  for (const [code, args] of cases) {
    const err = new AvenxError(code, ...args);
    assert.equal(err.componentName, null, code);
    assert.equal(err.toJSON().componentName, null, code);
  }
});

test('componentName is read from {2} for the render diagnostics that carry it', () => {
  const err = new AvenxError('AVX_R08', 'expr', 'err', 'UserCard', '');
  assert.equal(err.componentName, 'UserCard');
  assert.equal(err.toJSON().componentName, 'UserCard');
  assert.equal(new AvenxError('AVX_R08', 'expr', 'err').componentName, null);
});

test('componentName is read from {2} for the list and accessibility diagnostics that carry it', () => {
  assert.equal(new AvenxError('AVX_W18', 'items', 'boom', 'UserCard').componentName, 'UserCard');
  assert.equal(new AvenxError('AVX_W72', 'foo', 'div', 'UserCard', '').componentName, 'UserCard');
  assert.equal(new AvenxError('AVX_W73', 'aria-foo', 'div', 'UserCard', '').componentName, 'UserCard');
});

test('componentName from the location options wins for any code', () => {
  const err = new AvenxError('AVX_W01', 'bundle.js', 600, '988.20', { componentName: 'UserCard' });
  assert.equal(err.componentName, 'UserCard');
  assert.equal(err.toJSON().componentName, 'UserCard');
});
