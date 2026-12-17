// @avenx-serial

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const binPath = path.join(repoRoot, 'bin/avenx.js');

function createProject() {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-test-setup-'));
  const env = { ...process.env, NO_COLOR: '1', GIT_CEILING_DIRECTORIES: path.dirname(root) };
  const run = (args) => {
    const result = spawnSync(process.execPath, [binPath, ...args], {
      cwd: root,
      env,
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
    return { stdout: result.stdout, stderr: result.stderr };
  };
  run(['init', '--yes']);
  return { root, env, run };
}

// 1. Fresh project + generate component --with-test sets up vitest.config.js, test script, and devDependencies
{
  const { root, run } = createProject();
  try {
    assert.equal(fs.existsSync(path.join(root, 'vitest.config.js')), false);
    assert.equal(fs.existsSync(path.join(root, 'node_modules')), false);

    run(['generate', 'component', 'Counter', '--with-test']);

    const config = fs.readFileSync(path.join(root, 'vitest.config.js'), 'utf8');
    assert.match(config, /import avenx from '@avenx\/vite';/);
    assert.match(config, /plugins:\s*\[avenx\(\)\]/);
    assert.match(config, /environment:\s*'happy-dom'/);

    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.scripts.test, 'vitest run');
    assert.ok(pkg.devDependencies.vitest);
    assert.ok(pkg.devDependencies['happy-dom']);
    assert.ok(pkg.devDependencies['@avenx/vite']);

    // No install was run on the user's behalf
    assert.equal(fs.existsSync(path.join(root, 'node_modules')), false);
    assert.equal(fs.existsSync(path.join(root, 'package-lock.json')), false);

    // Generated test comment is shortened to manual install + npm test
    const testFile = fs.readFileSync(path.join(root, 'src/components/counter/counter.component.test.js'), 'utf8');
    assert.doesNotMatch(testFile, /vitest\.config\.js includes:/);
    assert.match(testFile, /npm test/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// 2. Existing vitest.config.js and existing scripts.test are never overwritten
{
  const { root, run } = createProject();
  try {
    const customConfig = '// custom vitest config\nexport default {};\n';
    fs.writeFileSync(path.join(root, 'vitest.config.js'), customConfig);

    const pkgPath = path.join(root, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    pkg.scripts.test = 'node --test';
    pkg.devDependencies = { vitest: '^4.0.0' };
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

    run(['generate', 'component', 'Card']);
    run(['generate', 'test', 'Card']);

    assert.equal(fs.readFileSync(path.join(root, 'vitest.config.js'), 'utf8'), customConfig);

    const updatedPkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    assert.equal(updatedPkg.scripts.test, 'node --test', 'existing test script must not be overwritten');
    assert.equal(updatedPkg.devDependencies.vitest, '^4.0.0', 'existing devDependency version must not be overwritten');
    assert.ok(updatedPkg.devDependencies['happy-dom'], 'missing devDependencies should still be added');
    assert.ok(updatedPkg.devDependencies['@avenx/vite'], 'missing devDependencies should still be added');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

console.log('All test runner setup acceptance criteria passed');
