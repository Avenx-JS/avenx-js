/**
 * @file growthBudgets.test.js
 * @description Growth budgets through the real CLI: saving a baseline, failing
 * a build that grew, and accepting the increase.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import loadConfig from '../../lib/config.js';
import { runBuildPass } from '../../bin/commands/build.js';

const bin = fileURLToPath(new URL('../../bin/avenx.js', import.meta.url));
const temporary = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-growth-build-'));
const root = path.join(temporary, 'app');
const baselineFile = path.join(root, '.avenx/size-baseline.json');

/**
 * Writes one project file.
 * @param {string} name - Relative path.
 * @param {string} contents - File contents.
 */
function write(name, contents) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

/**
 * Writes the configuration of a split build.
 * @param {object} budgets - The `budgets` section.
 * @param {object} [config] - Other options.
 */
function configure(budgets, config = {}) {
  write('avenx.config.json', JSON.stringify({ bundleSizeWarningKb: 100000, codeSplitting: true, budgets, ...config }));
}

/**
 * Runs the real CLI.
 * @param {string[]} args - Command and flags.
 * @returns {{status: number, output: string}} The result.
 */
function run(...args) {
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  return { status: result.status, stdout: result.stdout, output: result.stdout + result.stderr };
}

/**
 * Runs the CLI and requires it to succeed.
 * @param {string[]} args - Command and flags.
 * @returns {string} Everything it printed.
 */
function pass(...args) {
  const { status, output } = run(...args);
  assert.equal(status, 0, output);
  return output;
}

const readBaseline = () => fs.readFileSync(baselineFile, 'utf8');
const home = (words) => write('src/pages/home.page.js', `<h1>Home</h1><p>${'Words. '.repeat(words)}</p>`);

