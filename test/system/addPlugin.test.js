// @avenx-serial

/**
 * @file addPlugin.test.js
 * @description `avenx add` from the command line, with a stand-in package manager.
 *
 * The stand-in is the only `npm`, `pnpm`, `yarn` and `bun` on the PATH, so nothing
 * here can reach the network. `npm view` answers from the plugins of this repository
 * and from a folder of made-up packages. An install records its arguments, copies the
 * plugin into node_modules and edits package.json and the lockfile, or fails half way
 * through the same work.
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
const viewLog = path.join(temp, 'views.log');
const registry = path.join(temp, 'registry');
after(() => fs.rmSync(temp, { recursive: true, force: true }));

const stub = `
import fs from 'node:fs';
import path from 'node:path';
const [name, ...args] = process.argv.slice(2);
const viewing = args[0] === 'view';
fs.appendFileSync(viewing ? ${JSON.stringify(viewLog)} : ${JSON.stringify(log)}, JSON.stringify([name, ...args]) + '\\n');
const spec = viewing ? args[1] : args.at(-1);
const at = spec.lastIndexOf('@');
const [packageName, version] = [spec.slice(0, at), spec.slice(at + 1)];
const official = packageName.startsWith('@avenx/');
const source = official
  ? path.join(${JSON.stringify(repoRoot)}, 'plugins', packageName.replace('@avenx/', 'avenx-'))
  : path.join(${JSON.stringify(registry)}, packageName);
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
if (viewing) {
  const answer = (value, code) => {
    fs.writeSync(1, JSON.stringify(value));
    process.exit(code);
  };
  if (process.env.STUB_INSTALL === 'offline') process.exit(1);
  // What the registry says can differ from what the package holds.
  const listed = ['view.json', 'package.json'].map((file) => path.join(source, file)).find((file) => fs.existsSync(file));
  if (!listed || (version !== 'latest' && version !== read(listed).version)) {
    answer({ error: { code: 'E404', summary: 'Not Found \\u001b[31m' + spec } }, 1);
  }
  const plugin = read(listed);
  if (process.env.STUB_INSTALL === 'no-manifest') delete plugin.avenx;
  const fields = args.slice(2, -1).filter((field) => plugin[field] !== undefined);
  answer(Object.fromEntries(fields.map((field) => [field, plugin[field]])), 0);
}
const manifest = read('package.json');
manifest.dependencies = { ...manifest.dependencies, [packageName]: '^' + version };
fs.writeFileSync('package.json', JSON.stringify(manifest));
fs.writeFileSync('package-lock.json', '{"changed":true}');
if (process.env.STUB_INSTALL === 'fail') process.exit(7);
if (process.env.STUB_INSTALL === 'missing') process.exit(0);
const target = path.join('node_modules', packageName);
fs.mkdirSync(target, { recursive: true });
fs.cpSync(path.join(source, 'src'), path.join(target, 'src'), { recursive: true });
const plugin = read(path.join(source, 'package.json'));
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
 * @param {string} [input] - Typed answers. Any makes the CLI ask as on a terminal.
 * @returns {{status: number, output: string}} The result.
 */
