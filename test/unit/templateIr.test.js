/**
 * @file templateIr.test.js
 * @description The template IR builder: what it represents, and what it refuses.
 *
 * These tests exist to pin the property the IR was introduced for -- that a
 * construct's meaning is recorded once, at the front of the compiler, rather
 * than encoded into markup and rediscovered later. A test that asserts
 * `<@for>` produces a ForNode with a list expression and a binding name is
 * asserting exactly that.
 */
import assert from 'assert';
import { buildTemplateIR, parseForHeader } from '../../lib/compiler/ir/build.js';
import { IRKind, RefusalReason, walkIR } from '../../lib/compiler/ir/nodes.js';

/**
 * Builds IR and fails the test with the refusal if there was one.
 * @param {string} template - The template source.
 * @returns {object} The root fragment.
 */
function ir(template) {
  const built = buildTemplateIR(template, {});
  assert.strictEqual(built.refusal, null, `unexpected refusal: ${JSON.stringify(built.refusal)}`);
  return built.ir;
}

/**
 * Builds IR expecting a refusal.
 * @param {string} template - The template source.
 * @returns {{reason: string, detail: string}} The refusal.
 */
function refusal(template) {
  const built = buildTemplateIR(template, {});
  assert.ok(built.refusal, 'expected a refusal');
  assert.strictEqual(built.ir, null, 'a refused template must not also produce IR');
  return built.refusal;
}

/**
 * Finds the first node of a kind anywhere in a tree.
 * @param {object} root - The root node.
 * @param {string} kind - An {@link IRKind}.
 * @returns {object|null} The node.
 */
function find(root, kind) {
  let found = null;
  walkIR(root, (node) => {
    if (!found && node.kind === kind) found = node;
  });
  return found;
}

function testTextAndInterpolation() {
  console.log('🧪 text and interpolation');
  const root = ir('<p>Hello {{ name }}, you have {{{ badge }}}!</p>');
  const p = root.children[0];
  assert.strictEqual(p.kind, IRKind.ELEMENT);
  assert.deepStrictEqual(
    p.children.map((c) => c.kind),
    [IRKind.TEXT, IRKind.INTERPOLATION, IRKind.TEXT, IRKind.INTERPOLATION, IRKind.TEXT],
  );
  assert.strictEqual(p.children[1].expr, 'name');
  assert.strictEqual(p.children[1].raw, false);
  assert.strictEqual(p.children[3].raw, true, 'triple braces are raw');
  console.log('  ✅ interpolations become nodes, not markers in a string');
}

function testAttributeBindings() {
  console.log('🧪 attribute bindings');
  const root = ir('<a href="/u/{{ id }}" title="{{ label }}" disabled="{{ off }}" class="s">x</a>');
  const a = root.children[0];
  assert.deepStrictEqual(a.attrs, { class: 's' }, 'static attributes stay static');

  const byName = Object.fromEntries(a.bindings.map((b) => [b.name, b]));
  assert.strictEqual(byName.title.type, 'attr', 'a whole-value expression keeps its type');
  assert.strictEqual(byName.disabled.type, 'bool', 'a boolean attribute is recognised');
  assert.strictEqual(byName.href.type, 'attrParts', 'a mixed value becomes parts');
  assert.deepStrictEqual(byName.href.parts, ['/u/', { expr: 'id' }]);
  console.log('  ✅ attribute forms are distinguished at build time');
}

function testEvents() {
  console.log('🧪 events and modifiers');
  const root = ir('<button @click.prevent.stop="save()" @keydown="k()">go</button>');
  const button = root.children[0];
  assert.strictEqual(button.events.length, 2);
  const click = button.events.find((e) => e.event === 'click');
  assert.deepStrictEqual(click.modifiers, ['prevent', 'stop']);
  assert.strictEqual(click.expr, 'save()');
  console.log('  ✅ handler and modifiers are parsed, not re-encoded as JSON in an attribute');
}

