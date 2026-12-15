/**
 * @file checkStagedChanged.test.js
 * @description `avenx check --staged` and `avenx check --changed[=<ref>]`
 * check only the Avenx source files git reports (issue #2291).
 *
 * A pre-commit hook wants the files being committed and a pull request job
 * the files the branch changed. The reference used to suggest
 * `avenx check $(git diff --cached --name-only)` for the hook, which fails on
 * any staged file that is not an Avenx source (a README) and on a deleted
 * file, and checks the whole project when nothing is staged. These cases pin
 * what the flags do instead: a staged subset, a subset changed against a ref,
 * an empty set that passes without compiling, and a message naming the flag
 * outside a repository. `--changed` counts work that is not committed yet as
 * well (issue #2415): a hook runs before the commit exists.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const cli = path.join(repoRoot, 'bin/avenx.js');

/**
 * The environment for git and the CLI. Variables git sets for a hook
 * (GIT_INDEX_FILE, GIT_DIR) are dropped, so running this suite from a hook
 * cannot touch the outer repository, and the identity is fixed for commits.
 */
const ENV = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_AUTHOR_NAME: 'Avenx Test',
  GIT_AUTHOR_EMAIL: 'avenx@example.com',
  GIT_COMMITTER_NAME: 'Avenx Test',
  GIT_COMMITTER_EMAIL: 'avenx@example.com',
  NO_COLOR: '1',
};

const tmp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-check-git-'));

/**
 * Runs git in `cwd`.
 * @param {string} cwd - Working directory.
 * @param {...string} args - Git arguments.
 * @returns {string} Standard output.
 */
function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    env: ENV,
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

/**
 * Runs the CLI in `cwd`.
 * @param {string} cwd - Working directory.
 * @param {string[]} args - CLI arguments.
 * @param {object} [env] - Extra environment variables.
 * @returns {{ status: number|null, stdout: string, stderr: string, output: string }}
 */
function avenx(cwd, args, env = {}) {
  const res = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...ENV, ...env },
  });
  const stdout = res.stdout || '';
  const stderr = res.stderr || '';
  return { status: res.status, stdout, stderr, output: stdout + stderr };
}

/**
 * Writes a file, creating its directory.
 * @param {string} file - Absolute path.
 * @param {string} text - Contents.
 */
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/**
 * Scaffolds a minimal Avenx project with three components: one clean, two
 * that each raise an undeclared-variable warning (AVX_W03).
 * @param {string} dir - Project root.
 */
function scaffold(dir) {
  write(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'git-scope-fixture', version: '1.0.0', type: 'module' }),
  );
  write(path.join(dir, 'avenx.config.json'), JSON.stringify({ srcDir: 'src', distDir: 'dist' }));
  write(path.join(dir, 'src/main.app.js'), "import { AvenxApp } from 'avenx-core';\nconst app = new AvenxApp();\n");
  write(path.join(dir, 'src/components/clean/clean.component.js'), '<p>Clean</p>\n');
  write(path.join(dir, 'src/components/alpha/alpha.component.js'), '<div>{{ alphaMissing }}</div>\n');
  write(path.join(dir, 'src/components/beta/beta.component.js'), '<div>{{ betaMissing }}</div>\n');
  write(path.join(dir, 'README.md'), '# Fixture\n');
}

/**
 * The basenames of the files a JSON report has diagnostics for.
 * @param {string} stdout - `avenx check --json` output.
 * @returns {string[]} Sorted, without duplicates.
 */
function reportedFiles(stdout) {
  const report = JSON.parse(stdout);
  return [...new Set(report.diagnostics.map((d) => path.basename(String(d.file))))].sort();
}

console.log('🧪 Testing avenx check --staged and --changed...');

