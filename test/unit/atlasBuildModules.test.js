/**
 * Direct unit tests for the split Atlas builder submodules (without AppModel):
 * - lib/compiler/atlas/expressions.js
 * - lib/compiler/atlas/bridges.js
 * - lib/compiler/atlas/templates.js
 * - lib/compiler/atlas/components.js
 */
import assert from 'node:assert/strict';
import {
  AtlasEdgeKind,
  AtlasNodeKind,
  Confidence,
  UnresolvedReason,
  nodeId,
} from '../../lib/compiler/atlas/AppModel.js';
import {
  analyzeExpression,
  applyExpressionAnalysis,
  recordRewindEffects,
} from '../../lib/compiler/atlas/expressions.js';
import { buildBridgeUnit, findBridgeDescriptor, recordSubscriptions } from '../../lib/compiler/atlas/bridges.js';
import { collectRenderEdges, collectTemplateRelationships } from '../../lib/compiler/atlas/templates.js';
import { buildComponentUnit } from '../../lib/compiler/atlas/components.js';
import { lineIndex, maskDeclarations } from '../../lib/compiler/atlas/source.js';

console.log('🧪 Testing Atlas builder submodules directly...');

/**
 * Creates a lightweight plain-object sink (no AppModel).
 * @returns {object} Explicit sink callbacks and recorded collections.
 */
function createMockSink() {
  const nodes = new Map();
  const edges = [];
  const unresolved = [];
  return {
    nodes,
    edges,
    unresolved,
    addNode(node) {
      const existing = nodes.get(node.id);
      if (!existing) {
        nodes.set(node.id, { ...node });
        return nodes.get(node.id);
      }
      for (const [k, v] of Object.entries(node)) {
        if (v !== undefined && v !== null && existing[k] === undefined) {
          existing[k] = v;
        }
      }
      return existing;
    },
    addEdge(edge) {
      edges.push(edge);
      return true;
    },
    addUnresolved(entry) {
      unresolved.push(entry);
      return true;
    },
    hasNode(id) {
      return nodes.has(id);
    },
    getNode(id) {
      return nodes.get(id);
    },
    getNodeKind(id) {
      const node = nodes.get(id);
      return node ? node.kind : undefined;
    },
  };
}

const cartBridgeDescriptor = {
  name: 'cart',
  filePath: '/project/src/bridges/cart.bridge.js',
  stateKeys: ['items', 'total'],
  getters: ['count'],
  actions: ['add'],
  atomicActions: ['add'],
  events: ['added'],
  bridgeImports: [],
  members: [],
};

const demoOwner = 'component:Demo';
const baseScope = {
  ownerId: demoOwner,
  ownerKind: AtlasNodeKind.COMPONENT,
  state: new Set(['count', 'items']),
  computed: new Set(['total']),
  actions: new Set(['save']),
  resources: new Set(),
  injected: new Set(),
  bridges: new Map([['cart', { descriptor: cartBridgeDescriptor }]]),
  slotProps: new Set(['slotRow']),
  loopVars: new Map(),
};

const sampleLoc = { file: 'src/Demo.component.js', line: 10, column: 4 };

