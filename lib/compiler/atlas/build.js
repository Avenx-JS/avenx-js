/**
 * @file build.js
 * @description Turns what the compiler already knows into Atlas nodes and edges.
 *
 * Nothing in this module re-reads or re-parses a file the compiler has already
 * handled. `addComponentUnit` is handed the exact objects `ComponentParser.parse`
 * produced on its way to generating a class; `addBridgeUnit` is handed the
 * descriptor `analyzeBridge` produced on its way to emitting a bridge. That is
 * the whole design intent: Atlas is retention, not a second analysis pass.
 *
 * The one thing it does read for itself is the template — and only because the
 * template the compiler validates has already been rewritten past the point
 * where offsets mean anything. See `source.js`.
 * @module lib/compiler/atlas/build
 */

import path from 'path';
import { AtlasEdgeKind, AtlasNodeKind, Confidence, UnresolvedReason, nodeId } from './AppModel.js';
import { addBridgeUnit } from './bridges.js';
import { addComponentUnit } from './components.js';
import { analyzeExpression } from './expressions.js';
import { addRenderEdges } from './templates.js';

export { addBridgeUnit, addComponentUnit, addRenderEdges, analyzeExpression };

/**
 * Node kinds that own members.
 * @type {Set<string>}
 */
const OWNER_KINDS = new Set([AtlasNodeKind.COMPONENT, AtlasNodeKind.PAGE, AtlasNodeKind.BRIDGE]);

/**
 * Converts a project-absolute path to the form Atlas reports.
 * @param {string} filePath - An absolute path.
 * @param {string} rootDir - The project root.
 * @returns {string} A root-relative, forward-slashed path.
 */
export function relativePath(filePath, rootDir) {
  return path.relative(rootDir, filePath).split(path.sep).join('/');
}

/**
 * Resolves provide/inject dependencies across the component tree.
 *
 * Walks incoming RENDERS edges upward from each injecting consumer to connect
 * to the nearest providing ancestor's provide node via an INJECTS edge.
 * @param {object} model - The AppModel being built.
 * @returns {void}
 */
export function resolveProvideInjectEdges(model) {
  const injectNodes = [];
  for (const node of model.nodes.values()) {
    if (node.kind === AtlasNodeKind.INJECT) {
      injectNodes.push(node);
    }
  }

  for (const injectNode of injectNodes) {
    const consumerOwnerId = injectNode.owner;
    const providedKey = injectNode.providedKey || injectNode.name;

    const queue = [consumerOwnerId];
    const visited = new Set([consumerOwnerId]);
    const foundProviders = new Set();

    while (queue.length > 0) {
      const currentId = queue.shift();
      const incomingEdges = model.incoming(currentId).filter((edge) => edge.kind === AtlasEdgeKind.RENDERS);

      for (const edge of incomingEdges) {
        const parentId = edge.from;
        const candidateProvideId = nodeId(AtlasNodeKind.PROVIDE, parentId, providedKey);

        if (model.hasNode(candidateProvideId)) {
          foundProviders.add(candidateProvideId);
        } else if (!visited.has(parentId)) {
          visited.add(parentId);
          queue.push(parentId);
        }
      }
    }

    if (foundProviders.size > 0) {
      for (const providerId of foundProviders) {
        model.addEdge({
          from: injectNode.id,
          to: providerId,
          kind: AtlasEdgeKind.INJECTS,
          confidence: Confidence.CERTAIN,
          loc: injectNode.loc,
        });
      }
    } else {
      model.addUnresolved({
        reason: UnresolvedReason.UNKNOWN_IDENTIFIER,
        expr: `<inject ${injectNode.name}="${providedKey}">`,
        name: providedKey,
        owner: consumerOwnerId,
        loc: injectNode.loc,
      });
    }
  }
}

/**
 * Completes model assembly and resolves provide/inject edges.
 * @param {object} model - The AppModel.
 * @returns {object} The finished model.
 */
export function finishModel(model) {
  resolveProvideInjectEdges(model);
  return model;
}

/**
 * Whether a node kind owns members.
 * @param {string} kind - A node kind.
 * @returns {boolean} True for components, pages and bridges.
 */
export function isOwnerKind(kind) {
  return OWNER_KINDS.has(kind);
}

export default {
  addComponentUnit,
  addBridgeUnit,
  addRenderEdges,
  resolveProvideInjectEdges,
  finishModel,
  analyzeExpression,
};
