import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import AvenxCompiler from '../../lib/compiler.js';
import { reportAtlasDiagnostics } from '../../lib/compiler/atlas/diagnostics.js';
import { reportTranslationDiagnostics } from '../../lib/compiler/rules/translations.js';
import { reportRewindDiagnostics } from '../../lib/compiler/rewind/diagnostics.js';
import { cyan, gray, green, red, yellow } from '../colors.js';
import { UsageError } from '../fatal.js';
import { BuildError } from '../../lib/compiler/errors/index.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { AvenxLogger } from '../../lib/core/runtime/AvenxLogger.js';
import { A11Y_WARNING_CODES } from '../../lib/compiler/rules/accessibility.js';
import { watchDirectories } from '../utils.js';
import { toSarif } from '../../lib/compiler/diagnostics/sarif.js';
import {
  DiagnosticChannel,
  createDiagnosticRecord,
  splitCodeFrame,
  stripAnsi,
} from '../../lib/compiler/diagnostics/DiagnosticChannel.js';
import { isAvenxSourceFile } from '../../lib/compiler/build/discovery.js';
import { CHANGED_COVERS, listGitScopeFiles, parseGitScope } from '../gitScope.js';
import { runCheckFix } from './checkFix.js';

export { splitCodeFrame, stripAnsi, createDiagnosticRecord, DiagnosticChannel };

/**
 * Runs a configured lifecycle hook.
 *
 * A hook is part of the build, so a non-zero exit from one fails the build.
 * execSync throws a generic "Command failed" error; it is re-thrown as a coded
 * BuildError so the reason is legible and the CLI can render it like any other
 * build failure.
 * @param {string} phase - 'prebuild' or 'postbuild'.
 * @param {string} command - The shell command to run.
 * @param {string} baseDir - Working directory for the hook.
 * @param {object} [logging] - Invocation logging settings.
 * @throws {BuildError} When the hook exits non-zero.
 */
function runHook(phase, command, baseDir, logging = {}) {
  if (typeof command !== 'string' || command.trim() === '') {
    return;
  }

  const reporter = new AvenxLogger({ formatter: (_level, args) => args, ...logging });
  reporter.info(gray(`🏃 Running ${phase} hook: ${command}...`));

  try {
    execSync(command, { stdio: 'inherit', cwd: baseDir });
  } catch (err) {
    const reason = typeof err.status === 'number' ? `exited with code ${err.status}` : err.message;
    throw new BuildError(AvenxErrorCodes.COMPILER_HOOK_FAILED, phase, reason, command);
  }
}

/**
 * Runs the compiler build along with optional prebuild and postbuild lifecycle hooks.
 *
 * Throws on any failure. The caller turns that into an exit code; nothing here
 * may report success for a build that did not complete.
 * @param {object} cli - AvenxCLI instance containing config and baseDir.
 * @param {object} [options] - Build options.
 * @param {boolean} [options.watch] - True when this build is one cycle of a
 *   long-lived watch session, which is what allows the compilation cache.
 * @returns {object} The compiler's build result.
 * @throws {BuildError} When a hook or the compilation fails.
 */
export function buildProject(cli, options = {}) {
  const hooks = (cli && cli.config && cli.config.hooks) || {};
  const baseDir = (cli && cli.baseDir) || process.cwd();

  runHook('prebuild', hooks.prebuild, baseDir, cli?.config?.logging);

  // `watch` is what lets the compiler reuse cached compilation products, and it
  // is passed only by the commands that keep a process alive across rebuilds.
  // `avenx build` calls this without it and so always builds cold.
  const result = new AvenxCompiler({
    rootDir: cli.config.rootDir || baseDir,
    watch: options.watch === true,
    ...(options.diagnostics ? { diagnostics: options.diagnostics } : {}),
    ...(options.codeSplitting !== undefined ? { codeSplitting: options.codeSplitting } : {}),
  }, cli.config).build();

  runHook('postbuild', hooks.postbuild, baseDir, cli?.config?.logging);

  return result;
}

