/**
 * @file deadlockLocationPath.test.js
 * @description A `<@deadlock>` boundary must not ship the build machine's path.
 *
 * The boundary compiled to `data-ax-deadlock-loc="<absolute path>:line:col"`
 * in every build, so a production bundle, and the live DOM of every visitor,
 * carried the builder's home directory and project layout. Nothing at runtime
 * reads the attribute (#2163). A production build now emits none, and a
 * development build keeps it, relative to the project.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.join(__dirname, '../../bin/avenx.js');

const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-deadlock-loc-'));

/**
 * Runs the CLI in the fixture project.
 * @param {string[]} args - CLI arguments.
 * @returns {{status: number, output: string}} The result.
 */
function avenx(args) {
  const res = spawnSync(process.execPath, [BIN_PATH, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  return { status: res.status, output: (res.stdout || '') + (res.stderr || '') };
}

/**
 * Builds and returns the bundle text.
 * @param {string[]} args - Extra build arguments.
 * @returns {string} The bundle.
 */
function build(args) {
  const result = avenx(['build', ...args]);
  assert.strictEqual(result.status, 0, `build ${args.join(' ')} failed:\n${result.output}`);
  return fs.readFileSync(path.join(root, 'dist/bundle.js'), 'utf8');
}

const PAGE = [
  '<state t="\'home\'" />',
  '',
  '<div>',
  '  <h1>{{ t }}</h1>',
  '  <@deadlock name="panel" maxDepth="20" action="fallback" isolated="true">',
  '    <p>inside</p>',
  '    <@fallback as="err"><p>TRIPPED {{ err.message }}</p></@fallback>',
  '  </@deadlock>',
  '</div>',
  '',
].join('\n');

const BOUNDARY_ATTRIBUTES = [
  'data-ax-deadlock-name',
  'data-ax-deadlock-depth',
  'data-ax-deadlock-action',
  'data-ax-deadlock-isolated',
];

try {
  console.log('🧪 Testing that <@deadlock> ships no build-machine path...');

  assert.strictEqual(avenx(['init']).status, 0, 'init should succeed');
  assert.strictEqual(avenx(['generate', 'page', 'Home']).status, 0, 'generate page should succeed');
  fs.writeFileSync(path.join(root, 'src/pages/home.page.js'), PAGE);
  fs.writeFileSync(path.join(root, 'src/pages/home.page.css'), '');

  // --- production: no location attribute and no absolute path ------------
  {
    const bundle = build([]);
    assert.ok(!bundle.includes(root), 'the production bundle contains the project root');
    assert.ok(!bundle.includes('data-ax-deadlock-loc='), 'the production bundle emits data-ax-deadlock-loc');
    for (const attribute of BOUNDARY_ATTRIBUTES) {
      assert.ok(bundle.includes(attribute), `the production bundle lost ${attribute}`);
    }
  }

  // --- development: the attribute stays, relative to the project ---------
  {
    const bundle = build(['--dev']);
    const loc = bundle.match(/data-ax-deadlock-loc=\\?"([^"\\]*)/);
    assert.ok(loc, 'the development bundle has no data-ax-deadlock-loc');
    assert.match(loc[1], /^src\/pages\/home\.page\.js:\d+:\d+$/, `unexpected location ${loc[1]}`);
    assert.ok(!loc[1].includes(root), 'the development location is absolute');
    for (const attribute of BOUNDARY_ATTRIBUTES) {
      assert.ok(bundle.includes(attribute), `the development bundle lost ${attribute}`);
    }
  }

  console.log('  ✅ <@deadlock> location tests passed!');
} catch (error) {
  console.error('❌ <@deadlock> location tests failed:', error);
  process.exitCode = 1;
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
