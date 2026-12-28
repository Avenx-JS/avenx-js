/**
 * @file unmatchedNestedClass.test.js
 * @description AVX_W92 -- a scoped CSS selector that cannot match anything in its template.
 *
 * A rule nested in a named block is scoped to the element carrying `@css` for
 * that block. A simple `.badge` rule becomes `.avenx-<hash>.badge` (same host),
 * `& .badge` becomes `.avenx-<hash> .badge` (descendant), and pseudo-classes
 * and media queries are matched on their base selector. The check only reports
 * what it is certain cannot match: dynamic classes, deep/global selectors,
 * component tags, slots, events, script and malformed markup stay silent.
 */

import assert from 'assert';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { simpleNestedClasses } from '../../lib/compiler/style/unusedClass.js';

console.log('Testing AVX_W92 (unmatched scoped selector)...');

const STATIC = { staticRuntime: true };

/**
 * Processes a template and returns the output and the diagnostics reported.
 * @param {string} template - The template markup.
 * @param {object} blocks - Style block bodies by name.
 * @param {object} [options] - Options: `gate` for the component gate, `style` for the style config.
 * @returns {{html: string, codes: string[], diagnostics: object[]}} What was produced.
 */
function report(template, blocks, { gate = STATIC, style = {} } = {}) {
  const processor = new StyleProcessor(style, {});
  const html = processor.process(template, blocks, 'Card', '/tmp/card.component.css', [], gate);
  const diagnostics = processor.lastDiagnostics || [];
  return { html, codes: diagnostics.map((d) => d.code), diagnostics };
}

/**
 * Reports only the AVX_W92 findings of a template.
 * @param {string} template - The template markup.
 * @param {object} blocks - Style block bodies by name.
 * @param {object} [options] - See `report`.
 * @returns {object[]} The AVX_W92 diagnostics.
 */
function unmatched(template, blocks, options) {
  return report(template, blocks, options).diagnostics.filter((d) => d.code === 'AVX_W92');
}

/**
 * Returns the reported selectors.
 * @param {string} template - The template markup.
 * @param {object} blocks - Style block bodies by name.
 * @returns {string[]} Selector strings.
 */
function selectors(template, blocks) {
  return unmatched(template, blocks).map((d) => d.args[1]);
}

// --- dead selector and typo are reported with their line --------------------
{
  const blocks = { card: '.card__badge { color: red; }\n.carrd { border: 1px solid; }' };
  Object.defineProperty(blocks, '_sourceMapInfo', {
    value: { card: { startLine: 2, bodyStartLine: 3, sourceFile: '/tmp/card.component.css' } },
  });
  const missing = unmatched('<main><div @css card><h3>Title</h3></div></main>', blocks);
  assert.strictEqual(missing.length, 2, 'both the leftover class and the typo are reported');
  assert.strictEqual(missing[0].args[1], '.card__badge', 'the selector is named');
  assert.strictEqual(missing[0].args[2], 'card', 'the block is named');
  assert.strictEqual(missing[0].args[3], 'card.component.css', 'the stylesheet is named');
  assert.strictEqual(missing[0].args[4], '3', 'the selector line is reported');
  assert.strictEqual(missing[1].args[1], '.carrd');
  assert.strictEqual(missing[1].args[4], '4');
  assert.strictEqual(missing[0].severity, 'warning');
  assert.strictEqual(missing[0].offset, -1, 'the finding is in the stylesheet, so it has no template offset');
  console.log('  ✅ reports dead selectors and typos with selector and line');
}

// --- matching selectors are silent -----------------------------------------
{
  assert.deepStrictEqual(
    unmatched('<main><div @css card class="card__badge">x</div></main>', { card: '.card__badge {}' }),
    [],
    'a class on the host matches a simple nested rule',
  );
  assert.deepStrictEqual(
    unmatched('<main><div @css card><span class="badge">x</span></div></main>', {
      card: '& .badge { color: red; }',
    }),
    [],
    'a descendant selector matches a descendant class',
  );
  assert.deepStrictEqual(
    unmatched('<main><div @css card><h1>Title</h1></div></main>', { card: '& h1 { color: red; }' }),
    [],
    'an element selector matches a descendant element',
  );
  assert.deepStrictEqual(
    unmatched('<main><div @css card class="a b">x</div></main>', { card: '.a.b { color: red; }' }),
    [],
    'a compound selector is matched on its base classes',
  );
  assert.deepStrictEqual(
    unmatched('<main><div @css card class="a">x</div></main>', { card: '.a:hover { color: red; }' }),
    [],
    'a pseudo-class does not hide a matching base selector',
  );
  assert.deepStrictEqual(
    unmatched('<main><div @css card><span class="badge">x</span></div></main>', {
      card: '@media (max-width: 600px) { & .badge { color: red; } }',
    }),
    [],
    'a media query matches on the base selector',
  );
  console.log('  ✅ matching class, descendant, element, compound, pseudo and media selectors are silent');
}

