/**
 * @file explainList.test.js
 * @description `avenx explain --list` prints every catalogued code, supports
 * its filters, and its --json entries share the single-code payload shape.
 */
import assert from 'assert';
import path from 'path';
import { spawnSync } from 'child_process';
import test from 'node:test';
import { fileURLToPath } from 'url';
import { DIAGNOSTIC_CATALOGUE } from '../../lib/core/diagnostics/catalogue.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const cliPath = path.join(repoRoot, 'bin/avenx.js');

console.log('Testing avenx explain --list...');

/**
 * Runs `avenx explain` with the given arguments and colors off.
 * @param {string[]} args
 * @returns {{status: number|null, stdout: string, stderr: string}}
 */
function explain(args) {
  const env = { ...process.env, NO_COLOR: '1' };
  delete env.FORCE_COLOR;
  return spawnSync(process.execPath, [cliPath, 'explain', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    env,
  });
}

const catalogueCodes = Object.keys(DIAGNOSTIC_CATALOGUE);

const listing = explain(['--list']);
assert.strictEqual(listing.status, 0, listing.stderr);
for (const code of catalogueCodes) {
  assert.ok(listing.stdout.includes(`${code}  `), `--list should print ${code}`);
}
console.log(`  ✅ all ${catalogueCodes.length} catalogue codes appear in --list`);

const categories = [...new Set(catalogueCodes.map((code) => DIAGNOSTIC_CATALOGUE[code].category))];
assert.ok(categories.every((c) => listing.stdout.includes(`${c.toUpperCase()} (`)), 'every category should have a heading');
console.log('  ✅ codes are grouped under their categories');

const json = explain(['--list', '--json']);
assert.strictEqual(json.status, 0, json.stderr);
const entries = JSON.parse(json.stdout);
assert.strictEqual(entries.length, catalogueCodes.length, '--json should emit one entry per code');
const single = JSON.parse(explain(['AVX_W40', '--json']).stdout);
const w40 = entries.find((e) => e.code === 'AVX_W40');
assert.deepStrictEqual(
  Object.keys(w40).filter((k) => k !== 'configurable').sort(),
  Object.keys(single).sort(),
  '--json list entries should share the single-code payload fields',
);
assert.strictEqual(w40.configurable, true, 'AVX_W40 is a configurable warning');
assert.strictEqual(entries.find((e) => e.code === 'AVX_R18').configurable, false, 'runtime errors are not configurable');
console.log('  ✅ --json entries match the single-code shape and report configurable');

const fixable = JSON.parse(explain(['--list', '--fixable', '--json']).stdout);
assert.deepStrictEqual(
  fixable.map((e) => e.code),
  entries.filter((e) => DIAGNOSTIC_CATALOGUE[e.code].fix).map((e) => e.code),
  '--fixable keeps the codes the catalogue has a fix for',
);
assert.ok(fixable.length > 0 && fixable.every((e) => e.fixable === true && e.fix));
assert.strictEqual(single.fixable, false, 'AVX_W40 needs a decision');
const explained = explain([fixable[0].code]).stdout;
assert.ok(explained.includes('avenx check --fix') && explained.includes(fixable[0].fix), explained);
assert.ok(!explain(['AVX_W40']).stdout.includes('avenx check --fix'));
console.log('  ✅ --fixable lists the codes check --fix can correct, and explain shows the fix');

const warnings = JSON.parse(explain(['--list', 'W', '--json']).stdout);
assert.ok(warnings.length > 0 && warnings.every((e) => e.code.startsWith('AVX_W')), 'W filters to warning codes');
const errors = JSON.parse(explain(['--list', 'error', '--json']).stdout);
assert.ok(errors.every((e) => e.severity === 'error'), 'severity filter keeps only errors');
const styling = JSON.parse(explain(['--list', '--category', 'styling', '--json']).stdout);
assert.ok(styling.length > 0 && styling.every((e) => e.category === 'styling'), '--category keeps one category');
console.log('  ✅ severity, code-letter and --category filters narrow the list');

