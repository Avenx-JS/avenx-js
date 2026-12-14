/**
 * @file destroyPageTestFile.test.js
 * @description `avenx destroy page` removes the colocated test file that
 * `avenx generate page --with-test` created.
 *
 * The test kept importing the deleted page, so the next test run failed on a
 * module that the developer had removed on purpose. The deletion summary must
 * name the test file, as it names the page and stylesheet.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.join(__dirname, '../../bin/avenx.js');

const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-destroy-page-'));

/**
 * Runs the CLI in the given directory and captures both streams.
 * @param {string} cwd - Directory to run in.
 * @param {string[]} args - CLI arguments.
 * @returns {{status: number, output: string}} The result.
 */
function runCli(cwd, args) {
  const res = spawnSync(process.execPath, [BIN_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  return { status: res.status, output: (res.stdout || '') + (res.stderr || '') };
}

const init = runCli(root, ['init', 'demo', '--yes', '--layout', 'routing']);
assert.strictEqual(init.status, 0, init.output);
const project = path.join(root, 'demo');
const pagesDir = path.join(project, 'src', 'pages');

const generate = runCli(project, ['generate', 'page', 'Dash', '--with-test']);
assert.strictEqual(generate.status, 0, generate.output);
assert.ok(fs.existsSync(path.join(pagesDir, 'dash.page.test.js')), 'test file was generated');

const destroy = runCli(project, ['destroy', 'page', 'Dash', '--force']);
assert.strictEqual(destroy.status, 0, destroy.output);
assert.ok(!fs.existsSync(path.join(pagesDir, 'dash.page.test.js')), 'test file is removed');
assert.ok(!fs.existsSync(path.join(pagesDir, 'dash.page.js')), 'page file is removed');
assert.ok(
  destroy.output.includes('Deleted: src/pages/dash.page.test.js'),
  'deletion summary names the test file',
);

const generateAgain = runCli(project, ['generate', 'page', 'Dash', '--with-test']);
assert.strictEqual(generateAgain.status, 0, generateAgain.output);
const dryRun = runCli(project, ['destroy', 'page', 'Dash', '--force', '--dry-run']);
assert.strictEqual(dryRun.status, 0, dryRun.output);
assert.ok(
  dryRun.output.includes('Would delete: src/pages/dash.page.test.js'),
  'dry run names the test file',
);
assert.ok(fs.existsSync(path.join(pagesDir, 'dash.page.test.js')), 'dry run keeps the test file');

const plain = runCli(project, ['generate', 'page', 'Plain']);
assert.strictEqual(plain.status, 0, plain.output);
const destroyPlain = runCli(project, ['destroy', 'page', 'Plain', '--force']);
assert.strictEqual(destroyPlain.status, 0, destroyPlain.output);
assert.ok(
  !destroyPlain.output.includes('page.test.js'),
  'a page without a test file does not mention one',
);

fs.rmSync(root, { recursive: true, force: true });
console.log('✅ destroy page removes the colocated test file, and only when it exists');
