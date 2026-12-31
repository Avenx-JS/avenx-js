/**
 * @file sizeBaseline.js
 * @description The size baseline file: what `avenx stats --save` writes, and
 * what `avenx stats --compare` and the growth budgets of a build read. There is
 * one format, so a project keeps one file for both.
 */

import fs from 'node:fs';

/** Where a baseline is kept when neither a flag nor the configuration names one. */
export const DEFAULT_BASELINE = '.avenx/size-baseline.json';

/** Version 2: `gzipped` is the emitted file gzipped. Version 1 gzipped a re-minified copy. */
export const BASELINE_VERSION = 2;

/** The sizes recorded for every file. */
export const METRICS = ['raw', 'minified', 'gzipped'];

/**
 * A size baseline.
 * @typedef {object} SizeBaseline
 * @property {number} version - {@link BASELINE_VERSION}.
 * @property {string} [mode] - Build mode, absent when it was not known.
 * @property {Record<string, {raw: number, minified: number, gzipped: number}>} assets - Sizes by file.
 * @property {{raw: number, minified: number, gzipped: number}} total - The sum of `assets`.
 * @property {Record<string, string[]>} [pages] - Files each page loads. Only
 *   recorded for a project with growth budgets, and `assets` then holds the
 *   files of the build and nothing else that happens to be in distDir.
 */

/**
 * Adds up the sizes of files.
 * @param {Record<string, object>} assets - Sizes by file.
 * @returns {{raw: number, minified: number, gzipped: number}} The result.
 */
export function totalSizes(assets) {
  const sum = { raw: 0, minified: 0, gzipped: 0 };
  for (const metrics of Object.values(assets)) {
    for (const key of METRICS) sum[key] += metrics[key];
  }
  return sum;
}

/**
 * Orders the entries of an object by key. It compares code units, because
 * `localeCompare` depends on the machine and would reorder a committed file.
 * @param {object} object - Any object.
 * @returns {object} A copy with sorted keys.
 */
export function sortKeys(object) {
  return Object.fromEntries(Object.entries(object).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Whether a value is an object with named entries.
 * @param {*} value - Any JSON value.
 * @returns {boolean} The result.
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads and checks a baseline.
 * @param {string} filename - Absolute path.
 * @returns {SizeBaseline} The baseline, with its total recalculated.
 * @throws {Error} When the file cannot be read (with the `code` of the file
 *   system error) or does not hold a baseline.
 */
export function readBaseline(filename) {
  const text = fs.readFileSync(filename, 'utf8');
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`The size baseline is not valid JSON (${error.message}).`, { cause: error });
  }
  if (value?.version === 1) {
    throw new Error(
      'This size baseline was saved by an older avenx and measured gzip differently. Re-save it with avenx stats --save.',
    );
  }
  if (value?.version !== BASELINE_VERSION || !isRecord(value.assets)) {
    throw new Error('Unsupported size baseline. Create it with avenx stats --save.');
  }
  for (const [name, metrics] of Object.entries(value.assets)) {
    if (
      !/\.(js|css)$/.test(name) ||
      !metrics ||
      METRICS.some((key) => !Number.isSafeInteger(metrics[key]) || metrics[key] < 0)
    ) {
      throw new Error(`Invalid size baseline entry: ${name}`);
    }
  }
  if (value.mode !== undefined && value.mode !== 'production' && value.mode !== 'development') {
    throw new Error(`Invalid build mode in the size baseline: ${JSON.stringify(value.mode)}`);
  }
  if (value.pages !== undefined && !isRecord(value.pages)) throw new Error('Invalid "pages" in the size baseline.');
  for (const [page, files] of Object.entries(value.pages ?? {})) {
    if (!Array.isArray(files) || !files.every((file) => Object.hasOwn(value.assets, file))) {
      throw new Error(`Invalid size baseline entry: page ${page} names a file that is not listed under "assets"`);
    }
  }
  return { ...value, total: totalSizes(value.assets) };
}
