import assert from 'assert';
import path from 'path';
import fs from 'fs';

// Set env to test so that loadConfig throws validation errors instead of process.exit
process.env.NODE_ENV = 'test';

import loadConfig from '../../lib/config.js';
import AvenxCompiler from '../../lib/compiler.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';

try {
  console.log('🧪 Testing Avenx Config and Custom Directory CLI Options...');

  const configPath = path.join(process.cwd(), 'avenx.config.json');
  const originalConfigExist = fs.existsSync(configPath);
  let originalConfigContent = null;
  if (originalConfigExist) {
    originalConfigContent = fs.readFileSync(configPath, 'utf8');
  }

  function writeTestConfig(obj) {
    fs.writeFileSync(configPath, JSON.stringify(obj), 'utf8');
  }

  function cleanupTestConfig() {
    if (fs.existsSync(configPath)) {
      fs.unlinkSync(configPath);
    }
    if (originalConfigExist) {
      fs.writeFileSync(configPath, originalConfigContent, 'utf8');
    }
  }

  function assertThrows(fn, expectedMsgPart) {
    try {
      fn();
    } catch (err) {
      if (err.code === 'ERR_ASSERTION') throw err;
      assert.ok(
        err.message.includes(expectedMsgPart),
        `Expected error message "${err.message}" to contain "${expectedMsgPart}"`,
      );
      return;
    }
    assert.fail(`Expected to throw error containing "${expectedMsgPart}" but did not throw.`);
  }

  try {
    // ----------------------------------------------------
    // Test 1: Config loading & validation
    // ----------------------------------------------------
    console.log('  Testing default config load...');
    cleanupTestConfig(); // ensure no config file for default test
    const defaults = loadConfig();
    assert.strictEqual(defaults.srcDir, 'src');
    assert.strictEqual(defaults.distDir, 'dist');
    assert.strictEqual(defaults.templatesDir, '.avenxtemplates');
    assert.strictEqual(defaults.server.port, 3000);
    assert.strictEqual(defaults.server.liveReload, true);
    assert.deepStrictEqual(defaults.server.headers, {});

    console.log('  Testing valid custom config merge...');
    writeTestConfig({
      srcDir: 'app-src',
      distDir: 'public-out',
      server: { port: 8080, liveReload: false },
    });
    const customConfig = loadConfig();
    assert.strictEqual(customConfig.srcDir, 'app-src');
    assert.strictEqual(customConfig.distDir, 'public-out');
    assert.strictEqual(customConfig.templatesDir, '.avenxtemplates');
    assert.strictEqual(customConfig.server.port, 8080);
    assert.strictEqual(customConfig.server.host, 'localhost');
    assert.strictEqual(customConfig.server.liveReload, false);

    writeTestConfig({
      server: {
        headers: { 'Access-Control-Allow-Origin': '*', 'X-Avenx-Test': 'enabled' },
      },
    });
    const headersConfig = loadConfig();
    assert.strictEqual(headersConfig.server.headers['Access-Control-Allow-Origin'], '*');
    assert.strictEqual(headersConfig.server.headers['X-Avenx-Test'], 'enabled');

    console.log('  Testing invalid config schema validations...');
    writeTestConfig({ srcDir: '' });
    assertThrows(() => loadConfig(), 'srcDir must be a non-empty string');

    writeTestConfig({ srcDir: '/absolute/path' });
    assertThrows(() => loadConfig(), 'srcDir must be a relative path');

    writeTestConfig({ distDir: 123 });
    assertThrows(() => loadConfig(), 'distDir must be a non-empty string');

    writeTestConfig({ distDir: '/absolute/dist' });
    assertThrows(() => loadConfig(), 'distDir must be a relative path');

    writeTestConfig({ templatesDir: '' });
    assertThrows(() => loadConfig(), 'templatesDir must be a non-empty string');

    writeTestConfig({ templatesDir: '/absolute/templates' });
    assertThrows(() => loadConfig(), 'templatesDir must be a relative path');

    writeTestConfig({ server: { port: '3000' } });
    assertThrows(() => loadConfig(), 'server.port must be a valid port number');

    writeTestConfig({ server: { port: 99999 } });
    assertThrows(() => loadConfig(), 'server.port must be a valid port number');

    writeTestConfig({ server: { host: '' } });
    assertThrows(() => loadConfig(), 'server.host must be a non-empty string');

    writeTestConfig({ server: { liveReload: 'false' } });
    assertThrows(() => loadConfig(), 'server.liveReload must be a boolean');

    writeTestConfig({ server: { headers: [] } });
    assertThrows(() => loadConfig(), 'server.headers must be an object');

    writeTestConfig({ server: { headers: null } });
    assertThrows(() => loadConfig(), 'server.headers must be an object');

    writeTestConfig({ voidTags: 'not-an-array' });
    assertThrows(() => loadConfig(), 'voidTags must be an array of non-empty strings');

    writeTestConfig({ voidTags: [123] });
    assertThrows(() => loadConfig(), 'voidTags must be an array of non-empty strings');

    writeTestConfig({ voidTags: [''] });
    assertThrows(() => loadConfig(), 'voidTags must be an array of non-empty strings');

    writeTestConfig({ warnings: 'not-an-object' });
    assertThrows(() => loadConfig(), 'warnings must be an object');

    writeTestConfig({ warnings: { AVX_W03: 123 } });
    assertThrows(() => loadConfig(), 'warnings.AVX_W03 must be a string severity');

    writeTestConfig({ warnings: { AVX_W03: 'invalid-severity' } });
    assertThrows(() => loadConfig(), 'Invalid severity "invalid-severity" for warning "AVX_W03"');

    writeTestConfig({ preprocessors: 'not-an-object-or-fn' });
    assertThrows(() => loadConfig(), 'preprocessors must be an object or function');

    writeTestConfig({ hooks: 'not-an-object' });
    assertThrows(() => loadConfig(), 'hooks must be an object');

    writeTestConfig({ hooks: { prebuild: 123 } });
    assertThrows(() => loadConfig(), 'hooks.prebuild must be a string');

    writeTestConfig({ hooks: { postbuild: true } });
    assertThrows(() => loadConfig(), 'hooks.postbuild must be a string');

    writeTestConfig({ hooks: { prebuild: 'node pre.js', postbuild: 'node post.js' } });
    const hooksConfig = loadConfig();
    assert.strictEqual(hooksConfig.hooks.prebuild, 'node pre.js');
    assert.strictEqual(hooksConfig.hooks.postbuild, 'node post.js');

    writeTestConfig({ warnings: { AVX_W03: 'error', AVX_W01: 'off' } });
    const warnConfig = loadConfig();
    assert.strictEqual(warnConfig.warnings['AVX_W03'], 'error');
    assert.strictEqual(warnConfig.warnings['AVX_W01'], 'off');

    cleanupTestConfig();

    // ----------------------------------------------------
    // Test 3: Warnings for unknown options
    // ----------------------------------------------------
    console.log('  Testing warnings for unknown configuration options...');
    const warnings = [];
    const originalWarn = logger.warn;
    logger.warn = (...args) => {
      warnings.push(args.join(' '));
    };

    try {
      // 1. Unknown top-level option with a close match suggestion
      writeTestConfig({ srcdir: 'app-src' });
      loadConfig();
      assert.ok(warnings.length > 0, 'Expected warnings to be emitted');
      assert.ok(
        warnings[0].includes('Unknown configuration option "srcdir" in avenx.config.json. Did you mean "srcDir"?'),
        `Unexpected warning: ${warnings[0]}`
      );
      assert.ok(
        warnings[0].includes('Supported top-level options are: $schema, srcDir, distDir, templatesDir, scaffold, mode, server, style, debug, outputName, logging, voidTags, i18n, templateGlobals, validationRules, publicComponents, warnings, treeShakeComponents, codeSplitting, preprocessors, alias, hooks, trace, rewind, csp, expressionCacheCapacity, sourceMap, sourcesContent, incremental, bundleSizeWarningKb, budgets.'),
        `Unexpected warning options list: ${warnings[0]}`
      );
      warnings.length = 0;

      // 1a. CSP options are recognised, and their sub-keys validated
      writeTestConfig({ csp: { strict: true } });
      const cspConfig = loadConfig();
      assert.strictEqual(warnings.length, 0, `CSP options should not warn: ${warnings[0]}`);
      assert.strictEqual(cspConfig.csp.strict, true);
      warnings.length = 0;

      writeTestConfig({ csp: { strickt: true } });
      loadConfig();
      assert.ok(
        warnings.some((line) => line.includes('"csp.strickt"') && line.includes('Did you mean "csp.strict"?')),
        `Expected a csp sub-key suggestion: ${warnings.join(' | ')}`
      );
      warnings.length = 0;

      // 1b. Rewind options are recognised, and their sub-keys validated
      writeTestConfig({ rewind: { onConflict: 'force', maxSnapshotItems: 25 } });
      const rewindConfig = loadConfig();
      assert.strictEqual(warnings.length, 0, `Rewind options should not warn: ${warnings[0]}`);
      assert.strictEqual(rewindConfig.rewind.onConflict, 'force');
      assert.strictEqual(rewindConfig.rewind.maxSnapshotItems, 25);
      warnings.length = 0;

      writeTestConfig({ rewind: { onConflik: 'force' } });
      loadConfig();
      assert.ok(
        warnings.some((w) => w.includes('Unknown configuration option "rewind.onConflik"')),
        `Expected a warning for an unknown rewind sub-key: ${warnings.join(' | ')}`
      );
      warnings.length = 0;

      // 1b. Trace options are recognised, and their sub-keys validated
      writeTestConfig({ trace: { redact: ['auth.token'], maxNodes: 1000 } });
      let traceConfig = loadConfig();
      assert.strictEqual(warnings.length, 0, `Trace options should not warn: ${warnings[0]}`);
      assert.deepStrictEqual(traceConfig.trace.redact, ['auth.token']);
      assert.strictEqual(traceConfig.trace.maxNodes, 1000);
      warnings.length = 0;

      writeTestConfig({ trace: { redakt: ['auth.token'] } });
      loadConfig();
      assert.ok(
        warnings.some((w) => w.includes('trace.redakt') && w.includes('Did you mean "trace.redact"?')),
        `Expected a suggestion for a mistyped trace key: ${warnings.join(' | ')}`
      );
      warnings.length = 0;

      // A non-array redact list is dropped rather than silently misapplied:
      // getting redaction wrong means leaking a secret into a trace.
      writeTestConfig({ trace: { redact: 'auth.token' } });
      traceConfig = loadConfig();
      assert.ok(
        warnings.some((w) => w.includes('trace.redact') && w.includes('must be an array')),
        `Expected a warning for a non-array redact list: ${warnings.join(' | ')}`
      );
      assert.ok(
        !Array.isArray(traceConfig.trace.redact) || traceConfig.trace.redact.length === 0,
        'An invalid redact list must not be applied'
      );
      warnings.length = 0;

      // 2. Unknown top-level option without a suggestion
      writeTestConfig({ randomFieldXYZ: 123 });
      loadConfig();
      assert.ok(warnings.length > 0, 'Expected warnings to be emitted');
      assert.ok(
        warnings[0].includes('Unknown configuration option "randomFieldXYZ" in avenx.config.json.'),
        `Unexpected warning: ${warnings[0]}`
      );
      assert.ok(
        !warnings[0].includes('Did you mean'),
        `Warning should not have suggestions: ${warnings[0]}`
      );
      warnings.length = 0;

      // 3. Unknown nested server option with a suggestion
      writeTestConfig({ server: { portt: 3000 } });
      loadConfig();
      assert.ok(warnings.length > 0, 'Expected warnings to be emitted');
      assert.ok(
        warnings[0].includes('Unknown configuration option "server.portt" in avenx.config.json. Did you mean "server.port"?'),
        `Unexpected warning: ${warnings[0]}`
      );
      warnings.length = 0;

      // 4. Unknown nested style option with a suggestion
      writeTestConfig({ style: { preprocessorr: 'sass' } });
      loadConfig();
      assert.ok(warnings.length > 0, 'Expected warnings to be emitted');
      assert.ok(
        warnings[0].includes('Unknown configuration option "style.preprocessorr" in avenx.config.json. Did you mean "style.preprocessor"?'),
        `Unexpected warning: ${warnings[0]}`
      );
      warnings.length = 0;

      // 5. Unknown nested logging option with a suggestion
      writeTestConfig({ logging: { levels: 'debug' } });
      loadConfig();
      assert.ok(warnings.length > 0, 'Expected warnings to be emitted');
      assert.ok(
        warnings[0].includes('Unknown configuration option "logging.levels" in avenx.config.json. Did you mean "logging.level"?'),
        `Unexpected warning: ${warnings[0]}`
      );
      warnings.length = 0;

      // 6. Unknown nested hooks option with a suggestion
      writeTestConfig({ hooks: { prebuildd: 'node pre.js' } });
      loadConfig();
      assert.ok(warnings.length > 0, 'Expected warnings to be emitted');
      assert.ok(
        warnings[0].includes('Unknown configuration option "hooks.prebuildd" in avenx.config.json. Did you mean "hooks.prebuild"?'),
        `Unexpected warning: ${warnings[0]}`
      );
      warnings.length = 0;

    } finally {
      logger.warn = originalWarn;
      cleanupTestConfig();
    }

    // ----------------------------------------------------
    // Test 2: Compiler overrides
    // ----------------------------------------------------
    console.log('  Testing AvenxCompiler constructor overrides...');
    const compiler = new AvenxCompiler({
      srcDir: 'custom-src',
      distDir: 'custom-dist',
      rootDir: '/tmp/test-project',
    });
    assert.strictEqual(compiler.rootDir, '/tmp/test-project');
    assert.strictEqual(compiler.srcDir, path.join('/tmp/test-project', 'custom-src'));
    assert.strictEqual(compiler.distDir, path.join('/tmp/test-project', 'custom-dist'));
  } finally {
    cleanupTestConfig();
  }

  console.log('  ✅ Avenx Config tests passed successfully!');
} catch (error) {
  console.error('❌ Avenx Config tests failed!');
  console.error(error);
  process.exit(1);
}
