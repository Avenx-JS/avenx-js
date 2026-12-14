import assert from 'assert';
import { formatTrace, formatNode, formatDeterminism, summarizeTrace } from '../../lib/core/trace/format.js';
import { TraceNodeType, Determinism, NonDeterminismReason, createTrace } from '../../lib/core/trace/schema.js';

console.log('🧪 Testing trace formatting...');

// --- Individual node lines --------------------------------------------------

assert.strictEqual(
  formatNode({ type: TraceNodeType.EVENT, eventType: 'click', target: { selector: 'button.inc', nth: 0 }, component: 'CartItem' }),
  'click <button.inc> CartItem',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.EVENT, eventType: 'input', target: { selector: 'input', nth: 2 }, value: 'ada' }),
  'input <input[2]> value="ada"',
  'a typed value is shown, because it is what replay feeds back',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.ACTION, name: 'incQty', component: 'CartItem' }),
  'action CartItem.incQty()',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.BRIDGE_ACTION, bridge: 'cart', name: 'addQty', args: ['a', 1] }),
  'bridge cart · addQty("a", 1)',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.BRIDGE_EMIT, bridge: 'cart', event: 'changed', listeners: 1 }),
  'emit cart:changed → 1 listener',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.BRIDGE_EMIT, bridge: 'cart', event: 'changed', listeners: 0 }),
  'emit cart:changed → 0 listeners',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.WRITE, path: 'cart.items.2.qty', from: 1, to: 2 }),
  'write cart.items.2.qty 1 → 2',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.WRITE, path: 'items', op: 'push', size: 3 }),
  'write items (push, size 3)',
);
assert.strictEqual(formatNode({ type: TraceNodeType.WATCHER, name: 'CartItem#render' }), 'woke CartItem#render');
assert.strictEqual(
  formatNode({ type: TraceNodeType.COMPUTED, kind: 'getter', name: 'total', bridge: 'cart', from: 24, to: 36 }),
  'getter cart.total 24 → 36',
);
assert.strictEqual(
  formatNode({
    type: TraceNodeType.COMPUTED,
    kind: 'computed',
    name: 'subtotal',
    component: 'Totals',
    from: 20,
    to: 30,
    expression: 'qty * price',
  }),
  'computed Totals.subtotal 20 → 30  [qty * price]',
  'the expression source is shown — Avenx still has it at runtime',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.DOM, op: 'text', target: { selector: 'span.qty', nth: 0 }, from: '1', to: '2' }),
  'patched <span.qty> text "1" → "2"',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.DOM, op: 'attr', name: 'title', target: { selector: 'a', nth: 0 }, from: 'x', to: 'y' }),
  'patched <a> @title "x" → "y"',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.DOM, op: 'remove-attr', name: 'disabled', target: { selector: 'button', nth: 0 } }),
  'patched <button> removed @disabled',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.RESOURCE, phase: 'pending', name: 'users' }),
  'resource users requested',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.RESOURCE, phase: 'settled', status: 'rejected', name: 'users', error: { message: 'offline' } }),
  'resource users failed: offline',
);
assert.strictEqual(
  formatNode({ type: TraceNodeType.NAVIGATION, from: '#/', to: '#/cart', page: 'Cart' }),
  'navigate #/ → #/cart  [Cart]',
);
assert.strictEqual(formatNode({ type: TraceNodeType.GLOBAL, source: 'Date.now' }), 'read Date.now');
assert.strictEqual(
  formatNode({ type: TraceNodeType.ERROR, name: 'TypeError', message: 'boom' }),
  'error TypeError: boom',
);

// --- The causal tree --------------------------------------------------------

