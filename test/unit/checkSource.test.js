/**
 * checkSource(source, options): an unsaved file checked in memory.
 *
 * Covers what an editor relies on: it is exported and typed, it reads nothing
 * from disk when given what it needs, calls do not leak into each other, every
 * independent error is reported, it never throws, and for every component and
 * page fixture in the repository it reports what `avenx check --json` reports
 * for that unit, at the same lines.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { checkSource, PROJECT_DIAGNOSTIC_CODES } from 'avenx-core/tooling';
import { checkProject } from '../../bin/commands/build.js';
import loadConfig from '../../lib/config.js';
import { collectComponentNames } from '../../lib/compiler/build/discovery.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const MISSING = path.join(os.tmpdir(), 'avenx-check-source-does-not-exist', 'src', 'components', 'home.component.js');
const config = { ...loadConfig(path.dirname(MISSING)), warnings: {} };
const base = { filePath: MISSING, rootDir: path.dirname(path.dirname(path.dirname(MISSING))), config, componentNames: ['Home', 'UserCard'] };

// 1. Exported and typed.
assert.equal(typeof checkSource, 'function');
const types = fs.readFileSync(path.join(root, 'lib/core/tooling/index.d.ts'), 'utf8');
assert.match(types, /export function checkSource\(source: string, options: CheckSourceOptions\): AvenxDiagnosticRecord\[\];/);

// 2. Nothing on disk is touched: not the (non-existent) file, not a config,
//    not a directory scan, and nothing is written.
{
  const calls = [];
  const watched = ['readFileSync', 'existsSync', 'statSync', 'lstatSync', 'readdirSync', 'openSync', 'writeFileSync', 'mkdirSync', 'realpathSync'];
  const original = Object.fromEntries(watched.map((name) => [name, fs[name]]));
  for (const name of watched) {
    fs[name] = (...args) => {
      calls.push(`${name}(${args[0]})`);
      return original[name](...args);
    };
  }
  syncBuiltinESMExports();
  let records;
  try {
    records = checkSource('<state count="0" />\n<div>{{ count }} {{ missing }}</div>', {
      ...base,
      companionCss: '<@css> card { color: red; } </@css>',
    });
  } finally {
    Object.assign(fs, original);
    syncBuiltinESMExports();
  }
  assert.deepEqual(calls, [], 'no file system access');
  assert.ok(!fs.existsSync(MISSING));
  const w03 = records.find((r) => r.code === AvenxErrorCodes.COMPILER_UNDECLARED_REFERENCE);
  assert.ok(w03, `the undeclared reference is reported (got ${records.map((r) => r.code).join(', ')})`);
  assert.deepEqual([w03.file, w03.line, w03.column, w03.endLine, w03.endColumn], [MISSING, 2, 18, 2, 31], 'located in the passed text: {{ missing }}');
  assert.ok(
    records.some((r) => r.code === AvenxErrorCodes.COMPILER_UNUSED_STYLE_BLOCK),
    'the companion stylesheet is checked against the template',
  );
}

// 3. Two calls for the same file are independent.
{
  const first = checkSource('<div>{{ a }}</div>', base);
  const second = checkSource('<state a="1" />\n<div>{{ a }}</div>', base);
  const third = checkSource('<div>{{ a }}</div>', base);
  assert.equal(first.length, 1);
  assert.deepEqual(second, [], 'the declaration in the second text counts only for it');
  assert.deepEqual(third, first, 'and does not linger into the third');
}

// 4. Several independent errors in one component are all reported, each at its line.
{
  const source = [
    '<state count="0" />',
    '<button onclick="{{ count }}">a</button>',
    '<span :[{{ count }}]="1">b</span>',
    '<p>{{ count + }}</p>',
  ].join('\n');
  const records = checkSource(source, base);
  const errors = records.filter((r) => r.severity === 'error');
  assert.deepEqual(errors.map((r) => [r.code, r.line]), [
    [AvenxErrorCodes.COMPILER_BOUND_EVENT_ATTRIBUTE, 2],
    [AvenxErrorCodes.COMPILER_INTERPOLATED_DYNAMIC_ATTRIBUTE, 3],
  ].concat(errors.filter((r) => r.line === 4).map((r) => [r.code, 4])));
  assert.ok(errors.length >= 2, `several errors (${errors.map((r) => r.code).join(', ')})`);
  for (const record of records) {
    assert.ok(Number.isInteger(record.line), `${record.code} has a line`);
  }

  // A warning escalated to an error by the configuration is reported as an
  // error, and checking goes on past it.
  const strict = checkSource('<div>{{ a }}</div>\n<button onclick="{{ b }}">x</button>', {
    ...base,
    config: { ...config, warnings: { AVX_W03: 'error' } },
  });
  assert.deepEqual(strict.map((r) => [r.code, r.severity]), [
    ['AVX_W03', 'error'],
    [AvenxErrorCodes.COMPILER_BOUND_EVENT_ATTRIBUTE, 'error'],
    ['AVX_W03', 'error'],
  ]);
}

// 5. A broken declaration stops the check where the rest would be noise.
{
  const records = checkSource('<action name="go">\n  a++;\n<div>{{ x }}</div>', base);
  assert.deepEqual(records.map((r) => r.code), [AvenxErrorCodes.COMPILER_MALFORMED_TEMPLATE]);
  assert.deepEqual([records[0].line, records[0].endLine, records[0].endColumn], [1, 1, 19]);
}

// 6. Stylesheets.
{
  const records = checkSource('<@css> card { color: red; </@css>', { ...base, filePath: MISSING.replace('.component.js', '.component.css') });
  assert.ok(Array.isArray(records));
}

// 7. Never throws: every fixture, truncated and randomly cut.

/**
 * Lists component and page fixtures.
 * @param {string} dir - Directory.
 * @param {string[]} [out] - Accumulator.
 * @returns {string[]} The files.
 */
