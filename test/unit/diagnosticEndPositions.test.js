/**
 * End positions on diagnostics (endLine/endColumn).
 *
 * An editor underlines a diagnostic from its start to its end. Without an end
 * it has to guess, and the VS Code extension underlined one character. The
 * end is 1-based and exclusive, in the same UTF-16 units as line/column, and
 * is only present where the span is actually known.
 *
 * The project-level cases read each record's span back out of the file and
 * compare it with the token the diagnostic is about.
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { checkProject } from '../../bin/commands/build.js';
import { createDiagnosticRecord } from '../../lib/compiler/diagnostics/DiagnosticChannel.js';
import { toSarif } from '../../lib/compiler/diagnostics/sarif.js';
import { TemplateValidationError, BuildError, StyleCompilerError } from '../../lib/compiler/errors/index.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { frontEndLocation } from '../../lib/compiler/parser/validate/locations.js';

const code = AvenxErrorCodes.COMPILER_EMPTY_TEMPLATE;

// --- setLocation --------------------------------------------------------------

{
  const source = 'ab\ncdef\ng';
  const err = new TemplateValidationError(code, 'X');
  err.setLocation({ source, index: 4, length: 2 });
  assert.deepStrictEqual([err.line, err.column, err.endLine, err.endColumn], [2, 2, 2, 4], 'index + length');

  const multi = new TemplateValidationError(code, 'X');
  multi.setLocation({ source, index: 1, endIndex: 8 });
  assert.deepStrictEqual([multi.line, multi.column, multi.endLine, multi.endColumn], [1, 2, 3, 1], 'endIndex across lines');
  assert.ok(multi.frame.split('\n').some((l) => /\|\s+\^$/.test(l)), 'endIndex does not widen the caret');

  const lineOnly = new TemplateValidationError(code, 'X');
  lineOnly.setLocation({ line: 4, column: 3, length: 5 });
  assert.deepStrictEqual([lineOnly.endLine, lineOnly.endColumn], [4, 8], 'column + length without a source');

  const explicit = new BuildError(code, 'X', { line: 1, column: 1, endLine: 2, endColumn: 3 });
  assert.deepStrictEqual([explicit.endLine, explicit.endColumn], [2, 3], 'constructor accepts an explicit end');

  const style = new StyleCompilerError(code, 'X');
  style.setLocation({ source, index: 0, length: 2 });
  assert.deepStrictEqual([style.endLine, style.endColumn], [1, 3], 'StyleCompilerError carries an end');

  const startOnly = new TemplateValidationError(code, 'X');
  startOnly.setLocation({ source, index: 4 });
  assert.strictEqual(startOnly.endLine, undefined, 'no length, no end');

  const relocated = new TemplateValidationError(code, 'X');
  relocated.setLocation({ source, index: 0, length: 2 });
  relocated.setLocation({ source, index: 4 });
  assert.strictEqual(relocated.endLine, undefined, 'a later location without an end clears the old end');

  const outside = new TemplateValidationError(code, 'X');
  outside.setLocation({ source, index: 8, endIndex: 50 });
  assert.strictEqual(outside.endLine, undefined, 'an end past the source is dropped');
}

// --- createDiagnosticRecord -------------------------------------------------

{
  const err = new TemplateValidationError(code, 'X');
  err.setLocation({ source: 'abc def', index: 4, length: 3, filename: 'a.component.js' });
  const record = createDiagnosticRecord('warning', err);
  assert.deepStrictEqual([record.line, record.column, record.endLine, record.endColumn], [1, 5, 1, 8]);

  const viaCode = createDiagnosticRecord('warning', 'AVX_W03', err);
  assert.deepStrictEqual([viaCode.endLine, viaCode.endColumn], [1, 8], 'copied through the code-first form');

  const fromLocation = createDiagnosticRecord('warning', 'AVX_W03', 'msg', {}, { file: 'a.js', line: 2, column: 3, endLine: 2, endColumn: 9 });
  assert.deepStrictEqual([fromLocation.endLine, fromLocation.endColumn], [2, 9], 'copied from a location object');

  const inverted = createDiagnosticRecord('warning', 'AVX_W03', 'msg', {}, { file: 'a.js', line: 2, column: 3, endLine: 1, endColumn: 9 });
  assert.strictEqual(inverted.endLine, undefined, 'an end before the start is dropped');

  const noStart = new TemplateValidationError(code, 'X');
  noStart.endLine = 1;
  noStart.endColumn = 4;
  assert.strictEqual(createDiagnosticRecord('error', noStart).endLine, undefined, 'no end without a start');
}

// --- frontEndLocation -------------------------------------------------------

{
  const content = '<state a="1" />\n<div onclick="go()">x</div>';
  const template = '\n<div onclick="go()">x</div>';
  const loc = frontEndLocation(content, template, 6, 'onclick=', 'x.js', 'onclick="go()"'.length);
  assert.strictEqual(content.slice(loc.index, loc.endIndex), 'onclick="go()"');
  const bySnippet = frontEndLocation(content, template, 1, '<div', 'x.js');
  assert.strictEqual(content.slice(bySnippet.index, bySnippet.endIndex), '<div');
}

// --- SARIF ------------------------------------------------------------------

{
  const sarif = toSarif({ diagnostics: [
    { file: 'a.js', code: 'AVX_W03', severity: 'warning', message: 'm', line: 1, column: 2, endLine: 1, endColumn: 6 },
    { file: 'a.js', code: 'AVX_W03', severity: 'warning', message: 'm', line: 1, column: 2 },
  ] }, '/');
  assert.deepStrictEqual(sarif.runs[0].results[0].locations[0].physicalLocation.region,
    { startLine: 1, startColumn: 2, endLine: 1, endColumn: 6 });
  assert.deepStrictEqual(sarif.runs[0].results[1].locations[0].physicalLocation.region,
    { startLine: 1, startColumn: 2 });
}

// --- avenx check: each span is the token it is about ------------------------

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-end-positions-'));
const components = path.join(root, 'src', 'components');
fs.mkdirSync(components, { recursive: true });
const cli = {
  baseDir: root,
  rootDir: root,
  config: { rootDir: root, srcDir: 'src', distDir: 'dist', style: {} },
  _noExit: true,
};

/**
 * The text a record's span covers in its file.
 * @param {string} source - The file's text.
 * @param {object} record - A diagnostic record.
 * @returns {string} The covered text.
 */
