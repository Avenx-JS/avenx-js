/**
 * @file growthBudgets.test.js
 * @description Growth budgets: reading them, weighing them against a stored
 * baseline, and what each kind of finding says.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  evaluateBudgets,
  hasGrowthBudgets,
  parseGrowth,
  validateBudgets,
  withoutGrowthBudgets,
} from '../../lib/compiler/build/budgets.js';
import { checkGrowth, describeGrowth, formatGrowthCheck } from '../../lib/compiler/build/growth.js';

// --- reading the configuration ---------------------------------------------
for (const [text, expected] of [
  ['2%', { percent: 2 }],
  [' 0.5 % ', { percent: 0.5 }],
  ['0%', { percent: 0 }],
  ['5kb', { bytes: 5120 }],
  ['0kb', { bytes: 0 }],
]) {
  assert.deepEqual(parseGrowth(text), expected, text);
}
for (const value of ['2', '-2%', '%', '2 percent', '1e2%', '', 2, null, undefined, {}]) {
  assert.equal(parseGrowth(value), null, JSON.stringify(value));
}

for (const valid of [
  { total: '1mb' },
  { total: { max: '1mb' } },
  { total: { growth: '2%' }, css: { max: '40kb', growth: '1kb' }, pages: { home: { growth: '0b' }, about: '1mb' } },
  { baseline: '../sizes/app.json' },
]) {
  assert.doesNotThrow(() => validateBudgets(valid), JSON.stringify(valid));
}
for (const [budgets, message] of [
  [{ total: { growth: 2 } }, /budgets\.total\.growth must be a percentage such as "2%" or a size .* not 2$/],
  [{ pages: { home: { growth: '-1%' } } }, /budgets\.pages\.home\.growth must be .* not "-1%"/],
  [{ css: { max: '0kb', growth: '1%' } }, /budgets\.css\.max must be a positive size .* not "0kb"/],
  [{ total: { growth: null } }, /budgets\.total\.growth must be .* not null/],
  [{ total: {} }, /budgets\.total must set "max", "growth" or both/],
  [{ total: { max: '1mb', grwth: '2%' } }, /budgets\.total has an unknown option "grwth"/],
  [{ total: ['2%'] }, /budgets\.total must be a positive size/],
  [{ total: '2%' }, /budgets\.total must be a positive size/],
  [{ baseline: ' ' }, /budgets\.baseline must be the path/],
  [{ baseline: 5 }, /budgets\.baseline must be the path/],
]) {
  assert.throws(() => validateBudgets(budgets), message);
}

const mixed = {
  total: { max: '2kb', growth: '2%' },
  css: { growth: '1kb' },
  pages: { Home: '1kb', About: { growth: '1%' } },
  warnAtPercent: 80,
};
assert.equal(hasGrowthBudgets(mixed), true);
assert.equal(hasGrowthBudgets({ total: { max: '1kb' }, pages: { Home: '1kb' } }), false);
assert.equal(hasGrowthBudgets(undefined), false);
assert.deepEqual(withoutGrowthBudgets(mixed), { total: '2kb', pages: { Home: '1kb' }, warnAtPercent: 80 });

// --- fixtures ----------------------------------------------------------------
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-growth-'));
const file = path.join(root, 'sizes.json');
const main = ['app.js', 'app.css'];
const pages = {
  Home: [...main, 'pages/home.js'],
  About: [...main, 'pages/about.js'],
  Team: [...main, 'pages/team.js', 'pages/shell.js'],
  Shell: [...main, 'pages/shell.js'],
};
const sizes = {
  'app.js': 10000,
  'app.css': 1000,
  'pages/home.js': 500,
  'pages/about.js': 500,
  'pages/team.js': 500,
  'pages/shell.js': 200,
};
const inputsOf = (map) => ({ assets: [...new Set([...main, ...Object.values(map).flat()])], pages: map });

/**
 * Writes a baseline.
 * @param {object} [change] - Properties to replace.
 * @param {object} [raw] - Raw sizes by file.
 */
function save(change = {}, raw = sizes) {
  const assets = Object.fromEntries(
    Object.entries(raw).map(([name, size]) => [name, { raw: size, minified: size, gzipped: 1 }]),
  );
  fs.writeFileSync(file, JSON.stringify({ version: 2, mode: 'production', assets, pages, ...change }));
}

/**
 * Weighs a build with some file sizes changed.
 * @param {object} budgets - The section, without the baseline path.
 * @param {object} [changes] - New sizes by file.
 * @param {object} [options] - Other options of checkGrowth.
 * @returns {object} The check, with its findings and lines.
 */
