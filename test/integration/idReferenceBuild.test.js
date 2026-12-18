/**
 * @file idReferenceBuild.test.js
 * @description AVX_W89: an idref attribute (`for`, `aria-labelledby`,
 * `aria-describedby` and the other idref attributes) that names an id no
 * template in the project declares.
 *
 * A dangling reference fails silently: an input with
 * `aria-labelledby="missing"` satisfies AVX_W68 because the attribute is
 * present, yet it has no accessible name at all. These tests pin the cases
 * that decide whether the check is useful or noisy: ids declared in another
 * component, interpolated ids and references, ids inside `<@for>` (already
 * AVX_W30's) and ids in another `<@if>` branch.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../helpers/register-happy-dom.js';

import AvenxCompiler from '../../lib/compiler.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { getDiagnostic } from '../../lib/core/diagnostics/catalogue.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { IDREF_ATTRIBUTES } from '../../lib/compiler/rules/idReferences.js';

const MAIN = `
import { AvenxApp } from 'avenx-core/runtime';
const app = new AvenxApp({ target: '#app' });
app.mount('Child');
`;

function withTempProject(files, run, config = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-idref-')));
  const prevWarn = logger.warn;
  const warnings = [];
  logger.warn = (...args) => warnings.push(args.map(String).join(' '));
  try {
    fs.writeFileSync(
      path.join(root, 'avenx.config.json'),
      JSON.stringify({ srcDir: 'src', distDir: 'dist', ...config }),
    );
    for (const [rel, content] of Object.entries({ 'src/main.app.js': MAIN, ...files })) {
      const full = path.join(root, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    }
    return run({ root, warnings });
  } finally {
    logger.warn = prevWarn;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function build(root) {
  const compiler = new AvenxCompiler({ rootDir: root });
  compiler.init();
  compiler.build();
  return compiler;
}

const w89 = (warnings) => warnings.filter((w) => w.includes('[AVX_W89]'));

console.log('🧪 Testing AVX_W89 dangling id references...');

// 1. The issue's reproduction: three dangling references, each reported with
//    the attribute, the value, the component, the file and the line.
withTempProject(
  {
    'src/components/child/child.component.js': [
      '<div>',
      '  <label for="doesNotExist">Name</label>',
      '  <input id="real" aria-label="Real" />',
      '  <span aria-labelledby="alsoMissing">x</span>',
      '  <input id="b" aria-describedby="missingHelp" aria-label="B" />',
      '</div>',
      '',
    ].join('\n'),
  },
  ({ root, warnings }) => {
    build(root);
    const found = w89(warnings);
    assert.equal(found.length, 3, `expected three AVX_W89 warnings, got:\n${warnings.join('\n')}`);
    const expected = [
      ['for="doesNotExist"', 2],
      ['aria-labelledby="alsoMissing"', 4],
      ['aria-describedby="missingHelp"', 5],
    ];
    for (const [attribute, line] of expected) {
      // Match on the headline: a code frame can quote a neighbouring line.
      const warning = found.find((w) => w.split('\n')[0].includes(`] ${attribute}`));
      assert.ok(warning, `no AVX_W89 for ${attribute}:\n${found.join('\n')}`);
      assert.ok(warning.includes('<Child>'), `the component is named:\n${warning}`);
      assert.ok(
        warning.includes(`src/components/child/child.component.js:${line}`),
        `the file and line are named:\n${warning}`,
      );
      assert.ok(warning.includes('"warnings": { "AVX_W89": "off" }'), `the silencing hint is given:\n${warning}`);
    }
    console.log('  ✅ dangling for, aria-labelledby and aria-describedby each report AVX_W89 with file and line');
  },
);

// 2. A reference that resolves in the same template does not warn, and the
//    line is right when declarations precede the template.
withTempProject(
  {
    'src/components/child/child.component.js': [
      '<state name="" />',
      '<action name="clear">',
      '  name = "";',
      '</action>',
      '<div>',
      '  <label for="name">Name</label>',
      '  <input id="name" aria-describedby="name-help" />',
      '  <p id="name-help">Your full name.</p>',
      '  <div role="tablist" aria-owns="tab-a"><button id="tab-a" aria-controls="nowhere">A</button></div>',
      '</div>',
      '',
    ].join('\n'),
  },
  ({ root, warnings }) => {
    build(root);
    const found = w89(warnings);
    assert.equal(found.length, 1, `only aria-controls="nowhere" dangles:\n${warnings.join('\n')}`);
    assert.ok(found[0].includes('aria-controls="nowhere"'), found[0]);
    assert.ok(
      found[0].includes('child.component.js:9'),
      `line counts the declarations above the template:\n${found[0]}`,
    );
    console.log('  ✅ resolving references are silent; other idref attributes are covered');
  },
);

// 3. Each token of an idref list is checked on its own.
withTempProject(
  {
    'src/components/child/child.component.js': [
      '<div>',
      '  <h2 id="title">Title</h2>',
      '  <p id="sub">Subtitle</p>',
      '  <section aria-labelledby="title  typo sub">Body</section>',
      '</div>',
      '',
    ].join('\n'),
  },
  ({ root, warnings }) => {
    build(root);
    const found = w89(warnings);
    assert.equal(found.length, 1, `only the bad token warns:\n${warnings.join('\n')}`);
    assert.ok(found[0].includes('id "typo"'), `the bad token is named:\n${found[0]}`);
    assert.ok(!found[0].includes('id "title"') && !found[0].includes('id "sub"'), found[0]);
    console.log('  ✅ each token of a space-separated list is checked');
  },
);

// 4. Interpolated ids and interpolated references are not guessed at.
withTempProject(
  {
    'src/components/child/child.component.js': [
      '<state fieldId="field-1" helpId="help-1" />',
      '<div>',
      '  <label for="{{ fieldId }}">Name</label>',
      '  <input id="{{ fieldId }}" aria-describedby="{{ helpId }}" />',
      '  <span aria-labelledby="unknown-but-exempt">x</span>',
      '</div>',
      '',
    ].join('\n'),
    'src/components/rows/rows.component.js': [
      '<state rows="[1, 2]" />',
      '<ul>',
      '  <@for row in rows><li id="row-{{ row }}">{{ row }}</li></@for>',
      '</ul>',
      '',
    ].join('\n'),
    'src/components/table/table.component.js': [
      '<div>',
      '  <p aria-describedby="row-2">matches a dynamic id pattern</p>',
      '  <p aria-describedby="col-2">matches nothing</p>',
      '</div>',
      '',
    ].join('\n'),
  },
  ({ root, warnings }) => {
    build(root);
    const found = w89(warnings);
    assert.equal(found.length, 1, `only col-2 dangles:\n${found.join('\n')}`);
    assert.ok(found[0].includes('id "col-2"'), found[0]);
    console.log('  ✅ interpolated references, templates with an interpolated id, and id patterns are exempt');
  },
);

// 5. An id declared in another component's template satisfies the reference,
//    and so does an id in index.html.
withTempProject(
  {
    'index.html': '<!doctype html><html><body><div id="app"></div><div id="site-help"></div></body></html>',
    'src/components/child/child.component.js': [
      '<div>',
      '  <label for="shared-input">Shared</label>',
      '  <p aria-describedby="site-help">Help lives in index.html</p>',
      '  <Field />',
      '</div>',
      '',
    ].join('\n'),
    'src/components/field/field.component.js': '<input id="shared-input" />\n',
  },
  ({ root, warnings }) => {
    build(root);
    const found = w89(warnings);
    assert.equal(found.length, 0, `cross-component and index.html ids resolve:\n${found.join('\n')}`);
    console.log('  ✅ ids declared in another component or in index.html do not warn');
  },
);

// 6. A reference into a <@for> body reports AVX_W30 for the looped id, and
//    no AVX_W89 on top of it.
withTempProject(
  {
    'src/components/child/child.component.js': [
      '<state items="[1, 2]" />',
      '<div>',
      '  <@for item in items><span id="looped">{{ item }}</span></@for>',
      '  <p aria-describedby="looped">Describes the loop</p>',
      '</div>',
      '',
    ].join('\n'),
  },
  ({ root, warnings }) => {
    build(root);
    assert.equal(w89(warnings).length, 0, `a reference into a loop is AVX_W30's:\n${warnings.join('\n')}`);
    assert.ok(
      warnings.some((w) => w.includes('[AVX_W30]') && w.includes('"looped"')),
      `AVX_W30 still reports the looped id:\n${warnings.join('\n')}`,
    );
    console.log('  ✅ a reference into <@for> gives only AVX_W30');
  },
);

// 7. An id declared in a different <@if> branch is reachable in principle.
withTempProject(
  {
    'src/components/child/child.component.js': [
      '<state open="true" />',
      '<div>',
      '  <@if (open)><p id="open-hint">Open</p><@else><p aria-describedby="open-hint">Closed</p></@if>',
      '</div>',
      '',
    ].join('\n'),
  },
  ({ root, warnings }) => {
    build(root);
    assert.equal(w89(warnings).length, 0, `ids in another branch resolve:\n${warnings.join('\n')}`);
    console.log('  ✅ an id in another <@if> branch does not warn');
  },
);

// 8. The warning is configurable by code and by rule name.
for (const warningsConfig of [{ AVX_W89: 'off' }, { 'idref-target': 'off' }, { accessibility: 'off' }]) {
  withTempProject(
    { 'src/components/child/child.component.js': '<div><label for="nope">x</label></div>\n' },
    ({ root, warnings }) => {
      build(root);
      assert.equal(w89(warnings).length, 0, `${JSON.stringify(warningsConfig)} silences AVX_W89`);
    },
    { warnings: warningsConfig },
  );
}
withTempProject(
  { 'src/components/child/child.component.js': '<div><label for="nope">x</label></div>\n' },
  ({ root }) => {
    assert.throws(() => build(root), /AVX_W89/, '"error" fails the build');
  },
  { warnings: { AVX_W89: 'error' } },
);
console.log('  ✅ AVX_W89 honours "off" by code, rule name and category, and "error"');

// 9. A scoped check still sees ids declared in files it does not check.
withTempProject(
  {
    'src/components/child/child.component.js': '<div><label for="shared-input">x</label><Field /></div>\n',
    'src/components/field/field.component.js': '<input id="shared-input" />\n',
  },
  ({ root, warnings }) => {
    const compiler = new AvenxCompiler({ rootDir: root });
    compiler.init();
    compiler.analyze({ targetFiles: new Set([path.join(root, 'src/components/child/child.component.js')]) });
    assert.equal(w89(warnings).length, 0, `ids in unchecked files resolve:\n${warnings.join('\n')}`);
    console.log('  ✅ avenx check on one file reads ids from the rest of the project');
  },
);

// 10. Registry, catalogue and documented attribute set agree.
{
  assert.equal(AvenxErrorCodes.COMPILER_A11Y_IDREF_MISSING, 'AVX_W89');
  const diagnostic = getDiagnostic('AVX_W89');
  assert.ok(diagnostic && diagnostic.summary && diagnostic.causes.length > 0 && diagnostic.remedies.length > 0);
  assert.equal(diagnostic.category, 'accessibility');
  assert.deepEqual([...IDREF_ATTRIBUTES].sort(), [
    'aria-activedescendant',
    'aria-controls',
    'aria-describedby',
    'aria-details',
    'aria-errormessage',
    'aria-flowto',
    'aria-labelledby',
    'aria-owns',
    'for',
  ]);
  console.log('  ✅ AVX_W89 is registered, catalogued and explained');
}

console.log('✅ AVX_W89 dangling id reference tests passed!');