function testConditional() {
  console.log('🧪 <@if> / <@elseif> / <@else>');
  const root = ir('<div><@if a><b>A</b><@elseif b><i>B</i><@else><u>C</u></@if><p>after</p></div>');
  const div = root.children[0];
  const branchNode = div.children.find((c) => c.kind === IRKind.IF);
  assert.ok(branchNode, 'the chain is one node');
  assert.deepStrictEqual(
    branchNode.branches.map((b) => b.test),
    ['a', 'b', null],
    'branches are ordered and <@else> has no test',
  );
  assert.strictEqual(branchNode.branches[0].body.kind, IRKind.FRAGMENT);

  const after = div.children[div.children.length - 1];
  assert.strictEqual(after.tag, 'p', '</@if> ends the chain, so siblings stay siblings');
  console.log('  ✅ a chain is one ordered node, not a three-deep nest');
}

function testConditionalNesting() {
  console.log('🧪 nested control flow');
  const root = ir('<@if a><@for x in xs><@if (x > 1)><b>{{ x }}</b></@if></@for></@if>');
  const outer = root.children[0];
  assert.strictEqual(outer.kind, IRKind.IF);
  const loop = find(outer, IRKind.FOR);
  assert.ok(loop, 'a loop inside a branch is represented');
  const inner = find(loop.body, IRKind.IF);
  assert.ok(inner, 'a branch inside a loop body is represented');
  assert.strictEqual(inner.branches[0].test, '(x > 1)');
  console.log('  ✅ control flow nests arbitrarily');
}

function testIteration() {
  console.log('🧪 <@for>');
  const root = ir('<ul><@for row in rows key="row.id"><li>{{ row.n }}</li><@empty><li>none</li></@for></ul>');
  const loop = find(root, IRKind.FOR);
  assert.strictEqual(loop.list, 'rows');
  assert.strictEqual(loop.item, 'row');
  assert.strictEqual(loop.destructure, null);
  assert.strictEqual(loop.key, 'row.id');
  assert.strictEqual(loop.body.kind, IRKind.FRAGMENT);
  assert.ok(loop.empty, 'the <@empty> block is its own fragment');
  console.log('  ✅ a loop records its list, binding and key');
}

function testIterationDestructuring() {
  console.log('🧪 <@for> destructuring an element');
  // `[a, b] in pairs` destructures each *element*, which is an array. It does
  // not mean `(item, index)`, and preserving that is why the IR keeps the two
  // forms apart instead of normalising them.
  const loop = find(ir('<@for [name, count] in pairs><p>{{ name }}</p></@for>'), IRKind.FOR);
  assert.strictEqual(loop.item, null);
  assert.deepStrictEqual(loop.destructure, ['name', 'count']);

  const plain = find(ir('<@for row in rows><p>{{ row }}</p></@for>'), IRKind.FOR);
  assert.strictEqual(plain.item, 'row');
  assert.strictEqual(plain.destructure, null);
  console.log('  ✅ the two binding forms stay distinct');
}

function testIterationHeaderWithComparison() {
  console.log('🧪 <@for> over an expression containing ">"');
  // The defect this whole layer was introduced to remove: the old rewrite
  // truncated the list expression at the first `>` and reported the remainder
  // as a malformed template expression.
  const loop = find(ir('<@for r in rows.filter(x => x.score > 90) key="r.id"><li>{{ r.n }}</li></@for>'), IRKind.FOR);
  assert.strictEqual(loop.list, 'rows.filter(x => x.score > 90)', 'the whole expression survives');
  assert.strictEqual(loop.key, 'r.id');
  console.log('  ✅ a comparison inside the list expression no longer ends the tag');
}

