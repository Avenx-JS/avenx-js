import fs from 'node:fs';
import path from 'node:path';
import { bundleHash } from '../../lib/compiler/bundle/composition.js';
import { evaluateBudgets, formatBudget } from '../../lib/compiler/build/budgets.js';
import { checkGrowth, formatGrowthCheck } from '../../lib/compiler/build/growth.js';

/**
 * Reads the last build's composition only when it describes the requested
 * mode and the exact artifact on disk. It does not rebuild or emit diagnostics
 * from a second compiler pass, so the source report still works mid-edit.
 * @param {object} cli - Resolved CLI configuration.
 * @returns {object} Available composition, or an explicit build instruction.
 */
export function readCompositionStats(cli) {
  const config = cli.config || {};
  const root = cli.baseDir || process.cwd();
  const dist = path.resolve(root, config.distDir || 'dist');
  const name = config.outputName || 'bundle';
  const mode = config.mode || (config.dev === true || process.env.NODE_ENV === 'development' ? 'development' : 'production');
  const file = path.relative(root, path.join(dist, `${name}.js`)).split(path.sep).join('/');
  const command = `avenx build --${mode === 'development' ? 'dev' : 'prod'}`;
  const unavailable = (reason) => ({ available: false, file, mode, reason, message: `${reason}. Run ${command} first.` });
  try {
    const report = JSON.parse(fs.readFileSync(path.join(dist, `${name}.stats.json`), 'utf8'));
    const size = (value) => Number.isSafeInteger(value) && value >= 0;
    const row = (item) => item && size(item.bytes) && Number.isFinite(item.share) && item.share >= 0;
    if (report.version !== 1 || report.file !== `${name}.js` || !size(report.bytes) || !size(report.gzipBytes) ||
        !Array.isArray(report.modules) || !report.modules.every((item) => row(item) && typeof item.file === 'string') ||
        !Array.isArray(report.directories) || !report.directories.every((item) => row(item) && typeof item.directory === 'string') ||
        !Array.isArray(report.capabilities) || !report.capabilities.every((item) => typeof item === 'string') ||
        !row(report.overhead) || !size(report.modulesInGraph) || !size(report.modulesShaken) ||
        report.modulesEmitted !== report.modules.length || report.modulesInGraph !== report.modulesEmitted + report.modulesShaken ||
        report.modules.reduce((sum, item) => sum + item.bytes, report.overhead.bytes) !== report.bytes ||
        report.directories.reduce((sum, item) => sum + item.bytes, report.overhead.bytes) !== report.bytes) {
      return unavailable('Bundle composition metadata is invalid or unsupported');
    }
    if (report.mode !== mode) return unavailable(`The last build is ${report.mode}, but ${mode} was requested`);
    const code = fs.readFileSync(path.join(dist, `${name}.js`));
    if (code.length !== report.bytes || bundleHash(code) !== report.sha256) {
      return unavailable('The bundle has changed since its composition was recorded');
    }
    return { ...report, available: true, file };
  } catch {
    return unavailable('No readable bundle composition is available');
  }
}

/**
 * Prints exact module and directory totals in the same units as source stats.
 * @param {object} report - The composition or build instruction.
 * @param {Function} formatBytes - Shared byte formatter.
 */
export function printCompositionStats(report, formatBytes) {
  console.log(`\nRuntime Bundle Composition (${report.file}, ${report.mode}, last build)`);
  if (!report.available) {
    console.log(report.message);
    return;
  }
  const printRow = (name, row) => console.log(`${name.padEnd(56)}  ${formatBytes(row.bytes).padStart(12)}  ${row.share.toFixed(1).padStart(6)}%`);
  console.log(`${'Module'.padEnd(56)}  ${'Raw'.padStart(12)}   Share`);
  for (const row of report.modules) printRow(row.file, row);
  printRow('Bundle overhead', report.overhead);
  console.log('\nBy directory');
  for (const row of report.directories) printRow(row.directory, row);
  printRow('Bundle overhead', report.overhead);
  printRow('Total', { bytes: report.bytes, share: 100 });
  console.log(`Whole-bundle gzip: ${formatBytes(report.gzipBytes)}`);
  console.log(`Linked capabilities: ${report.capabilities.join(', ') || '(none)'}`);
  console.log(`Shaken out: ${report.modulesShaken} modules`);
}

/**
 * Weighs the configured budgets against the files of the last build.
 * @param {object} cli - Resolved CLI configuration.
 * @param {object} report - The composition from {@link readCompositionStats}.
 * @returns {object|undefined} The budgets, or undefined when none are configured.
 */
export function readBudgetStats(cli, report) {
  const config = cli.config || {};
  if (!config.budgets) return undefined;
  if (!report.available) return { available: false, message: report.message };
  const rootDir = cli.baseDir || process.cwd();
  const dist = path.resolve(rootDir, config.distDir || 'dist');
  try {
    const evaluated = evaluateBudgets(config.budgets, report.budgetInputs, (file) => fs.readFileSync(path.join(dist, file)));
    const growth = checkGrowth({
      budgets: config.budgets,
      inputs: report.budgetInputs,
      sizeOf: (file) => fs.statSync(path.join(dist, file)).size,
      rootDir,
      production: report.mode === 'production',
    });
    return { available: true, measure: 'raw', ...evaluated, ...(growth ? { growth } : {}) };
  } catch {
    // Built before budgets were configured, or a file has been removed since.
    const command = `avenx build --${report.mode === 'development' ? 'dev' : 'prod'}`;
    return { available: false, message: `The last build did not record what budgets measure. Run ${command} first.` };
  }
}

/**
 * Prints each budget with its margin.
 * @param {object|undefined} budgets - The result of {@link readBudgetStats}.
 * @param {string} mode - The mode of the build that was measured.
 */
export function printBudgetStats(budgets, mode) {
  if (!budgets) return;
  console.log(`\nSize Budgets (raw, ${mode}, last build)`);
  if (!budgets.available) {
    console.log(budgets.message);
    return;
  }
  for (const result of budgets.results) console.log(formatBudget(result));
  for (const key of budgets.unknownPages) console.log(`pages.${key}: no page has this name, so it is not checked`);
  if (budgets.growth) {
    console.log(`\nSize Growth (raw, against ${budgets.growth.baseline})`);
    for (const line of formatGrowthCheck(budgets.growth)) console.log(line);
  }
}
