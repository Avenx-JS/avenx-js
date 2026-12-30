/**
 * avenx-core/language-metadata.json and the VS Code html-data template are
 * generated from lib/core/language/vocabulary.js and the diagnostic catalogue.
 *
 * prepack regenerates them at release time, which hides drift from anyone
 * working from the repository; this test surfaces it in every tier (the same
 * pattern as configSchemaInSync.test.js). It also holds the vocabulary to the
 * compiler's own lists, so a block, contract or directive the compiler learns
 * cannot be missing from what editors are told.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildHtmlData, buildLanguageMetadata, serializeGenerated } from '../../lib/core/language/metadata.js';
import { DIAGNOSTIC_CATALOGUE } from '../../lib/core/diagnostics/catalogue.js';
import { EVENT_MODIFIERS } from '../../lib/core/events/modifiers.js';
import { BIND_MODIFIERS } from '../../lib/core/utils/templateUtils.js';
import { RESERVED_DIRECTIVE_NAMES } from '../../lib/core/renderer/constants.js';
import { VALID_CONTRACTS } from '../../lib/compiler/parser/declarations.js';

const root = new URL('../../', import.meta.url);
const read = (relative) => fs.readFileSync(fileURLToPath(new URL(relative, root)), 'utf8');
const metadata = buildLanguageMetadata();

// 1. The committed files are exactly the generator output.
assert.equal(
  read('lib/core/language/language-metadata.json'),
  serializeGenerated(metadata),
  'lib/core/language/language-metadata.json is out of date. Run npm run generate:language-metadata',
);
assert.equal(
  read('templates/vscode/avenx.html-data.json.template'),
  serializeGenerated(buildHtmlData(metadata)),
  'templates/vscode/avenx.html-data.json.template is out of date. Run npm run generate:language-metadata',
);

// 2. It is published under the documented specifier.
const pkg = JSON.parse(read('package.json'));
assert.equal(pkg.exports['./language-metadata.json'], './lib/core/language/language-metadata.json');
const require = createRequire(import.meta.url);
assert.deepEqual(require('avenx-core/language-metadata.json'), metadata, 'resolvable through the package exports');
assert.equal(metadata.version, 1);

// 3. Every catalogue code, with the fields an editor shows.
const codes = metadata.diagnostics.map((entry) => entry.code);
assert.deepEqual(codes, Object.keys(DIAGNOSTIC_CATALOGUE).sort(), 'every catalogue code, sorted');
for (const entry of metadata.diagnostics) {
  for (const field of ['name', 'severity', 'category', 'summary', 'causes', 'remedies', 'docsUrl']) {
    assert.ok(entry[field] !== undefined, `${entry.code} carries ${field}`);
  }
}

// 4. Every tag and global attribute the hand-written html-data template had
//    before it was generated is still there.
const tags = new Set([...metadata.declarations, ...metadata.controlFlow, ...metadata.templateTags].map((t) => t.name));
for (const name of [
  'state', 'computed', 'action', 'resource', 'contract', '@if', '@elseif', '@elif', '@else', '@for', '@empty',
  '@defer', '@placeholder', '@loading', '@suspense', '@errorBoundary', '@deadlock', '@fallback', '@portal', '@css', 'slot',
]) {
  assert.ok(tags.has(name), `tag ${name} is described`);
}
const attributes = new Set([...metadata.events, ...metadata.directives].map((a) => a.name));
for (const name of [
  '@click', '@input', '@submit', '@change', '@keydown', '@keyup', '@focus', '@blur', '@mouseenter',
  'data-ax-show', 'data-ax-class', 'data-ax-style', 'data-ax-html', 'data-ax-bind', 'data-ax-key', 'data-ax-validate',
]) {
  assert.ok(attributes.has(name), `attribute ${name} is described`);
}
const htmlData = buildHtmlData(metadata);
assert.equal(htmlData.tags.length, tags.size, 'html-data lists every tag');
assert.equal(htmlData.globalAttributes.length, attributes.size, 'html-data lists every global attribute');

// 5. The vocabulary agrees with the compiler's own lists.
const contract = metadata.declarations.find((d) => d.name === 'contract');
assert.deepEqual(contract.attributes.map((a) => a.name).sort(), [...VALID_CONTRACTS].sort(), '<contract> attributes are VALID_CONTRACTS');

assert.deepEqual(metadata.eventModifiers.map((m) => m.name), [...EVENT_MODIFIERS], 'event modifiers are EVENT_MODIFIERS');
assert.deepEqual(metadata.bindModifiers.map((m) => m.name), [...BIND_MODIFIERS], 'bind modifiers are BIND_MODIFIERS');

for (const directive of metadata.directives) {
  const reserved = directive.name.replace(/^data-ax-/, '');
  assert.ok(RESERVED_DIRECTIVE_NAMES.has(reserved), `${directive.name} is a framework directive (RESERVED_DIRECTIVE_NAMES)`);
}

// Every `@` block the template parser and IR builder recognize is described.
// `@contract` is an undocumented spelling of the <contract> declaration.
const ALIASES = new Set(['@contract']);
const described = new Set([...tags].map((name) => name.toLowerCase()));
for (const file of [
  'lib/compiler/ir/build.js',
  'lib/compiler/ir/blocks.js',
  'lib/compiler/parser/htmlTree.js',
  'lib/compiler/parser/staticSubtrees.js',
  'lib/compiler/parser/declarations.js',
  'lib/compiler/templateEvents.js',
]) {
  for (const [, name] of read(file).matchAll(/['"](@[a-zA-Z]+)['"]/g)) {
    const lower = name.toLowerCase();
    assert.ok(described.has(lower) || ALIASES.has(lower), `${name} (used in ${file}) is described in vocabulary.js`);
  }
}

// Control-flow cross references point at described blocks.
for (const block of metadata.controlFlow) {
  for (const ref of [...(block.children || []), block.parent, block.aliasOf].filter(Boolean)) {
    assert.ok(tags.has(ref), `${block.name} refers to ${ref}, which is described`);
  }
}

console.log('Language metadata and html-data match the generator and the compiler.');
