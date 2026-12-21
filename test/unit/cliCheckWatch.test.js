import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { checkProject } from '../../bin/commands/build.js';
import { isColorEnabled, setColorEnabled } from '../../bin/colors.js';

const FIXTURE_DIR = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-check-watch-')));

async function waitFor(predicate, message, timeoutMs = 6000, onRetry = null) {
  const start = Date.now();
  let lastRetry = start;
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    if (onRetry && Date.now() - lastRetry >= 750) {
      lastRetry = Date.now();
      onRetry();
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.ok(predicate(), message);
}

(async () => {
  const previousColor = isColorEnabled();
  try {
    console.log('🧪 Testing avenx check --watch functionality...');
    setColorEnabled(true);

    if (fs.existsSync(FIXTURE_DIR)) {
      fs.rmSync(FIXTURE_DIR, { recursive: true, force: true });
    }
    fs.mkdirSync(path.join(FIXTURE_DIR, 'src', 'components'), { recursive: true });

    const mockCli = {
      baseDir: FIXTURE_DIR,
      rootDir: FIXTURE_DIR,
      config: {
        rootDir: FIXTURE_DIR,
        srcDir: 'src',
        distDir: 'dist',
        style: {},
      },
      _noExit: true,
    };

    // Capture console output
    let logs = [];
    const origLog = console.log;
    const origInfo = console.info;
    const origError = console.error;
    console.log = (...args) => {
      logs.push(args.join(' '));
      origLog(...args);
    };
    console.info = console.log;
    console.error = (...args) => {
      logs.push(args.join(' '));
      origError(...args);
    };

    // 1. Test starting checkProject with --watch
    console.log('  Testing checkProject with --watch flag startup...');
    const watcher = checkProject(mockCli, ['--watch']);
    assert.ok(watcher, 'checkProject in watch mode should return FSWatcher instance');
    assert.ok(mockCli._watcher, 'cli._watcher should be assigned');
    assert.ok(logs.some((l) => l.includes('Watching for template changes')), 'Should log watch startup message');
    assert.ok(logs.some((l) => l.includes('\x1b[32m') && l.includes('No template validation issues found')), 'Should log green initial check result');

    // Allow macOS FSEvents to finish attaching the recursive watcher before writing.
    await new Promise((resolve) => setTimeout(resolve, 150));

    // 2. Modify component file to emit a warning without --max-warnings -> yellow summary line
    logs = [];
    const testCompPath = path.join(FIXTURE_DIR, 'src', 'components', 'card.component.js');
    const writeInvalid = () => fs.writeFileSync(testCompPath, '<div>{{ invalidVar }}</div>');
    writeInvalid();

    // Wait for watch debounce and change detection
    await waitFor(
      () => logs.some((l) => l.includes('Change detected in')),
      'Should log change detection event',
      6000,
      writeInvalid,
    );
    assert.ok(
      logs.some((l) => l.includes('\x1b[33m') && l.includes('1 warning(s)')),
      'Should report yellow summary line when warning occurs without --max-warnings',
    );
    assert.ok(
      !logs.some((l) => l.includes('\x1b[31m') && l.includes('exceeding --max-warnings')),
      'Should not colour warning-only summary red without --max-warnings',
    );

    // 3. Fix component file to verify recovery
    logs = [];
    const writeValid = () =>
      fs.writeFileSync(
        testCompPath,
        `<state validVar="OK" />
<div>{{ validVar }}</div>`,
      );
    writeValid();

    await waitFor(
      () => logs.some((l) => l.includes('Change detected in')),
      'Should log second change event',
      6000,
      writeValid,
    );
    assert.ok(logs.some((l) => l.includes('\x1b[32m') && l.includes('No template validation issues found')), 'Should report green zero issues on fixed template');

    // Clean up watcher
    watcher.close();

    // 4. Test --watch with --max-warnings 0: warnings trigger red summary line without exiting
    console.log('  Testing checkProject with --watch --max-warnings 0...');
    logs = [];
    fs.writeFileSync(testCompPath, '<div>{{ invalidVar }}</div>');
    const budgetExceededWatcher = checkProject(mockCli, ['--watch', '--max-warnings', '0']);
    assert.ok(budgetExceededWatcher, 'checkProject with --watch --max-warnings 0 should return FSWatcher');
    assert.ok(
      logs.some((l) => l.includes('\x1b[31m') && l.includes('exceeding --max-warnings 0')),
      'Should log red summary line when --max-warnings 0 is exceeded in watch mode',
    );
    budgetExceededWatcher.close();

    // 5. Test --watch with --max-warnings=2 when 1 warning exists: yellow summary line
    console.log('  Testing checkProject with --watch --max-warnings=2...');
    logs = [];
    const budgetOkWatcher = checkProject(mockCli, ['--watch', '--max-warnings=2']);
    assert.ok(budgetOkWatcher, 'checkProject with --watch --max-warnings=2 should return FSWatcher');
    assert.ok(
      logs.some((l) => l.includes('\x1b[33m') && l.includes('1 warning(s)')),
      'Should log yellow summary line when warningCount is within --max-warnings',
    );
    budgetOkWatcher.close();

    // 6. Test --watch with an error even when --max-warnings=5: red summary line
    console.log('  Testing checkProject with --watch on compiler error...');
    logs = [];
    fs.writeFileSync(testCompPath, '<action name="broken">1');
    const errorWatcher = checkProject(mockCli, ['--watch', '--max-warnings=5']);
    assert.ok(errorWatcher, 'checkProject with --watch on error should return FSWatcher');
    assert.ok(
      logs.some((l) => l.includes('\x1b[31m') && l.includes('validation issue(s)')),
      'Should log red summary line on compiler error in watch mode',
    );
    errorWatcher.close();

    // 7. Test short flag -w
    logs = [];
    fs.writeFileSync(testCompPath, '<state validVar="OK" />\n<div>{{ validVar }}</div>');
    const watcherShort = checkProject(mockCli, ['-w']);
    assert.ok(watcherShort, 'checkProject with -w should return FSWatcher');
    watcherShort.close();

    // Restore console
    console.log = origLog;
    console.info = origInfo;
    console.error = origError;

    // Clean up fixture directory
    fs.rmSync(FIXTURE_DIR, { recursive: true, force: true });

    console.log('✅ All avenx check --watch unit tests passed successfully!');
    process.exit(0);
  } catch (error) {
    if (fs.existsSync(FIXTURE_DIR)) {
      fs.rmSync(FIXTURE_DIR, { recursive: true, force: true });
    }
    console.error('❌ avenx check --watch unit tests failed!');
    console.error(error);
    process.exit(1);
  } finally {
    setColorEnabled(previousColor);
  }
})();
