/**
 * @file addPluginRegistry.test.js
 * @description The official plugins' manifests match what the plugins export.
 *
 * `avenx add` wires them from the `avenx.plugin` manifest in their package.json.
 * These checks fail when a plugin changes and its manifest does not.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OFFICIAL_PLUGINS, findPlugin } from '../../bin/plugins/registry.js';
import { readPluginManifest, versionMismatch } from '../../bin/plugins/manifest.js';
import { compareVersions, isRange, parseVersion, satisfies } from '../../bin/plugins/versions.js';
import { CONFIG_SCHEMA } from '../../lib/config.js';
import { PLUGIN_DIRS } from '../../scripts/sync-plugin-versions.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(rootDir, file), 'utf8'));
const core = readJson('package.json');

console.log('Testing the official plugin manifests...');

const listed = OFFICIAL_PLUGINS.map(({ id }) => `plugins/avenx-${id}`).sort();
assert.deepEqual(
  listed,
  PLUGIN_DIRS.filter((dir) => dir !== 'plugins/avenx-vite').sort(),
  'every official plugin except the Vite build plugin is in the table',
);

for (const plugin of OFFICIAL_PLUGINS) {
  const dir = `plugins/avenx-${plugin.id}`;
  const manifest = readJson(`${dir}/package.json`);
  assert.equal(plugin.packageName, manifest.name);
  assert.equal(findPlugin(plugin.id), plugin);
  assert.equal(findPlugin(plugin.packageName), plugin);

  // `avenx add` installs the plugin at the core's own version.
  assert.equal(manifest.version, core.version);
  assert.equal(satisfies(manifest.peerDependencies['avenx-core'], core.version), true);
  assert.ok(compareVersions(core.version, plugin.since) >= 0);

  const { wiring, problems } = readPluginManifest(manifest);
  assert.ok(wiring, `${dir}: ${problems}`);
  assert.equal(wiring.name, plugin.id);
  assert.equal(wiring.guide, plugin.guide);
  assert.ok(wiring.postInstall);
  assert.equal(versionMismatch(wiring, core.version), null);

  const entry = fs.readFileSync(path.join(rootDir, dir, 'src/index.js'), 'utf8');
  assert.match(entry, new RegExp(`\\b${wiring.exported}\\b`));
  assert.match(entry, new RegExp(`\\b${wiring.factory}\\b`));
  assert.ok(fs.readFileSync(path.join(rootDir, dir, 'scripts/build.js'), 'utf8').includes(wiring.globalName));
  for (const key of Object.keys(wiring.config)) assert.ok(CONFIG_SCHEMA.topLevel.includes(key), key);
  for (const specifier of wiring.sideEffectImports) {
    assert.ok(core.exports[specifier.replace('avenx-core', '.')], `${specifier} is exported`);
  }
}

const globals = fs
  .readFileSync(path.join(rootDir, 'plugins/avenx-i18n/src/plugin.js'), 'utf8')
  .match(/TEMPLATE_GLOBALS = (\[.*?\]);/s)[1];
const { wiring: i18n } = readPluginManifest(readJson('plugins/avenx-i18n/package.json'));
assert.deepEqual(i18n.config.templateGlobals, JSON.parse(globals.replace(/'/g, '"')));

assert.equal(parseVersion('latest'), null);
assert.equal(parseVersion('1.0.0 & calc'), null, 'nothing but a version reaches the command line');
assert.equal(parseVersion('1.2.3-rc.1+build').text, '1.2.3-rc.1');
const ordered = ['0.4.3', '1.0.0-alpha', '1.0.0-rc.1', '1.0.0-rc.2', '1.0.0-rc.10', '1.0.0', '1.0.1', '1.2.0', '2.0.0'];
for (let i = 1; i < ordered.length; i++) assert.ok(compareVersions(ordered[i - 1], ordered[i]) < 0, ordered[i]);
for (const [range, version, expected] of [
  ['^1.0.0-rc.1', '1.0.0-rc.1', true],
  ['^1.0.0-rc.1', '1.0.0-rc.2', true],
  ['^1.0.0-rc.2', '1.0.0-rc.1', false],
  ['^1.0.0-rc.1', '1.4.0', true],
  ['^1.0.0-rc.1', '1.4.0-rc.1', false],
  ['^1.0.0-rc.1', '2.0.0', false],
  ['^1.0.0', '2.0.0-rc.1', false],
  ['^0.4.1', '0.5.0', false],
  ['^0.4.1', '0.4.9', true],
  ['^0.0.3', '0.0.4', false],
  ['1.0.0', '1.0.1', false],
  ['^1.0.0 || ^2.0.0', '2.1.0', true],
  ['^1', '1.9.0', true],
  ['^1.2', '1.1.0', false],
  ['^0', '0.9.0', true],
  ['^0.0', '0.1.0', false],
  ['~1.2.3', '1.2.9', true],
  ['~1.2.3', '1.3.0', false],
  ['~1', '1.9.0', true],
  ['1.x', '1.9.0', true],
  ['1.2', '1.3.0', false],
  ['*', '3.0.0', true],
  ['', '3.0.0', true],
  ['*', '1.0.0-rc.1', false],
  ['>=1.0.0 <2', '1.5.0', true],
  ['>=1.0.0 <2', '2.0.0', false],
  ['>=1.0.0 <2', '2.0.0-rc.1', false],
  ['>= 1.0.0-rc.1', '1.0.0-rc.3', true],
  ['>=1.0.0-rc.1', '1.1.0-rc.1', false],
  ['>1.2', '1.2.9', false],
  ['>1.2', '1.3.0', true],
  ['<=1.2', '1.2.9', true],
  ['<1.2', '1.2.0', false],
  ['1.2 - 2.3', '2.3.9', true],
  ['1.2 - 2.3', '2.4.0', false],
  ['^1.0.0', '1.0.0-rc.1', false],
  ['^1.0.0-rc.1 || workspace:*', '1.0.0', true],
  ['^3.0.0 || workspace:*', '1.0.0', null],
  ['workspace:*', '1.0.0', null],
  ['latest', '1.0.0', null],
  ['^1.0.0'.padEnd(300), '1.0.0', null],
  [undefined, '1.0.0', null],
]) {
  assert.equal(satisfies(range, version), expected, `${range} and ${version}`);
}
assert.equal(isRange('^1.0.0 || >=2 <4'), true);
for (const text of ['workspace:*', 'latest', '^1.0.0 || next', '1.0.0; rm', null, {}]) assert.equal(isRange(text), false);

console.log('official plugin manifest tests passed!');