try {
  write('package.json', '{ "name": "growth-fixture" }');
  write(
    'src/main.app.js',
    [
      "import { AvenxApp } from 'avenx-core/runtime';",
      "const app = new AvenxApp({ target: '#app' });",
      "app.initRouter({ '/': 'Home', '/about': 'About' });",
    ].join('\n'),
  );
  home(1);
  write('src/pages/about.page.js', '<h1>About</h1>');
  const budgets = {
    total: { max: '100mb', growth: '50%' },
    pages: { home: { growth: '1kb' }, about: { growth: '1kb' } },
  };
  configure(budgets);

  // --- the first build has nothing to compare with, and writes nothing ------------
  const first = pass('build');
  assert.match(first, /Size growth \(raw, against \.avenx\/size-baseline\.json\):\nThere is no size baseline/);
  assert.doesNotMatch(first, /AVX_W94/);
  assert.equal(fs.existsSync(baselineFile), false, 'a build never writes the baseline');

  // --- the file is the same wherever and whenever it is written -----------------
  write('dist/pages/stale.page.js', 'left behind by an earlier build');
  assert.match(pass('stats', '--save'), /Saved 4 assets of a production build/);
  const saved = readBaseline();
  const baseline = JSON.parse(saved);
  assert.deepEqual(Object.keys(baseline), ['version', 'mode', 'total', 'assets', 'pages']);
  assert.equal(baseline.mode, 'production');
  assert.deepEqual(Object.keys(baseline.assets), [
    'bundle.css',
    'bundle.js',
    'pages/about.page.js',
    'pages/home.page.js',
  ]);
  assert.deepEqual(baseline.pages, {
    About: ['bundle.js', 'bundle.css', 'pages/about.page.js'],
    Home: ['bundle.js', 'bundle.css', 'pages/home.page.js'],
  });
  assert.equal(saved.includes(path.basename(temporary)), false, 'no machine path is recorded');
  assert.ok(saved.includes('\n  "mode": "production",\n') && saved.endsWith('}\n'), 'one value a line');
  pass('build');
  pass('stats', '--save');
  assert.equal(readBaseline(), saved, 'saving the same build again changes nothing');

  // --- the same file serves --compare ---------------------------------------------
  const same = JSON.parse(run('stats', '--compare', '--max-increase', '0%', '--json').stdout);
  assert.equal(same.exceeded, false);
  assert.equal(same.assets.length, 4, 'the stale chunk is left out on both sides');

  // --- growth past the budget fails, names the page, and leaves dist alone ----------
  home(400);
  const chunk = path.join(root, 'dist/pages/home.page.js');
  const before = fs.readFileSync(chunk, 'utf8');
  const grown = run('build');
  assert.notEqual(grown.status, 0, 'a page that grew too much fails a production build');
  assert.match(
    grown.output,
    /AVX_W94[^\n]*budgets\.pages\.home grew too much: [\d.]+ KB in the baseline, [\d.]+ KB now, \+2\.\d+ KB \(\+0\.\d%\), over the growth budget of 1\.00 KB/,
  );
  assert.match(grown.output, /\+2\.\d+ KB {2}pages\/home\.page\.js/);
  assert.doesNotMatch(grown.output, /pages\.about grew/);
  assert.equal(fs.readFileSync(chunk, 'utf8'), before);
  assert.equal(readBaseline(), saved);

  // --- the same severity setting as the limits ----------------------------------------
  configure(budgets, { warnings: { AVX_W94: 'warn' } });
  assert.match(pass('build'), /AVX_W94[^\n]*budgets\.pages\.home grew too much/);
  configure(budgets, { warnings: { AVX_W94: 'off' } });
  const off = pass('build');
  assert.doesNotMatch(off, /AVX_W94/);
  assert.match(off, /pages\.home: [\d.]+ KB -> [\d.]+ KB, \+2\.\d+ KB/, 'the measurements stay in the build output');
  configure(budgets);
  assert.match(pass('stats'), /Size Growth \(raw, against [^\n]*\n[\s\S]*pages\.home: [\d.]+ KB -> /);

  // --- development builds and watch sessions keep running ---------------------------
  const dev = pass('build', '--dev');
  assert.match(dev, /Growth budgets are only checked in a production build/);
  assert.doesNotMatch(dev, /AVX_W94/);
  const devBuild = run('stats', '--compare');
  assert.notEqual(devBuild.status, 0);
  assert.match(devBuild.output, /saved from a production build and the current build is a development build/);
  const watched = runBuildPass({ baseDir: root, config: { ...loadConfig(root), rootDir: root } }, { watch: true });
  assert.equal(watched.ok, true, String(watched.error));
  const reported = watched.diagnostics.filter((entry) => entry.code === 'AVX_W94');
  assert.deepEqual(
    reported.map((entry) => entry.severity),
    ['warning'],
  );

  // --- one command accepts the increase, also from a build that cannot pass -----------
  for (const args of [['--build'], ['--compare', '--build'], ['--save', '--build', '--json']]) {
    assert.notEqual(run('stats', ...args).status, 0, args.join(' '));
  }
  configure({ ...budgets, total: { max: '1kb' } });
  assert.match(run('stats', '--save', '--build').output, /budgets\.total is exceeded/);
  assert.equal(readBaseline(), saved, 'accepting growth does not lift a size limit');
  configure(budgets);
  assert.match(pass('stats', '--save', '--build'), /Saved 4 assets of a production build/);
  const diff = JSON.parse(readBaseline());
  assert.ok(diff.assets['pages/home.page.js'].raw > baseline.assets['pages/home.page.js'].raw);
  assert.deepEqual(diff.assets['pages/about.page.js'], baseline.assets['pages/about.page.js']);
  assert.doesNotMatch(pass('build'), /AVX_W94/);

  // --- code that several pages load is one finding -----------------------------------
  write('src/components/notice.component.js', '<p>Shared words.</p>');
  write(
    'src/main.app.js',
    [
      "import { AvenxApp } from 'avenx-core/runtime';",
      "import Notice from './components/notice.component.js';",
      "const app = new AvenxApp({ target: '#app' });",
      "app.register('Notice', Notice);",
      "app.initRouter({ '/': 'Home', '/about': 'About' });",
    ].join('\n'),
  );
  home(1);
  pass('stats', '--save', '--build');
  write('src/components/notice.component.js', `<p>${'Shared words. '.repeat(600)}</p>`);
  const shared = run('build');
  assert.notEqual(shared.status, 0, shared.output);
  assert.match(
    shared.output,
    /code shared between pages grew too much for budgets\.pages\.home, budgets\.pages\.about\./,
  );
  assert.match(shared.output, /Changed shared files \(raw\):\n +\+[\d.]+ KB {2}bundle\.js/);
  assert.doesNotMatch(shared.output, /budgets\.pages\.\w+ grew too much/);

  // --- a new page passes, a damaged baseline does not ----------------------------------
  pass('stats', '--save', '--build');
  write('src/pages/extra.page.js', '<h1>Extra</h1>');
  configure({ pages: { extra: { growth: '0%' } } });
  assert.match(pass('build'), /pages\.extra: [\d.]+ KB, new since the baseline/);
  write('.avenx/size-baseline.json', '<<<<<<< HEAD\n');
  const damaged = run('build');
  assert.notEqual(damaged.status, 0);
  assert.match(damaged.output, /AVX_W94[^\n]*\.avenx\/size-baseline\.json cannot be used[^\n]*not valid JSON/);
  pass('build', '--dev');

  // --- a development baseline is refused, and a build is needed to save one ----------------
  pass('stats', '--save');
  assert.match(run('build').output, /saved from a development build and cannot be compared with a production build/);
  fs.rmSync(path.join(root, 'dist/bundle.stats.json'));
  const unrecorded = run('stats', '--save');
  assert.notEqual(unrecorded.status, 0);
  assert.match(unrecorded.output, /avenx stats --save --build to build and save in one step/);

  // --- a configured path is the default everywhere, also outside the project ----------------
  configure({ total: { growth: '0%' }, baseline: '../shared/sizes/app.json' });
  pass('stats', '--save', '--build');
  assert.ok(fs.existsSync(path.join(temporary, 'shared/sizes/app.json')));
  assert.match(pass('build'), /against \.\.\/shared\/sizes\/app\.json\):\ntotal: ([\d.]+ KB) -> \1, \+0\.00 KB/);
  pass('stats', '--compare', '--max-increase', '0%');

  console.log('✅ Growth budget build tests passed!');
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
