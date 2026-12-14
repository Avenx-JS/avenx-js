import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveStyleDirectives, findStyleTarget } from '../../lib/compiler/style/directives.js';
import { getHash, mergeClassIntoTag, buildClassEdits } from '../../lib/compiler/style/classEmit.js';
import {
  unknownStyleBlockDiagnostic,
  unusedStyleBlocksDiagnostic,
  filterScopedRules,
} from '../../lib/compiler/style/report.js';
import { tokenizeMarkup, applyEdits } from '../../lib/core/utils/markupLexer.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';

test('style/directives: resolves attribute and tag directives and reports diagnostics', () => {
  const html = '<div @css card><p>hi</p><@css para /><@css orphan /></div>';
  const diagnostics = [];
  const uses = [];
  const { edits, tagRemovals, used } = resolveStyleDirectives(html, {
    componentName: 'Demo',
    onDiagnostic: (diag) => diagnostics.push(diag),
    onBlockUse: (blockName, directiveToken, targetToken) => {
      uses.push({ blockName, directive: directiveToken.name, target: targetToken.name });
    },
  });

  assert.equal(diagnostics.length, 0);
  assert.deepEqual(uses, [
    { blockName: 'card', directive: 'div', target: 'div' },
    { blockName: 'para', directive: '@css', target: 'p' },
    { blockName: 'orphan', directive: '@css', target: 'p' },
  ]);
  assert.deepEqual([...used], ['card', 'para', 'orphan']);
  assert.equal(edits.length, 2);
  assert.equal(tagRemovals.size, 1);
});

test('style/directives: reports AVX_W50 when <@css /> has no target element', () => {
  const html = '<@css orphan /><div><p>after</p></div>';
  const diagnostics = [];
  const uses = [];
  const { used } = resolveStyleDirectives(html, {
    componentName: 'Demo',
    onDiagnostic: (diag) => diagnostics.push(diag),
    onBlockUse: (blockName) => uses.push(blockName),
  });

  assert.deepEqual(uses, []);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].code, AvenxErrorCodes.COMPILER_STYLE_DIRECTIVE_NO_TARGET);
  assert.equal(diagnostics[0].severity, 'warning');
  assert.deepEqual(diagnostics[0].args, ['Demo', 'orphan']);
  assert.equal(used.has('orphan'), true);
});

test('style/directives: reports AVX_W50 when text interrupts <@css /> target', () => {
  const html = '<div>hello <@css nope /></div>';
  const diagnostics = [];
  resolveStyleDirectives(html, {
    componentName: 'Demo',
    onDiagnostic: (diag) => diagnostics.push(diag),
    onBlockUse: () => {},
  });

  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].code, AvenxErrorCodes.COMPILER_STYLE_DIRECTIVE_NO_TARGET);
});

test('style/directives: reports AVX_C24 for malformed @css attribute and <@css> tags', () => {
  const html = '<div @css="card" @css></div><@css></@css><@css />';
  const diagnostics = [];
  resolveStyleDirectives(html, {
    componentName: 'Demo',
    onDiagnostic: (diag) => diagnostics.push(diag),
    onBlockUse: () => {},
  });

  assert.equal(diagnostics.length, 4);
  for (const diag of diagnostics) {
    assert.equal(diag.code, AvenxErrorCodes.COMPILER_INVALID_STYLE_DIRECTIVE);
    assert.equal(diag.severity, 'error');
  }
});

test('style/directives: findStyleTarget skips whitespace and other <@css /> tags', () => {
  const html = '<div>  <@css first /> <@css second /></div>';
  const tokens = tokenizeMarkup(html);
  const secondIndex = tokens.findIndex(
    (t) => t.type === 'open' && t.name === '@css' && html.slice(t.start, t.end).includes('second'),
  );
  const target = findStyleTarget(tokens, secondIndex, new Map(), html);
  assert.ok(target);
  assert.equal(target.name, 'div');
});

test('style/classEmit: getHash and mergeClassIntoTag', () => {
  const hash = getHash('color: red;', 'Card');
  assert.match(hash, /^avenx-[0-9a-f]{8}$/);
  assert.equal(getHash('color: red;', 'Card'), hash);

  assert.equal(mergeClassIntoTag('<div id="x"', hash), `<div id="x" class="${hash}"`);
  assert.equal(mergeClassIntoTag('<div class="box"', hash), `<div class="${hash} box"`);
  assert.equal(mergeClassIntoTag("<div class='box'", hash), `<div class='${hash} box'`);
  assert.equal(mergeClassIntoTag(`<div class="${hash} box"`, hash), `<div class="${hash} box"`);
  assert.equal(mergeClassIntoTag('<img src="a" /', hash), `<img src="a" class="${hash}" /`);
});

test('style/classEmit: buildClassEdits removes directives and merges hashes cleanly', () => {
  const html = '<div @css card class="box">hi</div>';
  const diagnostics = [];
  const { edits, tagRemovals } = resolveStyleDirectives(html, {
    componentName: 'Demo',
    onDiagnostic: (diag) => diagnostics.push(diag),
    onBlockUse: () => {},
  });
  assert.equal(diagnostics.length, 0);

  const [token] = [...tagRemovals.keys()];
  edits.push(
    ...buildClassEdits(html, token, {
      removals: tagRemovals.get(token),
      hashes: ['avenx-11111111', 'avenx-22222222', 'avenx-11111111'],
    }),
  );
  assert.equal(applyEdits(html, edits), '<div class="avenx-11111111 avenx-22222222 box">hi</div>');
});

test('style/report: builds AVX_W49, AVX_W55, and filters scoped rules', () => {
  const w49 = unknownStyleBlockDiagnostic('Card', 'missing', '/a/card.css', { start: 12 }, '<div @css missing>');
  assert.equal(w49.code, AvenxErrorCodes.COMPILER_UNKNOWN_STYLE_BLOCK);
  assert.deepEqual(w49.args, ['Card', 'missing', ' (card.css)']);
  assert.equal(w49.offset, 12);

  const blocks = { usedBlock: 'a{}', unusedA: 'b{}', unusedB: 'c{}', _sourceMapInfo: {} };
  const w55 = unusedStyleBlocksDiagnostic(blocks, new Set(['usedBlock']), 'Card', '/a/card.css');
  assert.equal(w55.code, AvenxErrorCodes.COMPILER_UNUSED_STYLE_BLOCK);
  assert.deepEqual(w55.args, ['Card', '"unusedA", "unusedB"', 'card.css']);
  assert.equal(w55.offset, -1);

  assert.equal(
    unusedStyleBlocksDiagnostic({ usedBlock: 'a{}', _meta: {} }, new Set(['usedBlock']), 'Card', '/a/card.css'),
    null,
  );

  const filtered = filterScopedRules('.ph_1 { color: red; }\n.other { color: blue; }', 'ph_1');
  assert.equal(filtered, '& { color: red; }');
});