// --- dead pseudo-classes, media and compound selectors are reported --------
{
  const blocks = {
    card: '.missing:hover {}\n.missing::before {}\n@media (max-width: 600px) { .dead-media { color: red; } }',
  };
  const found = selectors('<main><div @css card class="present">x</div></main>', blocks);
  assert.deepStrictEqual(found, ['.missing:hover', '.missing::before', '.dead-media']);
  console.log('  ✅ dead pseudo-classes, pseudo-elements and media selectors are reported');
}

// --- a child or sibling class does not satisfy a same-host class -----------
{
  const blocks = { card: '.badge { color: red; }' };
  assert.strictEqual(
    unmatched('<main><div @css card><span class="badge">x</span></div></main>', blocks).length,
    1,
    'a child with the class never matches the compound selector',
  );
  assert.strictEqual(
    unmatched('<main><p class="badge">y</p><div @css card>x</div></main>', blocks).length,
    1,
    'a sibling with the class never matches the compound selector',
  );
  assert.deepStrictEqual(
    unmatched('<main><div @css card class="x"></div><div @css card class="badge"></div></main>', blocks),
    [],
    'one target carrying the class is enough',
  );
  console.log('  ✅ host matching is exact, with multiple targets unioned');
}

// --- dynamic classes are exempt --------------------------------------------
{
  assert.deepStrictEqual(
    selectors('<main><div @css card :class="{ active: isOpen }">x</div></main>', {
      card: '.active { color: red; }',
    }),
    [],
    'an object literal dynamic class key is readable and counts as present',
  );
  assert.deepStrictEqual(
    unmatched('<main><div @css card :class="{ active: isOpen }">x</div></main>', {
      card: '.active { color: red; } .dead { color: blue; }',
    }).map((d) => d.args[1]),
    ['.dead'],
    'an unrelated dead selector is still reported beside a readable dynamic class',
  );
  const wildcardTemplates = [
    '<main><div @css card data-ax-class="badge">x</div></main>',
    '<main><div @css card :class="prefix + \'-badge\'">x</div></main>',
    '<main><div @css card class="{{ cls }}">x</div></main>',
    '<main><div @css card :class="[className]">x</div></main>',
  ];
  for (const template of wildcardTemplates) {
    assert.deepStrictEqual(
      unmatched(template, { card: '.badge { color: red; }' }),
      [],
      `unreadable dynamic class must stay silent: ${template}`,
    );
  }
  console.log('  ✅ dynamic classes are handled without false positives');
}

// --- :deep(), ::v-deep, :global() and global blocks are exempt -------------
{
  const blocks = {
    card: '& :deep(.missing) {}\n& ::v-deep(.missing) {}\n& :global(.missing) {}\n& ::v-deep .missing {}',
  };
  assert.deepStrictEqual(
    unmatched('<main><div @css card><span>x</span></div></main>', blocks),
    [],
    'deep and global selectors never report',
  );
  console.log('  ✅ :deep(), ::v-deep and :global() selectors are never reported');
}

// --- keyframes, custom properties and declarations are not selectors ------
{
  const blocks = {
    card: [
      '--local-color: red;',
      'color: var(--local-color);',
      '@keyframes spin { from { opacity: 0; } to { opacity: 1; } }',
      '& { animation: spin 1s infinite; }',
      '.dead-after-keyframes { color: blue; }',
    ].join('\n'),
  };
  assert.deepStrictEqual(
    unmatched('<main><div @css card>x</div></main>', blocks).map((d) => d.args[1]),
    ['.dead-after-keyframes'],
    'keyframe frames, custom properties and declarations are not reported',
  );
  console.log('  ✅ keyframes, custom properties and declarations are not swept in');
}

