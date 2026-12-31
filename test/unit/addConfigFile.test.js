/**
 * @file addConfigFile.test.js
 * @description How `avenx add` edits avenx.config.json without reformatting it.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { planConfig } from '../../bin/plugins/configFile.js';
import { readPluginManifest } from '../../bin/plugins/manifest.js';

const wiringOf = (id) =>
  readPluginManifest(
    JSON.parse(fs.readFileSync(new URL(`../../plugins/avenx-${id}/package.json`, import.meta.url), 'utf8')),
  ).wiring;

const i18n = wiringOf('i18n').config;
const charts = wiringOf('charts').config;
const GLOBALS = '"t", "tHtml", "n", "d", "rel", "locale", "$i18n"';

/**
 * Asserts an edit, and that running again finds nothing to do.
 * @param {string} name - The case.
 * @param {string} text - The file.
 * @param {object} wanted - The plugin's configuration.
 * @param {string} expected - The edited file.
 */
function edits(name, text, wanted, expected) {
  const plan = planConfig(text, wanted);
  assert.equal(plan.status, 'edit', `${name}: ${plan.reason}`);
  assert.equal(plan.after, expected, name);
  assert.equal(planConfig(plan.after, wanted).status, 'complete', `${name}: a second run`);
}

console.log('Testing avenx add edits to avenx.config.json...');

edits(
  'new array, everything else untouched',
  '{\n    "voidTags": ["a",   "b"],\n    "server": { "port": 4000 }\n}\n',
  i18n,
  `{\n    "voidTags": ["a",   "b"],\n    "server": { "port": 4000 },\n    "templateGlobals": [${GLOBALS}]\n}\n`,
);
edits(
  'array with some of the names',
  '{\n  "templateGlobals": ["mine", "t", "n"]\n}\n',
  i18n,
  '{\n  "templateGlobals": ["mine", "t", "n", "tHtml", "d", "rel", "locale", "$i18n"]\n}\n',
);
edits(
  'array with one name per line',
  '{\n  "templateGlobals": [\n    "mine"\n  ],\n  "srcDir": "src"\n}\n',
  { templateGlobals: ['t', 'n'] },
  '{\n  "templateGlobals": [\n    "mine",\n    "t",\n    "n"\n  ],\n  "srcDir": "src"\n}\n',
);
edits('empty array', '{ "templateGlobals": [] }', i18n, `{ "templateGlobals": [${GLOBALS}] }`);
edits(
  'new object',
  '{\n\t"srcDir": "app"\n}\n',
  charts,
  '{\n\t"srcDir": "app",\n\t"warnings": {\n\t\t"AVX_W46": "off"\n\t}\n}\n',
);
edits(
  'object with other settings',
  '{\n  "warnings": {\n    "AVX_W03": "error"\n  }\n}',
  charts,
  '{\n  "warnings": {\n    "AVX_W03": "error",\n    "AVX_W46": "off"\n  }\n}',
);
edits(
  'object on one line',
  '{ "warnings": { "AVX_W03": "error" } }',
  charts,
  '{ "warnings": { "AVX_W03": "error", "AVX_W46": "off" } }',
);
edits('empty file object', '{}\n', charts, '{\n  "warnings": {\n    "AVX_W46": "off"\n  }\n}\n');
edits(
  'CRLF',
  '{\r\n  "srcDir": "src"\r\n}\r\n',
  charts,
  '{\r\n  "srcDir": "src",\r\n  "warnings": {\r\n    "AVX_W46": "off"\r\n  }\r\n}\r\n',
);

const kept = planConfig('{ "warnings": { "AVX_W46": "error" } }', charts);
assert.equal(kept.status, 'complete', 'a severity the author chose is not replaced');
assert.deepEqual(kept.kept, ['warnings.AVX_W46: "error"']);

for (const [text, reason] of [
  ['{ "srcDir": "src", }', /does not parse/],
  ['{ // comment\n}', /does not parse/],
  ['[]', /does not hold a JSON object/],
  ['{ "templateGlobals": "t" }', /"templateGlobals" is not an array/],
]) {
  const plan = planConfig(text, i18n);
  assert.equal(plan.status, 'manual', text);
  assert.match(plan.reason, reason);
}
assert.match(planConfig('{ "warnings": [] }', charts).reason, /"warnings" is not an object/);

const created = planConfig(null, i18n);
assert.deepEqual(JSON.parse(created.after).templateGlobals, i18n.templateGlobals);
assert.ok(JSON.parse(created.after).$schema);
assert.equal(
  planConfig(null, wiringOf('persistence').config).status,
  'complete',
  'no file for a plugin that needs none',
);

// Two plugins that write to the same options, one after the other.
const first = { templateGlobals: ['t', 'toast'], voidTags: ['toast-icon'], warnings: { AVX_W46: 'off' } };
const second = { templateGlobals: ['toast', 'chart'], warnings: { AVX_W46: 'error', AVX_W03: 'warn' } };
const afterFirst = planConfig('{\n  "srcDir": "src"\n}\n', first).after;
const both = planConfig(afterFirst, second);
assert.equal(both.status, 'edit');
assert.deepEqual(JSON.parse(both.after), {
  srcDir: 'src',
  templateGlobals: ['t', 'toast', 'chart'],
  voidTags: ['toast-icon'],
  warnings: { AVX_W46: 'off', AVX_W03: 'warn' },
});
assert.deepEqual(both.kept, ['warnings.AVX_W46: "off"'], 'the value that was there is kept and reported');
for (const wanted of [first, second]) {
  const again = planConfig(both.after, wanted);
  assert.equal(again.status, 'complete', 'running either again adds nothing');
  assert.equal(again.after, undefined);
}

console.log('avenx add avenx.config.json tests passed!');