try {
  // --- outside a git repository both flags fail, naming the flag ----------
  {
    const plain = path.join(tmp, 'plain');
    scaffold(plain);
    // Keep git from finding a repository above the temp directory.
    const ceiling = { GIT_CEILING_DIRECTORIES: tmp };
    for (const flag of ['--staged', '--changed', '--changed=main']) {
      const run = avenx(plain, ['check', flag, '--json'], ceiling);
      assert.equal(run.status, 1, `check ${flag} outside a repository must fail:\n${run.output}`);
      assert.ok(run.stderr.includes(`avenx check ${flag}`), `the message must name ${flag}:\n${run.output}`);
      assert.ok(run.stderr.includes('not in a git repository'), `the message must say why:\n${run.output}`);
      assert.equal(run.stdout, '', `no report may be printed for a refused run:\n${run.output}`);
      assert.ok(!/fatal:/.test(run.output), `git's own error must not reach the user:\n${run.output}`);
    }
    console.log('  ✅ outside a repository, --staged and --changed fail with a message naming the flag');
  }

  const project = path.join(tmp, 'project');
  scaffold(project);
  git(project, 'init', '-q', '-b', 'main');
  git(project, 'add', '-A');
  git(project, 'commit', '-q', '-m', 'initial');

  const alpha = path.join(project, 'src/components/alpha/alpha.component.js');
  const beta = path.join(project, 'src/components/beta/beta.component.js');

  // --- --staged checks the staged subset only -----------------------------
  {
    write(alpha, '<div>{{ alphaStaged }}</div>\n');
    write(beta, '<div>{{ betaUnstaged }}</div>\n');
    write(path.join(project, 'README.md'), '# Fixture, edited\n');
    // A plain module under srcDir is not an Avenx source file either.
    write(path.join(project, 'src/utils/dates.js'), 'export const today = () => new Date();\n');
    git(project, 'add', 'src/components/alpha/alpha.component.js', 'README.md', 'src/utils/dates.js');

    const whole = avenx(project, ['check', '--json']);
    assert.equal(whole.status, 0, whole.output);
    assert.deepEqual(reportedFiles(whole.stdout), ['alpha.component.js', 'beta.component.js']);

    const staged = avenx(project, ['check', '--staged', '--json']);
    assert.equal(staged.status, 0, staged.output);
    assert.deepEqual(
      reportedFiles(staged.stdout),
      ['alpha.component.js'],
      'only the staged component is checked; the modified but unstaged one and the README are not',
    );

    const human = avenx(project, ['check', '--staged']);
    assert.equal(human.status, 0, human.output);
    assert.ok(human.stdout.includes('Checking 1 staged Avenx source file(s).'), human.output);
    assert.ok(human.output.includes('alphaStaged') && !human.output.includes('betaUnstaged'), human.output);

    const budget = avenx(project, ['check', '--staged', '--max-warnings', '0', '--quiet']);
    assert.equal(budget.status, 2, `--max-warnings applies to the staged set:\n${budget.output}`);
    assert.ok(!budget.stdout.includes('Checking 1 staged'), `--quiet hides the progress line:\n${budget.output}`);
    assert.ok(budget.output.includes('alphaStaged'), `--quiet keeps the warning:\n${budget.output}`);
    console.log('  ✅ --staged checks only the staged Avenx source files, with --json, --quiet and --max-warnings');
  }

  // --- the index a hook is given is the one read --------------------------
  {
    // `git commit -a` and `git commit <paths>` run the pre-commit hook with
    // GIT_INDEX_FILE naming a temporary index, and --staged must read that
    // one rather than the default index (which holds alpha here).
    const hookEnv = { ...ENV, GIT_INDEX_FILE: path.join(tmp, 'hook-index') };
    execFileSync('git', ['read-tree', 'HEAD'], { cwd: project, env: hookEnv, stdio: 'pipe' });
    execFileSync('git', ['add', 'src/components/beta/beta.component.js'], {
      cwd: project,
      env: hookEnv,
      stdio: 'pipe',
    });
    const run = avenx(project, ['check', '--staged', '--json'], { GIT_INDEX_FILE: hookEnv.GIT_INDEX_FILE });
    assert.equal(run.status, 0, run.output);
    assert.deepEqual(reportedFiles(run.stdout), ['beta.component.js']);
    console.log('  ✅ --staged reads the index git hands a pre-commit hook (GIT_INDEX_FILE)');
  }

  // --- an empty set passes without compiling ------------------------------
  {
    git(project, 'reset', '-q');
    git(project, 'add', 'README.md');

    const human = avenx(project, ['check', '--staged']);
    assert.equal(human.status, 0, `a commit touching only a README must pass:\n${human.output}`);
    assert.ok(human.stdout.includes('No staged Avenx source files to check.'), human.output);
    assert.ok(!human.output.includes('[Compiling]') && !human.output.includes('AVX_'), human.output);

    const json = avenx(project, ['check', '--staged', '--json', '--max-warnings', '0']);
    assert.equal(json.status, 0, json.output);
    const report = JSON.parse(json.stdout);
    assert.equal(report.valid, true);
    assert.equal(report.exitCode, 0);
    assert.equal(report.warningCount, 0);
    assert.deepEqual(report.diagnostics, []);

    const sarif = avenx(project, ['check', '--staged', '--sarif']);
    assert.equal(sarif.status, 0, sarif.output);
    const log = JSON.parse(sarif.stdout);
    assert.equal(log.version, '2.1.0');
    assert.deepEqual(log.runs[0].results, [], 'an empty set is a SARIF log with no results');

    const quiet = avenx(project, ['check', '--staged', '--quiet']);
    assert.equal(quiet.status, 0, quiet.output);
    assert.equal(quiet.output, '', `--quiet prints nothing for an empty set:\n${quiet.output}`);

    // A deletion is not a file to read: a commit that only removes a
    // component selects nothing, rather than failing on a missing path.
    git(project, 'reset', '-q');
    git(project, 'rm', '-q', 'src/components/clean/clean.component.js');
    const removed = avenx(project, ['check', '--staged']);
    assert.equal(removed.status, 0, removed.output);
    assert.ok(removed.stdout.includes('No staged Avenx source files to check.'), removed.output);
    git(project, 'reset', '-q', '--hard');

    // Staged, then deleted from disk before the hook ran: nothing to read either.
    write(alpha, '<div>{{ alphaGone }}</div>\n');
    git(project, 'add', 'src/components/alpha/alpha.component.js');
    fs.rmSync(alpha);
    const gone = avenx(project, ['check', '--staged']);
    assert.equal(gone.status, 0, gone.output);
    assert.ok(gone.stdout.includes('No staged Avenx source files to check.'), gone.output);
    git(project, 'reset', '-q', '--hard');

    // Nothing is compiled for an empty set, so the rest of the project
    // cannot fail it: here there is no srcDir at all.
    const bare = path.join(tmp, 'bare');
    write(path.join(bare, 'package.json'), '{}\n');
    write(path.join(bare, 'avenx.config.json'), JSON.stringify({ srcDir: 'src' }));
    write(path.join(bare, 'README.md'), '# Not a project yet\n');
    git(bare, 'init', '-q', '-b', 'main');
    git(bare, 'add', 'README.md');
    assert.equal(avenx(bare, ['check']).status, 1, 'the whole project fails: srcDir is missing');
    const nothing = avenx(bare, ['check', '--staged']);
    assert.equal(nothing.status, 0, nothing.output);
    assert.ok(!nothing.output.includes('AVX_'), nothing.output);
    console.log(
      '  ✅ an empty set exits 0 without compiling, as text, JSON, SARIF and --quiet; deletions select nothing',
    );
  }

  // --- --changed compares the branch with a ref ---------------------------
  {
    git(project, 'checkout', '-q', '-b', 'feature');
    write(beta, '<div>{{ betaCommitted }}</div>\n');
    git(project, 'commit', '-q', '-am', 'beta on the branch');
    // Work not committed yet counts too: a hook runs before the commit exists.
    write(alpha, '<div>{{ alphaUncommitted }}</div>\n');

    const named = avenx(project, ['check', '--changed=main', '--json']);
    assert.equal(named.status, 0, named.output);
    assert.deepEqual(reportedFiles(named.stdout), ['alpha.component.js', 'beta.component.js']);

    // No upstream: the default branch is the fallback.
    const fallback = avenx(project, ['check', '--changed']);
    assert.equal(fallback.status, 0, fallback.output);
    assert.ok(fallback.stdout.includes('Checking 2 Avenx source file(s) changed against main.'), fallback.output);
    assert.ok(
      fallback.output.includes('betaCommitted') && fallback.output.includes('alphaUncommitted'),
      fallback.output,
    );

    // An upstream wins over the default branch: pushed already has beta's
    // commit, so only the uncommitted alpha is left.
    git(project, 'branch', '-q', 'pushed');
    git(project, 'branch', '-q', '--set-upstream-to=pushed');
    const upstream = avenx(project, ['check', '--changed']);
    assert.equal(upstream.status, 0, upstream.output);
    assert.ok(upstream.stdout.includes('Checking 1 Avenx source file(s) changed against pushed.'), upstream.output);
    assert.ok(
      upstream.output.includes('alphaUncommitted') && !upstream.output.includes('betaCommitted'),
      upstream.output,
    );
    git(project, 'branch', '-q', '--unset-upstream');

    const sarif = avenx(project, ['check', '--changed=main', '--sarif']);
    assert.equal(sarif.status, 0, sarif.output);
    const uris = JSON.parse(sarif.stdout).runs[0].results.map(
      (result) => result.locations[0].physicalLocation.artifactLocation.uri,
    );
    assert.deepEqual(
      [...new Set(uris.map((uri) => path.posix.basename(uri)))].sort(),
      ['alpha.component.js', 'beta.component.js'],
      uris.join('\n'),
    );
    git(project, 'checkout', '-q', '--', '.');
    console.log(
      '  ✅ --changed=<ref> and --changed check committed and uncommitted work: upstream first, then the default branch; SARIF too',
    );
  }

  // --- a detached checkout falls back to the remote's default branch ------
  {
    git(project, 'checkout', '-q', 'main');
    const clone = path.join(tmp, 'clone');
    git(tmp, 'clone', '-q', project, clone);
    git(project, 'checkout', '-q', 'feature');
    // A CI checkout: HEAD detached on the branch, so there is no upstream.
    git(clone, 'checkout', '-q', '--detach', 'origin/feature');
    const run = avenx(clone, ['check', '--changed', '--json']);
    assert.equal(run.status, 0, run.output);
    assert.deepEqual(reportedFiles(run.stdout), ['beta.component.js']);
    const human = avenx(clone, ['check', '--changed']);
    assert.ok(human.stdout.includes('changed against origin/main.'), human.output);
    // origin/HEAD is read before origin/main: pointed at a branch that
    // already has the change, there is nothing left to check.
    git(clone, 'remote', 'set-head', 'origin', 'pushed');
    const head = avenx(clone, ['check', '--changed']);
    assert.equal(head.status, 0, head.output);
    assert.ok(head.stdout.includes('No Avenx source files changed against origin/pushed to check.'), head.output);
    console.log('  ✅ a detached checkout compares with origin/HEAD, shown as the branch it names');
  }

  // --- --changed sees work that is not committed yet (#2415) --------------
  {
    // Against HEAD nothing is committed, so each case is one git state alone.
    git(project, 'checkout', '-q', '-b', 'states', 'feature');
    const changedFiles = (ref) => {
      const run = avenx(project, ['check', `--changed=${ref}`, '--json']);
      assert.equal(run.status, 0, run.output);
      return reportedFiles(run.stdout);
    };

    const none = avenx(project, ['check', '--changed=HEAD']);
    assert.equal(none.status, 0, none.output);
    assert.ok(
      none.stdout.includes(
        'No Avenx source files changed against HEAD to check. That covers committed, staged and unstaged changes, not untracked files.',
      ),
      `an empty set says what it covered:\n${none.output}`,
    );
    const stagedNone = avenx(project, ['check', '--staged']);
    assert.ok(stagedNone.stdout.includes('No staged Avenx source files to check.'), stagedNone.output);
    assert.ok(!stagedNone.output.includes('That covers'), `--staged covers the index only:\n${stagedNone.output}`);

    write(alpha, '<div>{{ alphaStaged }}</div>\n');
    git(project, 'add', 'src/components/alpha/alpha.component.js');
    assert.deepEqual(changedFiles('HEAD'), ['alpha.component.js'], 'a staged change counts');

    // Staged, then edited again: the file is read as it is on disk.
    write(alpha, '<div>{{ alphaStagedThenEdited }}</div>\n');
    const edited = avenx(project, ['check', '--changed=HEAD']);
    assert.equal(edited.status, 0, edited.output);
    assert.ok(edited.stdout.includes('Checking 1 Avenx source file(s) changed against HEAD.'), edited.output);
    assert.ok(edited.output.includes('alphaStagedThenEdited'), edited.output);
    git(project, 'reset', '-q', '--hard');

    write(alpha, '<div>{{ alphaUnstaged }}</div>\n');
    assert.deepEqual(changedFiles('HEAD'), ['alpha.component.js'], 'an unstaged change counts');
    git(project, 'reset', '-q', '--hard');

    // A file git does not track yet is in no diff until it is added.
    const delta = path.join(project, 'src/components/delta/delta.component.js');
    write(delta, '<div>{{ deltaUntracked }}</div>\n');
    assert.deepEqual(changedFiles('HEAD'), [], 'an untracked file is not included');
    git(project, 'add', 'src/components/delta/delta.component.js');
    assert.deepEqual(changedFiles('HEAD'), ['delta.component.js'], 'once added, it counts');
    git(project, 'reset', '-q', '--hard');
    fs.rmSync(path.dirname(delta), { recursive: true, force: true });

    // Deletions leave nothing to read, staged or not.
    git(project, 'rm', '-q', 'src/components/beta/beta.component.js');
    fs.rmSync(alpha);
    const removed = avenx(project, ['check', '--changed=HEAD']);
    assert.equal(removed.status, 0, removed.output);
    assert.ok(removed.stdout.includes('No Avenx source files changed against HEAD to check.'), removed.output);
    git(project, 'reset', '-q', '--hard');

    // Against main, the branch's commit (beta), a staged change (alpha) and an
    // unstaged one (main.app.js) count together. main moved on after the
    // branch left it, and its change to clean is not the branch's: git
    // compares with the merge base, not with main's newest commit.
    git(project, 'checkout', '-q', 'main');
    write(path.join(project, 'src/components/clean/clean.component.js'), '<p>Clean, changed on main</p>\n');
    git(project, 'commit', '-q', '-am', 'clean on main');
    git(project, 'checkout', '-q', 'states');
    write(alpha, '<div>{{ alphaStaged }}</div>\n');
    git(project, 'add', 'src/components/alpha/alpha.component.js');
    fs.appendFileSync(path.join(project, 'src/main.app.js'), '// edited\n');
    const together = avenx(project, ['check', '--changed=main']);
    assert.equal(together.status, 0, together.output);
    assert.ok(together.stdout.includes('Checking 3 Avenx source file(s) changed against main.'), together.output);
    assert.deepEqual(changedFiles('main'), ['alpha.component.js', 'beta.component.js']);
    git(project, 'reset', '-q', '--hard');

    // A committed deletion selects nothing either.
    git(project, 'rm', '-q', 'src/components/alpha/alpha.component.js');
    git(project, 'commit', '-q', '-m', 'alpha removed');
    const committedRemoval = avenx(project, ['check', '--changed=HEAD~1']);
    assert.equal(committedRemoval.status, 0, committedRemoval.output);
    assert.ok(
      committedRemoval.stdout.includes('No Avenx source files changed against HEAD~1 to check.'),
      committedRemoval.output,
    );

    // Histories that never meet are refused, with the shallow-clone hint.
    git(project, 'checkout', '-q', '--orphan', 'lonely');
    git(project, 'commit', '-q', '-m', 'unrelated');
    const lonely = avenx(project, ['check', '--changed=main']);
    assert.equal(lonely.status, 1, lonely.output);
    assert.ok(lonely.stderr.includes('main and HEAD have no common history in this clone'), lonely.output);
    assert.ok(lonely.stderr.includes('fetch-depth: 0'), lonely.output);
    git(project, 'checkout', '-q', '-f', 'feature');
    console.log(
      '  ✅ --changed counts staged, unstaged and committed changes against the merge base; untracked files and deletions do not',
    );
  }

  // --- only the project's own files under srcDir count --------------------
  {
    const mono = path.join(tmp, 'mono');
    const app = path.join(mono, 'app');
    scaffold(app);
    write(path.join(mono, 'other/src/components/gamma/gamma.component.js'), '<div>{{ gammaOutside }}</div>\n');
    write(path.join(app, 'fixtures/delta.component.js'), '<div>{{ deltaFixture }}</div>\n');
    git(mono, 'init', '-q', '-b', 'main');
    git(mono, 'add', '-A');
    const run = avenx(app, ['check', '--staged']);
    assert.equal(run.status, 0, run.output);
    // main.app.js, clean, alpha and beta: not the other project, not a file outside srcDir.
    assert.ok(run.stdout.includes('Checking 4 staged Avenx source file(s).'), run.output);
    assert.ok(!run.output.includes('gammaOutside') && !run.output.includes('deltaFixture'), run.output);
    console.log('  ✅ a project inside a larger repository sees only its own files, and only those under srcDir');
  }

  // --- refused combinations name the flags --------------------------------
  {
    const cases = [
      [['--staged', '--changed'], 'pass either --staged or --changed, not both'],
      [['--changed='], '--changed= does not name a branch, tag or commit'],
      [['--changed=-x'], '--changed=-x does not name a branch, tag or commit'],
      [['src/components', '--staged'], '--staged takes its files from git, so it cannot be combined with paths'],
      [['--changed', 'main'], 'To compare with a ref, write it after "=" (--changed=<ref>)'],
      [['--changed', '--watch'], '--changed cannot be combined with --watch'],
      [['--changed=no-such-branch'], '"no-such-branch" is not a branch, tag or commit in this repository'],
    ];
    for (const [args, message] of cases) {
      const run = avenx(project, ['check', ...args]);
      assert.equal(run.status, 1, `check ${args.join(' ')} must fail:\n${run.output}`);
      assert.ok(run.stderr.includes(message), `check ${args.join(' ')} should say "${message}":\n${run.output}`);
    }
    console.log('  ✅ both flags at once, an empty or option-like ref, paths, --watch and an unknown ref are refused');
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
