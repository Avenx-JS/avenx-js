import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { UsageError } from '../fatal.js';
import { CHANGED_COVERS, listGitScopeFiles, parseGitScope } from '../gitScope.js';

const PRETTIER_PLUGIN_SPECIFIER = 'avenx-core/tooling/prettierPlugin';

/**
 * The files `avenx format` gives Prettier. With `--staged` or `--changed` the
 * files git reports are given instead, those of them these globs match.
 * @type {string[]}
 */
const FORMAT_GLOBS = ['src/**/*.component.js', 'src/**/*.page.js', 'src/**/*.css', '**/*.js', '**/*.md', '**/*.json'];

/**
 * Turns one of {@link FORMAT_GLOBS} into a regular expression over a path
 * relative to the project root, with `/` separators. Only the syntax those
 * globs use is understood: a `**` segment for any number of directories, and
 * `*` for any part of one name.
 * @param {string} glob - A glob from FORMAT_GLOBS.
 * @returns {RegExp} The matcher.
 */
function globToRegExp(glob) {
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const source = glob
    .split('/')
    .map((segment) => (segment === '**' ? '(?:[^/]+/)*' : `${segment.split('*').map(escape).join('[^/]*')}/`))
    .join('');
  return new RegExp(`^${source.slice(0, -1)}$`);
}

const FORMAT_GLOB_PATTERNS = FORMAT_GLOBS.map(globToRegExp);

/**
 * Explicit file arguments Prettier gets in one run. Windows refuses a command
 * line over 32,767 characters, which a branch changing some hundreds of files
 * would pass, so a longer list is formatted in several runs.
 */
const MAX_FILE_ARGUMENT_CHARS = 16000;

/**
 * Splits explicit file arguments into runs that each fit a command line.
 * @param {string[]} files - File arguments.
 * @returns {string[][]} The runs, in order.
 */
