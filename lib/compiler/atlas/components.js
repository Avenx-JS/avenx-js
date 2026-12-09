/**
 * @file components.js
 * @description Component and page unit analysis for Atlas: member declarations,
 * provide/inject declarations, bridge imports, body expressions, and template
 * relationships.
 * @module lib/compiler/atlas/components
 */

import { AtlasEdgeKind, AtlasNodeKind, Confidence, UnresolvedReason, nodeId } from './AppModel.js';
import { findBridgeDescriptor, recordSubscriptions } from './bridges.js';
import { analyzeExpression, applyExpressionAnalysis, recordRewindEffects } from './expressions.js';
import { collectEmittedEvents } from './events.js';
import { collectDeclaredSlots } from './slots.js';
import { declarationLines, escapeName, lineIndex, lineOf, maskDeclarations, positionAt } from './source.js';
import { collectTemplateRelationships } from './templates.js';

/**
 * Declares one member node and its `DECLARES` edge on the owning component.
 * @param {string} ownerId - The owning component or page node id.
 * @param {string} file - Root-relative source file path.
 * @param {object} sink - `{addNode, addEdge}` callbacks.
 * @param {string} memberKind - The node kind.
 * @param {string} memberName - The member name.
 * @param {number|null} line - Its line, when known.
 * @param {object} [extra] - Extra node fields.
 * @returns {string} The member's node id.
 */
function declareMember(ownerId, file, sink, memberKind, memberName, line, extra = {}) {
  const id = nodeId(memberKind, ownerId, memberName);
  sink.addNode({
    id,
    kind: memberKind,
    name: memberName,
    owner: ownerId,
    loc: { file, ...(line ? { line } : {}) },
    ...extra,
  });
  sink.addEdge({ from: ownerId, to: id, kind: AtlasEdgeKind.DECLARES, confidence: Confidence.CERTAIN });
  return id;
}

/**
 * Declares state, computed, action, resource, provide, and inject nodes for a
 * component or page.
 * @param {string} ownerId - The owning component or page node id.
 * @param {string} file - Root-relative source file path.
 * @param {object} unit - The parsed component unit.
 * @param {object} lines - Declaration line maps from `declarationLines`.
 * @param {object} sink - `{addNode, addEdge, hasNode}` callbacks.
 * @returns {Array<{local: string, from: string}>} Normalized inject entries.
 */
function declareComponentMembers(ownerId, file, unit, lines, sink) {
  const state = unit.state || {};
  const computed = unit.computed || {};
  const methods = unit.methods || {};
  const resources = unit.resources || {};

  for (const key of Object.keys(state)) {
    declareMember(ownerId, file, sink, AtlasNodeKind.STATE, key, lines.state.get(key) || null, { initial: state[key] });
  }
  for (const [computedName, expression] of Object.entries(computed)) {
    declareMember(ownerId, file, sink, AtlasNodeKind.COMPUTED, computedName, lines.computed.get(computedName) || null, {
      expression,
    });
  }

  const actionModifiers = unit.actionModifiers || {};
  for (const actionName of Object.keys(methods)) {
    const modifier = actionModifiers[actionName];
    declareMember(
      ownerId,
      file,
      sink,
      AtlasNodeKind.ACTION,
      actionName,
      lines.action.get(actionName) || null,
      modifier && modifier.atomic
        ? { atomic: true, ...(modifier.onConflict ? { onConflict: modifier.onConflict } : {}) }
        : {},
    );
  }
  for (const resourceName of Object.keys(resources)) {
    declareMember(ownerId, file, sink, AtlasNodeKind.RESOURCE, resourceName, lines.resource.get(resourceName) || null);
  }

  for (const key of Array.isArray(unit.provide) ? unit.provide : []) {
    const provideId = declareMember(
      ownerId,
      file,
      sink,
      AtlasNodeKind.PROVIDE,
      key,
      (lines.provide && lines.provide.get(key)) || null,
    );
    let targetMemberId = null;
    if (Object.prototype.hasOwnProperty.call(state, key)) {
      targetMemberId = nodeId(AtlasNodeKind.STATE, ownerId, key);
    } else if (Object.prototype.hasOwnProperty.call(methods, key)) {
      targetMemberId = nodeId(AtlasNodeKind.ACTION, ownerId, key);
    } else if (Object.prototype.hasOwnProperty.call(computed, key)) {
      targetMemberId = nodeId(AtlasNodeKind.COMPUTED, ownerId, key);
    } else if (Object.prototype.hasOwnProperty.call(resources, key)) {
      targetMemberId = nodeId(AtlasNodeKind.RESOURCE, ownerId, key);
    }
    if (targetMemberId && sink.hasNode(targetMemberId)) {
      sink.addEdge({
        from: provideId,
        to: targetMemberId,
        kind: AtlasEdgeKind.PROVIDES,
        confidence: Confidence.CERTAIN,
      });
    }
  }

  const injectEntries = [];
  if (Array.isArray(unit.inject)) {
    for (const key of unit.inject) injectEntries.push({ local: key, from: key });
  } else if (unit.inject && typeof unit.inject === 'object') {
    for (const [local, from] of Object.entries(unit.inject)) injectEntries.push({ local, from });
  }
  for (const entry of injectEntries) {
    declareMember(
      ownerId,
      file,
      sink,
      AtlasNodeKind.INJECT,
      entry.local,
      (lines.inject && lines.inject.get(entry.local)) || null,
      { providedKey: entry.from },
    );
  }

  return injectEntries;
}

