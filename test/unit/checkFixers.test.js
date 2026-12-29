/**
 * @file checkFixers.test.js
 * @description The fixers behind `avenx check --fix` (issue #2595): the text
 * each one leaves, what it leaves alone, and that the catalogue's `fix` field
 * and the implemented fixers name the same codes.
 */

import assert from 'node:assert/strict';
import path from 'node:path';
import { checkSource } from '../../lib/compiler/checkSource.js';
import { FIXERS, fixSource } from '../../lib/compiler/fixes/index.js';
import { DIAGNOSTIC_CATALOGUE } from '../../lib/core/diagnostics/catalogue.js';

console.log('🧪 Testing the avenx check --fix fixers...');

const rootDir = path.resolve('check-fixers-fixture');
const options = (config = {}) => ({
  filePath: path.join(rootDir, 'src/components/demo/demo.component.js'),
  rootDir,
  config,
  componentNames: ['Demo', 'Card'],
});

/**
 * The codes a source reports.
 * @param {string} source - Component source.
 * @returns {string[]} Codes, in order of position.
 */
const codesOf = (source) => checkSource(source, options()).map((record) => record.code);

/**
 * Asserts what fixing a source gives, that the problem is gone, and that a
 * second run changes nothing.
 * @param {string} code - The code the source reports.
 * @param {string} source - Component source.
 * @param {string} expected - The fixed source.
 */
function fixes(code, source, expected) {
  assert.ok(codesOf(source).includes(code), `the fixture must report ${code}: ${source}`);
  const result = fixSource(source, options());
  assert.equal(result.text, expected);
  assert.ok(result.applied.length > 0 && result.applied.every((fix) => fix.code === code));
  assert.ok(!codesOf(expected).includes(code), `${code} must be gone from: ${expected}`);
  assert.deepEqual(fixSource(expected, options()), { text: expected, applied: [], refused: [] });
}

/**
 * Asserts that a source is reported but not edited.
 * @param {string} code - The code the source reports.
 * @param {string} source - Component source.
 * @returns {object[]} The fixes that were dropped.
 */
function leaves(code, source) {
  assert.ok(codesOf(source).includes(code), `the fixture must report ${code}: ${source}`);
  const result = fixSource(source, options());
  assert.equal(result.text, source);
  assert.deepEqual(result.applied, []);
  return result.refused;
}

// --- the catalogue is the record of what is fixable -------------------------
{
  const marked = Object.values(DIAGNOSTIC_CATALOGUE).filter((entry) => entry.fix !== undefined);
  assert.deepEqual(marked.map((entry) => entry.code).sort(), [...FIXERS.keys()].sort());
  assert.ok(marked.length >= 3);
  for (const entry of marked) assert.match(entry.fix, /^[A-Z].*\.$/, `${entry.code} needs a sentence`);
  console.log('  ✅ catalogue `fix` entries and implemented fixers name the same codes');
}

const STATE = '<state tone="red" value="x" />\n';

// --- AVX_C29 ----------------------------------------------------------------
fixes('AVX_C29', `${STATE}<p :[tone]="{{ value }}">a</p>`, `${STATE}<p :[tone]="value">a</p>`);
fixes(
  'AVX_C29',
  `${STATE}<p :[{{ tone }}]='{{value}}' id="{{ tone }}">a</p>`,
  `${STATE}<p :[tone]='value' id="{{ tone }}">a</p>`,
);
leaves('AVX_C29', `${STATE}<p :[tone]="a {{ value }}">a</p>`);
leaves('AVX_C29', `${STATE}<p :[tone]="{{ value }}{{ tone }}">a</p>`);
leaves('AVX_C29', `${STATE}<p :[tone]="{{{ value }}}">a</p>`);
// Bare, the space would end the attribute name.
leaves('AVX_C29', `${STATE}<p :[{{ tone + value }}]="value">a</p>`);
assert.deepEqual(
  leaves('AVX_C29', `${STATE}<p :[tone]="{{ value }}">a</p><p :[tone]="a {{ value }}">b</p>`).map((r) => r.code),
  ['AVX_C29'],
  'the check stops at the first occurrence, so one that stays keeps the others unproven',
);
console.log('  ✅ AVX_C29: braces go only when they hold the whole slot');

