/**
 * @file traceExportVitest.test.js
 * @description The test `avenx trace export` writes runs under the runner its
 * header and the CLI name, Vitest, with no edits.
 *
 * It used to be a top-level script: `fileURLToPath(new URL(…, import.meta.url))`
 * threw under Vitest because `import.meta.url` is not a file URL there, and the
 * file declared no test, so Vitest rejected it as an empty suite. Both only show
 * when the file is run by Vitest, so this test runs it by Vitest.
 *
 * The project is set up from the generated file's own header, so the header's
 * instructions are what is tested.
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { spawnSync } from 'child_process';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HAPPY_DOM_HOOK = pathToFileURL(path.join(repoRoot, 'test/helpers/register-happy-dom.js')).href;
const vitestBin = path.join(repoRoot, 'node_modules/vitest/vitest.mjs');

console.log('🧪 Testing the exported trace test runs under Vitest...');

// Vitest 5 supports Node ^22.12 || ^24 || >=26, and CI also runs versions outside that range.
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (!fs.existsSync(vitestBin)) {
  console.log('Skipping the Vitest run: Vitest is not installed');
} else if (!(nodeMajor === 24 || nodeMajor >= 26 || (nodeMajor === 22 && nodeMinor >= 12))) {
  console.log(`Skipping the Vitest run: Vitest does not support Node ${process.versions.node}`);
} else {
  // realpathSync.native expands Windows 8.3 short paths (e.g. RUNNER~1 from os.tmpdir()),
  // which Vite rejects in isFileLoadingAllowed when preserveSymlinks skips realpath resolution.
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-trace-vitest-')));

  /**
   * Writes a file, creating parent directories.
   * @param {string} filePath - Destination.
   * @param {string} contents - What to write.
   */
  const write = (filePath, contents) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, contents);
  };

  const counter = (step) =>
    [
      '<state count="0" />',
      '',
      `<action name="increment"> state.count = state.count + ${step}; </action>`,
      '',
      '<div class="counter">',
      '  <span class="value">{{ count }}</span>',
      '  <button class="inc" @click="increment()">+</button>',
      '</div>',
      '',
    ].join('\n');

  try {
    const componentPath = path.join(root, 'src/components/counter/counter.component.js');
    write(componentPath, counter(1));
    write(path.join(root, 'src/components/counter/counter.component.css'), '');

    // Record a session and export it exactly as `avenx trace export` would,
    // with the test in test/ and the component one directory up.
    const recordScript = path.join(root, 'record.mjs');
    write(
      recordScript,
      `
import fs from 'fs';
import { loadComponent } from ${JSON.stringify(pathToFileURL(path.join(repoRoot, 'lib/core/tooling/index.js')).href)};
import { mountTestComponent, flushPromises } from ${JSON.stringify(pathToFileURL(path.join(repoRoot, 'lib/core/testing.js')).href)};
import { startRecording, stopRecording } from ${JSON.stringify(pathToFileURL(path.join(repoRoot, 'lib/core/trace/recorder.js')).href)};
import { generateTest } from ${JSON.stringify(pathToFileURL(path.join(repoRoot, 'lib/core/trace/exportTest.js')).href)};

const Counter = loadComponent(${JSON.stringify(componentPath)});
const wrapper = await mountTestComponent(Counter, {});
const recorder = startRecording({ id: 'trace-vitest', meta: { url: 'http://localhost:3000/' } });
recorder.arm();
for (let i = 0; i < 2; i++) {
  wrapper.find('button.inc').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await flushPromises();
}
stopRecording();
wrapper.unmount();

const trace = recorder.toJSON();
fs.mkdirSync(${JSON.stringify(path.join(root, 'test'))}, { recursive: true });
fs.writeFileSync(${JSON.stringify(path.join(root, 'test/counter.trace.json'))}, JSON.stringify(trace, null, 2));
fs.writeFileSync(
  ${JSON.stringify(path.join(root, 'test/counter.test.js'))},
  generateTest(trace, {
    tracePath: './counter.trace.json',
    componentPath: '../src/components/counter/counter.component.js',
    componentName: 'Counter',
    title: 'Counter: counter increments on click',
  }),
);
`,
    );
    const recordRun = spawnSync(process.execPath, ['--import', HAPPY_DOM_HOOK, recordScript], {
      encoding: 'utf8',
      cwd: repoRoot,
    });
    assert.strictEqual(recordRun.status, 0, `recording failed:\n${recordRun.stdout}\n${recordRun.stderr}`);

    const testFile = path.join(root, 'test/counter.test.js');
    const generated = fs.readFileSync(testFile, 'utf8');

    // The shape the issue asks for.
    assert.match(generated, /^\s*it\(/m, 'the file declares a test');
    assert.match(generated, /^import \{ describe, it, expect \} from 'vitest';$/m, 'it imports from vitest');
    assert.doesNotMatch(generated, /import assert|assert\./, 'it does not use node:assert');
    assert.doesNotMatch(generated, /fileURLToPath/, 'it does not turn import.meta.url into a path');
    assert.doesNotMatch(generated, /console\.log/, 'the runner reports the result');

    // Set the project up from the header alone. Packages are linked rather than
    // installed because the test has no network.
    const header = generated.slice(0, generated.indexOf('*/'));
    const nodeModules = path.join(root, 'node_modules');
    fs.mkdirSync(nodeModules, { recursive: true });
    fs.symlinkSync(repoRoot, path.join(nodeModules, 'avenx-core'), 'junction');
    for (const pkg of header.match(/npm install -D (.+)/)[1].split(' ')) {
      assert.ok(fs.existsSync(path.join(repoRoot, 'node_modules', pkg)), `${pkg} is available to link`);
      fs.symlinkSync(path.join(repoRoot, 'node_modules', pkg), path.join(nodeModules, pkg), 'junction');
    }
    // preserveSymlinks keeps the linked avenx-core under node_modules, where
    // Vitest leaves a dependency to Node, as it does for an installed one.
    const [, setting] = header.match(/vitest\.config\.js includes:\r?\n \*\s+(test: \{.*\},)\r?\n/);
    write(
      path.join(root, 'vitest.config.js'),
      `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ resolve: { preserveSymlinks: true }, ${setting} });\n`,
    );

    const runVitest = () => {
      const result = spawnSync(process.execPath, [vitestBin, 'run', 'test/counter.test.js'], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1' },
        timeout: 120000,
      });
      return { status: result.status, output: `${result.stdout || ''}${result.stderr || ''}` };
    };

    const passRun = runVitest();
    assert.strictEqual(passRun.status, 0, `the exported test should pass under Vitest:\n${passRun.output}`);
    assert.match(passRun.output, /Tests\s+1 passed/, `the exported test should run as a test:\n${passRun.output}`);

    // A divergent replay still fails the test, and the runner shows why.
    write(componentPath, counter(2));
    const failRun = runVitest();
    assert.notStrictEqual(failRun.status, 0, 'the exported test must fail once the behaviour changes');
    assert.ok(failRun.output.includes('AVX_R27'), `the divergence is visible in the runner output:\n${failRun.output}`);

    console.log('✅ The exported trace test passes under Vitest and fails on a regression.');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
