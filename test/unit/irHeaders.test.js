import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertHeaderNotTruncated,
  findTopLevelWord,
  hasInterpolation,
  parseEventName,
  parseForHeader,
  splitInterpolations,
  splitListAndKey,
  unwrapDirectiveValue,
} from '../../lib/compiler/ir/headers.js';
import * as build from '../../lib/compiler/ir/build.js';
import { IRRefusal, RefusalReason } from '../../lib/compiler/ir/nodes.js';

test('ir/build re-exports the header parsers its importers use', () => {
  assert.equal(build.parseForHeader, parseForHeader);
  assert.equal(build.splitInterpolations, splitInterpolations);
});

test('hasInterpolation only accepts strings containing {{', () => {
  assert.equal(hasInterpolation('a {{ b }}'), true);
  assert.equal(hasInterpolation('plain'), false);
  assert.equal(hasInterpolation(null), false);
  assert.equal(hasInterpolation(undefined), false);
});

test('splitInterpolations keeps literal and expression segments in order', () => {
  assert.deepEqual(splitInterpolations('Hi {{ name }}!'), [
    { expr: null, raw: false, value: 'Hi ' },
    { expr: 'name', raw: false, value: '' },
    { expr: null, raw: false, value: '!' },
  ]);
  assert.deepEqual(splitInterpolations('{{{ html }}}'), [{ expr: 'html', raw: true, value: '' }]);
  assert.deepEqual(splitInterpolations('{{a}}{{b}}'), [
    { expr: 'a', raw: false, value: '' },
    { expr: 'b', raw: false, value: '' },
  ]);
  assert.deepEqual(splitInterpolations('no braces'), [{ expr: null, raw: false, value: 'no braces' }]);
  assert.deepEqual(splitInterpolations(''), []);
});

test('findTopLevelWord finds a whitespace-delimited keyword outside brackets and quotes', () => {
  assert.equal(findTopLevelWord('item in items', 'in'), 5);
  assert.equal(findTopLevelWord('k in Object.keys(map)', 'in'), 2);
  // `in` as part of another identifier is not the keyword.
  assert.equal(findTopLevelWord('index in items', 'in'), 6);
  assert.equal(findTopLevelWord('inner', 'in'), -1);
  // Inside a call, an array, an object or a string it is not top level.
  assert.equal(findTopLevelWord('f(a in b)', 'in'), -1);
  assert.equal(findTopLevelWord('[a in b]', 'in'), -1);
  assert.equal(findTopLevelWord('{ a in b }', 'in'), -1);
  assert.equal(findTopLevelWord('"a in b"', 'in'), -1);
  assert.equal(findTopLevelWord("'a \\' in b'", 'in'), -1);
  assert.equal(findTopLevelWord('`a in b`', 'in'), -1);
  // The first top-level occurrence wins; a later bracketed one is skipped.
  assert.equal(findTopLevelWord('x in xs.filter((y) => y in set)', 'in'), 2);
});

test('findTopLevelWord ignores a ">" comparison that sits inside brackets', () => {
  // The bracketed-comparison rule: `a.n > 1` inside a call does not disturb
  // the scan for the loop keyword, so the header reads whole.
  const header = 'x in xs.filter((a) => a.n > 1)';
  assert.equal(findTopLevelWord(header, 'in'), 2);
  assert.deepEqual(parseForHeader(header), {
    item: 'x',
    destructure: null,
    list: 'xs.filter((a) => a.n > 1)',
    key: null,
  });
});

test('splitListAndKey strips a trailing key clause in either quote style', () => {
  assert.deepEqual(splitListAndKey(' items key="item.id"'), { list: 'items', key: 'item.id' });
  assert.deepEqual(splitListAndKey(" items key='item.id' "), { list: 'items', key: 'item.id' });
  assert.deepEqual(splitListAndKey(' items key = "item.id"'), { list: 'items', key: 'item.id' });
  assert.deepEqual(splitListAndKey(' items '), { list: 'items', key: null });
  assert.deepEqual(splitListAndKey(' items key=""'), { list: 'items', key: null });
  // A key clause that is not last is not a key clause.
  assert.deepEqual(splitListAndKey(' items key="a" extra'), { list: 'items key="a" extra', key: null });
});

