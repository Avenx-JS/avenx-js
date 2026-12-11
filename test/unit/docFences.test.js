import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDocFences, extractFenceLanguages } from '../../scripts/check-doc-fences.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scriptPath = path.join(rootDir, 'scripts/check-doc-fences.js');

// 1. Fence extraction handles info strings, untagged fences, nested fences, and frontmatter
const extracted = extractFenceLanguages(
  [
    '---',
    'title: Example',
    '---',
    '',
    '```javascript avenx-build',
    'const x = 1;',
    '```',
    '',
    '```',
    'plain tree',
    '```',
    '',
    '````markdown',
    '```UnknownInner',
    '```',
    '````',
    '',
    '~~~ Javascript',
    'const y = 2;',
    '~~~',
  ].join('\n'),
);

assert.deepEqual(extracted, [
  { line: 5, language: 'javascript' },
  { line: 9, language: '' },
  { line: 13, language: 'markdown' },
  { line: 18, language: 'Javascript' },
]);

// 2. Live repository documentation has zero unrecognized fence languages
const repoMessages = [];
const repoResult = checkDocFences({ report: (message) => repoMessages.push(message) });
assert.ok(repoResult.files > 0, 'Expected documentation files to be scanned');
assert.ok(repoResult.checked > 0, 'Expected tagged fences to be checked');
assert.deepEqual(repoResult.unknown, [], `Expected no unrecognized fence languages: ${repoMessages.join('\n')}`);

// 3. Temp fixture verifies valid languages pass and unknown/capitalized languages fail
const tmpRoot = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-doc-fences-'));

try {
  const docsDir = path.join(tmpRoot, 'docs');
  fs.mkdirSync(docsDir, { recursive: true });

  fs.writeFileSync(
    path.join(docsDir, 'valid.md'),
    ['```javascript', 'const a = 1;', '```', '', '```js', 'const b = 2;', '```', '', '```', 'untagged', '```'].join(
      '\n',
    ),
  );

  const ok = checkDocFences({ docsDirectory: docsDir, report: () => {} });
  assert.equal(ok.files, 1);
  assert.equal(ok.checked, 2);
  assert.deepEqual(ok.unknown, []);

  fs.writeFileSync(
    path.join(docsDir, 'broken.md'),
    ['```Javascript', 'const a = 1;', '```', '', '```notalang', 'x', '```'].join('\n'),
  );

  const messages = [];
  const broken = checkDocFences({ docsDirectory: docsDir, report: (message) => messages.push(message) });
  assert.deepEqual(broken.unknown, [
    { file: 'broken.md', line: 1, language: 'Javascript' },
    { file: 'broken.md', line: 5, language: 'notalang' },
  ]);
  assert.ok(messages.some((line) => line.includes('broken.md:1') && line.includes('Javascript')));
  assert.ok(messages.some((line) => line.includes('broken.md:5') && line.includes('notalang')));

  const cliFail = spawnSync(process.execPath, [scriptPath, docsDir], { encoding: 'utf8' });
  assert.equal(cliFail.status, 1);
  assert.match(cliFail.stdout, /broken\.md:1.*"Javascript"/);

  console.log('Documentation fence checker tests passed.');
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
