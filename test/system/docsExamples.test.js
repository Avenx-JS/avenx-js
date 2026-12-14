import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { codeBlocks } from '../../scripts/check-doc-examples.js';

const script = fileURLToPath(new URL('../../scripts/check-doc-examples.js', import.meta.url));
const scratch = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-doc-harness-'));
const docs = path.join(scratch, 'docs');
const temporary = path.join(scratch, 'tmp');
fs.mkdirSync(docs);
fs.mkdirSync(temporary);

function run(source, extra = []) {
  fs.writeFileSync(path.join(docs, 'example.md'), source);
  const result = spawnSync(process.execPath, [script, ...extra, docs], {
    encoding: 'utf8', env: { ...process.env, TMPDIR: temporary, TMP: temporary, TEMP: temporary },
    timeout: 90000,
  });
  assert.ifError(result.error);
  assert.deepEqual(fs.readdirSync(temporary), [], 'success and failure must clean their scratch projects');
  return { status: result.status, output: result.stdout + result.stderr };
}

try {
  const nested = codeBlocks('````markdown\n```js avenx-build\nfragment\n```\n````\n~~~js avenx-build\nvalid\n~~~\n', 'nested.md');
  assert.equal(nested.length, 2);
  assert.equal(nested.filter((block) => block.marker).length, 1);
  assert.equal(nested[1].line, 7);
  assert.throws(() => codeBlocks('```js avenx-build\nunfinished', 'broken.md'), /broken.md:2: unclosed/);

  const valid = run('# Example\n\n```javascript avenx-build\nconst app = new AvenxApp({ target: "#app" });\napp.mountPage("Home");\n```\n\n```js\nthis is an unmarked fragment\n```\n');
  assert.equal(valid.status, 0, valid.output);
  assert.match(valid.output, /example.md:4/);
  assert.match(valid.output, /1 covered, 1 unmarked, 0 failed/);

  const exempt = '<!-- avenx-build-skip: Shell setup command. -->\n\n```bash\nnpm ci\n```\n';
  const exemptResult = run(`${exempt}\n\`\`\`json avenx-build\n{}\n\`\`\`\n`);
  assert.equal(exemptResult.status, 0, exemptResult.output);
  assert.match(exemptResult.output, /1 covered, 1 unmarked, 0 failed/);
  assert.match(exemptResult.output, /Explicitly exempt examples: 1/);
  assert.throws(() => codeBlocks('<!-- avenx-build-skip: -->\n```bash\nnpm ci\n```', 'exempt.md'), /requires a reason/);
  assert.throws(() => codeBlocks('<!-- avenx-build-skip: Reason. -->\n```json avenx-build\n{}\n```', 'exempt.md'), /use either avenx-build or avenx-build-skip/);

  const broken = run('# Broken\n\n```javascript avenx-build\nimport Missing from "./missing.component.js";\nconst app = new AvenxApp({ target: "#app" });\napp.registerComponent("missing", Missing);\n```\n');
  assert.equal(broken.status, 1, broken.output);
  assert.match(broken.output, /FAIL .*example.md:4/);
  assert.match(broken.output, /missing.component.js/);
  assert.match(broken.output, /1 covered, 0 unmarked, 1 failed/);

  const unknown = run('```js avenx-build=../../outside\nconst app = new AvenxApp();\n```\n');
  assert.equal(unknown.status, 1, unknown.output);
  assert.match(unknown.output, /Unknown documentation fixture/);
  const wrongLanguage = run('```scss avenx-build\nbox { color: red; }\n```\n');
  assert.equal(wrongLanguage.status, 1, wrongLanguage.output);
  assert.match(wrongLanguage.output, /cannot infer what a "scss" block is/);
  const wrongKind = run('```json avenx-build kind=entry\n{}\n```\n');
  assert.equal(wrongKind.status, 1, wrongKind.output);
  assert.match(wrongKind.output, /kind=entry requires a js or javascript block/);
  const strayOption = run('```html expect=AVX_W03\n<p></p>\n```\n');
  assert.equal(strayOption.status, 1, strayOption.output);
  assert.match(strayOption.output, /only meaningful after an avenx-build marker/);

  // Template blocks become a component (the default for html) or a named page.
  const templates = run('```html avenx-build\n<state count="0" />\n<p>{{ count }}</p>\n```\n\n'
    + '```html avenx-build kind=page name=dashboard\n<h1>{{ $route.path }}</h1>\n```\n');
  assert.equal(templates.status, 0, templates.output);
  assert.match(templates.output, /PASS .*example.md:2 \(component, basic\)/);
  assert.match(templates.output, /PASS .*example.md:7 \(page, basic\)/);

  // A style block is built as the stylesheet of the template block it names.
  const styledTemplate = '```html avenx-build name=card\n<div @css card>Hello</div>\n```\n\n';
  const styled = run(`${styledTemplate}\`\`\`css avenx-build name=card\n<@css>\n  card { color: red; }\n</@css>\n\`\`\`\n`);
  assert.equal(styled.status, 0, styled.output);
  assert.match(styled.output, /PASS .*example.md:6 \(style, with .*example.md:2\)/);
  const unstyled = run(`${styledTemplate}\`\`\`css avenx-build name=card\n<@css>\n  panel { color: red; }\n</@css>\n\`\`\`\n`);
  assert.equal(unstyled.status, 1, unstyled.output);
  assert.match(unstyled.output, /FAIL .*example.md:2\nBuild reported AVX_W49/);
  assert.match(unstyled.output, /FAIL .*example.md:6\nFailed with .*example.md:2/);
  const orphan = run('```css avenx-build name=card\n<@css>\n  card { color: red; }\n</@css>\n```\n');
  assert.equal(orphan.status, 1, orphan.output);
  assert.match(orphan.output, /No page or component block named "card"/);
  const unnamedStyle = run('```css avenx-build\n<@css></@css>\n```\n');
  assert.equal(unnamedStyle.status, 1, unnamedStyle.output);
  assert.match(unnamedStyle.output, /a style block needs name=/);

  // A diagnostic fails an unannotated block, and is what an expect= block asserts.
  const undeclared = '<state count="0" />\n<p>{{ cont }}</p>\n';
  const warned = run(`\`\`\`html avenx-build\n${undeclared}\`\`\`\n`);
  assert.equal(warned.status, 1, warned.output);
  assert.match(warned.output, /Build reported AVX_W03; add expect=/);
  const expected = run(`\`\`\`html avenx-build expect=AVX_W03\n${undeclared}\`\`\`\n`);
  assert.equal(expected.status, 0, expected.output);
  assert.match(expected.output, /PASS .*\(component, basic, AVX_W03\)/);
  const wrongCode = run(`\`\`\`html avenx-build expect=AVX_W55\n${undeclared}\`\`\`\n`);
  assert.equal(wrongCode.status, 1, wrongCode.output);
  assert.match(wrongCode.output, /Expected AVX_W55; build reported AVX_W03/);
  const brokenTemplate = run('```html avenx-build kind=page name=home\n<p>{{ count.( }}</p>\n```\n');
  assert.equal(brokenTemplate.status, 1, brokenTemplate.output);
  assert.match(brokenTemplate.output, /FAIL .*example.md:2/);

  // Configuration blocks go through the schema and the real loader.
  const config = run('```json avenx-build\n{ "srcDir": "src", "bundleSizeWarningKb": 800, "server": { "port": 8080 } }\n```\n');
  assert.equal(config.status, 0, config.output);
  assert.match(config.output, /PASS .*\(config, basic\)/);
  const unknownKey = run('```json avenx-build\n{ "build": { "bundleBudget": 200 } }\n```\n');
  assert.equal(unknownKey.status, 1, unknownKey.output);
  assert.match(unknownKey.output, /additional properties "build"/);
  const badValue = run('```json avenx-build\n{ "rewind": { "maxSnapshotItems": 1.5 } }\n```\n');
  assert.equal(badValue.status, 1, badValue.output);
  assert.match(badValue.output, /maxSnapshotItems/);
  const notJson = run('```json avenx-build\n{ srcDir: "src" }\n```\n');
  assert.equal(notJson.status, 1, notJson.output);
  assert.match(notJson.output, /not valid JSON/);

  // The committed floor: coverage below it fails even when every block passes.
  const thresholds = path.join(scratch, 'thresholds.json');
  const twoBlocks = '```json avenx-build\n{}\n```\n\n```bash\nnpm run build\n```\n';
  fs.writeFileSync(thresholds, JSON.stringify({ covered: 1, percent: 50 }));
  const atFloor = run(twoBlocks, ['--thresholds', thresholds]);
  assert.equal(atFloor.status, 0, atFloor.output);
  assert.match(atFloor.output, /1 covered, 1 unmarked, 0 failed \(50% covered\)/);
  fs.writeFileSync(thresholds, JSON.stringify({ covered: 2, percent: 60 }));
  const belowFloor = run(twoBlocks, ['--thresholds', thresholds]);
  assert.equal(belowFloor.status, 1, belowFloor.output);
  assert.match(belowFloor.output, /BELOW THRESHOLD 1 covered blocks, threshold 2/);
  assert.match(belowFloor.output, /BELOW THRESHOLD 50% coverage, threshold 60%/);

  // Verify docs/src/content/docs/getting-started/structure.md stays in sync with `avenx init`
  const binPath = fileURLToPath(new URL('../../bin/avenx.js', import.meta.url));
  const structureDocPath = fileURLToPath(
    new URL('../../docs/src/content/docs/getting-started/structure.md', import.meta.url),
  );
  const structureDoc = fs.readFileSync(structureDocPath, 'utf8');
  const treeBlocks = [...structureDoc.matchAll(/```text\r?\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.equal(treeBlocks.length, 2, 'structure.md must contain trees for both routing and blank layouts');

  const parseTreeFiles = (treeText) => {
    const files = [];
    const stack = [];
    for (const rawLine of treeText.split(/\r?\n/)) {
      const m = rawLine.match(/^((?:│ {3}| {4})*)(?:├── |└── )([^\s#]+)/);
      if (!m) continue;
      const depth = m[1].length / 4;
      const entry = m[2];
      stack.length = depth;
      if (entry.endsWith('/')) {
        stack[depth] = entry.slice(0, -1);
      } else {
        files.push([...stack, entry].join('/'));
      }
    }
    return files.sort();
  };

  const listFiles = (dir, base = dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...listFiles(full, base));
      } else {
        out.push(path.relative(base, full).replace(/\\/g, '/'));
      }
    }
    return out.sort();
  };

  for (const [idx, layout] of ['routing', 'blank'].entries()) {
    const initDir = path.join(scratch, `init-${layout}`);
    fs.mkdirSync(initDir);
    const res = spawnSync(process.execPath, [binPath, 'init', '--yes', '--layout', layout], {
      cwd: initDir,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
    });
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.deepEqual(
      parseTreeFiles(treeBlocks[idx]),
      listFiles(initDir),
      `structure.md ${layout} layout tree must match files scaffolded by avenx init --layout ${layout}`,
    );
  }

  console.log('Documentation example harness: block kinds, expected diagnostics, configuration, thresholds, real builds, failure locations, fence boundaries and cleanup passed');
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
