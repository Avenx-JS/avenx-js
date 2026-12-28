/**
 * @file translationKeys.test.js
 * @description Both CLI commands check template keys against local JSON files,
 * including resources that the application only fetches at runtime.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../bin/avenx.js', import.meta.url));
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-i18n-')));
const i18n = { defaultLocale: 'en', locales: { en: 'en.json', 'fr-CA': 'lazy/fr.json' } };
const page = 'src/pages/home.page.js';

function write(file, content) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content));
}

function run(...args) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

function configure(warnings = {}) {
  write('avenx.config.json', { templateGlobals: ['t', 'tHtml', '$i18n'], i18n, warnings });
}

try {
  write('src/main.app.js', [
    "import { AvenxApp } from 'avenx-core';",
    'const app = new AvenxApp();',
    "app.initRouter({ '/': 'Home' });",
  ].join('\n'));
  write(page, "<main>\n  <button>{{ t('checkout.confirm') }}</button>\n</main>\n");
  write('en.json', {});
  write('lazy/fr.json', { 'checkout.confirm': 'Confirmer' });
  configure();

  const check = run('check', '--json');
  const build = run('build');
  for (const result of [check, build]) {
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 1, output);
    assert.match(output, /AVX_W96/);
    assert.match(output, /checkout\.confirm/);
    assert.match(output, /en\.json/);
    assert.match(output, /home\.page\.js/);
  }
  const missing = JSON.parse(check.stdout).diagnostics.find((d) => d.code === 'AVX_W96');
  assert.equal(missing.severity, 'error');
  assert.equal(missing.line, 2);
  assert.ok(missing.column > 1);

  // Unbundled files use the plugin's dotted/nested paths and plural leaves.
  write('en.json', { checkout: { confirm: 'Confirm' } });
  write('lazy/fr.json', {});
  for (const result of [run('check', '--json'), run('build')]) {
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 0, output);
    assert.match(output, /AVX_W96/);
    assert.match(output, /fr-CA/);
    assert.match(output, /home\.page\.js:2:11/);
  }
  configure({ AVX_W96: 'error' });
  assert.equal(run('check', '--json').status, 1);
  configure({ AVX_W96: 'off' });
  assert.deepEqual(JSON.parse(run('check', '--json').stdout).diagnostics, []);

  configure();
  write('en.json', {
    welcome: 'Hello {user.name}, {user.name}',
    items: { one: 'One', other: '{count} items' },
    html: '<b>Help</b>',
    ok: 'OK',
    retired: 'Old label',
  });
  write('lazy/fr.json', {
    welcome: 'Bonjour {nom}',
    items: { one: '{count} article', other: '{count} articles' },
    html: '<b>Aide</b>',
    ok: 'OK',
  });
  write(page, [
    '<state choice="ok" />',
    '<main>',
    "  {{ choice ? t('welcome') : $i18n.t('items') }}",
    "  {{ tHtml('html') }}",
    '  <button @click="t(\'ok\')">OK</button>',
    "  {{ t(choice) }} {{ t('section.' + choice) }}",
    "  <!-- {{ t('comment') }} -->",
    '</main>',
  ].join('\n'));
  const report = JSON.parse(run('check', '--json').stdout);
  assert.deepEqual(report.diagnostics.map((d) => d.code).sort(), ['AVX_W97', 'AVX_W98', 'AVX_W99'], JSON.stringify(report));
  assert.equal(report.warningCount, 3);
  assert.match(report.diagnostics.find((d) => d.code === 'AVX_W97').message, /retired/);
  const mismatch = report.diagnostics.find((d) => d.code === 'AVX_W98');
  assert.match(mismatch.message, /\{user\.name\}/);
  assert.match(mismatch.message, /\{nom\}/);
  assert.equal(mismatch.line, 3);

  configure({ AVX_W97: 'off', AVX_W98: 'off', AVX_W99: 'off' });
  assert.deepEqual(JSON.parse(run('check', '--json').stdout).diagnostics, []);

  configure();
  write(page, '<main>{{ t("unknown") }}</main>');
  const both = JSON.parse(run('check', page, '--json').stdout);
  assert.deepEqual(both.diagnostics.map((d) => d.code), ['AVX_W96', 'AVX_W96']);
  assert.equal(both.errorCount, 1);
  assert.equal(both.warningCount, 1);

  // A local action named t and t() in ordinary text are not plugin calls.
  write(page, '<action name="t">return 1;</action>\n<main>t("text") {{ t("local") }}</main>');
  write('en.json', {});
  write('lazy/fr.json', {});
  assert.deepEqual(JSON.parse(run('check', '--json').stdout).diagnostics, []);

  write('lazy/fr.json', 'not json');
  const invalid = JSON.parse(run('check', '--json').stdout);
  assert.equal(invalid.errorCount, 1);
  assert.equal(invalid.diagnostics[0].code, 'AVX_W100');
  assert.match(invalid.diagnostics[0].message, /lazy\/fr\.json/);
  configure({ AVX_W100: 'off' });
  assert.equal(run('check', '--json').status, 0);

  write('avenx.config.json', { templateGlobals: ['t'] });
  write(page, '<main>{{ t("unchecked") }}</main>');
  assert.deepEqual(JSON.parse(run('check', '--json').stdout).diagnostics, []);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
