/**
 * @file unmatchedNestedClass.test.js
 * @description AVX_W92 -- a simple nested class rule that no element can match.
 *
 * A top-level rule nested in a named block compiles to `.avenx-<hash>` followed
 * by its selector, so `.badge { }` in block `card` becomes `.avenx-<hash>.badge`.
 * That is a compound selector on the element carrying `@css card`, not a
 * descendant rule: it applies only when that same element also has the class
 * `badge`. When no element carrying the block has the class, the rule is dead.
 *
 * The check is deliberately narrow. It reports only a rule whose whole selector
 * is one class name, in a used block of a plain stylesheet, in a template that
 * is static, and only when every target is a plain element that can be read.
 * It never reports the root element, which can receive classes from a parent.
 */

import assert from 'assert';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { simpleNestedClasses } from '../../lib/compiler/style/unusedClass.js';

console.log('Testing AVX_W92 (unmatched nested class)...');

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

// --- the same target, with and without the class -------------------------
{
  const blocks = { card: '.card__badge { color: red; }' };
  const missing = unmatched('<main><div @css card><span>x</span></div></main>', blocks);
  assert.strictEqual(missing.length, 1, 'the rule is dead when the target lacks the class');
  assert.strictEqual(missing[0].args[1], 'card__badge', 'the class is named');
  assert.strictEqual(missing[0].args[2], 'card', 'the block is named');
  assert.strictEqual(missing[0].severity, 'warning');
  assert.strictEqual(missing[0].offset, -1, 'the finding is in the stylesheet, so it has no template offset');

  assert.deepStrictEqual(
    unmatched('<main><div @css card class="card__badge">x</div></main>', blocks),
    [],
    'the same target carrying the class is silent',
  );
  console.log('  ✅ reports a missing class on the same target, silent when it is present');
}

// --- a sibling or child with the class does not count --------------------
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
  console.log('  ✅ a class on a child or sibling does not count as a match');
}

// --- several targets: any match silences the rule ------------------------
{
  const blocks = { card: '.badge { color: red; }' };
  assert.deepStrictEqual(
    unmatched('<main><div @css card class="x"></div><div @css card class="badge"></div></main>', blocks),
    [],
    'one target carrying the class is enough',
  );
  const both = unmatched('<main><div @css card class="x"></div><div @css card class="y"></div></main>', blocks);
  assert.strictEqual(both.length, 1, 'no target carries the class, so the rule is reported once');
  console.log('  ✅ with several targets, any match silences the rule');
}

// --- a top-level named `.carrd` block is AVX_W55, not AVX_W92 -------------
{
  const { codes } = report('<main><div class="x">a</div></main>', {
    '.carrd': '.badge { color: red; }',
  });
  assert.deepStrictEqual(codes, ['AVX_W55'], 'a block named ".carrd" is unused and reported as AVX_W55 only');
  console.log('  ✅ a top-level .carrd block is reported as AVX_W55 only');
}

// --- the root element is never decidable (parent class passthrough) ------
{
  assert.deepStrictEqual(
    unmatched('<div @css card class="x">a</div>', { card: '.badge { color: red; }' }),
    [],
    'the root element can receive classes from a parent component, so it is never reported',
  );
  console.log('  ✅ the root element is never reported');
}

// --- selectors that are not one plain class are exempt -------------------
{
  const exempt = [
    ':is(.a, h1, .b)',
    '.a, .b',
    '.a .b',
    '.a > .b',
    '& .b',
    '&.b',
    '.a:hover',
    '.a::before',
    '.a[data-x]',
    ':deep(.a)',
    '.a.b',
    'h1',
    '#id',
    '*',
    '.a\\:b',
  ];
  for (const selector of exempt) {
    assert.deepStrictEqual(
      unmatched('<main><div @css card class="x">a</div></main>', { card: `${selector} { color: red; }` }),
      [],
      `"${selector}" is not one simple class and must not be reported`,
    );
  }
  assert.deepStrictEqual(
    unmatched('<main><div @css card class="x">a</div></main>', { card: '& { .badge { color: red; } }' }),
    [],
    'a rule nested two levels deep is not a top-level rule and is not reported',
  );
  console.log('  ✅ every exempt selector form is silent');
}