const badCategory = explain(['--list', '--category', 'nope']);
assert.strictEqual(badCategory.status, 1, 'an unknown category should exit 1');
assert.ok(/Unknown category 'nope'/.test(badCategory.stderr), badCategory.stderr);
console.log('  ✅ an unknown category is rejected');

const bare = explain([]);
assert.strictEqual(bare.status, 1, 'bare explain should still exit 1');
assert.ok(bare.stderr.includes('avenx explain --list'), 'bare explain should point at --list');
console.log('  ✅ bare explain points at --list');

for (const [field, query, code] of [
  ['code', 'vX_w40', 'AVX_W40'],
  ['name', 'uNdEcLaReDrEfErEnCe', 'AVX_W03'],
]) {
  test(`search matches a case-insensitive ${field} substring`, () => {
    const result = explain(['--list', '--search', query, '--json']);
    assert.strictEqual(result.status, 0, result.stdout || result.stderr);
    assert.strictEqual(result.stderr, '');
    assert.deepStrictEqual(JSON.parse(result.stdout), entries.filter((entry) => entry.code === code));
  });
}

test('search matches summaries and prints grouped rows and the catalogue total', () => {
  const query = 'StYlE bLoCk';
  const result = explain(['--list', '--search', query]);
  assert.strictEqual(result.status, 0, result.stderr);
  assert.strictEqual(result.stderr, '');
  assert.match(result.stdout, /^COMPILER \(4\)$/m);
  const rows = result.stdout.matchAll(/^ {2}(AVX_\w+)\s+(?:warning|error)\s+(?:not )?configurable\s+\w+/gm);
  assert.deepStrictEqual(
    [...rows].map((match) => match[1]),
    ['AVX_C24', 'AVX_W49', 'AVX_W55', 'AVX_W92'],
  );
  assert.ok(result.stdout.trimEnd().endsWith(`4 of ${catalogueCodes.length} diagnostics match "${query}".`));
});

test('equals-form search combines with category filtering and preserves the JSON entries', () => {
  const bridgeEntries = entries.filter(({ code, name, summary }) => /bridge/i.test(`${code}\n${name}\n${summary}`));
  const runtimeBridgeEntries = bridgeEntries.filter(({ category }) => category === 'runtime');
  assert.ok(runtimeBridgeEntries.length > 0 && runtimeBridgeEntries.length < bridgeEntries.length);
  const result = explain(['--list', '--category', 'runtime', '--search=bRiDgE', '--json']);
  assert.strictEqual(result.status, 0, result.stdout || result.stderr);
  assert.strictEqual(result.stderr, '');
  assert.deepStrictEqual(JSON.parse(result.stdout), runtimeBridgeEntries);
});

test('search combines with severity and code-letter filters', () => {
  const result = explain(['--list', 'warning', 'W', '--search', 'style block', '--json']);
  assert.strictEqual(result.status, 0, result.stdout || result.stderr);
  assert.deepStrictEqual(JSON.parse(result.stdout).map(({ code }) => code), ['AVX_W49', 'AVX_W55', 'AVX_W92']);
});

test('a search with no matches succeeds and prints a clear zero count', () => {
  const query = 'zzzz-no-diagnostic-zzzz';
  const result = explain(['--list', '--search', query]);
  assert.strictEqual(result.status, 0, result.stderr);
  assert.strictEqual(result.stderr, '');
  assert.ok(result.stdout.includes(`No diagnostics match "${query}" (0 of ${catalogueCodes.length}).`));
});

test('an empty search and category intersection produces a successful JSON array', () => {
  const result = explain(['--list', '--search=bridge', '--category=styling', '--json']);
  assert.strictEqual(result.status, 0, result.stdout || result.stderr);
  assert.strictEqual(result.stderr, '');
  assert.deepStrictEqual(JSON.parse(result.stdout), []);
});

