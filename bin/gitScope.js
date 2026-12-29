/**
 * @file gitScope.js
 * @description `--staged` and `--changed[=<ref>]` for `avenx check` and
 * `avenx format`: the files git reports, so a pre-commit hook or a pull
 * request job reads what changed instead of the whole project.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { UsageError } from './fatal.js';

/**
 * What `--changed` compares with when it names no ref and the current branch
 * has no upstream, in order. `origin/HEAD` is the remote's default branch as
 * `git clone` records it. A CI checkout records none, and a repository that
 * was never pushed has no remote at all, so the usual default branch names
 * follow, the remote's copy first because that is what a pull request targets.
 * @type {string[]}
 */
const DEFAULT_BRANCH_REFS = [
  'refs/remotes/origin/HEAD',
  'refs/remotes/origin/main',
  'refs/remotes/origin/master',
  'refs/heads/main',
  'refs/heads/master',
];

/**
 * What `--changed` covers, added to the line `check` and `format` print when
 * it selects no file, so an empty set reads as nothing having changed rather
 * than as work the comparison could not see.
 * @type {string}
 */
export const CHANGED_COVERS = 'That covers committed, staged and unstaged changes, not untracked files.';

/**
 * A set of files taken from git.
 * @typedef {object} GitScope
 * @property {'staged'|'changed'} mode - `--staged` or `--changed`.
 * @property {string|null} ref - The ref after `--changed=`, or null for the default.
 * @property {string} flag - The flag as typed, for messages.
 */

/**
 * Reads `--staged` and `--changed[=<ref>]` from a command's arguments.
 * @param {string} command - The command, for messages: `check` or `format`.
 * @param {string[]} [args] - The command's arguments.
 * @returns {GitScope|null} The scope, or null when neither flag was passed.
 * @throws {UsageError} When both are passed, or `--changed=` names no ref.
 */
export function parseGitScope(command, args = []) {
  /** @type {GitScope|null} */
  let scope = null;
  for (const arg of args) {
    /** @type {GitScope|null} */
    let next = null;
    if (arg === '--staged') {
      next = { mode: 'staged', ref: null, flag: arg };
    } else if (arg === '--changed') {
      next = { mode: 'changed', ref: null, flag: arg };
    } else if (arg.startsWith('--changed=')) {
      const ref = arg.slice('--changed='.length);
      // A ref starting with "-" would reach git as an option.
      if (ref === '' || ref.startsWith('-')) {
        throw new UsageError(`avenx ${command}: ${arg} does not name a branch, tag or commit.`, {
          hint: 'Write the ref after "=", as in --changed=main, or pass --changed alone to compare with the upstream branch.',
        });
      }
      next = { mode: 'changed', ref, flag: arg };
    }
    if (next === null) continue;
    if (scope !== null && scope.flag !== next.flag) {
      throw new UsageError(`avenx ${command}: pass either ${scope.flag} or ${next.flag}, not both.`);
    }
    scope = next;
  }
  return scope;
}

/**
 * Runs git in `cwd`, collecting its output instead of letting it reach the
 * terminal: outside a repository git prints `fatal: not a git repository`,
 * which would sit above the message that explains it.
 * @param {string} cwd - Directory to run in.
 * @param {string[]} args - Git arguments.
 * @returns {{ ok: boolean, stdout: string, stderr: string }} The outcome.
 * @throws {Error} When git cannot be started at all (`ENOENT` when it is not installed).
 */
function runGit(cwd, args) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    // A branch can change thousands of files; the default 1 MB would cut the list off.
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return { ok: result.status === 0, stdout: result.stdout || '', stderr: result.stderr || '' };
}

/**
 * Resolves a ref to the commit it names.
 * @param {string} cwd - Directory inside the repository.
 * @param {string} ref - A branch, tag, commit or full ref name.
 * @returns {string|null} The commit id, or null when the ref names no commit.
 */