// --- the parser reads only top-level simple class rules ------------------
{
  assert.deepStrictEqual(simpleNestedClasses(' .a { x: 1 } .b{} '), ['a', 'b']);
  assert.deepStrictEqual(
    simpleNestedClasses(':is(.a, h1, .b) { } .c, .d { } .e .f { } & .g { } .h:hover { } #i { }'),
    [],
    'the exempt selectors contribute no name',
  );
  assert.deepStrictEqual(simpleNestedClasses('/* .x { } */ .y { }'), ['y'], 'comments are not rules');
  assert.deepStrictEqual(simpleNestedClasses('color: red; .z { }'), ['z'], 'a declaration is not a prelude');
  assert.strictEqual(simpleNestedClasses('@media (x) { .b { } }'), null, 'an at-rule is unanalysable');
  assert.strictEqual(simpleNestedClasses('content: "x"; .b { }'), null, 'a string is unanalysable');
  assert.strictEqual(simpleNestedClasses('.a\\:b { }'), null, 'an escape is unanalysable');
  assert.strictEqual(simpleNestedClasses('.b { color: red;'), null, 'unbalanced braces are unanalysable');
  assert.strictEqual(simpleNestedClasses('} .b { }'), null, 'a stray closing brace is unanalysable');
  console.log('  ✅ the parser reads only top-level simple class rules');
}

// --- a block that cannot be analysed is silent ---------------------------
{
  assert.deepStrictEqual(
    unmatched('<main><div @css card class="x">a</div></main>', { card: '@media (x) { .badge { } }' }),
    [],
    'an at-rule block is not analysed',
  );
  console.log('  ✅ an unanalysable block is not reported');
}

// --- the static gate: anything that can change classes at runtime --------
{
  const blocks = { card: '.badge { color: red; }' };
  assert.deepStrictEqual(
    unmatched('<main><div @css card>x</div></main>', blocks, { gate: {} }),
    [],
    'without the component gate (script, actions or imports present) nothing is reported',
  );
  assert.deepStrictEqual(
    unmatched('<main><div @css card>x</div></main>', blocks, { gate: { staticRuntime: false } }),
    [],
    'a component with script, actions or imports is not checked',
  );

  const dynamic = [
    '<main><div @css card :class="{ badge: on }">x</div></main>',
    '<main><div @css card @click="go">x</div></main>',
    '<main><div @css card data-ax-class="badge">x</div></main>',
    '<main><div @css card class="{{ cls }}">x</div></main>',
    '<main><div @css card class="x" class="y">x</div></main>',
    '<main><div @css card class="x"><@if on><p>a</p></@if></div></main>',
    '<main><div @css card>x</div><MyBadge /></main>',
    '<main><div @css card>x</div><my-badge /></main>',
    '<main><div @css card>x<slot></slot></div></main>',
    '<main><div @css card class="x"><p :class="on">a</p></div></main>',
  ];
  for (const template of dynamic) {
    assert.deepStrictEqual(unmatched(template, blocks), [], `dynamic template must be silent: ${template}`);
  }
  assert.strictEqual(
    unmatched('<main><div @css card class="x"><p class="y">{{ z }}</p></div></main>', blocks).length,
    1,
    'interpolated text cannot change classes, so the rule is still reported',
  );
  console.log('  ✅ silent without the component gate and for dynamic, component or slot templates');
}

// --- a non-plain stylesheet is not checked -------------------------------
{
  assert.deepStrictEqual(
    unmatched(
      '<main><div @css card>x</div></main>',
      { card: '.badge { color: red; }' },
      {
        style: { preprocessor: 'scss' },
      },
    ),
    [],
    'preprocessed CSS is not checked',
  );
  console.log('  ✅ a preprocessed stylesheet is not checked');
}

