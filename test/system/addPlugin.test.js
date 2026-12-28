// @avenx-serial

/**
 * @file addPlugin.test.js
 * @description `avenx add` from the command line, with a stand-in package manager.
 *
 * The stand-in is the only `npm`, `pnpm`, `yarn` and `bun` on the PATH, so nothing
 * here can reach the network. It records its arguments, copies the plugin from this
 * repository into node_modules and edits package.json and the lockfile, or fails
 * half way through the same work.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const bin = path.join(repoRoot, 'bin/avenx.js');
const coreVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;
const temp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-add-'));
const stubBin = path.join(temp, 'stub-bin');
const log = path.join(temp, 'installs.log');
after(() => fs.rmSync(temp, { recursive: true, force: true }));

const stub = `
import fs from 'node:fs';
import path from 'node:path';
const [name, ...args] = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify([name, ...args]) + '\\n');
const spec = args.at(-1);
const at = spec.lastIndexOf('@');
const [packageName, version] = [spec.slice(0, at), spec.slice(at + 1)];
const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'));
manifest.dependencies = { ...manifest.dependencies, [packageName]: '^' + version };
fs.writeFileSync('package.json', JSON.stringify(manifest));
fs.writeFileSync('package-lock.json', '{"changed":true}');
if (process.env.STUB_INSTALL === 'fail') process.exit(7);
if (process.env.STUB_INSTALL === 'missing') process.exit(0);
const target = path.join('node_modules', packageName);
const source = path.join(${JSON.stringify(repoRoot)}, 'plugins', packageName.replace('@avenx/', 'avenx-'));
fs.mkdirSync(target, { recursive: true });
fs.cpSync(path.join(source, 'src'), path.join(target, 'src'), { recursive: true });
const plugin = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
if (process.env.STUB_INSTALL === 'mismatch') plugin.peerDependencies['avenx-core'] = '^9.0.0';
fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify(plugin));
`;
fs.mkdirSync(stubBin);
fs.writeFileSync(path.join(stubBin, 'stub.mjs'), stub);
for (const name of ['npm', 'pnpm', 'yarn', 'bun']) {
  const script = path.join(stubBin, 'stub.mjs');
  fs.writeFileSync(path.join(stubBin, name), `#!/bin/sh\nexec "${process.execPath}" "${script}" ${name} "$@"\n`, {
    mode: 0o755,
  });
  fs.writeFileSync(path.join(stubBin, `${name}.cmd`), `@"${process.execPath}" "${script}" ${name} %*\r\n`);
}

/**
 * Runs the CLI with the stand-in package managers.
 * @param {string} cwd - Working directory.
 * @param {string[]} args - CLI arguments.
 * @param {string} [mode] - How the stand-in behaves.
 * @returns {{status: number, output: string}} The result.
 */
