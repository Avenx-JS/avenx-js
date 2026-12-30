/**
 * @file budgets.js
 * @description Bundle size budgets: reading them from the configuration and
 * weighing them against the files a build emitted. Reporting lives in
 * reporting.js; `avenx stats` reads the same results.
 *
 * A budget is measured in raw bytes, like `bundleSizeWarningKb`, and every
 * result carries the gzipped size beside it. Raw size is the one that does not
 * change with the zlib a Node release ships, so a budget cannot start failing
 * because CI was upgraded.
 */

import zlib from 'node:zlib';

/** Bytes per accepted unit. A kilobyte is 1024 bytes, as everywhere in the CLI. */
const UNITS = { b: 1, kb: 1024, mb: 1024 * 1024 };

/** Percentage of a budget at which the early notice starts. */
const DEFAULT_WARN_AT_PERCENT = 90;

/**
 * One budget weighed against a build.
 * @typedef {object} BudgetResult
 * @property {string} name - `total`, `css` or `pages.<key as configured>`.
 * @property {'ok'|'near'|'over'} status - `near` is past the notice threshold.
 * @property {number} limitBytes - The configured limit.
 * @property {number} bytes - Raw size of the files the budget covers.
 * @property {number} gzipBytes - The same files, each gzipped on its own.
 * @property {number} marginBytes - Bytes left, negative when over.
 * @property {number} percent - Share of the budget used.
 * @property {string[]} files - The files that were counted.
 */

/**
 * What a build emitted, as far as budgets are concerned.
 * @typedef {object} BudgetInputs
 * @property {string[]} assets - Every JavaScript and CSS file of the build.
 * @property {Record<string, string[]>} pages - The files each page loads.
 */

/**
 * Reads a size such as "250kb" or "1.5 MB".
 * @param {*} value - The configured value.
 * @returns {number|null} Whole bytes, or null when it is not a positive size.
 */
export function parseSize(value) {
  const match = typeof value === 'string' && /^\s*(\d+(?:\.\d+)?)\s*(b|kb|mb)\s*$/i.exec(value);
  if (!match) return null;
  const bytes = Math.round(Number(match[1]) * UNITS[match[2].toLowerCase()]);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null;
}

/**
 * Reads a growth budget such as "2%" or "5kb". Zero is accepted, and allows no
 * growth at all.
 * @param {*} value - The configured value.
 * @returns {{percent: (number|undefined), bytes: (number|undefined)}|null} One
 *   of the two, or null when it is neither.
 */
export function parseGrowth(value) {
  const match = typeof value === 'string' && /^\s*(\d+(?:\.\d+)?)\s*(%|b|kb|mb)\s*$/i.exec(value);
  if (!match) return null;
  const amount = Number(match[1]);
  if (match[2] === '%') return Number.isFinite(amount) ? { percent: amount } : null;
  const bytes = amount === 0 ? 0 : parseSize(value);
  return bytes === null ? null : { bytes };
}

/**
 * Whether a value is a plain configuration object.
 * @param {*} value - Any JSON value.
 * @returns {boolean} The result.
 */
