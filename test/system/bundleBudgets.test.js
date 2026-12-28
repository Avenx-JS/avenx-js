/**
 * @file bundleBudgets.test.js
 * @description Size budgets through the real CLI: what fails a build, what only
 * reports, what is left in dist, and what `avenx stats` shows.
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
const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-budgets-'));
const dist = path.join(root, 'dist');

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
 * Writes the configuration, with the size warning of the runtime itself off.
 * @param {object} config - Options to add.
 */
function configure(config) {
  write('avenx.config.json', JSON.stringify({ bundleSizeWarningKb: 100000, ...config }));
}

/**
 * Runs the real CLI.
 * @param {string[]} args - Command and flags.
 * @returns {{status: number, stdout: string, output: string}} The result.
 */
function run(...args) {
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  return { status: result.status, stdout: result.stdout, output: result.stdout + result.stderr };
}

const size = (name) => fs.statSync(path.join(dist, name)).size;

try {
  write('package.json', '{ "name": "budget-fixture" }');
  write(
    'src/main.app.js',
    [
      "import { AvenxApp } from 'avenx-core/runtime';",
      "const app = new AvenxApp({ target: '#app' });",
      "app.initRouter({ '/': 'Home', '/dashboard': { page: 'Dashboard', layout: 'Shell' } });",
    ].join('\n'),
  );
  write('src/pages/home.page.js', '<h1>Home</h1>');
  write('src/pages/shell.page.js', '<main><slot /></main>');
  write('src/pages/dashboard.page.js', `<p @css card>${'Numbers. '.repeat(400)}</p>\n`);
  write('src/pages/dashboard.page.css', '<@css>\ncard { padding: 4px; color: teal; }\n</@css>\n');

  // --- no budgets, no change ------------------------------------------------
  configure({ codeSplitting: true });
  const plain = run('build');
  assert.equal(plain.status, 0, plain.output);
  assert.doesNotMatch(plain.output, /size budget|AVX_W94/i);
  const plainStats = JSON.parse(run('stats', '--json').stdout);
  assert.deepEqual(Object.keys(plainStats), ['summary', 'items', 'bundle']);
  assert.equal(Object.hasOwn(plainStats.bundle, 'budgetInputs'), false);

  // --- budgets added after the build ------------------------------------------
  configure({ codeSplitting: true, budgets: { total: '100mb' } });
  assert.match(run('stats').output, /Size Budgets[\s\S]*Run avenx build --prod first/);

  // --- within budget: every page is charged for what it loads -------------------
  configure({
    codeSplitting: true,
    budgets: { total: '100mb', css: '1mb', pages: { home: '50mb', Dashboard: '50mb' } },
  });
  const within = run('build');
  assert.equal(within.status, 0, within.output);
  assert.doesNotMatch(within.output, /AVX_W94/);
  assert.match(
    within.output,
    /Size budgets \(raw\):\ntotal: [\d.]+ KB of 102400\.00 KB .* KB left \([\d.]+ KB gzipped\)/,
  );
  const { budgets } = JSON.parse(run('stats', '--json').stdout);
  const shared = size('bundle.js') + size('bundle.css');
  const chunk = (name) => size(`pages/${name}.page.js`);
  assert.deepEqual(
    budgets.results.map(({ name, bytes }) => [name, bytes]),
    [
      ['total', shared + chunk('home') + chunk('dashboard') + chunk('shell')],
      ['css', size('bundle.css')],
      ['pages.home', shared + chunk('home')],
      ['pages.Dashboard', shared + chunk('dashboard') + chunk('shell')],
    ],
  );
  assert.match(run('stats').output, /pages\.home: [\d.]+ KB of 51200\.00 KB/);

  // --- over budget: fails, names everything, and leaves dist alone ---------------
  const before = fs.readFileSync(path.join(dist, 'bundle.stats.json'), 'utf8');
  const limit = Math.floor((shared + chunk('home')) / 1024) + 1;
  const strict = { css: '1b', pages: { home: `${limit}kb`, dashboard: `${limit}kb`, dashbord: '1kb' } };
  configure({ codeSplitting: true, budgets: strict });
  write('src/pages/extra.page.js', '<h1>Extra</h1>');
  const over = run('build');
  assert.notEqual(over.status, 0, 'an exceeded budget fails a production build');
  assert.match(over.output, /AVX_W94[^\n]*budgets\.pages\.dashbord names no page[^\n]*Did you mean "Dashboard"/);
  assert.match(
    over.output,
    /budgets\.css is exceeded: [\d.]+ KB raw, [\d.]+ KB gzipped, [\d.]+ KB over the 1 byte limit/,
  );
  assert.match(over.output, /budgets\.pages\.dashboard is exceeded/, 'all exceeded budgets are reported at once');
  assert.doesNotMatch(over.output, /budgets\.pages\.home is exceeded/);
  assert.match(over.output, /avenx-core runtime/);
  assert.match(over.output, /KB {2}pages\/dashboard\.page\.js/);
  assert.match(over.output, /src\/pages\/dashboard\.page\.css/, 'CSS is attributed to its stylesheet');
  assert.equal(fs.readFileSync(path.join(dist, 'bundle.stats.json'), 'utf8'), before, 'dist keeps the last good build');
  assert.equal(fs.existsSync(path.join(dist, 'pages/extra.page.js')), false);
  assert.deepEqual(
    fs.readdirSync(dist).filter((name) => name.includes('staging')),
    [],
  );
  fs.rmSync(path.join(root, 'src/pages/extra.page.js'));

  // --- severity --------------------------------------------------------------
  configure({ codeSplitting: true, budgets: strict, warnings: { AVX_W94: 'warn' } });
  const demoted = run('build');
  assert.equal(demoted.status, 0, demoted.output);
  assert.match(demoted.output, /AVX_W94[^\n]*budgets\.css is exceeded/);

  configure({ codeSplitting: true, budgets: strict, warnings: { AVX_W94: 'off' } });
  const off = run('build');
  assert.equal(off.status, 0, off.output);
  assert.doesNotMatch(off.output, /AVX_W94/);
  assert.match(off.output, /css: .* over by/, 'the measurements stay in the build output');

  const early = { css: '1mb', warnAtPercent: 0.001 };
  configure({ budgets: early });
  const near = run('build');
  assert.equal(near.status, 0, near.output);
  assert.match(near.output, /AVX_W94[^\n]*budgets\.css is at/);
  configure({ budgets: early, warnings: { AVX_W94: 'error' } });
  assert.notEqual(run('build').status, 0, '"error" fails at the early threshold too');

  // --- development, watch and the dev server never fail --------------------------
  configure({ budgets: { ...strict, total: '1kb' }, warnings: { AVX_W94: 'error' } });
  const dev = run('build', '--dev');
  assert.equal(dev.status, 0, dev.output);
  assert.match(dev.output, /not enforced in a development build[^\n]*\ntotal: [^\n]* over by/);
  assert.doesNotMatch(dev.output, /is exceeded/);
  assert.match(dev.output, /budgets\.pages\.dashbord names no page/);

  // `avenx serve` and `avenx watch` build through this pass, --prod included.
  const pass = runBuildPass({ baseDir: root, config: { ...loadConfig(root), rootDir: root } }, { watch: true });
  assert.equal(pass.ok, true, String(pass.error));
  const reported = pass.diagnostics.filter((entry) => entry.code === 'AVX_W94');
  assert.equal(reported.length, 5, 'one unknown page and four exceeded budgets');
  assert.ok(reported.every((entry) => entry.severity === 'warning'));

  // --- an invalid value stops every command at load ------------------------------
  configure({ budgets: { pages: { home: '80' } } });
  const invalid = run('build');
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.output, /budgets\.pages\.home must be a positive size with a unit .* not "80"/);

  console.log('✅ Bundle budget build tests passed!');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