const trace = createTrace({ url: 'http://localhost:3000/#/cart' });
trace.id = 'trace-4f2a';
trace.createdAt = '2026-08-27T10:00:00.000Z';
trace.nodes = [
  { id: 1, parent: null, type: TraceNodeType.EVENT, eventType: 'click', target: { selector: 'button.qty-inc', nth: 0 }, component: 'CartItem' },
  { id: 2, parent: 1, type: TraceNodeType.ACTION, name: 'incQty', component: 'CartItem' },
  { id: 3, parent: 2, type: TraceNodeType.BRIDGE_ACTION, bridge: 'cart', name: 'addQty', args: ['a', 1] },
  { id: 4, parent: 3, type: TraceNodeType.WRITE, path: 'cart.items.2.qty', from: 1, to: 2 },
  { id: 5, parent: 4, type: TraceNodeType.WATCHER, name: 'CartItem#render', kind: 'render', component: 'CartItem' },
  { id: 6, parent: 5, type: TraceNodeType.DOM, op: 'text', target: { selector: 'span.qty', nth: 0 }, from: '1', to: '2' },
  { id: 7, parent: 4, type: TraceNodeType.COMPUTED, kind: 'getter', name: 'total', bridge: 'cart', from: 24, to: 36 },
];

const rendered = formatTrace(trace);
const lines = rendered.split('\n');

assert.ok(lines[0].includes('trace-4f2a'), 'the header names the trace');
assert.ok(lines[0].includes('7 nodes'));
assert.ok(rendered.includes('http://localhost:3000/#/cart'), 'the recorded URL is shown');

// Reading order follows causality, not time.
const clickLine = lines.findIndex((l) => l.includes('click <button.qty-inc>'));
const actionLine = lines.findIndex((l) => l.includes('action CartItem.incQty()'));
const writeLine = lines.findIndex((l) => l.includes('write cart.items.2.qty'));
const domLine = lines.findIndex((l) => l.includes('patched <span.qty>'));
assert.ok(clickLine < actionLine, 'the click is printed above the action it caused');
assert.ok(actionLine < writeLine, 'the action above the write');
assert.ok(writeLine < domLine, 'the write above the DOM patch it produced');

// Indentation reflects depth, so the shape is readable at a glance.
const indentOf = (i) => lines[i].length - lines[i].trimStart().length;
assert.ok(indentOf(actionLine) > indentOf(clickLine), 'children are indented under their cause');
assert.ok(indentOf(domLine) > indentOf(writeLine));

// Siblings get branch connectors, the last gets a corner.
assert.ok(rendered.includes('├─') || rendered.includes('└─'), 'tree connectors are drawn');
assert.ok(rendered.includes('└─ getter cart.total 24 → 36'), 'the sibling getter hangs off the same write');

assert.ok(rendered.includes('Determinism: deterministic'), 'the verdict is stated');
assert.ok(rendered.includes('regression test'), 'and says what it enables');

// --- Best-effort explains itself -------------------------------------------

const shaky = createTrace();
shaky.id = 'trace-a91c';
shaky.determinism = {
  status: Determinism.BEST_EFFORT,
  reasons: [{ reason: NonDeterminismReason.POLLING_RESOURCE, detail: '<resource name="ticker"> polls every 5000ms' }],
};
const verdict = formatDeterminism(shaky);
assert.ok(verdict.includes('best-effort'), 'the verdict is stated plainly');
assert.ok(verdict.includes('ticker'), 'the specific detail is shown');
assert.ok(verdict.includes('wall-clock time'), 'and the general explanation');

// Redactions are declared in the verdict, so a reader knows the trace is partial.
const redactedTrace = createTrace();
redactedTrace.redacted = true;
redactedTrace.redactions = ['auth.token'];
redactedTrace.determinism = { status: Determinism.BEST_EFFORT, reasons: [] };
assert.ok(formatDeterminism(redactedTrace).includes('auth.token'), 'withheld paths are declared');

// --- Contract violations surface in the rendered trace ---------------------

const violating = createTrace();
violating.id = 'trace-c1';
violating.nodes = [
  { id: 1, parent: null, type: TraceNodeType.ACTION, name: 'mark', component: 'Stamp', contracts: ['deterministic'] },
  { id: 2, parent: 1, type: TraceNodeType.GLOBAL, source: 'Date.now', kind: 'now' },
];
const violatingOut = formatTrace(violating);
assert.ok(violatingOut.includes('Contract violations'), 'violations are surfaced in the view');
assert.ok(violatingOut.includes('AVX_W33'), 'with the compiler diagnostic code');
assert.ok(violatingOut.includes('Stamp.mark()'), 'and the unit that broke its promise');

// --- Truncation of very wide traces ----------------------------------------

