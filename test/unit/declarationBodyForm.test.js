/**
 * @file declarationBodyForm.test.js
 * @description A `<state>` or `<computed>` written with a body fails the build
 * with AVX_C35 instead of being dropped.
 *
 * `<state>` and `<computed>` read their values from attributes only. A body
 * (`<computed name="x">return a * 2;</computed>`) was never read, so the
 * declaration silently did not exist and each reference to it was reported
 * downstream as an undeclared name (AVX_W03).
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-body-form-'));

/**
 * Builds a one-file component and returns the error the build throws, or null.
 * @param {string} source - The component source.
 * @returns {Error|null} The build error.
 */
function buildError(source) {
  const file = path.join(workDir, `probe-${Math.random().toString(36).slice(2)}.component.js`);
  fs.writeFileSync(file, source);
  try {
    new ComponentParser(new StyleProcessor()).parse(file);
    return null;
  } catch (error) {
    return error;
  }
}

try {
  console.log('🧪 Body-form <state> and <computed> declarations');

  const computedBody = '<state a="2" />\n<computed name="doubled">\n    return a * 2;\n</computed>\n<div><p>{{ doubled }}</p></div>';
  const computedError = buildError(computedBody);
  assert.ok(computedError, 'a body-form <computed> must fail the build');
  assert.strictEqual(computedError.code, AvenxErrorCodes.COMPILER_DECLARATION_MISSING_ATTRIBUTE, computedError.message);
  assert.match(computedError.message, /<computed> in .* has no "value" attribute/);
  assert.strictEqual(computedError.line, 2, 'the location points at the <computed> tag');

  const stateBody = '<state>\n  a: 2\n</state>\n<div><p>{{ a }}</p></div>';
  const stateError = buildError(stateBody);
  assert.ok(stateError, 'a body-form <state> must fail the build');
  assert.strictEqual(stateError.code, AvenxErrorCodes.COMPILER_DECLARATION_MISSING_ATTRIBUTE, stateError.message);
  assert.match(stateError.message, /<state> in .* has a body/);

  // A body beside the attributes is refused too, not ignored.
  const computedWithValue = '<state a="2" />\n<computed name="doubled" value="a * 2">\n    return 0;\n</computed>\n<div>{{ doubled }}</div>';
  const computedWithValueError = buildError(computedWithValue);
  assert.ok(computedWithValueError, 'a <computed> with value and a body must fail the build');
  assert.strictEqual(computedWithValueError.code, AvenxErrorCodes.COMPILER_DECLARATION_MISSING_ATTRIBUTE);
  assert.match(computedWithValueError.message, /<computed> in .* has a body/);

  const stateWithValues = '<state a="2">\n  b: 3\n</state>\n<div>{{ a }}</div>';
  const stateWithValuesError = buildError(stateWithValues);
  assert.ok(stateWithValuesError, 'a <state> with attributes and a body must fail the build');
  assert.strictEqual(stateWithValuesError.code, AvenxErrorCodes.COMPILER_DECLARATION_MISSING_ATTRIBUTE);
  assert.match(stateWithValuesError.message, /<state> in .* has a body/);

  // The documented attribute forms still compile.
  const documented = '<state price="100" tax="0.1" />\n<computed name="taxAmount" value="price * tax" />\n<div>{{ taxAmount }}</div>';
  assert.strictEqual(buildError(documented), null, 'the attribute forms must still build');

  // An <action> or <resource> takes its identity from `name`, so one without a
  // usable name is refused on its opening tag instead of being dropped (#2128).
  const nameless = [
    ['action', '<state msg="\'hi\'" />\n<action>\n  console.log(\'no name\');\n</action>\n<div><p>{{ msg }}</p></div>', 2, /<action> in .* has no "name" attribute/],
    ['resource', '<state msg="\'hi\'" />\n<resource>\n  return Promise.resolve(1);\n</resource>\n<div><p>{{ msg }}</p></div>', 2, /<resource> in .* has no "name" attribute/],
    ['action name=""', '<div>x</div>\n<action name="">\n  console.log(1);\n</action>', 2, /<action> in .* has an empty "name" attribute/],
    ['action name="   "', '<div>x</div>\n<action name="   ">\n  console.log(1);\n</action>', 2, /<action> in .* has an empty "name" attribute/],
    ['resource name=""', '<div>x</div>\n<resource name="">\n  return 1;\n</resource>', 2, /<resource> in .* has an empty "name" attribute/],
    ['resource name="   "', '<div>x</div>\n<resource name="   ">\n  return 1;\n</resource>', 2, /<resource> in .* has an empty "name" attribute/],
  ];
  for (const [label, source, line, message] of nameless) {
    const error = buildError(source);
    assert.ok(error, `a ${label} must fail the build`);
    assert.strictEqual(error.code, AvenxErrorCodes.COMPILER_DECLARATION_MISSING_ATTRIBUTE, `${label}: ${error.message}`);
    assert.match(error.message, message, label);
    assert.match(error.message, /Add a name attribute\./, label);
    assert.strictEqual(error.line, line, `${label}: the location points at the opening tag`);
    assert.strictEqual(error.column, 1, `${label}: the location points at the opening tag`);
  }

  // The method-style body the best-practices guide used to show is refused, not
  // left to surface as an undeclared method (AVX_W03).
  const methodBody = buildError('<action>\n  clearStorage() {\n    localStorage.clear();\n  }\n</action>\n<button @click="clearStorage()">Clear</button>');
  assert.strictEqual(methodBody?.code, AvenxErrorCodes.COMPILER_DECLARATION_MISSING_ATTRIBUTE);

  // Named ones still build, an empty action body included.
  const named = [
    '<state n="0" />\n<action name="go">\n  n = n + 1;\n</action>\n<button @click="go()">{{ n }}</button>',
    '<action name="go"></action>\n<button @click="go()">x</button>',
    '<resource name="users">\n  return Promise.resolve([]);\n</resource>\n<div>x</div>',
    '<resource :name="users">\n  return Promise.resolve([]);\n</resource>\n<div>x</div>',
  ];
  for (const source of named) {
    assert.strictEqual(buildError(source), null, source.split('\n')[0]);
  }

  // The <state>/<computed> refusals keep their message ending.
  assert.match(computedError.message, /undeclared\. Move the value into the attribute\./);

  fs.rmSync(workDir, { recursive: true, force: true });
  console.log('  ✅ Body-form declaration tests passed!');
} catch (error) {
  console.error('❌ Body-form declaration tests failed:', error);
  process.exitCode = 1;
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