function resolveCommit(cwd, ref) {
  const result = runGit(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  return result.ok ? result.stdout.trim() : null;
}

/**
 * A full ref name as people write it: `origin/main` for `refs/remotes/origin/main`.
 * @param {string} ref - A full ref name.
 * @returns {string} The short name.
 */
function shortRefName(ref) {
  return ref.replace(/^refs\/(?:heads|remotes|tags)\//, '');
}

/**
 * Picks what `--changed` compares with when it names no ref: the current
 * branch's upstream, else the first of {@link DEFAULT_BRANCH_REFS} that exists.
 * @param {string} cwd - Directory inside the repository.
 * @param {string} label - The command and flag, for messages.
 * @returns {{ commit: string, name: string }} The commit, and the name to show.
 * @throws {UsageError} When there is neither.
 */
function findDefaultBase(cwd, label) {
  const upstream = runGit(cwd, ['rev-parse', '--symbolic-full-name', '@{upstream}']);
  const upstreamRef = upstream.ok ? upstream.stdout.trim() : '';
  for (const ref of upstreamRef ? [upstreamRef, ...DEFAULT_BRANCH_REFS] : DEFAULT_BRANCH_REFS) {
    const commit = resolveCommit(cwd, ref);
    if (commit === null) continue;
    let name = ref;
    if (ref === 'refs/remotes/origin/HEAD') {
      const target = runGit(cwd, ['symbolic-ref', '--quiet', ref]);
      if (target.ok && target.stdout.trim()) name = target.stdout.trim();
    }
    return { commit, name: shortRefName(name) };
  }
  throw new UsageError(
    `${label}: the current branch has no upstream, and no default branch (origin/HEAD, main or master) was found to compare with.`,
    { hint: 'Name the ref to compare with, as in --changed=origin/main.' },
  );
}

/**
 * Whether a path is a regular file on disk now.
 * @param {string} file - Absolute path.
 * @returns {boolean} True for a file, false for anything else or nothing.
 */
function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * The usage error for a git call that failed: git's first line, without its
 * `fatal:` prefix.
 * @param {string} label - The command and flag, for the message.
 * @param {string} stderr - What git printed.
 * @returns {UsageError} The error to throw.
 */
function gitFailure(label, stderr) {
  const reason = stderr.split(/\r?\n/).find((line) => line.trim() !== '') || 'git exited with an error';
  return new UsageError(`${label}: git could not list the files (${reason.replace(/^(?:fatal|error): /, '').trim()}).`);
}

/**
 * Lists the files a git scope selects, as absolute paths under `baseDir`.
 *
 * `--staged` compares the index with `HEAD`. `--changed` compares the working
 * tree with the commit the branch left the base at (their merge base), so the
 * branch's commits, staged changes and unstaged edits all count: a pre-commit
 * hook runs before the commit exists. A file git does not track yet is in
 * neither diff.
 *
 * Git is asked from `baseDir` with `--relative`, so a project in a
 * subdirectory of its repository sees only its own files, and with `-z`, so a
 * name git would otherwise quote (a space, a non-ASCII letter) arrives as it
 * is on disk. Only added, copied, modified and renamed files count
 * (`--diff-filter=ACMR`): a deleted file leaves nothing to read, and so does
 * a file staged and then deleted, which is why a path that is no longer a
 * file is dropped as well.
 * @param {string} baseDir - The project root.
 * @param {GitScope} scope - The parsed flag.
 * @param {string} command - The command, for messages: `check` or `format`.
 * @returns {{ files: string[], against: string|null }} The files, and for
 *   `--changed` the name of the ref they were compared with.
 * @throws {UsageError} Outside a git repository, without git, or when the
 *   comparison cannot be made.
 */
export function listGitScopeFiles(baseDir, scope, command) {
  const label = `avenx ${command} ${scope.flag}`;
  const wholeProject = {
    hint: `Run "avenx ${command}" without ${scope.mode === 'staged' ? '--staged' : '--changed'} to ${command} the whole project.`,
  };

  let inside;
  try {
    inside = runGit(baseDir, ['rev-parse', '--is-inside-work-tree']);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new UsageError(`${label} reads its files from git, and git was not found.`, wholeProject);
    }
    throw error;
  }
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    throw new UsageError(`${label}: the project is not in a git repository.`, wholeProject);
  }

  const diff = ['diff', '--name-only', '-z', '--diff-filter=ACMR', '--relative'];
  let against = null;
  if (scope.mode === 'staged') {
    diff.push('--cached');
  } else {
    if (resolveCommit(baseDir, 'HEAD') === null) {
      throw new UsageError(`${label}: the repository has no commits yet, so there is nothing to compare with.`, {
        hint: 'Use --staged for the files staged for the first commit.',
      });
    }
    let base;
    if (scope.ref === null) {
      base = findDefaultBase(baseDir, label);
    } else {
      const commit = resolveCommit(baseDir, scope.ref);
      if (commit === null) {
        throw new UsageError(`${label}: "${scope.ref}" is not a branch, tag or commit in this repository.`, {
          hint: 'A remote branch has to be fetched first, as in git fetch origin main.',
        });
      }
      base = { commit, name: scope.ref };
    }
    against = base.name;
    // Commit ids, never the ref as typed, so nothing here can read as an option.
    const mergeBase = runGit(baseDir, ['merge-base', base.commit, 'HEAD']);
    if (!mergeBase.ok) {
      // Two histories that never meet: git exits 1 and prints nothing.
      if (mergeBase.stderr.trim() === '') {
        throw new UsageError(`${label}: ${against} and HEAD have no common history in this clone.`, {
          hint: 'A shallow clone lacks the history to compare; fetch it first (with actions/checkout, set fetch-depth: 0).',
        });
      }
      throw gitFailure(label, mergeBase.stderr);
    }
    // One commit and no second: git compares it with the working tree.
    diff.push(mergeBase.stdout.trim());
  }
  diff.push('--');

  const listed = runGit(baseDir, diff);
  if (!listed.ok) throw gitFailure(label, listed.stderr);

  const files = listed.stdout
    .split('\0')
    .filter((file) => file !== '')
    .map((file) => path.resolve(baseDir, file))
    .filter(isFile);
  return { files, against };
}

