/**
 * @file growth.js
 * @description Growth budgets: weighing a build against a stored size baseline.
 * Sizes and the files each page is charged for are those of the absolute
 * budgets in budgets.js; the file format is in ../sizeBaseline.js.
 *
 * Nothing here writes the baseline. A build that updated it would accept every
 * increase it was meant to report.
 */

import path from 'node:path';
import { DEFAULT_BASELINE, readBaseline } from '../sizeBaseline.js';
import { budgetEntries, formatKb, hasGrowthBudgets, parseGrowth, resolvePageKey } from './budgets.js';

/** The command that accepts an increase, also when the build fails because of it. */
const ACCEPT_COMMAND = 'avenx stats --save --build';

/**
 * One file whose size differs from the baseline.
 * @typedef {object} FileChange
 * @property {string} file - Emitted file name.
 * @property {number} bytes - Raw bytes added, negative when removed.
 * @property {'added'|'removed'|'changed'} status - Whether both builds count it.
 */

/**
 * One growth budget weighed against the baseline.
 * @typedef {object} GrowthResult
 * @property {string} name - `total`, `css` or `pages.<key as configured>`.
 * @property {'ok'|'over'|'new'} status - `new` is a page the baseline does not have.
 * @property {string} budget - The growth budget as configured.
 * @property {number} bytes - Raw size now.
 * @property {number} [baselineBytes] - Raw size in the baseline.
 * @property {number} [growthBytes] - The difference, negative when it shrank.
 * @property {number|null} [percent] - The difference in percent, null from an empty baseline.
 * @property {number} [allowedBytes] - The growth budget in bytes.
 * @property {boolean} [shared] - The page is over because of files other pages load too.
 * @property {FileChange[]} [changes] - Files that differ, largest increase first.
 */

/**
 * The growth budgets of one build.
 * @typedef {object} GrowthCheck
 * @property {string} baseline - Path of the baseline, as configured.
 * @property {GrowthResult[]} results - Results in configuration order.
 * @property {string} [note] - Why nothing was compared, when that is expected.
 * @property {string} [problem] - Why nothing could be compared, when it is a fault.
 * @property {number} [totalGrowthBytes] - Growth of all files of the build.
 */

/**
 * Lists the files whose size differs between two sets.
 * @param {Map<string, number>} before - Baseline sizes by file.
 * @param {Map<string, number>} after - Current sizes by file.
 * @returns {FileChange[]} Largest increase first.
 */
function compareFiles(before, after) {
  return [...new Set([...before.keys(), ...after.keys()])]
    .map((file) => ({
      file,
      bytes: (after.get(file) ?? 0) - (before.get(file) ?? 0),
      status: !before.has(file) ? 'added' : !after.has(file) ? 'removed' : 'changed',
    }))
    .filter((change) => change.bytes !== 0)
    .sort((a, b) => b.bytes - a.bytes || (a.file < b.file ? -1 : 1));
}

/**
 * Adds up byte counts.
 * @param {Iterable<number>} values - The numbers.
 * @returns {number} The result.
 */
