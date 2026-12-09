/**
 * @file components.js
 * @description Records Atlas nodes and edges for component and page declarations.
 * @module lib/compiler/atlas/components
 */

import path from 'path';
import { AtlasEdgeKind, AtlasNodeKind, Confidence, nodeId } from './AppModel.js';
import { findBridgeDescriptor, recordRewindEffects, recordSubscriptions } from './bridges.js';
import { analyzeExpression } from './expressions.js';
import { collectDeclaredSlots } from './slots.js';
import { declarationLines, escapeName, lineIndex, lineOf, maskDeclarations } from './source.js';
import { addTemplateRelationships } from './templates.js';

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
 * Adds a component or page and everything it declares to the model.
 * @param {object} model - The AppModel being built.
 * @param {object} unit - Everything ComponentParser already extracted.
 * @param {string} unit.name - The class name.
 * @param {string} unit.kind - `component` or `page`.
 * @param {string} unit.filePath - Absolute path to the source file.
 * @param {string} unit.rootDir - The project root.
 * @param {string} unit.content - The original source, before any transformation.
 * @param {object} unit.state - Declared state.
 * @param {object} unit.computed - Computed expressions by name.
 * @param {object} unit.methods - Action bodies by name.
 * @param {object} unit.resources - Resource declarations by name.
 * @param {Set<string>} [unit.contracts] - Declared contracts.
 * @param {Object<string, object>} [unit.actionModifiers] - Rewind modifiers by action name.
 * @param {Array<object>} [unit.bridgeBindings] - Imported bridges.
 * @param {Map<string, object>} [unit.bridges] - Every bridge, by absolute path.
 * @returns {{ownerId: string, masked: string, starts: Array<number>}} The unit's node id and template cache.
 */