// ── expressions.js: reads ────────────────────────────────────────────────────
{
  const stateRead = analyzeExpression({
    from: 'binding:component:Demo@10:4',
    code: 'count',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.strictEqual(stateRead.reads.length, 1);
  assert.strictEqual(stateRead.reads[0].to, 'state:component:Demo.count');
  assert.strictEqual(stateRead.reads[0].kind, AtlasEdgeKind.READS);
  assert.strictEqual(stateRead.writes.length, 0);
  assert.strictEqual(stateRead.calls.length, 0);
  assert.strictEqual(stateRead.unresolved.length, 0);

  const computedRead = analyzeExpression({
    from: 'binding:component:Demo@11:4',
    code: 'total',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.strictEqual(computedRead.reads.length, 1);
  assert.strictEqual(computedRead.reads[0].to, 'computed:component:Demo.total');

  const destructured = analyzeExpression({
    from: 'action:component:Demo.save',
    code: 'const { items } = cart;',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.ok(destructured.reads.some((e) => e.to === 'state:bridge:cart.items'));

  const twoWay = analyzeExpression({
    from: 'binding:component:Demo@12:4',
    code: 'count',
    scope: baseScope,
    loc: sampleLoc,
    writeBack: true,
  });
  assert.strictEqual(twoWay.reads.length, 1);
  assert.strictEqual(twoWay.writes.length, 1);
  assert.strictEqual(twoWay.writes[0].to, 'state:component:Demo.count');

  const downgraded = analyzeExpression({
    from: 'computed:component:Demo.total',
    code: 'items.reduce((acc, x) => acc + x, 0)',
    scope: baseScope,
    loc: sampleLoc,
    getNodeKind: (id) => (id.startsWith('state:') ? AtlasNodeKind.STATE : undefined),
  });
  assert.strictEqual(downgraded.calls.length, 0, 'non-callable state invocation downgrades');
  assert.ok(
    downgraded.reads.some((e) => e.to === 'state:component:Demo.items' && e.path === 'reduce'),
    'downgraded call becomes a READS edge with method path',
  );
}

// ── expressions.js: writes ───────────────────────────────────────────────────
{
  const directWrite = analyzeExpression({
    from: 'action:component:Demo.save',
    code: 'count = 1;',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.strictEqual(directWrite.writes.length, 1);
  assert.strictEqual(directWrite.writes[0].to, 'state:component:Demo.count');
  assert.strictEqual(directWrite.reads.length, 0);

  const compoundWrite = analyzeExpression({
    from: 'action:component:Demo.save',
    code: 'count += 1;',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.strictEqual(compoundWrite.writes.length, 1);
  assert.strictEqual(compoundWrite.reads.length, 1);
  assert.strictEqual(compoundWrite.writes[0].to, 'state:component:Demo.count');
  assert.strictEqual(compoundWrite.reads[0].to, 'state:component:Demo.count');

  const mutatingMethod = analyzeExpression({
    from: 'action:component:Demo.save',
    code: 'items.push(1);',
    scope: baseScope,
    loc: sampleLoc,
    getNodeKind: (id) => (id.startsWith('state:') ? AtlasNodeKind.STATE : undefined),
  });
  assert.strictEqual(mutatingMethod.writes.length, 1);
  assert.strictEqual(mutatingMethod.writes[0].to, 'state:component:Demo.items');
  assert.strictEqual(mutatingMethod.calls.length, 0);
  assert.strictEqual(mutatingMethod.unresolved.length, 0);

  const aliasWrite = analyzeExpression({
    from: 'action:component:Demo.save',
    code: 'const row = items.find((r) => r.id === 1); row.qty = 2;',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.ok(
    aliasWrite.writes.some(
      (e) => e.to === 'state:component:Demo.items' && e.confidence === Confidence.POSSIBLE && e.path === '[].qty',
    ),
    'element-method alias write records POSSIBLE confidence and [].qty path',
  );
}

// ── expressions.js: calls ────────────────────────────────────────────────────
{
  const actionCall = analyzeExpression({
    from: 'handler:component:Demo@15:10',
    code: 'save();',
    scope: baseScope,
    loc: sampleLoc,
    getNodeKind: () => AtlasNodeKind.ACTION,
  });
  assert.strictEqual(actionCall.calls.length, 1);
  assert.strictEqual(actionCall.calls[0].to, 'action:component:Demo.save');
  assert.strictEqual(actionCall.calls[0].kind, AtlasEdgeKind.INVOKES);

  const bridgeCall = analyzeExpression({
    from: 'action:component:Demo.save',
    code: 'cart.add(1);',
    scope: baseScope,
    loc: sampleLoc,
    getNodeKind: () => AtlasNodeKind.ACTION,
  });
  assert.strictEqual(bridgeCall.calls.length, 1);
  assert.strictEqual(bridgeCall.calls[0].to, 'action:bridge:cart.add');
}

// ── expressions.js: unresolvable references with exact reason & loc ──────────
{
  const unknownId = analyzeExpression({
    from: demoOwner,
    code: 'missingVar + 1',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.deepStrictEqual(unknownId.unresolved, [
    {
      reason: UnresolvedReason.UNKNOWN_IDENTIFIER,
      expr: 'missingVar',
      name: 'missingVar',
      owner: demoOwner,
      loc: sampleLoc,
    },
  ]);

  const unknownBridge = analyzeExpression({
    from: demoOwner,
    code: 'cart.nope',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.deepStrictEqual(unknownBridge.unresolved, [
    {
      reason: UnresolvedReason.UNKNOWN_BRIDGE_MEMBER,
      expr: 'cart.nope',
      name: 'cart.nope',
      owner: demoOwner,
      loc: sampleLoc,
    },
  ]);

  const shadowed = analyzeExpression({
    from: demoOwner,
    code: 'const count = 1; return count;',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.deepStrictEqual(shadowed.unresolved, [
    {
      reason: UnresolvedReason.SHADOWED_IDENTIFIER,
      expr: 'count',
      name: 'count',
      owner: demoOwner,
      loc: sampleLoc,
    },
  ]);

  const slotScoped = analyzeExpression({
    from: demoOwner,
    code: 'slotRow.title',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.deepStrictEqual(slotScoped.unresolved, [
    {
      reason: UnresolvedReason.SLOT_SCOPE,
      expr: 'slotRow.title',
      name: 'slotRow',
      owner: demoOwner,
      loc: sampleLoc,
    },
  ]);

  const dynamicMember = analyzeExpression({
    from: demoOwner,
    code: 'const idx = 0; items[idx];',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.deepStrictEqual(dynamicMember.unresolved, [
    {
      reason: UnresolvedReason.DYNAMIC_MEMBER,
      expr: 'items[idx]',
      owner: demoOwner,
      loc: sampleLoc,
    },
  ]);

  const dynamicCall = analyzeExpression({
    from: demoOwner,
    code: 'const idx = 0; items[idx]();',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.ok(
    dynamicCall.unresolved.some(
      (u) => u.reason === UnresolvedReason.DYNAMIC_MEMBER && u.expr === 'items[idx]' && u.loc === sampleLoc,
    ),
  );

  const spread = analyzeExpression({
    from: demoOwner,
    code: 'save(...items);',
    scope: baseScope,
    loc: sampleLoc,
  });
  assert.ok(spread.unresolved.some((u) => u.reason === UnresolvedReason.SPREAD && u.expr === '...'));
}

// ── expressions.js: applyExpressionAnalysis & recordRewindEffects ────────────
{
  const sink = createMockSink();
  const res = analyzeExpression({
    from: demoOwner,
    code: 'count += 1; missingVar;',
    scope: baseScope,
    loc: sampleLoc,
  });
  applyExpressionAnalysis(sink, res);
  assert.strictEqual(sink.edges.length, 2);
  assert.strictEqual(sink.unresolved.length, 1);
  assert.strictEqual(sink.unresolved[0].reason, UnresolvedReason.UNKNOWN_IDENTIFIER);

  const nonAtomic = { id: 'action:component:Demo.plain', atomic: false };
  recordRewindEffects(nonAtomic, "localStorage.setItem('k', 'v');", 1);
  assert.strictEqual(nonAtomic.irreversible, undefined);

  const atomic = { id: 'action:component:Demo.save', atomic: true };
  recordRewindEffects(atomic, "localStorage.setItem('k', 'v'); Promise.resolve().then(() => { state.count = 1; });", 5);
  assert.ok(Array.isArray(atomic.irreversible) && atomic.irreversible.length > 0);
  assert.ok(Array.isArray(atomic.deferred) && atomic.deferred.length > 0);
}

// ── bridges.js: buildBridgeUnit, recordSubscriptions, findBridgeDescriptor ───
{
  const bridgeSource = `import { bridge } from 'avenx-core/runtime';
export default bridge({
  state: { count: 0 },
  get doubled() { return this.count * 2; },
  @atomic
  bump(step) {
    this.count += step;
    localStorage.setItem('c', String(this.count));
    this.emit('bumped', this.count);
  },
  events: ['bumped'],
});
`;
  const countStart = bridgeSource.indexOf('{ count: 0 }');
  const getterBodyStart = bridgeSource.indexOf('{ return this.count');
  const getterBodyEnd = bridgeSource.indexOf('}', getterBodyStart) + 1;
  const actionBodyStart = bridgeSource.indexOf('{\n    this.count');
  const actionBodyEnd = bridgeSource.indexOf('  },\n  events');

  const descriptor = {
    name: 'counter',
    filePath: '/project/src/bridges/counter.bridge.js',
    stateKeys: ['count'],
    getters: ['doubled'],
    actions: ['bump'],
    atomicActions: ['bump'],
    events: ['bumped'],
    bridgeImports: [],
    members: [
      { kind: 'state', name: 'count', valueStart: countStart },
      {
        kind: 'getter',
        name: 'doubled',
        valueStart: bridgeSource.indexOf('doubled()'),
        body: { start: getterBodyStart, end: getterBodyEnd },
      },
      {
        kind: 'action',
        name: 'bump',
        valueStart: bridgeSource.indexOf('bump(step)'),
        body: { start: actionBodyStart, end: actionBodyEnd },
      },
    ],
  };

  const bridgeMap = new Map([[descriptor.filePath, descriptor]]);
  assert.strictEqual(findBridgeDescriptor(bridgeMap, 'counter'), descriptor);
  assert.strictEqual(findBridgeDescriptor(bridgeMap, 'missing'), null);

  const sink = createMockSink();
  const ownerId = buildBridgeUnit(
    descriptor,
    { file: 'src/bridges/counter.bridge.js', source: bridgeSource, bridges: bridgeMap },
    sink,
  );
  assert.strictEqual(ownerId, 'bridge:counter');
  assert.ok(sink.hasNode('state:bridge:counter.count'));
  assert.ok(sink.hasNode('getter:bridge:counter.doubled'));
  assert.ok(sink.hasNode('action:bridge:counter.bump'));
  assert.ok(sink.hasNode('event:bridge:counter.bumped'));

  const bumpNode = sink.getNode('action:bridge:counter.bump');
  assert.ok(Array.isArray(bumpNode.irreversible) && bumpNode.irreversible.length > 0);

  assert.ok(
    sink.edges.some(
      (e) =>
        e.from === 'action:bridge:counter.bump' &&
        e.to === 'event:bridge:counter.bumped' &&
        e.kind === AtlasEdgeKind.EMITS,
    ),
  );

  // recordSubscriptions: known vs unknown event
  const subSink = createMockSink();
  subSink.addNode({ id: 'event:bridge:counter.bumped', kind: AtlasNodeKind.EVENT, name: 'bumped' });
  recordSubscriptions(
    {
      from: 'action:component:Demo.save',
      body: "counter.on('bumped', fn); counter.on('ghost', fn);",
      importedBridges: new Map([['counter', { descriptor }]]),
      file: 'src/Demo.component.js',
      line: 12,
    },
    subSink,
  );
  assert.strictEqual(subSink.edges.length, 1);
  assert.strictEqual(subSink.edges[0].kind, AtlasEdgeKind.SUBSCRIBES);
  assert.strictEqual(subSink.edges[0].to, 'event:bridge:counter.bumped');
  assert.strictEqual(subSink.unresolved.length, 1);
  assert.strictEqual(subSink.unresolved[0].reason, UnresolvedReason.UNKNOWN_BRIDGE_MEMBER);
  assert.deepStrictEqual(subSink.unresolved[0].loc, { file: 'src/Demo.component.js', line: 12 });
}

// ── templates.js: collectTemplateRelationships & collectRenderEdges ──────────
{
  const content = `<state count="0" items="[]" />
<action name="save">count = 1;</action>
<div>
  <span>{{ count }}</span>
  <input data-ax-bind="count" />
  <@for item in items>
    <p>{{ item.name }}</p>
  </@for>
  <button @click="save()">Go</button>
  <Child />
  <UnknownWidget />
</div>`;
  const sink = createMockSink();
  const masked = maskDeclarations(content);
  const starts = lineIndex(content);
  const scope = {
    ownerId: demoOwner,
    ownerKind: AtlasNodeKind.COMPONENT,
    state: new Set(['count', 'items']),
    computed: new Set(),
    actions: new Set(['save']),
    resources: new Set(),
    injected: new Set(),
    bridges: new Map(),
    slotProps: new Set(),
    loopVars: new Map(),
  };

  collectTemplateRelationships(
    { ownerId: demoOwner, file: 'src/Demo.component.js', starts, masked, baseScope: scope },
    sink,
  );
  assert.strictEqual(sink.unresolved.length, 0, 'loop variable item.name must not be unresolved');
  assert.ok(sink.edges.some((e) => e.to === 'state:component:Demo.count' && e.kind === AtlasEdgeKind.READS));
  assert.ok(sink.edges.some((e) => e.to === 'state:component:Demo.count' && e.kind === AtlasEdgeKind.WRITES));
  assert.ok(sink.edges.some((e) => e.to === 'state:component:Demo.items' && e.path === '[].name'));
  assert.ok(sink.edges.some((e) => e.kind === AtlasEdgeKind.DECLARES && e.to.startsWith('handler:')));

  collectRenderEdges(
    {
      ownerId: demoOwner,
      content,
      masked,
      starts,
      file: 'src/Demo.component.js',
      known: new Map([['Child', 'component:Child']]),
    },
    sink,
  );
  assert.ok(
    sink.edges.some((e) => e.from === demoOwner && e.to === 'component:Child' && e.kind === AtlasEdgeKind.RENDERS),
  );
  assert.ok(
    sink.unresolved.some((u) => u.reason === UnresolvedReason.DYNAMIC_COMPONENT && u.expr === '<UnknownWidget>'),
  );
}

// ── components.js: buildComponentUnit ────────────────────────────────────────
{
  const content = `import cart from './bridges/cart.bridge.js';
<state count="0" />
<computed name="double" value="count * 2" />
<action name="init">cart.on('added', () => {});</action>
<provide>count</provide>
<inject>theme</inject>
<div>{{ double }}</div>`;
  const sink = createMockSink();
  sink.addNode({
    id: nodeId(AtlasNodeKind.EVENT, 'bridge:cart', 'added'),
    kind: AtlasNodeKind.EVENT,
    name: 'added',
  });

  const res = buildComponentUnit(
    {
      name: 'Panel',
      kind: 'component',
      filePath: '/project/src/Panel.component.js',
      rootDir: '/project',
      content,
      state: { count: 0 },
      computed: { double: 'count * 2' },
      methods: { init: "cart.on('added', () => {});" },
      resources: {},
      provide: ['count'],
      inject: ['theme'],
      bridgeBindings: [{ local: 'cart', bridge: 'cart' }],
      bridges: new Map([[cartBridgeDescriptor.filePath, cartBridgeDescriptor]]),
    },
    { file: 'src/Panel.component.js' },
    sink,
  );

  assert.strictEqual(res.ownerId, 'component:Panel');
  assert.ok(sink.hasNode('state:component:Panel.count'));
  assert.ok(sink.hasNode('computed:component:Panel.double'));
  assert.ok(sink.hasNode('provide:component:Panel.count'));
  assert.ok(sink.hasNode('inject:component:Panel.theme'));
  assert.ok(
    sink.edges.some(
      (e) =>
        e.from === 'provide:component:Panel.count' &&
        e.to === 'state:component:Panel.count' &&
        e.kind === AtlasEdgeKind.PROVIDES,
    ),
  );
  assert.ok(
    sink.edges.some((e) => e.from === 'component:Panel' && e.to === 'bridge:cart' && e.kind === AtlasEdgeKind.IMPORTS),
  );
  assert.ok(
    sink.edges.some(
      (e) =>
        e.from === 'action:component:Panel.init' &&
        e.to === 'event:bridge:cart.added' &&
        e.kind === AtlasEdgeKind.SUBSCRIBES,
    ),
  );
}

console.log('✅ Atlas builder submodule tests passed.');
