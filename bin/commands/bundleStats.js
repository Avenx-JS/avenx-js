import fs from 'node:fs';
import path from 'node:path';
import { measureAsset } from '../../lib/compiler/sizeMetrics.js';
import { hasGrowthBudgets, withoutGrowthBudgets } from '../../lib/compiler/build/budgets.js';
import {
  BASELINE_VERSION,
  DEFAULT_BASELINE,
  METRICS,
  readBaseline,
  sortKeys,
  totalSizes,
} from '../../lib/compiler/sizeBaseline.js';
import { UsageError } from '../fatal.js';
import { buildProject } from './build.js';
import { readCompositionStats } from './compositionStats.js';

const EMPTY = { raw: 0, minified: 0, gzipped: 0 };

function option(args, name) {
  const index = args.findIndex((arg) => arg === name || arg.startsWith(name + '='));
  if (index < 0) return undefined;
  if (args[index].includes('=')) {
    const value = args[index].slice(name.length + 1);
    if (!value) throw new Error(`${name} requires a value after =`);
    return value;
  }
  return args[index + 1] && !args[index + 1].startsWith('-') ? args[index + 1] : true;
}

/**
 * Finds what the last build recorded about itself, whichever mode it had.
 * `readCompositionStats` answers for one requested mode, but these commands
 * measure what is in distDir.
 * @param {object} cli - Resolved CLI configuration.
 * @returns {object|undefined} The record, or undefined when distDir has none that matches its bundle.
 */
function readBuildRecord(cli) {
  return ['production', 'development']
    .map((mode) => readCompositionStats({ ...cli, config: { ...cli.config, mode } }))
    .find((report) => report.available);
}

/**
 * Lists the JavaScript and CSS files under a directory.
 * @param {string} directory - Build output.
 * @param {string} [relative] - Folder to read, relative to it.
 * @returns {string[]} Paths relative to the directory, with forward slashes.
 */
function listAssets(directory, relative = '') {
  return fs.readdirSync(path.join(directory, relative), { withFileTypes: true }).flatMap((entry) => {
    const name = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) return listAssets(directory, name);
    return entry.isFile() && /\.(js|css)$/.test(name) ? [name] : [];
  });
}

/**
 * Measures the current build output in the baseline format.
 * @param {object} cli - Resolved CLI configuration.
 * @param {string} directory - Build output.
 * @returns {Promise<import('../../lib/compiler/sizeBaseline.js').SizeBaseline>} The measurement.
 */
async function measureBuild(cli, directory) {
  if (!fs.existsSync(directory)) throw new Error(`Build output does not exist: ${directory}. Run avenx build first.`);
  const record = readBuildRecord(cli);
  // Growth budgets compare one build with another, so a chunk that an earlier
  // build left in distDir must not be in the baseline.
  let inputs;
  if (hasGrowthBudgets(cli.config.budgets)) {
    inputs = record?.budgetInputs;
    const missing = inputs?.assets.some((name) => !fs.existsSync(path.join(directory, name)));
    if (!inputs || missing) {
      throw new UsageError('The last build did not record the files that growth budgets measure.', {
        hint: 'Run avenx build first, or avenx stats --save --build to build and save in one step.',
      });
    }
  }
  const names = inputs ? inputs.assets : listAssets(directory);
  if (names.length === 0) throw new Error('No JavaScript or CSS assets found. Run avenx build first.');
  const assets = {};
  for (const name of names) {
    assets[name] = await measureAsset(fs.readFileSync(path.join(directory, name), 'utf8'), path.extname(name).slice(1));
  }
  return {
    version: BASELINE_VERSION,
    ...(record ? { mode: record.mode } : {}),
    total: totalSizes(assets),
    assets: sortKeys(assets),
    ...(inputs ? { pages: sortKeys(inputs.pages) } : {}),
  };
}

function difference(before, after) {
  return Object.fromEntries(METRICS.map((key) => [key, {
    baseline: before[key], current: after[key], bytes: after[key] - before[key],
    percent: before[key] === 0 ? (after[key] === 0 ? 0 : null) : (after[key] - before[key]) / before[key] * 100,
  }]));
}