function spanText(source, record) {
  const starts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1);
  return source.slice(starts[record.line - 1] + record.column - 1, starts[record.endLine - 1] + record.endColumn - 1);
}

/**
 * Checks one component alone and returns its records by code.
 * @param {string} source - The component source.
 * @returns {Map<string, object[]>} Records by code.
 */
function check(source) {
  for (const file of fs.readdirSync(components)) fs.rmSync(path.join(components, file));
  fs.writeFileSync(path.join(components, 'user-card.component.js'), '<div>card</div>');
  fs.writeFileSync(path.join(components, 'home.component.js'), source);
  const report = checkProject(cli, ['--json']);
  const byCode = new Map();
  for (const record of report.diagnostics) {
    if (!byCode.has(record.code)) byCode.set(record.code, []);
    byCode.get(record.code).push(record);
  }
  return byCode;
}

/**
 * Asserts that the first record with `code` spans exactly `expected`.
 * @param {string} source - The component source.
 * @param {Map<string, object[]>} byCode - Records by code.
 * @param {string} diagnostic - The code.
 * @param {string} expected - The text the span must cover.
 */
function assertSpan(source, byCode, diagnostic, expected) {
  const [record] = byCode.get(diagnostic) || [];
  assert.ok(record, `${diagnostic} is reported (got ${[...byCode.keys()].join(', ')})`);
  assert.ok(Number.isInteger(record.endLine) && Number.isInteger(record.endColumn), `${diagnostic} carries an end`);
  assert.strictEqual(spanText(source, record), expected, `${diagnostic} spans ${JSON.stringify(expected)}`);
}

try {
  const warnings = [
    '<state count="1" bad="[1, x]"></state>',
    '<div onclick="go()" id="a">Hello {{ undeclaredUser }}</div>',
    '<div id="a"><UserCrad /></div>',
    '<p @click.nope="count">{{ count }}</p>',
  ].join('\n');
  const found = check(warnings);
  assertSpan(warnings, found, 'AVX_W51', 'bad="[1, x]"'); // state value not a literal
  assertSpan(warnings, found, 'AVX_W52', 'onclick="go()"'); // inline event attribute
  assertSpan(warnings, found, 'AVX_W03', '{{ undeclaredUser }}'); // undeclared reference
  assertSpan(warnings, found, 'AVX_W30', 'id="a"'); // duplicate id
  assertSpan(warnings, found, 'AVX_W46', '<UserCrad'); // unknown component tag
  assertSpan(warnings, found, 'AVX_W66', '<div'); // a11y: interactive div

  const bound = '<state count="1"></state>\n<button onclick="{{ count }}">go</button>';
  assertSpan(bound, check(bound), AvenxErrorCodes.COMPILER_BOUND_EVENT_ATTRIBUTE, 'onclick="{{ count }}"');

  const unclosed = '<action name="save">\n  x = 1;\n<div>ok</div>';
  assertSpan(unclosed, check(unclosed), AvenxErrorCodes.COMPILER_MALFORMED_TEMPLATE, '<action name="save">');

  const nameless = '<computed value="1"></computed>\n<div>ok</div>';
  assertSpan(nameless, check(nameless), AvenxErrorCodes.COMPILER_DECLARATION_MISSING_ATTRIBUTE, '<computed value="1">');

  console.log('✅ diagnostic end positions');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
// checkProject sets process.exitCode for the warnings these fixtures produce on purpose.
process.exit(0);
