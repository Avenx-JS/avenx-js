/**
 * @file atlasSymbolsInPath.test.js
 * @description `symbolsInPath` turns a file or directory into the symbols
 * Atlas records there, which is what `avenx impact <path>` and
 * `avenx why <path>` walk from.
 *
 * The boundary that matters is the directory prefix: a folder must not claim a
 * sibling whose name starts with the same characters. Bindings and handlers
 * are never listed, and the order is the same on every run.
 */

import assert from 'assert';
import { AppModel, AtlasNodeKind, nodeId } from '../../lib/compiler/atlas/AppModel.js';
import { fileOf, symbolsInPath } from '../../lib/compiler/atlas/query.js';

console.log('🧪 Testing Atlas symbols by path...');

const ALPHA = 'src/components/alpha/alpha.component.js';
const ALPHA_BETA = 'src/components/alpha-beta/alpha-beta.component.js';
const CART = 'src/bridges/cart.bridge.js';
const MAIN = 'src/main.app.js';

const model = new AppModel();
const alpha = nodeId(AtlasNodeKind.COMPONENT, null, 'Alpha');
const cart = nodeId(AtlasNodeKind.BRIDGE, null, 'cart');

// Added out of order on purpose: the result is sorted, not insertion-ordered.
model.addNode({
  id: nodeId(AtlasNodeKind.STATE, alpha, 'count'),
  kind: AtlasNodeKind.STATE,
  name: 'count',
  owner: alpha,
  loc: { file: ALPHA, line: 4 },
});
model.addNode({
  id: nodeId(AtlasNodeKind.ACTION, alpha, 'inc'),
  kind: AtlasNodeKind.ACTION,
  name: 'inc',
  owner: alpha,
  loc: { file: ALPHA, line: 2 },
});
model.addNode({
  id: nodeId(AtlasNodeKind.ACTION, alpha, 'boot'),
  kind: AtlasNodeKind.ACTION,
  name: 'boot',
  owner: alpha,
  loc: { file: ALPHA },
});
model.addNode({
  id: nodeId(AtlasNodeKind.RESOURCE, alpha, 'feed'),
  kind: AtlasNodeKind.RESOURCE,
  name: 'feed',
  owner: alpha,
  loc: { file: ALPHA },
});
model.addNode({ id: alpha, kind: AtlasNodeKind.COMPONENT, name: 'Alpha', file: ALPHA });
model.addNode({
  id: `${AtlasNodeKind.BINDING}:${alpha}@9:3`,
  kind: AtlasNodeKind.BINDING,
  owner: alpha,
  binding: 'text',
  expression: 'count',
  loc: { file: ALPHA, line: 9, column: 3 },
});
model.addNode({
  id: `${AtlasNodeKind.HANDLER}:${alpha}@10:3`,
  kind: AtlasNodeKind.HANDLER,
  owner: alpha,
  event: 'click',
  expression: 'inc()',
  loc: { file: ALPHA, line: 10, column: 3 },
});
model.addNode({
  id: nodeId(AtlasNodeKind.COMPONENT, null, 'AlphaBeta'),
  kind: AtlasNodeKind.COMPONENT,
  name: 'AlphaBeta',
  file: ALPHA_BETA,
});
model.addNode({ id: cart, kind: AtlasNodeKind.BRIDGE, name: 'cart', file: CART });
model.addNode({
  id: nodeId(AtlasNodeKind.STATE, cart, 'items'),
  kind: AtlasNodeKind.STATE,
  name: 'items',
  owner: cart,
  loc: { file: CART, line: 5 },
});
model.addNode({
  id: 'route:/cart',
  kind: AtlasNodeKind.ROUTE,
  name: '/cart',
  pattern: '#/cart',
  file: MAIN,
  loc: { file: MAIN, line: 8 },
});
model.addNode({
  id: 'route:/',
  kind: AtlasNodeKind.ROUTE,
  name: '/',
  pattern: '',
  file: MAIN,
  loc: { file: MAIN, line: 7 },
});
// A bridge another file imports but no analysed file declares has no location.
model.addNode({ id: nodeId(AtlasNodeKind.BRIDGE, null, 'ghost'), kind: AtlasNodeKind.BRIDGE, name: 'ghost' });

