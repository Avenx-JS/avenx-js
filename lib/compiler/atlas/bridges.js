/**
 * @file bridges.js
 * @description Bridge unit analysis and bridge-subscription recording for Atlas.
 * @module lib/compiler/atlas/bridges
 */

import path from 'path';
import { extractSubscriptions, memberParams } from '../BridgeParser.js';
import { AtlasEdgeKind, AtlasNodeKind, Confidence, UnresolvedReason, nodeId } from './AppModel.js';
import { analyzeExpression, applyExpressionAnalysis, recordRewindEffects } from './expressions.js';
import { patternBindings } from './resolve.js';
import { lineIndex, positionAt } from './source.js';

/**
 * Finds a bridge descriptor by declared name.
 * @param {Map<string, object>|undefined} bridges - Descriptors by absolute path.
 * @param {string} name - The bridge's declared name.
 * @returns {object|null} The descriptor.
 */
export function findBridgeDescriptor(bridges, name) {
  if (!bridges) return null;
  for (const descriptor of bridges.values()) {
    if (descriptor && descriptor.name === name) return descriptor;
  }
  return null;
}

/**
 * Records `bridge.on('event', …)` subscriptions.
 *
 * The compiler already extracts these to warn about events a bridge never
 * emits (AVX_W38). Atlas keeps the relationship rather than only the warning.
 * @param {object} options - `{from, body, importedBridges, file, line}`.
 * @param {string} options.from - The subscribing action node id.
 * @param {string} options.body - The action body source.
 * @param {Map<string, object>} options.importedBridges - Imported bridges by local name.
 * @param {string} options.file - Root-relative source file path.
 * @param {number} options.line - Line number of the action.
 * @param {object} sink - `{hasNode, addEdge, addUnresolved}` callbacks.
 * @returns {void}
 */
export function recordSubscriptions(options, sink) {
  const { from, body, importedBridges, file, line } = options;
  for (const { target, event } of extractSubscriptions(body)) {
    const bridge = importedBridges.get(target);
    if (!bridge) continue;
    const eventNode = nodeId(AtlasNodeKind.EVENT, nodeId(AtlasNodeKind.BRIDGE, null, bridge.descriptor.name), event);
    if (!sink.hasNode(eventNode)) {
      sink.addUnresolved({
        reason: UnresolvedReason.UNKNOWN_BRIDGE_MEMBER,
        expr: `${target}.on('${event}')`,
        name: `${bridge.descriptor.name}:${event}`,
        owner: from,
        loc: { file, line },
      });
      continue;
    }
    sink.addEdge({
      from,
      to: eventNode,
      kind: AtlasEdgeKind.SUBSCRIBES,
      confidence: Confidence.CERTAIN,
      loc: { file, line },
    });
  }
}

/**
 * Declares a bridge node and all of its state, getter, action, and event nodes.
 * @param {object} descriptor - A descriptor from `analyzeBridge`.
 * @param {string} file - Root-relative source file path.
 * @param {string|undefined} source - Bridge source text.
 * @param {number[]} starts - Line start offsets.
 * @param {object} sink - `{addNode, addEdge}` callbacks.
 * @returns {string} The bridge's node id.
 */
function declareBridgeMembers(descriptor, file, source, starts, sink) {
  const ownerId = nodeId(AtlasNodeKind.BRIDGE, null, descriptor.name);
  sink.addNode({ id: ownerId, kind: AtlasNodeKind.BRIDGE, name: descriptor.name, file });

  const declare = (kind, name, line) => {
    const id = nodeId(kind, ownerId, name);
    sink.addNode({ id, kind, name, owner: ownerId, loc: { file, ...(line ? { line } : {}) } });
    sink.addEdge({ from: ownerId, to: id, kind: AtlasEdgeKind.DECLARES, confidence: Confidence.CERTAIN });
    return id;
  };

  const memberLine = (name) => {
    const member = (descriptor.members || []).find((entry) => entry.name === name);
    if (member && source) return positionAt(starts, member.valueStart).line;
    return null;
  };

  for (const key of descriptor.stateKeys) declare(AtlasNodeKind.STATE, key, memberLine(key));
  for (const getter of descriptor.getters) declare(AtlasNodeKind.GETTER, getter, memberLine(getter));

  const atomicActions = new Set(descriptor.atomicActions || []);
  for (const action of descriptor.actions) {
    const id = declare(AtlasNodeKind.ACTION, action, memberLine(action));
    if (atomicActions.has(action)) {
      sink.addNode({ id, kind: AtlasNodeKind.ACTION, atomic: true });
    }
  }
  for (const event of descriptor.events || []) declare(AtlasNodeKind.EVENT, event, null);

  return ownerId;
}

/**
 * Records bridge-to-bridge `IMPORTS` edges and returns the local import map.
 * @param {string} ownerId - The owning bridge's node id.
 * @param {string} file - Root-relative source file path.
 * @param {Array<object>} bridgeImports - Declared imports on the bridge descriptor.
 * @param {Map<string, object>|undefined} bridges - Known bridges by absolute path.
 * @param {object} sink - `{addNode, addEdge}` callbacks.
 * @returns {Map<string, object>} Imported bridge descriptors keyed by local name.
 */
