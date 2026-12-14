import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDocLinks, extractHeadingAnchors, slugHeading } from '../../scripts/check-doc-links.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scriptPath = path.join(rootDir, 'scripts/check-doc-links.js');

// 1. Starlight-compatible heading slugging (em-dashes, backticks, ampersands, numbered headings)
assert.equal(slugHeading('AVX_W28 — COMPILER_MULTIPLE_STATE_TAGS'), 'avx_w28--compiler_multiple_state_tags');
assert.equal(slugHeading('AVX_R18 — REACTIVE_DEADLOCK_DETECTED'), 'avx_r18--reactive_deadlock_detected');
assert.equal(slugHeading('Watchers & Advanced Options (`$watch`)'), 'watchers--advanced-options-watch');
assert.equal(slugHeading('6. `avenx check` (alias: `lint`)'), '6-avenx-check-alias-lint');

// 2. Frontmatter, code fences, and duplicate headings
const anchors = extractHeadingAnchors(
  [
    '---',
    'title: Example',
    '# frontmatter-comment',
    '---',
    '',
    '## Overview',
    '',
    '```markdown',
    '## Not A Heading',
    '```',
    '',
    '~~~md',
    '### Also Not A Heading',
    '~~~',
    '',
    '## Overview',
    '### Overview',
  ].join('\n'),
);

assert.deepEqual([...anchors], ['overview', 'overview-1', 'overview-2']);

// 3. Live repository documentation passes with zero broken internal links
const repoMessages = [];
const repoResult = checkDocLinks({ report: (message) => repoMessages.push(message) });
assert.ok(repoResult.files > 0, 'Expected documentation files to be scanned');
assert.ok(repoResult.checked > 0, 'Expected internal links to be checked');
assert.deepEqual(repoResult.broken, [], `Expected no broken links in repo docs: ${repoMessages.join('\n')}`);

// 4. Temp fixture tests: valid links, external links ignored, missing page, missing anchor, and CLI exit code
const tmpRoot = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-doc-links-'));

try {
  const docsDir = path.join(tmpRoot, 'docs');
  fs.mkdirSync(path.join(docsDir, 'guides'), { recursive: true });
  fs.mkdirSync(path.join(docsDir, 'ref'), { recursive: true });

  fs.writeFileSync(
    path.join(docsDir, 'ref/errors.md'),
    ['---', 'title: Errors', '---', '', '### AVX_R18 — REACTIVE_DEADLOCK_DETECTED', ''].join('\n'),
  );
  fs.writeFileSync(
    path.join(docsDir, 'guides/deadlock.md'),
    [
      '---',
      'title: Deadlock',
      '---',
      '',
      '## Overview',
      '',
      'See [errors](/ref/errors/#avx_r18--reactive_deadlock_detected), [no-slash](/ref/errors),',
      '[same-page](#overview), and [external](https://example.com/404#nope).',
      '',
      '```markdown',
      'Ignore [example](/does/not/exist).',
      '```',
      '',
    ].join('\n'),
  );

  const ok = checkDocLinks({ docsDirectory: docsDir, report: () => {} });
  assert.equal(ok.files, 2);
  assert.equal(ok.checked, 3);
  assert.deepEqual(ok.broken, []);

  // Break both a page link and an anchor link
  fs.writeFileSync(
    path.join(docsDir, 'guides/deadlock.md'),
    [
      '## Overview',
      '',
      'Broken [missing page](/guides/nope/) and [bad anchor](/ref/errors/#wrong-anchor) and [bad local](#missing).',
    ].join('\n'),
  );

  const messages = [];
  const broken = checkDocLinks({ docsDirectory: docsDir, report: (message) => messages.push(message) });
  assert.equal(broken.broken.length, 3);
  assert.equal(broken.broken[0].reason, 'missing-page');
  assert.equal(broken.broken[0].file, 'guides/deadlock.md');
  assert.equal(broken.broken[0].link, '/guides/nope/');
  assert.equal(broken.broken[1].reason, 'missing-anchor');
  assert.equal(broken.broken[1].link, '/ref/errors/#wrong-anchor');
  assert.equal(broken.broken[2].reason, 'missing-anchor');
  assert.equal(broken.broken[2].link, '#missing');
  assert.ok(messages.some((line) => line.includes('guides/deadlock.md') && line.includes('/guides/nope/')));
  assert.ok(messages.some((line) => line.includes('guides/deadlock.md') && line.includes('/ref/errors/#wrong-anchor')));

  const cliFail = spawnSync(process.execPath, [scriptPath, docsDir], { encoding: 'utf8' });
  assert.equal(cliFail.status, 1);
  assert.match(cliFail.stdout, /guides\/deadlock\.md.*\/ref\/errors\/#wrong-anchor/);

  console.log('Documentation link checker tests passed.');
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
