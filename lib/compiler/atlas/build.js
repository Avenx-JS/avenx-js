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
import { buildBridgeUnit } from './bridges.js';
import { buildComponentUnit } from './components.js';
import { analyzeExpression as collectExpression, applyExpressionAnalysis } from './expressions.js';
import { collectRenderEdges, collectTemplateRelationships } from './templates.js';

/**
 * Node kinds that own members.
 * @type {Set<string>}
 */
const OWNER_KINDS = new Set([AtlasNodeKind.COMPONENT, AtlasNodeKind.PAGE, AtlasNodeKind.BRIDGE]);

/**
 * Adapts an `AppModel` instance into explicit sink callbacks for Atlas
 * builder collaborators.
 * @param {object} model - The AppModel being built.
 * @returns {object} Explicit sink callbacks.
 */
function modelSink(model) {
  return {
    addNode: (node) => model.addNode(node),
    addEdge: (edge) => model.addEdge(edge),
    addUnresolved: (entry) => model.addUnresolved(entry),
    mergeEdgeListeners: (edge, listeners, slotted, dynamicSlotted) => {
      const key = model.edgeKey(edge);
      const existing = model.edges.find((candidate) => model.edgeKey(candidate) === key);
      if (!existing) return;
      existing.listeners = [...(existing.listeners || []), ...listeners];
      if (slotted.size > 0) existing.slotted = [...new Set([...(existing.slotted || []), ...slotted])].sort();
      if (dynamicSlotted) existing.dynamicSlotted = true;
    },
    hasNode: (id) => model.hasNode(id),
    getNode: (id) => model.getNode(id),
    getNodeKind: (id) => {
      const node = model.getNode(id);
      return node ? node.kind : undefined;
    },
  };
}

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
 * Records the edges one scanned expression implies.
 *
 * Shared by every expression site — computed, action, resource, template
 * binding, event handler, bridge member — so that a read means the same thing
 * wherever it was written.
 * @param {object} model - The AppModel being built.
 * @param {object} options - The analysis site.
 * @param {string} options.from - The node id the expression belongs to.
 * @param {string} options.code - The expression source.
 * @param {object} options.scope - The resolution scope.
 * @param {object} options.loc - `{file, line, column}` of the site.
 * @param {Iterable<string>} [options.extraLocals] - Names bound outside the body.
 * @param {boolean} [options.writeBack] - Treat reads as read-and-write, for
 *   two-way bindings.
 * @returns {void}
 */
export function analyzeExpression(model, options) {
  const sink = modelSink(model);
  const result = collectExpression({ ...options, getNodeKind: sink.getNodeKind });
  applyExpressionAnalysis(sink, result);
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
  return buildBridgeUnit(descriptor, { file, source, bridges }, modelSink(model));
}

/**
 * Adds a component or page and everything it declares to the model.
 * @param {object} model - The AppModel being built.
 * @param {object} unit - Everything ComponentParser already extracted.
 * @returns {{ownerId: string, masked: string, starts: number[]}} The unit's id, masked source, and line starts.
 */
export function addComponentUnit(model, unit) {
  const file = relativePath(unit.filePath, unit.rootDir);
  return buildComponentUnit(unit, { file }, modelSink(model));
}

/**
 * Walks a component's template and records what each construct relates to.
 * @param {object} model - The AppModel being built.
 * @param {object} unit - The component context.
 * @returns {void}
 */
export function addTemplateRelationships(model, unit) {
  collectTemplateRelationships(unit, modelSink(model));
}

/**
 * Records which components a template renders.
 *
 * Kept separate from the expression walk because the compiler resolves child
 * components by class name after every component has been discovered, so this
 * runs once the model knows what exists.
 * @param {object} model - The AppModel being built.
 * @param {object} unit - `{ownerId, content, file, known}` where `known` maps a
 *   class name to its node id.
 * @returns {void}
 */
export function addRenderEdges(model, unit) {
  collectRenderEdges(unit, modelSink(model));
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