test('an invalid category still reports valid names when search is present', () => {
  const result = explain(['--list', '--search=bridge', '--category=nope', '--json']);
  assert.strictEqual(result.status, 1, result.stdout || result.stderr);
  assert.strictEqual(result.stderr, '');
  assert.deepStrictEqual(JSON.parse(result.stdout), {
    error: `Unknown category 'nope'. Categories: ${[...categories].sort().join(', ')}`,
  });
});

for (const searchArgs of [['--search'], ['--search='], ['--search', ' ']]) {
  test(`search rejects missing text for ${JSON.stringify(searchArgs)}`, () => {
    const result = explain(['--list', ...searchArgs, '--json']);
    assert.strictEqual(result.status, 1, 'missing search text should exit 1');
    assert.strictEqual(result.stderr, '');
    assert.deepStrictEqual(JSON.parse(result.stdout), { error: '--search needs search text' });
  });
}

test('empty filters without search keep their existing exit behavior', () => {
  const args = ['--list', 'error', '--category', 'styling'];
  const human = explain(args);
  assert.strictEqual(human.status, 1, 'an empty human list without search should exit 1');
  assert.match(human.stderr, /No diagnostic codes match those filters/);
  const json = explain([...args, '--json']);
  assert.strictEqual(json.status, 0, json.stdout || json.stderr);
  assert.strictEqual(json.stderr, '');
  assert.deepStrictEqual(JSON.parse(json.stdout), []);
});

test('--severity filters to error or warning and prints total match count', () => {
  const errorJson = explain(['--list', '--severity', 'error', '--json']);
  assert.strictEqual(errorJson.status, 0, errorJson.stderr);
  const errorEntries = JSON.parse(errorJson.stdout);
  assert.ok(errorEntries.length > 0 && errorEntries.every((e) => e.severity === 'error'));
  assert.deepStrictEqual(errorEntries, entries.filter((e) => e.severity === 'error'));

  const warnHuman = explain(['--list', '--severity=warning']);
  assert.strictEqual(warnHuman.status, 0, warnHuman.stderr);
  const warnCount = entries.filter((e) => e.severity === 'warning').length;
  assert.ok(warnHuman.stdout.trimEnd().endsWith(`${warnCount} of ${catalogueCodes.length} diagnostics match.`));
});

test('--configurable filters to configurable warnings and composes with --severity and --category', () => {
  const confJson = explain(['--list', '--configurable', '--json']);
  assert.strictEqual(confJson.status, 0, confJson.stderr);
  const confEntries = JSON.parse(confJson.stdout);
  assert.ok(confEntries.length > 0 && confEntries.every((e) => e.configurable === true));
  assert.deepStrictEqual(confEntries, entries.filter((e) => e.configurable));

  const combined = explain(['--list', '--severity', 'warning', '--configurable', '--category', 'accessibility', '--json']);
  assert.strictEqual(combined.status, 0, combined.stderr);
  assert.deepStrictEqual(
    JSON.parse(combined.stdout),
    entries.filter((e) => e.severity === 'warning' && e.configurable && e.category === 'accessibility'),
  );
});

test('unknown or missing --severity reports valid severities and exits 1', () => {
  const unknown = explain(['--list', '--severity', 'info', '--json']);
  assert.strictEqual(unknown.status, 1);
  assert.deepStrictEqual(JSON.parse(unknown.stdout), {
    error: "Unknown severity 'info'. Valid severities: error, warning",
  });

  for (const args of [['--severity'], ['--severity=']]) {
    const missing = explain(['--list', ...args, '--json']);
    assert.strictEqual(missing.status, 1);
    assert.deepStrictEqual(JSON.parse(missing.stdout), {
      error: '--severity needs a severity level (error, warning)',
    });
  }
});

test('no-match with --severity or --configurable exits 0 with a clear message', () => {
  const result = explain(['--list', '--severity', 'error', '--configurable']);
  assert.strictEqual(result.status, 0, result.stderr);
  assert.strictEqual(result.stderr, '');
  assert.ok(result.stdout.includes(`No diagnostics match those filters (0 of ${catalogueCodes.length}).`));
});