/**
 * Records imported bridges and their `IMPORTS` edges for a component.
 * @param {string} ownerId - The owning component or page node id.
 * @param {string} file - Root-relative source file path.
 * @param {object} unit - The parsed component unit.
 * @param {object} sink - `{addNode, addEdge}` callbacks.
 * @returns {Map<string, object>} Imported bridges keyed by local name.
 */
function recordComponentBridgeImports(ownerId, file, unit, sink) {
  /** @type {Map<string, object>} */
  const importedBridges = new Map();
  for (const binding of unit.bridgeBindings || []) {
    const descriptor = findBridgeDescriptor(unit.bridges, binding.bridge);
    if (!descriptor) continue;
    importedBridges.set(binding.local, { descriptor });
    const bridgeNode = nodeId(AtlasNodeKind.BRIDGE, null, descriptor.name);
    sink.addNode({ id: bridgeNode, kind: AtlasNodeKind.BRIDGE, name: descriptor.name });
    sink.addEdge({
      from: ownerId,
      to: bridgeNode,
      kind: AtlasEdgeKind.IMPORTS,
      confidence: Confidence.CERTAIN,
      loc: { file, line: lineOf(unit.content, new RegExp(`import\\s+${escapeName(binding.local)}\\b`)) || 1 },
    });
  }
  return importedBridges;
}

/**
 * Analyses computed expressions, action bodies (including rewind effects and
 * bridge subscriptions), and resource handlers for a component.
 * @param {string} ownerId - The owning component or page node id.
 * @param {string} file - Root-relative source file path.
 * @param {object} unit - The parsed component unit.
 * @param {object} lines - Declaration line maps from `declarationLines`.
 * @param {object} baseScope - Base resolution scope.
 * @param {Map<string, object>} importedBridges - Imported bridges by local name.
 * @param {object} sink - `{addEdge, addUnresolved, hasNode, getNode, getNodeKind}` callbacks.
 * @returns {void}
 */