function testForHeaderParsing() {
  console.log('🧪 <@for> header parsing in isolation');
  assert.deepStrictEqual(parseForHeader('a in b'), { item: 'a', destructure: null, list: 'b', key: null });
  assert.deepStrictEqual(parseForHeader('[a, i] in b key="a.id"'), {
    item: null,
    destructure: ['a', 'i'],
    list: 'b',
    key: 'a.id',
  });
  // `in` inside a call is not the loop's `in`.
  assert.strictEqual(parseForHeader('k in Object.keys(m)').list, 'Object.keys(m)');
  assert.throws(() => parseForHeader('rows'), /no "in" clause/);
  assert.throws(() => parseForHeader('a.b in rows'), /does not bind a name/);
  console.log('  ✅ headers parse structurally rather than by shape matching');
}

function testAmbiguousConditionalHeader() {
  console.log('🧪 an ambiguous <@if> header is refused, not guessed');
  const r = refusal('<div><@if count > 3><b>many</b></@if></div>');
  assert.strictEqual(r.reason, RefusalReason.MALFORMED);
  assert.match(r.detail, /was cut at a ">"/);
  assert.match(r.detail, /\(count > 3\)/, 'the message shows the form that works');
  console.log('  ✅ the compiler refuses rather than testing the wrong condition');
}

function testComponentsAndSlots() {
  console.log('🧪 components and slots');
  const root = ir('<Card :title="h" flat="1"><slot name="body"><p>empty</p></slot></Card>');
  const card = root.children[0];
  assert.strictEqual(card.kind, IRKind.COMPONENT);
  assert.strictEqual(card.name, 'Card');
  const props = Object.fromEntries(card.props.map((p) => [p.name, p]));
  assert.strictEqual(props.title.kind, 'bound');
  assert.strictEqual(props.flat.kind, 'static');

  const outlet = find(card, IRKind.SLOT);
  assert.strictEqual(outlet.name, 'body');
  assert.ok(outlet.fallback, 'slot fallback content is its own fragment');
  console.log('  ✅ composition is modelled, not flattened into markup');
}

function testRefusals() {
  console.log('🧪 unmodelled constructs are refused by name');
  const cases = [
    ['<div data-ax-router-view="true">y</div>', RefusalReason.ROUTER_VIEW],
    ['<@else><p>x</p></@else>', RefusalReason.MALFORMED],
    ['<@empty><p>x</p></@empty>', RefusalReason.MALFORMED],
    ['<@placeholder><p>x</p></@placeholder>', RefusalReason.MALFORMED],
    ['<@fallback><p>x</p></@fallback>', RefusalReason.MALFORMED],
    ['<@suspense><@fallback>a</@fallback><@fallback>b</@fallback><p>x</p></@suspense>', RefusalReason.MALFORMED],
    ['<@errorBoundary><@fallback as="1bad">a</@fallback><p>x</p></@errorBoundary>', RefusalReason.MALFORMED],
    ['<@deadlock><@fallback as="1bad">a</@fallback><p>x</p></@deadlock>', RefusalReason.MALFORMED],
  ];
  for (const [template, reason] of cases) {
    assert.strictEqual(refusal(template).reason, reason, `for ${template}`);
  }
  console.log(`  ✅ ${cases.length} constructs refused with a specific reason`);
}