test('parseForHeader reads the header and attribute spellings', () => {
  assert.deepEqual(parseForHeader('item in items'), { item: 'item', destructure: null, list: 'items', key: null });
  assert.deepEqual(parseForHeader('  row in rows key="row.id"  '), {
    item: 'row',
    destructure: null,
    list: 'rows',
    key: 'row.id',
  });
  assert.deepEqual(parseForHeader('[k, v] in Object.entries(map)'), {
    item: null,
    destructure: ['k', 'v'],
    list: 'Object.entries(map)',
    key: null,
  });
  assert.deepEqual(parseForHeader('[only] in pairs'), { item: null, destructure: ['only'], list: 'pairs', key: null });
  assert.deepEqual(parseForHeader('item="user" in="users" key="user.id"'), {
    item: 'user',
    destructure: null,
    list: 'users',
    key: 'user.id',
  });
  assert.deepEqual(parseForHeader("item='u' in='us'"), { item: 'u', destructure: null, list: 'us', key: null });
});

test('parseForHeader refuses malformed headers with the existing messages', () => {
  const refuses = (header, detail) => {
    assert.throws(
      () => parseForHeader(header),
      (error) => error instanceof IRRefusal && error.reason === RefusalReason.MALFORMED && error.detail === detail,
    );
  };
  refuses('items', '<@for items> has no "in" clause');
  refuses('', '<@for > has no "in" clause');
  refuses(undefined, '<@for > has no "in" clause');
  refuses('item in ', '<@for item in> iterates nothing');
  refuses('item in key="x"', '<@for item in key="x"> iterates nothing');
  refuses('a.b in items', '<@for a.b in items> does not bind a name');
  refuses('[a, b, c] in items', '<@for [a, b, c] in items> does not bind a name');
  refuses('item="a.b" in="items"', '<@for item="a.b" in="items"> does not bind a name');
});

test('parseEventName splits the event from its modifiers', () => {
  assert.deepEqual(parseEventName('@click'), { event: 'click', modifiers: [] });
  assert.deepEqual(parseEventName('@keydown.enter.prevent'), { event: 'keydown', modifiers: ['enter', 'prevent'] });
});

test('unwrapDirectiveValue strips one whole interpolation and nothing else', () => {
  assert.equal(unwrapDirectiveValue('isOpen'), 'isOpen');
  assert.equal(
    unwrapDirectiveValue("{{ { fontWeight: bold ? '700' : '400' } }}"),
    "{ fontWeight: bold ? '700' : '400' }",
  );
  assert.equal(unwrapDirectiveValue('a {{ b }}'), 'a {{ b }}');
});

test('assertHeaderNotTruncated accepts intact headers', () => {
  const node = (children) => ({ tagName: '@if', children });
  assert.doesNotThrow(() => assertHeaderNotTruncated(node([]), 'ok'));
  assert.doesNotThrow(() => assertHeaderNotTruncated({ tagName: '@if' }, 'ok'));
  assert.doesNotThrow(() => assertHeaderNotTruncated(node([{ type: 'element', tagName: 'p' }]), 'ok'));
  assert.doesNotThrow(() => assertHeaderNotTruncated(node([{ type: 'text', content: ' plain text ' }]), 'ok'));
  assert.doesNotThrow(() => assertHeaderNotTruncated(node([{ type: 'text', content: '   >' }]), 'ok'));
  assert.doesNotThrow(() => assertHeaderNotTruncated(node([{ type: 'text', content: 'a <b> c' }]), 'ok'));
});

test('assertHeaderNotTruncated refuses a header cut at a comparison', () => {
  assert.throws(
    () => assertHeaderNotTruncated({ tagName: '@if', children: [{ type: 'text', content: ' 3>yes' }] }, 'count'),
    (error) =>
      error instanceof IRRefusal &&
      error.reason === RefusalReason.MALFORMED &&
      error.detail ===
        '<@if count> was cut at a ">" -- write it as <@if (count > 3)> so the comparison is inside brackets',
  );
});

test('buildTemplateIR reports the <@if count > 3> truncation unchanged', () => {
  const { ir, refusal } = build.buildTemplateIR('<div><@if count > 3><p>many</p></@if></div>');
  assert.equal(ir, null);
  assert.deepEqual(refusal, {
    reason: RefusalReason.MALFORMED,
    detail: '<@if count> was cut at a ">" -- write it as <@if (count > 3)> so the comparison is inside brackets',
  });

  const elseif = build.buildTemplateIR('<@if a><p>a</p></@if><@elseif n > 3><p>b</p></@elseif>');
  assert.equal(elseif.ir, null);
  assert.equal(
    elseif.refusal.detail,
    '<@elseif n> was cut at a ">" -- write it as <@elseif (n > 3)> so the comparison is inside brackets',
  );

  const bracketed = build.buildTemplateIR('<div><@if (count > 3)><p>many</p></@if></div>');
  assert.equal(bracketed.refusal, null);
  assert.equal(bracketed.ir.children[0].children[0].branches[0].test, '(count > 3)');
});
