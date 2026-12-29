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

function configure(warnings = {}, resources = i18n) {
  write('avenx.config.json', { templateGlobals: ['t', 'tHtml', '$i18n'], i18n: resources, warnings });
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
    items: { one: '{count} article', many: '{count} articles', other: '{count} articles' },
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

  // The same plural key needs different forms in English and Polish.
  const locales = { en: 'en.json', 'pl-PL': 'pl.json' };
  const resources = { defaultLocale: 'en', locales };
  const items = { one: 'One', other: '{count} items', zero: 'Empty' };
  const polish = { one: 'Jeden', many: '{count} produktów', other: '{count} produktu' };
  write(page, '<main>{{ t("cart.items") }}</main>');
  write('en.json', { cart: { items } });
  write('pl.json', { 'cart.items': polish });
  configure({}, resources);
  const secondary = JSON.parse(run('check', '--json').stdout);
  assert.equal(secondary.exitCode, 0);
  assert.deepEqual(secondary.diagnostics.map((d) => d.code), ['AVX_W102']);
  assert.match(secondary.diagnostics[0].message, /cart\.items.*pl-PL.*few/);
  configure({}, { defaultLocale: 'pl-PL', locales });
  for (const result of [run('check', '--json'), run('build')]) {
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, /AVX_W102/);
  }
  configure({ AVX_W102: 'off' }, resources);
  assert.deepEqual(JSON.parse(run('check', '--json').stdout).diagnostics, []);

  // An exact zero is meaningful even when Intl never selects the zero category.
  write('en.json', { cart: { items: { ...items, few: 'Several' } } });
  write('pl.json', { 'cart.items': '{count} produktów' });
  configure({}, resources);
  const shape = JSON.parse(run('check', '--json').stdout);
  assert.equal(shape.warningCount, 2);
  const surplus = shape.diagnostics.find((d) => d.code === 'AVX_W103');
  assert.match(surplus.message, /cart\.items.*en.*few/);
  assert.doesNotMatch(surplus.message, /zero/);
  assert.match(shape.diagnostics.find((d) => d.code === 'AVX_W104').message, /cart\.items.*pl-PL.*en/);
  configure({ AVX_W103: 'off', AVX_W104: 'error' }, resources);
  const strict = JSON.parse(run('check', '--json').stdout);
  assert.deepEqual(strict.diagnostics.map((d) => [d.code, d.severity]), [['AVX_W104', 'error']]);

  // Unsupported tags must not silently inherit the build machine's language.
  const unsupported = { defaultLocale: 'zz', locales: { zz: 'zz.json' } };
  write('zz.json', { 'cart.items': items, orders: items });
  write(page, '<main>{{ t("cart.items") }} {{ t("orders") }}</main>');
  configure({}, unsupported);
  const unknown = JSON.parse(run('check', '--json').stdout);
  assert.deepEqual(unknown.diagnostics.map((d) => d.code), ['AVX_W105']);
  assert.match(unknown.diagnostics[0].message, /zz/);
  configure({ AVX_W105: 'error' }, unsupported);
  assert.equal(run('check', '--json').status, 1);

  for (const code of ['AVX_W102', 'AVX_W103', 'AVX_W104', 'AVX_W105']) {
    assert.equal(JSON.parse(run('explain', code, '--json').stdout).code, code);
  }

  write('avenx.config.json', { templateGlobals: ['t'] });
  write(page, '<main>{{ t("unchecked") }}</main>');
  assert.deepEqual(JSON.parse(run('check', '--json').stdout).diagnostics, []);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