/**
 * Runs one build and returns its diagnostics alongside the outcome.
 *
 * {@link buildProject} prints diagnostics and throws on failure, which is all
 * `avenx build` needs. A long-lived caller -- the dev server -- needs the same
 * pass as data, so it can put the diagnostics somewhere other than the
 * terminal. The console is wrapped rather than silenced: everything still
 * prints exactly as before, and the structured copies are collected on the
 * side.
 *
 * Never throws: a failed build is reported as `ok: false` with the failure in
 * both `error` and the last diagnostic, because the caller is a watch loop
 * that must survive it.
 * @param {object} cli - AvenxCLI instance containing config and baseDir.
 * @param {object} [options] - Build options, forwarded to {@link buildProject}.
 * @returns {{ok: boolean, result: object|null, error: Error|null, diagnostics: object[]}}
 */
export function runBuildPass(cli, options = {}) {
  const diagnostics = options.diagnostics || [];

  try {
    const result = buildProject(cli, { ...options, diagnostics });
    return { ok: true, result, error: null, diagnostics };
  } catch (error) {
    if (!error.__avenxRecorded) {
      diagnostics.push(createDiagnosticRecord('error', error));
      error.__avenxRecorded = true;
    }
    return { ok: false, result: null, error, diagnostics };
  }
}

/**
 * Cleans the project by deleting the build output directory.
 * @param {object} cli - AvenxCLI instance containing config and baseDir.
 * @param {boolean} [dryRun] - Preview deletion without changing files. Defaults to false.
 */
export function cleanProject(cli, dryRun = false) {
  const distDir = path.join(cli.baseDir, cli.config.distDir);
  if (fs.existsSync(distDir)) {
    if (dryRun) {
      console.log(gray(`[DRY-RUN] Would delete: ${cli.config.distDir}`));
    } else {
      console.log(cyan(`🧹 Cleaning build output directory: ${cli.config.distDir}...`));
      fs.rmSync(distDir, { recursive: true, force: true });
      console.log(green('✅ Clean complete.'));
    }
  } else {
    console.log(cyan(`🧹 Build output directory ${cli.config.distDir} does not exist. Nothing to clean.`));
  }
  if (dryRun) {
    console.log(cyan('🧪 [Dry Run] No files were deleted or modified.'));
  }
}

/**
 * Strips ANSI color escape codes from a message string.
 * @param {string} str
 * @returns {string}
 */
export function parseDiagnostic(severity, args) {
  const firstArg = args && args[0];
  if (firstArg instanceof Error) {
    return createDiagnosticRecord(severity, firstArg);
  }
  if (Array.isArray(args)) {
    return createDiagnosticRecord(severity, null, ...args);
  }
  return createDiagnosticRecord(severity, null, args);
}

/**
 * Helper to get formatted local time string for timestamps (HH:MM:SS format).
 * @returns {string}
 */
function getTimestamp() {
  return new Date().toLocaleTimeString('en-US', { hour12: false });
}

/**
 * Parses `--max-warnings <n>` or `--max-warnings=<n>` from CLI arguments.
 * @param {string[]} [args] - CLI arguments.
 * @returns {number|null} Non-negative warning budget, or null when unset.
 */
function parseMaxWarnings(args = []) {
  let raw;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--max-warnings') {
      if (i + 1 >= args.length || args[i + 1].startsWith('--')) {
        throw new UsageError('--max-warnings requires a non-negative integer.');
      }
      raw = args[i + 1];
      i++;
    } else if (arg.startsWith('--max-warnings=')) {
      raw = arg.slice('--max-warnings='.length);
      if (raw === '') {
        throw new UsageError('--max-warnings requires a non-negative integer.');
      }
    }
  }
  if (raw === undefined) {
    return null;
  }
  if (!/^\d+$/.test(raw)) {
    throw new UsageError(`--max-warnings must be a non-negative integer, not "${raw}".`);
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value)) {
    throw new UsageError(`--max-warnings must be a non-negative integer, not "${raw}".`);
  }
  return value;
}

/**
 * Logs the summary line for a single check pass in human-readable mode.
 * @param {AvenxLogger} reporter - Logger respecting --quiet and config.logging.
 * @param {object} report - Check report from {@link runCheckPass}.
 * @param {string|null} [timestamp] - Optional watch-mode timestamp prefix.
 */