function run(cwd, args, mode = '') {
  const env = { ...process.env, NO_COLOR: '1', GIT_CEILING_DIRECTORIES: temp, STUB_INSTALL: mode };
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  env[pathKey] = stubBin;
  const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', env, timeout: 60000 });
  assert.ifError(result.error);
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/**
 * The package manager calls since the last time this was asked.
 * @returns {string[][]} Name and arguments of each call.
 */
function installs() {
  const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  fs.rmSync(log, { force: true });
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

let count = 0;
/**
 * Scaffolds a project with this repository's core installed.
 * @param {string} [version] - Pretend another core version is installed.
 * @returns {string} The project root.
 */
function project(version) {
  const root = path.join(temp, `app-${count++}`);
  fs.mkdirSync(root);
  assert.equal(run(root, ['init', '--yes']).status, 0);
  fs.mkdirSync(path.join(root, 'node_modules'));
  const core = path.join(root, 'node_modules/avenx-core');
  if (version) {
    fs.mkdirSync(core);
    fs.writeFileSync(path.join(core, 'package.json'), JSON.stringify({ name: 'avenx-core', version }));
  } else {
    fs.symlinkSync(repoRoot, core, 'junction');
  }
  return root;
}

/**
 * Reads every file of a project outside node_modules.
 * @param {string} root - The project root.
 * @returns {Record<string, string>} Path to contents.
 */
function files(root) {
  const result = {};
  for (const entry of fs.readdirSync(root, { withFileTypes: true, recursive: false })) {
    if (entry.name === 'node_modules') continue;
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      for (const [name, content] of Object.entries(files(target))) result[`${entry.name}/${name}`] = content;
    } else {
      result[entry.name] = fs.readFileSync(target, 'utf8');
    }
  }
  return result;
}

const read = (root, name) => fs.readFileSync(path.join(root, name), 'utf8');

const templates = {
  persistence: '<p>Hello</p>',
  charts: '<state sales="[{ month: \'Jan\', value: 1 }]" /><div><ChartLine title="Sales" :data="sales" x="month" y="value" /></div>',
  i18n: "<p>{{ t('home.title') }}</p>",
};
for (const [id, template] of Object.entries(templates)) {
  test(`adds ${id}, builds without warnings, and a second run changes nothing`, () => {
    const root = project();
    installs();
    const added = run(root, ['add', id]);
    assert.equal(added.status, 0, added.output);
    assert.deepEqual(installs(), [['npm', 'install', `@avenx/${id}@${coreVersion}`]]);
    assert.match(added.output, /Next:/);

    const wired = files(root);
    const again = run(root, ['add', id]);
    assert.equal(again.status, 0, again.output);
    assert.match(again.output, /already registered in src\/main\.app\.js. Nothing was changed/);
    assert.deepEqual(files(root), wired);
    assert.deepEqual(installs(), []);

    fs.writeFileSync(path.join(root, 'src/pages/home.page.js'), template);
    fs.appendFileSync(path.join(root, 'src/main.app.js'), "\napp.initRouter({ '/': 'Home' });\n");
    const built = run(root, ['build']);
    assert.equal(built.status, 0, built.output);
    // AVX_W01 is the size warning: charts and the string renderer pass 600 KB.
    assert.doesNotMatch(built.output, /AVX_(?!W01\b)/, 'the compiler was told what it needs');
  });
}

test('a failed install leaves the project as it was', () => {
  const root = project();
  fs.writeFileSync(path.join(root, 'package-lock.json'), '{"original":true}');
  const before = files(root);
  installs();
  const result = run(root, ['add', 'charts'], 'fail');
  assert.equal(result.status, 1, result.output);
  assert.equal(installs().length, 1);
  assert.match(result.output, /npm exited with code 7/);
  assert.match(result.output, /Put back as before the install: package\.json, package-lock\.json/);
  assert.deepEqual(files(root), before);

  fs.rmSync(path.join(root, 'package-lock.json'));
  assert.equal(run(root, ['add', 'charts'], 'fail').status, 1);
  assert.equal(fs.existsSync(path.join(root, 'package-lock.json')), false, 'a lockfile the install created is removed');
});

test('an install that does not deliver a matching plugin wires nothing', () => {
  for (const [mode, message] of [
    ['missing', /not in node_modules/],
    ['mismatch', /needs avenx-core \^9\.0\.0/],
  ]) {
    const root = project();
    const before = files(root);
    const result = run(root, ['add', 'i18n'], mode);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, message);
    assert.match(result.output, /package\.json and the lockfile keep what npm wrote/);
    for (const name of ['src/main.app.js', 'avenx.config.json']) assert.equal(read(root, name), before[name]);
  }
});

test('version mismatches are reported before anything changes', () => {
  installs();
  const old = project('0.4.3');
  const before = files(old);
  const tooOld = run(old, ['add', 'charts']);
  assert.equal(tooOld.status, 1);
  assert.match(tooOld.output, /Version mismatch: @avenx\/charts needs avenx-core 1\.0\.0-rc\.1 or later.*0\.4\.3/);
  assert.deepEqual(files(old), before);

  const root = project('2.0.0');
  const plugin = path.join(root, 'node_modules/@avenx/charts');
  fs.mkdirSync(plugin, { recursive: true });
  fs.writeFileSync(
    path.join(plugin, 'package.json'),
    JSON.stringify({ name: '@avenx/charts', version: '1.0.0', peerDependencies: { 'avenx-core': '^1.0.0' } }),
  );
  const manifest = JSON.parse(read(root, 'package.json'));
  manifest.dependencies['@avenx/charts'] = '^1.0.0';
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(manifest));
  const mismatch = run(root, ['add', 'charts']);
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.output, /@avenx\/charts 1\.0\.0 needs avenx-core \^1\.0\.0.*2\.0\.0/);
  assert.deepEqual(installs(), []);

  const missing = project();
  fs.rmSync(path.join(missing, 'node_modules'), { recursive: true });
  assert.match(run(missing, ['add', 'charts']).output, /avenx-core is not installed/);
});