function testBoundaryBlocks() {
  console.log('🧪 <@suspense> and <@errorBoundary> model body and fallback fragments');
  const susp = find(
    ir('<@suspense><@fallback><em>loading</em></@fallback><p>{{ x }}</p></@suspense>'),
    IRKind.SUSPENSE,
  );
  assert.strictEqual(susp.body.kind, IRKind.FRAGMENT);
  assert.strictEqual(susp.body.children[0].tag, 'p');
  assert.strictEqual(susp.fallback.kind, IRKind.FRAGMENT);
  assert.strictEqual(susp.fallback.children[0].tag, 'em');

  const eb = find(
    ir('<@errorBoundary><@fallback as="err"><b>{{ err.message }}</b></@fallback><p>{{ y }}</p></@errorBoundary>'),
    IRKind.ERROR_BOUNDARY,
  );
  assert.strictEqual(eb.errorAs, 'err');
  assert.strictEqual(eb.body.kind, IRKind.FRAGMENT);
  assert.strictEqual(eb.fallback.kind, IRKind.FRAGMENT);

  const ebDefault = find(
    ir('<@errorBoundary><@fallback><b>{{ error.message }}</b></@fallback><p>ok</p></@errorBoundary>'),
    IRKind.ERROR_BOUNDARY,
  );
  assert.strictEqual(ebDefault.errorAs, 'error');

  const dl = find(
    ir(
      '<@deadlock name="metrics" maxDepth="12" action="fallback" isolated="true">' +
        '<p>{{ x }}</p>' +
        '<@fallback as="err"><i>{{ name }}: {{ err.message }}</i></@fallback>' +
        '</@deadlock>',
    ),
    IRKind.DEADLOCK,
  );
  assert.strictEqual(dl.name, 'metrics');
  assert.strictEqual(dl.maxDepth, 12);
  assert.strictEqual(dl.action, 'fallback');
  assert.strictEqual(dl.isolated, 'true');
  assert.strictEqual(dl.errorAs, 'err');
  assert.strictEqual(dl.body.kind, IRKind.FRAGMENT);
  assert.strictEqual(dl.body.children[0].tag, 'p');
  assert.strictEqual(dl.fallback.kind, IRKind.FRAGMENT);
  assert.strictEqual(dl.fallback.children[0].tag, 'div');
  assert.strictEqual(dl.fallback.children[0].attrs.class, 'ax-deadlock-fallback');
  assert.strictEqual(dl.fallback.children[0].children[0].tag, 'i');

  const dlInvalid = find(
    ir('<@deadlock maxDepth="-3" action="explode" isolated="maybe"><p>ok</p></@deadlock>'),
    IRKind.DEADLOCK,
  );
  assert.strictEqual(dlInvalid.name, 'anonymous');
  assert.strictEqual(dlInvalid.maxDepth, null);
  assert.strictEqual(dlInvalid.action, null);
  assert.strictEqual(dlInvalid.isolated, null);
  assert.strictEqual(dlInvalid.fallback, null);

  const dlWalked = [];
  walkIR(dl, (n) => dlWalked.push(n.kind));
  assert.ok(dlWalked.includes(IRKind.INTERPOLATION), 'walkIR traverses deadlock body and fallback');

  console.log('  ✅ boundaries record their body, fallback and alias');
}

function testDeferredBlocks() {
  console.log('🧪 <@defer> with a placeholder');
  const node = find(
    ir('<@defer when="visible"><@placeholder><p>loading</p></@placeholder><b>{{ x }}</b></@defer>'),
    IRKind.DEFER,
  );
  assert.strictEqual(node.when, 'visible');
  assert.strictEqual(node.body.kind, IRKind.FRAGMENT);
  assert.ok(node.placeholder, 'the placeholder is its own fragment');
  assert.strictEqual(node.placeholder.children[0].tag, 'p');
  console.log('  ✅ the trigger, the content and the placeholder are all modelled');
}

function testStaticAndComments() {
  console.log('🧪 static marks and comments');
  const root = ir('<div data-ax-static="true"><b>x</b></div>');
  assert.strictEqual(root.children[0].isStatic, true);
  assert.strictEqual(root.children[0].attrs['data-ax-static'], undefined, 'the marker is not an attribute');

  const withComment = ir('<div><!-- note --><b>x</b></div>');
  assert.strictEqual(withComment.children[0].children[0].kind, IRKind.COMMENT);
  console.log('  ✅ static subtrees keep their mark as a property, not markup');
}