function sum(values) {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

/**
 * Weighs every growth budget of a project.
 * @param {object} options - What was built.
 * @param {object} options.budgets - A valid `budgets` section.
 * @param {import('./budgets.js').BudgetInputs} options.inputs - What the build emitted.
 * @param {function(string): number} options.sizeOf - Raw size of an emitted file.
 * @param {string} options.rootDir - Project root, which a relative baseline path starts from.
 * @param {boolean} options.production - Whether it is a production build.
 * @returns {GrowthCheck|null} Null when no growth budget is configured.
 */
export function checkGrowth({ budgets, inputs, sizeOf, rootDir, production }) {
  if (!hasGrowthBudgets(budgets)) return null;
  const name = budgets.baseline ?? DEFAULT_BASELINE;
  const check = { baseline: name, results: [] };
  // Like the limits, growth is about what ships. The baseline is not even read
  // here, so a watch session does not depend on the state of that file.
  if (!production) return { ...check, note: 'Growth budgets are only checked in a production build.' };

  let baseline;
  try {
    baseline = readBaseline(path.resolve(rootDir, name));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return {
        ...check,
        note: `There is no size baseline at ${name}, so growth is not checked. Run avenx stats --save after this build to create it.`,
      };
    }
    return {
      ...check,
      problem: `The size baseline ${name} cannot be used, so growth was not checked. ${error.message}`,
    };
  }
  if (baseline.mode === undefined || baseline.pages === undefined) {
    return {
      ...check,
      problem: `The size baseline ${name} was saved without the build mode and pages that growth budgets need, so growth was not checked.`,
    };
  }
  if (baseline.mode !== 'production') {
    return {
      ...check,
      problem: `The size baseline ${name} was saved from a ${baseline.mode} build and cannot be compared with a production build, so growth was not checked.`,
    };
  }

  const before = (files) => new Map(files.map((file) => [file, baseline.assets[file].raw]));
  const after = (files) => new Map(files.map((file) => [file, sizeOf(file)]));
  const loads = new Map();
  for (const file of Object.values(inputs.pages).flat()) loads.set(file, (loads.get(file) ?? 0) + 1);

  const weigh = (entry, oldFiles, newFiles) => {
    const [old, now] = [before(oldFiles), after(newFiles)];
    const [baselineBytes, bytes] = [sum(old.values()), sum(now.values())];
    const growthBytes = bytes - baselineBytes;
    const limit = parseGrowth(entry.growth);
    // The small addend keeps a share that is exactly a whole byte from being
    // rounded down by floating-point division.
    const allowedBytes = limit.bytes ?? Math.floor((baselineBytes * limit.percent) / 100 + 1e-6);
    return {
      name: entry.name,
      status: growthBytes > allowedBytes ? 'over' : 'ok',
      budget: entry.growth,
      bytes,
      baselineBytes,
      growthBytes,
      percent: baselineBytes === 0 ? (growthBytes === 0 ? 0 : null) : (growthBytes / baselineBytes) * 100,
      allowedBytes,
      changes: compareFiles(old, now),
    };
  };

  const isCss = (file) => file.endsWith('.css');
  const stored = Object.keys(baseline.assets);
  for (const entry of budgetEntries(budgets)) {
    if (entry.growth === undefined) continue;
    if (entry.name === 'total') {
      check.results.push(weigh(entry, stored, inputs.assets));
    } else if (entry.name === 'css') {
      check.results.push(weigh(entry, stored.filter(isCss), inputs.assets.filter(isCss)));
    } else {
      const page = resolvePageKey(entry.page, Object.keys(inputs.pages));
      if (page === undefined) continue; // Reported with the limits, as an unknown page.
      const files = inputs.pages[page];
      if (!Object.hasOwn(baseline.pages, page)) {
        check.results.push({
          name: entry.name,
          status: 'new',
          budget: entry.growth,
          bytes: sum(after(files).values()),
        });
        continue;
      }
      const result = weigh(entry, baseline.pages[page], files);
      // A file the page loaded before and that another page loads as well. One
      // it has only now started to load is a change to this page.
      const sharedBytes = sum(
        result.changes
          .filter((change) => change.status === 'changed' && loads.get(change.file) > 1)
          .map((change) => change.bytes),
      );
      // Blamed on the shared code only when that alone is over the budget and
      // what the page adds by itself is not.
      result.shared =
        result.status === 'over' &&
        sharedBytes > result.allowedBytes &&
        result.growthBytes - sharedBytes <= result.allowedBytes;
      if (result.shared) {
        for (const change of result.changes) change.shared = change.status === 'changed' && loads.get(change.file) > 1;
      }
      check.results.push(result);
    }
  }
  check.totalGrowthBytes = sum(after(inputs.assets).values()) - baseline.total.raw;
  return check;
}

/**
 * Prints a difference with its sign.
 * @param {number} bytes - A byte count.
 * @returns {string} The result.
 */
function formatChange(bytes) {
  return `${bytes < 0 ? '-' : '+'}${formatKb(Math.abs(bytes))}`;
}

/**
 * Prints how much a budget grew, in bytes and percent.
 * @param {GrowthResult} result - A weighed budget.
 * @returns {string} The result.
 */