export function addComponentUnit(model, unit) {
  const { name, filePath, rootDir, content } = unit;
  const kind = unit.kind === AtlasNodeKind.PAGE ? AtlasNodeKind.PAGE : AtlasNodeKind.COMPONENT;
  const file = relativePath(filePath, rootDir);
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

  model.addNode({
    id: ownerId,
    kind,
    name,
    file,
    ...(unit.contracts && unit.contracts.size > 0 ? { contracts: [...unit.contracts].sort() } : {}),
    ...(declaredSlots.slots.length > 0 ? { slots: declaredSlots.slots } : {}),
    ...(declaredSlots.dynamic ? { dynamicSlots: true } : {}),
  });

  const state = unit.state || {};
  const computed = unit.computed || {};
  const methods = unit.methods || {};
  const resources = unit.resources || {};

  /**
   * Declares one member of the component.
   * @param {string} memberKind - The node kind.
   * @param {string} memberName - The member name.
   * @param {number|null} line - Its line.
   * @param {object} [extra] - Extra node fields.
   * @returns {string} The member's node id.
   */
  const declare = (memberKind, memberName, line, extra = {}) => {
    const id = nodeId(memberKind, ownerId, memberName);
    model.addNode({
      id,
      kind: memberKind,
      name: memberName,
      owner: ownerId,
      loc: { file, ...(line ? { line } : {}) },
      ...extra,
    });
    model.addEdge({ from: ownerId, to: id, kind: AtlasEdgeKind.DECLARES, confidence: Confidence.CERTAIN });
    return id;
  };

  for (const key of Object.keys(state)) {
    declare(AtlasNodeKind.STATE, key, lines.state.get(key) || null, { initial: state[key] });
  }
  for (const [computedName, expression] of Object.entries(computed)) {
    declare(AtlasNodeKind.COMPUTED, computedName, lines.computed.get(computedName) || null, { expression });
  }
  const actionModifiers = unit.actionModifiers || {};
  for (const actionName of Object.keys(methods)) {
    const modifier = actionModifiers[actionName];
    declare(
      AtlasNodeKind.ACTION,
      actionName,
      lines.action.get(actionName) || null,
      modifier && modifier.atomic
        ? { atomic: true, ...(modifier.onConflict ? { onConflict: modifier.onConflict } : {}) }
        : {},
    );
  }
  for (const resourceName of Object.keys(resources)) {
    declare(AtlasNodeKind.RESOURCE, resourceName, lines.resource.get(resourceName) || null);
  }

  const provideList = Array.isArray(unit.provide) ? unit.provide : [];
  for (const key of provideList) {
    const provideId = declare(AtlasNodeKind.PROVIDE, key, (lines.provide && lines.provide.get(key)) || null);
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
    if (targetMemberId && model.hasNode(targetMemberId)) {
      model.addEdge({
        from: provideId,
        to: targetMemberId,
        kind: AtlasEdgeKind.PROVIDES,
        confidence: Confidence.CERTAIN,
      });
    }
  }

  const injectEntries = [];
  if (Array.isArray(unit.inject)) {
    for (const key of unit.inject) {
      injectEntries.push({ local: key, from: key });
    }
  } else if (unit.inject && typeof unit.inject === 'object') {
    for (const [local, from] of Object.entries(unit.inject)) {
      injectEntries.push({ local, from });
    }
  }

  for (const entry of injectEntries) {
    declare(AtlasNodeKind.INJECT, entry.local, (lines.inject && lines.inject.get(entry.local)) || null, {
      providedKey: entry.from,
    });
  }

  /** @type {Map<string, object>} */
  const importedBridges = new Map();
  for (const binding of unit.bridgeBindings || []) {
    const descriptor = findBridgeDescriptor(unit.bridges, binding.bridge);
    if (!descriptor) continue;
    importedBridges.set(binding.local, { descriptor });
    const bridgeNode = nodeId(AtlasNodeKind.BRIDGE, null, descriptor.name);
    model.addNode({ id: bridgeNode, kind: AtlasNodeKind.BRIDGE, name: descriptor.name });
    model.addEdge({
      from: ownerId,
      to: bridgeNode,
      kind: AtlasEdgeKind.IMPORTS,
      confidence: Confidence.CERTAIN,
      loc: { file, line: lineOf(content, new RegExp(`import\\s+${escapeName(binding.local)}\\b`)) || 1 },
    });
  }

  const baseScope = {
    ownerId,
    ownerKind: kind,
    state: new Set(Object.keys(state)),
    computed: new Set(Object.keys(computed)),
    actions: new Set(Object.keys(methods)),
    resources: new Set(Object.keys(resources)),
    injected: new Set(injectEntries.map((e) => e.local)),
    bridges: importedBridges,
    slotProps: new Set(),
    loopVars: new Map(),
  };

  for (const [computedName, expression] of Object.entries(computed)) {
    analyzeExpression(model, {
      from: nodeId(AtlasNodeKind.COMPUTED, ownerId, computedName),
      code: expression,
      scope: baseScope,
      loc: { file, line: lines.computed.get(computedName) || 1 },
    });
  }

  for (const [actionName, body] of Object.entries(methods)) {
    const actionId = nodeId(AtlasNodeKind.ACTION, ownerId, actionName);
    analyzeExpression(model, {
      from: actionId,
      code: body,
      scope: baseScope,
      loc: { file, line: lines.action.get(actionName) || 1 },
    });
    recordRewindEffects(model, actionId, body, lines.action.get(actionName) || 1);
    recordSubscriptions(model, {
      from: nodeId(AtlasNodeKind.ACTION, ownerId, actionName),
      body,
      importedBridges,
      file,
      line: lines.action.get(actionName) || 1,
    });
  }

  for (const [resourceName, declaration] of Object.entries(resources)) {
    const handler = typeof declaration === 'string' ? declaration : declaration && declaration.handler;
    analyzeExpression(model, {
      from: nodeId(AtlasNodeKind.RESOURCE, ownerId, resourceName),
      code: handler,
      scope: baseScope,
      loc: { file, line: lines.resource.get(resourceName) || 1 },
    });
  }

  addTemplateRelationships(model, { ...unit, ownerId, kind, file, starts, masked, baseScope });

  return { ownerId, masked, starts };
}
