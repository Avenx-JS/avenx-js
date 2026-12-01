import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDtsExports, collectDtsValueExports, compareModuleAndDts } from '../../scripts/check-dts-exports.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tscBin = path.join(rootDir, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');

// 1. Live repository package exports match their .d.ts declarations (including ./tooling/*)
const repoCheck = await checkDtsExports(rootDir);
assert.strictEqual(repoCheck.ok, true, `Expected repo declaration check to pass: ${repoCheck.errors.join('\n')}`);
assert.ok(repoCheck.checked >= 18, `Expected at least 18 export targets, checked ${repoCheck.checked}`);

// 2. compareModuleAndDts catches both missing and extra exports
const missingDrift = compareModuleAndDts(['foo', 'bar'], ['foo']);
assert.deepStrictEqual(missingDrift.missingInDts, ['bar']);
assert.deepStrictEqual(missingDrift.extraInDts, []);

const extraDrift = compareModuleAndDts(['foo'], ['foo', 'ghost']);
assert.deepStrictEqual(extraDrift.missingInDts, []);
assert.deepStrictEqual(extraDrift.extraInDts, ['ghost']);

// 3. checkDtsExports fails on a temp package with drift in either direction
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-dts-test-'));
try {
  fs.writeFileSync(
    path.join(tmpDir, 'package.json'),
    JSON.stringify({
      name: 'dts-drift-fixture',
      type: 'module',
      exports: {
        '.': { types: './index.d.ts', default: './index.js' },
      },
    }),
  );
  fs.writeFileSync(path.join(tmpDir, 'index.js'), 'export const alpha = 1;\nexport const beta = 2;\n');
  fs.writeFileSync(path.join(tmpDir, 'index.d.ts'), 'export const alpha: number;\nexport const ghost: string;\n');

  const driftResult = await checkDtsExports(tmpDir);
  assert.strictEqual(driftResult.ok, false);
  assert.ok(driftResult.errors.some((e) => e.includes('missing declarations for runtime export(s): beta')));
  assert.ok(driftResult.errors.some((e) => e.includes('not present at runtime: ghost')));

  // 4. collectDtsValueExports ignores type-only exports
  const typesOnlyDts = path.join(tmpDir, 'types-only.d.ts');
  fs.writeFileSync(
    typesOnlyDts,
    'export interface Foo { a: string; }\nexport type Bar = number;\nexport type { Foo as Baz };\nexport const realVal: number;\n',
  );
  assert.deepStrictEqual([...collectDtsValueExports(typesOnlyDts)], ['realVal']);

  // 5. tsc --strict --noEmit fails on a broken declaration
  const brokenDts = path.join(tmpDir, 'broken.d.ts');
  fs.writeFileSync(brokenDts, 'export function broken(x: MissingTypeName): void;\n');
  let tscFailed = false;
  try {
    execFileSync(tscBin, ['--strict', '--noEmit', '--skipLibCheck', 'false', brokenDts], {
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
  } catch {
    tscFailed = true;
  }
  assert.strictEqual(tscFailed, true, 'Expected tsc to fail on a declaration referencing an unknown type');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log('✅ dtsExports tests passed!');