function recordBridgeImports(ownerId, file, bridgeImports, bridges, sink) {
  /** @type {Map<string, object>} */
  const imported = new Map();
  for (const entry of bridgeImports || []) {
    const target = bridges && bridges.get(path.resolve(entry.resolved));
    if (!target) continue;
    imported.set(entry.local, { descriptor: target });
    const targetNode = nodeId(AtlasNodeKind.BRIDGE, null, target.name);
    sink.addNode({ id: targetNode, kind: AtlasNodeKind.BRIDGE, name: target.name });
    sink.addEdge({
      from: ownerId,
      to: targetNode,
      kind: AtlasEdgeKind.IMPORTS,
      confidence: Confidence.CERTAIN,
      loc: { file },
    });
  }
  return imported;
}

/**
 * Records `this.emit('event', …)` edges emitted from a bridge action body.
 * @param {string} ownerId - The bridge's node id.
 * @param {string} from - The action's node id.
 * @param {string} body - The action body source.
 * @param {number} bodyStart - Offset where `body` starts in the source file.
 * @param {string} file - Root-relative source file path.
 * @param {number[]} starts - Line start offsets.
 * @param {object} sink - `{hasNode, addEdge}` callbacks.
 * @returns {void}
 */
function recordEmittedEvents(ownerId, from, body, bodyStart, file, starts, sink) {
  const emitRegex = /\bemit\s*\(\s*['"]([^'"]+)['"]/g;
  let emitMatch;
  while ((emitMatch = emitRegex.exec(body)) !== null) {
    const eventNode = nodeId(AtlasNodeKind.EVENT, ownerId, emitMatch[1]);
    if (sink.hasNode(eventNode)) {
      sink.addEdge({
        from,
        to: eventNode,
        kind: AtlasEdgeKind.EMITS,
        confidence: Confidence.CERTAIN,
        loc: { file, line: positionAt(starts, bodyStart + emitMatch.index).line },
      });
    }
  }
}

/**
 * Analyses every getter and action body on a bridge.
 * @param {object} descriptor - A descriptor from `analyzeBridge`.
 * @param {string} ownerId - The bridge's node id.
 * @param {string} file - Root-relative source file path.
 * @param {string} source - The bridge source text.
 * @param {number[]} starts - Line start offsets.
 * @param {Map<string, object>} imported - Imported bridges by local name.
 * @param {object} sink - `{addEdge, addUnresolved, hasNode, getNode, getNodeKind}` callbacks.
 * @returns {void}
 */
function analyzeBridgeMembers(descriptor, ownerId, file, source, starts, imported, sink) {
  const baseScope = {
    ownerId,
    ownerKind: AtlasNodeKind.BRIDGE,
    selfBridge: descriptor,
    bridges: imported,
    locals: undefined,
    state: new Set(descriptor.stateKeys),
    computed: new Set(descriptor.getters),
    actions: new Set(descriptor.actions),
  };

  for (const member of descriptor.members || []) {
    if (!member.body) continue;
    const body = source.slice(member.body.start, member.body.end);
    const line = positionAt(starts, member.valueStart).line;

    let from;
    if (member.kind === 'getter') from = nodeId(AtlasNodeKind.GETTER, ownerId, member.name);
    else if (member.kind === 'action') from = nodeId(AtlasNodeKind.ACTION, ownerId, member.name);
    else continue;

    // A member's parameters are declared in its signature, which sits outside
    // the body span. Without them every parameter reads as an unknown
    // identifier, and every unknown identifier blocks a diagnostic.
    const params = memberParams(source, member.body.start);
    const paramNames = params.trim() ? patternBindings(`[${params}]`).names : [];

    const result = analyzeExpression({
      from,
      code: body,
      scope: baseScope,
      extraLocals: paramNames,
      loc: { file, line },
      getNodeKind: sink.getNodeKind,
    });
    applyExpressionAnalysis(sink, result);

    if (member.kind === 'action') {
      recordRewindEffects(sink.getNode(from), body, positionAt(starts, member.body.start).line);
    }

    recordEmittedEvents(ownerId, from, body, member.body.start, file, starts, sink);
  }
}

/**
 * Builds a bridge and everything it declares into an explicit sink.
 * @param {object} descriptor - A descriptor from `analyzeBridge`.
 * @param {object} context - `{file, source, bridges}`.
 * @param {string} context.file - Root-relative source file path.
 * @param {string} [context.source] - Bridge source text.
 * @param {Map<string, object>} [context.bridges] - Known bridges by absolute path.
 * @param {object} sink - `{addNode, addEdge, addUnresolved, hasNode, getNode, getNodeKind}` callbacks.
 * @returns {string} The bridge's node id.
 */
export function buildBridgeUnit(descriptor, context, sink) {
  const { file, source, bridges } = context;
  const starts = source ? lineIndex(source) : [0];
  const ownerId = declareBridgeMembers(descriptor, file, source, starts, sink);
  const imported = recordBridgeImports(ownerId, file, descriptor.bridgeImports, bridges, sink);

  if (!source) return ownerId;

  analyzeBridgeMembers(descriptor, ownerId, file, source, starts, imported, sink);
  return ownerId;
}