function logCheckSummary(reporter, report, timestamp = null) {
  const prefix = timestamp ? `[${timestamp}] ` : '';

  if (report.exitCode === 1) {
    const totalIssues = report.warningCount + report.errorCount;
    const message = `${prefix}${timestamp ? '❌ ' : ''}Found ${totalIssues} validation issue(s).`;
    if (reporter.shouldLog('info')) {
      console.error(timestamp ? red(message) : `\n${red(message)}`);
    }
    return;
  }

  if (report.exitCode === 2) {
    const message = `${prefix}${timestamp ? '❌ ' : ''}Found ${report.warningCount} warning(s), exceeding --max-warnings ${report.maxWarnings}.`;
    if (reporter.shouldLog('info')) {
      console.error(timestamp ? red(message) : `\n${red(message)}`);
    }
    return;
  }

  if (report.warningCount > 0) {
    const message = `${prefix}⚠ Template validation passed with ${report.warningCount} warning(s).`;
    reporter.info(timestamp ? yellow(message) : yellow(`\n${message}`));
    return;
  }

  reporter.info(green(`${prefix}✓ No template validation issues found.`));
}

/**
 * Parses `avenx check` arguments into flags and positional target paths.
 * @param {string[]} [args] - CLI arguments.
 * @returns {{ isJson: boolean, isWatch: boolean, isSarif: boolean, isStrict: boolean, maxWarnings: number|null, output: string|undefined, rawPaths: string[], gitScope: GitScope|null, isFix: boolean, dryRun: boolean, force: boolean }}
 */
function parseCheckArgs(args = []) {
  const BOOLEAN_FLAGS = new Set([
    '--json',
    '-j',
    '--watch',
    '-w',
    '--sarif',
    '--strict',
    '--strict-a11y',
    '--quiet',
    '-q',
    '--no-color',
    '--no-colors',
    '--staged',
    '--changed',
    '--fix',
    '--dry-run',
    '-d',
    '--force',
    '-f',
  ]);
  const rawPaths = [];
  let output;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--max-warnings') {
      if (i + 1 >= args.length || args[i + 1].startsWith('--')) {
        throw new UsageError('--max-warnings requires a non-negative integer.');
      }
      i++;
      continue;
    }
    if (arg.startsWith('--max-warnings=')) {
      continue;
    }
    if (arg === '--out' || arg === '-o') {
      const next = args[i + 1];
      if (!next || next.startsWith('-')) {
        throw new UsageError('--out requires a file path');
      }
      output = next;
      i++;
      continue;
    }
    if (arg.startsWith('--out=')) {
      output = arg.slice('--out='.length);
      if (!output || output.startsWith('-')) {
        throw new UsageError('--out requires a file path');
      }
      continue;
    }
    if (arg.startsWith('--changed=')) {
      continue;
    }
    if (arg.startsWith('-')) {
      if (!BOOLEAN_FLAGS.has(arg)) {
        throw new UsageError(`Unknown option for "avenx check": ${arg}`, {
          hint: 'Usage: avenx check [paths... | --staged | --changed[=<ref>]] [--json] [--sarif [--out <file>]] [--watch] [--strict] [--max-warnings <n>] [--quiet] [--fix [--dry-run] [--force]]',
        });
      }
      continue;
    }
    rawPaths.push(arg);
  }

  const isJson = args.includes('--json') || args.includes('-j');
  const isWatch = args.includes('--watch') || args.includes('-w');
  const isSarif = args.includes('--sarif');
  const isStrict = args.includes('--strict') || args.includes('--strict-a11y');
  const maxWarnings = parseMaxWarnings(args);

  if (isSarif && (isJson || isWatch)) {
    throw new UsageError('--sarif cannot be combined with --json or --watch');
  }
  if (output !== undefined && !isSarif) {
    throw new UsageError('check --out requires --sarif');
  }

  const gitScope = parseGitScope('check', args);
  if (gitScope && rawPaths.length > 0) {
    throw new UsageError(
      `avenx check: ${gitScope.flag} takes its files from git, so it cannot be combined with paths.`,
      {
        hint:
          gitScope.flag === '--changed'
            ? 'To compare with a ref, write it after "=" (--changed=<ref>). To check the paths, drop --changed.'
            : `Drop the paths to check what git reports, or drop ${gitScope.flag} to check the paths.`,
      },
    );
  }
  if (gitScope && isWatch) {
    throw new UsageError(`avenx check: ${gitScope.flag} cannot be combined with --watch.`);
  }

  const isFix = args.includes('--fix');
  const dryRun = args.includes('--dry-run') || args.includes('-d');
  const force = args.includes('--force') || args.includes('-f');
  if (!isFix && (dryRun || force)) {
    throw new UsageError(`avenx check: ${dryRun ? '--dry-run' : '--force'} only applies to --fix.`, {
      hint: 'Without --fix, "avenx check" writes nothing. Run avenx check --fix --dry-run to preview the fixes.',
    });
  }
  if (isFix && isWatch) {
    throw new UsageError('avenx check: --fix cannot be combined with --watch.');
  }

  return { isJson, isWatch, isSarif, isStrict, maxWarnings, output, rawPaths, gitScope, isFix, dryRun, force };
}