function run(cwd, args, mode = '', input = '') {
  const env = { ...process.env, NO_COLOR: '1', GIT_CEILING_DIRECTORIES: temp, STUB_INSTALL: mode };
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  env[pathKey] = stubBin;
  if (input) env.AVENX_FORCE_INTERACTIVE = 'true';
  const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', env, input, timeout: 60000 });
  assert.ifError(result.error);
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/**
 * The package manager calls since the last time this was asked.
 * @returns {string[][]} Name and arguments of each call.
 */
function installs() {
  return calls(log);
}

/**
 * Reads and empties a log of the stand-in.
 * @param {string} file - The log.
 * @returns {string[][]} Name and arguments of each call.
 */
function calls(file) {
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  fs.rmSync(file, { force: true });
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

const published = (id) => JSON.parse(read(repoRoot, `plugins/avenx-${id}/package.json`));
const read = (root, name) => fs.readFileSync(path.join(root, name), 'utf8');

const templates = {
  persistence: '<p>Hello</p>',
  charts:
    '<state sales="[{ month: \'Jan\', value: 1 }]" /><div><ChartLine title="Sales" :data="sales" x="month" y="value" /></div>',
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

test('an install that does not deliver the plugin that was shown wires nothing', () => {
  const root = project();
  const before = files(root);
  const missing = run(root, ['add', 'i18n'], 'missing');
  assert.equal(missing.status, 1, missing.output);
  assert.match(missing.output, /not in node_modules/);
  assert.match(missing.output, /package\.json and the lockfile keep what npm wrote/);
  for (const name of ['src/main.app.js', 'avenx.config.json']) assert.equal(read(root, name), before[name]);

  const other = project();
  const unchanged = files(other);
  const mismatch = run(other, ['add', 'i18n'], 'mismatch');
  assert.equal(mismatch.status, 1, mismatch.output);
  assert.match(mismatch.output, /needs avenx-core \^9\.0\.0/);
  assert.match(mismatch.output, /Put back as before the install: package\.json, package-lock\.json/);
  assert.deepEqual(files(other), unchanged);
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
    JSON.stringify({ ...published('charts'), version: '1.0.0', peerDependencies: { 'avenx-core': '^1.0.0' } }),
  );
  const plain = run(root, ['add', 'charts']);
  assert.equal(plain.status, 1);
  assert.match(plain.output, /charts@2\.0\.0 could not be looked up/, 'not declared, so it would be installed');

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
  assert.match(result.output, /Would update: src\/main\.app\.js[\s\S]*^\+app\.use\(avenxI18n, \{$/m);
  assert.match(result.output, /Would update: avenx\.config\.json[\s\S]*^\+ {2}"templateGlobals": \["t"/m);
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
    [['charts; echo hi'], /neither an official plugin nor the name of an npm package/],
    [['charts'], /No package\.json/],
  ]) {
    const result = run(empty, ['add', ...args]);
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.output, message);
  }
  assert.deepEqual(fs.readdirSync(empty), []);
});

const toast = {
  name: 'toast',
  import: { from: 'avenx-toast', named: 'toast' },
  register: 'toast({"position": "top"})',
  config: { templateGlobals: ['$notify'], warnings: { AVX_W46: 'off' } },
  postInstall: 'Call $notify("Saved") in a template.',
};
const peerDependencies = { 'avenx-core': `^${coreVersion}` };

/**
 * Publishes a made-up package to the stand-in's registry. Its code and its install
 * script leave a file behind when anything runs them.
 * @param {string} name - The package name.
 * @param {object} manifest - Fields of its package.json.
 * @param {object} [view] - Fields the registry shows instead.
 * @returns {string} The file that must not appear.
 */
function publish(name, manifest, view) {
  const directory = path.join(registry, name);
  const ran = path.join(directory, 'ran');
  const pkg = { name, version: '1.2.0', type: 'module', main: './src/index.js', peerDependencies, ...manifest };
  fs.mkdirSync(path.join(directory, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'src/index.js'),
    `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(ran)}, '');\nexport const toast = () => ({ install() {} });\n`,
  );
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify(pkg));
  if (view) fs.writeFileSync(path.join(directory, 'view.json'), JSON.stringify({ ...pkg, ...view }));
  return ran;
}

test('adds a third-party plugin from its manifest, running none of its code', () => {
  const ran = publish('avenx-toast', { avenx: { plugin: toast }, scripts: { postinstall: 'node src/index.js' } });
  const root = project();
  const before = files(root);
  installs();
  calls(viewLog);

  const dry = run(root, ['add', 'avenx-toast', '--dry-run']);
  assert.equal(dry.status, 0, dry.output);
  assert.match(dry.output, /Would run: npm install --ignore-scripts avenx-toast@1\.2\.0/);
  assert.match(dry.output, /install scripts \(postinstall\)\. They will not be run/);
  assert.match(dry.output, /^\+import \{ toast \} from 'avenx-toast';$/m);
  assert.match(dry.output, /^\+app\.use\(toast\(\{ position: 'top' \}\)\);$/m);
  assert.deepEqual(files(root), before);
  assert.equal(fs.existsSync(path.join(root, 'node_modules/avenx-toast')), false);
  assert.deepEqual(installs(), []);
  assert.deepEqual(
    calls(viewLog).map((call) => call.slice(0, 3)),
    [['npm', 'view', 'avenx-toast@latest']],
  );

  const added = run(root, ['add', 'avenx-toast']);
  assert.equal(added.status, 0, added.output);
  assert.deepEqual(installs(), [['npm', 'install', '--ignore-scripts', 'avenx-toast@1.2.0']]);
  assert.ok(
    added.output.indexOf('avenx-toast 1.2.0 will be added') < added.output.indexOf('installed'),
    'the summary comes first',
  );
  assert.match(added.output, /Next: Call \$notify\("Saved"\) in a template\./);
  assert.match(read(root, 'src/main.app.js'), /^app\.use\(toast\(\{ position: 'top' \}\)\);$/m);
  const config = JSON.parse(read(root, 'avenx.config.json'));
  assert.deepEqual(config.templateGlobals, ['$notify']);
  assert.deepEqual(config.warnings, { AVX_W46: 'off' });
  assert.equal(fs.existsSync(ran), false, 'nothing of the package was run');

  const wired = files(root);
  calls(viewLog);
  const again = run(root, ['add', 'avenx-toast'], 'offline');
  assert.equal(again.status, 0, again.output);
  assert.match(again.output, /already registered/);
  assert.deepEqual(files(root), wired);
  assert.deepEqual([...installs(), ...calls(viewLog)], [], 'an installed plugin needs no registry');

  // A second plugin that touches the same sections.
  assert.equal(run(root, ['add', 'i18n']).status, 0);
  const charts = run(root, ['add', 'charts']);
  assert.equal(charts.status, 0, charts.output);
  const merged = JSON.parse(read(root, 'avenx.config.json'));
  assert.deepEqual(merged.templateGlobals, ['$notify', 't', 'tHtml', 'n', 'd', 'rel', 'locale', '$i18n']);
  assert.deepEqual(merged.warnings, { AVX_W46: 'off' });
});

test('asks before adding a third-party plugin', () => {
  publish('avenx-ask', { avenx: { plugin: { ...toast, import: { from: 'avenx-ask', named: 'toast' } } } });
  const root = project();
  const before = files(root);
  installs();
  const declined = run(root, ['add', 'avenx-ask'], '', 'n\n');
  assert.equal(declined.status, 1, declined.output);
  assert.match(declined.output, /Update: src\/main\.app\.js[\s\S]*not an official plugin[\s\S]*cancelled/);
  assert.deepEqual(files(root), before);
  assert.deepEqual(installs(), []);

  const unasked = run(root, ['add', 'avenx-ask', '--yes'], '', 'n\n');
  assert.equal(unasked.status, 0, unasked.output);
  assert.doesNotMatch(unasked.output, /proceed\?/);
  assert.equal(run(project(), ['add', 'avenx-ask'], '', 'y\n').status, 0);
  assert.doesNotMatch(run(project(), ['add', 'charts'], '', 'n\n').output, /not an official plugin/);
});

test('refuses a third-party plugin that cannot be wired, before anything changes', () => {
  publish('no-manifest', {});
  publish('bad-manifest', {
    avenx: { plugin: { ...toast, register: 'toast(); evil()', postInstall: '\u001b[2J' } },
  });
  publish('needs-later', {
    avenx: {
      plugin: { ...toast, import: { from: 'needs-later', named: 'toast' }, peerRange: { 'avenx-core': '^9.0.0' } },
    },
  });
  const root = project();
  const before = files(root);
  installs();
  for (const [name, message, mode] of [
    ['no-manifest', /no-manifest 1\.2\.0 has no "avenx\.plugin" manifest/],
    ['bad-manifest', /import\.from must be[\s\S]*register must be "toast"[\s\S]*postInstall must be/],
    ['needs-later', /needs-later 1\.2\.0 needs avenx-core \^9\.0\.0/],
    ['no-such-package', /could not be looked up: npm says: Not Found \\u001b\[31mno-such-package@latest/],
    ['avenx-toast@9.9.9', /avenx-toast@9\.9\.9 could not be looked up/],
    ['avenx-toast', /npm exited with code 1/, 'offline'],
    ['avenx-toast@>=1', /neither an exact version nor a tag/],
    ['--registry=https://evil.example', /Unknown option/],
    ['../avenx-toast', /neither an official plugin nor/],
    ['a&calc', /neither an official plugin nor/],
    [
      'charts',
      /charts .* has no "avenx\.plugin" manifest[\s\S]*published before[\s\S]*guides\/charts\/#installation/,
      'no-manifest',
    ],
  ]) {
    for (const flags of [[], ['--dry-run']]) {
      const result = run(root, ['add', name, ...flags], mode);
      assert.equal(result.status, 1, `${name}: ${result.output}`);
      assert.match(result.output, message);
      assert.ok(!result.output.includes('\u001b'), 'no escape sequence of the package reaches the terminal');
      assert.doesNotMatch(result.output, /\n\s+at /, 'no stack trace');
    }
  }
  assert.deepEqual(files(root), before);
  assert.deepEqual(installs(), []);
});

test('a package that differs from what the registry showed is not wired', () => {
  const own = { ...toast, import: { from: 'avenx-switch', named: 'toast' } };
  publish(
    'avenx-switch',
    { avenx: { plugin: { ...own, register: 'toast({"position": "elsewhere"})' } } },
    { avenx: { plugin: own } },
  );
  const root = project();
  const before = files(root);
  const result = run(root, ['add', 'avenx-switch']);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /another manifest than the registry showed/);
  assert.deepEqual(files(root), before);
});
