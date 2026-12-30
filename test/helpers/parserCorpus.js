/**
 * @file parserCorpus.js
 * @description Compares the compiler's JavaScript parser with acorn on the
 * repository's own JavaScript, built bundles included.
 *
 * test/unit/jsParserDifferential.test.js runs this script in a process of its
 * own, with coverage off. Coverage counts every block that runs, which makes
 * both parsers about four times slower, and that was enough to reach the
 * runner's time limit in the coverage job. The hand-written cases stay in the
 * test and still count for the parser's coverage.
 */

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { differential, listJsFiles } from './parserOracle.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const corpusDirs = ['lib', 'bin', 'scripts', 'test', 'templates', 'plugins', 'benches'];
const skipDirs = new Set(['node_modules', '.git', 'coverage', 'test-project', 'interactive-test-project', 'scratch']);
const files = corpusDirs.flatMap((dir) => listJsFiles(path.join(rootDir, dir), { skip: skipDirs }));
assert.ok(files.length > 200, `the corpus should cover the repository, found ${files.length} files`);

let bytes = 0;
for (const file of files) {
  let source;
  try {
    source = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') continue;
    throw err;
  }
  bytes += source.length;
  const difference = differential(source, { sourceType: 'module', locations: true });
  assert.strictEqual(difference, null, `${path.relative(rootDir, file)}: ${difference}`);
}
console.log(`  ✅ ${files.length} repository files (${(bytes / 1e6).toFixed(1)} MB) parse identically.`);
