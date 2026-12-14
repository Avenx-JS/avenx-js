import assert from 'node:assert/strict';
import { reportExpressionGaps } from '../../lib/compiler/build/reporting.js';
import { buildExpressionTable } from '../../lib/compiler/codegen/table.js';
import { getDiagnostic } from '../../lib/core/diagnostics/catalogue.js';
import { formatMessage } from '../../lib/core/runtime/AvenxError.js';

/**
 * The refusals one component's sources produce.
 * @param {{expressions?: string[], statements?: string[], actions?: Object<string, string>, resources?: Object<string, string>}} collected
 * @returns {Array<{source: string, reason: string, body?: boolean}>} The refusals.
 */
function refusalsFor(collected) {
  return buildExpressionTable('Probe', { expressions: [], statements: [], ...collected }).refusals;
}

/**
 * The AVX_C21 message the build throws for these refusals.
 * @param {Array<{source: string, reason: string, body?: boolean}>} refusals - From `refusalsFor`.
 * @returns {string} The message.
 */
function refusalMessage(refusals) {
  let thrown = null;
  try {
    reportExpressionGaps({
      expressionGaps: [{ name: 'Card', filePath: 'src/card.component.js', refusals, gaps: [] }],
      rootDir: process.cwd(),
      config: {},
      production: false,
      cspStrict: false,
    });
  } catch (error) {
    thrown = /** @type {{code: string, message: string}} */ (error);
  }
  assert.ok(thrown, 'expected AVX_C21');
  assert.equal(thrown.code, 'AVX_C21');
  return thrown.message;
}

// AVX_C21 from an action or resource body: advice for a body, not "move it into an <action>".
for (const collected of [
  { actions: { describe: 'const n = this.constructor.name; console.log(n);' } },
  { actions: { blank: 'const o = {__proto__: null}; console.log(o);' } },
  { resources: { users: 'return Object.prototype;' } },
]) {
  const refusals = refusalsFor(collected);
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].body, true);
  const message = refusalMessage(refusals);
  assert.match(message, /blocked for security reasons/);
  assert.match(message, /Action and resource bodies may use browser APIs, but they run through the same sandbox/);
  assert.match(message, /\$logContext\.componentName/);
  assert.match(message, /plain \.js module/);
  assert.doesNotMatch(message, /into an <action>/);
  assert.doesNotMatch(message, /\{3\}/);
}

// eval and Function in a body get the same advice, which names them.
const fromEval = refusalsFor({ actions: { run: "eval('1');" } });
assert.equal(fromEval[0].body, true);
assert.match(refusalMessage(fromEval), /and so are eval and Function/);

// A template expression or inline handler still gets sent to an <action>.
for (const collected of [{ expressions: ['window.location'] }, { expressions: ['x.constructor'] }, { statements: ['fetch("/x")'] }]) {
  const refusals = refusalsFor(collected);
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].body, undefined);
  const message = refusalMessage(refusals);
  assert.match(message, /Move the logic into an <action> if it genuinely needs a browser API\./);
  assert.doesNotMatch(message, /Action and resource bodies/);
}

// What builds in an action body today still builds, and the refusals stay refusals.
for (const body of [
  'const [a,b] = args; console.log(a,b);',
  'class Foo {}; console.log(new Foo());',
  'for (const k in {a:1}) console.log(k);',
  'await Promise.resolve(1);',
  'function helper(){return 1;} console.log(helper());',
  'const f = async () => 1; f();',
  "try { JSON.parse('x'); } catch (e) { console.log(e.message); }",
  'label: for (let i=0;i<2;i++) { continue label; }',
  "const re = /a+/g; console.log(re.test('aa'));",
  'const [error, child, info] = args; console.error(`from ${child.$logContext.componentName} during ${info}:`, error);',
]) {
  const table = buildExpressionTable('Probe', { expressions: [], statements: [], actions: { body } });
  assert.deepEqual(table.refusals, [], body);
  assert.deepEqual(table.gaps, [], body);
}
for (const body of [
  'const x = {}.constructor; console.log(x);',
  'const n = this.constructor.name; console.log(n);',
  'const p = Object.prototype; console.log(p);',
  'const o = {__proto__: null}; console.log(o);',
]) {
  assert.equal(refusalsFor({ actions: { body } }).length, 1, body);
}

// AVX_W48, AVX_C27 and AVX_C31 no longer call an action body ordinary JavaScript without qualification.
for (const code of ['AVX_W48', 'AVX_C27', 'AVX_C31']) {
  const message = formatMessage(code, 1, '  Card: x');
  assert.match(message, /whose body is ordinary JavaScript apart from the sandbox's property restrictions/, code);
  assert.doesNotMatch(message, /ordinary JavaScript\.(?!\S)/, code);
}
for (const code of ['AVX_C27', 'AVX_C31']) {
  const remedies = getDiagnostic(code).remedies.join('\n');
  assert.match(remedies, /ordinary JavaScript apart from the sandbox's property restrictions/, code);
}

// avenx explain AVX_C21 covers action and resource bodies.
const explained = getDiagnostic('AVX_C21');
assert.match(explained.summary, /action or resource body/);
assert.ok(explained.causes.some((cause) => /An action or resource body touches __proto__, constructor or prototype/.test(cause)));
assert.ok(explained.remedies.some((remedy) => /\$logContext\.componentName/.test(remedy)));

console.log('Action body sandbox diagnostics pass.');