function fixtures(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'dist' && !entry.name.startsWith('temp_') && !entry.name.startsWith('.')) {
        fixtures(full, out);
      }
    } else if (/\.(component|page)\.js$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}
const files = [
  ...fixtures(path.join(root, 'test', 'e2e')),
  ...fixtures(path.join(root, 'test', 'fixtures')),
  ...fixtures(path.join(root, 'templates')),
];
assert.ok(files.length > 50, `fixtures found (${files.length})`);

let seed = 7;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  const cuts = [Math.floor(source.length / 2), Math.floor(random() * source.length), Math.floor(random() * source.length)];
  const variants = [
    ...cuts.map((cut) => source.slice(0, cut)),
    // A random slice removed from the middle.
    source.slice(0, cuts[1]) + source.slice(Math.min(source.length, cuts[1] + 1 + Math.floor(random() * 40))),
  ];
  for (const variant of variants) {
    let records;
    assert.doesNotThrow(() => {
      records = checkSource(variant, { ...base, filePath: MISSING.replace('home', path.basename(file, '.js').replace(/\.(component|page)$/, '')) });
    }, path.relative(root, file));
    assert.ok(Array.isArray(records));
  }
}

// 8. The same codes at the same lines as `avenx check --json`, per fixture.
{
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-check-source-parity-'));
  const quiet = { log: console.log };
  let compared = 0;
  let withDiagnostics = 0;
  try {
    fs.writeFileSync(path.join(project, 'avenx.config.json'), '{}');
    const projectConfig = loadConfig(project);
    const cli = { baseDir: project, rootDir: project, config: { ...projectConfig, rootDir: project }, _noExit: true };
    for (const file of files) {
      const isPage = file.endsWith('.page.js');
      const dir = path.join(project, 'src', isPage ? 'pages' : 'components');
      fs.rmSync(path.join(project, 'src'), { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, path.basename(file));
      const source = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(target, source);
      const cssFile = file.replace(/\.js$/, '.css');
      const css = fs.existsSync(cssFile) ? fs.readFileSync(cssFile, 'utf8') : null;
      if (css !== null) fs.writeFileSync(target.replace(/\.js$/, '.css'), css);

      console.log = () => {};
      let report;
      try {
        report = checkProject(cli, ['--json']);
      } finally {
        console.log = quiet.log;
      }
      const unitCodes = (records) =>
        records
          .filter((r) => !PROJECT_DIAGNOSTIC_CODES.has(r.code) && (!r.file || path.resolve(r.file) === target))
          .map((r) => `${r.code}@${r.line ?? '-'}`)
          .sort();
      const fromCheck = unitCodes(report.diagnostics);
      const fromSource = unitCodes(
        checkSource(source, {
          filePath: target,
          rootDir: project,
          config: cli.config,
          componentNames: collectComponentNames(path.join(project, 'src')),
          companionCss: css,
        }),
      );
      compared++;
      if (fromCheck.length > 0) withDiagnostics++;
      const label = path.relative(root, file);
      if (report.diagnostics.some((r) => r.severity === 'error' && !PROJECT_DIAGNOSTIC_CODES.has(r.code))) {
        // avenx check stops a unit at its first error; checkSource goes on.
        for (const entry of fromCheck) assert.ok(fromSource.includes(entry), `${label}: checkSource also reports ${entry} (got ${fromSource.join(', ')})`);
      } else {
        assert.deepEqual(fromSource, fromCheck, `${label}: same codes and lines as avenx check --json`);
      }
    }
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
  process.exitCode = 0;
  console.log(`✅ checkSource: ${files.length} fixtures fuzzed, ${compared} compared with avenx check (${withDiagnostics} with diagnostics)`);
}

process.exit(0);
