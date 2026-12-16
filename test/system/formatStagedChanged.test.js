/**
 * @file formatStagedChanged.test.js
 * @description `avenx format --staged` and `avenx format --changed[=<ref>]`
 * format only the files git reports that the format globs match (issue #2291).
 *
 * Formatting the whole tree from a pre-commit hook rewrites files the author
 * did not touch. With these flags Prettier gets the staged (or changed) files
 * instead of the globs, so every other file is left exactly as it was, and
 * `--check` and `--dry-run` keep their meaning on that set. `--changed`
 * includes work that is not committed yet (issue #2415).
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
 * The environment for git and the CLI, without the variables git sets for a
 * hook, so running this suite from a hook cannot touch the outer repository.
 */
const ENV = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_AUTHOR_NAME: 'Avenx Test',
  GIT_AUTHOR_EMAIL: 'avenx@example.com',
  GIT_COMMITTER_NAME: 'Avenx Test',
  GIT_COMMITTER_EMAIL: 'avenx@example.com',
  NO_COLOR: '1',
};

const UNFORMATTED = 'const  spacing  =  1;\n';
const FORMATTED = 'const spacing = 1;\n';

const tmp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-format-git-'));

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
 * @returns {{ status: number|null, output: string }}
 */
function avenx(cwd, args, env = {}) {
  const res = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...ENV, ...env },
  });
  return { status: res.status, output: (res.stdout || '') + (res.stderr || '') };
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
 * Reads a file of the project.
 * @param {string} dir - Project root.
 * @param {string} relative - Path inside it, with `/`.
 * @returns {string} The contents.
 */
function read(dir, relative) {
  return fs.readFileSync(path.join(dir, relative), 'utf8');
}

/**
 * Creates a project with a package.json, inside a new git repository.
 * @param {string} dir - Project root.
 */