// --- preprocessed nested rules are checked after preprocessing -------------
{
  const compiled = '& {\n  color: red;\n}\n& .missing-pre {\n  color: blue;\n}';
  assert.deepStrictEqual(
    unmatched(
      '<main><div @css card>x</div></main>',
      { card: compiled },
      { style: { preprocessor: 'scss' } },
    ).map((d) => d.args[1]),
    ['& .missing-pre'],
    'a preprocessed nested selector is checked after preprocessing',
  );
  assert.deepStrictEqual(
    unmatched(
      '<main><div @css card><span class="present-pre">x</span></div></main>',
      { card: '& {\n  color: red;\n}\n& .present-pre {\n  color: blue;\n}' },
      { style: { preprocessor: 'scss' } },
    ),
    [],
    'a matching preprocessed nested selector is silent',
  );
  console.log('  ✅ preprocessed nested rules are checked after preprocessing');
}

// --- the gate and unanalysable templates stay silent -----------------------
{
  const blocks = { card: '.badge { color: red; }' };
  assert.deepStrictEqual(unmatched('<main><div @css card>x</div></main>', blocks, { gate: {} }), []);
  assert.deepStrictEqual(
    unmatched('<main><div @css card>x</div></main>', blocks, { gate: { staticRuntime: false } }),
    [],
  );

  const malformed = [
    '<main><div @css card class="x"><p>a<div>b</div></div></main>',
    '<main><div @css card class="x">a</span></div></main>',
    '<main><div @css card class="x">a</main>',
    '<main><div @css card class="x"><textarea><b></b></textarea></div></main>',
    '<main><div @css card>x</div><MyBadge /></main>',
    '<main><div @css card>x</div><my-badge /></main>',
    '<main><div @css card>x<slot></slot></div></main>',
    '<main><div @css card onclick="go()">x</div></main>',
    '<main><div @css card @click="go">x</div></main>',
    '<main><div @css card data-ax-class="badge">x</div></main>',
    '<main><div @css card class="x" class="y">x</div></main>',
    '<main><div @css card class="x"><@if on><p>a</p></@if></div></main>',
  ];
  const validBlocks = { card: '.badge { color: red; }' };
  for (const template of malformed) {
    assert.deepStrictEqual(
      unmatched(template, validBlocks),
      [],
      `unanalysable or dynamic template must be silent: ${template}`,
    );
  }
  assert.deepStrictEqual(
    unmatched('<main><div @css card class="ba&#100;ge">x</div></main>', blocks),
    [],
    'an entity-encoded class value is not read',
  );
  assert.deepStrictEqual(
    unmatched('<div @css card class="x">a</div>', blocks),
    [],
    'the root element can receive classes from a parent, so it is never reported',
  );
  console.log('  ✅ runtime code, malformed markup and entity-encoded classes stay silent');
}

// --- tag form, shared hashes and rendered output ---------------------------
{
  const blocks = { card: '.badge { color: red; }' };
  assert.strictEqual(
    unmatched('<main><div><@css card /><span>x</span></div></main>', blocks).length,
    1,
    'the tag form on a non-root host is checked',
  );
  assert.deepStrictEqual(
    unmatched('<main><div class="badge"><@css card /><span>x</span></div></main>', blocks),
    [],
    'the tag form on a host that carries the class is silent',
  );

  const sharedBlocks = { card: '.badge { color: red; }', panel: '.badge { color: red; }' };
  const shared = report('<main><div @css card class="badge">x</div><p @css panel>y</p></main>', sharedBlocks);
  assert.deepStrictEqual(
    shared.diagnostics.filter((d) => d.code === 'AVX_W92'),
    [],
    'blocks sharing a scoped class share their hosts',
  );

  const template = '<main><div @css card><span class="x">a</span></div></main>';
  const on = report(template, { card: '.badge { color: red; }' });
  const off = report(template, { card: '.badge { color: red; }' }, { gate: {} });
  assert.strictEqual(on.html, off.html, 'the template output is identical with and without the check');
  console.log('  ✅ tag form, shared hashes and unchanged output work');
}

// --- the legacy helper still reads only simple top-level classes -----------
{
  assert.deepStrictEqual(simpleNestedClasses(' .a { x: 1 } .b{} '), ['a', 'b']);
  assert.deepStrictEqual(
    simpleNestedClasses(':is(.a, h1, .b) { } .c, .d { } .e .f { } & .g { } .h:hover { } #i { }'),
    [],
    'the legacy helper only reads a whole simple class prelude',
  );
  assert.deepStrictEqual(simpleNestedClasses('/* .x { } */ .y { }'), ['y'], 'comments are not rules');
  assert.strictEqual(simpleNestedClasses('@media (x) { .b { } }'), null, 'an at-rule is unanalysable');
  console.log('  ✅ the legacy simple parser still behaves as documented');
}

console.log('✅ AVX_W92 tests passed!');