const wide = createTrace();
wide.id = 'trace-wide';
wide.nodes = Array.from({ length: 10 }, (_, i) => ({
  id: i + 1,
  parent: null,
  type: TraceNodeType.EVENT,
  eventType: 'click',
  target: { selector: 'button', nth: 0 },
}));
const capped = formatTrace(wide, { maxRoots: 3 });
assert.ok(capped.includes('7 more roots not shown'), 'the remainder is summarised rather than dumped');

// --- Listing summary --------------------------------------------------------

const summary = summarizeTrace(trace);
assert.strictEqual(summary.id, 'trace-4f2a');
assert.strictEqual(summary.events, 1, 'events and navigations are counted as interactions');
assert.strictEqual(summary.components, 1, 'distinct components are counted, and a bridge is not one');
assert.strictEqual(summary.status, Determinism.DETERMINISTIC);

// --- A malformed trace with a parent cycle must not hang -------------------

const cyclic = createTrace();
cyclic.id = 'trace-cycle';
cyclic.nodes = [
  { id: 1, parent: 2, type: TraceNodeType.ACTION, name: 'a' },
  { id: 2, parent: 1, type: TraceNodeType.ACTION, name: 'b' },
];
const cyclicOut = formatTrace(cyclic);
assert.ok(typeof cyclicOut === 'string' && cyclicOut.length > 0, 'a cyclic trace renders instead of hanging');

// --- Filtering by text and by component (issue #2316) ---------------------

const filterable = createTrace();
filterable.id = 'trace-filter';
filterable.createdAt = '2026-12-09T00:00:00.000Z';
filterable.nodes = [
  {
    id: 1,
    parent: null,
    type: TraceNodeType.EVENT,
    eventType: 'click',
    target: { selector: 'button.inc', nth: 0 },
    component: 'Counter',
  },
  { id: 2, parent: 1, type: TraceNodeType.ACTION, name: 'increment', component: 'Counter' },
  { id: 3, parent: 2, type: TraceNodeType.WRITE, path: 'count', from: 0, to: 1 },
  { id: 4, parent: 3, type: TraceNodeType.WATCHER, name: 'Counter#render', kind: 'render', component: 'Counter' },
  {
    id: 5,
    parent: 4,
    type: TraceNodeType.DOM,
    op: 'text',
    target: { selector: 'span.value', nth: 0 },
    component: 'Counter',
    from: '0',
    to: '1',
  },
  { id: 6, parent: 2, type: TraceNodeType.WRITE, path: 'cart.revision', from: 1, to: 2 },
  {
    id: 7,
    parent: 6,
    type: TraceNodeType.WATCHER,
    name: 'CartSummary#render',
    kind: 'render',
    component: 'CartSummary',
  },
  {
    id: 8,
    parent: 7,
    type: TraceNodeType.DOM,
    op: 'text',
    target: { selector: 'strong.total', nth: 0 },
    component: 'CartSummary',
    from: '$1',
    to: '$2',
  },
  {
    id: 9,
    parent: null,
    type: TraceNodeType.EVENT,
    eventType: 'click',
    target: { selector: 'button.add', nth: 0 },
    component: 'Shop',
  },
  { id: 10, parent: 9, type: TraceNodeType.BRIDGE_ACTION, bridge: 'cart', name: 'addQty', args: [1, 2] },
  { id: 11, parent: 10, type: TraceNodeType.WRITE, path: 'cart.revision', from: 2, to: 3 },
  { id: 12, parent: null, type: TraceNodeType.NAVIGATION, from: null, to: '#/cart', page: 'Cart' },
];

/**
 * The lines between the header and the determinism verdict.
 * @param {string} rendered - A rendered trace.
 * @returns {string[]} The match count, the tree and any truncation note.
 */
function body(rendered) {
  const lines = rendered.split('\n');
  return lines
    .slice(
      1,
      lines.findIndex((line) => line.startsWith('Determinism:')),
    )
    .filter((line) => line !== '');
}

const unfiltered = formatTrace(filterable);
assert.ok(!/ of 12 nodes /.test(unfiltered), 'without a filter there is no match count');
assert.strictEqual(formatTrace(filterable, {}), unfiltered, 'and empty options change nothing');

