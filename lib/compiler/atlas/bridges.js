/**
 * @file bridges.js
 * @description Records Atlas nodes and edges for bridge units, subscriptions, and rewind effects.
 * @module lib/compiler/atlas/bridges
 */

import path from 'path';
import { extractSubscriptions, memberParams } from '../BridgeParser.js';
import { findDeferredWrites, findIrreversibleEffects } from '../rewind/effects.js';
import { AtlasEdgeKind, AtlasNodeKind, Confidence, UnresolvedReason, nodeId } from './AppModel.js';
import { analyzeExpression } from './expressions.js';
import { patternBindings } from './resolve.js';
import { lineIndex, positionAt } from './source.js';

/**
 * Converts a project-absolute path to the form Atlas reports.
 * @param {string} filePath - An absolute path.
 * @param {string} rootDir - The project root.
 * @returns {string} A root-relative, forward-slashed path.
 */
function relativePath(filePath, rootDir) {
  return path.relative(rootDir, filePath).split(path.sep).join('/');
}

/**
 * Records what a rewind of this action could not undo.
 *
 * Scanned here, where the body is in hand, rather than in the diagnostics
 * pass: the findings are a few objects per atomic action, and keeping them on
 * the node means the diagnostic never has to re-read a file the compiler has
 * already read — and means the cached fragment carries them too.
 *
 * Only atomic actions are scanned. An ordinary action has nothing to report,
 * because nothing is claiming its effects will be undone.
 * @param {object} model - The AppModel being built.
 * @param {string} nodeIdentifier - The action's node id.
 * @param {string} body - The action body source.
 * @param {number} baseLine - The line the body starts on in its file.
 * @returns {void}
 */
export function recordRewindEffects(model, nodeIdentifier, body, baseLine) {
  const node = model.getNode(nodeIdentifier);
  if (!node || !node.atomic) return;

  const irreversible = findIrreversibleEffects(body, { baseLine });
  const deferred = findDeferredWrites(body, { baseLine });
  if (irreversible.length > 0) {
    node.irreversible = irreversible;
  }
  if (deferred.length > 0) {
    node.deferred = deferred;
  }
}

/**
 * Records `bridge.on('event', …)` subscriptions.
 *
 * The compiler already extracts these to warn about events a bridge never
 * emits (AVX_W38). Atlas keeps the relationship rather than only the warning.
 * @param {object} model - The AppModel being built.
 * @param {object} options - `{from, body, importedBridges, file, line}`.
 * @returns {void}
 */
export function recordSubscriptions(model, options) {
  const { from, body, importedBridges, file, line } = options;
  for (const { target, event } of extractSubscriptions(body)) {
    const bridge = importedBridges.get(target);
    if (!bridge) continue;
    const eventNode = nodeId(AtlasNodeKind.EVENT, nodeId(AtlasNodeKind.BRIDGE, null, bridge.descriptor.name), event);
    if (!model.hasNode(eventNode)) {
      model.addUnresolved({
        reason: UnresolvedReason.UNKNOWN_BRIDGE_MEMBER,
        expr: `${target}.on('${event}')`,
        name: `${bridge.descriptor.name}:${event}`,
        owner: from,
        loc: { file, line },
      });
      continue;
    }
    model.addEdge({
      from,
      to: eventNode,
      kind: AtlasEdgeKind.SUBSCRIBES,
      confidence: Confidence.CERTAIN,
      loc: { file, line },
    });
  }
}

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
 * Adds a bridge and everything it declares to the model.
 * @param {object} model - The AppModel being built.
 * @param {object} descriptor - A descriptor from `analyzeBridge`.
 * @param {object} context - `{rootDir, source, bridges}`.
 * @returns {string} The bridge's node id.
 */
export function addBridgeUnit(model, descriptor, context) {
  const { rootDir, source, bridges } = context;
  const file = relativePath(descriptor.filePath, rootDir);
  const ownerId = nodeId(AtlasNodeKind.BRIDGE, null, descriptor.name);
  const starts = source ? lineIndex(source) : [0];

  model.addNode({ id: ownerId, kind: AtlasNodeKind.BRIDGE, name: descriptor.name, file });

  /**
   * Declares one member of the bridge.
   * @param {string} kind - The node kind.
   * @param {string} name - The member name.
   * @param {number|null} line - Its line, when known.
   * @returns {string} The member's node id.
   */
  const declare = (kind, name, line) => {
    const id = nodeId(kind, ownerId, name);
    model.addNode({ id, kind, name, owner: ownerId, loc: { file, ...(line ? { line } : {}) } });
    model.addEdge({ from: ownerId, to: id, kind: AtlasEdgeKind.DECLARES, confidence: Confidence.CERTAIN });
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
      model.addNode({ id, kind: AtlasNodeKind.ACTION, atomic: true });
    }
  }
  for (const event of descriptor.events || []) declare(AtlasNodeKind.EVENT, event, null);

  // A bridge that imports another bridge sees it under its local name.
  /** @type {Map<string, object>} */
  const imported = new Map();
  for (const entry of descriptor.bridgeImports || []) {
    const target = bridges && bridges.get(path.resolve(entry.resolved));
    if (!target) continue;
    imported.set(entry.local, { descriptor: target });
    const targetNode = nodeId(AtlasNodeKind.BRIDGE, null, target.name);
    model.addNode({ id: targetNode, kind: AtlasNodeKind.BRIDGE, name: target.name });
    model.addEdge({
      from: ownerId,
      to: targetNode,
      kind: AtlasEdgeKind.IMPORTS,
      confidence: Confidence.CERTAIN,
      loc: { file },
    });
  }

  if (!source) return ownerId;

  const scopeFor = (locals) => ({
    ownerId,
    ownerKind: AtlasNodeKind.BRIDGE,
    selfBridge: descriptor,
    bridges: imported,
    locals,
    state: new Set(descriptor.stateKeys),
    computed: new Set(descriptor.getters),
    actions: new Set(descriptor.actions),
  });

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

    analyzeExpression(model, {
      from,
      code: body,
      scope: scopeFor(undefined),
      extraLocals: paramNames,
      loc: { file, line },
    });

    if (member.kind === 'action') {
      recordRewindEffects(model, from, body, positionAt(starts, member.body.start).line);
    }

    // `this.emit('changed', …)` inside an action is the action emitting.
    const emitRegex = /\bemit\s*\(\s*['"]([^'"]+)['"]/g;
    let emitMatch;
    while ((emitMatch = emitRegex.exec(body)) !== null) {
      const eventNode = nodeId(AtlasNodeKind.EVENT, ownerId, emitMatch[1]);
      if (model.hasNode(eventNode)) {
        model.addEdge({
          from,
          to: eventNode,
          kind: AtlasEdgeKind.EMITS,
          confidence: Confidence.CERTAIN,
          loc: { file, line: positionAt(starts, member.body.start + emitMatch.index).line },
        });
      }
    }
  }

  return ownerId;
}
