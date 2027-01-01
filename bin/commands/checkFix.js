/**
 * @file checkFix.js
 * @description `avenx check --fix`: plans the certain fixes in memory, writes
 * them, and hands back a report of what is left.
 *
 * Everything is decided before anything is written. The fixes are planned on
 * the text in memory, checked there, and only then put on disk, so
 * `--dry-run` goes through the same steps and stops before the last one.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fixSource } from '../../lib/compiler/fixes/index.js';
import { collectComponentNames, isComponentSource, isPageSource } from '../../lib/compiler/build/discovery.js';
import { getDiagnostic } from '../../lib/core/diagnostics/catalogue.js';
import { bold, cyan, gray, green, red, yellow } from '../colors.js';
import { listUnstagedFiles, stageFile } from '../gitScope.js';
import { createPromptSession } from '../utils.js';

/** Lines of context around a change in the diff. */
const CONTEXT = 3;

/**
 * A file with fixes to write.
 * @typedef {object} PlannedFile
 * @property {string} file - Absolute path.
 * @property {Buffer} bytes - Its content when it was read.
 * @property {string} before - The same, decoded.
 * @property {string} after - The fixed text.
 * @property {Array<{code: string, line: number, column: number}>} applied - The fixes.
 */

/**
 * Something that was left alone, and why.
 * @typedef {object} NotFixed
 * @property {string} file - Absolute path.
 * @property {string} [code] - The diagnostic, when only its fix was dropped.
 * @property {string} reason - Why.
 */

/**
 * Says why a file must not be rewritten.
 * @param {string} root - The project root, links resolved.
 * @param {string} file - Absolute path.
 * @param {Buffer} bytes - Its content.
 * @returns {string|null} The reason, or null when it may be.
 */
function unwritable(root, file, bytes) {
  // Replacing a link would put a file in its place, and following one could
  // leave the project.
  if (fs.lstatSync(file).isSymbolicLink()) return 'it is a symbolic link';
  const rel = path.relative(root, fs.realpathSync(file));
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return 'it is outside the project';
  // Decoding replaces invalid bytes, and writing the text back would keep that.
  if (!Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes)) return 'it is not valid UTF-8';
  try {
    // Renaming over a read-only file would succeed.
    fs.accessSync(file, fs.constants.W_OK);
  } catch {
    return 'it is read-only';
  }
  return null;
}

/**
 * Replaces a file in one step, unless it changed since it was read.
 * @param {PlannedFile} plan - The file and its new text.
 * @returns {string|null} Why nothing was written, or null when it was.
 */