// --- the tag form targets the host element, and is checked the same way --
{
  const blocks = { card: '.badge { color: red; }' };
  assert.strictEqual(
    unmatched('<main><div><@css card /><span>x</span></div></main>', blocks).length,
    1,
    'the tag form on a non-root host is reported when the host lacks the class',
  );
  assert.deepStrictEqual(
    unmatched('<main><div class="badge"><@css card /><span>x</span></div></main>', blocks),
    [],
    'the tag form on a host that carries the class is silent',
  );
  console.log('  ✅ the tag form is checked on its host element');
}

// --- an entity-encoded class is not read: the browser decodes it ---------
{
  assert.deepStrictEqual(
    unmatched('<main><div @css card class="ba&#100;ge">x</div></main>', { card: '.badge { color: red; }' }),
    [],
    'class="ba&#100;ge" is the class badge in the browser, so it must not be reported',
  );
  console.log('  ✅ an entity-encoded class value is not read');
}

// --- blocks with identical bodies share one scoped class, so one host set ---
{
  const blocks = { card: '.badge { color: red; }', panel: '.badge { color: red; }' };
  const shared = report('<main><div @css card class="badge">x</div><p @css panel>y</p></main>', blocks);
  const classes = [...shared.html.matchAll(/class="(avenx-[0-9a-f]+)/g)].map((m) => m[1]);
  assert.strictEqual(new Set(classes).size, 1, 'premise: both blocks emit the same scoped class');
  assert.deepStrictEqual(
    shared.diagnostics.filter((d) => d.code === 'AVX_W92'),
    [],
    'the panel rule matches the card host that carries the class, so it is live',
  );
  assert.strictEqual(
    unmatched('<main><div @css card>x</div><p @css panel>y</p></main>', blocks).length,
    1,
    'with no host carrying the class, the shared rule is reported once, not once per block',
  );
  console.log('  ✅ blocks sharing a scoped class share their hosts');
}

// --- an inline event handler can change classes, so nothing is decided ---
{
  const blocks = { card: '.badge { color: red; }' };
  assert.deepStrictEqual(
    unmatched('<main><div @css card onclick="go()">x</div></main>', blocks),
    [],
    'an inline handler on the target is a runtime path to its classes',
  );
  assert.deepStrictEqual(
    unmatched('<main><div @css card class="x">x</div><button onclick="go()">b</button></main>', blocks),
    [],
    'an inline handler anywhere in the template makes it non-static',
  );
  console.log('  ✅ inline event handlers make the template non-static');
}

// --- a structure the lexer cannot close cleanly is not analysed ----------
{
  const blocks = { card: '.badge { color: red; }' };
  assert.strictEqual(
    unmatched('<main><div @css card class="x">a</div></main>', blocks).length,
    1,
    'control: a well-formed template with the same target is reported',
  );
  const malformed = [
    '<main><div @css card class="x"><p>a<div>b</div></div></main>', // a browser closes <p> before <div>
    '<main><ul><li>a<li>b</ul><div @css card class="x">z</div></main>', // implicitly closed <li>
    '<main><div @css card class="x">a</span></div></main>', // stray close tag
    '<main><div @css card class="x">a</main>', // unclosed <div>
    '<main><div @css card class="x"><textarea><b></b></textarea></div></main>', // raw text element
  ];
  for (const template of malformed) {
    assert.deepStrictEqual(unmatched(template, blocks), [], `malformed structure must not be analysed: ${template}`);
  }
  console.log('  ✅ malformed or implicitly closed structure is not analysed');
}

// --- the check never changes the rendered template -----------------------
{
  const template = '<main><div @css card><span class="x">a</span></div></main>';
  const blocks = { card: '.badge { color: red; }' };
  const on = report(template, blocks);
  const off = report(template, blocks, { gate: {} });
  assert.strictEqual(on.html, off.html, 'the template output is identical with and without the check');
  assert.strictEqual(on.codes.length, 1, 'the check did report');
  console.log('  ✅ the rendered template is unchanged');
}

console.log('✅ AVX_W92 tests passed!');
