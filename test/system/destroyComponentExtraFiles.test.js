/**
 * @file destroyComponentExtraFiles.test.js
 * @description `avenx destroy component` must delete only the files `generate`
 * creates, keep files a developer added to the folder, and list exactly those
 * on `--dry-run`. `--force` removes the whole folder (issue #2563).
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.join(__dirname, '../../bin/avenx.js');

const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-destroy-extra-'));

function avenx(args) {
  const res = spawnSync(process.execPath, [BIN_PATH, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  return {
    status: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    output: `${res.stdout || ''}${res.stderr || ''}`,
  };
}

try {
  console.log('🧪 Testing destroy component with extra files in the folder...');

  assert.strictEqual(avenx(['init', '-y']).status, 0, 'init should succeed');
  assert.strictEqual(avenx(['generate', 'component', 'user-card']).status, 0, 'generate component user-card');

  const appRoot = root;
  const cardDir = path.join(appRoot, 'src/components/user-card');
  const avatar = path.join(cardDir, 'avatar.svg');
  const format = path.join(cardDir, 'format.js');
  const generatedJs = path.join(cardDir, 'user-card.component.js');
  fs.writeFileSync(avatar, '<svg/>\n');
  fs.writeFileSync(format, 'export const fmt = (x) => x;\n');

  const run = (args) => {
    const res = spawnSync(process.execPath, [BIN_PATH, ...args], {
      cwd: appRoot,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
    });
    return { status: res.status, output: `${res.stdout || ''}${res.stderr || ''}` };
  };

  // Dry-run lists the files that would be deleted and the files that would be kept.
  const dryRun = run(['destroy', 'component', 'user-card', '--dry-run']);
  assert.strictEqual(dryRun.status, 0, `dry-run should exit 0:\n${dryRun.output}`);
  assert.ok(
    dryRun.output.includes('Would keep') && dryRun.output.includes('avatar.svg'),
    `dry-run lists the extra file avatar.svg as kept:\n${dryRun.output}`,
  );
  assert.ok(dryRun.output.includes('format.js'), `dry-run lists the extra file format.js as kept:\n${dryRun.output}`);
  assert.ok(fs.existsSync(avatar) && fs.existsSync(format), 'dry-run does not delete extra files');

  // Real destroy removes only the generated files and keeps the folder and extras.
  const destroyed = run(['destroy', 'component', 'user-card']);
  assert.strictEqual(destroyed.status, 0, `destroy should exit 0:\n${destroyed.output}`);
  assert.ok(fs.existsSync(avatar), 'extra file avatar.svg must survive destroy');
  assert.ok(fs.existsSync(format), 'extra file format.js must survive destroy');
  assert.ok(!fs.existsSync(generatedJs), 'generated component file is deleted');
  assert.ok(destroyed.output.includes('avatar.svg'), `destroy reports the kept file:\n${destroyed.output}`);
  console.log('  ✅ destroy keeps files it did not create and says so');

  // Once the extra files are gone too, the folder is removed.
  assert.ok(fs.existsSync(cardDir), 'folder kept while extra files remain');
  fs.rmSync(avatar);
  fs.rmSync(format);
  assert.strictEqual(run(['destroy', 'component', 'user-card']).status, 0, 'destroy with empty folder');
  assert.ok(!fs.existsSync(cardDir), 'folder removed when nothing else is left');
  console.log('  ✅ destroy removes the folder once it is empty');

  // A folder with only generated files: the dry-run lists exactly the files the real run deletes.
  assert.strictEqual(avenx(['generate', 'component', 'plain-card']).status, 0, 'generate plain-card');
  const plainDir = path.join(appRoot, 'src/components/plain-card');
  const plainBefore = fs.readdirSync(plainDir).sort();
  const plainDry = run(['destroy', 'component', 'plain-card', '--dry-run']);
  assert.strictEqual(plainDry.status, 0, `dry-run plain-card should exit 0:\n${plainDry.output}`);
  const plainListed = [...plainDry.output.matchAll(/Would delete: \S+\/([^/\s]+)$/gm)].map((m) => m[1]).sort();
  assert.deepStrictEqual(
    plainListed,
    plainBefore,
    `dry-run lists exactly the generated files in plain-card:\n${plainDry.output}`,
  );
  assert.ok(!plainDry.output.includes('Would keep'), `dry-run keeps nothing in plain-card:\n${plainDry.output}`);
  const plainDestroyed = run(['destroy', 'component', 'plain-card']);
  assert.strictEqual(plainDestroyed.status, 0, `destroy plain-card should exit 0:\n${plainDestroyed.output}`);
  assert.ok(!fs.existsSync(plainDir), 'folder with only generated files is removed');
  assert.ok(
    plainDestroyed.output.includes('directory deleted'),
    `destroy reports the folder removed:\n${plainDestroyed.output}`,
  );
  console.log('  ✅ dry-run matches the files deleted for a folder with only generated files');

  // --force removes the whole folder, and --dry-run --force lists every file in it.
  assert.strictEqual(avenx(['generate', 'component', 'user-card']).status, 0, 'regenerate for --force');
  fs.writeFileSync(avatar, '<svg/>\n');
  const forceDry = run(['destroy', 'component', 'user-card', '--dry-run', '--force']);
  assert.strictEqual(forceDry.status, 0, `dry-run --force should exit 0:\n${forceDry.output}`);
  assert.ok(forceDry.output.includes('avatar.svg'), `dry-run --force lists avatar.svg:\n${forceDry.output}`);
  assert.ok(fs.existsSync(avatar), 'dry-run --force does not delete files');
  const forced = run(['destroy', 'component', 'user-card', '--force']);
  assert.strictEqual(forced.status, 0, `destroy --force should succeed:\n${forced.output}`);
  assert.ok(!fs.existsSync(cardDir), 'destroy --force removes the whole folder');
  console.log('  ✅ destroy --force removes the whole folder');

  console.log('✅ Destroy component extra-file tests passed!');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