function initProject(dir) {
  write(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ name: 'format-git-fixture', version: '1.0.0' }, null, 2)}\n`,
  );
  git(dir, 'init', '-q', '-b', 'main');
}

/**
 * The paths a `--dry-run` printed, one per line, sorted.
 * @param {string} output - CLI output.
 * @returns {string[]} The listed paths.
 */
function listed(output) {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[\w.@-][^ ]*\.(?:js|css|md|json)$/.test(line))
    .sort();
}

console.log('🧪 Testing avenx format --staged and --changed...');

try {
  // --- outside a git repository both flags fail and format nothing --------
  {
    const plain = path.join(tmp, 'plain');
    write(path.join(plain, 'package.json'), '{}\n');
    write(path.join(plain, 'src/main.app.js'), UNFORMATTED);
    for (const flag of ['--staged', '--changed=main']) {
      const run = avenx(plain, ['format', flag], { GIT_CEILING_DIRECTORIES: tmp });
      assert.equal(run.status, 1, `format ${flag} outside a repository must fail:\n${run.output}`);
      assert.ok(run.output.includes(`avenx format ${flag}`), `the message must name ${flag}:\n${run.output}`);
      assert.ok(run.output.includes('not in a git repository'), run.output);
      assert.equal(read(plain, 'src/main.app.js'), UNFORMATTED, 'nothing may be formatted when the flag is refused');
    }
    console.log('  ✅ outside a repository, --staged and --changed fail naming the flag, and format nothing');
  }

  const project = path.join(tmp, 'project');
  initProject(project);
  write(path.join(project, 'src/one.js'), FORMATTED);
  write(path.join(project, 'src/two.js'), FORMATTED);
  git(project, 'add', '-A');
  git(project, 'commit', '-q', '-m', 'initial');

  // --- only the staged files are checked, listed and formatted ------------
  {
    write(path.join(project, 'src/one.js'), UNFORMATTED);
    write(path.join(project, 'src/two.js'), UNFORMATTED);
    git(project, 'add', 'src/one.js');

    const check = avenx(project, ['format', '--staged', '--check']);
    assert.equal(check.status, 1, `an unformatted staged file fails --check:\n${check.output}`);
    assert.ok(check.output.includes('src/one.js') && !check.output.includes('src/two.js'), check.output);
    assert.ok(check.output.includes('run "avenx format --staged" to fix them'), check.output);

    const dry = avenx(project, ['format', '--staged', '--dry-run']);
    assert.equal(dry.status, 0, dry.output);
    assert.deepEqual(listed(dry.output), ['src/one.js']);
    assert.equal(read(project, 'src/one.js'), UNFORMATTED, '--check and --dry-run write nothing');

    const run = avenx(project, ['format', '--staged']);
    assert.equal(run.status, 0, run.output);
    assert.ok(run.output.includes('Formatting staged files...'), run.output);
    assert.equal(read(project, 'src/one.js'), FORMATTED, 'the staged file is formatted');
    assert.equal(read(project, 'src/two.js'), UNFORMATTED, 'the unstaged file is left untouched');
    console.log('  ✅ --staged checks, lists and formats the staged files only, and leaves unstaged files untouched');
  }

  // --- an empty set exits 0 without running Prettier ----------------------
  {
    git(project, 'reset', '-q');
    write(path.join(project, 'notes.txt'), 'not formatted by avenx format\n');
    git(project, 'add', 'notes.txt');
    for (const mode of [[], ['--check']]) {
      const run = avenx(project, ['format', '--staged', ...mode]);
      assert.equal(run.status, 0, `format --staged ${mode.join(' ')} with nothing to format:\n${run.output}`);
      assert.ok(run.output.includes('No staged files to format.'), run.output);
      assert.ok(!run.output.includes('Checking formatting...'), `Prettier must not run:\n${run.output}`);
    }
    assert.equal(read(project, 'src/two.js'), UNFORMATTED);
    git(project, 'reset', '-q');
    console.log('  ✅ a staged set the globs do not match exits 0 without running Prettier');
  }

  // --- --changed formats what the branch changed --------------------------
  {
    git(project, 'checkout', '-q', '--', '.');
    git(project, 'checkout', '-q', '-b', 'feature');
    write(path.join(project, 'src/three.js'), UNFORMATTED);
    git(project, 'add', 'src/three.js');
    git(project, 'commit', '-q', '-m', 'three');
    write(path.join(project, 'src/two.js'), UNFORMATTED);

    const dry = avenx(project, ['format', '--changed=main', '--dry-run']);
    assert.equal(dry.status, 0, dry.output);
    assert.deepEqual(
      listed(dry.output),
      ['src/three.js', 'src/two.js'],
      'work not committed yet counts as changed too',
    );
    const fallback = avenx(project, ['format', '--changed', '--check']);
    assert.equal(fallback.status, 1, fallback.output);
    assert.ok(fallback.output.includes('Checking formatting of files changed against main'), fallback.output);
    // "--changed main" with a space must not fall back to the default branch.
    const spaced = avenx(project, ['format', '--changed', 'main', '--dry-run']);
    assert.equal(spaced.status, 1, spaced.output);
    assert.ok(
      spaced.output.includes('--changed takes its files from git, so it takes no other arguments ("main")'),
      spaced.output,
    );
    assert.ok(spaced.output.includes('--changed=<ref>'), spaced.output);
    git(project, 'checkout', '-q', '--', '.');
    console.log('  ✅ --changed and --changed=<ref> format the files the branch changed; "--changed main" is refused');
  }

  // --- --changed covers every state of uncommitted work (#2415) -----------
  {
    git(project, 'checkout', '-q', 'main');
    write(path.join(project, 'src/old.js'), FORMATTED);
    git(project, 'add', 'src/old.js');
    git(project, 'commit', '-q', '-m', 'old');
    git(project, 'checkout', '-q', '-b', 'states');
    write(path.join(project, 'src/committed.js'), UNFORMATTED);
    git(project, 'add', 'src/committed.js');
    git(project, 'commit', '-q', '-m', 'committed');
    write(path.join(project, 'src/staged.js'), UNFORMATTED);
    git(project, 'add', 'src/staged.js');
    // Staged, then edited again.
    write(path.join(project, 'src/one.js'), UNFORMATTED);
    git(project, 'add', 'src/one.js');
    write(path.join(project, 'src/one.js'), `${UNFORMATTED}const  more  =  2;\n`);
    write(path.join(project, 'src/two.js'), UNFORMATTED);
    write(path.join(project, 'src/untracked.js'), UNFORMATTED);
    fs.rmSync(path.join(project, 'src/old.js'));

    const dry = avenx(project, ['format', '--changed=main', '--dry-run']);
    assert.equal(dry.status, 0, dry.output);
    assert.deepEqual(
      listed(dry.output),
      ['src/committed.js', 'src/one.js', 'src/staged.js', 'src/two.js'],
      'committed, staged, staged and edited, and unstaged files count; untracked and deleted ones do not',
    );
    const check = avenx(project, ['format', '--changed=main', '--check']);
    assert.equal(check.status, 1, check.output);

    fs.rmSync(path.join(project, 'src/untracked.js'));
    git(project, 'reset', '-q', '--hard');
    const none = avenx(project, ['format', '--changed=HEAD']);
    assert.equal(none.status, 0, none.output);
    assert.ok(
      none.output.includes(
        'No files changed against HEAD to format. That covers committed, staged and unstaged changes, not untracked files.',
      ),
      none.output,
    );
    const stagedNone = avenx(project, ['format', '--staged']);
    assert.ok(stagedNone.output.includes('No staged files to format.'), stagedNone.output);
    assert.ok(!stagedNone.output.includes('That covers'), `--staged covers the index only:\n${stagedNone.output}`);
    console.log('  ✅ --changed formats committed, staged and unstaged files, and an empty set says what it covered');
  }

  // --- names git would quote, and names that look like options ------------
  {
    write(path.join(project, 'docs/notes ä.md'), '#  Notes\n');
    write(path.join(project, '-dash.js'), UNFORMATTED);
    git(project, 'add', '--', 'docs/notes ä.md', '-dash.js');
    const run = avenx(project, ['format', '--staged']);
    assert.equal(run.status, 0, run.output);
    assert.equal(
      read(project, 'docs/notes ä.md'),
      '# Notes\n',
      'a name with a space and a non-ASCII letter is formatted',
    );
    assert.equal(read(project, '-dash.js'), FORMATTED, 'a name starting with "-" is formatted, not read as an option');
    git(project, 'commit', '-q', '-m', 'names');
    console.log('  ✅ names with spaces, non-ASCII letters or a leading "-" reach Prettier intact');
  }

  // --- the staged set is the globs' set, file for file --------------------
  {
    const kinds = path.join(tmp, 'kinds');
    initProject(kinds);
    write(path.join(kinds, 'package.json'), '{ "name":"kinds" }\n');
    for (const file of [
      'src/components/card/card.component.js',
      'src/pages/home.page.js',
      'src/global.css',
      'src/components/card/card.component.css',
      'styles/outside-src.css',
      'scripts/tool.js',
      '.config/hidden.js',
      'docs/guide.md',
      'data/sample.json',
      'node_modules/dep/index.js',
      'notes.txt',
    ]) {
      const text = file.endsWith('.css')
        ? 'a{color:red}\n'
        : file.endsWith('.md')
          ? '#  Title\n'
          : file.endsWith('.json')
            ? '{"a":1}\n'
            : UNFORMATTED;
      write(path.join(kinds, file), text);
    }
    git(kinds, 'add', '-A', '--force');

    const whole = avenx(kinds, ['format', '--dry-run']);
    const staged = avenx(kinds, ['format', '--staged', '--dry-run']);
    assert.equal(whole.status, 0, whole.output);
    assert.equal(staged.status, 0, staged.output);
    assert.ok(listed(whole.output).length >= 8, whole.output);
    assert.deepEqual(
      listed(staged.output),
      listed(whole.output),
      "staging everything selects exactly the globs' files",
    );
    console.log(
      `  ✅ with every file staged, --staged lists the same ${listed(whole.output).length} files as the globs`,
    );
  }

  // --- a long file list runs in batches, and every batch counts -----------
  {
    const many = path.join(tmp, 'many');
    initProject(many);
    const names = [];
    // About 75 characters a name: 230 of them need two runs of 16,000.
    for (let i = 0; i < 230; i++) {
      names.push(`src/generated/a-component-helper-with-a-fairly-long-file-name-${String(i).padStart(3, '0')}.js`);
    }
    for (const name of names) write(path.join(many, name), FORMATTED);
    git(many, 'add', '-A');
    git(many, 'commit', '-q', '-m', 'many');
    for (const name of names) write(path.join(many, name), `${FORMATTED}// touched\n`);
    git(many, 'add', '-A');

    // Only the last file is unformatted, so only the last batch finds it.
    const last = names[names.length - 1];
    write(path.join(many, last), UNFORMATTED);
    git(many, 'add', last);
    const check = avenx(many, ['format', '--staged', '--check']);
    assert.equal(check.status, 1, `the last batch's unformatted file must fail --check:\n${check.output.slice(-2000)}`);
    assert.ok(check.output.includes(last), check.output.slice(-2000));
    assert.ok(check.output.includes('Checking formatting of staged files'), check.output.slice(0, 500));

    write(path.join(many, names[0]), UNFORMATTED);
    const run = avenx(many, ['format', '--staged']);
    assert.equal(run.status, 0, run.output.slice(-2000));
    assert.equal(read(many, names[0]), FORMATTED, 'a file in the first batch is formatted');
    assert.equal(read(many, last), FORMATTED);
    console.log(
      '  ✅ 230 staged files are formatted in batches, and an unformatted file in the last batch still fails --check',
    );
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
