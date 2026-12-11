import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FIGURES,
  VERIFIED_DATES,
  compareFigures,
  fixFigures,
  formatFigure,
  readStatedFigures,
  withinTolerance,
} from '../../scripts/check-readme-figures.js';

// Every figure the check knows must still be found in the real README: a
// reworded sentence would otherwise drop out of the check without notice.
const readme = fs.readFileSync(fileURLToPath(new URL('../../README.md', import.meta.url)), 'utf8');
const { figures, missing } = readStatedFigures(readme);
assert.deepEqual(missing, [], 'README figures the check cannot locate');
assert.equal(figures.length, FIGURES.length);

// Counts are exact.
assert.ok(withinTolerance('exact', 305, 305));
assert.ok(!withinTolerance('exact', 305, 306));

// Sizes: a 2 % band, never narrower than 0.01 KB.
assert.ok(withinTolerance('size', 380.56, 380.57), 'a few bytes must not fail');
assert.ok(withinTolerance('size', 380.56, 380.56 * 1.02));
assert.ok(!withinTolerance('size', 371.62, 380.56), 'the stale figure from #1990 must fail');
assert.ok(withinTolerance('size', 0.31, 0.3149), 'two-decimal rounding of a small figure must not fail');
assert.ok(!withinTolerance('size', 0.31, 0.33));

// Approximate figures ("~210"): a 10 % band.
assert.ok(withinTolerance('approx', 210, 213));
assert.ok(!withinTolerance('approx', 250, 213));

// A stale figure is named with both values.
const sample = readStatedFigures('| Unit | 249 files | `npm run test:unit` |').figures;
assert.deepEqual(compareFigures(sample, { unitFiles: 305 }), ['  Unit test files: README says 249, measured 305']);
assert.deepEqual(compareFigures(sample, { unitFiles: 249 }), []);

// --fix needs every "verified" date in the real README, and every measured
// figure must belong to exactly one of them.
for (const date of VERIFIED_DATES) assert.match(readme, date.pattern, `${date.label} not found in README.md`);
for (const figure of FIGURES) {
  const owners = VERIFIED_DATES.filter((date) => date.measures.includes(figure.measure));
  assert.equal(owners.length, 1, `${figure.label} must belong to exactly one verified date`);
}

// Figures are written back in the README's own format.
assert.equal(formatFigure('exact', 371), '371');
assert.equal(formatFigure('size', 444.4321), '444.43');
assert.equal(formatFigure('approx', 213), '210');

// --fix rewrites only stale figures and dates only the sections that changed.
const fixture = [
  '(verified 2026-01-01):',
  '| `bundle.js` | 444.43 KB | 102.08 KB |',
  '(counts verified 2026-01-01):',
  '| Unit | 369 files | `npm run test:unit` |',
  '| Integration | 25 files | `npm run test:integration` |',
].join('\n');
const fixtureFigures = readStatedFigures(fixture).figures;
const current = { jsKb: 444.43, jsGzipKb: 102.08, unitFiles: 369, integrationFiles: 25 };
assert.deepEqual(fixFigures(fixture, fixtureFigures, current, '2026-12-11'), { readme: fixture, fixed: [] });

const fixedReadme = fixFigures(fixture, fixtureFigures, { ...current, unitFiles: 371 }, '2026-12-11');
assert.deepEqual(fixedReadme.fixed, ['  Unit test files: 369 -> 371']);
assert.equal(
  fixedReadme.readme,
  fixture.replace('| 369 files', '| 371 files').replace('(counts verified 2026-01-01)', '(counts verified 2026-12-11)'),
);
assert.deepEqual(compareFigures(readStatedFigures(fixedReadme.readme).figures, { ...current, unitFiles: 371 }), []);

// The second capture of a shared pattern is rewritten without disturbing the first.
const gzipFix = fixFigures(fixture, fixtureFigures, { ...current, jsGzipKb: 110.5 }, '2026-12-11');
assert.match(gzipFix.readme, /^\| `bundle\.js` \| 444\.43 KB \| 110\.50 KB \|$/m);
assert.match(gzipFix.readme, /^\(verified 2026-12-11\):$/m);
assert.match(gzipFix.readme, /\(counts verified 2026-01-01\):/);

console.log('README figure parsing and tolerances behave as documented.');
