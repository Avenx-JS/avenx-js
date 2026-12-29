/**
 * @file AVX_W90 and the rules an application registers (#2586).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AvenxCompiler from '../../lib/compiler.js';
import { checkSource } from '../../lib/compiler/checkSource.js';
import { collectValidationRules } from '../../lib/compiler/build/discovery.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-validation-rules-'));
const write = (file, source) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), source);
};
const unknownRules = (records) =>
  [...records].filter((record) => record.code === 'AVX_W90').map((record) => record.message.match(/"([^"]+)"/)[1]);

try {
  write(
    'src/main.app.js',
    `import { AvenxApp } from 'avenx-core/runtime';
import { installRules } from './rules/index.js';
const app = new AvenxApp({ target: '#app' });
app.validationRule('unique', async () => true);
// app.validationRule('commented', () => true);
installRules(app);
`,
  );
  write(
    'src/rules/index.js',
    `export function installRules(app) {
  app
    .validationRule("isoDate", () => true)
    .validationRule(
      'coupon', () => true);
}
`,
  );
  write('src/rules/index.test.js', "app.validationRule('testOnly', () => true);\n");
  const field = path.join(root, 'src/field.component.js');
  const source =
    '<input aria-label="Name" data-ax-validate="requird|unique:users|isoDate|COUPON|uniqe|commented|testOnly|late" />\n';
  write('src/field.component.js', source);

  assert.deepEqual([...collectValidationRules(path.join(root, 'src'))].sort(), ['coupon', 'isoDate', 'unique']);

  const expected = ['requird', 'uniqe', 'commented', 'testonly', 'late'];
  const compiler = new AvenxCompiler({ rootDir: root, logging: { silent: true } });
  compiler.build();
  assert.deepEqual(unknownRules(compiler.diagnostics.records), expected, 'a build knows the registered rules');
  const messages = compiler.diagnostics.records.map((record) => record.message).join('\n');
  assert.match(messages, /"requird"[^\n]*Did you mean "required"/);
  assert.match(messages, /"uniqe"[^\n]*Did you mean "unique"/, 'registered rules are suggested as well');

  // The editor's check reads the project, or takes the names it is given.
  assert.deepEqual(unknownRules(checkSource(source, { filePath: field, rootDir: root })), expected);
  assert.deepEqual(
    unknownRules(checkSource(source, { filePath: field, rootDir: root, validationRules: ['late', 'requird'] })),
    ['unique', 'isodate', 'coupon', 'uniqe', 'commented', 'testonly'],
  );

  // A cached unit is checked again when a rule is registered.
  const rebuild = () => {
    const watching = new AvenxCompiler({ rootDir: root, incremental: true, watch: true, logging: { silent: true } });
    watching.build();
    return unknownRules(watching.diagnostics.records);
  };
  assert.deepEqual(rebuild(), expected);
  write('src/rules/late.js', "export default (app) => app.validationRule('late', () => true);\n");
  assert.deepEqual(rebuild(), expected.slice(0, -1));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log('Registered validation rule tests passed.');