/**
 * Lists files whose content on disk is not in git's index: edited since they
 * were staged or committed, or never added. `git restore` cannot bring that
 * content back, and `git add` would stage more than was staged before.
 * @param {string} baseDir - The project root.
 * @param {string[]} files - Absolute paths to look at.
 * @returns {Set<string>|null} Those of `files` with such content, or null when
 *   git cannot say: outside a repository, or without git.
 */
export function listUnstagedFiles(baseDir, files) {
  /** @type {Set<string>} */
  const unstaged = new Set();
  try {
    const tracked = new Set(splitPaths(baseDir, ['ls-files', '-z']));
    const modified = new Set(splitPaths(baseDir, ['diff', '--name-only', '-z', '--relative', '--']));
    for (const file of files) {
      if (modified.has(file) || !tracked.has(file)) unstaged.add(file);
    }
  } catch {
    return null;
  }
  return unstaged;
}

/**
 * Runs a git command that prints NUL-separated paths.
 * @param {string} baseDir - The project root.
 * @param {string[]} args - Git arguments.
 * @returns {string[]} The paths, absolute.
 * @throws {Error} When git cannot be started or refuses.
 */
function splitPaths(baseDir, args) {
  const result = runGit(baseDir, args);
  if (!result.ok) throw new Error(result.stderr.trim());
  return result.stdout
    .split('\0')
    .filter((file) => file !== '')
    .map((file) => path.resolve(baseDir, file));
}

/**
 * Stages one file as it is on disk.
 * @param {string} baseDir - The project root.
 * @param {string} file - Absolute path.
 * @returns {boolean} Whether git accepted it.
 */
export function stageFile(baseDir, file) {
  return runGit(baseDir, ['--literal-pathspecs', 'add', '--', path.relative(baseDir, file)]).ok;
}