/**
 * Resolves and validates positional path arguments for `avenx check`.
 * @param {string} baseDir - Project root directory.
 * @param {string[]} rawPaths - Positional file or directory arguments.
 * @returns {Set<string>|null} Resolved Avenx source file paths, or null when no paths were given.
 */
function resolveCheckTargets(baseDir, rawPaths) {
  if (!rawPaths || rawPaths.length === 0) {
    return null;
  }

  const projectRoot = path.resolve(baseDir || process.cwd());
  const targetFiles = new Set();

  const collectFromDir = (dir) => {
    let found = 0;
    for (const entry of fs.readdirSync(dir)) {
      const fullPath = path.join(dir, entry);
      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        found += collectFromDir(fullPath);
      } else if (stat.isFile() && isAvenxSourceFile(fullPath)) {
        targetFiles.add(path.resolve(fullPath));
        found++;
      }
    }
    return found;
  };

  for (const rawPath of rawPaths) {
    const resolved = path.resolve(projectRoot, rawPath);
    const rel = path.relative(projectRoot, resolved);
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      throw new UsageError(`Path is outside the project: ${rawPath}`);
    }
    if (!fs.existsSync(resolved)) {
      throw new UsageError(`Path does not exist: ${rawPath}`);
    }
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      const count = collectFromDir(resolved);
      if (count === 0) {
        throw new UsageError(`No Avenx source files found in "${rawPath}".`);
      }
    } else if (stat.isFile()) {
      if (!isAvenxSourceFile(resolved)) {
        throw new UsageError(`Not an Avenx source file: ${rawPath}`, {
          hint: 'Expected a .component.js, .page.js, .bridge.js, .guard.js, or main.app.js file.',
        });
      }
      targetFiles.add(resolved);
    } else {
      throw new UsageError(`Unsupported path: ${rawPath}`);
    }
  }

  return targetFiles;
}

/**
 * Resolves `--staged` / `--changed` to the files a whole-project check reads
 * among those git reports: Avenx source files under `srcDir`, the kinds
 * `avenx check <paths...>` accepts. Anything else git lists (a README, a
 * stylesheet, a test fixture outside `srcDir`) is left out, so a commit that
 * touches none of them selects nothing.
 * @param {object} cli - AvenxCLI instance containing config.
 * @param {string} baseDir - Project root directory.
 * @param {GitScope} scope - The parsed flag.
 * @returns {{ targetFiles: Set<string>, summary: string }} The files, and a
 *   line saying what is checked.
 */
function resolveGitCheckTargets(cli, baseDir, scope) {
  const { files, against } = listGitScopeFiles(baseDir, scope, 'check');
  const srcRoot = path.resolve(baseDir, (cli && cli.config && cli.config.srcDir) || 'src');
  const targetFiles = new Set(
    files.filter((file) => {
      const rel = path.relative(srcRoot, file);
      const outside = rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
      return !outside && isAvenxSourceFile(file);
    }),
  );

  const which = scope.mode === 'staged' ? 'staged Avenx source file' : 'Avenx source file';
  const changed = against === null ? '' : ` changed against ${against}`;
  // An empty --changed set says what it covered, so it cannot pass for a clean
  // result on work the comparison did not see.
  const covers = against === null ? '' : ` ${CHANGED_COVERS}`;
  const summary =
    targetFiles.size === 0
      ? `No ${which}s${changed} to check.${covers}`
      : `Checking ${targetFiles.size} ${which}(s)${changed}.`;
  return { targetFiles, summary };
}

