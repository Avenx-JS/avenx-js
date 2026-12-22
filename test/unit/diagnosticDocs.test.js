import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareDiagnosticDocs, checkDiagnosticDocs } from '../../scripts/check-diagnostic-docs.js';

const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-diagnostic-docs-'));

try {
  const docs = path.join(root, 'docs');
  const troubleshooting = path.join(docs, 'troubleshooting');
  const guides = path.join(docs, 'guides');
  fs.mkdirSync(troubleshooting, { recursive: true });
  fs.mkdirSync(guides, { recursive: true });

  const referenceFile = path.join(troubleshooting, 'errors.md');
  fs.writeFileSync(referenceFile, '# Diagnostics\n\n<span id="avx_a01" class="avx-code-anchor"></span>AVX_A01\n');
  fs.writeFileSync(path.join(guides, 'guide.mdx'), 'This guide mentions AVX_OLD01.\n');
  fs.writeFileSync(path.join(guides, 'not-markdown.txt'), 'AVX_OLD02\n');

  const result = compareDiagnosticDocs({
    catalogueCodes: ['AVX_A01', 'AVX_B02'],
    referenceFile,
    docsDirectory: docs,
  });

  assert.deepStrictEqual(result.undocumented, ['AVX_B02']);
  // Every catalogue code needs exactly one anchor, #avx_b02.
  assert.deepStrictEqual(result.unanchored, ['AVX_B02']);
  assert.deepStrictEqual(result.stale, [{ code: 'AVX_OLD01', files: ['guides/guide.mdx'] }]);

  const messages = [];
  const clean = checkDiagnosticDocs({
    catalogueCodes: ['AVX_A01'],
    referenceFile,
    docsDirectory: docs,
    report: (message) => messages.push(message),
  });
  assert.deepStrictEqual(clean, {
    undocumented: [],
    stale: [{ code: 'AVX_OLD01', files: ['guides/guide.mdx'] }],
    duplicates: [],
    nameMismatches: [],
    duplicateNames: [],
    unanchored: [],
  });
  assert.ok(messages.some((message) => message.includes('AVX_OLD01')));

  const withException = compareDiagnosticDocs({
    catalogueCodes: ['AVX_A01', 'AVX_B02'],
    referenceFile,
    docsDirectory: docs,
    exceptions: { AVX_B02: 'Intentionally internal and not part of the public troubleshooting reference.' },
  });
  assert.deepStrictEqual(withException.undocumented, []);

  const duplicateRef = path.join(troubleshooting, 'duplicate-errors.md');
  fs.writeFileSync(
    duplicateRef,
    [
      '# Diagnostics',
      '',
      '### AVX_A01 — ALPHA_ERROR',
      '### AVX_A01 — WRONG_NAME',
      '### AVX_B02 — ALPHA_ERROR',
      '',
    ].join('\n'),
  );

  const headingMessages = [];
  const headingResult = checkDiagnosticDocs({
    catalogue: {
      AVX_A01: { name: 'AlphaError' },
      AVX_B02: { name: 'BetaError' },
    },
    referenceFile: duplicateRef,
    docsDirectory: docs,
    report: (message) => headingMessages.push(message),
  });

  assert.deepStrictEqual(headingResult.duplicates, [{ code: 'AVX_A01', lines: [3, 4] }]);
  assert.deepStrictEqual(headingResult.nameMismatches, [
    { code: 'AVX_A01', line: 4, actual: 'WRONG_NAME', expected: 'ALPHA_ERROR' },
    { code: 'AVX_B02', line: 5, actual: 'ALPHA_ERROR', expected: 'BETA_ERROR' },
  ]);
  assert.deepStrictEqual(headingResult.duplicateNames, [
    { name: 'ALPHA_ERROR', codes: ['AVX_A01', 'AVX_B02'] },
  ]);
  assert.ok(headingMessages.some((message) => message.includes('Duplicate diagnostic headings')));
  assert.ok(headingMessages.some((message) => message.includes('Heading names disagreeing')));
  assert.ok(headingMessages.some((message) => message.includes('Diagnostic names used under multiple codes')));

  console.log('Diagnostic documentation consistency tests passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