function testVirtualList() {
  console.log('🧪 <VirtualList> models host attributes, props, events, itemVar and row body');
  const root = ir(
    '<VirtualList :item-height="40" :items="rows" class="list-box" style="width: 100%;" data-testid="vl" @page-change="onPage($event)">' +
      '<template data-ax-as="row">\n  <div class="r">#{{ index }} {{ row.label }}</div>\n</template>' +
      '</VirtualList>',
  );
  const vl = root.children[0];
  assert.strictEqual(vl.kind, IRKind.VIRTUAL_LIST);
  assert.strictEqual(vl.itemVar, 'row');
  assert.strictEqual(vl.attrs.class, 'list-box');
  assert.strictEqual(vl.attrs.style, 'width: 100%; height: 100%;');
  assert.strictEqual(vl.attrs['data-testid'], 'vl');
  assert.strictEqual(vl.events.length, 1);
  assert.strictEqual(vl.events[0].event, 'page-change');

  const props = Object.fromEntries(vl.props.map((p) => [p.name, p]));
  assert.strictEqual(props['item-height'].expr, '40');
  assert.strictEqual(props.items.expr, 'rows');

  assert.strictEqual(vl.body.kind, IRKind.FRAGMENT);
  assert.strictEqual(vl.body.children.length, 1);
  assert.strictEqual(vl.body.children[0].kind, IRKind.ELEMENT);
  assert.strictEqual(vl.body.children[0].tag, 'div');

  const walkedKinds = [];
  walkIR(vl, (n) => walkedKinds.push(n.kind));
  assert.ok(walkedKinds.includes(IRKind.INTERPOLATION), 'walkIR traverses VirtualList body');

  const defaultVar = find(
    ir('<VirtualList :items="rows"><template><p>{{ item }}</p></template></VirtualList>'),
    IRKind.VIRTUAL_LIST,
  );
  assert.strictEqual(defaultVar.itemVar, 'item', 'omitted data-ax-as defaults to item');

  const multiRoot = find(
    ir(
      '<VirtualList :items="rows"><template data-ax-as="row"><span>{{ row.a }}</span><span>{{ row.b }}</span></template></VirtualList>',
    ),
    IRKind.VIRTUAL_LIST,
  );
  assert.strictEqual(multiRoot.body.children.length, 1);
  assert.strictEqual(multiRoot.body.children[0].tag, 'div', 'multi-root row wraps in a synthetic div');
  assert.strictEqual(multiRoot.body.children[0].children.length, 2);

  const empty = find(ir('<VirtualList :items="rows" />'), IRKind.VIRTUAL_LIST);
  assert.strictEqual(empty.body, null);
  assert.strictEqual(empty.attrs.style, 'height: 100%;');

  const validatedRow = ir(
    '<VirtualList :items="rows"><template data-ax-as="row"><input data-ax-validate="required" /></template></VirtualList>',
  );
  assert.strictEqual(find(validatedRow, IRKind.VIRTUAL_LIST).body.children[0].attrs['data-ax-validate'], 'required');

  const nestedDynAttr = refusal(
    '<VirtualList :items="rows"><template data-ax-as="row"><div :[attrName]="row"></div></template></VirtualList>',
  );
  assert.strictEqual(nestedDynAttr.reason, RefusalReason.DYNAMIC_ATTR);

  const badAlias = refusal(
    '<VirtualList :items="rows"><template data-ax-as="1bad"><b>{{ row }}</b></template></VirtualList>',
  );
  assert.strictEqual(badAlias.reason, RefusalReason.MALFORMED);
  console.log('  ✅ VirtualList IR node, row body normalization and refusal propagation verified');
}

testTextAndInterpolation();
testAttributeBindings();
testEvents();
testConditional();
testConditionalNesting();
testIteration();
testIterationDestructuring();
testIterationHeaderWithComparison();
testForHeaderParsing();
testAmbiguousConditionalHeader();
testComponentsAndSlots();
testRefusals();
testBoundaryBlocks();
testDeferredBlocks();
testStaticAndComments();
testVirtualList();

console.log('\n✅ template IR tests passed');
