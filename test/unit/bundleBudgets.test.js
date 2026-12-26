/**
 * @file bundleBudgets.test.js
 * @description Reading `budgets`, and which files each budget counts.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import loadConfig from '../../lib/config.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import {
  collectBudgetInputs,
  evaluateBudgets,
  formatBudget,
  largestContributors,
  parseSize,
} from '../../lib/compiler/build/budgets.js';

// --- sizes ---------------------------------------------------------------
for (const [text, bytes] of [
  ['250kb', 256000],
  ['1.5 MB', 1572864],
  [' 10B ', 10],
]) {
  assert.equal(parseSize(text), bytes, text);
}
for (const value of ['250', '', '0kb', '-1kb', '1gb', 'kb', '1e3kb', 250, null, undefined, {}]) {
  assert.equal(parseSize(value), null, JSON.stringify(value));
}

// --- invalid values are refused when the configuration loads --------------
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-budget-config-'));
const originalEnv = process.env.NODE_ENV;
const { error: originalError, warn: originalWarn } = logger;
const warnings = [];
process.env.NODE_ENV = 'test';
logger.error = () => {};
logger.warn = (message) => warnings.push(message);

/**
 * Loads a project whose configuration has the given budgets.
 * @param {*} budgets - The section to write.
 * @returns {object} The loaded configuration.
 */
function load(budgets) {
  fs.writeFileSync(path.join(root, 'avenx.config.json'), JSON.stringify({ budgets }));
  return loadConfig(root);
}

try {
  for (const [budgets, message] of [
    [[], /budgets must be an object/],
    [{ total: 250 }, /budgets\.total must be .* not 250/],
    [{ css: '40' }, /budgets\.css must be .* not "40"/],
    [{ pages: '40kb' }, /budgets\.pages must be an object/],
    [{ pages: { 'user-profile': '0kb' } }, /budgets\.pages\.user-profile must be .* not "0kb"/],
    [{ warnAtPercent: 101 }, /budgets\.warnAtPercent must be .* not 101/],
    [{ warnAtPercent: '90' }, /budgets\.warnAtPercent must be .* not "90"/],
    [{ total: '$AVENX_TEST_UNSET_BUDGET' }, /budgets\.total must be .* not ""/],
  ]) {
    assert.throws(() => load(budgets), message);
  }
  assert.deepEqual(load({ total: '1mb' }).budgets, { total: '1mb' });
  assert.deepEqual(warnings, []);
  load({ totl: '1mb' });
  assert.match(warnings[0], /"budgets\.totl".*Did you mean "budgets\.total"/);

  fs.writeFileSync(path.join(root, 'avenx.config.json'), '{}');
  assert.equal(Object.hasOwn(loadConfig(root), 'budgets'), false, 'there are no default budgets');
} finally {
  logger.error = originalError;
  logger.warn = originalWarn;
  if (originalEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalEnv;
  fs.rmSync(root, { recursive: true, force: true });
}

// --- a page is charged for every file a first visit downloads --------------
const files = {
  'app.js': 'j'.repeat(1000),
  'app.css': 'c'.repeat(100),
  'pages/home.page.js': 'h'.repeat(10),
  'pages/user-profile.page.js': 'u'.repeat(20),
  'pages/small.page.js': 's'.repeat(3),
  'pages/large.page.js': 'l'.repeat(5),
};
const sizeOf = (file) => files[file].length;
const split = [
  ['Home', 'home'],
  ['UserProfile', 'user-profile'],
  ['SmallLayout', 'small'],
  ['LargeLayout', 'large'],
].map(([name, file]) => ({ name, kind: 'page', chunkPath: `./pages/${file}.page.js` }));
const inputs = collectBudgetInputs({
  js: 'app.js',
  css: 'app.css',
  registrations: [{ name: 'cart', kind: 'bridge' }, ...split],
  layouts: new Map([['UserProfile', new Set(['SmallLayout', 'LargeLayout', 'Missing'])]]),
  sizeOf,
});
assert.deepEqual(inputs.assets, Object.keys(files), 'every file is in the total once');
assert.deepEqual(inputs.pages.Home, ['app.js', 'app.css', 'pages/home.page.js']);
assert.deepEqual(
  inputs.pages.UserProfile,
  ['app.js', 'app.css', 'pages/user-profile.page.js', 'pages/large.page.js'],
  'one visit mounts one layout, so the largest is charged',
);

const eager = collectBudgetInputs({
  js: 'app.js',
  css: 'app.css',
  registrations: split.map(({ name, kind }) => ({ name, kind })),
  layouts: new Map([['Home', new Set(['LargeLayout'])]]),
  sizeOf,
});
assert.deepEqual(eager.assets, ['app.js', 'app.css']);
assert.deepEqual(eager.pages.Home, ['app.js', 'app.css'], 'without splitting every page is in the bundle');

// --- status, both sizes and the page key spellings --------------------------
const { results, unknownPages } = evaluateBudgets(
  {
    total: '1138b',
    css: '99b',
    pages: { Home: '2kb', 'user-profile': '1120b', toString: '1kb' },
    warnAtPercent: 99,
  },
  inputs,
  (file) => files[file],
);
assert.deepEqual(
  results.map(({ name, status, bytes, marginBytes }) => [name, status, bytes, marginBytes]),
  [
    ['total', 'near', 1138, 0],
    ['css', 'over', 100, -1],
    ['pages.Home', 'ok', 1110, 938],
    ['pages.user-profile', 'over', 1125, -5],
  ],
  'a size equal to the limit is within it',
);
assert.deepEqual(unknownPages, ['toString']);
assert.equal(results[1].gzipBytes, gzipSync(files['app.css']).length);
assert.match(formatBudget(results[1]), /^css: 0\.10 KB of 0\.10 KB \(101\.0%\), over by 1 byte \(/);

// --- contributors: the runtime is one row, and so is each package -----------
const composition = {
  file: 'app.js',
  overhead: { bytes: 50 },
  modules: [
    { file: 'lib/core/a.js', directory: 'lib/core', bytes: 300 },
    { file: 'lib/core/b.js', directory: 'lib/core', bytes: 200 },
    { file: 'node_modules/@scope/pkg/x.js', directory: 'node_modules/@scope/pkg', bytes: 100 },
    { file: 'node_modules/@scope/pkg/y.js', directory: 'node_modules/@scope/pkg', bytes: 150 },
    { file: 'lib/mine.js', directory: 'Application code', bytes: 200 },
  ],
};
const sources = { composition, css: 'app.css', stylesheets: [{ file: 'src/a.css', bytes: 90 }] };
assert.deepEqual(largestContributors(results[0], sources, sizeOf), [
  { label: 'avenx-core runtime', bytes: 500 },
  { label: '@scope/pkg (node_modules)', bytes: 250 },
  { label: 'lib/mine.js', bytes: 200 },
  { label: 'src/a.css', bytes: 90 },
  { label: 'other output in app.js', bytes: 50 },
]);

console.log('✅ Bundle budget tests passed!');