/**
 * Runs a single template check pass and returns structured results.
 * @param {object} cli - AvenxCLI instance containing config and baseDir.
 * @param {string[]} [args] - Command line arguments.
 * @param {object} [options] - Pass options.
 * @param {boolean} [options.watch] - True when this pass is one cycle of
 *   `check --watch`, which is what allows the compilation cache.
 * @param {Set<string>|null} [options.targetFiles] - Pre-resolved target files.
 * @param {Map<string, string>} [options.sourceOverrides] - Component and page
 *   sources to check in place of what is on disk, by absolute path.
 * @returns {{ valid: boolean, errorCount: number, warningCount: number, blockingWarningCount: number, maxWarnings: number|null, warningBudgetExceeded: boolean, exitCode: number, diagnostics: any[] }}
 */
export function runCheckPass(cli, args = [], options = {}) {
  const parsed = parseCheckArgs(args);
  const isJson = parsed.isJson || parsed.isSarif;
  const maxWarnings = parsed.maxWarnings;
  const diagnostics = options.diagnostics || [];
  const baseDir = (cli && cli.baseDir) || (cli && cli.config && cli.config.rootDir) || process.cwd();
  const targetFiles = options.targetFiles !== undefined
    ? options.targetFiles
    : resolveCheckTargets(baseDir, parsed.rawPaths);

  // `--staged` and `--changed` can select no file at all, such as for a commit
  // that touches only a README. Nothing is compiled then, so the pass is clean
  // whatever the rest of the project holds.
  if (targetFiles && targetFiles.size === 0) {
    return {
      valid: true,
      errorCount: 0,
      warningCount: 0,
      blockingWarningCount: 0,
      maxWarnings,
      warningBudgetExceeded: false,
      exitCode: 0,
      diagnostics,
    };
  }

  try {
    const checkConfig = {
      ...cli.config,
      ...(cli.baseDir ? { rootDir: cli.baseDir } : {}),
      watch: options.watch === true,
      diagnostics,
      json: isJson,
      logging: isJson ? { silent: true } : (cli.config && cli.config.logging),
      ...(targetFiles ? { targetFiles } : {}),
      ...(options.sourceOverrides ? { sourceOverrides: options.sourceOverrides } : {}),
    };

    const compiler = new AvenxCompiler(checkConfig, cli.loadedProjectConfig);
    const model = compiler.analyze({ targetFiles });

    for (const failure of model.errors) {
      const message = `[${failure.code}] ${failure.message}`;
      if (!isJson) {
        console.error(red(`❌ ${message}`));
      }
    }

    reportAtlasDiagnostics(model, checkConfig);
    compiler.reportUnusedComponents();
    reportRewindDiagnostics(model, checkConfig);
    reportTranslationDiagnostics(model, checkConfig);
  } catch (err) {
    if (!err.__avenxRecorded) {
      diagnostics.push(createDiagnosticRecord('error', err));
      err.__avenxRecorded = true;
    }
    if (!isJson) {
      console.error(red(`❌ ${err.message || err}`));
    }
  }

  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;
  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const a11yWarningCount = diagnostics.filter(
    (d) => d.severity === 'warning' && A11Y_WARNING_CODES.has(d.code),
  ).length;

  const isStrict = args.includes('--strict') || args.includes('--strict-a11y');
  const blockingWarningCount = isStrict ? a11yWarningCount : 0;
  const warningBudgetExceeded = maxWarnings !== null && warningCount > maxWarnings;
  const exitCode = errorCount > 0 || blockingWarningCount > 0 ? 1 : warningBudgetExceeded ? 2 : 0;

  return {
    valid: exitCode === 0,
    errorCount,
    warningCount,
    blockingWarningCount,
    maxWarnings,
    warningBudgetExceeded,
    exitCode,
    diagnostics,
  };
}