/**
 * Save or compare the actual JS/CSS files in distDir. This command deliberately
 * does not build: callers choose the build mode before measuring its artifacts.
 * The exception is asked for with `--save --build`. A build that grew too much
 * fails and leaves distDir alone, so without it there would be nothing to save.
 * @param {object} cli - Resolved CLI configuration.
 * @param {string[]} args - Command-line options.
 * @returns {Promise<object>} The measurement or comparison also written to stdout.
 */
export async function runBundleStats(cli, args) {
  const save = option(args, '--save');
  const compare = option(args, '--compare');
  const threshold = option(args, '--max-increase');
  const build = args.includes('--build');
  const json = args.includes('--json') || args.includes('-j');
  if (save !== undefined && compare !== undefined) throw new UsageError('Use --save or --compare, not both.');
  if (threshold !== undefined && compare === undefined) throw new UsageError('--max-increase requires --compare.');
  if (threshold !== undefined && (typeof threshold !== 'string' || !/^\d+(?:\.\d+)?%$/.test(threshold) || !Number.isFinite(parseFloat(threshold)))) {
    throw new UsageError(`--max-increase must be a non-negative percentage, for example 5%, not "${threshold}".`);
  }
  if (build && save === undefined) throw new UsageError('--build requires --save.');
  if (build && json) throw new UsageError('Use --build or --json, not both: the build prints its own output.');
  const root = cli.baseDir || process.cwd();
  const baselinePath = path.resolve(root, (compare ?? save) === true ? (cli.config.budgets?.baseline ?? DEFAULT_BASELINE) : (compare ?? save));
  const baseline = compare !== undefined ? readBaseline(baselinePath) : null;
  if (build) {
    buildProject({ baseDir: root, config: { ...cli.config, budgets: withoutGrowthBudgets(cli.config.budgets) } });
  }
  const measurement = await measureBuild(cli, path.resolve(root, cli.config.distDir || 'dist'));
  if (baseline?.mode && measurement.mode && baseline.mode !== measurement.mode) {
    throw new UsageError(`The size baseline was saved from a ${baseline.mode} build and the current build is a ${measurement.mode} build, so they cannot be compared.`, {
      hint: `Run avenx build --${baseline.mode === 'development' ? 'dev' : 'prod'} first, or save a new baseline.`,
    });
  }
  let report = measurement;
  if (baseline) {
    const names = [...new Set([...Object.keys(baseline.assets), ...Object.keys(measurement.assets)])].sort();
    const totals = difference(baseline.total, measurement.total);
    const limit = threshold === undefined ? null : parseFloat(threshold);
    const exceeded = limit !== null && METRICS.some((key) =>
      measurement.total[key] > baseline.total[key] * (1 + limit / 100));
    report = {
      version: BASELINE_VERSION, baseline: baselinePath,
      assets: names.map((name) => ({
        name,
        status: !Object.hasOwn(baseline.assets, name) ? 'added' : !Object.hasOwn(measurement.assets, name) ? 'removed' : 'existing',
        metrics: difference(baseline.assets[name] || EMPTY, measurement.assets[name] || EMPTY),
      })),
      total: totals, maxIncreasePercent: limit, exceeded,
    };
    process.exitCode = exceeded ? 1 : 0;
  } else {
    fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
    fs.writeFileSync(baselinePath, JSON.stringify(measurement, null, 2) + '\n');
    process.exitCode = 0;
  }
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (baseline) {
    console.log('Asset / metric\tBaseline bytes\tCurrent bytes\tChange bytes\tChange %');
    for (const asset of [...report.assets, { name: 'Total', metrics: report.total }]) {
      for (const key of METRICS) {
        const row = asset.metrics[key];
        const percent = row.percent === null ? 'new' : `${row.percent.toFixed(2)}%`;
        console.log(`${asset.name} / ${key}\t${row.baseline}\t${row.current}\t${row.bytes > 0 ? '+' : ''}${row.bytes}\t${percent}`);
      }
    }
    if (report.exceeded) console.error(`Bundle growth exceeds ${threshold}.`);
  } else {
    console.log(`Saved ${Object.keys(measurement.assets).length} assets${measurement.mode ? ` of a ${measurement.mode} build` : ''} to ${baselinePath}`);
  }
  return report;
}