// --- AVX_C34 ----------------------------------------------------------------
const defer = (when) => `<@defer when="${when}"><p>x</p></@defer>`;
fixes('AVX_C34', defer('idle; visible;  IDLE'), defer('idle; visible'));
fixes('AVX_C34', defer('visible;'), defer('visible'));
fixes('AVX_C34', defer(' ; ; visible; 100ms; timer(0100); click'), defer('visible; 100ms; click'));
leaves('AVX_C34', defer('idle; rows.length; idle'));
leaves('AVX_C34', defer(';'));
{
  const hidden = `${defer('idle; idle')}<div static><p static>z</p></div>`;
  const refused = leaves('AVX_C34', hidden);
  assert.match(refused[0].reason, /AVX_W34/, 'a fix that brings a diagnostic to light is dropped, and says which');
}
console.log('  ✅ AVX_C34: repeats and empty entries go, anything else stays');

// --- AVX_W34 ----------------------------------------------------------------
fixes(
  'AVX_W34',
  '<div static>\n  <p\n    static\n    class="x">a</p>\n</div>',
  '<div static>\n  <p\n    class="x">a</p>\n</div>',
);
fixes('AVX_W34', '<contract static />\n<p isolated>a</p>', '<contract static />\n<p>a</p>');
fixes('AVX_W34', '<div static><b pure deterministic="true" />c</div>', '<div static><b />c</div>');
leaves('AVX_W34', '<div static><p data-ax-contract="pure">a</p></div>');
{
  const mixed = fixSource('<div static><Card static><p pure>a</p></Card><i pure>b</i></div>', options());
  assert.equal(
    mixed.text,
    '<div static><Card static><p pure>a</p></Card><i>b</i></div>',
    'component props and slots stay',
  );
}
console.log('  ✅ AVX_W34: redundant contract attributes go, component props stay');

// --- AVX_W86 ----------------------------------------------------------------
const suspense = (attrs) => `<@suspense ${attrs}><p>x</p></@suspense>`;
fixes('AVX_W86', suspense(`delay="200ms" min-duration='1.5 MS'`), suspense(`delay="200" min-duration='1.5'`));
for (const value of ['soon', '-5ms', '2s', '']) leaves('AVX_W86', suspense(`delay="${value}"`));
console.log('  ✅ AVX_W86: only the millisecond unit goes');

// --- look-alikes, bytes that must survive, positions ------------------------
{
  const lookalike = '<div static><p static>';
  const before = [
    '\uFEFF<state tone="red" />',
    `<action name="go">const s = '${lookalike}';</action>`,
    `<!-- ${lookalike} -->`,
    `<style>/* ${lookalike} */</style>`,
    `<p title='${lookalike}'>{{ '${lookalike}' }}</p>`,
    '<button @click="go()">x</button>',
    '<div static>',
    "\t<p static  class='k'>z</p>",
    '</div>',
  ].join('\r\n');
  const result = fixSource(before, options());
  assert.equal(result.text, before.replace("\t<p static  class='k'>", "\t<p  class='k'>"));
  assert.deepEqual(result.applied, [{ code: 'AVX_W34', line: 8, column: 5 }]);
  console.log('  ✅ look-alike text, CRLF, BOM, quotes and tabs are kept');
}
{
  const several = `<div static>\n<p\nstatic\n>a</p>\n</div>\n${suspense('delay="5ms"')}`;
  assert.deepEqual(
    fixSource(several, options()).applied,
    [
      { code: 'AVX_W34', line: 3, column: 1 },
      { code: 'AVX_W86', line: 6, column: 12 },
    ],
    'positions are those of the text passed in, whatever earlier fixes removed',
  );
}

// --- what is not reported, or not markup, is not touched --------------------
{
  const source = suspense('delay="200ms"');
  assert.equal(fixSource(source, options({ warnings: { AVX_W86: 'off' } })).text, source);
  assert.notEqual(fixSource(source, options({ warnings: { AVX_W86: 'error' } })).text, source);
  assert.equal(fixSource(source, options({ preprocessors: { template: (text) => text } })).text, source);
  const module = `export const html = '<div static><p static>a</p></div>';\nexport default class Demo {}\n`;
  assert.equal(fixSource(module, options()).text, module);
  console.log('  ✅ silenced codes, preprocessed templates and JavaScript modules are left alone');
}