const ids = (nodes) => nodes.map((node) => node.id);

// ── fileOf ───────────────────────────────────────────────────────────────────
assert.strictEqual(fileOf(model.getNode(alpha)), ALPHA, 'an owner records its file as `file`');
assert.strictEqual(
  fileOf(model.getNode(nodeId(AtlasNodeKind.STATE, cart, 'items'))),
  CART,
  'a member records it in `loc`',
);
assert.strictEqual(
  fileOf(model.getNode(nodeId(AtlasNodeKind.BRIDGE, null, 'ghost'))),
  '',
  'a node with no location has none',
);
assert.strictEqual(fileOf(undefined), '', 'and a missing node has none');

// ── A file: its owner first, then its members by line ───────────────────────
assert.deepStrictEqual(
  ids(symbolsInPath(model, ALPHA)),
  [
    alpha,
    'action:component:Alpha.boot',
    'resource:component:Alpha.feed',
    'action:component:Alpha.inc',
    'state:component:Alpha.count',
  ],
  'the owner leads, even over a member id that sorts before it; members with no line next, then by line',
);
assert.ok(
  !symbolsInPath(model, ALPHA).some(
    (node) => node.kind === AtlasNodeKind.BINDING || node.kind === AtlasNodeKind.HANDLER,
  ),
  'bindings and handlers are reached through their component, not listed',
);

// ── Routes are listed in the order main.app.js declares them ────────────────
assert.deepStrictEqual(ids(symbolsInPath(model, MAIN)), ['route:/', 'route:/cart']);

// ── A directory never claims a sibling that shares its prefix ───────────────
assert.deepStrictEqual(
  ids(symbolsInPath(model, 'src/components/alpha', { directory: true })),
  ids(symbolsInPath(model, ALPHA)),
);
assert.deepStrictEqual(ids(symbolsInPath(model, 'src/components/alpha-beta', { directory: true })), [
  'component:AlphaBeta',
]);

// ── A parent directory covers every file beneath it, grouped by file ────────
assert.deepStrictEqual(ids(symbolsInPath(model, 'src/components', { directory: true })), [
  'component:AlphaBeta',
  ...ids(symbolsInPath(model, ALPHA)),
]);
assert.deepStrictEqual(ids(symbolsInPath(model, 'src', { directory: true })), [
  cart,
  'state:bridge:cart.items',
  'component:AlphaBeta',
  ...ids(symbolsInPath(model, ALPHA)),
  'route:/',
  'route:/cart',
]);

// ── The project root covers everything that has a location ──────────────────
assert.deepStrictEqual(
  ids(symbolsInPath(model, '', { directory: true })),
  ids(symbolsInPath(model, 'src', { directory: true })),
);

// ── A path Atlas records nothing in ─────────────────────────────────────────
assert.deepStrictEqual(
  symbolsInPath(model, 'src/components/alpha/alpha.component.css'),
  [],
  'a stylesheet holds no symbols',
);
assert.deepStrictEqual(symbolsInPath(model, 'src/components/alpha'), [], 'a directory is not matched as a file');
assert.deepStrictEqual(symbolsInPath(model, 'src/styles', { directory: true }), [], 'nor is an unmodelled folder');
assert.deepStrictEqual(
  symbolsInPath(model, 'src/components/alpha/alpha.component.js', { directory: true }),
  [],
  'nor a file as a folder',
);

// ── Stable across calls ─────────────────────────────────────────────────────
assert.deepStrictEqual(
  ids(symbolsInPath(model, '', { directory: true })),
  ids(symbolsInPath(model, '', { directory: true })),
);

console.log('✅ Atlas symbols by path tests passed.');
