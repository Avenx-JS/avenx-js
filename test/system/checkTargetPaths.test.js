/**
 * @file checkTargetPaths.test.js
 * @description `avenx check <paths...>` checks only the named files or directories
 * while still resolving referenced components and rejecting invalid paths/flags.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const cli = path.join(repo, 'bin/avenx.js');

/**
 * Runs the CLI in `cwd`.
 * @param {string} cwd - Working directory.
 * @param {string[]} args - CLI arguments.
 * @returns {{ status: number|null, stdout: string, stderr: string }}
 */
function avenx(cwd, args) {
  const res = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, NO_COLOR: '1' },
  });
  return {
    status: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  };
}

console.log('🧪 Testing avenx check <paths...>...');

const project = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-check-paths-'));
const outsideFile = path.join(path.dirname(project), `outside-${path.basename(project)}.page.js`);

try {
  // Scaffold minimal Avenx project with two pages and two components.
  fs.mkdirSync(path.join(project, 'src/pages'), { recursive: true });
  fs.mkdirSync(path.join(project, 'src/components/navbar'), { recursive: true });
  fs.mkdirSync(path.join(project, 'src/components/broken'), { recursive: true });
  fs.mkdirSync(path.join(project, 'src/empty-dir'), { recursive: true });

  fs.writeFileSync(
    path.join(project, 'package.json'),
    JSON.stringify({ name: 'check-paths-fixture', version: '1.0.0', type: 'module' }, null, 2),
  );
  fs.writeFileSync(
    path.join(project, 'avenx.config.json'),
    JSON.stringify({ srcDir: 'src', distDir: 'dist' }, null, 2),
  );
  fs.writeFileSync(
    path.join(project, 'src/main.app.js'),
    "import { AvenxApp } from 'avenx-core';\nconst app = new AvenxApp();\napp.initRouter({ '/': 'Home', '/other': 'Other' });\n",
  );
  fs.writeFileSync(path.join(project, 'README.md'), '# Fixture\n');
  fs.writeFileSync(outsideFile, '<div>Outside</div>\n');

  // Clean component referenced by home.page.js
  fs.writeFileSync(
    path.join(project, 'src/components/navbar/navbar.component.js'),
    '<nav>Navbar</nav>\n',
  );
  // Broken component with an undeclared variable warning (AVX_W03)
  fs.writeFileSync(
    path.join(project, 'src/components/broken/broken.component.js'),
    '<div>{{ missingInBrokenComp }}</div>\n',
  );
  // Clean page rendering <Navbar /> (unchecked component must not trigger AVX_W46)
  fs.writeFileSync(
    path.join(project, 'src/pages/home.page.js'),
    '<main><Navbar /></main>\n',
  );
  // Page with an accessibility warning (AVX_W65: img missing alt) and undeclared var (AVX_W03)
  fs.writeFileSync(
    path.join(project, 'src/pages/other.page.js'),
    '<main><img src="/logo.png" /><span>{{ missingInOtherPage }}</span></main>\n',
  );

  // 1. No paths: whole project is checked (finds warnings in broken.component.js and other.page.js)
  const fullRun = avenx(project, ['check', '--json']);
  assert.equal(fullRun.status, 0);
  const fullReport = JSON.parse(fullRun.stdout);
  assert.ok(
    fullReport.diagnostics.some((d) => String(d.file).endsWith('broken.component.js')),
    'full check should include broken.component.js',
  );
  assert.ok(
    fullReport.diagnostics.some((d) => String(d.file).endsWith('other.page.js')),
    'full check should include other.page.js',
  );
  console.log('  ✅ Full project check without paths is unchanged');

  // 2. Single clean file rendering an unchecked component: clean, no AVX_W46 false positive
  const homeRun = avenx(project, ['check', 'src/pages/home.page.js', '--json', '--max-warnings', '0']);
  assert.equal(homeRun.status, 0, `home.page.js should pass cleanly: ${homeRun.stdout}`);
  const homeReport = JSON.parse(homeRun.stdout);
  assert.deepEqual(homeReport.diagnostics, []);
  console.log('  ✅ Single file check ignores other files and resolves unchecked <Navbar />');

  // 3. Single file with warnings + --max-warnings 0 + --strict
  const otherWarnRun = avenx(project, ['check', 'src/pages/other.page.js', '--json', '--max-warnings', '0']);
  assert.equal(otherWarnRun.status, 2);
  const otherReport = JSON.parse(otherWarnRun.stdout);
  assert.ok(otherReport.diagnostics.length >= 2);
  assert.ok(
    otherReport.diagnostics.every((d) => String(d.file).endsWith('other.page.js')),
    'diagnostics must only come from other.page.js',
  );

  const otherStrictRun = avenx(project, ['check', 'src/pages/other.page.js', '--strict', '--quiet']);
  assert.equal(otherStrictRun.status, 1, '--strict should fail on accessibility warning in targeted file');
  console.log('  ✅ --json, --max-warnings, --strict, and --quiet work with file targets');

  // 4. --sarif with a path target
  const sarifRun = avenx(project, ['check', 'src/pages/other.page.js', '--sarif']);
  assert.equal(sarifRun.status, 0);
  const sarif = JSON.parse(sarifRun.stdout);
  assert.equal(sarif.version, '2.1.0');
  const sarifFiles = sarif.runs[0].results.map((r) => r.locations[0].physicalLocation.artifactLocation.uri);
  assert.ok(sarifFiles.length >= 1);
  assert.ok(sarifFiles.every((f) => f.endsWith('other.page.js')));
  console.log('  ✅ --sarif works with file targets');

  // 5. Multiple paths
  const multiRun = avenx(project, [
    'check',
    'src/components/navbar/navbar.component.js',
    'src/pages/home.page.js',
    '--json',
    '--max-warnings',
    '0',
  ]);
  assert.equal(multiRun.status, 0);
  assert.deepEqual(JSON.parse(multiRun.stdout).diagnostics, []);
  console.log('  ✅ Multiple file paths work together');

  // 6. Directory path
  const dirRun = avenx(project, ['check', 'src/components', '--json']);
  assert.equal(dirRun.status, 0);
  const dirReport = JSON.parse(dirRun.stdout);
  assert.equal(dirReport.diagnostics.length, 1);
  assert.ok(String(dirReport.diagnostics[0].file).endsWith('broken.component.js'));
  console.log('  ✅ Directory target checks Avenx source files beneath it');

  // 7. Invalid targets & unknown flags fail with usage error naming the argument
  const errorCases = [
    [['check', 'src/pages/missing.page.js'], /missing\.page\.js/],
    [['check', '../' + path.basename(outsideFile)], new RegExp(path.basename(outsideFile))],
    [['check', 'README.md'], /README\.md/],
    [['check', 'src/empty-dir'], /empty-dir/],
    [['check', '--only', 'src/pages'], /--only/],
  ];
  for (const [args, pattern] of errorCases) {
    const res = avenx(project, args);
    assert.equal(res.status, 1, `expected exit 1 for ${args.join(' ')}`);
    assert.match(res.stderr, pattern, `expected stderr to match ${pattern} for ${args.join(' ')}`);
    assert.doesNotMatch(res.stderr, /^\s+at\s+/m, 'usage error should not print a stack trace');
  }
  console.log('  ✅ Invalid paths and unknown flags fail cleanly with usage errors');

  console.log('🎉 All avenx check <paths...> tests passed!');
} finally {
  fs.rmSync(project, { recursive: true, force: true });
  fs.rmSync(outsideFile, { force: true });
}