test('--dry-run shows the changes, writes nothing and installs nothing', () => {
  const root = project();
  fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '');
  const before = files(root);
  installs();
  const result = run(root, ['add', 'i18n', '--dry-run']);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, new RegExp(`Would run: pnpm add @avenx/i18n@${coreVersion}`));
  assert.match(result.output, /Would update: src\/main\.app\.js[\s\S]*\+ app\.use\(avenxI18n, \{/);
  assert.match(result.output, /Would update: avenx\.config\.json[\s\S]*\+ templateGlobals: "t"/);
  assert.deepEqual(files(root), before);
  assert.deepEqual(installs(), []);

  fs.writeFileSync(path.join(root, 'yarn.lock'), '');
  const conflict = run(root, ['add', 'i18n']);
  assert.equal(conflict.status, 1);
  assert.match(conflict.output, /pnpm-lock\.yaml and yarn\.lock/);
  assert.deepEqual(installs(), []);
});

test('prints the snippet when main.app.js or the configuration cannot be edited', () => {
  const root = project();
  const main = "import { start } from './start.js';\n\nstart();\n";
  fs.writeFileSync(path.join(root, 'src/main.app.js'), main);
  fs.writeFileSync(path.join(root, 'avenx.config.json'), '{ "warnings": { "AVX_W46": "error" } }');
  const result = run(root, ['add', 'charts']);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /import \{ avenxCharts \} from '@avenx\/charts';/);
  assert.match(result.output, /import 'avenx-core\/runtime\/string-renderer';/);
  assert.match(result.output, /app\.use\(avenxCharts\);/);
  assert.match(result.output, /already sets warnings\.AVX_W46: "error"\. That was kept/);
  assert.equal(read(root, 'src/main.app.js'), main);

  const broken = project();
  fs.writeFileSync(path.join(broken, 'avenx.config.json'), '{ "srcDir": "src", }');
  const before = files(broken);
  installs();
  const invalid = run(broken, ['add', 'charts']);
  assert.equal(invalid.status, 1, invalid.output);
  assert.match(invalid.output, /avenx\.config\.json does not parse/);
  assert.match(invalid.output, /app\.use\(avenxCharts\);[\s\S]*"AVX_W46": "off"/);
  assert.equal(run(broken, ['add', '--list']).status, 0);
  assert.deepEqual(files(broken), before);
  assert.deepEqual(installs(), []);

  const vite = project();
  fs.rmSync(path.join(vite, 'avenx.config.json'));
  fs.writeFileSync(path.join(vite, 'vite.config.js'), '');
  assert.match(run(vite, ['add', 'i18n']).output, /vite\.config\.js and no avenx\.config\.json/);
  assert.equal(fs.existsSync(path.join(vite, 'avenx.config.json')), false);
});

test('an existing registration is reported with what it lacks, and left alone', () => {
  const root = project();
  fs.writeFileSync(
    path.join(root, 'src/plugins.js'),
    "import { avenxI18n } from '@avenx/i18n';\nexport const setup = (app) => app.use(avenxI18n, {});\n",
  );
  const before = files(root);
  installs();
  const result = run(root, ['add', 'i18n']);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /already registered in src\/plugins\.js/);
  assert.match(result.output, /setup is incomplete[\s\S]*templateGlobals/);
  assert.deepEqual(files(root), before);
  assert.deepEqual(installs(), []);
});

test('--list works outside a project, and mistakes exit 1', () => {
  const empty = path.join(temp, 'empty');
  fs.mkdirSync(empty);
  const list = run(empty, ['add', '--list']);
  assert.equal(list.status, 0, list.output);
  for (const id of Object.keys(templates))
    assert.match(list.output, new RegExp(`^ {2}${id} .*\\(@avenx/${id}\\)$`, 'm'));

  for (const [args, message] of [
    [[], /Name the plugin/],
    [['chart'], /Did you mean "avenx add charts"/],
    [['charts', 'i18n'], /one plugin at a time/],
    [['charts', '--save'], /Unknown option "--save"/],
    [['vite'], /vite\.config\.js/],
    [['charts; echo hi'], /not an official plugin/],
    [['charts'], /No package\.json/],
  ]) {
    const result = run(empty, ['add', ...args]);
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.output, message);
  }
  assert.deepEqual(fs.readdirSync(empty), []);
});
