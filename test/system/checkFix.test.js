/**
 * @file checkFix.test.js
 * @description `avenx check --fix` on disk (issue #2595): what is written, what
 * is refused, how it combines with the other flags and with git, and the exit
 * codes.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unifiedDiff, writeFix } from '../../bin/commands/checkFix.js';

const cli = fileURLToPath(new URL('../../bin/avenx.js', import.meta.url));
const tmp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-check-fix-'));

/** Without the variables git sets for a hook, so the outer repository is never touched. */
const ENV = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_AUTHOR_NAME: 'Avenx Test',
  GIT_AUTHOR_EMAIL: 'avenx@example.com',
  GIT_COMMITTER_NAME: 'Avenx Test',
  GIT_COMMITTER_EMAIL: 'avenx@example.com',
  GIT_CEILING_DIRECTORIES: tmp,
  NO_COLOR: '1',
};

const REDUNDANT = '<div static>\n  <p static>a</p>\n</div>\n';
const REDUNDANT_FIXED = '<div static>\n  <p>a</p>\n</div>\n';
const TIMING = '\uFEFF<@suspense delay="200ms">\r\n\t<p>b</p>\r\n</@suspense>';
const TIMING_FIXED = TIMING.replace('200ms', '200');
const DEFER = '<@defer when="idle; idle"><p>c</p></@defer>\n';
const DEFER_FIXED = '<@defer when="idle"><p>c</p></@defer>\n';

/**
 * Runs git in a project.
 * @param {string} cwd - Project root.
 * @param {...string} args - Git arguments.
 * @returns {string} Standard output.
 */
const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd,
    env: ENV,
    encoding: 'utf8',
    stdio: 'pipe',
  });

/**
 * Runs `avenx check` in a project.
 * @param {string} cwd - Project root.
 * @param {...string} args - Arguments after `check`.
 * @returns {{status: number|null, stdout: string, stderr: string, output: string}} The outcome.
 */
function check(cwd, ...args) {
  const res = spawnSync(process.execPath, [cli, 'check', ...args], {
    cwd,
    env: ENV,
    encoding: 'utf8',
    timeout: 60_000,
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, output: res.stdout + res.stderr };
}

let projects = 0;
/**
 * Creates a project of components.
 * @param {Object<string, string>} components - Source by component name.
 * @param {object} [config] - Extra configuration.
 * @returns {{dir: string, file: function(string): string, read: function(string): string}} The project.
 */
function project(components, config = {}) {
  const dir = path.join(tmp, `project-${++projects}`);
  const file = (name) => path.join(dir, `src/components/${name}/${name}.component.js`);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fix-fixture', type: 'module' }));
  fs.writeFileSync(path.join(dir, 'avenx.config.json'), JSON.stringify({ srcDir: 'src', ...config }));
  fs.writeFileSync(
    path.join(dir, 'src/main.app.js'),
    "import { AvenxApp } from 'avenx-core';\nconst app = new AvenxApp();\n",
  );
  for (const [name, source] of Object.entries(components)) {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), source);
  }
  return { dir, file, read: (name) => fs.readFileSync(file(name), 'utf8') };
}

/**
 * Commits everything in a project.
 * @param {string} dir - Project root.
 */
function commitAll(dir) {
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'initial');
}

console.log('🧪 Testing avenx check --fix...');