function formatGrowth({ growthBytes, percent }) {
  const share = percent === null ? 'from an empty baseline' : `${percent < 0 ? '' : '+'}${percent.toFixed(1)}%`;
  return `${formatChange(growthBytes)} (${share})`;
}

/**
 * Prints a growth budget, with the bytes a percentage amounts to.
 * @param {GrowthResult} result - A weighed budget.
 * @returns {string} The result.
 */
function formatAllowed({ budget, allowedBytes }) {
  return budget.includes('%') ? `${budget.trim()}, ${formatKb(allowedBytes)}` : formatKb(allowedBytes);
}

/**
 * The growth section of the build output and of `avenx stats`.
 * @param {GrowthCheck} check - The weighed budgets.
 * @returns {string[]} One line per budget, or the reason there are none.
 */
export function formatGrowthCheck(check) {
  if (check.note || check.problem) return [check.note ?? check.problem];
  return check.results.map((result) =>
    result.status === 'new'
      ? `${result.name}: ${formatKb(result.bytes)}, new since the baseline, so its growth is not checked`
      : `${result.name}: ${formatKb(result.baselineBytes)} -> ${formatKb(result.bytes)}, ${formatGrowth(result)}, growth budget ${formatAllowed(result)}`,
  );
}

/**
 * Prints changed files as an indented table.
 * @param {FileChange[]} changes - The changes.
 * @returns {string} The result.
 */
function formatChanges(changes) {
  const suffix = { added: ' (not counted before)', removed: ' (no longer counted)', changed: '' };
  return changes
    .slice(0, 5)
    .map((change) => `    ${formatChange(change.bytes).padStart(11)}  ${change.file}${suffix[change.status]}`)
    .join('\n');
}

/**
 * Describes everything that should fail or warn about the growth of a build.
 *
 * Pages that are over only because of files they share are reported together:
 * they have one cause, and none of the pages is where to look for it.
 * @param {GrowthCheck} check - The weighed budgets.
 * @returns {string[]} One text per finding.
 */
export function describeGrowth(check) {
  if (check.problem) {
    return [`${check.problem}\n  To replace it, run ${ACCEPT_COMMAND}.`];
  }
  const over = check.results.filter((result) => result.status === 'over');
  const texts = over
    .filter((result) => !result.shared)
    .map(
      (result) =>
        `budgets.${result.name} grew too much: ${formatKb(result.baselineBytes)} in the baseline, ${formatKb(result.bytes)} now, ` +
        `${formatGrowth(result)}, over the growth budget of ${formatAllowed(result)}.\n` +
        `  Changed files (raw):\n${formatChanges(result.changes)}`,
    );

  const affected = over.filter((result) => result.shared);
  if (affected.length > 0) {
    const files = new Map();
    for (const change of affected.flatMap((result) => result.changes))
      if (change.shared) files.set(change.file, change);
    const changes = [...files.values()].sort((a, b) => b.bytes - a.bytes || (a.file < b.file ? -1 : 1));
    const others = check.totalGrowthBytes - sum(changes.map((change) => change.bytes));
    texts.push(
      `code shared between pages grew too much for ${affected.map((result) => `budgets.${result.name}`).join(', ')}. ` +
        'The growth is in files that several pages load, not in the pages themselves.\n' +
        `  Changed shared files (raw):\n${formatChanges(changes)}\n` +
        `  The build as a whole changed by ${formatChange(check.totalGrowthBytes)}.` +
        (others < 0
          ? ` Its other files shrank by ${formatKb(-others)}, so this can be code that moved into a shared file.`
          : '') +
        `\n  Pages:\n${affected
          .map(
            (result) =>
              `    ${result.name}: ${formatKb(result.baselineBytes)} in the baseline, ${formatKb(result.bytes)} now, ${formatGrowth(result)}, growth budget ${formatAllowed(result)}`,
          )
          .join('\n')}`,
    );
  }
  // Once, however many budgets are over: one command accepts all of them.
  if (texts.length > 0) {
    texts[texts.length - 1] += `\n  If this growth is intended, run ${ACCEPT_COMMAND} to update ${check.baseline}.`;
  }
  return texts;
}
