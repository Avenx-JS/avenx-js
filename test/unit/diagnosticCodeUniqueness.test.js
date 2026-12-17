import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const catalogueDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../lib/core/diagnostics/catalogue'
);

// Each catalogue module is an object literal keyed by code, so a repeated key
// silently replaces the earlier entry. Read the source, where every key is visible.
const filesByCode = new Map();
for (const file of fs.readdirSync(catalogueDirectory).filter((name) => name.endsWith('.js')).sort()) {
  const source = fs.readFileSync(path.join(catalogueDirectory, file), 'utf8');
  for (const match of source.matchAll(/^ {2}(AVX_[A-Z]+[0-9]+): \{/gm)) {
    filesByCode.set(match[1], [...(filesByCode.get(match[1]) || []), file]);
  }
}

const duplicates = [...filesByCode]
  .filter(([, files]) => files.length > 1)
  .map(([code, files]) => `${code} (${files.join(', ')})`);

assert.deepEqual(
  duplicates,
  [],
  `Duplicate diagnostic codes in catalogue: ${duplicates.join('; ')}`
);
