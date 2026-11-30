/**
 * @file initGitFlag.test.js
 * @description `avenx init --git` initializes a repository and makes the first commit.
 *
 * The flag is off by default. Git being missing, or the directory already
 * being inside a repository, is a note rather than an error.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert';
import { execSync, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.join(__dirname, '../../bin/avenx.js');

const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-init-git-'));

const gitIdentity = {
  GIT_AUTHOR_NAME: 'Avenx Test',
  GIT_AUTHOR_EMAIL: 'avenx@example.com',
  GIT_COMMITTER_NAME: 'Avenx Test',
  GIT_COMMITTER_EMAIL: 'avenx@example.com',
};

/**
 * Runs the CLI in a directory.
 * @param {string[]} args - CLI arguments.
 * @param {string} cwd - Working directory.
 * @param {NodeJS.ProcessEnv} [env] - Extra environment variables.
 * @returns {{status: number, output: string}} The result.
 */
function avenx(args, cwd, env = {}) {
  const res = spawnSync(process.execPath, [BIN_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', ...gitIdentity, ...env },
  });
  return { status: res.status, output: (res.stdout || '') + (res.stderr || '') };
}

/**
 * Makes an empty working directory under the test root.
 * @param {string} name - Directory name.
 * @returns {string} Its path.
 */
function workspace(name) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  return dir;
}

/**
 * Runs a git command in a directory.
 * @param {string} cwd - Working directory.
 * @param {string} command - Git arguments after `git`.
 * @returns {string} Trimmed stdout.
 */
function git(cwd, command) {
  return execSync(`git ${command}`, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...gitIdentity },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

try {
  console.log('🧪 Testing avenx init --git...');

  // --git leaves a repository with one commit of the scaffold and a clean tree.
  {
    const cwd = workspace('with-flag');
    const result = avenx(['init', 'my-app', '--yes', '--git'], cwd);
    assert.strictEqual(result.status, 0, `init --git should succeed:\n${result.output}`);
    const project = path.join(cwd, 'my-app');
    assert.ok(fs.existsSync(path.join(project, 'src/main.app.js')), 'the project should be scaffolded');
    assert.ok(fs.existsSync(path.join(project, '.git')), 'a git repository should be created');
    assert.strictEqual(git(project, 'rev-list --count HEAD'), '1', 'there should be exactly one commit');
    assert.strictEqual(
      git(project, 'log -1 --pretty=%s'),
      'Initial commit from avenx init',
      'the commit message should come from init',
    );
    assert.strictEqual(git(project, 'status --porcelain'), '', 'git status --porcelain should be empty');
    const files = git(project, 'ls-files');
    assert.match(files, /\.gitignore/, 'the scaffolded .gitignore should be in the commit');
    assert.match(files, /src\/main\.app\.js/, 'the scaffold should be in the commit');
    assert.doesNotMatch(files, /node_modules/, 'node_modules should not be in the commit');
  }

  // Without --git, init behaves as today: no repository.
  {
    const cwd = workspace('without-flag');
    const result = avenx(['init', 'my-app', '--yes'], cwd);
    assert.strictEqual(result.status, 0, `init without --git should succeed:\n${result.output}`);
    const project = path.join(cwd, 'my-app');
    assert.ok(fs.existsSync(path.join(project, 'src/main.app.js')), 'the project should be scaffolded');
    assert.ok(!fs.existsSync(path.join(project, '.git')), 'no repository should be created');
  }

  // Inside an existing repository, --git skips initialisation and does not commit.
  {
    const cwd = workspace('inside-repo');
    git(cwd, 'init');
    fs.writeFileSync(path.join(cwd, 'README.md'), 'parent\n');
    git(cwd, 'add -A');
    git(cwd, 'commit -m parent');
    const before = git(cwd, 'rev-list --count HEAD');

    const result = avenx(['init', 'my-app', '--yes', '--git'], cwd);
    assert.strictEqual(result.status, 0, `init --git inside a repo should still succeed:\n${result.output}`);
    assert.match(
      result.output,
      /already inside a git repository/i,
      `should explain that git init was skipped:\n${result.output}`,
    );
    const project = path.join(cwd, 'my-app');
    assert.ok(fs.existsSync(path.join(project, 'src/main.app.js')), 'the project should still be scaffolded');
    assert.ok(!fs.existsSync(path.join(project, '.git')), 'a nested repository should not be created');
    assert.strictEqual(git(cwd, 'rev-list --count HEAD'), before, 'the parent repository should not gain a commit');
  }

  // With git unavailable, the scaffold still succeeds and exits 0 with a note.
  {
    const cwd = workspace('no-git');
    const emptyBin = fs.mkdtempSync(path.join(root, 'empty-bin-'));
    const result = avenx(['init', 'my-app', '--yes', '--git'], cwd, { PATH: emptyBin });
    assert.strictEqual(result.status, 0, `init --git without git should still succeed:\n${result.output}`);
    assert.match(result.output, /git is unavailable/i, `should note that git was unavailable:\n${result.output}`);
    const project = path.join(cwd, 'my-app');
    assert.ok(fs.existsSync(path.join(project, 'src/main.app.js')), 'the project should still be scaffolded');
    assert.ok(!fs.existsSync(path.join(project, '.git')), 'no repository should be left behind');
  }

  // --dry-run --git reports the git commands and writes nothing.
  {
    const cwd = workspace('dry-run');
    const result = avenx(['init', 'my-app', '--yes', '--git', '--dry-run'], cwd);
    assert.strictEqual(result.status, 0, `init --git --dry-run should succeed:\n${result.output}`);
    assert.match(result.output, /\[Dry Run\]/, result.output);
    assert.match(result.output, /git init/, `dry-run should mention git init:\n${result.output}`);
    assert.match(result.output, /git add -A/, `dry-run should mention git add:\n${result.output}`);
    assert.match(
      result.output,
      /git commit -m "Initial commit from avenx init"/,
      `dry-run should mention the commit:\n${result.output}`,
    );
    assert.ok(!fs.existsSync(path.join(cwd, 'my-app')), 'dry-run must not create the project directory');
  }

  console.log('  ✅ init --git, its absence, an existing repo, missing git and dry-run behave');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