/**
 * Validates template files without building.
 * Supports --watch / -w for continuous watching and template linting.
 * @param {object} cli - AvenxCLI instance containing config and baseDir.
 * @param {string[]} [args] - Additional command line arguments.
 * @returns {object|fs.FSWatcher|Promise<object>|undefined} Diagnostic report or watcher instance;
 *   with `--fix`, a promise of the report, because it may ask before writing.
 */
export function checkProject(cli, args = []) {
  const reporter = new AvenxLogger({ formatter: (_level, args) => args, ...cli?.config?.logging });
  const { isJson, isWatch, isSarif, output, rawPaths, gitScope, isFix, dryRun, force } = parseCheckArgs(args);
  const baseDir = (cli && cli.baseDir) || (cli && cli.config && cli.config.rootDir) || process.cwd();
  const gitTargets = gitScope ? resolveGitCheckTargets(cli, baseDir, gitScope) : null;
  const targetFiles = gitTargets ? gitTargets.targetFiles : resolveCheckTargets(baseDir, rawPaths);

  if (isWatch) {
    const srcDir = (cli && cli.config && cli.config.srcDir) || 'src';
    const srcPath = path.join((cli && cli.baseDir) || process.cwd(), srcDir);

    reporter.info(cyan(`[${getTimestamp()}] 👀 Watching for template changes in ${srcDir}/...`));

    const executeCheck = () => {
      const timestamp = getTimestamp();
      const report = runCheckPass(cli, args, { watch: true, targetFiles });

      if (isJson) {
        const jsonReport = {
          timestamp,
          ...report,
        };
        console.log(JSON.stringify(jsonReport, null, 2));
      } else {
        logCheckSummary(reporter, report, timestamp);
      }
      return report;
    };

    // Initial check
    const initialReport = executeCheck();

    if (!fs.existsSync(srcPath)) {
      console.error(red(`❌ Source directory does not exist: ${srcPath}`));
      return initialReport;
    }

    let timeout;
    const templateDirs = [(cli && cli.config && cli.config.templatesDir) || '.avenxtemplates', 'templates'];
    const watcher = watchDirectories(
      [srcPath, ...templateDirs.map((dir) => path.join((cli && cli.baseDir) || process.cwd(), dir))],
      (_eventType, filename) => {
        clearTimeout(timeout);
        timeout = setTimeout(() => {
          const fileMsg = filename ? ` in ${filename}` : '';
          reporter.info(`\n${cyan(`[${getTimestamp()}] 📄 Change detected${fileMsg}. Re-checking templates...`)}`);
          executeCheck();
        }, 100);
      },
    );

    const cleanup = () => {
      reporter.info(`\n${gray('Stopping template check watcher...')}`);
      clearTimeout(timeout);
      if (watcher) watcher.close();
      if (!cli || !cli._noExit) {
        process.exit(0);
      }
    };

    process.on('SIGINT', cleanup);

    if (cli) {
      cli._watcher = watcher;
    }

    return watcher;
  }

  // Single-pass mode
  if (gitTargets && !isJson && !isSarif) {
    reporter.info(gitTargets.targetFiles.size === 0 ? green(`✓ ${gitTargets.summary}`) : cyan(gitTargets.summary));
  }
  const finish = (report) => {
    if (isJson || isSarif) {
      const serialized = JSON.stringify(isSarif ? toSarif(report, cli?.baseDir) : report, null, 2);
      if (output) {
        fs.writeFileSync(path.resolve(cli?.baseDir || process.cwd(), output), serialized + '\n');
      } else {
        // A synchronous write keeps large piped reports complete before process.exit.
        fs.writeFileSync(1, serialized + '\n');
      }
    } else if (!gitTargets || gitTargets.targetFiles.size > 0) {
      logCheckSummary(reporter, report);
    }
    process.exitCode = report.exitCode;
    if (!cli || !cli._noExit) {
      process.exit(report.exitCode);
    }
    return report;
  };

  if (!isFix) return finish(runCheckPass(cli, args, { targetFiles }));
  return runCheckFix({
    baseDir,
    config: cli.config,
    dryRun,
    force,
    targetFiles,
    staged: gitScope?.mode === 'staged',
    machineReadable: isJson || isSarif,
    reporter,
    check: (options) => runCheckPass(cli, args, { targetFiles, ...options }),
  }).then(finish);
}