function analyzeComponentBodies(ownerId, file, unit, lines, baseScope, importedBridges, sink) {
  const computed = unit.computed || {};
  const methods = unit.methods || {};
  const resources = unit.resources || {};

  for (const [computedName, expression] of Object.entries(computed)) {
    applyExpressionAnalysis(
      sink,
      analyzeExpression({
        from: nodeId(AtlasNodeKind.COMPUTED, ownerId, computedName),
        code: expression,
        scope: baseScope,
        loc: { file, line: lines.computed.get(computedName) || 1 },
        getNodeKind: sink.getNodeKind,
      }),
    );
  }

  for (const [actionName, body] of Object.entries(methods)) {
    const actionId = nodeId(AtlasNodeKind.ACTION, ownerId, actionName);
    const line = lines.action.get(actionName) || 1;
    applyExpressionAnalysis(
      sink,
      analyzeExpression({
        from: actionId,
        code: body,
        scope: baseScope,
        loc: { file, line },
        getNodeKind: sink.getNodeKind,
      }),
    );
    recordRewindEffects(sink.getNode(actionId), body, line);
    recordSubscriptions({ from: actionId, body, importedBridges, file, line }, sink);
  }

  for (const [resourceName, declaration] of Object.entries(resources)) {
    const handler = typeof declaration === 'string' ? declaration : declaration && declaration.handler;
    applyExpressionAnalysis(
      sink,
      analyzeExpression({
        from: nodeId(AtlasNodeKind.RESOURCE, ownerId, resourceName),
        code: handler,
        scope: baseScope,
        loc: { file, line: lines.resource.get(resourceName) || 1 },
        getNodeKind: sink.getNodeKind,
      }),
    );
  }
}

/**
 * Builds a component or page and everything it declares into an explicit sink.
 * @param {object} unit - Everything ComponentParser already extracted.
 * @param {object} context - `{file}`.
 * @param {string} context.file - Root-relative source file path.
 * @param {object} sink - `{addNode, addEdge, addUnresolved, hasNode, getNode, getNodeKind}` callbacks.
 * @returns {{ownerId: string, masked: string, starts: number[]}} The unit's id, masked source, and line starts.
 */
export function buildComponentUnit(unit, context, sink) {
  const { name, content } = unit;
  const { file } = context;
  const kind = unit.kind === AtlasNodeKind.PAGE ? AtlasNodeKind.PAGE : AtlasNodeKind.COMPONENT;
  const ownerId = nodeId(kind, null, name);
  const starts = lineIndex(content);

  // Every declaration's line, from one pass over the file rather than one
  // whole-file regex scan per declared name.
  const lines = declarationLines(content);

  // The mask is the expensive part of reading a template, and both the
  // relationship walk and the render-edge pass need it. Build it once and
  // carry it on the unit.
  const masked = maskDeclarations(content);
  const declaredSlots = collectDeclaredSlots(content);
  const emitted = collectEmittedEvents(content);

  sink.addNode({
    id: ownerId,
    kind,
    name,
    file,
    ...(unit.contracts && unit.contracts.size > 0 ? { contracts: [...unit.contracts].sort() } : {}),
    ...(declaredSlots.slots.length > 0 ? { slots: declaredSlots.slots } : {}),
    ...(declaredSlots.dynamic ? { dynamicSlots: true } : {}),
    ...(emitted.events.length > 0 ? { emits: emitted.events } : {}),
    ...(emitted.dynamic ? { dynamicEmits: true } : {}),
  });
  if (emitted.dynamic) {
    sink.addUnresolved({
      reason: UnresolvedReason.DYNAMIC_EMIT,
      expr: emitted.dynamic,
      owner: ownerId,
      loc: { file, line: positionAt(starts, emitted.dynamicIndex).line },
    });
  }

  const injectEntries = declareComponentMembers(ownerId, file, unit, lines, sink);
  const importedBridges = recordComponentBridgeImports(ownerId, file, unit, sink);

  const baseScope = {
    ownerId,
    ownerKind: kind,
    state: new Set(Object.keys(unit.state || {})),
    computed: new Set(Object.keys(unit.computed || {})),
    actions: new Set(Object.keys(unit.methods || {})),
    resources: new Set(Object.keys(unit.resources || {})),
    injected: new Set(injectEntries.map((entry) => entry.local)),
    bridges: importedBridges,
    slotProps: new Set(),
    loopVars: new Map(),
  };

  analyzeComponentBodies(ownerId, file, unit, lines, baseScope, importedBridges, sink);
  collectTemplateRelationships({ ...unit, ownerId, kind, file, starts, masked, baseScope }, sink);

  return { ownerId, masked, starts };
}