export function writeFix({ file, bytes, after }) {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.avenx-fix`);
  try {
    const { mode } = fs.statSync(file);
    fs.writeFileSync(temporary, after, { flag: 'wx', mode });
    // The mode above is narrowed by the umask.
    fs.chmodSync(temporary, mode);
    if (!fs.readFileSync(file).equals(bytes)) return 'it changed while the fixes were prepared';
    fs.renameSync(temporary, file);
    return null;
  } catch (error) {
    return `it could not be written (${error.code || error.message})`;
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

/**
 * The changed regions between two texts, line by line.
 *
 * Fixes are few and small, so after a difference the nearest pair of equal
 * lines is where the texts meet again.
 * @param {string[]} a - Lines before.
 * @param {string[]} b - Lines after.
 * @returns {Array<{a: number, aEnd: number, b: number, bEnd: number}>} The regions.
 */
function changedRegions(a, b) {
  const regions = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    let aEnd = a.length;
    let bEnd = b.length;
    search: for (let distance = 1; distance <= a.length - i + b.length - j; distance++) {
      for (
        let skipped = Math.min(distance, a.length - i);
        skipped >= Math.max(0, distance - (b.length - j));
        skipped--
      ) {
        const x = i + skipped;
        const y = j + distance - skipped;
        if (x < a.length && y < b.length && a[x] === b[y]) {
          aEnd = x;
          bEnd = y;
          break search;
        }
      }
    }
    regions.push({ a: i, aEnd, b: j, bEnd });
    i = aEnd;
    j = bEnd;
  }
  return regions;
}

/**
 * Writes the difference between two texts as a unified diff.
 * @param {string} name - The path to show.
 * @param {string} before - The text before.
 * @param {string} after - The text after.
 * @returns {string} The diff, ending in a newline.
 */
export function unifiedDiff(name, before, after) {
  // Each line keeps its newline, so a missing one at the end is a difference.
  const a = before.match(/[^\n]*\n|[^\n]+$/g) || [];
  const b = after.match(/[^\n]*\n|[^\n]+$/g) || [];
  const print = (sign, line) => `${sign}${line.endsWith('\n') ? line : `${line}\n\\ No newline at end of file\n`}`;
  let out = `--- a/${name}\n+++ b/${name}\n`;

  /** @type {Array<Array<{a: number, aEnd: number, b: number, bEnd: number}>>} */
  const hunks = [];
  for (const region of changedRegions(a, b)) {
    const last = hunks.at(-1)?.at(-1);
    if (last && region.a - last.aEnd <= CONTEXT * 2) hunks.at(-1).push(region);
    else hunks.push([region]);
  }
  for (const regions of hunks) {
    const first = regions[0];
    const last = regions.at(-1);
    const lead = Math.min(CONTEXT, first.a);
    const trail = Math.min(CONTEXT, a.length - last.aEnd);
    const range = (from, to) => `${to > from ? from + 1 : from},${to - from}`;
    out += `@@ -${range(first.a - lead, last.aEnd + trail)} +${range(first.b - lead, last.bEnd + trail)} @@\n`;
    let at = first.a - lead;
    for (const region of regions) {
      for (; at < region.a; at++) out += print(' ', a[at]);
      for (; at < region.aEnd; at++) out += print('-', a[at]);
      for (let added = region.b; added < region.bEnd; added++) out += print('+', b[added]);
    }
    for (; at < last.aEnd + trail; at++) out += print(' ', a[at]);
  }
  return out;
}

/**
 * Colours a diff for the terminal.
 * @param {string} diff - A unified diff.
 * @returns {string} The same text, coloured when colours are on.
 */
export function colourDiff(diff) {
  return diff
    .split('\n')
    .map((line, index) => {
      if (index < 2) return bold(line);
      if (line.startsWith('@@')) return cyan(line);
      if (line.startsWith('+')) return green(line);
      return line.startsWith('-') ? red(line) : line;
    })
    .join('\n');
}

/**
 * Whether there is someone to ask. A CI job never is, even with a terminal.
 * @returns {boolean} True on an interactive terminal outside CI.
 */
export function canAsk() {
  const ci = process.env.CI;
  return Boolean(process.stdin.isTTY && process.stdout.isTTY && (!ci || ci === 'false' || ci === '0'));
}

/**
 * Lists the component and page files a project check compiles.
 * @param {string} srcDir - Absolute source directory.
 * @returns {string[]} Absolute paths.
 */
function listUnits(srcDir) {
  const units = [];
  const scan = (dir, isUnit) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      const file = path.join(dir, entry);
      if (fs.statSync(file).isDirectory()) scan(file, isUnit);
      else if (isUnit(entry)) units.push(file);
    }
  };
  scan(srcDir, isComponentSource);
  scan(path.join(srcDir, 'pages'), isPageSource);
  return units;
}

/**
 * Works out every fix without writing anything.
 *
 * Each file is checked on its own instead of taking the files from a project
 * check: there, an error in one component hides the diagnostics of the next.
 * @param {object} options - As for {@link runCheckFix}.
 * @returns {{planned: PlannedFile[], notFixed: NotFixed[]}} The plan.
 */
function planFixes({ baseDir, config, staged, targetFiles }) {
  const root = fs.realpathSync(baseDir);
  const rootDir = path.resolve(baseDir);
  const srcDir = path.resolve(rootDir, config.srcDir || 'src');
  const componentNames = collectComponentNames(srcDir);
  const files = listUnits(srcDir).filter((file) => !targetFiles || targetFiles.has(file));
  /** @type {PlannedFile[]} */
  let planned = [];
  /** @type {NotFixed[]} */
  const notFixed = [];

  for (const file of files) {
    const bytes = fs.readFileSync(file);
    const before = bytes.toString('utf8');
    const { text, applied, refused } = fixSource(before, { filePath: file, rootDir, config, componentNames });
    for (const { code, reason } of refused) notFixed.push({ file, code, reason });
    if (applied.length === 0) continue;
    const reason = unwritable(root, file, bytes);
    if (reason) notFixed.push({ file, reason });
    else planned.push({ file, bytes, before, after: text, applied });
  }

  if (staged) {
    // Asked after the files were read: what is staged is then what was read,
    // and a later change stops the write. When git cannot say, none is safe.
    const unstaged = listUnstagedFiles(
      baseDir,
      planned.map(({ file }) => file),
    );
    const skip = ({ file }) => !unstaged || unstaged.has(file);
    for (const { file } of planned.filter(skip)) {
      notFixed.push({ file, reason: 'it also has changes that are not staged' });
    }
    planned = planned.filter((plan) => !skip(plan));
  }
  return { planned, notFixed };
}

/**
 * Runs `avenx check --fix`.
 * @param {object} options - What to fix and how to report it.
 * @param {string} options.baseDir - The project root.
 * @param {object} options.config - The project configuration.
 * @param {boolean} options.dryRun - Print a diff and write nothing.
 * @param {boolean} options.force - Do not ask about changes git does not hold.
 * @param {Set<string>|null} options.targetFiles - The files to fix, or null for all.
 * @param {boolean} options.staged - Fix staged files and stage the result.
 * @param {boolean} options.machineReadable - Stdout is reserved for a report.
 * @param {object} options.reporter - Logger respecting `--quiet`.
 * @param {function(object): object} options.check - Runs one check pass.
 * @returns {Promise<object>} The check report of what is left, with a `fix`
 *   object saying what was done.
 */
export async function runCheckFix(options) {
  const { baseDir, dryRun, force, staged, machineReadable, reporter, check } = options;
  const show = (file) => path.relative(baseDir, file).split(path.sep).join('/');
  const { planned, notFixed } = planFixes(options);
  let failed = false;

  if (dryRun && !machineReadable) {
    for (const { file, before, after } of planned) {
      process.stdout.write(colourDiff(unifiedDiff(show(file), before, after)));
    }
  }

  // Staged files with other changes are not in the plan, so git holds the rest.
  const unstaged =
    dryRun || force || staged
      ? null
      : listUnstagedFiles(
        baseDir,
        planned.map(({ file }) => file),
      );
  const atRisk = [...(unstaged || [])];
  if (atRisk.length > 0) {
    const names = atRisk.map((file) => `  ${show(file)}`).join('\n');
    console.error(yellow(`⚠ --fix edits ${atRisk.length} file(s) with changes that are not staged in Git:\n${names}`));
    if (!machineReadable && canAsk()) {
      const session = createPromptSession();
      const answer = await session.question('Do you want to proceed? (y/N) ');
      session.close();
      if ((answer || '').trim().toLowerCase() !== 'y') {
        console.error(
          gray('No files were written. Run with --dry-run to see the fixes, or --force to skip this question.'),
        );
        for (const { file } of planned) notFixed.push({ file, reason: 'the fixes were declined' });
        planned.length = 0;
        failed = true;
      }
    }
  }

  /** @type {PlannedFile[]} */
  const fixed = [];
  const restaged = [];
  for (const plan of planned) {
    const reason = dryRun ? null : writeFix(plan);
    if (reason) {
      notFixed.push({ file: plan.file, reason });
      failed = true;
      continue;
    }
    fixed.push(plan);
    if (!staged || dryRun) continue;
    if (stageFile(baseDir, plan.file)) {
      restaged.push(plan.file);
    } else {
      // The commit would still hold the text with the problem.
      notFixed.push({ file: plan.file, reason: 'it was fixed on disk but could not be staged' });
      failed = true;
    }
  }

  const applied = fixed.flatMap(({ file, applied: fixes }) =>
    fixes.map((fix) => ({ file, ...fix, description: getDiagnostic(fix.code).fix })),
  );
  // Stdout carries the JSON or SARIF document alone. JSON has all of this in `fix`.
  const say = machineReadable ? () => {} : (text) => reporter.info(text);
  if (applied.length > 0) {
    say(green(`${dryRun ? 'Would fix' : 'Fixed'} ${applied.length} problem(s) in ${fixed.length} file(s):`));
    for (const { file, line, column, code, description } of applied) {
      say(`  ${show(file)}:${line}:${column}  ${code}  ${gray(description)}`);
    }
    if (restaged.length > 0) say(gray(`Staged the ${restaged.length} fixed file(s) again.`));
  } else {
    say(gray(dryRun ? 'Nothing to fix automatically.' : 'Nothing was fixed automatically.'));
  }
  for (const { file, code, reason } of notFixed) {
    console.error(yellow(`⚠ Not fixed: ${code ? `${code} in ` : ''}${show(file)}: ${reason}.`));
  }

  // A dry run checks the fixed texts, so it reports what a real one would.
  const report = check(dryRun ? { sourceOverrides: new Map(fixed.map(({ file, after }) => [file, after])) } : {});
  const exitCode = failed ? 1 : report.exitCode;
  return {
    ...report,
    valid: exitCode === 0,
    exitCode,
    fix: {
      dryRun,
      applied,
      notFixed,
      restaged,
      ...(dryRun ? { diff: fixed.map((p) => unifiedDiff(show(p.file), p.before, p.after)).join('') } : {}),
    },
  };
}