function isSection(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * One configured budget.
 * @typedef {object} BudgetEntry
 * @property {string} name - `total`, `css` or `pages.<key as configured>`.
 * @property {string} [page] - The key under `budgets.pages`.
 * @property {*} [max] - The size limit, which a plain value stands for.
 * @property {*} [growth] - The growth budget.
 */

/**
 * Lists the configured budgets, reading a plain value as `{ "max": value }`.
 * @param {object} budgets - The section as configured.
 * @returns {BudgetEntry[]} Budgets in the order they are reported.
 */
export function budgetEntries(budgets) {
  const read = (value) => (isSection(value) ? { max: value.max, growth: value.growth } : { max: value });
  const entries = [];
  for (const name of ['total', 'css']) {
    if (budgets[name] !== undefined) entries.push({ name, ...read(budgets[name]) });
  }
  for (const [page, value] of Object.entries(budgets.pages || {})) {
    entries.push({ name: `pages.${page}`, page, ...read(value) });
  }
  return entries;
}

/**
 * Whether any budget limits growth.
 * @param {object|undefined} budgets - The section as configured.
 * @returns {boolean} The result.
 */
export function hasGrowthBudgets(budgets) {
  return Boolean(budgets) && budgetEntries(budgets).some((entry) => entry.growth !== undefined);
}

/**
 * The same budgets with only their size limits, for the build that accepts an
 * increase: growing is allowed there, passing a limit is not.
 * @param {object|undefined} budgets - The section as configured.
 * @returns {object|undefined} A copy without growth budgets.
 */
export function withoutGrowthBudgets(budgets) {
  if (!hasGrowthBudgets(budgets)) return budgets;
  const limits = { warnAtPercent: budgets.warnAtPercent, pages: {} };
  for (const { name, page, max } of budgetEntries(budgets)) {
    if (max === undefined) continue;
    if (page === undefined) limits[name] = max;
    else limits.pages[page] = max;
  }
  return limits;
}

/**
 * Rejects a limit that is not a size.
 * @param {string} name - The key under `budgets`.
 * @param {*} value - The configured value.
 * @returns {void} The result.
 * @throws {Error} Naming the key.
 */
function requireSize(name, value) {
  if (parseSize(value) === null) {
    throw new Error(
      `budgets.${name} must be a positive size with a unit (b, kb or mb), such as "250kb", not ${JSON.stringify(value)}`,
    );
  }
}

/**
 * Rejects a `budgets` section with a value no build could enforce.
 * @param {*} budgets - The section as configured.
 * @returns {void} The result.
 * @throws {Error} Naming the offending key.
 */
export function validateBudgets(budgets) {
  if (!isSection(budgets)) throw new Error('budgets must be an object');
  if (budgets.pages !== undefined && !isSection(budgets.pages)) throw new Error('budgets.pages must be an object');

  const sections = [
    ['total', budgets.total],
    ['css', budgets.css],
  ].filter(([, value]) => value !== undefined);
  for (const [page, value] of Object.entries(budgets.pages || {})) sections.push([`pages.${page}`, value]);
  for (const [name, value] of sections) {
    if (!isSection(value)) {
      requireSize(name, value);
      continue;
    }
    // Refused rather than warned about: a misspelled "growth" beside a valid
    // "max" would otherwise be a limit nobody notices is missing.
    const unknown = Object.keys(value).find((key) => key !== 'max' && key !== 'growth');
    if (unknown !== undefined) {
      throw new Error(`budgets.${name} has an unknown option "${unknown}". Supported options are: max, growth.`);
    }
    if (value.max === undefined && value.growth === undefined) {
      throw new Error(`budgets.${name} must set "max", "growth" or both`);
    }
    if (value.max !== undefined) requireSize(`${name}.max`, value.max);
    if (value.growth !== undefined && parseGrowth(value.growth) === null) {
      throw new Error(
        `budgets.${name}.growth must be a percentage such as "2%" or a size with a unit (b, kb or mb) such as "5kb", not ${JSON.stringify(value.growth)}`,
      );
    }
  }

  const { baseline } = budgets;
  if (baseline !== undefined && (typeof baseline !== 'string' || baseline.trim() === '')) {
    throw new Error(`budgets.baseline must be the path of a size baseline file, not ${JSON.stringify(baseline)}`);
  }

  const percent = budgets.warnAtPercent;
  if (percent !== undefined && !(typeof percent === 'number' && percent > 0 && percent <= 100)) {
    throw new Error(`budgets.warnAtPercent must be a number above 0 and up to 100, not ${JSON.stringify(percent)}`);
  }
}

/**
 * Finds the page a budget key names. The key is the page's name as routes use
 * it (`UserProfile`) or its file name without `.page.js` (`user-profile`).
 * @param {string} key - The key under `budgets.pages`.
 * @param {string[]} pages - Page names of the build.
 * @returns {string|undefined} The page name.
 */
export function resolvePageKey(key, pages) {
  // The same conversion that names a page after its file; see units/pages.js.
  const fromFile = key
    .split(/[-_]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  return [key, fromFile].find((name) => pages.includes(name));
}

/**
 * Lists the files each page loads, and every file budgets count.
 *
 * A page is charged for everything a first visit to it downloads: the main
 * bundle, the stylesheet, its own chunk when pages are split, and the chunk of
 * the layout its route names. Code shared between pages is in the main bundle,
 * so each page carries it in full.
 * @param {object} options - Build output.
 * @param {string} options.js - Main JavaScript file.
 * @param {string} options.css - Stylesheet file.
 * @param {Array<{name: string, kind: string, chunkPath: (string|undefined)}>} options.registrations - Units of the build.
 * @param {Map<string, Set<string>>} options.layouts - Layout pages by routed page.
 * @param {function(string): number} options.sizeOf - Raw size of an emitted file.
 * @returns {BudgetInputs} The result.
 */
export function collectBudgetInputs({ js, css, registrations, layouts, sizeOf }) {
  const chunks = new Map();
  for (const entry of registrations) {
    if (entry.kind === 'page') chunks.set(entry.name, entry.chunkPath ? entry.chunkPath.replace(/^\.\//, '') : null);
  }
  const pages = {};
  for (const [name, chunk] of chunks) {
    const files = [js, css];
    if (chunk) files.push(chunk);
    // One visit mounts one route, so a page used under several layouts is
    // charged for the largest of them rather than for all.
    const [layout] = [...(layouts.get(name) || [])]
      .map((layoutName) => chunks.get(layoutName))
      .filter((file) => file && file !== chunk)
      .sort((a, b) => sizeOf(b) - sizeOf(a) || a.localeCompare(b));
    if (layout) files.push(layout);
    pages[name] = files;
  }
  return { assets: [js, css, ...[...chunks.values()].filter(Boolean)], pages };
}

/**
 * Weighs every configured budget.
 * @param {object} budgets - A valid `budgets` section.
 * @param {BudgetInputs} inputs - What the build emitted.
 * @param {function(string): (string|Buffer)} read - Returns an emitted file.
 * @returns {{results: BudgetResult[], unknownPages: string[]}} Results in
 *   configuration order, and the page keys that name no page.
 */
export function evaluateBudgets(budgets, inputs, read) {
  const sizes = new Map();
  const measure = (file) => {
    if (!sizes.has(file)) {
      const content = Buffer.from(read(file));
      sizes.set(file, { bytes: content.length, gzipBytes: zlib.gzipSync(content).length });
    }
    return sizes.get(file);
  };
  const warnAt = budgets.warnAtPercent ?? DEFAULT_WARN_AT_PERCENT;
  const weigh = (name, limit, files) => {
    const limitBytes = parseSize(limit);
    const sum = (key) => files.reduce((total, file) => total + measure(file)[key], 0);
    const bytes = sum('bytes');
    const percent = (bytes / limitBytes) * 100;
    return {
      name,
      status: bytes > limitBytes ? 'over' : percent > warnAt ? 'near' : 'ok',
      limitBytes,
      bytes,
      gzipBytes: sum('gzipBytes'),
      marginBytes: limitBytes - bytes,
      percent,
      files,
    };
  };

  const results = [];
  const unknownPages = [];
  for (const { name, page: key, max } of budgetEntries(budgets)) {
    let files = inputs.assets;
    if (name === 'css') files = files.filter((file) => file.endsWith('.css'));
    if (key !== undefined) {
      const page = resolvePageKey(key, Object.keys(inputs.pages));
      if (page === undefined) {
        unknownPages.push(key);
        continue;
      }
      files = inputs.pages[page];
    }
    // A budget with only a growth limit is weighed in growth.js.
    if (max !== undefined) results.push(weigh(name, max, files));
  }
  return { results, unknownPages };
}

/**
 * Prints a size in KB the way the build does, or in bytes when it is too small
 * for two decimals of a KB to show.
 * @param {number} bytes - A byte count.
 * @returns {string} The result.
 */
export function formatKb(bytes) {
  return bytes > 0 && bytes < 10 ? `${bytes} byte${bytes === 1 ? '' : 's'}` : `${(bytes / 1024).toFixed(2)} KB`;
}

/**
 * One budget with its margin, for the build output and `avenx stats`.
 * @param {BudgetResult} result - A weighed budget.
 * @returns {string} The result.
 */
export function formatBudget({ name, bytes, gzipBytes, limitBytes, marginBytes, percent }) {
  const margin = marginBytes < 0 ? `over by ${formatKb(-marginBytes)}` : `${formatKb(marginBytes)} left`;
  return `${name}: ${formatKb(bytes)} of ${formatKb(limitBytes)} (${percent.toFixed(1)}%), ${margin} (${formatKb(gzipBytes)} gzipped)`;
}

/**
 * Names what fills one emitted file, in units a developer can act on.
 *
 * The runtime is one row and so is each package: a list of the largest single
 * modules would be the same framework files in every application.
 * @param {string} file - Emitted file name.
 * @param {object} sources - Where the bytes of the main files came from.
 * @param {object} sources.composition - Module composition of the main bundle.
 * @param {string} sources.css - Stylesheet file name.
 * @param {Array<{file: string, bytes: number}>} sources.stylesheets - Source stylesheets.
 * @param {number} bytes - Size of the emitted file.
 * @returns {Array<{label: string, bytes: number}>} Rows adding up to the file.
 */
function describeFile(file, { composition, css, stylesheets }, bytes) {
  if (file === css) {
    const rest = bytes - stylesheets.reduce((sum, sheet) => sum + sheet.bytes, 0);
    return [
      ...stylesheets.map((sheet) => ({ label: sheet.file, bytes: sheet.bytes })),
      { label: `other output in ${css}`, bytes: rest },
    ];
  }
  if (file !== composition.file) return [{ label: file, bytes }];

  const rows = new Map([['other output in ' + file, composition.overhead.bytes]]);
  for (const item of composition.modules) {
    let label = item.file;
    if (item.directory !== 'Application code') {
      const dependency = /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(item.file);
      label = dependency ? `${dependency[1]} (node_modules)` : 'avenx-core runtime';
    }
    rows.set(label, (rows.get(label) || 0) + item.bytes);
  }
  return [...rows].map(([label, size]) => ({ label, bytes: size }));
}

/**
 * The largest contributors to a budget, largest first.
 * @param {BudgetResult} result - A weighed budget.
 * @param {object} sources - See {@link describeFile}.
 * @param {function(string): number} sizeOf - Raw size of an emitted file.
 * @param {number} [count] - How many to name.
 * @returns {Array<{label: string, bytes: number}>} The result.
 */
export function largestContributors(result, sources, sizeOf, count = 5) {
  return result.files
    .flatMap((file) => describeFile(file, sources, sizeOf(file)))
    .filter((row) => row.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes || a.label.localeCompare(b.label))
    .slice(0, count);
}