function toArgumentBatches(files) {
  const batches = [];
  let batch = [];
  let length = 0;
  for (const file of files) {
    // A separator and the quotes a name with a space gets.
    const cost = file.length + 3;
    if (batch.length > 0 && length + cost > MAX_FILE_ARGUMENT_CHARS) {
      batches.push(batch);
      batch = [];
      length = 0;
    }
    batch.push(file);
    length += cost;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

/**
 * Checks whether a package specifier can be resolved from `baseDir`.
 * @param {string} baseDir - Directory to resolve from.
 * @param {string} specifier - Package or subpath specifier.
 * @returns {boolean} True when Node module resolution finds it from `baseDir`.
 */
function canResolveFrom(baseDir, specifier) {
  try {
    createRequire(path.join(baseDir, 'package.json')).resolve(specifier);
    return true;
  } catch {
    return false;
  }
}

/**
 * Strips `avenx-core/tooling/prettierPlugin` from a `.prettierrc` plugin array
 * when `avenx-core` is not installed in `baseDir`, writing a temporary config
 * so Prettier does not fail while `--plugin` already supplies the framework copy.
 * @param {string} baseDir - Project directory Prettier runs against.
 * @returns {{ configPath: string|null, cleanup: function(): void}} Temp config path and cleanup callback.
 */
function resolvePrettierConfigOverride(baseDir) {
  const noop = { configPath: null, cleanup: () => {} };
  if (canResolveFrom(baseDir, PRETTIER_PLUGIN_SPECIFIER)) {
    return noop;
  }

  for (const name of ['.prettierrc', '.prettierrc.json']) {
    const candidate = path.join(baseDir, name);
    if (!fs.existsSync(candidate)) continue;
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
    } catch {
      return noop;
    }
    if (!parsed || typeof parsed !== 'object') return noop;

    let changed = false;
    const strip = (list) => {
      if (!Array.isArray(list)) return list;
      const filtered = list.filter((entry) => entry !== PRETTIER_PLUGIN_SPECIFIER);
      if (filtered.length !== list.length) changed = true;
      return filtered;
    };

    const next = { ...parsed };
    if (Array.isArray(next.plugins)) {
      const remaining = strip(next.plugins);
      if (remaining.length > 0) next.plugins = remaining;
      else delete next.plugins;
    }
    if (Array.isArray(next.overrides)) {
      next.overrides = next.overrides.map((entry) => {
        if (!entry || !Array.isArray(entry.plugins)) return entry;
        const remaining = strip(entry.plugins);
        const copy = { ...entry };
        if (remaining.length > 0) copy.plugins = remaining;
        else delete copy.plugins;
        return copy;
      });
    }

    if (!changed) return noop;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-prettierrc-'));
    const configPath = path.join(tmpDir, '.prettierrc.json');
    fs.writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`);
    return {
      configPath,
      cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
    };
  }

  return noop;
}

/**
 * Resolves the Prettier entry point to run with the current Node binary.
 *
 * `npx prettier` is not spawnable portably: Node refuses to spawn `.cmd`
 * files without a shell (the CVE-2024-27980 hardening), so
 * `execFileSync('npx.cmd', ..., { shell: false })` fails with EINVAL on
 * Windows, and `shell: true` would concatenate the glob arguments unescaped.
 * Running Prettier's entry point with the same Node binary that is running
 * the CLI sidesteps both and works on every platform.
 *
 * The project's own Prettier wins when it has one, so a project can pin a
 * different version than the framework; otherwise the framework's own
 * dependency is used, which is the version the plugin is developed against.
 * @param {string} baseDir - The project directory Prettier runs against.
 * @param {string} frameworkDir - The framework installation directory.
 * @returns {string} Absolute path to Prettier's entry point.
 */
function resolvePrettierBin(baseDir, frameworkDir) {
  const localBin = path.join(baseDir, 'node_modules', 'prettier', 'bin', 'prettier.cjs');
  const frameworkBin = path.join(frameworkDir, 'node_modules', 'prettier', 'bin', 'prettier.cjs');
  return fs.existsSync(localBin) ? localBin : frameworkBin;
}

/**
 * Formats the project's source files with Prettier.
 *
 * The glob list names every file kind an Avenx project may contain, and a
 * project is free to contain only some of them -- a blank scaffold has no
 * components, no pages, no CSS and no Markdown. Prettier treats a glob that
 * matches nothing as an error and exits non-zero, so without the flag below
 * `avenx format` fails in CI and pre-commit hooks on any project that happens
 * to lack one of these file kinds, while reporting "Formatting failed" over a
 * run that formatted everything it found. `--no-error-on-unmatched-pattern`
 * makes Prettier skip the empty globs instead; a glob that matches files is
 * still formatted, and a genuine failure -- a syntax error, a plugin crash --
 * still exits non-zero through the status propagation below.
 * With `--dry-run` Prettier lists the files that would change and writes
 * nothing. Prettier exits 1 in that case; a dry run treats that status as
 * "files would change" and still exits 0, so existing scripts that run
 * `avenx format --dry-run` are not broken. Only a genuine failure exits non-zero.
 * With `--check` Prettier lists the files that are not formatted, writes
 * nothing, and exits 1 when any is found, so CI and pre-commit hooks fail.
 * `--staged` and `--changed[=<ref>]` replace the globs with the files git
 * reports that the globs match. Nothing else is touched, so a hook formats
 * the commit and not the tree, and a set with no such file exits 0 without
 * running Prettier.
 * The global `--no-color` / `--no-colors` flags are accepted as well; they are
 * read by the color helpers, not here. Any other flag is rejected rather than
 * ignored, so a typo such as `--wirte` cannot silently format in place.
 * @param {object} cli - AvenxCLI instance containing baseDir and frameworkDir.
 * @param {string[]} [args] - Command arguments: `--dry-run` / `-d` or `--check`,
 *   and `--staged` or `--changed[=<ref>]`.
 * @returns {void}
 */
export function runFormat(cli, args = []) {
  const allowedFlags = ['--dry-run', '-d', '--check', '--staged', '--changed', '--no-color', '--no-colors'];
  const unknownFlags = args.filter(
    (arg) => arg.startsWith('-') && !allowedFlags.includes(arg) && !arg.startsWith('--changed='),
  );
  if (unknownFlags.length > 0) {
    console.error(`Unknown option(s) for avenx format: ${unknownFlags.join(', ')}`);
    console.error('Usage: avenx format [--staged | --changed[=<ref>]] [--dry-run | --check]');
    process.exitCode = 1;
    return;
  }

  const dryRun = args.includes('--dry-run') || args.includes('-d');
  const check = args.includes('--check');
  if (dryRun && check) {
    console.error('avenx format: use either --dry-run or --check, not both.');
    process.exitCode = 1;
    return;
  }

  const scope = parseGitScope('format', args);
  /** @type {string[]|null} */
  let files = null;
  let subject = 'project files';
  if (scope) {
    // A word after the flag is not ignored: "--changed develop" would
    // otherwise format against the default branch instead of develop.
    const extra = args.filter((arg) => !arg.startsWith('-'));
    if (extra.length > 0) {
      throw new UsageError(
        `avenx format: ${scope.flag} takes its files from git, so it takes no other arguments ("${extra.join('", "')}").`,
        {
          hint: scope.flag === '--changed' ? 'To compare with a ref, write it after "=" (--changed=<ref>).' : undefined,
        },
      );
    }
    const listed = listGitScopeFiles(cli.baseDir, scope, 'format');
    files = listed.files
      .map((file) => path.relative(cli.baseDir, file).split(path.sep).join('/'))
      .filter((file) => FORMAT_GLOB_PATTERNS.some((pattern) => pattern.test(file)));
    // No count: Prettier still skips what .prettierignore names, so a count
    // here could name files it never reads. It lists the ones it does.
    subject = scope.mode === 'staged' ? 'staged files' : `files changed against ${listed.against}`;
    if (files.length === 0) {
      console.log(`No ${subject} to format.${scope.mode === 'changed' ? ` ${CHANGED_COVERS}` : ''}`);
      return;
    }
  }

  if (check) {
    console.log(
      files
        ? `Checking formatting of ${subject} (no files will be written)...`
        : 'Checking project formatting (no files will be written)...',
    );
  } else {
    console.log(dryRun ? `Checking ${subject} (dry run)...` : `Formatting ${subject}...`);
  }

  const configOverride = resolvePrettierConfigOverride(cli.baseDir);
  try {
    const pluginPath = path.join(cli.frameworkDir, 'lib', 'core', 'tooling', 'prettierPlugin.js');
    const prettierArgs = [
      resolvePrettierBin(cli.baseDir, cli.frameworkDir),
      ...(configOverride.configPath ? ['--config', configOverride.configPath] : []),
      '--plugin',
      pluginPath,
      '--no-error-on-unmatched-pattern',
      check ? '--check' : dryRun ? '--list-different' : '--write',
    ];

    // An explicit file starts with "./", so a name such as "-x.js" cannot
    // read as an option.
    const batches = files ? toArgumentBatches(files.map((file) => `./${file}`)) : [FORMAT_GLOBS];
    const failures = [];
    for (const batch of batches) {
      try {
        execFileSync(process.execPath, [...prettierArgs, ...batch], {
          cwd: cli.baseDir,
          stdio: 'inherit',
          shell: false,
        });
      } catch (error) {
        failures.push(error);
      }
    }
    // Every run finishes before anything is reported, and a genuine failure
    // outranks the status 1 that --dry-run and --check use to list files.
    if (failures.length > 0) {
      throw failures.find((error) => !((dryRun || check) && error?.status === 1)) || failures[0];
    }

    if (check) {
      console.log('All matched files are formatted; no files were written.');
    } else {
      console.log(dryRun ? 'Dry run completed; no files were written.' : 'Formatting completed successfully.');
    }
  } catch (error) {
    if (dryRun && error?.status === 1) {
      console.log('Files listed above would change; no files were written.');
      return;
    }

    if (check && error?.status === 1) {
      // Plain "avenx format" would rewrite the whole project, not what was checked.
      const fix = scope ? `avenx format ${scope.flag}` : 'avenx format';
      console.error(`Files listed above are not formatted; run "${fix}" to fix them.`);
      process.exitCode = 1;
      return;
    }

    console.error('Formatting failed.');

    if (error?.status !== undefined) {
      process.exitCode = error.status || 1;
    } else {
      process.exitCode = 1;
    }
  } finally {
    configOverride.cleanup();
  }
}
