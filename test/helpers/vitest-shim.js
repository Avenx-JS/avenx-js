/**
 * @file vitest-shim.js
 * @description The few Vitest functions an exported trace test calls, for
 * running one under plain Node.
 *
 * A system test that needs a fast pass/fail on a generated file points the
 * file's `vitest` import here. The Vitest run itself, which is the part that
 * proves the file works under the runner it names, is in
 * `test/system/traceExportVitest.test.js`.
 */
import assert from 'node:assert';

/**
 * Runs the suite body, which registers its tests.
 * @param {string} name - Suite title.
 * @param {Function} body - Registers tests.
 */
export function describe(name, body) {
  body();
}

/**
 * Runs a test now. A rejection is left unhandled, so the process exits non-zero
 * and prints the error, which is what a failing test must do here.
 * @param {string} name - Test title.
 * @param {Function} body - The test body.
 * @returns {Promise<void>} Settles when the test does.
 */
export async function it(name, body) {
  await body();
  console.log(`✅ ${name}`);
}

/**
 * The matchers a generated test uses.
 * @param {any} actual - The value under test.
 * @param {string} [message] - Failure message.
 * @returns {{toBe: Function}} Matchers.
 */
export function expect(actual, message) {
  return { toBe: (expected) => assert.strictEqual(actual, expected, message) };
}
