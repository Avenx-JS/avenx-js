/**
 * @file addPackageManager.test.js
 * @description Which package manager `avenx add` runs, and how it is started.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectPackageManager, installArgs, installCommand } from '../../bin/plugins/packageManager.js';

const temp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-add-pm-'));
let count = 0;

/**
 * Creates a Git repository with the given files.
 * @param {Record<string, string>} files - Path to contents.
 * @returns {string} Its root.
 */
function repository(files) {
  const root = path.join(temp, String(count++));
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  return root;
}

console.log('Testing avenx add package manager detection...');

try {
  for (const [file, name] of [
    ['package-lock.json', 'npm'],
    ['npm-shrinkwrap.json', 'npm'],
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['bun.lock', 'bun'],
    ['bun.lockb', 'bun'],
  ]) {
    const root = repository({ 'package.json': '{}', [file]: '' });
    assert.deepEqual(detectPackageManager(root), { name, directory: root }, file);
  }

  const none = repository({ 'package.json': '{}' });
  assert.equal(detectPackageManager(none).name, 'npm', 'no lockfile');
  const declared = repository({ 'package.json': '{"packageManager":"pnpm@9.0.0"}' });
  assert.equal(detectPackageManager(declared).name, 'pnpm', 'packageManager without a lockfile');

  const both = { 'package-lock.json': '', 'yarn.lock': '' };
  assert.deepEqual(detectPackageManager(repository({ 'package.json': '{}', ...both })), {
    conflict: ['package-lock.json', 'yarn.lock'],
  });
  const settled = repository({ 'package.json': '{"packageManager":"yarn@1.22.22"}', ...both });
  assert.equal(detectPackageManager(settled).name, 'yarn');
  const twoOfOne = repository({ 'package.json': '{}', 'bun.lock': '', 'bun.lockb': '' });
  assert.equal(detectPackageManager(twoOfOne).name, 'bun', 'two lockfiles of one package manager');

  for (const files of [
    { 'package.json': '{"workspaces":["apps/*"]}', 'yarn.lock': '' },
    { 'package.json': '{}', 'pnpm-workspace.yaml': '', 'pnpm-lock.yaml': '' },
  ]) {
    const root = repository({ ...files, 'apps/shop/package.json': '{}' });
    const found = detectPackageManager(path.join(root, 'apps/shop'));
    assert.deepEqual(found, { name: 'yarn.lock' in files ? 'yarn' : 'pnpm', directory: root });
  }
  const unrelated = repository({ 'package.json': '{}', 'yarn.lock': '', 'shop/package.json': '{}' });
  assert.equal(detectPackageManager(path.join(unrelated, 'shop')).name, 'npm', 'a lockfile above is not a workspace');

  const spec = '@avenx/charts@1.0.0';
  assert.deepEqual(installArgs('npm', none, spec), ['install', spec]);
  assert.deepEqual(installArgs('pnpm', none, spec), ['add', spec]);
  assert.deepEqual(installArgs('yarn', none, spec), ['add', spec]);
  assert.deepEqual(installArgs('bun', none, spec), ['add', spec]);
  const pnpmRoot = repository({ 'package.json': '{}', 'pnpm-workspace.yaml': '' });
  assert.deepEqual(installArgs('pnpm', pnpmRoot, spec), ['add', '-w', spec]);
  const yarnRoot = { 'package.json': '{"workspaces":["apps/*"]}' };
  assert.deepEqual(installArgs('yarn', repository({ ...yarnRoot, 'yarn.lock': '' }), spec), ['add', '-W', spec]);
  const berry = repository({ ...yarnRoot, 'yarn.lock': '__metadata:\n  version: 8\n' });
  assert.deepEqual(installArgs('yarn', berry, spec), ['add', spec], 'Yarn 2 has no -W');

  // Plugins that are not official are installed without running install scripts.
  const noScripts = { ignoreScripts: true };
  for (const name of ['npm', 'pnpm', 'yarn', 'bun']) {
    const verb = name === 'npm' ? 'install' : 'add';
    assert.deepEqual(installArgs(name, none, spec, noScripts), [verb, '--ignore-scripts', spec]);
  }
  assert.deepEqual(installArgs('yarn', berry, spec, noScripts), ['add', '--mode=skip-build', spec]);
  assert.deepEqual(
    installArgs('yarn', none, spec, { ...noScripts, directory: berry }),
    ['add', '--mode=skip-build', spec],
    'the lockfile of a workspace tells which Yarn it is',
  );
  const yarn4 = repository({ 'package.json': '{"packageManager":"yarn@4.5.0"}' });
  assert.deepEqual(installArgs('yarn', yarn4, spec, noScripts), ['add', '--mode=skip-build', spec]);

  assert.deepEqual(installCommand('npm', ['install', spec], 'linux'), { file: 'npm', args: ['install', spec] });
  assert.deepEqual(installCommand('npm', ['install', spec], 'win32', { ComSpec: 'C:\\cmd.exe' }), {
    file: 'C:\\cmd.exe',
    args: ['/d', '/s', '/c', 'npm', 'install', spec],
  });
  assert.equal(installCommand('npm', [], 'win32', {}).file, 'cmd.exe');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

console.log('avenx add package manager tests passed!');