function weigh(budgets, changes = {}, options = {}) {
  const current = { ...sizes, ...changes };
  const check = checkGrowth({
    budgets: { baseline: 'sizes.json', ...budgets },
    inputs: inputsOf(pages),
    sizeOf: (name) => current[name],
    rootDir: root,
    production: true,
    ...options,
  });
  return { ...check, texts: describeGrowth(check), lines: formatGrowthCheck(check) };
}

try {
  const each = (growth) => ({ pages: Object.fromEntries(Object.keys(pages).map((name) => [name, { growth }])) });
  save();

  assert.equal(
    checkGrowth({
      budgets: { total: '1kb' },
      inputs: inputsOf(pages),
      sizeOf: () => 1,
      rootDir: root,
      production: true,
    }),
    null,
    'nothing is read without a growth budget',
  );

  // --- both units, at the limit and one byte past it ---------------------------
  for (const [growth, allowed] of [
    ['1%', 115],
    ['100b', 100],
    ['0%', 0],
    ['0kb', 0],
  ]) {
    const at = weigh({ pages: { home: { growth } } }, { 'pages/home.js': 500 + allowed });
    assert.equal(at.results[0].status, 'ok', `${growth}: growth equal to the budget is within it`);
    assert.deepEqual(at.texts, []);
    const past = weigh({ pages: { home: { growth } } }, { 'pages/home.js': 501 + allowed });
    assert.equal(past.results[0].status, 'over', growth);
    assert.equal(past.results[0].allowedBytes, allowed);
  }
  assert.equal(weigh({ total: { growth: '0%' } }, { 'app.js': 1 }).results[0].status, 'ok', 'shrinking always passes');

  // --- the message names the page, both sizes, the growth and the budget --------
  const own = weigh({ pages: { home: { growth: '1kb' } } }, { 'pages/home.js': 2548 });
  assert.equal(own.texts.length, 1);
  assert.match(
    own.texts[0],
    /^budgets\.pages\.home grew too much: 11\.23 KB in the baseline, 13\.23 KB now, \+2\.00 KB \(\+17\.8%\), over the growth budget of 1\.00 KB\./,
  );
  assert.match(own.texts[0], /\+2\.00 KB {2}pages\/home\.js/);
  assert.match(own.texts[0], /avenx stats --save --build to update sizes\.json/);

  // --- total and css -----------------------------------------------------------
  const whole = weigh({ total: { growth: '2%' }, css: { growth: '10b' } }, { 'app.css': 2000 });
  assert.deepEqual(
    whole.results.map(({ name, baselineBytes, bytes }) => [name, baselineBytes, bytes]),
    [
      ['total', 12700, 13700],
      ['css', 1000, 2000],
    ],
  );
  assert.equal(whole.texts.length, 2);
  assert.equal(whole.texts.join('').match(/If this growth is intended/g).length, 1);
  assert.match(whole.texts[0], /growth budget of 2%, 0\.25 KB/);

  // --- shared code is one finding, whichever pages it pushes over ------------------
  const shared = weigh(each('1kb'), { 'app.js': 12048, 'pages/about.js': 2600 });
  assert.equal(shared.texts.length, 2);
  assert.match(
    shared.texts[0],
    /^budgets\.pages\.About grew too much/,
    'a page that also grew by itself is named for it',
  );
  assert.match(
    shared.texts[1],
    /^code shared between pages grew too much for budgets\.pages\.Home, budgets\.pages\.Team, budgets\.pages\.Shell\./,
  );
  assert.match(shared.texts[1], /Changed shared files \(raw\):\n +\+2\.00 KB {2}app\.js\n/);
  assert.match(
    shared.texts[1],
    /pages\.Home: 11\.23 KB in the baseline, 13\.23 KB now, \+2\.00 KB \(\+17\.8%\), growth budget 1\.00 KB/,
  );
  assert.doesNotMatch(shared.texts[1], /moved/);

  // Code that leaves a page for the main bundle adds nothing to the build.
  const moved = weigh(each('100b'), { 'app.js': 10400, 'pages/home.js': 100 });
  assert.deepEqual(
    moved.results.map((result) => result.status),
    ['ok', 'over', 'over', 'over'],
  );
  assert.equal(moved.texts.length, 1);
  assert.match(
    moved.texts[0],
    /The build as a whole changed by \+0\.00 KB\. Its other files shrank by 0\.39 KB, so this can be code that moved/,
  );

  // A layout is shared by the pages under it, but starting to use one is not.
  assert.match(
    weigh(each('100b'), { 'pages/shell.js': 500 }).texts[0],
    /for budgets\.pages\.Team, budgets\.pages\.Shell\./,
  );
  const adopted = weigh(each('100b'), {}, { inputs: inputsOf({ ...pages, Home: [...pages.Home, 'pages/shell.js'] }) });
  assert.equal(adopted.texts.length, 1);
  assert.match(adopted.texts[0], /^budgets\.pages\.Home grew too much[\s\S]*pages\/shell\.js \(not counted before\)/);

  // With one page nothing is shared, so the page itself is named.
  const single = { Home: main };
  save({ pages: single });
  assert.match(
    weigh({ pages: { Home: { growth: '1%' } } }, { 'app.js': 20000 }, { inputs: inputsOf(single) }).texts[0],
    /^budgets\.pages\.Home/,
  );

  // --- an empty baseline has no percentage --------------------------------------
  save({}, { ...sizes, 'app.css': 0 });
  const empty = weigh({ css: { growth: '50%' } });
  assert.equal(empty.results[0].percent, null);
  assert.match(empty.texts[0], /0\.00 KB in the baseline, 0\.98 KB now, \+0\.98 KB \(from an empty baseline\)/);
  assert.equal(weigh({ css: { growth: '1kb' } }).results[0].status, 'ok', 'a size still works from zero');
  assert.equal(weigh({ css: { growth: '50%' } }, { 'app.css': 0 }).results[0].status, 'ok');
  assert.doesNotMatch(empty.lines.concat(empty.texts).join(), /NaN|Infinity/);

  // --- nothing to compare with passes, with a note --------------------------------
  save({ pages: { Home: pages.Home } });
  const added = weigh(each('0%'));
  assert.deepEqual(
    added.results.map((result) => result.status),
    ['ok', 'new', 'new', 'new'],
  );
  assert.deepEqual(added.texts, []);
  assert.match(added.lines[1], /^pages\.About: 11\.23 KB, new since the baseline/);
  for (const baseline of ['none.json', 'no/such/directory/sizes.json', path.join(root, 'none.json')]) {
    const missing = weigh({ total: { growth: '1%' }, baseline });
    assert.match(missing.note, /There is no size baseline at .* Run avenx stats --save/);
    assert.deepEqual(missing.texts, []);
    assert.deepEqual(missing.lines, [missing.note]);
  }

  // --- a baseline that is there but cannot be used is a fault, not a note -----------
  const total = { total: { growth: '100%' } };
  const problem = (message) => {
    const check = weigh(total);
    assert.equal(check.note, undefined);
    assert.equal(check.texts.length, 1);
    assert.match(check.texts[0], message);
    assert.match(check.texts[0], /sizes\.json[\s\S]*To replace it, run avenx stats --save --build/);
  };
  save({ mode: 'development' });
  problem(/saved from a development build and cannot be compared with a production build/);
  save({ mode: undefined });
  problem(/saved without the build mode and pages/);
  save({ pages: undefined });
  problem(/saved without the build mode and pages/);
  save({ mode: 'fast' });
  problem(/Invalid build mode/);
  save({ pages: { Home: ['gone.js'] } });
  problem(/page Home names a file that is not listed/);
  save({ pages: [] });
  problem(/Invalid "pages"/);
  save({ version: 3 });
  problem(/Unsupported size baseline/);
  save({}, { 'app.js': -1 });
  problem(/Invalid size baseline entry: app\.js/);
  for (const text of ['', '<<<<<<< HEAD\n{}', 'null']) {
    fs.writeFileSync(file, text);
    problem(text === 'null' ? /Unsupported/ : /not valid JSON/);
  }
  assert.match(weigh({ ...total, baseline: '.' }).problem, /cannot be used/, 'a directory is not a missing file');

  // A development build does not read the file at all.
  const dev = weigh(total, {}, { production: false });
  assert.match(dev.note, /only checked in a production build/);
  assert.deepEqual(dev.texts, []);

  // --- limits beside growth ------------------------------------------------------
  const { results, unknownPages } = evaluateBudgets(
    {
      total: { max: '1kb', growth: '2%' },
      css: { growth: '1%' },
      pages: { Home: { growth: '1%' }, Hom: { growth: '1%' } },
    },
    inputsOf(pages),
    (name) => 'x'.repeat(sizes[name]),
  );
  assert.deepEqual(
    results.map(({ name, status }) => [name, status]),
    [['total', 'over']],
    'only "max" is a limit',
  );
  assert.deepEqual(unknownPages, ['Hom'], 'a misspelled page is found for growth budgets as well');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('✅ Growth budget tests passed!');
