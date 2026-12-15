import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { importDevDependency } from '../../scripts/import-dev-dependency.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const helperUrl = pathToFileURL(path.join(rootDir, 'scripts/import-dev-dependency.js')).href;

// 1. An installed package is returned as its module namespace
const nodePath = await importDevDependency('node:path', 'demo-check');
assert.equal(typeof nodePath.join, 'function');

// 2. A missing package names itself and the install command, exits 1, and prints no stack (#2425)
const missing = spawnSync(
  process.execPath,
  [
    '--input-type=module',
    '-e',
    `import { importDevDependency } from ${JSON.stringify(helperUrl)};` +
      `await importDevDependency('avenx-package-that-is-not-installed', 'demo-check');`,
  ],
  { cwd: rootDir, encoding: 'utf8' },
);
assert.equal(missing.status, 1);
assert.match(
  missing.stderr,
  /demo-check needs the "avenx-package-that-is-not-installed" package, which is not installed\./,
);
assert.match(missing.stderr, /Run "npm install" in the repository root\./);
assert.doesNotMatch(missing.stderr, /ERR_MODULE_NOT_FOUND|\n\s+at /);

// 3. Other import failures are not hidden behind the install message
await assert.rejects(
  importDevDependency('./definitely-missing-relative-module.js', 'demo-check'),
  (error) => error.code === 'ERR_MODULE_NOT_FOUND',
);

console.log('✅ importDevDependency tests passed');