try {
  // --- dry run, then the real thing, then nothing left to do ----------------
  {
    const { dir, file, read } = project({ alpha: REDUNDANT, beta: TIMING, gamma: DEFER });
    commitAll(dir);
    fs.chmodSync(file('alpha'), 0o755);
    const mode = fs.statSync(file('alpha')).mode;
    const dry = check(dir, '--fix', '--dry-run');
    assert.equal(dry.status, 0, dry.output);
    assert.ok(dry.stdout.includes('-  <p static>a</p>\n+  <p>a</p>\n'), dry.stdout);
    assert.match(dry.stdout, /Would fix 3 problem\(s\) in 3 file\(s\)/);
    assert.deepEqual(
      [read('alpha'), read('beta'), read('gamma')],
      [REDUNDANT, TIMING, DEFER],
      'a dry run writes nothing',
    );

    const { fix } = JSON.parse(check(dir, '--fix', '--dry-run', '--json').stdout);
    execFileSync('git', ['apply', '--check', '-'], { cwd: dir, env: ENV, input: fix.diff });
    assert.ok(dry.stdout.startsWith(fix.diff), 'the printed diff is the one in the JSON');

    const run = check(dir, '--fix', '--max-warnings', '0');
    assert.equal(run.status, 0, `everything was fixed, so nothing is left to fail on:\n${run.output}`);
    assert.match(run.stdout, /Fixed 3 problem\(s\) in 3 file\(s\)/);
    assert.match(run.stdout, /src\/components\/alpha\/alpha\.component\.js:2:6 {2}AVX_W34/);
    assert.deepEqual([read('alpha'), read('beta'), read('gamma')], [REDUNDANT_FIXED, TIMING_FIXED, DEFER_FIXED]);
    assert.equal(fs.statSync(file('alpha')).mode, mode, 'the file mode is kept');
    assert.deepEqual(fs.readdirSync(path.dirname(file('alpha'))), ['alpha.component.js'], 'no temporary file is left');

    const { mtimeMs } = fs.statSync(file('alpha'));
    const again = check(dir, '--fix', '--json');
    assert.deepEqual(JSON.parse(again.stdout).fix, { dryRun: false, applied: [], notFixed: [], restaged: [] });
    assert.equal(fs.statSync(file('alpha')).mtimeMs, mtimeMs, 'a second run writes nothing');
    console.log('  ✅ --dry-run previews, --fix writes minimal edits, a second run changes nothing');
  }

  // --- what is left is reported in full and decides the exit code -----------
  {
    const { dir, read } = project({
      alpha: REDUNDANT,
      beta: '<img src="x">\n',
      gamma: '<@defer when="idle; a"><p>c</p></@defer>\n',
    });
    const error = check(dir, '--fix', '--json');
    const report = JSON.parse(error.stdout);
    assert.equal(error.status, 1);
    assert.deepEqual(report.diagnostics.map((d) => d.code).sort(), ['AVX_C34', 'AVX_W65']);
    assert.deepEqual(
      report.fix.applied.map((f) => f.code),
      ['AVX_W34'],
    );
    assert.equal(read('alpha'), REDUNDANT_FIXED);

    const only = (...args) => check(dir, '--fix', 'src/components/beta', ...args).status;
    assert.equal(only(), 0, 'a warning alone passes, as without --fix');
    assert.equal(only('--strict'), 1);
    assert.equal(only('--max-warnings', '0'), 2);
    const scoped = check(dir, '--fix', 'src/components/gamma');
    assert.equal(
      scoped.status,
      1,
      `a refused trigger list names its file, so a scoped check keeps it:\n${scoped.output}`,
    );
    console.log('  ✅ remaining diagnostics keep the exit codes of plain check');
  }

  // --- scope, silenced codes, output formats --------------------------------
  {
    const { dir, read } = project({ alpha: REDUNDANT, beta: REDUNDANT });
    const sarif = check(dir, '--fix', '--sarif', 'src/components/alpha');
    assert.equal(JSON.parse(sarif.stdout).runs[0].results.length, 0, sarif.output);
    assert.deepEqual([read('alpha'), read('beta')], [REDUNDANT_FIXED, REDUNDANT], 'only the named path is fixed');
    const quiet = check(dir, '--fix', '--quiet');
    assert.equal(quiet.output, '', 'nothing is left to say');
    assert.equal(read('beta'), REDUNDANT_FIXED);

    const off = project({ alpha: REDUNDANT }, { warnings: { AVX_W34: 'off' } });
    assert.equal(check(off.dir, '--fix').status, 0);
    assert.equal(off.read('alpha'), REDUNDANT, 'a silenced diagnostic is not fixed');
    console.log('  ✅ paths, --sarif, --quiet and silenced codes');
  }

  // --- usage errors ---------------------------------------------------------
  {
    const { dir, read } = project({ alpha: REDUNDANT });
    for (const [args, message] of [
      [['--dry-run'], /--dry-run only applies to --fix/],
      [['--force'], /--force only applies to --fix/],
      [['--fix', '--watch'], /--fix cannot be combined with --watch/],
    ]) {
      const run = check(dir, ...args);
      assert.equal(run.status, 1);
      assert.match(run.stderr, message);
    }
    assert.equal(read('alpha'), REDUNDANT);
    console.log('  ✅ --dry-run and --force need --fix, and --watch refuses it');
  }

  // --- a dirty tree is named, never prompted for without a terminal ---------
  {
    const { dir, file, read } = project({ alpha: '<p>a</p>\n', beta: REDUNDANT });
    commitAll(dir);
    fs.writeFileSync(file('alpha'), REDUNDANT);
    const run = check(dir, '--fix');
    assert.equal(run.status, 0, run.output);
    assert.match(run.stderr, /1 file\(s\) with changes that are not staged in Git:\n {2}src\/components\/alpha/);
    assert.ok(!run.output.includes('Do you want to proceed'));
    assert.deepEqual([read('alpha'), read('beta')], [REDUNDANT_FIXED, REDUNDANT_FIXED]);

    fs.writeFileSync(file('alpha'), REDUNDANT);
    assert.equal(check(dir, '--fix', '--force', '--changed=main').stderr, '');
    assert.equal(read('alpha'), REDUNDANT_FIXED, '--changed fixes what the working tree changed');
    console.log('  ✅ unstaged changes are named, --force is quiet about them, --changed composes');
  }

  // --- --staged never mixes in unstaged changes -----------------------------
  {
    const { dir, file, read } = project({ alpha: '<p>a</p>\n', beta: '<p>b</p>\n', gamma: REDUNDANT });
    commitAll(dir);
    fs.writeFileSync(file('alpha'), REDUNDANT);
    fs.writeFileSync(file('beta'), REDUNDANT);
    git(dir, 'add', '-A');
    const partial = `${REDUNDANT}<p>not staged</p>\n`;
    fs.writeFileSync(file('beta'), partial);

    const run = check(dir, '--staged', '--fix');
    assert.match(
      run.stderr,
      /Not fixed: src\/components\/beta\/beta\.component\.js: it also has changes that are not staged/,
    );
    assert.match(run.stdout, /Staged the 1 fixed file\(s\) again/);
    assert.equal(git(dir, 'show', ':src/components/alpha/alpha.component.js'), REDUNDANT_FIXED, 'the fix is staged');
    assert.equal(git(dir, 'show', ':src/components/beta/beta.component.js'), REDUNDANT, 'the index is left as it was');
    assert.deepEqual([read('alpha'), read('beta'), read('gamma')], [REDUNDANT_FIXED, partial, REDUNDANT]);
    console.log('  ✅ --staged fixes and stages whole files, and skips partly staged ones');
  }

  // --- files that must not be written ---------------------------------------
  {
    const { dir, file, read } = project({ alpha: REDUNDANT, latin: '' });
    const outside = path.join(tmp, 'outside');
    fs.mkdirSync(path.join(outside, 'linked'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'linked/linked.component.js'), REDUNDANT);
    fs.writeFileSync(path.join(outside, 'single.component.js'), REDUNDANT);
    const latin = Buffer.concat([Buffer.from(REDUNDANT), Buffer.from([0xe9])]);
    fs.writeFileSync(file('latin'), latin);
    let links = true;
    try {
      fs.symlinkSync(path.join(outside, 'linked'), path.join(dir, 'src/components/linked'), 'junction');
      fs.symlinkSync(path.join(outside, 'single.component.js'), path.join(dir, 'src/components/single.component.js'));
    } catch {
      links = false; // Windows without the privilege to create links.
    }
    const run = check(dir, '--fix');
    assert.equal(read('alpha'), REDUNDANT_FIXED);
    assert.ok(fs.readFileSync(file('latin')).equals(latin));
    assert.match(run.stderr, /latin\.component\.js: it is not valid UTF-8/);
    if (links) {
      assert.match(run.stderr, /linked\.component\.js: it is outside the project/);
      assert.match(run.stderr, /single\.component\.js: it is a symbolic link/);
      assert.equal(fs.readFileSync(path.join(outside, 'linked/linked.component.js'), 'utf8'), REDUNDANT);
      assert.equal(fs.readFileSync(path.join(outside, 'single.component.js'), 'utf8'), REDUNDANT);
    }

    const changed = file('alpha');
    fs.writeFileSync(changed, 'edited meanwhile');
    const plan = {
      file: changed,
      bytes: Buffer.from(REDUNDANT),
      before: REDUNDANT,
      after: REDUNDANT_FIXED,
      applied: [],
    };
    assert.match(writeFix(plan), /changed while/);
    assert.equal(read('alpha'), 'edited meanwhile');
    assert.deepEqual(fs.readdirSync(path.dirname(changed)), ['alpha.component.js']);
    console.log('  ✅ links, files outside the project, other encodings and changed files are left alone');
  }

  // --- distant changes make separate hunks ----------------------------------
  {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}\n`);
    const after = lines.map((line, i) => (i === 1 || i === 25 ? line.toUpperCase() : line)).filter((_, i) => i !== 26);
    const diff = unifiedDiff('x', lines.join(''), after.join(''));
    assert.match(diff, /@@ -1,5 \+1,5 @@[\s\S]*@@ -23,8 \+23,7 @@/);
    const dir = path.join(tmp, 'diff');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'x'), lines.join(''));
    execFileSync('git', ['-c', 'core.autocrlf=false', 'apply', '-'], { cwd: dir, env: ENV, input: diff });
    assert.equal(fs.readFileSync(path.join(dir, 'x'), 'utf8'), after.join(''));
    console.log('  ✅ the diff applies with git');
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