assert.deepStrictEqual(
  body(formatTrace(filterable, { filter: 'CART.REVISION' })),
  [
    '2 of 12 nodes match "CART.REVISION"',
    '▸ click <button.inc> Counter',
    '  └─ action Counter.increment()',
    '     └─ write cart.revision 1 → 2',
    '▸ click <button.add> Shop',
    '  └─ bridge cart · addQty(1, 2)',
    '     └─ write cart.revision 2 → 3',
  ],
  'a text filter ignores case, keeps each match under its ancestors and drops the other branches',
);

assert.deepStrictEqual(
  body(formatTrace(filterable, { component: 'counter' })),
  [
    '4 of 12 nodes belong to counter',
    '▸ click <button.inc> Counter',
    '  └─ action Counter.increment()',
    '     └─ write count 0 → 1',
    '        └─ woke Counter#render',
    '           └─ patched <span.value> text "0" → "1"',
  ],
  'a component filter keeps the nodes of that component, and the write above them as an ancestor',
);

assert.deepStrictEqual(
  body(formatTrace(filterable, { filter: 'patched', component: 'CartSummary' })),
  [
    '1 of 12 nodes matches "patched" in CartSummary',
    '▸ click <button.inc> Counter',
    '  └─ action Counter.increment()',
    '     └─ write cart.revision 1 → 2',
    '        └─ woke CartSummary#render',
    '           └─ patched <strong.total> text "$1" → "$2"',
  ],
  'given both, a node has to match both',
);

const nothing = formatTrace(filterable, { filter: 'zzz' });
assert.deepStrictEqual(
  body(nothing),
  ['0 of 12 nodes match "zzz", so there is nothing to show.'],
  'an empty result says so',
);
assert.ok(!nothing.includes('▸'), 'and prints no branch');
assert.ok(nothing.includes('Determinism: deterministic'), 'the verdict is still about the whole trace');

assert.deepStrictEqual(
  body(formatTrace(filterable, { filter: 'addQty', maxRoots: 1 })),
  ['1 of 12 nodes matches "addQty"', '▸ click <button.add> Shop', '  └─ bridge cart · addQty(1, 2)'],
  '--roots counts the roots left after filtering, so a match in the second root is still shown',
);
assert.ok(
  formatTrace(filterable, { filter: 'cart', maxRoots: 1 }).includes('… 2 more roots not shown'),
  'and the remainder counts filtered roots only',
);

assert.deepStrictEqual(
  body(formatTrace(cyclic, { filter: 'action a()' })),
  ['0 of 2 nodes match "action a()", so there is nothing to show.'],
  'a node in a parent cycle cannot be drawn, so it is not counted, and the walk does not hang',
);

assert.deepStrictEqual(
  body(formatTrace(filterable, { component: 'Countr' })),
  [
    '0 of 12 nodes belong to Countr, so there is nothing to show.',
    'Components in this trace: CartSummary, Counter, Shop',
  ],
  'a component that matches nothing is answered with the components the trace has',
);
assert.deepStrictEqual(
  body(formatTrace(componentless(), { component: 'Cart' })),
  ['0 of 1 node belong to Cart, so there is nothing to show.', 'No node in this trace belongs to a component.'],
  'and says so when it has none',
);

function componentless() {
  const only = createTrace();
  only.id = 'trace-no-components';
  only.nodes = [{ id: 1, parent: null, type: TraceNodeType.WRITE, path: 'count', from: 0, to: 1 }];
  return only;
}

const orphaned = createTrace();
orphaned.id = 'trace-orphan';
orphaned.nodes = [
  { id: 5, parent: 99, type: TraceNodeType.WRITE, path: 'cart.revision', from: 1, to: 2 },
  { id: 6, parent: 5, type: TraceNodeType.WATCHER, name: 'Cart#render', kind: 'render', component: 'Cart' },
];
assert.deepStrictEqual(
  body(formatTrace(orphaned, { component: 'Cart' })),
  ['1 of 2 nodes belongs to Cart', '▸ write cart.revision 1 → 2', '  └─ woke Cart#render'],
  'a match under a node whose parent was truncated away is shown from that node',
);

console.log('✅ All trace formatting tests passed.');
