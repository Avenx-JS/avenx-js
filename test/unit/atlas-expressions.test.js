import test from 'node:test';
import assert from 'node:assert/strict';
import AppModel, { AtlasEdgeKind, AtlasNodeKind, UnresolvedReason, nodeId } from '../../lib/compiler/atlas/AppModel.js';
import { analyzeExpression } from '../../lib/compiler/atlas/expressions.js';

function createFixtureModel() {
  const model = new AppModel();
  const ownerId = nodeId(AtlasNodeKind.COMPONENT, null, 'Counter');
  const countId = nodeId(AtlasNodeKind.STATE, ownerId, 'count');
  const incId = nodeId(AtlasNodeKind.ACTION, ownerId, 'increment');
  const handlerId = `${AtlasNodeKind.HANDLER}:${ownerId}@10:2`;

  model.addNode({ id: ownerId, kind: AtlasNodeKind.COMPONENT, name: 'Counter', file: 'Counter.avx' });
  model.addNode({ id: countId, kind: AtlasNodeKind.STATE, name: 'count', owner: ownerId });
  model.addNode({ id: incId, kind: AtlasNodeKind.ACTION, name: 'increment', owner: ownerId });
  model.addNode({ id: handlerId, kind: AtlasNodeKind.HANDLER, owner: ownerId });

  const scope = {
    ownerId,
    ownerKind: AtlasNodeKind.COMPONENT,
    state: new Set(['count']),
    computed: new Set(),
    actions: new Set(['increment']),
    resources: new Set(),
    injected: new Set(),
    bridges: new Map(),
    slotProps: new Set(),
    loopVars: new Map(),
  };

  return { model, ownerId, countId, incId, handlerId, scope };
}

test('analyzeExpression records read, write, invoke, and unresolved references with reasons', () => {
  const { model, countId, incId, handlerId, scope } = createFixtureModel();
  const loc = { file: 'Counter.avx', line: 10, column: 2 };

  // Read
  analyzeExpression(model, {
    from: handlerId,
    code: 'this.count + 1',
    scope,
    loc,
  });

  // Write
  analyzeExpression(model, {
    from: handlerId,
    code: 'this.count = 5',
    scope,
    loc,
  });

  // Call (invoke)
  analyzeExpression(model, {
    from: handlerId,
    code: 'this.increment()',
    scope,
    loc,
  });

  // Unresolvable reference
  analyzeExpression(model, {
    from: handlerId,
    code: 'unknownVar',
    scope,
    loc,
  });

  const edges = model.outgoing(handlerId);
  assert.ok(edges.some((e) => e.kind === AtlasEdgeKind.READS && e.to === countId), 'should record read edge');
  assert.ok(edges.some((e) => e.kind === AtlasEdgeKind.WRITES && e.to === countId), 'should record write edge');
  assert.ok(edges.some((e) => e.kind === AtlasEdgeKind.INVOKES && e.to === incId), 'should record invoke edge');

  assert.equal(model.unresolved.length, 1);
  assert.equal(model.unresolved[0].reason, UnresolvedReason.UNKNOWN_IDENTIFIER);
  assert.equal(model.unresolved[0].name, 'unknownVar');
  assert.equal(model.unresolved[0].owner, handlerId);
});
